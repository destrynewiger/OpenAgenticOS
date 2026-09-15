import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLostInferenceReconciler, localWorkloadHistory, LOST_INFERENCE_MIN_AGE_MS, LOST_INFERENCE_POLICY } from '../src/executionRouting.js';

const NODE = 'c7f53a30-2eea-4b85-b4d0-5198f34918a5';
const KEY = `night-research|${'f'.repeat(64)}`;
const NOW = '2026-09-14T23:00:10.000Z';
function unknownReceipt(overrides = {}) {
  return { schema_version: 'byteport.routed-inference-result.v1', job_id: 'night-research-account-259-attempt-1', idempotency_key: KEY, request_sha256: 'd'.repeat(64),
    state: 'unknown', started_at: '2026-09-12T04:01:56.811Z', observed_at: '2026-09-12T04:03:56.900Z', completion_scope: 'inference_only', source_task_completed: false,
    node_id: NODE, node_name: 'MacBook Pro', model: 'qwen3.5:2b', model_digest: '3'.repeat(64), transport: 'pair_native_mtls', decision: { state: 'READY' },
    external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0, error: 'PAIR request deadline exceeded', recovery: 'readback_required_no_automatic_resubmit', ...overrides };
}
function liveNode(overrides = {}) {
  return { id: NODE, uuid: NODE, name: 'MacBook Pro', online: true, trusted: true, telemetryValid: true, telemetry_at: '2026-09-14T23:00:00.000Z', pending: 0, loaded_models: [], transport: 'pair_native_mtls', ...overrides };
}
function harness({ stored = unknownReceipt(), node = liveNode(), history = { source: 'origin_pair_workloads_history', matches: [] }, minAgeMs } = {}) {
  const store = new Map();
  if (stored) store.set(KEY, stored);
  const calls = { fleet: 0, reconcile: 0, writes: [] };
  const reconcile = createLostInferenceReconciler({
    readReceipt: key => store.get(key) ?? null,
    writeReceipt: (key, value) => { calls.writes.push({ key, value }); store.set(key, value); },
    readFleet: async () => { calls.fleet++; if (node instanceof Error) throw node; return { checked_at: '2026-09-14T23:00:05.000Z', nodes: node ? [node] : [] }; },
    workloadHistory: () => history,
    reconcileExecutionResults: async () => { calls.reconcile++; },
    ...(minAgeMs === undefined ? {} : { minAgeMs }),
  });
  return { reconcile, store, calls };
}

test('lost reconciliation writes a terminal lost receipt with live evidence and never a completion', async () => {
  const h = harness();
  const result = await h.reconcile({ idempotencyKey: KEY, now: NOW });
  assert.equal(result.state, 'lost'); assert.equal(result.reconciled, true);
  assert.equal(h.calls.writes.length, 1); assert.equal(h.calls.fleet, 1); assert.equal(h.calls.reconcile, 1);
  const written = h.calls.writes[0].value;
  assert.equal(written.state, 'lost'); assert.equal(written.lost_at, NOW); assert.equal(written.completed_at, NOW);
  assert.equal(written.recovery, 'attempt_abandoned_requeue_permitted');
  assert.equal(written.job_id, 'night-research-account-259-attempt-1'); assert.equal(written.request_sha256, 'd'.repeat(64));
  assert.deepEqual(written.decision, { state: 'READY' }, 'original routing decision is preserved');
  assert.equal(written.reconciliation.policy, LOST_INFERENCE_POLICY);
  assert.equal(written.reconciliation.reason, 'synchronous_transport_deadline_no_terminal_delivery');
  assert.equal(written.reconciliation.receipt_source, 'stored_receipt'); assert.equal(written.reconciliation.receipt_file_present, true);
  assert.equal(written.reconciliation.node_readback.pending, 0); assert.equal(written.reconciliation.node_readback.online, true);
  assert.equal(written.reconciliation.result_recoverable, false); assert.equal(written.reconciliation.replay_of_this_key_permitted, false);
  assert.ok(written.reconciliation.age_ms >= LOST_INFERENCE_MIN_AGE_MS);
  assert.ok(!Object.hasOwn(written, 'result')); assert.ok(!Object.hasOwn(written, 'result_sha256')); assert.ok(!Object.hasOwn(written, 'response_id'));
  assert.equal(h.store.get(KEY).state, 'lost');
});

test('below the policy age the receipt stays unknown and no fleet readback or write happens', async () => {
  const h = harness();
  const result = await h.reconcile({ idempotencyKey: KEY, now: '2026-09-12T04:13:56.900Z' });
  assert.equal(result.state, 'unknown'); assert.equal(result.reason, 'below_lost_age_threshold');
  assert.equal(result.min_age_ms, LOST_INFERENCE_MIN_AGE_MS); assert.equal(result.age_ms, 10 * 60_000);
  assert.equal(h.calls.fleet, 0); assert.equal(h.calls.writes.length, 0); assert.equal(h.store.get(KEY).state, 'unknown');
});

test('an offline, untrusted, stale or absent executing node refuses reconciliation', async () => {
  for (const [label, node] of [['offline', liveNode({ online: false })], ['untrusted', liveNode({ trusted: false })], ['invalid telemetry', liveNode({ telemetryValid: false })],
    ['stale telemetry', liveNode({ telemetry_at: '2026-09-14T22:00:00.000Z' })], ['absent', null], ['different node', liveNode({ id: 'other', uuid: 'other' })]]) {
    const h = harness({ node });
    const result = await h.reconcile({ idempotencyKey: KEY, now: NOW });
    assert.equal(result.state, 'unknown', label); assert.match(result.reason, /executing_node_(not_authenticated_live|absent_from_fleet)/, label);
    assert.equal(h.calls.writes.length, 0, label);
  }
  const unavailable = harness({ node: new Error('fleet down') });
  assert.equal((await unavailable.reconcile({ idempotencyKey: KEY, now: NOW })).reason, 'fleet_readback_unavailable');
});

test('pending workloads or an active provider history entry on the executing node refuse reconciliation', async () => {
  const pending = harness({ node: liveNode({ pending: 1 }) });
  const busy = await pending.reconcile({ idempotencyKey: KEY, now: NOW });
  assert.equal(busy.reason, 'executing_node_reports_pending_workloads'); assert.equal(busy.node_readback.pending, 1); assert.equal(pending.calls.writes.length, 0);
  const active = harness({ history: { source: 'origin_pair_workloads_history', matches: [{ id: '9', run_id: 'abc', model: 'qwen3.5:2b', state: 'running', created_at: '2026-09-12T04:02:00.000Z', completed_at: null }] } });
  const running = await active.reconcile({ idempotencyKey: KEY, now: NOW });
  assert.equal(running.reason, 'provider_history_reports_active_workload'); assert.equal(active.calls.writes.length, 0);
  const finished = harness({ history: { source: 'origin_pair_workloads_history', matches: [{ id: '9', run_id: 'abc', model: 'qwen3.5:2b', state: 'completed', created_at: '2026-09-12T04:02:00.000Z', completed_at: '2026-09-12T04:02:30.000Z' }] } });
  const done = await finished.reconcile({ idempotencyKey: KEY, now: NOW });
  assert.equal(done.state, 'lost', 'a completed provider workload without a delivered result is still a lost outcome, never a completion');
  assert.equal(done.receipt.reconciliation.provider_history.matches[0].state, 'completed');
});

test('a removed receipt file is reconciled only from a durable unknown snapshot', async () => {
  const empty = harness({ stored: null });
  assert.equal((await empty.reconcile({ idempotencyKey: KEY, now: NOW })).reason, 'no_stored_receipt_or_durable_snapshot');
  assert.equal(empty.calls.writes.length, 0);
  const restored = harness({ stored: null });
  const result = await restored.reconcile({ idempotencyKey: KEY, fallbackReceipt: unknownReceipt(), now: NOW });
  assert.equal(result.state, 'lost'); assert.equal(result.reconciled, true);
  assert.equal(result.receipt.reconciliation.receipt_source, 'durable_attempt_snapshot'); assert.equal(result.receipt.reconciliation.receipt_file_present, false);
  assert.equal(restored.store.get(KEY).state, 'lost', 'the durable record is re-materialized at the native receipt path');
  const wrongSnapshot = harness({ stored: null });
  assert.equal((await wrongSnapshot.reconcile({ idempotencyKey: KEY, fallbackReceipt: unknownReceipt({ idempotency_key: 'night-research|other' }), now: NOW })).reason, 'receipt_identity_mismatch');
  assert.equal((await harness({ stored: null }).reconcile({ idempotencyKey: KEY, fallbackReceipt: unknownReceipt({ state: 'running' }), now: NOW })).reason, 'durable_snapshot_not_unknown');
});

test('completed, failed or already lost stored receipts are never rewritten', async () => {
  for (const state of ['completed', 'failed', 'lost', 'running']) {
    const h = harness({ stored: unknownReceipt({ state }) });
    const result = await h.reconcile({ idempotencyKey: KEY, fallbackReceipt: unknownReceipt(), now: NOW });
    assert.equal(result.state, state); assert.equal(result.reconciled, false); assert.equal(result.reason, 'stored_receipt_not_unknown');
    assert.equal(h.calls.writes.length, 0); assert.equal(h.calls.fleet, 0);
  }
});

test('dry run reports the exact receipt it would write without writing anything', async () => {
  const h = harness();
  const result = await h.reconcile({ idempotencyKey: KEY, now: NOW, dryRun: true });
  assert.equal(result.state, 'lost'); assert.equal(result.reconciled, false); assert.equal(result.dry_run, true);
  assert.equal(result.receipt.state, 'lost'); assert.equal(result.receipt.reconciliation.policy, LOST_INFERENCE_POLICY);
  assert.equal(h.calls.writes.length, 0); assert.equal(h.calls.reconcile, 0); assert.equal(h.store.get(KEY).state, 'unknown');
});

test('receipts outside the inference-only boundary, with output identity, or on a non-synchronous transport are refused', async () => {
  const cases = [
    ['receipt_outside_inference_only_scope', { source_task_completed: true }],
    ['receipt_outside_inference_only_scope', { completion_scope: 'account_job' }],
    ['receipt_carries_output_identity', { result: '{"selected_ids":[]}' }],
    ['receipt_carries_output_identity', { response_id: 'chatcmpl-1' }],
    ['transport_not_synchronous', { transport: 'async_queue' }],
    ['receipt_node_or_model_identity_incomplete', { model_digest: '' }],
    ['receipt_identity_mismatch', { schema_version: 'other.v1' }],
    ['receipt_timestamps_invalid', { started_at: 'nope', observed_at: undefined }],
  ];
  for (const [reason, overrides] of cases) {
    const h = harness({ stored: unknownReceipt(overrides) });
    const result = await h.reconcile({ idempotencyKey: KEY, now: NOW });
    assert.equal(result.reason, reason, JSON.stringify(overrides)); assert.equal(h.calls.writes.length, 0);
  }
  await assert.rejects(() => harness().reconcile({ idempotencyKey: '', now: NOW }), /idempotency_key/);
});

test('a receipt that changes underneath the reconciliation is not overwritten', async () => {
  const h = harness();
  let reads = 0;
  const racy = createLostInferenceReconciler({
    readReceipt: key => { reads++; return reads === 1 ? h.store.get(key) : { ...h.store.get(key), state: 'completed' }; },
    writeReceipt: (key, value) => { h.calls.writes.push({ key, value }); },
    readFleet: async () => ({ checked_at: '2026-09-14T23:00:05.000Z', nodes: [liveNode()] }),
    workloadHistory: () => ({ matches: [] }), reconcileExecutionResults: async () => {},
  });
  const result = await racy({ idempotencyKey: KEY, now: NOW });
  assert.equal(result.reason, 'stored_receipt_changed_during_reconciliation'); assert.equal(result.state, 'completed'); assert.equal(h.calls.writes.length, 0);
});

test('origin workload history deduplicates rotations, scopes to the executing node and window, and never claims proof', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-history-'));
  try {
    const at = iso => Date.parse(iso);
    const rows = [
      { id: '1', runId: 'r1', model: 'qwen3.5:2b', state: 'completed', scheduledOn: NODE, createdAt: at('2026-09-12T03:30:00Z'), completedAt: at('2026-09-12T03:30:30Z') },
      { id: '6', runId: 'r6', model: 'qwen3.5:2b', state: 'completed', scheduledOn: NODE, createdAt: at('2026-09-12T04:00:00Z'), completedAt: at('2026-09-12T04:00:30Z') },
      { id: '2', runId: 'r2', model: 'qwen3.5:2b', state: 'running', scheduledOn: NODE, createdAt: at('2026-09-12T04:05:00Z'), completedAt: null },
      { id: '3', runId: 'r3', model: 'qwen3.5:2b', state: 'completed', scheduledOn: 'other-node', createdAt: at('2026-09-12T04:05:00Z'), completedAt: at('2026-09-12T04:05:10Z') },
      { id: '4', runId: 'r4', model: 'phi3:latest', state: 'completed', scheduledOn: NODE, createdAt: at('2026-09-12T04:06:00Z'), completedAt: at('2026-09-12T04:06:10Z') },
      { id: '5', runId: 'r5', model: 'qwen3.5:2b', state: 'completed', scheduledOn: NODE, createdAt: at('2026-09-12T05:00:00Z'), completedAt: at('2026-09-12T05:00:10Z') },
    ];
    fs.writeFileSync(path.join(directory, 'workloads-history.json'), JSON.stringify(rows));
    fs.writeFileSync(path.join(directory, 'workloads-history.json.1'), JSON.stringify(rows.slice(0, 3)));
    fs.writeFileSync(path.join(directory, 'workloads-history.json.2'), 'not json');
    const summary = localWorkloadHistory({ nodeId: NODE, model: 'qwen3.5:2b', from: at('2026-09-12T03:49:00Z'), to: at('2026-09-12T04:19:00Z'), directory });
    assert.equal(summary.files_read, 2); assert.equal(summary.entries, 6, 'rotations are deduplicated');
    assert.deepEqual(summary.matches.map(match => match.id), ['6', '2'], 'scoped to the executing node, the model and the window');
    assert.equal(summary.matches[1].state, 'running'); assert.equal(summary.matches[1].completed_at, null); assert.equal(summary.matches[0].completed_at, '2026-09-12T04:00:30.000Z');
    assert.equal(summary.covers_window, true, 'history that starts before the window covers it'); assert.equal(summary.earliest_created_at, '2026-09-12T03:30:00.000Z');
    const partial = localWorkloadHistory({ nodeId: NODE, model: 'qwen3.5:2b', from: at('2026-09-12T03:00:00Z'), to: at('2026-09-12T03:10:00Z'), directory });
    assert.equal(partial.covers_window, false, 'a window older than the retained history is not covered'); assert.deepEqual(partial.matches, []);
    assert.match(summary.note, /not registered as PAIR workloads/);
    const missing = localWorkloadHistory({ nodeId: NODE, model: 'qwen3.5:2b', from: 0, to: 1, directory: path.join(directory, 'absent') });
    assert.equal(missing.files_read, 0); assert.equal(missing.covers_window, false); assert.deepEqual(missing.matches, []);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
