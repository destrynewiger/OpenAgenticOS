// Read-only native verification. --capture-baseline writes only a new, hashed
// pre-deployment evidence file, never the database or any runtime configuration.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
const require = createRequire(import.meta.url);
const collector = require('/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/gtm-execution-results.js');
const root = '/Users/alex-byteport/gtm-command-center';
const baselineFile = `${root}/.unlazy/gtm-night-research-native-baseline.json`;
const runtimeFile = '/Users/alex-byteport/.config/byteport-human-job-router/runtime.json';
const hash = value => createHash('sha256').update(value).digest('hex');
const database = new DatabaseSync(`${root}/data/gtm.db`, { readOnly: true });
const read = async url => { const r = await fetch(`http://127.0.0.1:4100${url}`, { signal: AbortSignal.timeout(30000) }); assert.equal(r.status, 200, url); return r.json(); };
try {
  if (process.argv.includes('--capture-baseline')) {
    const tables = {};
    for (const table of ['accounts', 'contacts', 'signals', 'tasks', 'quotes', 'tech']) {
      if (!database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue;
      const rows = database.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
      tables[table] = { count: rows.length, max_id: rows.at(-1)?.id || 0, sha256: hash(JSON.stringify(rows)) };
    }
    fs.mkdirSync(`${root}/.unlazy`, { recursive: true });
    fs.writeFileSync(baselineFile, JSON.stringify({ captured_at: new Date().toISOString(), tables, runtime_sha256: hash(fs.readFileSync(runtimeFile)) }, null, 2), { flag: 'wx' });
    console.log('NIGHT_RESEARCH_BASELINE_CAPTURED');
  } else {
    const baseline = JSON.parse(fs.readFileSync(baselineFile));
    assert.equal(database.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    for (const [table, prior] of Object.entries(baseline.tables)) {
      const rows = database.prepare(`SELECT * FROM ${table} WHERE id<=? ORDER BY id`).all(prior.max_id);
      assert.equal(rows.length, prior.count, `${table}: original records preserved`);
      assert.equal(hash(JSON.stringify(rows)), prior.sha256, `${table}: original contents preserved`);
    }
    assert.equal(hash(fs.readFileSync(runtimeFile)), baseline.runtime_sha256, 'legacy operator hold unchanged');
    const summary = await read('/api/research-queue');
    const pipeline = await read('/api/pipeline');
    assert.equal(summary.jobs.total, database.prepare('SELECT count(*) n FROM accounts').get().n, 'all known accounts assessed');
    assert.equal(summary.jobs.total, Object.entries(summary.jobs).filter(([key]) => key !== 'total').reduce((n, [, count]) => n + count, 0));
    assert.equal(summary.schedule.max_concurrent, 1);
    assert.ok(summary.schedule.interval_seconds >= 120);
    assert.equal(summary.schedule.timezone, 'America/Los_Angeles');
    assert.equal(summary.schedule.start_hour, 21); assert.equal(summary.schedule.end_hour, 7);
    assert.equal(pipeline.research.jobs.total, summary.jobs.total);
    assert.ok(summary.jobs.completed > 0, 'at least one real account research job completed');
    const page = await read('/api/research-queue/jobs?status=completed&limit=10');
    assert.ok(page.rows.length > 0); assert.ok(page.rows.every(job => job.state === 'completed'));
    const execution = await read('/api/execution-results');
    assert.equal(execution.readback.verified, true);
    assert.equal(collector.validateSnapshot(execution.snapshot), true);
    assert.equal(collector.validateReceiptForSnapshot(execution.receipt, execution.snapshot), true);
    let remote = 0;
    const observed = [];
    for (const row of page.rows) {
      const job = await read(`/api/research-queue/jobs/${encodeURIComponent(row.id)}`);
      assert.equal(job.result_integrity_verified, true);
      assert.equal(collector.validateLocalResearchReceipt(job.result), true);
      const native = JSON.parse(fs.readFileSync(`${root}/data/execution-results/research/${job.id}.json`, 'utf8'));
      assert.equal(native.result_sha256, job.result.result_sha256);
      assert.equal(job.result.research_task_completed, true);
      assert.equal(job.result.business_completion_confirmed, false);
      const admitted = execution.results.find(r => r.source === 'local_research_receipt' && r.job_id === job.id && r.run_id === job.result.run_id);
      assert.equal(admitted?.state, 'DONE', 'main GTM collector accepted this exact research run');
      assert.equal(admitted.completion_scope, 'public_research_only');
      assert.equal(admitted.details.research_task_completed, true);
      if (job.result.inference_receipt.node_id !== '6d59e220-e735-4fb3-9969-541bd5adf350') remote++;
      observed.push({ account: job.account_name, job: job.id, machine: job.result.inference_receipt.node_name, model: job.result.model,
        findings: job.result.findings.length, candidate_people: [...new Set(job.result.assignments.flatMap(a => a.contact_ids))].length,
        sources: job.result.sources.map(s => s.url), result_sha256: job.result.result_sha256 });
    }
    assert.ok(remote > 0, 'real research inference executed on another PAIR machine');
    console.log(JSON.stringify({ observed_at: new Date().toISOString(), jobs: summary.jobs, schedule: summary.schedule, owners: summary.owners, verified_research: observed,
      main_engine_receipt: execution.receipt.receipt_id, legacy_hold_unchanged: true }, null, 2));
    console.log('NIGHT_RESEARCH_LIVE_PASS');
  }
} finally { database.close(); }
