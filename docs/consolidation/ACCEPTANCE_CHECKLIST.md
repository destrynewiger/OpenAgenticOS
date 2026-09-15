---
ontology: true
type: workflow-spec
domain: gtm-command-center
summary: Phase gates and verification commands for the GTM consolidation; a gate is closed only with the named evidence
tags: [acceptance, gates, consolidation]
status: active
discovered: 2026-09-14
verified: true
---

# Acceptance checklist

Legend: [x] closed with evidence, [ ] open, [~] prepared and waiting for Alex's action-time approval. Standing gates apply to every phase: no external sends, no CRM writes, no paid commitments, no dispatch enablement, no scheduler retired before a verified replacement, no replay of uncertain writes, receipts preserved, no change to permissions, credentials, device trust, network exposure or principal authority without approval.

## Phase 0: foundation

- [x] gtm-command-center under local git with reviewed exclusions. Evidence: commit `8efed73`, 126 files, `git ls-files | grep -E 'db|execution-results|source-evidence|env$|provider-keys|conversion-evidence|sqlite|log$'` prints nothing.
- [x] Live data preserved on disk, untracked. Evidence: `data/gtm.db`, `data/execution-results/`, `data/source-evidence/` unchanged and ignored.
- [x] Principal, voice and channel sources exported with provenance. Evidence: `principals/PROVENANCE.json` (30 entries, 0 blockers), `principals/channel-matrix.json`.
- [x] Scheduler inventory with replacement and rollback requirements. Evidence: `docs/consolidation/SCHEDULER_INVENTORY.md`.
- [x] Worker routes discovered with provider, auth and data class before use. Evidence: `docs/consolidation/WORKER_ROUTES.md`.
- [x] Prepared approval-gated changes written, none executed. Evidence: `docs/consolidation/PREPARED_CHANGES.md`.
- [x] Independent secret audit of tracked files. Evidence: Claude subagent audit 2026-09-14 19:13 PDT found no credentials, keys, cookies, databases, receipts or binaries; every email, phone and URL in code is a test fixture; one judgment call (prospect names in tracked status prose) accepted while the repo stays local, and a pre-push hook now refuses remote pushes.
- [x] Test suite green after phase 0 files. Evidence: `npm test` 288 passed, 0 failed, 2026-09-14 19:00 PDT.
- [ ] Codex verification of the artifact paths listed in STATUS.md.

## Phase 1: inference node

- [~] PC-1 approved and applied: backup mini keeps Katherine's session and Chrome (idle-quit), loses ChatGPT, Codex and LM Studio.
- [~] PC-2 approved and applied: Ollama daemon bound to the backup's Tailscale address, models resident.
- [ ] Routing policy prefers the backup mini; `POST /api/routing/decision` for a bounded job returns READY on it with memory headroom above the reserve.
- [ ] One forced research job completes on the backup mini via `POST /api/research-queue/run-one`.
- [x] Night window runs with zero `unknown` receipts older than the lost policy age. Evidence: window of 2026-09-14 21:00 to 2026-09-15 06:32 PDT drained 172 starts, 102 completed, 70 holds, 0 unknown, engine never restarted (STATUS.md readback).

## Phase 2: queue and hands

- [ ] Job table with expiring leases in the engine; a crashed job releases within the lease TTL in a test.
- [ ] Principal and channel table enforced in routing code; a job with an unauthorized pair is refused with a named hold.
- [ ] One thin executor per device, pull-only, no database write access, identity receipt on every run.
- [ ] A test job for each of Alex, John, Katherine and Scott runs end to end in preparation-only mode and leaves a receipt.
- [ ] Katherine's canonical home chosen; the duplicate gateway retired with rollback recorded.

## Phase 3: plays

- [ ] Plays as ordered steps with dependencies and approvals.
- [ ] Toronto acceptance test: Katherine invite, wait for acceptance, John connect, Alex call and email, one CRM log entry, all preparation-only.

## Phase 4: dashboard

- [ ] Account list by name; account page shows signals, both research packets, and jobs grouped queued, done, mine.

## Phase 5: owner decisions

- [x] Kenna's device chosen and set up: the Victus (Alex's decision 2026-09-15; SSH from both controllers, Tailscale unattended, keep-awake, OpenCLI alias `kenna` with identity readback `mckennashade`, Hermes free chain). Open: screen preview needs PC-15b; the Muse prospect sheet exists in Alex's Drive and needs sharing with Kenna's Google account.
- [ ] John's 415 line bound on the Oakland mini with John present for sign-in.
- [ ] Provider keys decision for Sumble or Amplemarket.
