import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const collector = require('/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/gtm-execution-results.js');
const NODE = 'c7f53a30-2eea-4b85-b4d0-5198f34918a5';
function receipt(name, overrides = {}) {
  return { schema_version: 'byteport.routed-inference-result.v1', job_id: `job-${name}`, idempotency_key: `key-${name}`, request_sha256: 'd'.repeat(64), state: 'unknown',
    started_at: '2026-09-12T04:01:56.811Z', observed_at: '2026-09-12T04:03:56.900Z', completion_scope: 'inference_only', source_task_completed: false,
    node_id: NODE, node_name: 'MacBook Pro', model: 'qwen3.5:2b', model_digest: '3'.repeat(64), transport: 'pair_native_mtls',
    external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0, ...overrides };
}
function lost(name, overrides = {}) {
  return receipt(name, { state: 'lost', completed_at: '2026-09-14T23:40:00.000Z', lost_at: '2026-09-14T23:40:00.000Z', recovery: 'attempt_abandoned_requeue_permitted',
    reconciliation: { policy: 'byteport.lost-inference-reconciliation.v1', reason: 'synchronous_transport_deadline_no_terminal_delivery', reconciled_at: '2026-09-14T23:40:00.000Z',
      age_ms: 240000000, node_readback: { node_id: NODE, online: true, trusted: true, pending: 0 }, provider_history: { matches: [] }, result_recoverable: false }, ...overrides });
}

test('routed inference collector admits a policy-reconciled lost receipt as terminal FAILED and holds every unverified variant', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-inference-'));
  try {
    const write = (name, value) => fs.writeFileSync(path.join(directory, `${name}.json`), JSON.stringify(value));
    write('lost-ok', lost('lost-ok'));
    write('lost-no-policy', lost('lost-no-policy', { reconciliation: { reason: 'x', reconciled_at: '2026-09-14T23:40:00.000Z', node_readback: {} } }));
    write('lost-no-readback', lost('lost-no-readback', { reconciliation: { policy: 'byteport.lost-inference-reconciliation.v1', reason: 'x', reconciled_at: '2026-09-14T23:40:00.000Z' } }));
    write('lost-with-output', lost('lost-with-output', { result: '{"selected_ids":[]}', result_sha256: 'e'.repeat(64), response_id: 'chatcmpl-1' }));
    write('lost-before-start', lost('lost-before-start', { lost_at: '2026-09-12T04:00:00.000Z' }));
    write('unknown', receipt('unknown'));
    const collected = collector.collectRoutedInferenceResults(directory, 50);
    assert.equal(collected.read_state, 'DONE'); assert.equal(collected.malformed_records, 0);
    const byName = Object.fromEntries(collected.results.map(result => [result.job_id, result]));
    const ok = byName['job-lost-ok'];
    assert.equal(ok.state, 'FAILED'); assert.equal(ok.native_state, 'lost'); assert.equal(ok.terminal, true); assert.equal(ok.business_completion_confirmed, false);
    assert.deepEqual(ok.holds, []); assert.match(ok.summary, /outcome was lost/); assert.equal(ok.error, 'synchronous_transport_deadline_no_terminal_delivery');
    assert.equal(ok.details.reconciliation_policy, 'byteport.lost-inference-reconciliation.v1'); assert.equal(ok.details.node_readback.pending, 0);
    for (const name of ['lost-no-policy', 'lost-no-readback', 'lost-with-output', 'lost-before-start']) {
      const held = byName[`job-${name}`];
      assert.equal(held.state, 'HELD', name); assert.equal(held.terminal, false, name); assert.ok(held.holds.length >= 1, name);
    }
    assert.match(byName['job-lost-with-output'].holds.join(' '), /output identity/);
    assert.match(byName['job-lost-before-start'].holds.join(' '), /precedes its reservation start/);
    const unknown = byName['job-unknown'];
    assert.equal(unknown.state, 'HELD'); assert.equal(unknown.native_state, 'unknown'); assert.equal(unknown.terminal, false);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
