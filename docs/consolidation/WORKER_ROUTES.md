---
ontology: true
type: reference
domain: gtm-command-center
summary: Discovered local AI worker routes with provider, auth, cost class and allowed data class, plus narrow non-overlapping assignments and their acceptance checks
tags: [workers, routes, gemini, hermes, claude, codex, ollama]
status: active
discovered: 2026-09-14
verified: true
---

# Worker routes

Discovered 2026-09-14 18:45 PDT on Alex-Agent-Mini before any use. A local CLI is not local inference unless its provider says so; only Ollama below is local.

| Route | Version | Provider and auth | Cost class | Allowed data | Use |
|---|---|---|---|---|---|
| Claude desktop session (this session, plus Agent subagents) | Claude Code 2.1.260 in the desktop app | Anthropic, existing subscription | included | internal project data | integrator; code, tests, docs, independent reviews |
| Claude CLI `claude` | 2.1.221 | `loggedIn: false` | none | none | not used; do not retry |
| Gemini CLI `gemini` | 0.46.0 | Google OAuth, personal account (`oauth-personal`), cloud | free tier, not local; route currently unavailable | public or non-confidential inputs only | blocked 2026-09-14 19:10 PDT: `IneligibleTierError UNSUPPORTED_CLIENT`, the free Code Assist tier no longer accepts this client and asks for migration to Google Antigravity; that is Alex's account decision, no paid fallback |
| Hermes CLI `hermes` | v0.21.3 | root profile on Nous Research cloud; fleet-control profile on OpenRouter | subscription and credits, not local | internal data already within its profiles | deterministic local preparation when a task needs its device access; small prompts only |
| Codex CLI `codex` | 0.146.0 | OpenAI, 10 percent weekly credits left | scarce | internal | verifier and coordinator only |
| Ollama local | 0.32.4 | local on Alex-Agent-Mini, backup mini, MacBook Pro | free, verified local inference | anything | bounded extraction through the engine's routing policy only |
| Spark | absent | no binary, app or config on this machine | n/a | n/a | blocker: no Spark route exists here; continue without it |

## Assignments

One writer per file. A worker writes only to its named artifact; the integrator reads it and decides.

| Task | Worker | Artifact | Acceptance check | Status |
|---|---|---|---|---|
| Independent audit of git-tracked files for secrets, personal data, live state | Claude subagent | STATUS.md (result recorded by integrator) | no confirmed problem, or each problem fixed and re-audited | dispatched 18:52 PDT |
| Ollama daemon plist, warm-up commands, memory table, sleep and rollback notes for PC-2 | Gemini CLI | `~/.buzz/RESEARCH/GTM_CONSOLIDATION_20260914/WORKER_OUTPUTS/gemini-ollama-daemon.md` | reviewed by integrator against Ollama docs before any use; no action without PC-2 approval | blocked: route unavailable (see above); the integrator will draft this from Ollama documentation during phase 1 instead |
| Baseline commit, principal export, inventories, checklist, prepared changes | Claude (integrator) | listed in STATUS.md | guards pass; tests pass | completed |
| Deterministic preparation on devices (phase 1 and 2), e.g. listing Katherine's Chrome profile state or n8n flows | Hermes | to be named per task under WORKER_OUTPUTS | integrator review | not dispatched; nothing in phase 0 needs it |
| Bounded code and test tasks | Spark | none | none | blocked: route absent |
