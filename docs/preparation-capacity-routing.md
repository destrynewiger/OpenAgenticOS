# Preparation ownership and timing

The active `src/gtmPipeline.js` reconciliation path now prefers the existing task-purpose owner, then selects a less-loaded eligible preparer if the preferred queue contains at least 20 pending jobs and another queue is at least 5 jobs shorter. This is a deterministic queue-depth heuristic, not measured time-to-send. Defaults live in exported `PREPARATION_ROUTING_POLICY`; a caller can pass `reconcilePipeline({ preparationRouting: { preferred_pending_limit: 20, minimum_queue_advantage: 5 } })`. Invalid thresholds fail before writes.

The running pipeline uses these defaults without a separate routing script. It counts current pending preparation jobs already in SQLite, adds new assignments to that count within the same reconciliation, and excludes held/prepared work. Stable evidence keeps an existing assignment pinned, so periodic polling or draining a queue cannot reopen prepared work or oscillate owners. Material source changes permit reassessment. Existing prepared artifacts are retained.

Commercial preference is Alex, with Katherine and Scott available for local preparation overflow. Event preference is Scott, with Alex and Katherine available. Recruiting preference is Katherine, with Alex available. The task's purpose and play stay unchanged when a preparer changes. These are preparation responsibilities, not permissions to send through that person's profile.

John participates only when an exact-person, non-held Byteport source explicitly contains `byteport_preparation_scope: true` and `eligible_preparation_owners: ["john-bacchi"]`, or an existing explicit owner assignment selects him. A generic source mentioning John is insufficient. Explicit owner bindings, conflicting bindings, suppression and non-Byteport scope never get capacity reassignment.

The source evidence stores the policy, preferred and selected owner, queue depths and reason. `/api/pipeline/jobs` exposes this as `preparation_routing`. Every job still has `execution_state: held`, `business_completion_confirmed: false`, and existing account, eligibility, principal and provider gates. Queue counts do not prove a sender is online or able to send. Native dispatcher and provider receipts remain required for business completion.

Verification: `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/preparationRouting.test.js test/gtmPipeline.test.js test/pipelineRuntime.test.js`.
