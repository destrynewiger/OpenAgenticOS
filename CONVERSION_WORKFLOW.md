---
ontology: true
type: workflow-spec
domain: gtm-command-center
summary: Reply-to-booking operating workflow for conversion evidence review and its preserved operational holds
tags: [conversion, workflow, holds]
related: [NIGHT_RESEARCH_STATUS]
status: active
verified: true
---
# Reply-to-booking operating workflow

Owner: existing GTM engine and its PAIR routing/completion heartbeat. No second environment, scheduler or outbound dispatcher.

## What counts

Research accepted → provider-verified outbound → human response → useful next action → calendar invitation → guest accepted → actual meeting outcome.

Every arrow requires its own evidence. Research, drafts, warm-up replies, OOO, connection accepts, acknowledgements, calendar acceptance and attendance are different states. Never calculate a conversion rate without a complete deduplicated sent cohort and matching channel coverage.

## Hourly conversion evidence review

The existing 15-minute heartbeat checks whether source observations in `data/conversion-evidence.json` need an hourly refresh. If less than one hour old, skip provider reads unless an actionable new reply is already observed. This scheduled review is not a provider webhook or continuous sync.

1. Read the existing evidence manifest and `/api/conversion-queue`. Preserve original provider IDs, relationship owner, historical evidence and pending reply batch. Review the highest-priority ten conversations at most.
2. Prefer signed-in local Composio CLI. Verify Alex Gmail principal and Byteport Attio workspace before reading. Read selected native Gmail threads and Alex/Jayram calendar events; use read-only authenticated Amplemarket browser UI if the CLI lacks that provider. No credentials, login/permission changes, sends, sequence enrollment, lead disposal or financial actions.
3. Confirm newest inbound/outbound, human versus automated content, intent, suppression, exact calendar/event/attendee, and owner. A CRM Interested label is insufficient. Resolve new replies ahead of cold preparation; retain Alex/Jayram as relationship owners and keep agent execution lanes separate.
4. Preserve incomplete channel coverage. Do not replace an unread source with a zero count, bump its observation date, or turn an existing draft into sent. Native event dates and source observation dates must remain separate.
5. Snapshot the existing local manifest before editing. Update only verified rows with apply_patch. Preserve declined entries, source references and old rows if a source is unavailable. Validate with `buildConversionQueue` or `readConversionQueue` from `src/conversionQueue.mjs`; reject unavailable output. The endpoint reads this file without a service restart. Read `/api/conversion-queue` back to verify exact updated rows.
6. Prepare local follow-up copy or a bounded CRM/calendar change packet when needed. External sends or provider writes require the applicable exact action-time approval. Reconcile uncertain outcomes through the original transport; do not retry to get a prettier counter.
7. Stay quiet when unchanged, non-actionable, or the same approval is pending. Notify only for a new substantive response, time-sensitive booking issue, accepted meeting, verified outcome, failure, or a new required decision. Name actual evidence; never claim a future scheduled review already ran.

## Current next actions

- Kestroll: preserve September 14 16:30 PDT appointment. Jayram verifies acceptance and prepares. Do not create a duplicate invitation or assume guest attendance.
- Tim Frazer: reconcile September 9 introductory feedback meeting outcome; do not call it an unrequested demo or chase an already booked slot.
- Jaideep: explicit demo request, followed up September 13 19:13 PDT. Wait; a new inbound can override cooldown. Recheck before another send.
- Abhishek Dabhi / Cavallo Technologies: excluded by Alex on September 22, 2026 because Cavallo is not a Byteport target account at present. Do not prospect, follow up, monitor for conversion, or propose bookings for this account until Alex explicitly requalifies it. Preserve historical sends in `data/conversion-exclusions.json` and the immutable send receipts; this is an account-fit exclusion, not a recipient decline.
- Pierluigi: September 21 12:06 PM PDT design-angle reply is verified SENT in Gmail (message `1a0c55cd009d9f56`, thread `1a05a8534042345b`). September 22 native readback found no newer inbound and one old September 7 draft that repeats the same offer. Await a response; do not replay the consumed September 14 send or send the old draft as a duplicate. Partner/speaker opportunity, not buyer intent; sent does not prove delivered or read.
- August: current hardware/software question was answered; check originating LinkedIn thread before follow-up.
- Ruurtjan: resolve originating thread/recipient before booking action; no invented address.
- Bauplan: preserve one canonical Mattia referral thread; no duplicate intro.
- Fluidstack: declined and acknowledged; do not chase.

## Preserved operational holds

The explicit legacy fleet pause is separate from conversion work; do not release, replay, bypass or relabel it. The Sam's Club unknown inference reservation (account 259, attempt 1) was closed as `lost` on 2026-09-14 at 16:50 PDT under `byteport.lost-inference-reconciliation.v1`, documented in NIGHT_RESEARCH_STATUS.md; the account re-queues as a fresh attempt and the overnight pipeline is released for the 21:00 window. 197 accepted research records do not prove any outreach was sent. Inference receipts are immutable evidence: never delete or hand-edit them. Uncertain outcomes are reconciled by the engine itself or through `scripts/reconcile-lost-inference.mjs`.
