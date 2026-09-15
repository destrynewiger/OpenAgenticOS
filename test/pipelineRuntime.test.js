import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resetForTests, getDb } from '../src/db.js';
import * as db from '../src/models.js';
import { reconcilePipeline, runPreparationBatch } from '../src/gtmPipeline.js';
import { publishPreparationOutbox, livePipelineSummary } from '../src/pipelineRuntime.js';
import { reconcileSourceInputs } from '../src/sourceReconciliation.js';
const require = createRequire(import.meta.url);
const results = require('/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/gtm-execution-results.js');

test('source coverage maps native row counts and held records to the dashboard contract', () => {
  resetForTests();
  reconcileSourceInputs([{ source_id: 'coverage-control', source_kind: 'local_coordination',
    source_ref: 'local-control', fingerprint: 'coverage-control', record_type: 'account',
    rows: [{ account_name: 'Coverage account', domain: 'coverage.example' }, { account_name: '' }] }],
    { database: getDb(), apply: true });
  reconcilePipeline();
  const source = livePipelineSummary().coverage.find(row => row.source === 'coverage-control');
  assert.equal(source.records, 2);
  assert.equal(source.matched, 1);
  assert.equal(source.held, 1);
  assert.match(source.reason, /proposed owner\/play/);
});

test('durable preparation receipts are verified, exported once, and accepted by GTM as preparation only', () => {
  resetForTests();
  const a = db.createAccount({ name: 'Local packet control', domain: 'packet.example', notes: 'Byteport current qualification required' });
  db.upsertContact(a.id, { name: 'Packet Control', email: 'packet@packet.example' });
  reconcilePipeline();
  runPreparationBatch({ limit: 1 });
  const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'byteport-pipeline-receipt-'));
  const first = publishPreparationOutbox({ outputDirectory });
  assert.equal(first.published, 1);
  const native = JSON.parse(fs.readFileSync(first.receipt_path, 'utf8'));
  assert.equal(native.result_sha256, results.stableSha256(native.summary));
  const collected = results.collectNativeExecutionResults({ readonly_preparation_dir: outputDirectory });
  assert.equal(typeof collected.then, 'undefined');
  const result = collected.results.find(r => r.job_id === native.job_id);
  assert.ok(result);
  assert.equal(result.state, 'DONE');
  assert.equal(result.completion_scope, 'preparation_only');
  assert.equal(result.business_completion_confirmed, false);
  assert.equal(publishPreparationOutbox({ outputDirectory }).published, 0);
  // Keep the small temporary native receipt as verification evidence.
});

test('tampered artifact cannot produce a preparation receipt', () => {
  resetForTests();
  const a = db.createAccount({ name: 'Integrity control', domain: 'integrity.example' });
  db.upsertContact(a.id, { name: 'Integrity Person', email: 'person@integrity.example' });
  reconcilePipeline(); runPreparationBatch({ limit: 1 });
  getDb().prepare("UPDATE gtm_pipeline_artifacts SET artifact_json='{}'").run();
  const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'byteport-pipeline-integrity-'));
  assert.throws(() => publishPreparationOutbox({ outputDirectory }), /integrity or scope/);
  assert.equal(fs.readdirSync(outputDirectory).length, 0);
});

test('interrupted pre-publication leaves no partial final receipt and can resume safely', () => {
  resetForTests();
  db.createAccount({ name: 'Interrupted publication', domain: 'publication.example' });
  reconcilePipeline(); runPreparationBatch({ limit: 1 });
  const outputDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'byteport-pipeline-interruption-'));
  const link = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error('simulated local publication interruption'), { code: 'EIO' }); };
  try { assert.throws(() => publishPreparationOutbox({ outputDirectory }), /publication interruption/); }
  finally { fs.linkSync = link; }
  assert.equal(fs.readdirSync(outputDirectory).filter(name => name.endsWith('.json')).length, 0);
  assert.equal(publishPreparationOutbox({ outputDirectory }).published, 1);
  assert.equal(publishPreparationOutbox({ outputDirectory }).published, 0);
  assert.equal(fs.readdirSync(outputDirectory).filter(name => name.endsWith('.json')).length, 1);
});
