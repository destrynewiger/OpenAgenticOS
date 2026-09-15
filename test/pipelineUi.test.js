import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import { buildGraph } from '../src/graph.js';

const appPath = fileURLToPath(new URL('../src/dashboard/app.js', import.meta.url));
const stylesPath = fileURLToPath(new URL('../src/dashboard/styles.css', import.meta.url));
const app = fs.readFileSync(appPath, 'utf8');
const styles = fs.readFileSync(stylesPath, 'utf8');

function section(start, end) {
  const first = app.indexOf(start);
  const last = app.indexOf(end, first + start.length);
  assert.ok(first >= 0, `missing section start: ${start}`);
  assert.ok(last > first, `missing section end: ${end}`);
  return app.slice(first, last);
}

function assertNoMisleadingPopulationClaims(source) {
  assert.doesNotMatch(source, /\b(?:571|3483|3339|2071)\b/, 'live population totals must come from the shared API');
  assert.doesNotMatch(source, /Daily Operating Queue/, 'legacy account rank must not be presented as the owned job queue');
}

test('all required dashboard surfaces use the shared population readback', () => {
  const surfaces = [
    section('async function renderExecutionJobs', 'setInterval(() =>'),
    section('async function renderHome', '// ---------- ACCOUNTS'),
    section('async function renderAccounts', 'const workQueueState'),
    section('async function renderPlannedOutreach', 'window.setWorkQueueFilter'),
    section('async function renderAgentOs', '// Keep the live surfaces'),
    section('async function renderQueue', 'window.rebuildQueue'),
    section('async function renderMap', 'let mapController'),
    section('async function renderContacts', '// ---------- SIGNALS'),
    section('async function renderSignals', 'window.applySignalFilters'),
    section('async function renderExports', 'window.downloadExport'),
  ];
  for (const source of surfaces) assert.match(source, /populationStrip\(/);
  assert.match(app, /Byteport-marked accounts/);
  assert.match(app, /candidates; qualification required/);
  assert.match(app, /All contact rows/);
  assert.match(app, /Unique DB people/);
  assert.match(app, /Duplicate rows/);
  assert.match(app, /Engine readback age/);
  assert.match(app, /not automatically verified intent/);
  const population = section('function populationStrip', 'function ownedQueueSummary');
  assert.match(population, /source exported at/);
  assert.match(population, /event date unknown; observed\/ingested at/);
  assert.match(population, /source_exported_at/);
  assert.match(population, /imported_at/);
  assert.doesNotMatch(population, /: snapshot /, 'ingest time must not be presented as a source-event snapshot');
  assertNoMisleadingPopulationClaims(app);
  assert.throws(() => assertNoMisleadingPopulationClaims('571 qualified targets'));
});

test('owned queue, held intake, signals, and export copy preserve lifecycle boundaries', () => {
  const executionJobs = section('async function renderExecutionJobs', 'setInterval(() =>');
  const jobsGuards = executionJobs.match(/epoch !== renderEpoch \|\| \(location\.hash\.replace\(\/\^#\/, ''\) \|\| '\/'\) !== '\/jobs'/g) || [];
  assert.equal(jobsGuards.length, 2, 'Jobs route guards both DOM readback and interval creation after the awaited fetch');
  assert.match(executionJobs, /await update\(\);\s+if \(epoch !== renderEpoch/);

  const queue = section('async function renderPlannedOutreach', 'window.setWorkQueueFilter');
  assert.match(queue, /\/pipeline\/jobs\?/);
  assert.match(queue, /\/pipeline\/intake\?/);
  assert.match(queue, /data_scope/);
  assert.match(queue, /legacy_scope_review/);
  assert.match(queue, /Backlog · no invented deadline/);
  assert.match(queue, /null account ID is a hold/);
  assert.match(queue, />View evidence<\/button>/);
  assert.match(queue, /title="Open stored evidence for internal job/);
  assert.match(queue, /<th>Evidence<\/th>/);
  assert.match(queue, /schedulePolling: false, polling: true/);
  assert.match(queue, /#modal-root \.pipeline-artifact-modal/);
  assert.match(queue, /60000/);
  assert.match(queue, /stopJobPolling/);
  assert.match(app, /Prepared means the bounded artifact exists; it does not mean the business action ran or completed/);
  assert.match(app, /Owner labels are intended lanes, not accepted remote assignments/);
  assert.match(app, /Preparation states/);
  assert.match(app, /preparation held/);
  assert.match(app, /owner\.execution_held/);
  assert.match(app, /execution held:/);
  assert.match(app, /business completed:/);
  assert.match(app, /Internal job ID:/);

  const signals = section('async function renderSignals', 'window.applySignalFilters');
  assert.match(signals, /\/signals\/page\?/);
  assert.match(signals, /include_gaps/);
  assert.match(signals, /Non-gap signal records/);
  assert.match(signals, /missing-data gaps tracked separately/);

  const exportsUi = section('async function renderExports', 'window.downloadExport');
  assert.match(exportsUi, /Outbound file formats &amp; export history/);
  assert.match(exportsUi, /They are not new imports/);
  assert.match(exportsUi, /Source coverage/);
});

test('pipeline UI classes provide responsive queue, population, and artifact layouts', () => {
  for (const className of [
    '.population-strip', '.population-sources', '.queue-summary', '.owner-queue-grid',
    '.work-queue-controls', '.legacy-scope-row', '.pagination-bar', '.unresolved-intake',
    '.pipeline-artifact-modal', '.artifact-json', '.queue-status-label',
  ]) assert.match(styles, new RegExp(className.replace('.', '\\.')));
  assert.match(styles, /@media \(max-width: 680px\)/);
});

test('graph stats distinguish database totals, filter matches, and displayed nodes', () => {
  resetForTests();
  const shown = db.createAccount({ name: 'Shown', website: 'shown.example', rootly_customer: 'no' });
  const filtered = db.createAccount({ name: 'Filtered', website: 'filtered.example', rootly_customer: 'no' });
  const excluded = db.createAccount({ name: 'Existing customer', website: 'customer.example', rootly_customer: 'yes' });
  db.updateAccount(shown.id, { score: 90, band: 'work_today' });
  db.updateAccount(filtered.id, { score: 80, band: 'sequence_week' });
  db.updateAccount(excluded.id, { score: 100, band: 'work_today' });
  const shownOne = db.addContact(shown.id, { name: 'Shown One' });
  db.addContact(shown.id, { name: 'Shown Two' });
  const filteredOne = db.addContact(filtered.id, { name: 'Filtered One' });
  const excludedOne = db.addContact(excluded.id, { name: 'Excluded One' });
  db.replaceQueue([
    { account_id: shown.id, contact_id: shownOne.id, rank: 0 },
    { account_id: filtered.id, contact_id: filteredOne.id, rank: 1 },
    { account_id: excluded.id, contact_id: excludedOne.id, rank: 2 },
  ]);

  const graph = buildGraph({ bands: ['work_today'], limit: 1, includeTech: false });
  assert.equal(graph.stats.accounts, 1, 'backward-compatible account count is displayed count');
  assert.equal(graph.stats.contacts, 2, 'backward-compatible contact count is displayed count');
  assert.equal(graph.stats.queued, 1, 'backward-compatible queued count is displayed count');
  assert.deepEqual({
    totalAccounts: graph.stats.totalAccounts,
    eligibleAccounts: graph.stats.eligibleAccounts,
    matchingAccounts: graph.stats.matchingAccounts,
    displayedAccounts: graph.stats.displayedAccounts,
    totalContacts: graph.stats.totalContacts,
    matchingContacts: graph.stats.matchingContacts,
    displayedContacts: graph.stats.displayedContacts,
    totalQueued: graph.stats.totalQueued,
    matchingQueued: graph.stats.matchingQueued,
    displayedQueued: graph.stats.displayedQueued,
  }, {
    totalAccounts: 3,
    eligibleAccounts: 2,
    matchingAccounts: 1,
    displayedAccounts: 1,
    totalContacts: 4,
    matchingContacts: 2,
    displayedContacts: 2,
    totalQueued: 3,
    matchingQueued: 1,
    displayedQueued: 1,
  });
});
