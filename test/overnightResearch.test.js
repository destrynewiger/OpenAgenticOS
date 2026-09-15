import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SCHEMA } from '../src/schema.js';
import { createNightResearchEngine, researchSha256 } from '../src/overnightResearch.js';
import { buildExtractionRequest, validateExtraction, proposeAssignments } from '../src/research/overnightEvidence.js';

const textHash = text => createHash('sha256').update(text).digest('hex');
function harness(overrides = {}) {
  const db = new DatabaseSync(':memory:'); db.exec(SCHEMA);
  let time = '2026-09-10T04:00:00.000Z'; // 21:00 Los Angeles.
  const receipts = new Map(), published = [], calls = { fetch: 0, infer: 0 };
  const source = { id: 'source-one', url: 'https://acme.com/', title: 'Acme', text: 'We transfer large datasets between production infrastructure regions.', fetched_at: time, published_at: null,
    provenance: 'first_party_public_get', qualification: 'context_not_verified_intent' };
  const deps = {
    getDb: () => db, now: () => time, instanceId: 'test-instance', pid: 123456789, isOwnerAlive: () => false,
    events: [], verifiedDomainsManifest: null,
    collectPublicEvidence: async () => { calls.fetch++; return { state: 'ready', sources: [source], errors: [] }; },
    buildExtractionRequest: ({ jobId, sources }) => ({ routing_job: { id: jobId, class: 'bounded_supplied_text', transformation: 'extraction', bounded: true, supplied_input_complete: true },
      idempotency_key: `test-research|${jobId}`, messages: [{ role: 'user', content: JSON.stringify({ sources }) }], max_tokens: 256, source_windows: sources }),
    validateExtraction: ({ text, sources }) => { const parsed = JSON.parse(text); return { valid: parsed.findings.every(f => sources.some(s => s.id === f.source_id && s.text.includes(f.quote))), findings: parsed.findings }; },
    proposeAssignments: ({ findings, contacts }) => findings.length ? [{ owner_id: 'alex-newiger', owner_label: 'Alex Newiger', play: 'workflow qualification', reason: 'Grounded context, not intent', contact_ids: contacts.map(c => c.id), assignment_status: 'proposed', blockers: ['prior_contact_required'], external_actions: 0, provider_mutations: 0, spend: 0 }] : [],
    executeLocalInference: async request => { calls.infer++; const receipt = makeReceipt(request, source); receipts.set(request.idempotency_key, receipt); return receipt; },
    readInferenceReceipt: key => receipts.get(key) || null,
    publishResult: result => { published.push(result); return `/mock/research/${result.job_id}.json`; },
    ...overrides,
  };
  const engine = createNightResearchEngine(deps);
  function add(name = 'Acme', domain = 'acme.com', flags = {}) {
    const r = db.prepare('INSERT INTO accounts(name,domain,website,do_not_contact,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(name, domain, flags.website || '', flags.dnc ? 1 : 0, flags.status || 'research_needed', time, time);
    return Number(r.lastInsertRowid);
  }
  return { db, engine, deps, add, calls, receipts, published, source, setTime: value => { time = value; }, close: () => db.close() };
}
function makeReceipt(request, source, findings) {
  const job = { ...request.routing_job, input_bytes: Buffer.byteLength(JSON.stringify(request.messages)) };
  const result = JSON.stringify(request.extraction_format === 'candidate_selection_v1'
    ? { selected_ids: findings ?? request.candidates.slice(0, 1).map(candidate => candidate.id) }
    : { findings: findings ?? [{ source_id: source.id, quote: source.text, kind: 'workflow' }] });
  return { schema_version: 'byteport.routed-inference-result.v1', state: 'completed', job_id: request.routing_job.id, idempotency_key: request.idempotency_key,
    request_sha256: textHash(JSON.stringify({ job, messages: request.messages, max_tokens: request.max_tokens || 256 })),
    result, result_sha256: textHash(result), model: 'qwen3.5:2b', response_model: 'qwen3.5:2b', model_digest: 'a'.repeat(64), node_id: 'node-1', node_name: 'Existing Local Node',
    response_id: 'offline-native-fixture-response', completion_scope: 'inference_only', source_task_completed: false,
    external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0,
    started_at: '2026-09-10T04:00:00.000Z', completed_at: '2026-09-10T04:00:00.000Z' };
}

function addDomainSources(h, accountId, domains, { company = 'Acme', status = 'inserted', linked = true } = {}) {
  h.db.exec('CREATE TABLE IF NOT EXISTS gtm_source_records(id TEXT PRIMARY KEY,account_id INTEGER,contact_id INTEGER,record_type TEXT,status TEXT,hold_reason TEXT,record_json TEXT,source_ref TEXT)');
  for (const domain of domains) {
    const index = h.db.prepare('SELECT count(*) n FROM gtm_source_records').get().n + 1;
    const contactId = linked ? Number(h.db.prepare('INSERT INTO contacts(account_id,name,created_at,updated_at) VALUES(?,?,?,?)').run(accountId, `Source Person ${index}`, '2026-09-09', '2026-09-09').lastInsertRowid) : null;
    h.db.prepare('INSERT INTO gtm_source_records VALUES(?,?,?,?,?,?,?,?)').run(`source-${index}`, accountId, contactId, 'person', status, null,
      JSON.stringify({ company, domain, email: 'person@never-infer-this-domain.com' }), `local-source#row=${index}`);
  }
}

function verifiedDomainManifest(accountId, overrides = {}) {
  return { schema_version: 'byteport.verified-research-domains.v1', mappings: [{ account_id: accountId,
    account_name: 'Acme', domain: 'acme.com', source_url: 'https://acme.com/about',
    observed_at: '2026-09-09T23:00:00.000Z', evidence_quote: 'Acme builds infrastructure for distributed engineering teams.', ...overrides }] };
}

test('verified first-party manifest queues only exact unattempted missing-domain research without editing native accounts', () => {
  const h = harness();
  try {
    const id = h.add('Acme', '', { website: '  ' }); h.engine.reconcileResearchQueue();
    assert.equal(h.engine.getNightResearchJob(`night-research-account-${id}`).state, 'held');
    h.deps.verifiedDomainsManifest = verifiedDomainManifest(id);
    h.engine.reconcileResearchQueue();
    const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
    assert.equal(job.state, 'queued'); assert.equal(job.domain, 'acme.com'); assert.equal(job.attempts, 0);
    assert.equal(job.account.domain_qualification, 'research_only_verified_manifest_identity');
    assert.equal(job.account.domain_provenance[0].source_url, 'https://acme.com/about');
    assert.equal(job.account.website, ''); assert.equal(job.account.native_website, '  ');
    assert.deepEqual({ ...h.db.prepare('SELECT domain,website FROM accounts WHERE id=?').get(id) }, { domain: '', website: '  ' });
    assert.equal(h.engine.reconcileResearchQueue().unchanged, 1);
    assert.equal(h.calls.fetch, 0); assert.equal(h.calls.infer, 0);
  } finally { h.close(); }
});

test('manifest-derived real completion retains identity provenance through terminal recheck', async () => {
  const h = harness();
  try {
    const id = h.add('Acme', ''); h.deps.verifiedDomainsManifest = verifiedDomainManifest(id);
    const outcome = await h.engine.runNightResearchCycle();
    assert.equal(outcome.state, 'completed'); assert.equal(h.calls.infer, 1);
    const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
    assert.equal(job.result_integrity_verified, true);
    assert.equal(job.account.domain_provenance[0].source_url, 'https://acme.com/about');
    assert.equal(h.published.length, 1);
    assert.equal(h.db.prepare('SELECT domain FROM accounts WHERE id=?').get(id).domain, '');
  } finally { h.close(); }
});

test('manifest removal during inference holds the original receipt without automatic replay', async () => {
  const h = harness();
  try {
    const id = h.add('Acme', ''); h.deps.verifiedDomainsManifest = verifiedDomainManifest(id);
    const originalInference = h.deps.executeLocalInference;
    const engine = createNightResearchEngine({ ...h.deps, executeLocalInference: async request => {
      const receipt = await originalInference(request);
      h.deps.verifiedDomainsManifest.mappings.length = 0;
      return receipt;
    } });
    const outcome = await engine.runNightResearchCycle();
    assert.equal(outcome.reason, 'native_input_changed_during_research');
    assert.equal(h.calls.infer, 1); assert.equal(h.published.length, 0);
    h.deps.verifiedDomainsManifest.mappings.push(...verifiedDomainManifest(id).mappings);
    engine.reconcileResearchQueue();
    assert.equal(engine.getNightResearchJob(`night-research-account-${id}`).state, 'held');
  } finally { h.close(); }
});

test('manifest expiry safely re-holds unattempted jobs but never reopens attempted research', () => {
  const h = harness();
  try {
    const id = h.add('Acme', ''); h.deps.verifiedDomainsManifest = verifiedDomainManifest(id);
    h.engine.reconcileResearchQueue();
    h.setTime('2027-01-10T04:00:00.000Z'); h.engine.reconcileResearchQueue();
    assert.equal(h.engine.getNightResearchJob(`night-research-account-${id}`).hold_reason, 'missing_or_unsafe_public_domain');
    h.db.prepare("UPDATE gtm_night_research_jobs SET attempts=1,hold_reason='source_quote_validation_failed' WHERE account_id=?").run(id);
    h.deps.verifiedDomainsManifest = verifiedDomainManifest(id, { observed_at: '2027-01-09T23:00:00.000Z' });
    h.engine.reconcileResearchQueue();
    const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
    assert.equal(job.state, 'held'); assert.equal(job.hold_reason, 'source_quote_validation_failed'); assert.equal(job.domain, null);
  } finally { h.close(); }
});

test('verified domain manifests do not override explicit native websites or current suppression', () => {
  const h = harness();
  try {
    const first = h.add('Acme', 'existing.com'), second = h.add('Acme', '', { dnc: true });
    h.deps.verifiedDomainsManifest = { schema_version: 'byteport.verified-research-domains.v1', mappings: [
      ...verifiedDomainManifest(first).mappings, ...verifiedDomainManifest(second).mappings] };
    h.engine.reconcileResearchQueue();
    assert.equal(h.engine.getNightResearchJob(`night-research-account-${first}`).domain, 'existing.com');
    assert.equal(h.engine.getNightResearchJob(`night-research-account-${second}`).hold_reason, 'account_suppression_present');
  } finally { h.close(); }
});

test('blank sites use only unanimous accepted same-account person-source domains with preserved provenance', () => {
  const h = harness();
  try {
    const id = h.add('Acme', ''); h.engine.reconcileResearchQueue();
    addDomainSources(h, id, ['https://www.acme.com/', 'ACME.COM'], { company: ' Acme ' });
    h.engine.reconcileResearchQueue();
    const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
    assert.equal(job.state, 'queued'); assert.equal(job.domain, 'acme.com');
    assert.equal(job.account.domain_qualification, 'research_only_candidate_requires_public_verification');
    assert.deepEqual(job.account.domain_provenance, [1, 2].map(index => ({ source_record_id: `source-${index}`, source_ref: `local-source#row=${index}`, domain: 'acme.com' })));
    assert.equal(job.account.native_domain, ''); assert.equal(job.account.native_website, '');
    assert.deepEqual({ ...h.db.prepare('SELECT domain,website FROM accounts WHERE id=?').get(id) }, { domain: '', website: '' });
    assert.equal(h.engine.reconcileResearchQueue().unchanged, 1);
    assert.equal(h.calls.fetch, 0); assert.equal(h.calls.infer, 0);
  } finally { h.close(); }
});

test('source-site fallback rejects single, conflicting, unsafe, wrong-company, held and unresolved source rows', () => {
  const cases = [
    { domains: ['acme.com'] }, { domains: ['acme.com', 'different.com'] }, { domains: ['acme.com', '127.0.0.1'] },
    { domains: ['', ''] }, { domains: ['acme.com', 'acme.com'], company: 'Other Company' },
    { domains: ['acme.com', 'acme.com'], status: 'held' }, { domains: ['acme.com', 'acme.com'], linked: false },
  ];
  for (const fixture of cases) {
    const h = harness();
    try {
      const id = h.add('Acme', ''); addDomainSources(h, id, fixture.domains, fixture); h.engine.reconcileResearchQueue();
      const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
      assert.equal(job.state, 'held'); assert.equal(job.domain, null); assert.equal(job.account.domain_provenance, undefined);
    } finally { h.close(); }
  }
});

test('source-domain fallback never overrides existing native sites or reopens attempted work', () => {
  const h = harness();
  try {
    const native = h.add('Acme', 'existing.com'), website = h.add('Acme', '', { website: 'https://existing.com/' });
    const malformed = h.add('Acme', 'not-a-domain'), attempted = h.add('Acme', '');
    h.engine.reconcileResearchQueue();
    h.db.prepare("UPDATE gtm_night_research_jobs SET attempts=1,hold_reason='prior_fetch_hold' WHERE account_id=?").run(attempted);
    for (const id of [native, website, malformed, attempted]) addDomainSources(h, id, ['acme.com', 'acme.com']);
    h.engine.reconcileResearchQueue();
    for (const id of [native, website]) assert.equal(h.engine.getNightResearchJob(`night-research-account-${id}`).domain, 'existing.com');
    assert.equal(h.engine.getNightResearchJob(`night-research-account-${malformed}`).state, 'held');
    const prior = h.engine.getNightResearchJob(`night-research-account-${attempted}`);
    assert.equal(prior.state, 'held'); assert.equal(prior.hold_reason, 'prior_fetch_hold'); assert.equal(prior.domain, null); assert.equal(prior.refresh_needed, true);
  } finally { h.close(); }
});

test('public-fetch holds retain bounded HTTP, size and domain codes without untrusted payloads', async () => {
  for (const [error, expected] of [
    [{ code: 'public_http_403', http_status: 403, error: 'Forbidden body must not be persisted', url: 'https://acme.com/?token=do-not-log' }, 'public_http_403'],
    [{ code: 'public_body_too_large', error: 'Public page exceeds byte limit' }, 'public_body_too_large'],
    [{ error: 'DNS resolved an unsafe, private, or non-global address' }, 'public_dns_rejected'],
    [{ error: 'Off-company redirect or link is not first-party evidence' }, 'public_off_company_redirect'],
  ]) {
    const h = harness({ collectPublicEvidence: async () => ({ state: 'held', sources: [], reason: 'No usable first-party public evidence', errors: [error] }) });
    try {
      const id = h.add(); const outcome = await h.engine.runNightResearchCycle();
      assert.equal(outcome.state, 'held'); assert.equal(outcome.reason, `public_evidence_unavailable:${expected}`);
      const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
      assert.equal(job.hold_reason, outcome.reason); assert.equal(job.attempts_history[0].reason, outcome.reason);
      assert.doesNotMatch(JSON.stringify(job.attempts_history), /do-not-log|Forbidden body/);
      assert.equal(h.calls.infer, 0);
    } finally { h.close(); }
  }
});

test('bounded public-fetch retry exhaustion preserves its actionable cause and cannot reopen on reconciliation', async () => {
  const h = harness({ collectPublicEvidence: async () => ({ state: 'held', sources: [], errors: [{ code: 'public_http_429', http_status: 429 }] }) });
  try {
    const id = h.add();
    for (const time of ['2026-09-10T04:00:00Z', '2026-09-10T04:02:00Z', '2026-09-10T04:07:00Z', '2026-09-10T04:22:00Z']) { h.setTime(time); await h.engine.runNightResearchCycle(); }
    const job = h.engine.getNightResearchJob(`night-research-account-${id}`);
    assert.equal(job.state, 'held'); assert.equal(job.attempts, 4); assert.match(job.hold_reason, /retry_limit_reached.*public_http_429/);
    assert.equal(job.attempts_history[3].reason, job.hold_reason);
    h.engine.reconcileResearchQueue(); assert.equal(h.engine.getNightResearchJob(job.id).state, 'held'); assert.equal(h.calls.infer, 0);
  } finally { h.close(); }
});

test('one durable job per known account, with honest domain and suppression holds', () => {
  const h = harness();
  try {
    h.add(); h.add('Missing', ''); h.add('Private', '127.0.0.1'); h.add('Local', 'printer.local'); h.add('Suppressed', 'suppressed.com', { dnc: true });
    assert.equal(h.engine.reconcileResearchQueue().created, 5);
    assert.equal(h.engine.reconcileResearchQueue().unchanged, 5);
    const summary = h.engine.getNightResearchSummary();
    assert.equal(summary.jobs.total, 5); assert.equal(summary.jobs.queued, 1); assert.equal(summary.jobs.held, 4);
    assert.equal(summary.schedule.max_concurrent, 1); assert.equal(summary.schedule.interval_seconds, 120);
    assert.equal(h.calls.fetch, 0); assert.equal(h.calls.infer, 0);
  } finally { h.close(); }
});

test('night window and forced one-job operation preserve two-minute pacing', async () => {
  const h = harness();
  try {
    h.add(); h.add('Other', 'other.com');
    h.setTime('2026-09-10T19:00:00.000Z');
    assert.equal((await h.engine.runNightResearchCycle()).state, 'scheduled');
    assert.equal(h.calls.fetch, 0);
    const first = await h.engine.runNightResearchCycle({ force: true });
    assert.equal(first.state, 'completed'); assert.equal(h.calls.infer, 1);
    h.setTime('2026-09-10T19:01:59.000Z');
    assert.equal((await h.engine.runNightResearchCycle({ force: true })).state, 'paced');
    h.setTime('2026-09-10T19:02:00.000Z');
    assert.equal((await h.engine.runNightResearchCycle({ force: true })).state, 'completed');
    assert.equal(h.calls.infer, 2);
  } finally { h.close(); }
});

test('validated result binds exact request, source windows, native receipt and immutable outbox', async () => {
  const h = harness();
  try {
    const accountId = h.add();
    const first = await h.engine.runNightResearchCycle();
    assert.equal(first.state, 'completed'); assert.equal(first.result.research_task_completed, true);
    assert.equal(first.result.business_completion_confirmed, false); assert.equal(first.result.outreach_qualified, false);
    const job = h.engine.getNightResearchJob(`night-research-account-${accountId}`);
    assert.equal(job.result_integrity_verified, true); assert.equal(job.sources.length, 1); assert.equal(job.source_windows.length, 1);
    assert.equal(job.result.extraction_request.routing_job.id, job.current_run_id);
    assert.equal(job.inference_receipt.idempotency_key, job.inference_key);
    assert.equal(h.published.length, 1);
    assert.equal(job.result.result_sha256, researchSha256(Object.fromEntries(Object.entries(job.result).filter(([key]) => key !== 'result_sha256'))));
    h.setTime('2026-09-10T04:03:00.000Z');
    assert.equal((await h.engine.runNightResearchCycle()).state, 'idle');
    assert.equal(h.published.length, 1); assert.equal(h.calls.infer, 1);
  } finally { h.close(); }
});

test('validation receives the exact persisted extraction request without changing native request hashing', async () => {
  const h = harness(); let submitted, validated;
  try {
    const build = h.deps.buildExtractionRequest, infer = h.deps.executeLocalInference, validate = h.deps.validateExtraction;
    const engine = createNightResearchEngine({ ...h.deps,
      buildExtractionRequest: args => ({ ...build(args), request_binding_probe: { id: 'exact-persisted-request' } }),
      executeLocalInference: request => { submitted = JSON.stringify(request); return infer(request); },
      validateExtraction: args => { validated = JSON.stringify(args.request); return validate(args); },
    });
    h.add(); const outcome = await engine.runNightResearchCycle();
    assert.equal(outcome.state, 'completed'); assert.equal(validated, submitted);
    assert.equal(JSON.stringify(engine.getNightResearchJob(outcome.job_id).result.extraction_request), submitted);
    assert.equal(h.calls.infer, 1);
  } finally { h.close(); }
});

test('actual candidate-selection request expands only selected evidence and rejects unknown or duplicate IDs', async () => {
  for (const choice of ['valid', 'empty', 'unknown', 'duplicate']) {
    const h = harness({ buildExtractionRequest, validateExtraction, proposeAssignments });
    try {
      h.deps.executeLocalInference = async request => {
        h.calls.infer++;
        assert.equal(request.extraction_format, 'candidate_selection_v1');
        assert.ok(request.candidates.length >= 1 && request.candidates.length <= 8);
        assert.deepEqual(JSON.parse(request.messages[1].content).candidates, request.candidates);
        const id = request.candidates[0].id, selections = choice === 'valid' ? [id] : choice === 'empty' ? [] : choice === 'unknown' ? ['not-supplied'] : [id, id];
        const receipt = makeReceipt(request, h.source, selections); h.receipts.set(request.idempotency_key, receipt); return receipt;
      };
      const engine = createNightResearchEngine(h.deps); h.add();
      const outcome = await engine.runNightResearchCycle();
      if (choice === 'valid' || choice === 'empty') {
        assert.equal(outcome.state, 'completed'); assert.equal(outcome.result.research_task_completed, true);
        assert.equal(outcome.result.findings.length, choice === 'valid' ? 1 : 0);
        if (choice === 'valid') {
          const selected = outcome.result.extraction_request.candidates[0], finding = outcome.result.findings[0];
          assert.deepEqual({ source_id: finding.source_id, quote: finding.quote, kind: finding.kind }, { source_id: selected.source_id, quote: selected.quote, kind: selected.kind });
        } else assert.deepEqual(outcome.assignments, []);
        assert.equal(outcome.result.business_completion_confirmed, false); assert.equal(outcome.result.outreach_qualified, false);
      } else {
        assert.equal(outcome.state, 'held'); assert.equal(outcome.reason, 'source_quote_validation_failed');
        assert.equal(h.published.length, 0); assert.equal(engine.getNightResearchSummary().jobs.completed, 0);
      }
      h.setTime('2026-09-10T04:03:00Z'); assert.equal((await engine.runNightResearchCycle()).state, 'idle');
      assert.equal(h.calls.infer, 1); assert.equal(h.calls.fetch, 1);
    } finally { h.close(); }
  }
});

test('new extraction format never reopens a prior strict free-quote validation hold', async () => {
  const h = harness({ validateExtraction });
  try {
    h.deps.executeLocalInference = async request => {
      h.calls.infer++;
      const receipt = makeReceipt(request, h.source, [{ source_id: h.source.id, quote: 'An unsupported invented claim outside the source.', kind: 'workflow' }]);
      h.receipts.set(request.idempotency_key, receipt); return receipt;
    };
    const oldEngine = createNightResearchEngine(h.deps); h.add();
    const first = await oldEngine.runNightResearchCycle(); assert.equal(first.reason, 'source_quote_validation_failed');
    h.setTime('2026-09-10T04:03:00Z');
    const newEngine = createNightResearchEngine({ ...h.deps, buildExtractionRequest, validateExtraction, proposeAssignments });
    assert.equal((await newEngine.runNightResearchCycle()).state, 'idle');
    const job = newEngine.getNightResearchJob(first.job_id);
    assert.equal(job.state, 'held'); assert.equal(job.attempts, 1); assert.equal(h.calls.infer, 1); assert.equal(h.calls.fetch, 1);
    assert.equal(job.result, null); assert.equal(h.published.length, 0);
  } finally { h.close(); }
});

test('empty validated findings completes only the research task and produces no outreach proposals', async () => {
  const h = harness();
  try {
    h.deps.executeLocalInference = async request => { h.calls.infer++; const receipt = makeReceipt(request, h.source, []); h.receipts.set(request.idempotency_key, receipt); return receipt; };
    const engine = createNightResearchEngine(h.deps); h.add();
    const result = await engine.runNightResearchCycle();
    assert.equal(result.state, 'completed'); assert.equal(result.result.outcome, 'no_qualified_signal_found');
    assert.deepEqual(result.assignments, []); assert.equal(result.result.outreach_qualified, false);
  } finally { h.close(); }
});

test('quote and inference hash negative controls cannot create a completed result', async () => {
  for (const defect of ['quote', 'hash']) {
    const h = harness();
    try {
      h.deps.executeLocalInference = async request => { const receipt = makeReceipt(request, h.source, [{ source_id: h.source.id, quote: 'Invented buyer intent unsupported by the page', kind: 'workflow' }]);
        if (defect === 'hash') receipt.result_sha256 = 'incorrect';
        h.receipts.set(request.idempotency_key, receipt); return receipt; };
      h.add(); const engine = createNightResearchEngine(h.deps);
      assert.equal((await engine.runNightResearchCycle()).state, 'held');
      assert.equal(engine.getNightResearchSummary().jobs.completed, 0); assert.equal(h.published.length, 0);
    } finally { h.close(); }
  }
});

test('safe preflight failures retry with bounded backoff and distinct attempts, then hold', async () => {
  const h = harness({ executeLocalInference: async () => ({ state: 'held', decision: { state: 'HELD' } }) });
  try {
    h.add();
    const starts = ['2026-09-10T04:00:00Z', '2026-09-10T04:02:00Z', '2026-09-10T04:07:00Z', '2026-09-10T04:22:00Z'];
    for (let i = 0; i < starts.length; i++) { h.setTime(starts[i]); const result = await h.engine.runNightResearchCycle(); assert.equal(result.state, i === 3 ? 'held' : 'retry_wait'); }
    const job = h.engine.listNightResearchJobs().rows[0];
    assert.equal(job.attempts, 4); assert.equal(job.hold_reason, 'transient_preflight_retry_limit_reached');
    assert.equal(h.engine.getNightResearchJob(job.id).attempts_history.length, 4);
    assert.equal(h.published.length, 0);
  } finally { h.close(); }
});

test('unknown inference blocks all further release and restart reconciles completion without replay', async () => {
  const h = harness(); let exactRequest;
  try {
    h.deps.executeLocalInference = async request => { h.calls.infer++; exactRequest = request; const receipt = { state: 'unknown', job_id: request.routing_job.id, idempotency_key: request.idempotency_key }; h.receipts.set(request.idempotency_key, receipt); return receipt; };
    const firstEngine = createNightResearchEngine(h.deps); h.add(); h.add('Second', 'second.com');
    const unknown = await firstEngine.runNightResearchCycle(); assert.equal(unknown.state, 'held');
    h.setTime('2026-09-10T04:04:00Z');
    const restarted = createNightResearchEngine({ ...h.deps, instanceId: 'new-process' });
    assert.equal((await restarted.runNightResearchCycle()).state, 'held');
    assert.equal(h.calls.infer, 1); assert.equal(h.calls.fetch, 1);
    h.receipts.set(exactRequest.idempotency_key, makeReceipt(exactRequest, h.source));
    assert.equal((await restarted.runNightResearchCycle()).state, 'completed');
    assert.equal(h.calls.infer, 1); assert.equal(h.calls.fetch, 1);
    assert.equal(restarted.getNightResearchSummary().jobs.queued, 1);
  } finally { h.close(); }
});

test('concurrent cycle cannot claim another account while the first is in flight', async () => {
  let releaseFetch;
  const h = harness({ collectPublicEvidence: () => new Promise(resolve => { releaseFetch = resolve; }) });
  try {
    h.add(); h.add('Second', 'second.com');
    const first = h.engine.runNightResearchCycle();
    while (!releaseFetch) await new Promise(resolve => setImmediate(resolve));
    assert.equal((await h.engine.runNightResearchCycle()).state, 'busy');
    const separate = createNightResearchEngine({ ...h.deps, instanceId: 'different-live-process', isOwnerAlive: () => true });
    assert.equal((await separate.runNightResearchCycle()).state, 'busy');
    releaseFetch({ state: 'ready', sources: [h.source], errors: [] });
    assert.equal((await first).state, 'completed');
    assert.equal(h.calls.infer, 1);
  } finally { h.close(); }
});

test('publication failure retries the same completed artifact, never the model', async () => {
  let fail = true;
  const h = harness({ publishResult: result => { if (fail) throw new Error('disk temporarily unavailable'); return `/mock/${result.job_id}.json`; } });
  try {
    h.add(); assert.equal((await h.engine.runNightResearchCycle()).state, 'completed');
    assert.equal(h.engine.listNightResearchJobs().rows[0].outbox_published_at, null);
    fail = false; h.setTime('2026-09-10T04:03:00Z');
    assert.equal((await h.engine.runNightResearchCycle()).state, 'idle');
    assert.ok(h.engine.listNightResearchJobs().rows[0].outbox_published_at); assert.equal(h.calls.infer, 1);
  } finally { h.close(); }
});

test('native updates cannot silently reopen completed research or equate legacy membership with ICP', async () => {
  const h = harness();
  try {
    const id = h.add(); await h.engine.runNightResearchCycle();
    h.db.prepare("UPDATE accounts SET notes='Rootly/PagerDuty target updated' WHERE id=?").run(id);
    assert.equal(h.engine.reconcileResearchQueue().updated, 1);
    const row = h.engine.listNightResearchJobs().rows[0]; assert.equal(row.state, 'completed'); assert.equal(row.refresh_needed, true);
    assert.match(h.engine.getNightResearchJob(row.id).result.icp_assessment, /legacy membership is not ICP proof/);
    assert.equal(h.engine.getNightResearchSummary().owners.find(o => o.id === 'alex-newiger').morning_candidates, 0, 'a proposal without known people is not a person count');
  } finally { h.close(); }
});

test('research ownership follows real role/context fit without assuming sender authority', () => {
  const h = harness();
  try {
    const ids = [h.add('Infrastructure'), h.add('No known fit', 'other.com'), h.add('Talent', 'talent.com'), h.add('Media', 'media.com')];
    const pairs = [['Cloud infrastructure data movement', 'Staff Platform Engineer'], ['', 'Staff Platform Engineer'], ['Hiring talent sourcing', 'Talent Recruiting Lead'], ['Video media upload workflow', 'Video Production Editor']];
    for (let i = 0; i < ids.length; i++) {
      h.db.prepare('UPDATE accounts SET notes=? WHERE id=?').run(pairs[i][0], ids[i]);
      h.db.prepare('INSERT INTO contacts(account_id,name,title,created_at,updated_at) VALUES(?,?,?,?,?)').run(ids[i], `Person ${i}`, pairs[i][1], '2026-09-09', '2026-09-09');
    }
    h.engine.reconcileResearchQueue();
    const jobs = h.engine.listNightResearchJobs({ status: 'queued' }).rows;
    assert.deepEqual(jobs.map(j => j.owner_id), ['john-bacchi', 'alex-newiger', 'katherine-talent', 'scott-n']);
    assert.ok(jobs.every(j => j.owner_assignment_scope === 'research_coordination_not_sender_or_account_dispatch'));
  } finally { h.close(); }
});

test('morning people counts deduplicate qualified contact IDs and summary omits full evidence', async () => {
  const h = harness();
  try {
    const id = h.add();
    h.db.prepare('INSERT INTO contacts(account_id,name,title,created_at,updated_at) VALUES(?,?,?,?,?)').run(id, 'Known Person', 'Data Engineer', '2026-09-09', '2026-09-09');
    h.deps.proposeAssignments = ({ contacts }) => [1, 2].map(i => ({ owner_id: 'alex-newiger', assignment_status: 'proposed', contact_ids: contacts.map(c => c.id), play: `Play ${i}` }));
    const engine = createNightResearchEngine(h.deps); await engine.runNightResearchCycle();
    const summary = engine.getNightResearchSummary();
    assert.equal(summary.owners.find(o => o.id === 'alex-newiger').morning_candidates, 1);
    assert.equal(summary.recent_results[0].assignment_count, 2);
    assert.ok(!Object.hasOwn(summary.recent_results[0], 'sources'));
    assert.ok(!Object.hasOwn(summary.recent_results[0], 'inference_receipt'));
  } finally { h.close(); }
});

test('explicit pre-dispatch errors do not create an unknown global hold', async () => {
  const h = harness({ executeLocalInference: async () => { throw Object.assign(new Error('Invalid bounded request'), { status: 400, inference_started: false }); } });
  try {
    h.add();
    assert.equal((await h.engine.runNightResearchCycle()).reason, 'invalid_local_inference_request');
    assert.equal(h.engine.getNightResearchSummary().active_job_id, null);
    assert.equal(h.engine.listNightResearchJobs().rows[0].state, 'held');
  } finally { h.close(); }
});

test('actual engine outbox passes the existing GTM collector against an isolated native receipt file', async () => {
  const h = harness({ buildExtractionRequest, validateExtraction, proposeAssignments }), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'night-research-native-receipt-'));
  try {
    const engine = createNightResearchEngine({ ...h.deps, buildExtractionRequest, validateExtraction, proposeAssignments });
    h.add(); const result = (await engine.runNightResearchCycle()).result;
    const native = result.inference_receipt;
    assert.equal(path.basename(result.inference_receipt_path), `${textHash(JSON.stringify(native.idempotency_key))}.json`);
    fs.writeFileSync(path.join(directory, `${textHash(JSON.stringify(native.idempotency_key))}.json`), JSON.stringify(native));
    const require = createRequire(import.meta.url);
    const collector = require('../../Documents/byteport/prospecting-assembly-line/gtm-execution-results.js');
    assert.equal(collector.validateLocalResearchReceipt(result, directory), true);
    const persisted = h.engine.getNightResearchJob(result.job_id).result;
    assert.equal(persisted.inference_receipt_path, result.inference_receipt_path);
    assert.equal(collector.validateLocalResearchReceipt(persisted, directory), true, 'persisted exact request retains insertion-order hashing');
    assert.equal(collector.validateLocalResearchReceipt(JSON.parse(JSON.stringify(h.published[0])), directory), true);
    assert.equal(result.external_actions_performed, 0); assert.equal(result.provider_mutations_performed, 0); assert.equal(result.spend_usd, 0);
    assert.throws(() => collector.validateLocalResearchReceipt({ ...result, findings: [{ quote: 'unsupported' }] }, directory));
  } finally { h.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

function unknownTransportReceipt(request, observedAt = '2026-09-10T04:02:00.000Z') {
  return { schema_version: 'byteport.routed-inference-result.v1', state: 'unknown', job_id: request.routing_job.id, idempotency_key: request.idempotency_key,
    request_sha256: 'c'.repeat(64), transport: 'pair_native_mtls', node_id: 'node-1', node_name: 'Existing Local Node', model: 'qwen3.5:2b', model_digest: 'a'.repeat(64),
    completion_scope: 'inference_only', source_task_completed: false, started_at: '2026-09-10T04:00:00.000Z', observed_at: observedAt,
    external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0, error: 'PAIR request deadline exceeded', recovery: 'readback_required_no_automatic_resubmit' };
}

test('lost inference reconciliation abandons the attempt, releases the hold and re-queues a fresh attempt without replaying the lost key', async () => {
  const h = harness(); let exactRequest; const lostCalls = [];
  try {
    const original = h.deps.executeLocalInference;
    h.deps.executeLocalInference = async request => {
      if (exactRequest) return original(request);
      h.calls.infer++; exactRequest = request;
      const receipt = unknownTransportReceipt(request); h.receipts.set(request.idempotency_key, receipt); return receipt;
    };
    h.deps.reconcileLostInference = async ({ idempotencyKey, fallbackReceipt, now }) => {
      lostCalls.push({ idempotencyKey, now });
      const stored = h.receipts.get(idempotencyKey) || fallbackReceipt;
      if (Date.parse(now) - Date.parse(stored.observed_at) < 30 * 60_000) return { state: 'unknown', reconciled: false, reason: 'below_lost_age_threshold' };
      const receipt = { ...stored, state: 'lost', lost_at: now, completed_at: now, recovery: 'attempt_abandoned_requeue_permitted', reconciliation: { policy: 'byteport.lost-inference-reconciliation.v1' } };
      h.receipts.set(idempotencyKey, receipt); return { state: 'lost', reconciled: true, receipt };
    };
    const engine = createNightResearchEngine(h.deps); h.add(); h.add('Second', 'second.com');
    assert.equal((await engine.runNightResearchCycle()).state, 'held');
    h.setTime('2026-09-10T04:10:00Z');
    const early = await engine.runNightResearchCycle();
    assert.equal(early.state, 'held'); assert.equal(early.reason, 'unknown_inference_outcome'); assert.equal(early.no_automatic_resubmit, true);
    assert.equal(engine.getNightResearchSummary().active_job_id, 'night-research-account-1', 'below the policy age the global hold stays');
    assert.equal(lostCalls.length, 1); assert.equal(lostCalls[0].idempotencyKey, exactRequest.idempotency_key);
    h.setTime('2026-09-10T04:40:00Z');
    const released = await engine.runNightResearchCycle();
    assert.equal(released.state, 'retry_wait'); assert.equal(released.reason, 'inference_outcome_lost_attempt_abandoned'); assert.equal(released.no_automatic_resubmit, false);
    const summary = engine.getNightResearchSummary();
    assert.equal(summary.active_job_id, null, 'the global reservation is released'); assert.equal(summary.jobs.retry_wait, 1); assert.equal(summary.jobs.queued, 1);
    const job = engine.getNightResearchJob('night-research-account-1');
    assert.equal(job.attempts_history[0].state, 'retry_wait'); assert.equal(job.attempts_history[0].reason, 'inference_outcome_lost_attempt_abandoned');
    assert.equal(job.inference_receipt.state, 'lost'); assert.equal(job.inference_receipt.recovery, 'attempt_abandoned_requeue_permitted');
    assert.equal(h.calls.infer, 1, 'reconciliation never calls the model');
    h.setTime('2026-09-10T04:43:00Z');
    const next = await engine.runNightResearchCycle();
    assert.equal(next.state, 'completed'); assert.equal(next.job_id, 'night-research-account-1'); assert.equal(h.calls.infer, 2);
    const done = engine.getNightResearchJob('night-research-account-1');
    assert.equal(done.attempts, 2); assert.equal(done.attempts_history.length, 2); assert.notEqual(done.inference_key, exactRequest.idempotency_key, 'a fresh attempt carries a fresh inference key');
    assert.equal(h.receipts.get(exactRequest.idempotency_key).state, 'lost', 'the lost key is never replayed');
    assert.equal(h.published.length, 1);
    h.setTime('2026-09-10T04:46:00Z');
    assert.equal((await engine.runNightResearchCycle()).state, 'completed', 'the second account proceeds after the release');
  } finally { h.close(); }
});

test('a removed unknown receipt file is reconciled from the durable attempt snapshot, never from nothing', async () => {
  const h = harness(); const seen = [];
  try {
    h.deps.executeLocalInference = async request => { h.calls.infer++; const receipt = unknownTransportReceipt(request); h.receipts.set(request.idempotency_key, receipt); return receipt; };
    h.deps.reconcileLostInference = async ({ idempotencyKey, fallbackReceipt, now }) => {
      seen.push({ stored: h.receipts.get(idempotencyKey) || null, fallbackReceipt });
      if (!fallbackReceipt) return { state: 'unknown', reconciled: false, reason: 'no_stored_receipt_or_durable_snapshot' };
      const receipt = { ...fallbackReceipt, state: 'lost', lost_at: now, completed_at: now, recovery: 'attempt_abandoned_requeue_permitted' };
      h.receipts.set(idempotencyKey, receipt); return { state: 'lost', reconciled: true, receipt };
    };
    const engine = createNightResearchEngine(h.deps); h.add();
    assert.equal((await engine.runNightResearchCycle()).state, 'held');
    const key = engine.listNightResearchJobs().rows[0].inference_key;
    h.receipts.delete(key); // out-of-band removal of the durable receipt file
    h.setTime('2026-09-10T04:40:00Z');
    const released = await engine.runNightResearchCycle();
    assert.equal(released.state, 'retry_wait'); assert.equal(seen.length, 1, 'reconciliation runs once, from recover(), not during the original attempt');
    assert.equal(seen[0].stored, null); assert.equal(seen[0].fallbackReceipt.state, 'unknown'); assert.equal(seen[0].fallbackReceipt.idempotency_key, key);
    assert.equal(engine.getNightResearchSummary().active_job_id, null);
    assert.equal(h.receipts.get(key).state, 'lost', 'the durable record is re-materialized');
  } finally { h.close(); }
});

test('a refused or failing lost reconciliation keeps the explicit unknown hold', async () => {
  const h = harness();
  try {
    h.deps.executeLocalInference = async request => { h.calls.infer++; const receipt = unknownTransportReceipt(request); h.receipts.set(request.idempotency_key, receipt); return receipt; };
    let mode = 'refuse';
    h.deps.reconcileLostInference = async () => { if (mode === 'throw') throw new Error('fleet unavailable'); return { state: 'unknown', reconciled: false, reason: 'executing_node_not_authenticated_live' }; };
    const engine = createNightResearchEngine(h.deps); h.add(); h.add('Second', 'second.com');
    assert.equal((await engine.runNightResearchCycle()).state, 'held');
    for (const next of ['refuse', 'throw']) {
      mode = next; h.setTime(next === 'refuse' ? '2026-09-10T05:00:00Z' : '2026-09-10T05:03:00Z');
      const cycle = await engine.runNightResearchCycle();
      assert.equal(cycle.state, 'held'); assert.equal(cycle.reason, 'unknown_inference_outcome'); assert.equal(cycle.no_automatic_resubmit, true);
      assert.equal(engine.getNightResearchSummary().active_job_id, 'night-research-account-1');
    }
    assert.equal(h.calls.infer, 1); assert.equal(engine.getNightResearchSummary().jobs.queued, 1);
  } finally { h.close(); }
});

test('an already lost receipt found at restart releases the hold without any reconciliation call', async () => {
  const h = harness(); let calls = 0;
  try {
    h.deps.executeLocalInference = async request => { h.calls.infer++; const receipt = unknownTransportReceipt(request); h.receipts.set(request.idempotency_key, receipt); return receipt; };
    h.deps.reconcileLostInference = async () => { calls++; return { state: 'unknown', reconciled: false, reason: 'below_lost_age_threshold' }; };
    const first = createNightResearchEngine(h.deps); h.add();
    assert.equal((await first.runNightResearchCycle()).state, 'held');
    const key = first.listNightResearchJobs().rows[0].inference_key;
    h.receipts.set(key, { ...h.receipts.get(key), state: 'lost', lost_at: '2026-09-10T05:00:00.000Z', completed_at: '2026-09-10T05:00:00.000Z', recovery: 'attempt_abandoned_requeue_permitted' });
    h.setTime('2026-09-10T05:01:00Z');
    const restarted = createNightResearchEngine({ ...h.deps, instanceId: 'new-process' });
    const cycle = await restarted.runNightResearchCycle();
    assert.equal(cycle.state, 'retry_wait'); assert.equal(cycle.reason, 'inference_outcome_lost_attempt_abandoned'); assert.equal(calls, 0);
    assert.equal(restarted.getNightResearchSummary().active_job_id, null);
  } finally { h.close(); }
});
