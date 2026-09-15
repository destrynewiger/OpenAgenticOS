import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createNightResearchEngine } from '../src/overnightResearch.js';

const app = fs.readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const section = (source, start, end) => {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Existing implementation seam: ${start}`);
  return source.slice(first, last);
};
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const turn = () => new Promise(resolve => setImmediate(resolve));
const emptyPage = { rows: [], total: 0, offset: 0, limit: 25 };
function snapshot(completed = 3) {
  return { schema_version: 'byteport.research-preview.v1', summary: { jobs: { completed }, owners: [] },
    jobs_page: emptyPage, total: completed, sampled: 0, details: [], errors: [], observed_at: '2026-09-10T02:00:00.000Z' };
}
function queueUI(readSnapshot) {
  const timers = [], calls = [];
  const context = vm.createContext({ URL, URLSearchParams, Date, workQueueReadSerial: 0, workQueueReadsInFlight: 0,
    renderEpoch: 1, stopJobPolling: null, view: { innerHTML: '' }, location: { hash: '#/planned' },
    document: { querySelector: () => null }, workQueueState: { limit: 50, offset: 0, intakeOffset: 0 }, nightQueueState: { limit: 25, offset: 0, owner: '', status: '' },
    safeArray: value => Array.isArray(value) ? value : [], esc: value => String(value ?? ''), attr: value => String(value ?? ''), count: value => String(value ?? 'unknown'), countOrDash: value => String(value ?? 'unknown'),
    badge: value => String(value), pipelineOptions: () => '', pipelineStatusTone: () => '', pipelineBlockers: () => '', populationStrip: () => '', toast: () => {},
    ownedQueueSummary: pipeline => `SUMMARY:${pipeline.research?.jobs?.completed ?? 'unknown'}`,
    morningResearchPane: page => `MORNING:${page.total ?? 'unknown'}`, conversionQueuePane: () => 'CONVERSION',
    nightResearchTable: page => `FILTERED:${page.rows?.map(row => row.id).join(',') || ''}`,
    pipelineSummary: async () => ({ owners: [], jobs: {}, research: { jobs: { completed: 2 } } }),
    api: async path => { calls.push(path); if (path.startsWith('/research-queue/preview')) return readSnapshot(path); return emptyPage; },
    setInterval: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer; }, clearInterval: timer => { timer.cleared = true; } });
  vm.runInContext(section(app, 'async function loadMorningResearchProposals(', 'function morningResearchPane(')
    + section(app, 'async function renderPlannedOutreach(', 'window.setWorkQueueFilter'), context);
  return { context, timers, calls };
}

test('Work Queue uses one research snapshot for summary, morning rows and filtered job page', async () => {
  const current = snapshot(3); current.jobs_page = { ...emptyPage, rows: [{ id: 'groq', state: 'completed' }] };
  const { context, calls, timers } = queueUI(() => current);
  context.nightQueueState.owner = 'john-bacchi'; context.nightQueueState.status = 'held';
  await context.renderPlannedOutreach();
  assert.match(context.view.innerHTML, /SUMMARY:3/); assert.doesNotMatch(context.view.innerHTML, /SUMMARY:2/);
  assert.match(context.view.innerHTML, /MORNING:3/); assert.match(context.view.innerHTML, /FILTERED:groq/);
  const researchCalls = calls.filter(path => path.startsWith('/research-queue/'));
  assert.equal(researchCalls.length, 1); assert.match(researchCalls[0], /owner=john-bacchi/); assert.match(researchCalls[0], /status=held/);
  assert.equal(timers.length, 1); assert.equal(timers[0].ms, 60_000);
});

test('older same-route completion cannot overwrite newer filter/readback state', async () => {
  const old = deferred(); let reads = 0;
  const { context } = queueUI(() => ++reads === 1 ? old.promise : snapshot(4));
  const pending = context.renderPlannedOutreach({ schedulePolling: false });
  await context.renderPlannedOutreach({ schedulePolling: false });
  assert.match(context.view.innerHTML, /SUMMARY:4/);
  old.resolve(snapshot(3)); await pending;
  assert.match(context.view.innerHTML, /SUMMARY:4/); assert.doesNotMatch(context.view.innerHTML, /SUMMARY:3/);
});

test('older preparation-read failure cannot replace a newer successful view with an error', async () => {
  const old = deferred();
  const { context } = queueUI(() => snapshot(4));
  const api = context.api; let reads = 0;
  context.api = path => path.startsWith('/pipeline/jobs?') && ++reads === 1 ? old.promise : api(path);
  const pending = context.renderPlannedOutreach({ schedulePolling: false });
  await context.renderPlannedOutreach({ schedulePolling: false });
  old.reject(new Error('Old request failed'));
  await assert.doesNotReject(pending); assert.match(context.view.innerHTML, /SUMMARY:4/);
});

test('poll is registered before loading, skips in-flight reads and preserves modal/route guards', async () => {
  const first = deferred(); let reads = 0;
  const { context, timers } = queueUI(() => ++reads === 1 ? first.promise : snapshot(4));
  const pending = context.renderPlannedOutreach();
  assert.equal(timers.length, 1, 'initial read failure or delay must not prevent scheduled recovery');
  timers[0].callback(); assert.equal(reads, 1, 'no overlapping poll while first request is pending');
  first.resolve(snapshot(3)); await pending;
  timers[0].callback(); await turn(); assert.equal(reads, 2); assert.match(context.view.innerHTML, /SUMMARY:4/);
  context.document.querySelector = () => ({}); timers[0].callback(); await turn(); assert.equal(reads, 2);
  context.document.querySelector = () => null; context.renderEpoch++; timers[0].callback(); await turn(); assert.equal(reads, 2);
});

test('unavailable or inconsistent research snapshot never falls back to stale pipeline zero/counts', async () => {
  for (const read of [() => { throw new Error('Snapshot unavailable'); }, () => ({ ...snapshot(3), total: 4 })]) {
    const { context, timers } = queueUI(read);
    await context.renderPlannedOutreach();
    assert.match(context.view.innerHTML, /SUMMARY:unknown/); assert.match(context.view.innerHTML, /MORNING:unknown/);
    assert.equal(timers.length, 1);
  }
});

function previewAPI({ failList = false } = {}) {
  const commands = [], lists = [], source = section(server, 'function researchQueuePreviewSnapshot(', "route('GET', '/api/research-queue/preview'");
  const context = vm.createContext({ Date, URLSearchParams,
    getDb: () => ({ exec: sql => commands.push(sql) }),
    getNightResearchSummary: () => ({ jobs: { completed: 3 }, owners: [] }),
    listNightResearchJobs: options => { lists.push(options); if (failList) throw new Error('Read failed'); return options.limit === 10 ? { total: 3, rows: [{ id: 'one', state: 'completed' }, { id: 'two', state: 'completed' }, { id: 'three', state: 'completed' }] } : emptyPage; },
    getNightResearchJob: id => { if (id === 'two') throw new Error('Receipt unavailable'); return { id, state: 'completed', account_name: id }; } });
  vm.runInContext(source, context);
  return { context, commands, lists };
}

test('GET preview reads totals, filtered list and bounded completed details inside one synchronous database snapshot', () => {
  const { context, commands, lists } = previewAPI();
  const result = context.researchQueuePreviewSnapshot(new URLSearchParams('owner=john-bacchi&status=held&limit=25&offset=50'));
  assert.equal(result.schema_version, 'byteport.research-preview.v1'); assert.equal(typeof result.then, 'undefined');
  assert.equal(result.summary.jobs.completed, result.total); assert.equal(result.total, 3);
  assert.equal(result.sampled, 3); assert.equal(result.details.length, 2); assert.equal(result.errors.length, 1);
  assert.equal(lists[0].owner, 'john-bacchi'); assert.equal(lists[0].status, 'held'); assert.equal(lists[0].offset, '50');
  assert.equal(lists[1].status, 'completed'); assert.equal(lists[1].limit, 10); assert.equal(lists[1].owner, undefined);
  assert.match(commands[0], /^SAVEPOINT /); assert.match(commands.at(-1), /^RELEASE /);
  const route = server.slice(server.indexOf("route('GET', '/api/research-queue/preview'"), server.indexOf("route('GET', '/api/research-queue/jobs'"));
  assert.match(route, /cache-control.*no-store/);
});

test('preview read failure rolls back and releases only its own database savepoint', () => {
  const { context, commands } = previewAPI({ failList: true });
  assert.throws(() => context.researchQueuePreviewSnapshot(new URLSearchParams()), /Read failed/);
  assert.match(commands[1], /^ROLLBACK TO /); assert.match(commands[2], /^RELEASE /);
  assert.ok(commands.every(sql => !/BEGIN|COMMIT|INSERT|UPDATE|DELETE/.test(sql)));
});

test('real in-memory SQLite research getters execute within the preview savepoint without changing native rows', () => {
  const database = new DatabaseSync(':memory:');
  try {
    const engine = createNightResearchEngine({ getDb: () => database, now: () => '2026-09-10T02:00:00.000Z', verifiedDomainsManifest: null });
    engine.initializeNightResearch();
    for (let id = 1; id <= 3; id++) {
      const row = { id: `account-${id}`, account_id: id, account_name: `Account ${id}`, owner_id: 'alex-newiger', owner_label: 'Alex', priority: id,
        state: 'completed', input_sha256: 'a'.repeat(64), latest_input_sha256: 'a'.repeat(64), account_json: JSON.stringify({ id, name: `Account ${id}` }),
        contacts_json: '[]', preparation_ids_json: '[]', source_owners_json: '[]', created_at: '2026-09-10T02:00:00.000Z', updated_at: '2026-09-10T02:00:00.000Z' };
      database.prepare(`INSERT INTO gtm_night_research_jobs(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
    }
    const nativeBefore = JSON.stringify(database.prepare('SELECT * FROM gtm_night_research_jobs ORDER BY id').all());
    const changesBefore = database.prepare('SELECT total_changes() n').get().n;
    const context = vm.createContext({ Date, getDb: () => database, ...engine });
    vm.runInContext(section(server, 'function researchQueuePreviewSnapshot(', "route('GET', '/api/research-queue/preview'"), context);
    const result = context.researchQueuePreviewSnapshot(new URLSearchParams('status=completed&limit=1&offset=1'));
    assert.equal(result.summary.jobs.completed, 3); assert.equal(result.total, 3); assert.equal(result.sampled, 3);
    assert.equal(result.jobs_page.rows.length, 1); assert.equal(result.jobs_page.rows[0].id, 'account-2');
    assert.deepEqual(Array.from(result.details, detail => detail.id), ['account-3', 'account-2', 'account-1']);
    assert.equal(result.errors.length, 0);
    assert.equal(database.prepare('SELECT total_changes() n').get().n, changesBefore);
    assert.equal(JSON.stringify(database.prepare('SELECT * FROM gtm_night_research_jobs ORDER BY id').all()), nativeBefore);
    database.exec('BEGIN'); database.exec('ROLLBACK');
  } finally { database.close(); }
});
