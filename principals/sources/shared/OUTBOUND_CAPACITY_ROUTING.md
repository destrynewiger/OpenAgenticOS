# Timing-aware commercial routing

Local preparation is implemented in `outbound-assignment-engine.js`. No account configuration, provider authorization or deployment is changed.

Acceptance checks: `node tests/outbound-capacity-routing.test.js`, `node tests/linki-routing-policy.test.js`, and `node tests/will-outreach-agent.test.js`. All must exit zero. Read final diff before integration.

## Adapter contract

Pass these additional fields to `compileAssignments(input, { now })`:

```json
{
  "capacity_routing": {
    "enabled": true,
    "max_snapshot_age_minutes": 60,
    "max_preferred_wait_minutes": 30,
    "purposes": {
      "demo": {
        "lane_family": "commercial",
        "principal_ids": ["alex", "VERIFIED_KATHERINE_PRINCIPAL_ID", "scott-n"],
        "play_id": "demo"
      }
    }
  },
  "principal_availability": {
    "alex": {
      "queued_action_count": 4,
      "completed_today": 1,
      "next_available_at": "2026-09-09T23:00:00Z",
      "observed_at": "2026-09-09T23:00:00Z",
      "evidence_reference": "native-queue-and-completion-receipt"
    }
  }
}
```

Each prospect must carry `task_purpose` matching a purpose entry. The ordered principal list explicitly defines eligible identities, best fit first. Do not copy the placeholder ID into production. Verify Katherine's principal and account mapping; this policy does not equate Katherine with Maggie. Map event invitations and demos separately when their preferences differ. Commercial scope still requires Byteport ICP, resolved person/LinkedIn identity and suppression clearance. Recruiting behavior remains independently scoped.

Every candidate needs all five availability fields. Counts must be nonnegative integers; dates and evidence reference are mandatory. Missing, stale and future-observed snapshots cannot establish availability. Every capacity-routed candidate also needs an explicit nonnegative integer `daily_capacity`, ready assignment state and nonempty account alias in `input.principals`.

The adapter must supply an authoritative current backlog on **each run**, covering existing queued actions across prior batches, plus native completions for the current operational day. `completed_today` must use the same operational day/timezone as the queue source and daily limits. The engine seeds usage from queued plus completed and increments it for each new assignment. `capacity_usage` reports projected totals, not delivery. Persist accepted reservations in the authoritative queue before another compiler run; do not count the same reservation both in backlog and as a new event. Compilation alone is neither queue acceptance nor delivery. Concurrent adapters must serialize reservation commits or use an atomic capacity ledger; this pure function does not lock external state.

Selection keeps the first eligible candidate able to work within the preferred wait threshold. If none meets it, it recommends the earliest available eligible candidate. Future availability produces a hold rather than a ready action. Fresh capacity is required again at execution. Returned `route_rationale` includes preferred/selected principal, purpose, candidate blockers, time and evidence reference. When no verified candidate exists, the hold retains the candidate details.

## Hard gates

Linki still requires fresh Attio eligibility. John/Scott exact target/action/content directives remain required and cannot be redirected by this policy. Other Linki commercial profiles receive a blocked recommendation; adding them to a purpose list cannot authorize the provider. Provider execution remains subject to existing action approval and readiness checks. No ready configuration is broadened here.

Scott's commercial work uses the commercial lane. Only an explicitly mapped `investor_or_chief_of_staff` purpose/lane uses that separate lane. Same-person same-lane assignments are deduplicated across existing assignments **and within this batch**, including different senders. Existing legacy investor-lane entries require careful migration if their original task was commercial; do not change historical lane meaning without provenance.

Without `capacity_routing.enabled=true`, existing selection behavior remains, apart from the commercial lane correction and in-batch dedupe fix. Signal ranking, predecessor receipts, blank connection requests and independent recruiting admission are unchanged.

## Verification evidence

2026-09-09: focused capacity scenarios, existing Linki policy tests and existing Will outreach tests passed locally. This is implementation evidence only; no live provider execution or deployment was attempted.
