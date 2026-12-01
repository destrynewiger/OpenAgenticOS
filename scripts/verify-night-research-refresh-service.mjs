import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const database = new DatabaseSync('/Users/alex-byteport/gtm-command-center/data/gtm.db', { readOnly: true });
const read = async path => {
  const response = await fetch(`http://127.0.0.1:4100${path}`, { signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, path);
  return response.json();
};

try {
  const summary = await read('/api/research-queue');
  const control = database.prepare('SELECT active_job_id FROM gtm_night_research_control WHERE id=1').get();
  const grouped = Object.fromEntries(database.prepare('SELECT state,count(*) n FROM gtm_night_research_jobs WHERE current=1 GROUP BY state').all().map(row => [row.state, row.n]));
  const current = database.prepare('SELECT count(*) n FROM gtm_night_research_jobs WHERE current=1').get().n;
  assert.equal(summary.jobs.total, current);
  for (const state of ['queued', 'running', 'retry_wait', 'completed', 'held']) assert.equal(summary.jobs[state], grouped[state] || 0, `service ${state} count matches SQLite`);
  assert.equal(summary.schedule.max_concurrent, 1);
  assert.equal(summary.schedule.interval_seconds, 120);
  assert.equal(summary.schedule.timezone, 'America/Los_Angeles');

  if (control.active_job_id) {
    const active = database.prepare('SELECT id,state,inference_key,current FROM gtm_night_research_jobs WHERE id=?').get(control.active_job_id);
    assert.ok(active, 'active reservation references a durable job');
    assert.equal(active.current, 1, 'active reservation is for the current revision');
    assert.equal(active.state, 'running');
    assert.ok(active.inference_key, 'active reservation has an exact inference key');
    assert.equal(summary.active_job_id, active.id);
  } else {
    assert.equal(summary.active_job_id, null);
  }

  console.log(JSON.stringify({ service_state: summary.state, jobs: summary.jobs, active_job_id: summary.active_job_id, schedule: summary.schedule }));
  console.log('NIGHT RESEARCH SERVICE VERIFIED');
} finally {
  database.close();
}
