#!/usr/bin/env python3
"""Make a credited OpenAI-compatible provider Hermes's primary model; the current primary becomes the first fallback.

Run with the Hermes venv interpreter (it has PyYAML):
  ~/.hermes/hermes-agent/venv/bin/python scripts/wire-credit-provider.py --name mistral \
      --base-url https://api.mistral.ai/v1 --model mistral-medium-latest [--config ~/.hermes/config.yaml] \
      [--apply] [--kickstart ai.hermes.gateway] [--test]

Dry run by default: prints the resulting model block and fallback head. --apply backs the file up first.
The API key is never written into config.yaml: Hermes reads <VENDOR>_API_KEY from $HERMES_HOME/.env, where
VENDOR is the registrable label of the endpoint host (api.mistral.ai -> MISTRAL_API_KEY).
"""
import argparse, os, shutil, subprocess, sys, time, urllib.parse
try:
    import yaml
except ImportError:
    sys.exit("PyYAML missing: run this with ~/.hermes/hermes-agent/venv/bin/python")

def vendor_env_var(base_url: str) -> str:
    host = (urllib.parse.urlparse(base_url).hostname or "").lower()
    labels = [l for l in host.split(".") if l]
    if len(labels) >= 3 and labels[-2] in ("co", "com", "org", "net", "ac", "gov"):
        label = labels[-3]
    elif len(labels) >= 2:
        label = labels[-2]
    else:
        label = labels[0] if labels else "custom"
    return "".join(ch if ch.isalnum() else "_" for ch in label).upper() + "_API_KEY"

def env_has(var: str, env_path: str) -> bool:
    if not os.path.exists(env_path):
        return False
    for line in open(env_path, encoding="utf-8", errors="replace"):
        if line.strip().startswith(var + "=") and len(line.split("=", 1)[1].strip().strip('"\'')) > 8:
            return True
    return False

TOP_KEY = __import__("re").compile(r"^([A-Za-z_][\w-]*):")

def _section(lines, key):
    """(start, end) line span of a top-level key's block, end exclusive; None if absent."""
    start = next((i for i, l in enumerate(lines) if l.startswith(key + ":")), None)
    if start is None:
        return None
    end = next((j for j in range(start + 1, len(lines)) if TOP_KEY.match(lines[j])), len(lines))
    return start, end

def rewrite_text(text: str, new_model: dict, name: str, prov_block: dict, fb: list, old_entry: dict, provider_id: str) -> str:
    """Comment-preserving edit: only the model block, the providers.<name> entry and the head of
    fallback_providers change; every other line (and comment) stays byte for byte."""
    lines = text.splitlines()
    model_span = _section(lines, "model")
    model_block = yaml.safe_dump({"model": new_model}, sort_keys=False, allow_unicode=True, width=120).rstrip("\n").splitlines()
    if model_span:
        lines[model_span[0]:model_span[1]] = model_block
    else:
        lines = model_block + lines
    prov_lines = ["  " + l for l in yaml.safe_dump({name: prov_block}, sort_keys=False, width=120).rstrip("\n").splitlines()]
    prov_span = _section(lines, "providers")
    if prov_span:
        start, end = prov_span
        existing = next((i for i in range(start + 1, end) if lines[i].startswith("  " + name + ":")), None)
        if existing is not None:
            sub_end = next((j for j in range(existing + 1, end) if lines[j].startswith("  ") and not lines[j].startswith("    ")), end)
            lines[existing:sub_end] = prov_lines
        else:
            lines[end:end] = prov_lines
    else:
        m = _section(lines, "model")
        lines[m[1]:m[1]] = ["providers:"] + prov_lines
    fb_span = _section(lines, "fallback_providers")
    entry_lines = yaml.safe_dump([old_entry], sort_keys=False, width=120).rstrip("\n").splitlines() if old_entry else []
    if fb_span:
        start, end = fb_span
        # drop existing entries for the new primary so it cannot fall back to itself
        i = start + 1
        while i < end:
            if lines[i].startswith("- ") or lines[i].startswith("  - "):
                j = i + 1
                while j < end and not (lines[j].startswith("- ") or lines[j].startswith("  - ")):
                    j += 1
                block = "\n".join(lines[i:j])
                if "provider: " + provider_id in block or "provider: '" + provider_id + "'" in block:
                    del lines[i:j]; end -= (j - i); continue
                i = j
            else:
                i += 1
        if entry_lines and fb and fb[0] is old_entry:
            indent = "  " if any(l.startswith("  - ") for l in lines[start + 1:end]) else ""
            lines[start + 1:start + 1] = [indent + l for l in entry_lines]
    elif entry_lines:
        lines += ["fallback_providers:"] + entry_lines
    return "\n".join(lines) + "\n"

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True, help="short provider name, e.g. mistral")
    ap.add_argument("--base-url", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--config", default=os.path.expanduser("~/.hermes/config.yaml"))
    ap.add_argument("--env", default=None, help="path to the .env that holds the key (default: next to config)")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--kickstart", default=None, help="launchd label to restart after applying, e.g. ai.hermes.gateway")
    ap.add_argument("--test", action="store_true", help="after applying, run a one-shot 'Reply OK' through hermes")
    ap.add_argument("--allow-missing-key", action="store_true")
    a = ap.parse_args()

    env_path = a.env or os.path.join(os.path.dirname(a.config), ".env")
    var = vendor_env_var(a.base_url)
    key_ok = env_has(var, env_path)
    cfg = yaml.safe_load(open(a.config, encoding="utf-8")) or {}
    model = dict(cfg.get("model") or {})
    old = {k: model.get(v) for k, v in (("provider", "provider"), ("model", "default"), ("base_url", "base_url"), ("api_mode", "api_mode"))}
    provider_id = f"custom:{a.name}"
    new_model = dict(model)
    new_model.pop("api_key", None)
    new_model.pop("key_env", None)
    new_model.update({"provider": provider_id, "default": a.model, "base_url": a.base_url, "api_mode": "chat_completions"})
    cfg["model"] = new_model
    provs = dict(cfg.get("providers") or {})
    provs[a.name] = {**(provs.get(a.name) or {}), "base_url": a.base_url, "api_mode": "chat_completions"}
    cfg["providers"] = provs
    fb = [e for e in (cfg.get("fallback_providers") or []) if e.get("provider") != provider_id]
    old_entry = {k: v for k, v in old.items() if v}
    if old_entry.get("provider") and old_entry.get("model") and old_entry["provider"] != provider_id \
            and not any(e.get("provider") == old_entry["provider"] and e.get("model") == old_entry["model"] for e in fb):
        fb.insert(0, old_entry)
    cfg["fallback_providers"] = fb

    print(f"config:   {a.config}")
    print(f"key var:  {var} in {env_path} -> {'present' if key_ok else 'MISSING'}")
    print("model:    " + yaml.safe_dump(new_model, sort_keys=False, default_flow_style=True).strip())
    print("fallback: " + ", ".join(f"{e.get('provider')}/{e.get('model')}" for e in fb[:4]) + (" ..." if len(fb) > 4 else ""))
    if not a.apply:
        print("dry run; add --apply to write")
        return 0
    if not key_ok and not a.allow_missing_key:
        print(f"refusing to apply: put {var}=... into {env_path} first (or pass --allow-missing-key)")
        return 2
    stamp = time.strftime("%Y%m%dT%H%M%S")
    backup = f"{a.config}.bak-credit-{stamp}"
    shutil.copy2(a.config, backup)
    text = rewrite_text(open(a.config, encoding="utf-8").read(), new_model, a.name, provs[a.name], fb, old_entry, provider_id)
    check = yaml.safe_load(text) or {}
    if (check.get("model") or {}).get("provider") != provider_id or (check.get("providers") or {}).get(a.name, {}).get("base_url") != a.base_url \
            or [e.get("provider") for e in (check.get("fallback_providers") or [])][:1] != [fb[0].get("provider")] if fb else False:
        return sys.exit("rewrite check failed; nothing written (backup kept: " + backup + ")")
    with open(a.config, "w", encoding="utf-8") as fh:
        fh.write(text)
    print(f"written; backup {backup}")
    if a.kickstart:
        uid = os.getuid()
        r = subprocess.run(["launchctl", "kickstart", "-k", f"gui/{uid}/{a.kickstart}"], capture_output=True, text=True)
        print(f"kickstart {a.kickstart}: rc={r.returncode} {r.stderr.strip()[:120]}")
    if a.test:
        try:
            r = subprocess.run(["hermes", "-z", "Reply with exactly: OK"], capture_output=True, text=True, timeout=180)
            out = (r.stdout or "").strip().splitlines()
            print("one-shot test:", (out[-1] if out else "(no output)")[:120], "| rc", r.returncode)
        except subprocess.TimeoutExpired:
            print("one-shot test: timed out after 180 s")
    return 0

if __name__ == "__main__":
    sys.exit(main())
