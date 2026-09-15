---
ontology: true
type: reference
domain: gtm-command-center
summary: Exported principal, voice and channel-rule sources with provenance, plus the owner-confirmed channel matrix
tags: [principals, voice, channels, provenance]
status: active
discovered: 2026-09-14
verified: true
---

# Principals

Single place for who may act, through which channel, in whose voice. Nothing here grants authority; the authorization registry and the owner's action-time approval do.

- `channel-matrix.json`: the owner-confirmed channel list per principal, with intended availability kept separate from verified readiness. Hand-authored; the provenance block names its sources.
- `sources/<principal>/...`: byte-exact copies of the voice guides, Buzz agent definitions, Buzz managed-agent system prompts and Hermes SOUL files that shape each principal's writing and scope, plus shared routing and calling policy. `PROVENANCE.json` records host, path, SHA-256 and collection time for every file.
- Regenerate the copies with `python3 scripts/export-principal-sources.py`. The script only reads sources, refuses to copy anything containing a secret-like value, and reports blockers instead of guessing.

Deliberately not exported: Hermes `auth.json` and `channel_directory.json`, Buzz signing fields (`pubkey`, `auth_tag`), Chrome profiles, Messages data, and any credential. Those stay on their devices.

One writer per file: this directory is maintained by the consolidation owner; other agents propose changes through the status file rather than editing here.

This repository is local-only. Tracked status documents name prospects and deal state, and this directory names staff identities; do not add a remote or push without a review of that content. A local pre-push hook refuses pushes as a guard.
