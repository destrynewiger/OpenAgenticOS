# GTM pipeline: running repair and remaining execution gaps

Status: **DONE for the deployed data/queue/preparation repair; HELD for the full live-sourcing and remote-business-execution request.**

Native readback: 2026-09-09 16:30:22 PDT. This is a dated snapshot; preparation counts continue changing automatically.

Existing application: `/Users/alex-byteport/gtm-command-center`, `http://127.0.0.1:4100/#/planned`. Existing LaunchAgent `com.byteport.gtm-command-center`, production Node `/opt/homebrew/bin/node` v26.5.0. No new environment, provider account, cloud route, model installation or browser-profile change.

## What was broken

| What Alex saw | Actual source and defect | Running correction |
|---|---|---|
| 571 accounts vs 180 vs 150 | Database total vs two graph display caps, with unlabeled subsets | Shared totals on the screens; graph reports shown, matching and total populations |
| 1,082 map people and 75 queued | People attached to 150 displayed accounts; queue count used a separate population | Explicit displayed people and displayed/global queue counts |
| Exactly 100 signals | Hard API limit; missing-data records occupied the first page | SQL filters before pagination, total counts and next/previous controls |
| 66 work-today accounts, 444 needing research | Legacy account ranking and missing-data buckets, not scheduled jobs | Owned Work Queue with explicit next actions, stages and separate preparation/execution states; old data retained |
| Thousands of Apollo/Amplemarket prospects | The two local files inspected each contained the same 3,483 engine contacts, formatted for different destinations | Coverage-only manifests; neither file imported as another population |
| Empty ready-to-sequence export produced all contacts | An explicit empty account selection fell back to every account | Empty selection now exports headers only; suppressed/blocked accounts excluded |
| Idle owner lanes and zero remote jobs | No durable person/account/owner/play preparation ledger connecting these sources to the execution-result collector | Source-backed intake, prioritized owner jobs, immutable packets and accepted preparation receipts |

The old database includes June incident-management/Rootly/PagerDuty material. A stored account is not necessarily a qualified Byteport target. This repair does not silently rewrite or activate that history.

## Reconciled population

| Population | Observed count | Meaning |
|---|---:|---|
| All stored accounts | 634 | 571 original + 63 additive source-backed account rows |
| All contact rows | 3,731 | 3,483 original + 248 additive contact rows |
| Conservatively deduplicated people | 3,639 | Read-time personal email/LinkedIn matching without conflicting names |
| Duplicate contact rows | 92 | Preserved, not deleted |
| Explicit Byteport-linked accounts / people | 122 / 250 | Source-linked candidates, not completed qualification |
| Non-gap signal records | 1,273 | Mostly historical observations; not automatically buyer intent |
| Missing-data records | 2,071 | Data gaps, not sales signals |
| Existing phone call queue | 75 | Phone queue, not all owner jobs |
| Existing open task rows | 2,360 | Original legacy tasks preserved |
| Unresolved source records | 69 | One account, 11 person rows, 57 screenshot observations |
| Current preparation jobs | 3,719 | 478 Byteport-scope candidates and 3,241 legacy-scope review jobs; includes person/account contexts and account gaps |

Do not add these populations together. People, account-person jobs, source rows, signal observations and provider-format copies have different counting units.

Imported only the two explicitly Byteport CSV members of the pinned `prospecting_exports_bundle.zip`, plus the existing September 8 community and Scott play plans. The four supplied screenshot files contain three unique images; 62 technology observations were retained. Five matched existing accounts and became explicitly unverified screenshot observations; 57 remain visible in unresolved intake. Screenshot “Today” has no resolved event date/timezone and is not a live Sumble sync.

## How work flows now

```text
Pinned local sources + existing database
                 |
       identity / suppression checks
          /                     \
 unresolved intake       linked account/person evidence
       HELD                        |
                        owner + original play + priority
                                   |
                    local preparation (100 per 60-second cycle)
                                   |
                    immutable packet + SHA-256 + receipt
                                   |
                       durable, no-clobber outbox
                                   |
                 existing GTM execution-results collector
                    accepted: preparation_only
                                   |
             LIVE RESEARCH / REMOTE BUSINESS EXECUTION: HELD
```

The Mini runs deterministic preparation without a model or provider calls. This is the simplest suitable executor for identity reconciliation and evidence packaging. The 100-packet batch is a preparation capacity, not a promise of 100 researched accounts or sent messages per minute.

The scheduler runs inside the existing app every 60 seconds. Source fingerprints and semantic job fingerprints prevent unchanged intake/preparation from repeating. Updated evidence creates a new immutable packet revision; older receipts remain auditable. Current prepared counts refer to current revisions, not all historical packet revisions.

Work Queue refreshes every 60 seconds, preserves filters and does not interrupt an open evidence panel. `View evidence` opens the stored packet, provenance, blockers, integrity result and accepted receipt.

## Owner plans actually recovered

| Owner | Source-backed named plans | Actual disposition |
|---|---:|---|
| Alex | 19 community plans, plus commercial triage backlog | Proposed; preparation completed for all 19 |
| Katherine | 8 community-event plans | Original event play preserved, not rewritten as recruiting; preparation completed |
| Scott | 6 SF media-upload qualification plans | Original people, questions and source URLs retained; preparation completed |
| John | 0 confirmed named targets | No matching exact Gradient assignment found in bounded existing-source review; not manufactured |

All 33 proposed plans were read back individually from the running API: owner and original play matched their exact linked source, artifact integrity was true, and the main GTM collector included each artifact receipt. Halo remains cancelled; community packets require an active future event, current capacity, identity and channel-history verification. Scott's workflow matches are hypotheses, not current buying intent.

The full queue assigned 3,705 preparation contexts to Alex, eight to Katherine and six to Scott. Those large triage counts are not accepted human assignments and are not “work due today.” The due-date field is the date a preparation packet was processed; blank means backlog.

## Verification observed

- Full offline suite: **118/118 passed**, zero failures, using the production Node binary; provider network calls disabled in the suite.
- Existing production LaunchAgent restarted in place; PID 71907 observed running.
- Read-only live verifier passed: SQLite quick-check, exact preservation hashes for original rows in 11 tables, metric/count reconciliation, source coverage, artifact integrity, all 33 owner plans and native collector receipts.
- Native browser: Signals page 101–200 of 1,273 opened; Memory Map showed 150 of 619 at its earlier readback; after final intake Work Queue displayed 634 accounts, 3,639 unique people, and Katherine's eight exact jobs. Opened Ryan Matsumura's event packet and read its accepted preparation receipt and Halo restriction.
- At 16:30:22 PDT: 100 current-revision packets prepared, nine accepted preparation batches across revisions. Main collector receipt: `gtm-execution-receipt-1abc2e7783f3c9a55d7dbdfc`.
- Example Scott packet: `gtm-prep-1fbe9326f01c8bb22ba7f74a`, Julia Enthoven, receipt `gtm-receipt-082f1de00a702dd4c56fe977`, artifact SHA-256 `ee729f9ce627f110f08279bd7c7d461ac705ef4ff0db3f1a16e600a915b81bc5`.
- **Zero remote dispatches or business completions from this preparation pipeline. External actions=0, provider mutations=0, spend=0.**
- Existing fleet runtime remained byte-identical: SHA-256 `323db250c3dbe5269bd63f9afa5a341fb4df04ac9c98379dc23ef3a3f07368f2`.

Reproducible checks, run from the existing app directory:

```sh
/opt/homebrew/bin/node scripts/verify-pipeline-offline.mjs
/opt/homebrew/bin/node --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-pipeline-live.mjs
/opt/homebrew/bin/node --experimental-sqlite --disable-warning=ExperimentalWarning scripts/reconcile-sources.mjs --check
```

These checks do not run model benchmarks, dispatch canaries or send outreach.

## What remains genuinely HELD

1. **Current Sumble and Amplemarket feeds are not connected.** Native configuration reports unavailable source credentials/connections, and no admitted signal-feed adapter is running. Historical CSVs and supplied screenshots cannot prove current provider intent. A connection and bounded feed/cursor mapping are still required; no secret was searched for or exposed.
2. **Automatic research and remote business execution are not delivered by this preparation worker.** A prepared packet is input to a future admitted executor, not the result of research. Existing owner routes still require verified destinations and eligibility; the preparation ledger deliberately does not enqueue into the paused legacy dispatcher.
3. **The fleet operator hold is still active.** The old uncertain job remains retired without replay. Do not clear the whole pause, reroute the old queue or enable security/listener permissions as a side effect of intake. Any permission/security change requires exact action-time authorization.
4. **Healthy PAIR nodes are not accepted owner routes.** At 16:30 PDT, Mini/MacBook/backup/Victus reported online, Oakland timed out, and Destry HP reported an authenticated-request failure. This is telemetry, not best-model qualification or an end-to-end business completion guarantee. Existing execution history still includes failed and held jobs; those were preserved, not painted green.
5. **John needs an actual eligible named assignment.** His existing rule is an exact Gradient-network/re-engagement lane, not a destination for arbitrary overflow. Katherine's separate three-first-name recruiting handoff also needs identity resolution; it was not imported as guessed people.

The full requested autonomous company workflow is therefore **not complete**. The data/queue repair is deployed and running; current-source acquisition, admitted research execution, exact-owner dispatch and native business receipts are the remaining operational links. A global “resume everything” would not solve those missing links.

At 16:31 PDT the native execution history contained 96 results: 67 DONE, 18 HELD and 11 FAILED. DONE includes preparation and inference, not business delivery; confirmed business completions were zero. The 11 failures were ten historical inference failures and one Attio scheduler failure (09:00 PDT, HTTP 429 usage limit). These are not failures of the new preparation worker.

Exact-owner prerequisites, to revalidate immediately before a bounded repair:

| Owner | Existing remaining prerequisite |
|---|---|
| Alex | Listener freshly observed on obsolete `100.106.243.19:8377`; registered MacBook peer for this Mini still unresolved in the existing report |
| John | Last recorded `/p/john-bacchi` returned 404; profile multiplexing would also activate messaging/cron, so requires deliberate single-owner migration |
| Katherine | Last recorded profile listener 8378 bound the obsolete Backup address; exact-principal alias/authentication and durable Runs readback still unresolved |
| Scott | Last recorded exact profile reachable, but durable run idempotency not advertised |

Remote prerequisites above are from the earlier-today [fleet status report](/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/PAIR_LIVE_STATUS.md:128), not new remote probes during this repair. Only Alex's local listener was freshly checked. A listener or policy change is a security-sensitive action; it must not silently release old jobs or activate another principal's messaging.

## Workstation changes and recovery

Changed the existing app's source/API/UI/export code; added provenance and preparation tables, local receipt outbox, verification scripts and source-evidence files. Imported only verified bounded sources. Existing model tags, Hermes defaults, OpenViking, cloud accounts, financial workflows and security controls were untouched.

Recoverable snapshots:

- Before initial intake: `/Users/alex-byteport/.codex/snapshots/20260909T232138Z-gtm-immediate-pre-intake-f8a88c38`
- Before owner-play intake (DB/WAL/SHM and app files): `/Users/alex-byteport/.codex/snapshots/20260909T232814Z-gtm-before-owner-play-intake-8a1e29b8`
- Final source/startup snapshot: `/Users/alex-byteport/.codex/snapshots/20260909T233010Z-gtm-owner-play-prestart-8736037b`

Snapshot hashes were verified. Restoring a database would overwrite subsequent state and must be a separately bounded recovery action, not an automatic rollback. No nontrivial user data was deleted.
