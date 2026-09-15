import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = fs.readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');
const first = app.indexOf('function researchSourceLink(');
const last = app.indexOf('function nightResearchTable(', first);
assert.ok(first > 0 && last > first, 'real dashboard research view functions are present');
const code = app.slice(first, last);
function ui(api = async () => { throw new Error('No API fixture'); }) {
  const esc = value => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const context = vm.createContext({ URL, URLSearchParams, Date, api, esc, attr: esc, safeArray: value => Array.isArray(value) ? value : [],
    count: value => Number.isFinite(Number(value)) ? String(value) : 'unknown', countOrDash: value => value == null ? '—' : String(value),
    badge: (label, tone) => `<span class="badge ${tone}">${esc(label)}</span>`,
    pipelineBlockers: blockers => (Array.isArray(blockers) ? blockers : []).map(esc).join(' · ') });
  vm.runInContext(code, context);
  return context;
}
const quote = 'Our video upload workflow processes archival footage.';
const source = { id: 'src-one', url: 'https://acme.example/news', title: 'Company workflow', text: quote,
  fetched_at: '2026-09-09T23:00:00Z', published_at: null };
const proposal = { owner_id: 'scott-n', owner_label: 'Scott N', contact_ids: [1], assignment_status: 'proposed',
  play: 'media_workflow_qualification', reason: 'Research the actual media upload bottleneck.',
  source_refs: [{ source_id: source.id, quote }], blockers: ['verify_exact_person_and_role', 'applicable_outreach_approval_required'] };
function job(overrides = {}) {
  return { id: 'night-research-account-7', account_name: 'Acme', state: 'completed', account: { id: 7, name: 'Acme', domain: 'acme.example' },
    completed_at: '2026-09-09T23:01:00Z', result_integrity_verified: true,
    contacts: [{ id: 1, name: 'Jordan Example', title: 'Video Producer' }, { id: 2, name: 'Unassigned Person', title: 'Accountant' }],
    source_windows: [source], sources: [source],
    result: { assignments: [proposal], findings: [{ source_id: source.id, quote, kind: 'media', freshness: 'undated' }],
      research_task_completed: true, external_actions: 0, provider_mutations: 0, business_completion_confirmed: false, outreach_qualified: false },
    inference_receipt: { state: 'completed', node_name: 'Qualified Mini', model: 'qwen3.5:2b', completed_at: '2026-09-09T23:00:59Z' }, ...overrides };
}
const summary = { jobs: { completed: 27, held: 3 }, owners: [{ id: 'scott-n', label: 'Scott N', morning_candidates: 12 },
  { id: 'john-bacchi', label: 'John Bacchi', morning_candidates: 8 }] };

test('research next action reflects terminal and active states instead of promising another release', () => {
  const { researchNextAction } = ui();
  assert.match(researchNextAction({ state: 'completed' }), /Research complete/);
  assert.doesNotMatch(researchNextAction({ state: 'completed', next_attempt_at: 'old timestamp' }), /release|Eligible/);
  assert.match(researchNextAction({ state: 'running' }), /in progress/);
  assert.equal(researchNextAction({ state: 'held', hold_reason: 'identity missing' }), 'identity missing');
  assert.match(researchNextAction({ state: 'queued' }), /paced night release/);
});

test('research modal renders exact named people, owners, plays, citations and inference without claiming outreach', () => {
  const html = ui().researchJobModal(job());
  for (const expected of ['Jordan Example', 'Video Producer', 'Scott N', 'media workflow qualification', 'actual media upload bottleneck',
    quote, 'https://acme.example/news', 'Publication date unknown', 'Proposed', 'Not sent · research only',
    'verify_exact_person_and_role', 'Qualified Mini', 'qwen3.5:2b', 'Inference state: completed']) assert.ok(html.includes(expected), expected);
  assert.match(html, /Owner proposals are not sending permission/);
  assert.match(html, /Sources checked/);
  assert.match(html, /<details><summary>Exact stored JSON and receipt<\/summary><pre/);
  const readable = html.slice(0, html.indexOf('<details>'));
  assert.doesNotMatch(readable, /Unassigned Person|Accountant/);
  assert.doesNotMatch(readable, /business completed|outreach sent|published event|current intent/i);
});

test('unresolved or missing person IDs never fall back to another company contact', () => {
  const api = ui();
  const unresolved = job({ result: { ...job().result, assignments: [{ ...proposal, contact_ids: [999] }] } });
  const html = api.researchProposalTable(api.researchProposalRows(unresolved));
  assert.match(html, /Person identity unresolved/); assert.match(html, /Held · verify result/);
  assert.doesNotMatch(html, /Jordan Example|Unassigned Person/);
  const accountOnly = job({ result: { ...job().result, assignments: [{ ...proposal, contact_ids: [] }] } });
  const accountHtml = api.researchProposalTable(api.researchProposalRows(accountOnly));
  assert.match(accountHtml, /Person not selected/); assert.match(accountHtml, /Account research proposal only/);
  assert.doesNotMatch(accountHtml, /Jordan Example/);
});

test('held jobs and unverified result integrity are visible, never labeled verified or sent', () => {
  const api = ui();
  const held = api.researchJobModal(job({ state: 'held', result: null, result_integrity_verified: null,
    hold_reason: 'unknown_inference_outcome_do_not_replay', inference_receipt: null }));
  assert.match(held, /Research result held \/ unavailable/); assert.match(held, /unknown_inference_outcome_do_not_replay/);
  assert.match(held, /No completed research result is available/); assert.match(held, /Inference receipt unavailable/);
  assert.doesNotMatch(held, /Research result verified|Not sent · research only/);
  const corrupt = api.researchProposalTable(api.researchProposalRows(job({ result_integrity_verified: false })));
  assert.match(corrupt, /Held · verify result/); assert.doesNotMatch(corrupt, />Proposed<\/span>/);
});

test('citation display rejects missing/inexact quotes and non-HTTP or credential-bearing links', () => {
  const api = ui();
  assert.match(api.researchCitationHtml({ source_id: 'missing', quote }, job()), /Exact citation unavailable/);
  assert.match(api.researchCitationHtml({ source_id: source.id, quote: 'Invented buying intent' }, job()), /Exact citation unavailable/);
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'https://user:pass@acme.example']) assert.match(api.researchSourceLink({ url }), /Source link unavailable/);
  assert.match(api.researchSourceLink(source), /rel="noopener noreferrer"/);
});

test('all API-provided person, play, reason, source and hold text is escaped in rendered cards', () => {
  const malicious = '<img src=x onerror=alert(1)>';
  const injected = job({ account_name: malicious, contacts: [{ id: 1, name: malicious, title: malicious }],
    source_windows: [{ ...source, text: malicious, title: malicious }],
    result: { ...job().result, assignments: [{ ...proposal, owner_label: malicious, play: malicious, reason: malicious,
      blockers: [malicious], source_refs: [{ source_id: source.id, quote: malicious }] }] } });
  const html = ui().researchJobModal(injected);
  assert.doesNotMatch(html, /<img/); assert.match(html, /&lt;img/);
});

test('morning loader uses one bounded read-only snapshot with server summary and hydrated details', async () => {
  const calls = [];
  const details = Array.from({ length: 10 }, (_, i) => job({ id: `job-${i}` }));
  const api = ui(async (...args) => {
    calls.push(args);
    return { schema_version: 'byteport.research-preview.v1', summary: { ...summary, jobs: { completed: 80 } },
      jobs_page: { rows: [] }, total: 80, sampled: 10, details, errors: [], observed_at: '2026-09-09T23:02:00Z' };
  });
  const result = await api.loadMorningResearchProposals();
  assert.equal(calls.length, 1); assert.equal(result.details.length, 10); assert.equal(result.total, 80);
  assert.equal(result.summary.jobs.completed, 80);
  assert.ok(calls.every(args => args.length === 1), 'no POST, mutation body or dispatch');
  assert.equal(calls[0][0], '/research-queue/preview?');
});

test('morning preview identifies its bounded all-time priority window and uses server owner counts', () => {
  const api = ui();
  const html = api.morningResearchPane({ total: 27, sampled: 1, details: [job()], errors: [], observed_at: '2026-09-09T23:02:00Z' }, summary);
  assert.match(html, /Morning prospect proposals/); assert.match(html, /Jordan Example/); assert.match(html, /Video Producer/);
  assert.match(html, /up to 10 completed account jobs, highest priority first, across all completion dates/);
  assert.match(html, /Scott N: 12 people proposed/); assert.match(html, /John Bacchi: 8 people proposed/);
  assert.match(html, /all-time engine totals/); assert.match(html, /held research: 3/);
  assert.match(html, /data-research-job="night-research-account-7"/);
  assert.doesNotMatch(html, /12 people (?:today|in this preview)|latest 10|sent today/i);
});

test('large account results stay bounded to twenty preview rows while full modal preserves people', () => {
  const api = ui(), many = Array.from({ length: 35 }, (_, id) => ({ id, name: `Person ${id}`, title: 'Video Producer' }));
  const detail = job({ contacts: many, result: { ...job().result, assignments: [{ ...proposal, contact_ids: many.map(p => p.id) }] } });
  const html = api.morningResearchPane({ total: 1, sampled: 1, details: [detail], errors: [] }, summary);
  assert.match(html, /Showing 20 of 35 proposal\/person rows/); assert.match(html, /Preview limited to 20 rows/);
  assert.match(html, />Person 19</); assert.doesNotMatch(html, />Person 20</);
  assert.match(api.researchJobModal(detail), />Person 34</);
});

test('snapshot detail failures and changed job identities are reported without hiding readable jobs', async () => {
  const api = ui(async () => ({ schema_version: 'byteport.research-preview.v1', summary: { ...summary, jobs: { completed: 3 } },
    jobs_page: { rows: [] }, total: 3, sampled: 3, details: [job({ id: 'one' })], observed_at: '2026-09-09T23:02:00Z',
    errors: [{ account_name: 'two', error: 'Readback unavailable' }, { account_name: 'three', error: 'Completed job readback changed; refresh required' }] }));
  const result = await api.loadMorningResearchProposals();
  assert.equal(result.details.length, 1); assert.equal(result.errors.length, 2);
  const html = api.morningResearchPane(result, summary);
  assert.match(html, /Jordan Example/); assert.match(html, /2 job details unavailable/); assert.match(html, /readback changed/);
});

test('empty, unavailable and unverified event states are explicit rather than fabricated opportunities', async () => {
  const api = ui(async () => { throw new Error('Queue offline'); });
  const missing = await api.loadMorningResearchProposals();
  assert.match(api.morningResearchPane(missing, undefined), /No zero counts are assumed/);
  assert.match(api.morningResearchPane({ total: 0, sampled: 0, details: [], errors: [] }, undefined), /No completed research jobs in this query yet/);
  const event = job({ result: { ...job().result, assignments: [{ ...proposal, event_opportunity: { label: 'Unverified event idea' }, source_refs: [] }] } });
  const html = api.researchJobModal(event);
  assert.match(html, /Event idea unverified · date, capacity and publication not confirmed/);
});

test('Work Queue integration retains preparation panes and route/modal polling guards', () => {
  const queue = app.slice(app.indexOf('async function renderPlannedOutreach'), app.indexOf('window.setWorkQueueFilter'));
  assert.match(queue, /loadMorningResearchProposals\(nightParams\)/); assert.match(queue, /morningResearchPane\(morningPage, pipeline\.research\)/);
  assert.match(queue, /nightResearchTable\(researchPage, pipeline\.research\)/);
  assert.match(queue, /Preparation inputs/); assert.match(queue, /Unresolved source intake/);
  assert.match(queue, /epoch !== renderEpoch/); assert.match(queue, /#modal-root \.pipeline-artifact-modal/); assert.match(queue, /60000/);
  const click = app.slice(app.indexOf("const button = event.target.closest?.('[data-research-job]')"), app.indexOf('window.shiftWorkQueuePage'));
  assert.match(click, /epoch !== renderEpoch \|\| hash !== currentFullHash\(\)/);
  assert.match(click, /openModal\(researchJobModal\(job\)\)/);
});
