# Sender readiness readback

Observed September 9, 2026 at 5:04 PM Pacific. The local Command Center health endpoint responded successfully. None of the four senders has a verified current sending-capacity snapshot in the checked sources. This is an evidence gap, not proof their LinkedIn accounts are offline.

| Owner | Latest local dispatch receipt | Current preparation queue | Sending capacity |
|---|---|---|---|
| Alex | September 9 at 15:45 UTC, HELD: fleet paused; prior remote outcome unverified | 219 pending, 3,486 prepared | Unknown |
| Katherine | September 2 at 20:14 UTC, DONE: device/assignment readback, explicitly no provider opened | 8 prepared | Unknown |
| Scott | September 2 at 20:15 UTC, DONE: hostname/assignment readback, explicitly no provider opened | 6 prepared | Unknown |
| John | September 2 at 20:14 UTC, HELD: target already had active work | No current preparation rows | Unknown |

All latest dispatch receipts are older than the required 60-minute freshness window. Historical DONE receipts only prove device/assignment checks. The PAIR routing endpoint provides fresh inference/device telemetry, including device errors, but cannot establish logged-in LinkedIn identity, action capability, authorized sending scope or a complete outgoing queue. Historical queue statuses do not establish present availability.

Checked all 20 local assignment and 18 dispatch JSON files; current native SQLite preparation queue; read-only `/api/health` and `/api/routing/status`; canonical routing and executor configs. No provider opened, remote executor invoked, or security/config control changed. See `sender-readiness.json` for exact timestamps, counts and source paths.

## Concrete execution blockers

Canonical `config/outbound-routing-engine.json` still lists all four sender routes as blocked. Those declarations are historical; do not mark them ready from preparation counts. `principal-outreach-agent.js` requires matching authenticated principal/account alias, ready action gateway, approved surface, active authorization and exact Linki action scope. No checked receipt establishes those conditions now. Katherine's canonical sender ID is `maggie-sanchez` while the human-job owner is `katherine-talent`; exact personal identity remains unresolved in the configuration. Configured labels alone do not resolve that discrepancy.

The canonical Linki commercial compiler also routes ordinary commercial work only to Alex; John/Scott require exact directives and Katherine is restricted to recruiting there. Our preparation overflow does not expand that provider route or confer permission. Broadening provider selection requires an eligible sender snapshot and exact execution authorization while retaining principal, target, content, suppression and duplicate checks.

## Reusable capacity adapter contract

A safe adapter should read explicit native receipts bound to owner, canonical sender, authenticated profile URL/account alias, provider/action surface, device, observation time and receipt hash. Require a fresh complete outgoing-queue capture and a native limit or rate-window observation before reporting available slots. Keep account readiness and action-specific authorization separate: a reachable account is not authorization to send. Missing, stale, contradictory or incomplete evidence yields `unknown` and a reason; it never becomes zero backlog or unlimited capacity. Preparation and inference queues remain separate fields. Return the raw evidence references, freshness window and scope completeness so dispatch can validate the exact evidence again before execution.

Do not implement a permissive adapter that infers readiness from current signals: it would return unknown for all four principals. Next useful work is collecting supported read-only native account/action and queue receipts on each exact route, without lifting the fleet pause or replaying an uncertain job.
