import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalHermesResearchController } from '../src/localHermesResearchAdapter.js';

const assignment = { assignment_id: 'human-job-0123456789abcdef', assignee: { owner_id: 'alex-newiger' } };
const route = { owner_id: 'alex-newiger', target_device: 'alex-byteport', intended_account: 'Byteport / Alex' };
const envelope = { assignment_id: assignment.assignment_id, assignee_id: 'alex-newiger', target_device: route.target_device, intended_account: route.intended_account, task: { text: 'Research public company evidence' } };
function stream(extra = {}) {
  const receipt = { schema_version: 'byteport.human-job-executor-receipt.v1', status: 'DONE', evidence: 'Source https://example.com/company supports findings.', external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0, ...extra };
  return [{ type: 'system', subtype: 'init', session_id: '20260922-native' }, { type: 'tool_use', name: 'web_search' }, { type: 'tool_result', name: 'web_search', output: 'Company source', is_error: false }, { type: 'result', session_id: '20260922-native', exit_code: 0, text: JSON.stringify(receipt) }].map(JSON.stringify).join('\n');
}
function fixture(t, output) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-adapter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const controller = createLocalHermesResearchController({ resultsDir: dir, spawnSync(command, args, opts) {
    calls++;
    assert.equal(args.includes('--skip-permissions'), false);
    assert.deepEqual(args.slice(-2), ['-t', 'web']);
    assert.equal(opts.shell, false);
    assert.match(opts.input, /No messaging/);
    return output;
  } });
  return { controller, calls: () => calls };
}
test('accepts native final receipt and records stream; refuses replay', t => {
  const f = fixture(t, { status: 0, stdout: stream() });
  const result = f.controller.execute({ assignment, route, envelope });
  assert.equal(result.status, 'completed');
  assert.equal(result.session_id, '20260922-native');
  assert.match(result.receipt.native_receipt_ref, /20260922-native$/);
  assert.equal(JSON.parse(fs.readFileSync(result.artifact_path)).stdout, stream());
  assert.throws(() => f.controller.execute({ assignment, route, envelope }), /EEXIST/);
  assert.equal(f.calls(), 1);
});
for (const [label, output] of Object.entries({ malformed: { status: 0, stdout: 'bad' }, timeout: { status: null, stdout: '', error: { code: 'ETIMEDOUT' } }, effects: { status: 0, stdout: stream({ provider_mutations_performed: 1 }) }, missingSession: { status: 0, stdout: stream().replaceAll('20260922-native', '') } })) {
  test(`${label} returns unknown without replay`, t => {
    const f = fixture(t, output);
    assert.equal(f.controller.execute({ assignment, route, envelope }).status, 'unknown');
    assert.throws(() => f.controller.execute({ assignment, route, envelope }), /EEXIST/);
    assert.equal(f.calls(), 1);
  });
}
test('rejects wrong account before launching', t => {
  const f = fixture(t, { status: 0, stdout: stream() });
  assert.throws(() => f.controller.execute({ assignment, route: { ...route, intended_account: 'Personal' }, envelope }), /principal/);
  assert.equal(f.calls(), 0);
});
