// Read-only comparison of the running API, durable SQLite artifacts and baseline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../src/csv.js';
const baseline = JSON.parse(fs.readFileSync(new URL('../.unlazy/gtm-unified-pipeline-2026-09-09/evidence/native-baseline.json', import.meta.url)));
const database = new DatabaseSync(fileURLToPath(new URL('../data/gtm.db', import.meta.url)), { readOnly: true });
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = async endpoint => {
  const response = await fetch(`http://127.0.0.1:4100${endpoint}`, { signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, endpoint);
  return response.json();
};
try {
  assert.equal(database.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  for (const [table, before] of Object.entries(baseline.tables)) {
    const original = database.prepare(`SELECT * FROM ${table} WHERE id<=? ORDER BY id`).all(before.max_id);
    assert.equal(original.length, before.count, `${table}: original rows preserved`);
    assert.equal(hash(JSON.stringify(original)), before.sha256, `${table}: original content preserved`);
  }
  assert.equal(hash(fs.readFileSync('/Users/alex-byteport/.config/byteport-human-job-router/runtime.json')), baseline.runtime_sha256, 'legacy dispatch/security runtime untouched');
  const pipeline = await read('/api/pipeline');
  assert.equal(pipeline.runtime.state, 'running', pipeline.runtime.error);
  for (const [metric, table] of [['accounts', 'accounts'], ['contact_rows', 'contacts'], ['signals', 'signals']]) {
    assert.equal(pipeline.metrics[metric], database.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, metric);
  }
  assert.equal(pipeline.metrics.signal_observations + pipeline.metrics.missing_data_signals, pipeline.metrics.signals);
  assert.equal(pipeline.metrics.unique_people + pipeline.metrics.duplicate_contact_rows, pipeline.metrics.contact_rows);
  assert.equal(pipeline.owners.reduce((sum, owner) => sum + owner.total, 0), pipeline.jobs.total);
  assert.equal(pipeline.jobs.dispatched, 0);
  assert.equal(pipeline.jobs.business_completed, 0);
  assert.ok(pipeline.jobs.by_status.prepared > 0, 'real local preparation ran');
  const jobs = await read('/api/pipeline/jobs?scope=byteport&status=prepared&limit=3');
  assert.ok(jobs.total > 0);
  for (const row of jobs.rows) {
    const job = await read(`/api/pipeline/jobs/${row.id}`);
    assert.equal(job.artifact_integrity_verified, true);
    assert.equal(job.receipt.status, 'accepted');
    assert.equal(job.receipt.completion_scope, 'preparation_only');
    assert.equal(job.business_completion_confirmed, false);
    assert.equal(job.execution_state, 'held');
  }
  const intake = await read('/api/pipeline/intake?limit=500');
  assert.equal(intake.total, database.prepare("SELECT COUNT(*) n FROM gtm_source_records WHERE status='held'").get().n);
  const signals = await read('/api/signals/page?limit=100');
  assert.equal(signals.total, pipeline.metrics.signal_observations);
  assert.ok(signals.rows.every(row => row.kind !== 'missing_data'));
  const graph = await read('/api/graph?limit=150');
  assert.equal(graph.stats.totalAccounts, pipeline.metrics.accounts);
  assert.equal(graph.stats.totalContacts, pipeline.metrics.contact_rows);
  assert.ok(graph.stats.displayedAccounts <= 150);
  const readyCount = database.prepare("SELECT COUNT(*) n FROM accounts WHERE status='ready_to_sequence'").get().n;
  if (readyCount === 0) for (const target of ['apollo', 'amplemarket']) {
    const response = await fetch(`http://127.0.0.1:4100/api/export?target=${target}&status=ready_to_sequence`);
    assert.equal(response.status, 200);
    assert.equal(parseCsv(await response.text()).length, 1, `${target}: empty eligible selection exports only headers`);
  }
  const execution = await read('/api/execution-results');
  assert.equal(execution.readback?.verified, true);
  const receipts = execution.results.filter(result => result.job_id?.startsWith('gtm-local-preparation-'));
  assert.ok(receipts.length > 0, 'main GTM collector accepted preparation receipts');
  assert.ok(receipts.every(result => result.state === 'DONE' && result.completion_scope === 'preparation_only' && !result.business_completion_confirmed));
  const acceptedArtifacts = new Set(receipts.flatMap(result => result.details?.receipts || []).map(receipt => receipt.artifact_id));
  const plannedSources = database.prepare("SELECT * FROM gtm_source_records WHERE source_id IN ('byteport_community_play_map_2026_09_08','byteport_scott_media_play_2026_09_08') AND status<>'held'").all();
  assert.equal(plannedSources.length, 33, 'existing 27 community and six Scott first-contact plans admitted');
  const plannedOwners = {};
  for (const source of plannedSources) {
    const expected = JSON.parse(source.record_json);
    const row = database.prepare('SELECT id FROM gtm_pipeline_jobs WHERE current=1 AND contact_id=?').get(source.contact_id);
    assert.ok(row, 'exact linked person has a current preparation job');
    const job = await read(`/api/pipeline/jobs/${row.id}`);
    assert.equal(job.owner_id, expected.owner_id);
    assert.equal(job.play, expected.play);
    assert.equal(job.assignment_status, 'proposed');
    assert.equal(job.artifact_integrity_verified, true);
    assert.equal(job.artifact.assignment_status, 'proposed');
    assert.equal(job.artifact.qualification.buyer_intent_verified, false);
    assert.equal(job.business_completion_confirmed, false);
    assert.ok(acceptedArtifacts.has(job.receipt.artifact_id), 'main GTM engine accepted this owner packet artifact');
    if (expected.play.includes('Halo cancelled')) assert.ok(job.blockers.includes('cancelled_halo_event_do_not_invite'));
    plannedOwners[job.owner_id] = (plannedOwners[job.owner_id] || 0) + 1;
  }
  assert.deepEqual(plannedOwners, { 'alex-newiger': 19, 'katherine-talent': 8, 'scott-n': 6 });
  for (const manifest of pipeline.source_coverage.manifests) {
    const visible = pipeline.coverage.find(source => source.source === manifest.source_id);
    assert.equal(visible.records, manifest.row_count, 'source count visible in export coverage');
    if (manifest.source_kind !== 'engine_export') assert.equal(visible.matched + visible.held + (manifest.coverage.duplicate || 0), manifest.row_count);
  }
  console.log(JSON.stringify({observed_at: new Date().toISOString(), metrics:pipeline.metrics, jobs:pipeline.jobs,
    owners:pipeline.owners.map(({id,total,prepared,held})=>({id,total,prepared,held})), source_coverage:pipeline.source_coverage.counts,
    unresolved_intake:intake.total, verified_proposed_owner_plans:plannedOwners,
    received_preparation_batches:receipts.length, execution_receipt:execution.receipt.receipt_id,
    legacy_content_preserved:true, export_empty_selection_verified:true, runtime:pipeline.runtime}, null, 2));
  console.log('LIVE PIPELINE READBACK PASSED');
} finally { database.close(); }
