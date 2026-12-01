import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const database = new DatabaseSync('/Users/alex-byteport/gtm-command-center/data/gtm.db', { readOnly: true });

try {
  assert.equal(database.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  const columns = new Set(database.prepare('PRAGMA table_info(gtm_night_research_jobs)').all().map(row => row.name));
  for (const column of ['revision', 'current', 'supersedes_job_id']) assert.ok(columns.has(column), `missing ${column}`);

  const accounts = database.prepare('SELECT count(*) n FROM accounts').get().n;
  const current = database.prepare('SELECT count(*) n FROM gtm_night_research_jobs WHERE current=1').get().n;
  assert.equal(current, accounts, 'exactly one current research job per account');
  assert.equal(database.prepare('SELECT count(*) n FROM (SELECT account_id FROM gtm_night_research_jobs WHERE current=1 GROUP BY account_id HAVING count(*)<>1)').get().n, 0);
  assert.equal(database.prepare('SELECT count(*) n FROM (SELECT account_id,input_sha256 FROM gtm_night_research_jobs GROUP BY account_id,input_sha256 HAVING count(*)>1)').get().n, 0);

  const stranded = database.prepare("SELECT count(*) n FROM gtm_night_research_jobs WHERE current=1 AND state IN ('completed','held') AND latest_input_sha256<>input_sha256").get().n;
  assert.equal(stranded, 0, 'no changed terminal input is hidden from the current queue');
  const historicalDrift = database.prepare("SELECT count(*) n FROM gtm_night_research_jobs WHERE state IN ('completed','held') AND latest_input_sha256<>input_sha256").get().n;
  assert.equal(historicalDrift, 0, 'terminal snapshots remain internally immutable');

  const results = database.prepare('SELECT count(*) n FROM gtm_night_research_results').get().n;
  assert.ok(results >= 559, `expected at least 559 preserved results, observed ${results}`);
  assert.equal(database.prepare('SELECT count(*) n FROM gtm_night_research_results r LEFT JOIN gtm_night_research_jobs j ON j.id=r.job_id WHERE j.id IS NULL').get().n, 0, 'every durable result still joins its immutable job');
  const revisions = database.prepare('SELECT count(*) n FROM gtm_night_research_jobs WHERE revision>1').get().n;
  assert.ok(revisions >= 65, `expected at least 65 admitted refresh revisions, observed ${revisions}`);

  const states = Object.fromEntries(database.prepare('SELECT state,count(*) n FROM gtm_night_research_jobs WHERE current=1 GROUP BY state').all().map(row => [row.state, row.n]));
  console.log(JSON.stringify({ accounts, current_jobs: current, refresh_revisions: revisions, durable_results: results, current_states: states, stranded_terminal_jobs: stranded }));
  console.log('TERMINAL REFRESH RECOVERY VERIFIED');
} finally {
  database.close();
}
