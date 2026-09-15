#!/usr/bin/env python3
"""Export principal, voice and channel-rule sources into principals/sources with provenance.

Read-only on every source (local files, ssh `cat` on peers, the Buzz managed-agent
file). Writes only under principals/sources and principals/PROVENANCE.json.
Refuses to copy any file that contains a secret-like value. Re-runnable.
"""
import hashlib, json, pathlib, re, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'principals' / 'sources'
PAL = pathlib.Path.home() / 'Documents/byteport/prospecting-assembly-line'
BUZZ = pathlib.Path.home() / 'Library/Application Support/xyz.block.buzz.app/agents/managed-agents.json'
SECRET_VALUE = re.compile(r'(api[_-]?key|secret|token|password|bearer|auth_tag)["\']?\s*[:=]\s*["\']?[A-Za-z0-9_\-]{16,}', re.I)
NOW = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())

LOCAL = [
    ('config/alex-voice-guide-seed.json', 'alex/voice-guide-seed.json'),
    ('config/retell-calling-policy.json', 'shared/retell-calling-policy.json'),
    ('config/outbound-routing-engine.json', 'shared/outbound-routing-engine.json'),
    ('config/principal-authorization-registry.json', 'shared/principal-authorization-registry.json'),
    ('config/recruiting-and-introductions.json', 'shared/recruiting-and-introductions.json'),
    ('GTM_CHANNEL_ROUTES.md', 'shared/GTM_CHANNEL_ROUTES.md'),
    ('OUTBOUND_CAPACITY_ROUTING.md', 'shared/OUTBOUND_CAPACITY_ROUTING.md'),
    ('buzz-agents/alex-outreach-executor.md', 'alex/buzz-agent-outreach-executor.md'),
    ('buzz-agents/john-gradient-outreach-executor.md', 'john/buzz-agent-gradient-outreach-executor.md'),
    ('buzz-agents/scott-outreach-executor.md', 'scott/buzz-agent-outreach-executor.md'),
    ('buzz-agents/maggie-recruiting-outreach-steward.md', 'katherine/buzz-agent-recruiting-outreach-steward.md'),
    ('buzz-agents/will-technical-outreach-steward.md', 'will/buzz-agent-technical-outreach-steward.md'),
    ('buzz-agents/jayram-executive-outreach-executor.md', 'jayram/buzz-agent-executive-outreach-executor.md'),
    ('buzz-agents/linkedin-social-operating-contract.md', 'shared/buzz-agent-linkedin-social-operating-contract.md'),
    ('buzz-agents/outbound-lead.md', 'shared/buzz-agent-outbound-lead.md'),
    ('buzz-agents/voice-evidence-curator.md', 'shared/buzz-agent-voice-evidence-curator.md'),
    ('buzz-pack/prompts/outbound-lead.md', 'shared/buzz-pack-prompt-outbound-lead.md'),
    ('buzz-pack/prompts/merlin.md', 'shared/buzz-pack-prompt-merlin.md'),
    ('buzz-pack/prompts/wizard.md', 'shared/buzz-pack-prompt-wizard.md'),
]
REMOTE = [
    ('byteport-backup', '~/.hermes/profiles/katherine/SOUL.md', 'katherine/hermes-soul.byteport-backup.md'),
    ('mbp', '~/.hermes/profiles/katherine/SOUL.md', 'katherine/hermes-soul.macbook-pro.md'),
    ('mbp', '~/.hermes/profiles/john-bacchi/SOUL.md', 'john/hermes-soul.macbook-pro.md'),
    ('mbp', '~/.hermes/profiles/byteport-events/SOUL.md', 'shared/hermes-soul.byteport-events.macbook-pro.md'),
]
BUZZ_AGENTS = {
    'Katherine Recruiter & Talent Voice': 'katherine/buzz-managed-agent-system-prompt.md',
    'Hiring & Recruiting Lead': 'katherine/buzz-managed-agent-hiring-recruiting-lead-system-prompt.md',
    'Will Yu (LinkedIn Outreach)': 'will/buzz-managed-agent-system-prompt.md',
    'Scott Network & Event Amplifier': 'scott/buzz-managed-agent-system-prompt.md',
    'Outbound Lead': 'shared/buzz-managed-agent-outbound-lead-system-prompt.md',
    'Wizard': 'shared/buzz-managed-agent-wizard-system-prompt.md',
    'Merlin': 'shared/buzz-managed-agent-merlin-system-prompt.md',
}

provenance, blockers = [], []
def sha(b): return hashlib.sha256(b).hexdigest()
def record(dest_rel, data, host, source_path, method, extra=None):
    if SECRET_VALUE.search(data.decode('utf-8', 'replace')):
        blockers.append({'dest': dest_rel, 'source_host': host, 'source_path': source_path, 'reason': 'secret_like_value_present_not_copied'}); return
    dest = OUT / dest_rel; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(data)
    provenance.append({'dest': f'principals/sources/{dest_rel}', 'source_host': host, 'source_path': source_path, 'method': method,
                       'source_sha256': sha(data), 'bytes': len(data), 'collected_at': NOW, 'collector': 'scripts/export-principal-sources.py', **(extra or {})})
for rel, dest in LOCAL:
    p = PAL / rel
    if not p.exists(): blockers.append({'dest': dest, 'source_host': 'Alex-Agent-Mini', 'source_path': str(p), 'reason': 'missing'}); continue
    record(dest, p.read_bytes(), 'Alex-Agent-Mini', str(p), 'local_read')
for host, path, dest in REMOTE:
    r = subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', host, f'cat {path}'], capture_output=True)
    if r.returncode != 0 or not r.stdout: blockers.append({'dest': dest, 'source_host': host, 'source_path': path, 'reason': 'ssh_read_failed'}); continue
    record(dest, r.stdout, host, path, 'ssh_cat_read_only')
try:
    d = json.loads(BUZZ.read_text()); items = d if isinstance(d, list) else (d.get('agents') or d.get('managed_agents') or list(d.values()))
    found = {a.get('name'): a for a in items if isinstance(a, dict)}
    for name, dest in BUZZ_AGENTS.items():
        a = found.get(name)
        if not a or not a.get('system_prompt'): blockers.append({'dest': dest, 'source_host': 'Alex-Agent-Mini', 'source_path': str(BUZZ), 'reason': f'agent_or_prompt_missing:{name}'}); continue
        body = f'# Buzz managed agent: {name}\n\nSystem prompt only; signing fields are deliberately not exported.\n\n---\n\n{a["system_prompt"]}\n'
        record(dest, body.encode(), 'Alex-Agent-Mini', str(BUZZ), 'json_field_extract:system_prompt', {'agent_name': name})
except Exception as error:
    blockers.append({'dest': 'buzz-managed-agents', 'source_host': 'Alex-Agent-Mini', 'source_path': str(BUZZ), 'reason': f'unreadable:{error}'})
manifest = {'schema_version': 'byteport.principal-source-provenance.v1', 'generated_at': NOW, 'read_only_sources': True,
            'entries': sorted(provenance, key=lambda e: e['dest']), 'blockers': blockers}
(ROOT / 'principals' / 'PROVENANCE.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'exported': len(provenance), 'blockers': blockers}, indent=1))
