---
ontology: true
type: workflow-spec
domain: gtm-command-center
summary: Overnight local research engine status, controlled lost-inference recovery policy, and readback endpoints
tags: [research, pair, inference, reservation, recovery]
related: [CONVERSION_WORKFLOW]
status: active
discovered: 2026-09-14
verified: true
---
# Overnight local research

## 2026-09-15 06:32 America/Los_Angeles: first full window after the recovery policy

The queue drained to zero before the 07:00 close: 172 starts, 102 completed (197 to 299), 70 categorized holds (369 to 439), zero unknown receipts, engine PID unchanged all night. Sam's Club (account 259) completed on attempt 2 at 21:41 PDT with attempt 1 preserved as lost. Effective pace was about one start every six minutes; the largest new hold category was source_quote_validation_failed (27 new). Both are recorded as phase 1 tuning candidates in docs/consolidation; nothing was changed during the window.

## 2026-09-14 16:52 America/Los_Angeles: controlled recovery for lost inference attempts

**DONE.** The global research reservation held by the Sam's Club job (`night-research-account-259`, attempt 1) was closed as `lost` and the queue is released for tonight's 21:00 window. Nothing was relabeled as completed, no inference was replayed, and no CRM, provider, outbound or spend effect occurred.

What happened. The attempt reserved the MacBook Pro at 2026-09-11 21:01:56 PDT over the synchronous `pair_native_mtls` transport, which destroys its socket at the 120 second deadline; the request timed out and the receipt was written as `unknown`. Every scheduler cycle since then re-read that receipt, found no code path that could ever close it, and kept the one-job reservation, so 172 queued accounts waited three days. The exact-native reconciliation the previous runbook demanded was impossible by construction: the transport has no job handle, and PAIR's `workloads-history.json` does not record engine chat completions at all (checked against the known completed runs of 2026-09-11 13:55 to 13:59 UTC and the 2026-09-14 23:21 UTC test extraction, none of which appear there). At 16:20 PDT on 2026-09-14 a Hermes session (`20260914_155250_428412`) ran `rm` on the receipt file; the database still held the reservation, so that deletion released nothing and removed evidence. Pre-edit copies of every file touched, plus the job row, attempt row and last receipt snapshot, are in `/Users/alex-byteport/.codex/snapshots/20260914T233114Z-lost-inference-reconciliation-pre-edit`.

Policy `byteport.lost-inference-reconciliation.v1` (`src/executionRouting.js`, `createLostInferenceReconciler`). An `unknown` receipt may become `lost` only when every gate holds: inference-only completion scope with no source task completed; a synchronous transport; no output identity on the receipt; age of at least 30 minutes since the timeout was observed (15 times the old transport deadline); a fresh authenticated fleet readback showing the executing node online, trusted, with valid telemetry no older than 120 seconds and zero pending workloads; and no running or queued entry for that node in the origin PAIR history window. The terminal receipt keeps every original field and adds `lost_at`, `recovery: attempt_abandoned_requeue_permitted` and a `reconciliation` block with the readback and history evidence. If the receipt file is missing, the durable attempt snapshot in SQLite is the source and the record is re-materialized at the native path; without any snapshot the hold stays explicit. `recover()` in `src/overnightResearch.js` then records `inference_outcome_lost_attempt_abandoned`, moves the job to `retry_wait` under the existing backoff, clears the reservation, and the next start is a new attempt with a new inference key. A completed, failed or already lost receipt is never rewritten, and the same key is never resubmitted. The inference deadline for bounded requests is now 300 seconds so a busy peer produces fewer uncertain outcomes in the first place. `prospecting-assembly-line/gtm-execution-results.js` admits a policy-reconciled `lost` receipt as terminal `FAILED` and holds any variant without the policy record, the readback, or with output identity.

Disposition of account 259. The engine's own recovery cycle applied the policy at 2026-09-14 23:50:27 UTC after restart (PID 29004): age 67.8 hours; MacBook Pro online, trusted, telemetry 8.3 seconds old, pending 0, no loaded models; origin history covers the window with no matches. Receipt `data/execution-results/inference/cf8bbfdc74762bcf425d5385f9059ce3f1c20a395764c42378d37135d277f5bc.json`, SHA-256 `31467aa7984a6235e8ac167281954d63f5b2f2070a76aa0acd548b85ec471b55`, source `durable_attempt_snapshot`. Job 259 is `retry_wait`, eligible from 23:52:27 UTC, attempt 2 will run in normal priority order.

Live verification. `POST /api/routing/decision` for a bounded job now returns READY on the MacBook Pro (10.1 GB free) with the two 16 GB minis excluded only for memory. `POST /api/research-queue/run-one` completed `night-research-account-723` (Pulse) on the MacBook Pro with `qwen3.5:2b` in 16 seconds, outcome `validated_source_findings`, result SHA-256 `728ade8b4846a3e7af436827a9f88ebef9488a8c8c268f25f2d9495038bf4675`. Queue readback afterwards: state `scheduled`, no active job, 738 jobs, 171 queued, 1 retry_wait, 197 completed, 369 held, next window 2026-09-15 04:00 UTC. Tests: 288 app tests pass (`npm test`), including 14 new tests for the reconciler, the scheduler release path, snapshot fallback, refusal, restart, and the collector.

Operator readback and control. `node scripts/reconcile-lost-inference.mjs --job <night-research job id>` prints the evidence and the exact receipt it would write without writing; `--apply` writes it through the same code path the engine uses. Inference receipts are immutable evidence: never delete or hand-edit them.

Operational owner: the existing GTM engine on Alex-Agent-Mini, `com.byteport.gtm-command-center`, loopback port 4100. This is not a second installation or dispatcher.

## Current verification state

2026-09-09 19:13 America/Los_Angeles: **DONE for deployed public research, verified-domain admission, Katherine listener repair and main-engine research receipt admission; HELD for end-to-end owner business execution.** This is running in the existing installation, not a prototype or second dispatcher. UI snapshot and bounded-compression refinements are under final verification, not yet deployed at this timestamp.

- Native API readback: 722 known account jobs, 510 queued, 209 held, three completed, zero active/unknown inference reservations. Counts change as the concurrent source migration imports records. This is the stored mixed-scope corpus, not a claim that every account is Byteport ICP or that the entire market has been imported.
- John: 81 queued account-research jobs, one completed, 89 held. Scott has11queued research jobs. These are research coordination lanes, not logged-in senders or dispatched external jobs.
- 203 holds are missing public company websites. Thirteen exact company domains were independently verified on official pages and admitted only to research snapshots through `data/verified-research-domains.json`; original account fields were not overwritten. Scale AI's earlier research-only site used26unanimous accepted linked source records. Anduril, Lambda and Figure remain unverified rather than guessed.
- Instacart and Cloudflare exceeded the bounded1MiB public HTML limit; SAS's fetch failed. Weights and Biases622 reached a compressed-HTML rejection before any inference reservation; that attempt remains held, with no replay. Scale AI and CircleCI's original free-form quotes failed validation; those original completed inferences are not replayed or counted as completed research. Six execution/evidence holds plus203domain holds total209.
- Existing preparation packets are displayed separately from researched accounts and morning proposals. Verified completed rows no longer show an instruction to await another release.
- Deployed domain integration verification:242/242app tests and4/4transport tests passed. Independent review caught a terminal manifest recheck bug before deployment; regressions verify actual completion and removal-mid-run hold without replay. Native verification passed for all three completed jobs. Original baseline accounts, contacts, signals, tasks, quotes and tech rows remain byte-identical; later imports are preserved.

## Real completed research

| Company | Actual PAIR machine / model | Checked public sources | Observed result |
|---|---|---|---|
| Genesys | Byteport backup / `qwen3.5:2b` | `https://www.genesys.com/`, `https://www.genesys.com/company/careers` | No qualifying finding in this bounded source window; no proposals |
| Box | MacBook Pro / `qwen3.5:2b` | `https://www.box.com/`, `https://careers.box.com/en/` | One grounded hiring-context finding; Katherine account-research proposal, no matched talent contact |
| Groq | MacBook Pro / `qwen3.5:2b` | `https://groq.com/company`, `https://groq.com/` | No selected finding; preserved exact existing Fares Takieddine/Alex proposal, cancelled Halo explicitly prohibited |

Both exact runs are `DONE` / `public_research_only` in GTM receipt `gtm-execution-receipt-cb9383fa7931e60fdc1b1ca6`, read at 18:36:29 PDT. Genesys result SHA-256: `52aac45da960f0032251f2fad701fc3c5643c591b461311a40116e54f4224e7d`; Box: `b31649f128256ae3533e303370ca1f696ee632e41d696cd9e9589768f566e0c0`.

Groq was admitted by exact main receipt `gtm-execution-receipt-da9258c4b5aa5865460a3ef7`, read19:02:16PDT. Result SHA256 `c76f647656d4b07781a436772777665f1bd198e561e26f13e608113a807a7e81`. Named person count is now one: Fares Takieddine, an existing Alex proposal requiring current identity/contact/event checks, not newly verified intent. Box hiring navigation is context, not proven purchase intent. No claim of hundreds of outreach-ready people is made.

The Genesys collector initially rejected a legitimate 650-character source slice ending in a space. A window-specific nonblank bound now accepts exact source slices without trimming their bytes; all hashes, request metadata, selected evidence IDs and native receipts remain checked. The original result was admitted without rerunning inference. A separate ownership bug was fixed: a prior plan for one person no longer suppresses evidence-backed proposals for unrelated people at the same company; already-planned and suppressed people remain protected.

## How it runs

```text
All known accounts + linked people + source provenance
  → one durable company research job (avoid repeating a company per person)
  → 21:00–07:00 Los Angeles; minimum 120 seconds between starts; one active
  → bounded first-party public-page GETs with pinned DNS and access controls
  → admitted Qwen 3.5 2B on a healthy, authenticated PAIR machine
  → exact source quotes + original native inference receipt verified
  → immutable research result admitted by the main GTM collector
  → named person / owner / play / evidence proposals in Work Queue
```

The Qwen model selects from at most eight deterministic exact source clauses and returns at most two IDs; the engine expands only those validated selections. It does not browse, use external tools, or send outreach. This keeps a small local model inside a verifiable task instead of asking it to generate free-form quotes. Earlier free-quote receipts retain their original strict contract. Model qualification, exact digest checks, privacy constraints and existing routing defaults remain unchanged. Unavailable or overloaded machines are excluded.

An unknown inference outcome keeps its reservation and stops further research release until it is reconciled: either the exact native result arrives, or the controlled policy above records the attempt as lost after 30 minutes with a live idle readback of the executing node, and the account re-queues as a new attempt. A completed inference is not replayed to republish its result. Failed public fetches and missing identities are visible holds. Completed account results remain immutable; later source changes are flagged `refresh_needed`, not silently rewritten.

At this deliberately conservative pace, a ten-hour window admits at most 300 starts; hundreds of accounts can require multiple nights. The currently imported corpus is not a claim to cover the entire market or to have qualified every account.

## Readback and monitoring

- UI: http://127.0.0.1:4100/#/planned
- Queue: `GET /api/research-queue`
- Jobs: `GET /api/research-queue/jobs`, with owner/status filters and pagination.
- Exact result: `GET /api/research-queue/jobs/:id`
- Main engine receipts: `GET /api/execution-results`; research uses `local_research_receipt` / `public_research_only`.
- Native verifier: `scripts/verify-night-research-live.mjs`.
- Lost-inference reconciliation (dry run by default): `scripts/reconcile-lost-inference.mjs --job <id> [--apply]`.
- Existing Codex heartbeat `pair-routing-and-gtm-completion-watch` remains active every 15 minutes, now strictly read-only. It reports meaningful verified completions, failures or required action and stays quiet when unchanged. It is not a second job scheduler.

## Separate gates that research does not bypass

The legacy external-account queue remains under its exact operator pause. John/Katherine/Alex Hermes profile listeners, authenticated destinations and durable native-run admission require their own repair and verification; no account route is declared ready from model inference. Nothing was sent, added to a provider sequence, written to CRM, or published by this research worker.

Direct authenticated Tailscale SSH to Oakland `100.95.103.98` now returns `Alexs-Mac-mini.local`. The final read-only check still found `/dev/console` owned by `root`, no `gui/501`, and no PAIR listeners on 14318/14322. Sign in to the existing `destrynewiger` desktop session; the installed PAIR owner retries every 60 seconds. This is not a Tailscale-reset requirement. No alternate background installation or security bypass was created.

Katherine's approved private-listener repair is DONE. Only `platforms.api_server.extra.host` changed to`100.108.229.31`; port8378, credentials and other parsed settings were preserved. Native childPID17634 listens on that exact Tailscale address, launchPID17627. Signed `/p/katherine` capabilities and exact existing completed-run GET pass; wrong `/p/main` returns404. Snapshot: `/Users/byteport/.codex/snapshots/20260910T014840Z-before-katherine-private-listener-repair-b9f395da`.

The normal MacBook peer alias still points to obsolete`100.90.155.111:8377`. Its Katherine-only consumer correction is prepared, NOT executed, in `.unlazy/katherine-peer-route-prepared.json`; full audit in `.unlazy/katherine-auth-readiness.md`. Preserve the existing key and operator pause. Whole MacBook config snapshots are prohibited because it contains credentials; recovery stores only nonsecret peer fields. Do not confuse MacBook's empty local fleet database with Oakland's paused69-job legacy ledger. John standalone API/profile admission and Scott durable-run support remain unresolved. No full owner execution route is declared ready.

Toronto, Philadelphia and San Francisco event leads are preserved in `data/research-opportunities.json` as unverified opportunities. Partner status, date, venue, capacity and Luma publication are not invented. Existing MacBook Hermes ownership must be checked before duplicate event work. The engine's live Amplemarket and Sumble feed adapters remain unadmitted; imported data is not live provider synchronization.

Recovery artifacts: consistent pre-run SQLite backup `.unlazy/gtm-before-first-night-research-20260909T1754.sqlite` (quick_check=ok), and deployed domain-source snapshot `/Users/alex-byteport/.codex/snapshots/20260910T020005Z-verified-domain-research-deploy-c252d26d`. The existing app was reloaded only after verifying zero active or unknown inference reservations; native19:01readback shows NodePID18423 listening only on127.0.0.1:4100. Do not restore whole directories or overwrite newer imports to roll back this worker.
