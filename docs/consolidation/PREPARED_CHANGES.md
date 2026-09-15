---
ontology: true
type: workflow-spec
domain: gtm-command-center
summary: Exact changes prepared for Alex's action-time approval; none executed; each with gate category, steps, evidence and rollback
tags: [approval, prepared-changes, consolidation]
status: active
discovered: 2026-09-14
verified: true
---

# Prepared changes awaiting approval

Nothing in this file has been executed. Each item names the gate it touches so Alex can approve at action time. Codex may verify the steps; only Alex approves.

## PC-1: lighten the backup mini without losing Katherine (phase 1)

- Gate: none of the protected boundaries; changes which apps run on a device.
- Steps: quit and remove from login items ChatGPT, Codex and LM Studio on `byteport@Byteports-Mac-mini`; keep Chrome installed, quit it when idle so the executor launches Katherine's profile per job; keep `ai.hermes.gateway-katherine`, Messages, keep-awake and opencli-daemon. Do not uninstall Chrome: Katherine's signed-in profile lives there.
- Evidence after: `memory_pressure` free percentage and `/api/routing/status` showing the backup above the 4.89 GB reserve.
- Rollback: reopen the apps; nothing is deleted.

## PC-2: Ollama daemon on the backup mini bound to its Tailscale address (phase 1)

- Gate: network exposure (port 11434 becomes reachable on the tailnet instead of loopback).
- Steps: replace the `com.alex.inference.ollama` plist on the backup with one setting `OLLAMA_HOST=100.108.229.31:11434`, `OLLAMA_KEEP_ALIVE=-1`, `OLLAMA_NUM_PARALLEL=2`, `OLLAMA_MAX_LOADED_MODELS=2`; keep the existing plist as the rollback copy; pre-pull `qwen3.5:2b` and `qwen3.5:9b`; confirm residency with `/api/ps`. Restrict reachability with a Tailscale ACL that allows 11434 only from Alex-Agent-Mini and the MacBook Pro. A worker draft of the plist and memory table is being produced by the Gemini route into `WORKER_OUTPUTS/gemini-ollama-daemon.md` and must be reviewed before use.
- Evidence after: `curl http://100.108.229.31:11434/api/ps` from Alex-Agent-Mini lists both models; `POST /api/routing/decision` ranks the backup first.
- Rollback: restore the original plist and `launchctl kickstart -k` the service; loopback-only binding returns.

## PC-3: routing policy prefers the backup mini (phase 1)

- Gate: none; a config edit in `prospecting-assembly-line/config/pair-routing-policy.json` (currently ranked by resource headroom, which will favor the backup once PC-1 and PC-2 land). May need no change.
- Evidence after: decision readback as in PC-2.
- Rollback: git revert in that repository.

## PC-4: John's channel home on the Oakland mini (phase 2 and 5)

- Gate: credentials and principal authority. A macOS user on the Oakland mini signed into John's Apple ID, with Messages enabled for the 415 line. John enters his own credentials and approves two-factor; no agent handles them.
- Steps: at the apartment, log into the mini, create the user, John signs in, enable auto-login for that user, keep-awake, Remote Login stays as it is today.
- Evidence after: Messages on that user shows the 415 line under "You can be reached at"; an identity receipt from the executor.
- Rollback: sign the Apple ID out of that user.

## PC-5: executor workers per device (phase 2)

- Gate: new scheduled services on each device.
- Steps: one launchd agent per device running the pull-only executor with read access to its own Chrome profile or Messages and no database write access; the MacBook messages worker is the pattern.
- Rollback: unload the agent; plist retained.

## PC-6: scheduler retirements (after phase 2, one at a time)

- Gate: scheduler retirement. Each retirement requires the replacement running, one verified receipt from it, and approval. Candidates and rollback paths are listed in `SCHEDULER_INVENTORY.md`.

## PC-7: the Linki public tunnel on the MacBook (owner decision)

- Gate: network exposure. `com.cloudflare.cloudflared` runs tunnel `linki-gradient`. The target design has no hosted gateway. Decide keep or close; closing means unloading the agent and revoking the tunnel in Cloudflare, which Alex does.

## PC-8: duplicate Ollama instances on Alex-Agent-Mini (phase 1)

- Gate: inference fabric only. Three `ollama serve` processes exist: launchd `com.alex.inference.ollama` on 11536 (used by PAIR), a Raycast-spawned one on 11434, and `com.byteport.local-model`. Proposal: keep the launchd engine, unload `com.byteport.local-model`, stop the Raycast extension from spawning Ollama.
- Rollback: reload the plist.

## PC-9: Katherine's canonical home (phase 2)

- Gate: principal authority. Katherine's gateway and profile exist on both the backup mini and the Rippling-managed MacBook. Proposal: the backup mini is canonical; the MacBook duplicate retires under PC-6 rules after the executor is verified.
