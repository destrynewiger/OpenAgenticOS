# Byteport snapshot integration

This adapter reads the transferred Byteport SQLite snapshot without modifying it. It prepares local engine import review packets from owner-specific drafts. Names never establish identity: canonical LinkedIn profile URLs and normalized exact emails are the matching keys. Ambiguous matches and profile/source-ID conflicts stop that record. Historical Rootly source context is retained as provenance and never promoted to Byteport engagement. A do-not-contact record is excluded; do_not_call is preserved but does not suppress a LinkedIn review packet.

Preparation is not sending eligibility. Packets preserve pending approval, NOT_DISPATCHED, and fresh native identity checks. Routes, current employment, prior-contact checks, and sender identities still require the orchestration engine's action-time verification.

```sh
node --experimental-sqlite scripts/byteport-data-integration.mjs prepare \
  --source /Users/alex-byteport/Documents/Byteport-Data/2026-09-29-ccb86d8c/byteport-local-data/byteport.sqlite \
  --engine /Users/alex-byteport/gtm-command-center/data/gtm.db \
  --drafts /Users/alex-byteport/.buzz/data-byteport-routing-20261001/owner-drafts.json \
  --owners /Users/alex-byteport/.buzz/data-byteport-routing-20261001/owner-manifest.json \
  --output /Users/alex-byteport/.buzz/data-byteport-routing-20261001/integration-review.json
```

After review and applicable bounded approval, `apply --packet PATH --engine PATH --approved` creates missing local accounts and contacts and immutable source-to-engine mappings. Accounts match by exact domain only. Suppression, source context, and owner are attached to mappings. Existing contacts are not changed. Owner conflicts abort the transaction. A current engine contact with a matching exact identifier is used; the generic models' name-based merge functions are deliberately bypassed.

Provider adapters may call `recordReceipt` after initializing `INTEGRATION_SCHEMA`. An immutable action binding uses provider/action/action_ref/sender/canonical target and binds the exact payload and contact. Immutable observations use that action key plus observation_id. An uncertain observation can be followed by a confirmed observation without overwriting the original. Repeating a confirmation under another observation projects only once. Conflicting payloads are rejected. The contact must match the exact target and its imported owner must match sender.

Only `status: native_confirmed` with non-empty native_id and native_evidence containing exact sender, target, provider, native_id, action_ref, observed_at, source and payload_sha256 may produce a local activity projection and a prepared_review Byteport Attio outbox item. The caller must validate authentic provider evidence; this function checks evidence structure and binding but cannot authenticate provider readbacks itself. There are no sends, secrets, external writes, schedules or credential changes. prepared_review outbox means awaiting separately authorized native Attio execution/readback, not synced. Apollo and Amplemarket connectors are not implemented. Existing activity views are not wired to the new projection table. A provider listener, consumer and UI wiring are required before claiming live sync.

Tests: `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/byteportDataIntegration.test.js`.

## Native UI activity observation ingestion

`ingest-activities` records honest activity observations separately from generic provider-ID receipts. The original approved owner envelope is content-hash verified against its pinned batch SHA. Exact owner, canonical target, full approved copy and message SHA bind every observation. All nine approved targets are represented even if only some have native observations.

Accepted UI requests use `native_ui_verified_accepted`. Provider invitation IDs may be null; immutable `observation_id` is separately stored and never promoted to provider ID. Authenticated native sender evidence, exact target, Pending state, invitation-sent alert, screenshot reference and a native readback timestamp are required. Readback time is distinct from send time; send time stays null. UI evidence authenticity remains the ingesting operator's responsibility. Already-pending invitations use `already_pending_before_send_skipped` with before-action evidence and produce no outgoing review item. Unknown/running/cancelled job observations never imply sending.

Mappings require one exact engine contact and one matching imported owner. Unmapped or ambiguous identities stay contact-null, including Harry; ingestion never creates or merges contacts. A supplied conflicting contact ID is rejected. Accepted mapped activities produce a prepared-review Attio item locally. No Attio/provider API is called; Apollo/Amplemarket remain unsynced.

```sh
node --experimental-sqlite scripts/byteport-data-integration.mjs ingest-activities \
  --engine /Users/alex-byteport/gtm-command-center/data/gtm.db \
  --approved-batch /Users/alex-byteport/.buzz/data-byteport-routing-20261001/authorized-batch.json \
  --batch-sha256 89f6358985a9025f9000ec705e7d5c3e6b747d3875f0ef8d9ab23593fe3dd185 \
  --observations /path/to/verified-native-observation-array.json --approved

node --experimental-sqlite scripts/byteport-data-integration.mjs status \
  --engine /Users/alex-byteport/gtm-command-center/data/gtm.db \
  --batch-sha256 89f6358985a9025f9000ec705e7d5c3e6b747d3875f0ef8d9ab23593fe3dd185
```

Observation input fields: `observation_id`, `sender`, `target`, `payload`, `message_sha256`, `status`, nullable `native_id` and `contact_id`, and `native_evidence`. Native evidence fields for UI acceptance: `target`, `actor_owner`, `authenticated_identity_verified: true`, `native_sender_display`, `connection_state: Pending`, `alert: Invitation sent to ...`, `source`, `screenshot`, `readback_at` or `observed_at`, and nullable `provider_invitation_id`. Skipped already-pending evidence replaces alert with `pending_before_action: true`. Identical observations ingest idempotently; conflicting reuse of an observation ID aborts atomically.

`status` opens SQLite read-only, reports imported mappings and all approved activity targets with observed evidence, and explicitly reports external sync false. Nine focused tests cover matching, suppression, receipt reconciliation, nullable UI IDs, idempotency, exact approval binding, unmapped identity, skipped invitations and native browser-tool readbacks. After human approval, the operator applied six local identity mappings and ingested six activity observations: five accepted requests and one already-pending skip. All nine approved targets are tracked. Provider invitation IDs and original send times remain null where unknown. Attio, Apollo and Amplemarket remain unsynced.

Authenticated sent-invitation list readback uses `native_sent_invitation_verified_accepted` without invented UI screenshot or alert. It requires owner identity, native sender profile URL, native run/status receipt, exact matched invitation URL and list row containing Withdraw, native status/reason, approved message hash and readback time. Provider invitation ID stays null. A provider's ambiguous `delivery_verified` claim is not promoted to delivery; the projected event's delivery_state remains UNKNOWN. This path is tested and has no external writes.

`native_tool_ui_verified_accepted` handles native authenticated browser-tool readbacks with exact-copy and sender checks, invitation-sent toast and Pending state. It references the native run, status/messages artifact and immutable tool-message ID instead of fabricating a screenshot. Message SHA and exact target/owner binding remain required; nullable provider IDs and unknown delivery remain explicit. Nine focused tests pass across all observation paths.
