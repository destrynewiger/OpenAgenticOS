import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resetForTests, getDb } from '../src/db.js';
import { createAccount, addContact } from '../src/models.js';
import { initializePipeline, reconcilePipeline, runPreparationBatch, getPipelineJob, currentPipelineEvidence } from '../src/gtmPipeline.js';
import { buildResearchInput, bridgePipelineResearch } from '../src/pipelineResearchBridge.js';
const require = createRequire(import.meta.url);
const base = '/Users/alex-byteport/Documents/byteport/prospecting-assembly-line';
const router = require(`${base}/human-job-router.js`);
const fleet = require(`${base}/human-job-fleet-bridge.js`);
let configuration, jobId, account;
beforeEach(() => {
  resetForTests(); initializePipeline();
  account = createAccount({ name: 'Testco', domain: 'testco.com', notes: 'Byteport data workflow; private CRM detail' });
  addContact(account.id, { name: 'Private Person', email: 'private@testco.com' });
  reconcilePipeline(); jobId = runPreparationBatch().jobs[0].id;
  configuration = { config: router.loadRouterConfig(), routes: fleet.loadRoutesConfig(),
    runtime: { mode: 'local_control_plane', fleet_dispatch_enabled: false, fleet_dispatch_hold_reason: 'Existing operator hold' },
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-research-test-')) };
});
afterEach(() => fs.rmSync(configuration.dataDir, { recursive: true, force: true }));
test('default is a read-only minimized preview with exact source correlation', () => {
  const result = bridgePipelineResearch(jobId, { configuration });
  assert.equal(result.admitted, false); assert.equal(result.dispatched, false);
  assert.deepEqual(fs.readdirSync(configuration.dataDir), []);
  assert.match(result.input.source_reference, new RegExp(jobId));
  assert.ok(!JSON.stringify(result).includes('private@testco.com'));
  assert.ok(!JSON.stringify(result).includes('private CRM'));
  assert.deepEqual(result.input.target_urls, ['https://testco.com/']);
});
test('tampered artifact and receipt are rejected before admission', () => {
  const original = getPipelineJob(jobId);
  getDb().prepare("UPDATE gtm_pipeline_artifacts SET artifact_json='{}' WHERE id=?").run(original.artifact_id);
  assert.throws(() => bridgePipelineResearch(jobId, { configuration, admit: true }), /owner|integrity/i);
  const job = structuredClone(original); job.receipt.input_fingerprint = 'different';
  assert.throws(() => buildResearchInput(job, currentPipelineEvidence(jobId)), /receipt/);
  assert.deepEqual(fs.readdirSync(configuration.dataDir), []);
});
test('source changes and new restrictions hold stale preparation', () => {
  getDb().prepare("UPDATE accounts SET notes='Changed' WHERE id=?").run(account.id);
  assert.throws(() => bridgePipelineResearch(jobId, { configuration }), /Live source changed/);
});
test('wrong owner and wrong device fail closed', () => {
  getDb().prepare("UPDATE gtm_pipeline_jobs SET owner_id='katherine-talent' WHERE id=?").run(jobId);
  assert.throws(() => bridgePipelineResearch(jobId, { configuration }), /Exact Alex owner/);
  getDb().prepare("UPDATE gtm_pipeline_jobs SET owner_id='alex-newiger' WHERE id=?").run(jobId);
  configuration.routes.routes['alex-newiger'].target_device = 'other-device';
  assert.throws(() => bridgePipelineResearch(jobId, { configuration }), /Exact Alex device/);
});
test('native semantic dedupe preserves held assignment unchanged', () => {
  const first = bridgePipelineResearch(jobId, { configuration, admit: true });
  const assignmentId = first.assignment.assignment_id;
  const file = path.join(configuration.dataDir, 'assignments', `${assignmentId}.json`);
  const held = JSON.parse(fs.readFileSync(file)); held.status = 'held_by_assignee';
  fs.writeFileSync(file, JSON.stringify(held));
  const second = bridgePipelineResearch(jobId, { configuration, admit: true });
  assert.equal(second.preparation.outcome, 'duplicate_suppressed');
  assert.equal(second.assignment.status, 'held_by_assignee');
  assert.equal(fs.readdirSync(path.dirname(file)).length, 1);
  assert.equal(getPipelineJob(jobId).execution_state, 'held');
});
test('existing runtime activation and operator hold gates are not overridden', () => {
  const original = JSON.stringify(configuration.runtime);
  assert.throws(() => bridgePipelineResearch(jobId, { configuration, dispatch: true, approvalReference: 'test://explicit' }), /not activated/);
  assert.equal(JSON.stringify(configuration.runtime), original);
  configuration.runtime.fleet_dispatch_enabled = true;
  assert.throws(() => bridgePipelineResearch(jobId, { configuration, admit: true }), /disabled/);
  assert.throws(() => bridgePipelineResearch(jobId, { configuration, dispatch: true, approvalReference: 'test://explicit' }), /operator-held/);
  assert.deepEqual(fs.readdirSync(configuration.dataDir), []);
});
test('changed prepared revision cannot create another source assignment', () => {
  bridgePipelineResearch(jobId, { configuration, admit: true });
  getDb().prepare("UPDATE accounts SET notes='Byteport revised evidence' WHERE id=?").run(account.id);
  reconcilePipeline(); runPreparationBatch();
  assert.throws(() => bridgePipelineResearch(jobId, { configuration, admit: true }), /Existing source assignment differs/);
  assert.equal(fs.readdirSync(path.join(configuration.dataDir, 'assignments')).length, 1);
});
test('explicit dispatch preserves assignee hold even when runtime is enabled', () => {
  const first = bridgePipelineResearch(jobId, { configuration, admit: true });
  const file = path.join(configuration.dataDir, 'assignments', `${first.assignment.assignment_id}.json`);
  const held = JSON.parse(fs.readFileSync(file)); held.status = 'held_by_assignee';
  fs.writeFileSync(file, JSON.stringify(held));
  configuration.runtime = { mode: 'local_control_plane', fleet_dispatch_enabled: true,
    fleet_dispatch_transport: 'native-peer', fleet_dispatch_native_executor: 'local', fleet_dispatcher_hermes_command: '/bin/false' };
  const result = bridgePipelineResearch(jobId, { configuration, dispatch: true, approvalReference: 'test://explicit' });
  assert.equal(result.dispatched, false);
  assert.equal(result.preserved_existing_status, true);
});
