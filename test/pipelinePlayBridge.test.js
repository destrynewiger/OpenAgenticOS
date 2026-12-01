import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { researchSha256 } from '../src/overnightResearch.js';
import { bridgePipelinePlay, verifyPlayAssignment, admitCompletedPlayPreparations } from '../src/pipelinePlayBridge.js';
const require = createRequire(import.meta.url);
const root = '/Users/alex-byteport/Documents/byteport/prospecting-assembly-line';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-bridge-'));
  t.after(() => { db.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  db.exec(`CREATE TABLE accounts(id INTEGER,domain TEXT,do_not_contact INTEGER,status TEXT,notes TEXT);
    CREATE TABLE gtm_night_research_jobs(id TEXT,account_id INTEGER,state TEXT,hold_reason TEXT,result_id TEXT,domain TEXT,input_sha256 TEXT,latest_input_sha256 TEXT,completed_at TEXT);
    CREATE TABLE gtm_night_research_results(id TEXT,job_id TEXT,result_json TEXT,result_sha256 TEXT);`);
  db.prepare('INSERT INTO accounts VALUES(1,?,0,?,?)').run('publicco.com', 'research_needed', 'SECRET CRM NOTE');
  const result = { schema_version: 'byteport.local-research-result.v1', job_id: 'night-research-account-1', account_id: 1, state: 'completed', completion_scope: 'public_research_only', research_task_completed: true, business_completion_confirmed: false, external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0, input_sha256: 'input', sources: [{ id: 'source', url: 'https://publicco.com/about', text: 'We move public data.' }], findings: [{ source_id: 'source', quote: 'We move public data.' }], contact_ids: [987], assignments: [{ email: 'SECRET@example.com' }] };
  const sha = researchSha256(result), id = `research-result-${sha.slice(0, 28)}`;
  db.prepare('INSERT INTO gtm_night_research_results VALUES(?,?,?,?)').run(id, result.job_id, JSON.stringify({ ...result, result_sha256: sha }), sha);
  db.prepare('INSERT INTO gtm_night_research_jobs VALUES(?,1,?,NULL,?,?,?, ?,?)').run(result.job_id, 'completed', id, 'publicco.com', 'input', 'input', '2026-09-22');
  const configuration = { config: require(`${root}/human-job-router.js`).loadRouterConfig(), routes: require(`${root}/human-job-fleet-bridge.js`).loadRoutesConfig(), runtime: { fleet_dispatch_enabled: false }, dataDir };
  return { db, configuration, jobId: result.job_id };
}
test('preview minimizes source and leaves assignment ledger untouched', t => {
  const f = fixture(t), result = bridgePipelinePlay(f.jobId, f);
  assert.equal(result.admitted, false);
  assert.equal(fs.readdirSync(f.configuration.dataDir).length, 0);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|987/);
  assert.match(result.input.requested_action, /We move public data/);
});
for (const state of ['held', 'queued', 'running', 'retry_wait']) test(`does not bypass ${state} native research`, t => {
  const f = fixture(t); f.db.prepare('UPDATE gtm_night_research_jobs SET state=?').run(state);
  assert.throws(() => bridgePipelinePlay(f.jobId, { ...f, admit: true }), /completed/);
});
test('tamper and newly suppressed account reject before dispatch verification', t => {
  const f = fixture(t), admitted = bridgePipelinePlay(f.jobId, { ...f, admit: true });
  assert.equal(verifyPlayAssignment(admitted.assignment, f), true);
  const changed = structuredClone(admitted.assignment); changed.task.objective = 'Send email';
  assert.throws(() => verifyPlayAssignment(changed, f), /differs/);
  f.db.exec('UPDATE accounts SET do_not_contact=1');
  assert.throws(() => verifyPlayAssignment(admitted.assignment, f), /suppressed/);
});
test('result tamper and stale source fail closed', t => {
  const f = fixture(t); f.db.exec("UPDATE gtm_night_research_results SET result_sha256='wrong'");
  assert.throws(() => bridgePipelinePlay(f.jobId, f), /hash/);
});
test('native duplicate and held assignment preserved; batch skips it', t => {
  const f = fixture(t), first = bridgePipelinePlay(f.jobId, { ...f, admit: true });
  const file = path.join(f.configuration.dataDir, 'assignments', first.assignment.assignment_id + '.json');
  const assignment = JSON.parse(fs.readFileSync(file)); assignment.status = 'held_by_assignee'; fs.writeFileSync(file, JSON.stringify(assignment));
  const second = bridgePipelinePlay(f.jobId, { ...f, admit: true });
  assert.equal(second.assignment.assignment_id, first.assignment.assignment_id);
  assert.equal(second.assignment.status, 'held_by_assignee');
  assert.equal(admitCompletedPlayPreparations(f).admitted.length, 0);
});
test('enabled admission rejects unverified active policy', t => {
  const f = fixture(t); f.configuration.runtime.fleet_dispatch_enabled = true;
  assert.throws(() => bridgePipelinePlay(f.jobId, { ...f, admit: true }), /pipeline-play-v1/);
});
test('Katherine is a separate bounded planning assignment; unsupported owner rejected', t => {
  const f = fixture(t);
  f.configuration.routes.routes['katherine-talent'].target_device = 'byteport-backup';
  f.configuration.routes.routes['katherine-talent'].intended_account = 'Katherine';
  const alex = bridgePipelinePlay(f.jobId, { ...f, admit: true });
  const katherine = bridgePipelinePlay(f.jobId, { ...f, admit: true, executorOwner: 'katherine-talent' });
  assert.notEqual(alex.assignment.assignment_id, katherine.assignment.assignment_id);
  assert.equal(verifyPlayAssignment(katherine.assignment, f), true);
  assert.throws(() => bridgePipelinePlay(f.jobId, { ...f, executorOwner: 'john-bacchi' }), /Unsupported/);
});
function hiringFixture(t) {
  const f = fixture(t);
  const row = f.db.prepare('SELECT * FROM gtm_night_research_results').get();
  const result = JSON.parse(row.result_json); delete result.result_sha256;
  result.sources[0].text = 'We are hiring data engineers.';
  result.findings[0].quote = result.sources[0].text;
  const sha = researchSha256(result), id = `research-result-${sha.slice(0, 28)}`;
  f.db.prepare('UPDATE gtm_night_research_results SET id=?,result_json=?,result_sha256=?').run(id, JSON.stringify({ ...result, result_sha256: sha }), sha);
  f.db.prepare('UPDATE gtm_night_research_jobs SET result_id=?').run(id);
  f.configuration.routes.routes['katherine-talent'].target_device = 'byteport-backup';
  f.configuration.routes.routes['katherine-talent'].intended_account = 'Katherine';
  return f;
}
function completeKatherine(f, assignment, effects = 0) {
  const router = require(`${root}/human-job-router.js`), fleet = require(`${root}/human-job-fleet-bridge.js`);
  const hash = router.stableSha256, route = fleet.routeForAssignment(assignment, f.configuration.routes);
  const dispatchId = `human-job-dispatch-${hash({ assignment_id: assignment.assignment_id, route }).slice(0, 16)}`;
  const receipt = { schema_version: 'byteport.human-job-executor-receipt.v1', status: 'DONE', assignment_id: assignment.assignment_id, idempotency_key: assignment.idempotency_key, dispatch_id: dispatchId, envelope_sha256: hash(fleet.buildExecutorEnvelope(assignment, route)), native_receipt_ref: 'hermes-peer://native-test', evidence: 'PRIVATE FREE TEXT MUST NOT BE INJECTED', external_actions_performed: effects, provider_mutations_performed: 0, spend_usd: 0 };
  const dispatch = { assignment_id: assignment.assignment_id, idempotency_key: assignment.idempotency_key, dispatch_id: dispatchId, status: 'DONE', executor_receipt: receipt, executor_receipt_sha256: hash(receipt) };
  fs.writeFileSync(path.join(f.configuration.dataDir, 'assignments', `${assignment.assignment_id}.json`), JSON.stringify({ ...assignment, status: 'done' }));
  fs.mkdirSync(path.join(f.configuration.dataDir, 'dispatches'), { recursive: true });
  fs.writeFileSync(path.join(f.configuration.dataDir, 'dispatches', `${assignment.assignment_id}.json`), JSON.stringify(dispatch));
}
test('hiring routes Katherine first; pending blocks only same account; Alex cannot leapfrog', t => {
  const f = hiringFixture(t), first = admitCompletedPlayPreparations(f);
  assert.equal(first.admitted[0].assignment.assignee.owner_id, 'katherine-talent');
  assert.equal(admitCompletedPlayPreparations(f).admitted.length, 0);
  assert.throws(() => bridgePipelinePlay(f.jobId, { ...f, admit: true }), /Awaiting Katherine/);
});
test('verified zero-effect Katherine completion admits bound Alex preparation without free text', t => {
  const f = hiringFixture(t), k = admitCompletedPlayPreparations(f).admitted[0].assignment;
  completeKatherine(f, k);
  const next = admitCompletedPlayPreparations(f).admitted[0];
  assert.equal(next.assignment.assignee.owner_id, 'alex-newiger');
  assert.equal(verifyPlayAssignment(next.assignment, f), true);
  assert.doesNotMatch(JSON.stringify(next.assignment), /PRIVATE FREE TEXT/);
  completeKatherine(f, k, 1);
  assert.throws(() => verifyPlayAssignment(next.assignment, f), /effects mismatch/);
});
test('effectful Katherine DONE cannot release Alex', t => {
  const f = hiringFixture(t), k = admitCompletedPlayPreparations(f).admitted[0].assignment;
  completeKatherine(f, k, 1);
  const next = admitCompletedPlayPreparations(f);
  assert.equal(next.admitted.length, 0);
  assert.match(next.held[0].reason, /effects mismatch/);
});
test('pending Katherine does not starve unrelated completed account', t => {
  const f = hiringFixture(t); admitCompletedPlayPreparations(f);
  const result = JSON.parse(f.db.prepare('SELECT result_json FROM gtm_night_research_results').get().result_json);
  delete result.result_sha256; result.job_id = 'night-research-account-2'; result.account_id = 2;
  result.sources[0].text = 'We move data.'; result.findings[0].quote = 'We move data.';
  const sha = researchSha256(result), id = `research-result-${sha.slice(0, 28)}`;
  f.db.exec("INSERT INTO accounts VALUES(2,'publicco.com',0,'research_needed','')");
  f.db.prepare('INSERT INTO gtm_night_research_results VALUES(?,?,?,?)').run(id, result.job_id, JSON.stringify({ ...result, result_sha256: sha }), sha);
  f.db.prepare('INSERT INTO gtm_night_research_jobs VALUES(?,2,?,NULL,?,?,?,?,?)').run(result.job_id, 'completed', id, 'publicco.com', 'input', 'input', '2026-09-21');
  const next = admitCompletedPlayPreparations(f);
  assert.equal(next.admitted[0].source_job_id, result.job_id);
  assert.equal(next.admitted[0].assignment.assignee.owner_id, 'alex-newiger');
  assert.equal(next.held[0].source_job_id, 'night-research-account-1');
});
