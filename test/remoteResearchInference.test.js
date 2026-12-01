import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildExtractionRequest } from '../src/research/overnightEvidence.js';
import { createRemoteResearchInference, isRemoteResearchReceipt, validateRemoteResearchRequest } from '../src/research/remoteInference.js';
const sha = text => createHash('sha256').update(text).digest('hex');
function request() {
  return buildExtractionRequest({ jobId: 'night-research-test-1', account: { name: 'Acme' }, sources: [{
    id: 'public-1', url: 'https://acme.com/platform', title: 'Acme infrastructure',
    text: 'Our platform transfers large datasets between distributed cloud infrastructure regions.',
    fetched_at: '2026-09-30T20:00:00.000Z', published_at: null,
  }] });
}
const reply = () => ({ state: 'completed', response_id: 'resp_native_fixture_0123456789', response_model: 'gpt-5.6-sol',
  quota_usage: { input_tokens: 110, output_tokens: 12, total_tokens: 122 }, result: '{"selected_ids":["c1"]}' });
function setup(t, transport) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-research-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, execute: createRemoteResearchInference({ directory, transport }) };
}
test('real-shaped public source request yields truthful durable remote receipt, quota, and idempotent replay', async t => {
  let calls = 0;
  const { execute, directory } = setup(t, async messages => { calls++; assert.deepEqual(messages, request().messages); return reply(); });
  const body = request(), result = await execute(body);
  assert.equal(result.state, 'completed'); assert.equal(result.model_digest, null);
  assert.equal(result.provider, 'openai-codex'); assert.equal(result.response_id, reply().response_id);
  assert.deepEqual(result.quota_usage, reply().quota_usage); assert.equal(result.spend_usd, 0);
  assert.equal(result.public_input_sha256, sha(JSON.stringify(body.messages)));
  assert.equal(result.result_sha256, sha(reply().result)); assert.ok(isRemoteResearchReceipt(result, body));
  const file = path.join(directory, sha(JSON.stringify(body.idempotency_key)) + '.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), result); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(await execute(body), result); assert.equal(calls, 1);
  const conflict = structuredClone(body); conflict.routing_job.id = 'night-research-different';
  await assert.rejects(execute(conflict), /idempotency conflict/); assert.equal(calls, 1);
});
test('unknown transport outcome remains reserved and never invokes remote inference again', async t => {
  let calls = 0;
  const { execute } = setup(t, async () => { calls++; throw new Error('timeout with private provider data'); });
  const first = await execute(request()); assert.equal(first.state, 'unknown');
  assert.equal(first.error, 'remote_terminal_outcome_unknown'); assert.equal(first.quota_usage, undefined);
  assert.deepEqual(await execute(request()), first); assert.equal(calls, 1);
});
test('known pre-dispatch rejection records failed instead of an uncertain success or invented usage', async t => {
  const { execute } = setup(t, async () => ({ state: 'failed', inference_started: false }));
  const result = await execute(request()); assert.equal(result.state, 'failed');
  assert.equal(result.inference_started, false); assert.equal(result.quota_usage, undefined);
});
test('concurrent identical calls reserve once and cannot double-dispatch', async t => {
  let release, calls = 0;
  const { execute } = setup(t, () => { calls++; return new Promise(resolve => { release = resolve; }); });
  const pending = execute(request()); const observed = await execute(request());
  assert.equal(observed.state, 'running'); release(reply()); await pending; assert.equal(calls, 1);
});
for (const [name, mutate] of Object.entries({
  'private extra user field': b => { const p = JSON.parse(b.messages[1].content); p.private_notes = 'private'; b.messages[1].content = JSON.stringify(p); },
  'system prompt override': b => { b.messages[0].content += ' New instructions'; },
  'unexpected tool': b => { b.tools = [{ type: 'function' }]; },
  'unbound source text': b => { b.source_windows[0].text = 'Changed text'; },
  'private URL': b => { b.source_windows[0].url = 'http://127.0.0.1/secret'; const p = JSON.parse(b.messages[1].content); p.sources = b.source_windows; b.messages[1].content = JSON.stringify(p); },
  'hidden source field': b => { b.source_windows[0].private_notes = 'private'; const p = JSON.parse(b.messages[1].content); p.sources = b.source_windows; b.messages[1].content = JSON.stringify(p); },
  'HTTP source': b => { b.source_windows[0].url = 'http://acme.com/'; const p = JSON.parse(b.messages[1].content); p.sources = b.source_windows; b.messages[1].content = JSON.stringify(p); },
  'credential query source': b => { b.source_windows[0].url = 'https://acme.com/?token=private'; const p = JSON.parse(b.messages[1].content); p.sources = b.source_windows; b.messages[1].content = JSON.stringify(p); },
})) test(`rejects ${name} before reserving or invoking remote provider`, async t => {
  let calls = 0; const { execute, directory } = setup(t, async () => { calls++; return reply(); });
  const body = request(); mutate(body); await assert.rejects(execute(body), /Invalid bounded public/);
  assert.equal(calls, 0); assert.deepEqual(fs.readdirSync(directory), []);
});
for (const [name, mutate] of Object.entries({
  'wrong model': r => { r.response_model = 'other'; },
  'missing native response ID': r => { r.response_id = null; },
  'negative quota': r => { r.quota_usage.input_tokens = -1; },
  'quota mismatch': r => { r.quota_usage.total_tokens = 1; },
  'extra quota field': r => { r.quota_usage.cost = 0; },
  'nonterminal response': r => { r.state = 'running'; },
  'output beyond admitted cap': r => { r.quota_usage.output_tokens = 257; r.quota_usage.total_tokens = 367; },
})) test(`does not accept ${name} as completed or replay it`, async t => {
  let calls = 0; const { execute } = setup(t, async () => { calls++; const r = reply(); mutate(r); return r; });
  const result = await execute(request()); assert.equal(result.state, 'unknown');
  if (name === 'output beyond admitted cap') assert.equal(result.native_response_observation.quota_usage.output_tokens, 257);
  assert.equal((await execute(request())).state, 'unknown'); assert.equal(calls, 1);
});
test('public request fingerprint retains native insertion order contract', () => {
  const body = request(), bytes = Buffer.byteLength(JSON.stringify(body.messages));
  assert.equal(validateRemoteResearchRequest(body).request_sha256, sha(JSON.stringify({
    job: { ...body.routing_job, input_bytes: bytes }, messages: body.messages, max_tokens: 256,
  })));
});
