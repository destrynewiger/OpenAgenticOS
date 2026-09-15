import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from '../src/schema.js';
import { createNightResearchEngine } from '../src/overnightResearch.js';
import { buildExtractionRequest, isSubstantiveEvidenceCandidate as producerCandidateGuard,
  validateExtraction, proposeAssignments } from '../src/research/overnightEvidence.js';
const require = createRequire(import.meta.url);
const collector = require('/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/gtm-execution-results.js');
const hash = collector.stableSha256;
const textHash = value => createHash('sha256').update(value).digest('hex');
const seal = receipt => { const copy = structuredClone(receipt); delete copy.result_sha256; return { ...copy, result_sha256: hash(copy) }; };

async function actualEngineReceipt({ accountName = 'Acme', contacts = [],
  evidenceClause = 'We transfer large datasets between production infrastructure regions.' } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gtm-research-integration-'));
  const inferenceDirectory = path.join(directory, 'inference');
  const researchDirectory = path.join(directory, 'research');
  fs.mkdirSync(inferenceDirectory); fs.mkdirSync(researchDirectory);
  const db = new DatabaseSync(':memory:'); db.exec(SCHEMA);
  const now = '2026-09-10T04:00:00.000Z';
  const sourceText = `${evidenceClause}${'x'.repeat(649 - evidenceClause.length)} continuation`;
  const source = { id: 'source-one', url: 'https://acme.com/',
    title: 'Acme distributed data movement and production infrastructure workflow evidence for an exact long source title binding test',
    text: sourceText, fetched_at: now, published_at: null,
    provenance: 'first_party_public_get', qualification: 'context_not_verified_intent' };
  const nativeReceiptPath = key => path.join(inferenceDirectory, `${hash(JSON.stringify(key))}.json`);
  const readInferenceReceipt = key => JSON.parse(fs.readFileSync(nativeReceiptPath(key), 'utf8'));
  const engine = createNightResearchEngine({
    getDb: () => db, now: () => now, instanceId: 'collector-integration', pid: 999999, isOwnerAlive: () => false,
    collectPublicEvidence: async () => ({ state: 'ready', sources: [source], errors: [] }),
    buildExtractionRequest, validateExtraction, proposeAssignments, events: [],
    executeLocalInference: async request => {
      assert.equal(request.extraction_format, 'candidate_selection_v1');
      assert.ok(request.candidates.length > 0);
      const result = JSON.stringify({ selected_ids: [request.candidates[0].id] });
      const job = { ...request.routing_job, input_bytes: Buffer.byteLength(JSON.stringify(request.messages)) };
      const inference = { schema_version: 'byteport.routed-inference-result.v1', job_id: request.routing_job.id,
        idempotency_key: request.idempotency_key, request_sha256: textHash(JSON.stringify({ job, messages: request.messages, max_tokens: request.max_tokens })),
        state: 'completed', started_at: now, completed_at: now, completion_scope: 'inference_only', source_task_completed: false,
        node_id: 'verified-pair-test-node', node_name: 'Offline PAIR fixture', model: 'qwen3.5:2b', response_model: 'qwen3.5:2b',
        model_digest: 'a'.repeat(64), model_digest_verification: 'authenticated_pre_dispatch_inventory_not_server_attestation',
        response_id: 'offline-response-1', result, result_sha256: textHash(result), external_actions_performed: 0,
        provider_mutations_performed: 0, spend_usd: 0 };
      fs.writeFileSync(nativeReceiptPath(request.idempotency_key), JSON.stringify(inference));
      return inference;
    },
    readInferenceReceipt,
    publishResult: result => {
      const file = path.join(researchDirectory, `${result.job_id}.json`);
      fs.writeFileSync(file, JSON.stringify(result));
      return file;
    }
  });
  const inserted = db.prepare('INSERT INTO accounts(name,domain,website,do_not_contact,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(accountName, 'acme.com', '', 0, 'research_needed', now, now);
  for (const contact of contacts) db.prepare('INSERT INTO contacts(account_id,name,title,created_at,updated_at) VALUES(?,?,?,?,?)')
    .run(Number(inserted.lastInsertRowid), contact.name, contact.title, now, now);
  const run = await engine.runNightResearchCycle();
  const jobId = `night-research-account-${Number(inserted.lastInsertRowid)}`;
  const receiptPath = path.join(researchDirectory, `${jobId}.json`);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  return { directory, inferenceDirectory, researchDirectory, db, run, receiptPath, receipt,
    nativePath: nativeReceiptPath(receipt.inference_receipt.idempotency_key) };
}

test('ordinary named-contact proposals bind the same identity in producer and collector', async () => {
  const fixture = await actualEngineReceipt({ contacts: [{ name: 'Offline engineer fixture', title: 'VP Engineering' }] });
  try {
    const proposal = fixture.receipt.assignments.find(item => item.owner_id === 'alex-newiger');
    assert.ok(proposal && !Object.hasOwn(proposal, 'prior_source_ref'));
    assert.equal(proposal.contact_ids.length, 1);
    assert.equal(collector.validateLocalResearchReceipt(fixture.receipt, fixture.inferenceDirectory), true);
    const mutate = update => {
      const receipt = structuredClone(fixture.receipt);
      update(receipt.assignments.find(item => item.id === proposal.id));
      return seal(receipt);
    };
    const reidentify = item => {
      item.id = `research-proposal-${hash(JSON.stringify([fixture.receipt.account_id, item.owner_id, item.play,
        item.source_refs, item.event_opportunity?.label || '', item.prior_source_ref || '', item.contact_ids])).slice(0, 24)}`;
    };
    assert.throws(() => collector.validateLocalResearchReceipt(mutate(item => { item.contact_ids = []; }), fixture.inferenceDirectory), /non-executing proposal/);
    assert.throws(() => collector.validateLocalResearchReceipt(mutate(item => { item.contact_ids = [999999]; reidentify(item); }), fixture.inferenceDirectory), /non-executing proposal/);
    assert.throws(() => collector.validateLocalResearchReceipt(mutate(item => { item.owner_id = 'john-bacchi'; reidentify(item); }), fixture.inferenceDirectory), /non-executing proposal/);
    for (const flag of ['outreach_authorized', 'business_completion_confirmed', 'execution_dispatched']) {
      assert.throws(() => collector.validateLocalResearchReceipt(mutate(item => { item[flag] = true; }), fixture.inferenceDirectory), /non-executing proposal/);
    }
    const collected = collector.collectLocalResearchResults(fixture.researchDirectory, fixture.inferenceDirectory, 2_000);
    assert.equal(collected.read_state, 'DONE');
    assert.equal(collected.results.length, 1);
    assert.equal(collected.results[0].business_completion_confirmed, false);
  } finally { fixture.db.close(); fs.rmSync(fixture.directory, { recursive: true, force: true }); }
});

function legacyReceiptFromFixture(fixture) {
  const receipt = structuredClone(fixture.receipt);
  const request = receipt.extraction_request;
  delete request.extraction_format;
  delete request.candidates;
  const userMessage = request.messages.find(message => message.role === 'user');
  const submitted = JSON.parse(userMessage.content);
  delete submitted.extraction_format;
  delete submitted.candidates;
  for (const source of receipt.sources) {
    const title = source.title.slice(0, 100);
    receipt.source_windows.find(window => window.id === source.id).title = title;
    request.source_windows.find(window => window.id === source.id).title = title;
    submitted.sources.find(window => window.id === source.id).title = title;
  }
  userMessage.content = JSON.stringify(submitted);
  receipt.source_windows_sha256 = hash(receipt.source_windows);
  const job = { ...request.routing_job, input_bytes: Buffer.byteLength(JSON.stringify(request.messages)) };
  const result = JSON.stringify({ findings: receipt.findings.map(({ source_id, quote, kind }) => ({ source_id, quote, kind })) });
  receipt.inference_receipt = { ...receipt.inference_receipt,
    request_sha256: textHash(JSON.stringify({ job, messages: request.messages, max_tokens: request.max_tokens })),
    result, result_sha256: textHash(result) };
  fs.writeFileSync(fixture.nativePath, JSON.stringify(receipt.inference_receipt));
  return seal(receipt);
}

test('actual engine outbox binds original inference, account, submitted source metadata and non-executing proposals', async () => {
  const fixture = await actualEngineReceipt();
  try {
    assert.equal(fixture.run.state, 'completed');
    assert.equal(fixture.receipt.extraction_request.extraction_format, 'candidate_selection_v1');
    assert.ok(fixture.receipt.sources[0].title.length > 100);
    assert.equal(fixture.receipt.source_windows[0].title, fixture.receipt.sources[0].title);
    assert.equal(fixture.receipt.source_windows[0].text.length, 650);
    assert.equal(fixture.receipt.source_windows[0].text.at(-1), ' ', 'producer preserves a slice-boundary space');
    assert.equal(fixture.receipt.sources[0].text, fixture.receipt.sources[0].text.trim(), 'full source remains normalized');
    const submitted = JSON.parse(fixture.receipt.extraction_request.messages.find(message => message.role === 'user').content);
    assert.equal(submitted.sources[0].title, fixture.receipt.sources[0].title);
    assert.deepEqual(submitted.candidates, fixture.receipt.extraction_request.candidates);
    assert.equal(collector.validateLocalResearchReceipt(fixture.receipt, fixture.inferenceDirectory), true);
    const collected = collector.collectLocalResearchResults(fixture.researchDirectory, fixture.inferenceDirectory, 2_000);
    assert.equal(collected.read_state, 'DONE'); assert.equal(collected.results.length, 1);
    assert.equal(collected.results[0].completion_scope, 'public_research_only');
    assert.equal(collected.results[0].business_completion_confirmed, false);
    assert.equal(collected.results[0].details.assignments[0].outreach_authorized, false);
    assert.equal(Object.hasOwn(collected.results[0].details.assignments[0], 'external_actions'), false, 'collector emits compact proposal metadata');
    assert.ok(Buffer.byteLength(JSON.stringify(collected.results[0])) < 64 * 1024, 'one admitted result remains compact');

    const relabeled = structuredClone(fixture.receipt);
    relabeled.account_id = 999; relabeled.account_name = 'Different'; relabeled.job_id = 'night-research-account-999'; relabeled.run_id = 'night-research-account-999-attempt-1';
    assert.throws(() => collector.validateLocalResearchReceipt(seal(relabeled), fixture.inferenceDirectory), /account, job, run/);

    const substituted = structuredClone(fixture.receipt);
    substituted.sources[0].url = 'https://different-public-domain.org/research';
    substituted.source_windows[0].url = substituted.sources[0].url;
    substituted.extraction_request.source_windows[0].url = substituted.sources[0].url;
    substituted.evidence_sha256 = hash(substituted.sources); substituted.source_windows_sha256 = hash(substituted.source_windows);
    assert.throws(() => collector.validateLocalResearchReceipt(seal(substituted), fixture.inferenceDirectory), /submitted model input/);

    const missingNativeReference = structuredClone(fixture.receipt); delete missingNativeReference.inference_receipt_path;
    assert.throws(() => collector.validateLocalResearchReceipt(seal(missingNativeReference), fixture.inferenceDirectory), /native identity/);

    const truncatedCandidateTitle = structuredClone(fixture.receipt);
    truncatedCandidateTitle.source_windows[0].title = truncatedCandidateTitle.sources[0].title.slice(0, 100);
    truncatedCandidateTitle.source_windows_sha256 = hash(truncatedCandidateTitle.source_windows);
    assert.throws(() => collector.validateLocalResearchReceipt(seal(truncatedCandidateTitle), fixture.inferenceDirectory), /exact bounded projection/);

    const blankWindow = structuredClone(fixture.receipt);
    blankWindow.source_windows[0].text = ' ';
    blankWindow.source_windows_sha256 = hash(blankWindow.source_windows);
    assert.throws(() => collector.validateLocalResearchReceipt(seal(blankWindow), fixture.inferenceDirectory), /exact bounded projection/);

    const modifiedCandidate = structuredClone(fixture.receipt);
    modifiedCandidate.extraction_request.candidates[0].quote += ' altered';
    assert.throws(() => collector.validateLocalResearchReceipt(seal(modifiedCandidate), fixture.inferenceDirectory), /selection candidate|submitted model input/);

    const forgedFinding = structuredClone(fixture.receipt);
    forgedFinding.findings[0].quote += ' forged';
    assert.throws(() => collector.validateLocalResearchReceipt(seal(forgedFinding), fixture.inferenceDirectory), /selected candidate expansion/);

    const falseAssignment = structuredClone(fixture.receipt);
    falseAssignment.assignments[0].outreach_authorized = true;
    falseAssignment.assignments[0].business_completion_confirmed = true;
    assert.throws(() => collector.validateLocalResearchReceipt(seal(falseAssignment), fixture.inferenceDirectory), /non-executing proposal/);

    const forgedFreshness = structuredClone(fixture.receipt);
    forgedFreshness.findings[0].freshness = 'recent';
    assert.throws(() => collector.validateLocalResearchReceipt(seal(forgedFreshness), fixture.inferenceDirectory), /selected candidate expansion/);

    const inflated = structuredClone(fixture.receipt);
    inflated.assignments = Array.from({ length: 9 }, (_, index) => ({ ...inflated.assignments[0], id: `research-proposal-${String(index).padStart(24, '0')}` }));
    assert.throws(() => collector.validateLocalResearchReceipt(seal(inflated), fixture.inferenceDirectory), /bounded proposal/);

    const originalNative = structuredClone(fixture.receipt.inference_receipt);
    const wrongIdResult = JSON.stringify({ selected_ids: ['c9'] });
    const wrongIdNative = { ...originalNative, result: wrongIdResult, result_sha256: textHash(wrongIdResult) };
    fs.writeFileSync(fixture.nativePath, JSON.stringify(wrongIdNative));
    const wrongIdReceipt = structuredClone(fixture.receipt); wrongIdReceipt.inference_receipt = wrongIdNative;
    assert.throws(() => collector.validateLocalResearchReceipt(seal(wrongIdReceipt), fixture.inferenceDirectory), /selected IDs/);

    for (const oldOutput of ['The prior free-quote output was not valid JSON.', JSON.stringify({ selected_ids: ['c1'] })]) {
      const oldReceipt = structuredClone(fixture.receipt);
      delete oldReceipt.extraction_request.extraction_format;
      delete oldReceipt.extraction_request.candidates;
      const oldSubmitted = JSON.parse(oldReceipt.extraction_request.messages.find(message => message.role === 'user').content);
      delete oldSubmitted.extraction_format;
      delete oldSubmitted.candidates;
      const legacyTitle = oldReceipt.sources[0].title.slice(0, 100);
      oldReceipt.source_windows[0].title = legacyTitle;
      oldReceipt.extraction_request.source_windows[0].title = legacyTitle;
      oldSubmitted.sources[0].title = legacyTitle;
      oldReceipt.source_windows_sha256 = hash(oldReceipt.source_windows);
      oldReceipt.extraction_request.messages.find(message => message.role === 'user').content = JSON.stringify(oldSubmitted);
      const inputBytes = Buffer.byteLength(JSON.stringify(oldReceipt.extraction_request.messages));
      const job = { ...oldReceipt.extraction_request.routing_job, input_bytes: inputBytes };
      const oldNative = { ...originalNative, request_sha256: textHash(JSON.stringify({ job, messages: oldReceipt.extraction_request.messages,
        max_tokens: oldReceipt.extraction_request.max_tokens })), result: oldOutput, result_sha256: textHash(oldOutput) };
      oldReceipt.inference_receipt = oldNative;
      fs.writeFileSync(fixture.nativePath, JSON.stringify(oldNative));
      assert.throws(() => collector.validateLocalResearchReceipt(seal(oldReceipt), fixture.inferenceDirectory), /not valid extraction JSON|bounded extraction contract/);
    }

    const incompleteNative = structuredClone(originalNative); delete incompleteNative.response_id;
    fs.writeFileSync(fixture.nativePath, JSON.stringify(incompleteNative));
    const incompleteReceipt = structuredClone(fixture.receipt); incompleteReceipt.inference_receipt = incompleteNative;
    assert.throws(() => collector.validateLocalResearchReceipt(seal(incompleteReceipt), fixture.inferenceDirectory), /complete native local-inference/);

    fs.writeFileSync(fixture.nativePath, JSON.stringify(originalNative));

    const missing = collector.collectLocalResearchResults(path.join(fixture.directory, 'missing'), fixture.inferenceDirectory, 2_000);
    assert.equal(missing.read_state, 'HELD'); assert.equal(missing.results.length, 0);
  } finally { fixture.db.close(); fs.rmSync(fixture.directory, { recursive: true }); }
});
test('collector candidate admission matches the producer quality guard without changing legacy validation', () => {
  const rejected = [
    ['of educational opportunities, networking, cultural events, and social gatherings.', 'infrastructure'],
    ['Life Science Medicine Energy Infrastructure Sovereignty', 'infrastructure'],
    ['We provide educational opportunities, networking, cultural events, and social gatherings.', 'infrastructure'],
    ['Alex Example is Head of Cloud Infrastructure Engineering at Acme.', 'infrastructure'],
    ['Cloud Infrastructure Engineer, Acme Customer', 'infrastructure'],
    ['Data transfer File migration Products Solutions Learn more', 'workflow'],
    ['Video upload Media workflow Pricing Solutions', 'media'],
    ['Databricks Snowflake AWS Kubernetes Partners Integrations', 'technology']
  ];
  const accepted = [
    ['Our cloud infrastructure processes workloads across distributed systems.', 'infrastructure'],
    ['View open positions on our engineering team.', 'hiring']
  ];
  for (const [quote, kind] of rejected) {
    assert.equal(producerCandidateGuard({ quote, kind }), false, `producer rejected: ${quote}`);
    assert.equal(collector.isSubstantiveEvidenceCandidate({ quote, kind }), false, `collector rejected: ${quote}`);
  }
  for (const [quote, kind] of accepted) {
    assert.equal(producerCandidateGuard({ quote, kind }), true, `producer accepted: ${quote}`);
    assert.equal(collector.isSubstantiveEvidenceCandidate({ quote, kind }), true, `collector accepted: ${quote}`);
  }
});
test('candidate-only infrastructure recall uses the exact current account as the operational subject', () => {
  const accepted = [
    ['Acme operates data centers across North America.', 'Acme'],
    ['Acme operates data centres across Europe.', 'Acme'],
    ['Acme provides bare-metal compute for production workloads.', 'Acme'],
    ['Acme provides bare metal servers for production workloads.', 'Acme'],
    ['Our platform operates data centers across North America.', undefined],
    ['Core.Weave (US)+ operates data centers across North America.', 'Core.Weave (US)+']
  ];
  const rejected = [
    ['OtherCo operates data centers across North America.', 'Acme'],
    ['OtherCo operates cloud infrastructure across North America.', 'Acme'],
    ['Acme Labs operates data centers across North America.', 'Acme'],
    ['BigAcme operates data centers across North America.', 'Acme'],
    ['Acme says OtherCo operates data centers across North America.', 'Acme'],
    ['CoreXWeave US operates data centers across North America.', 'Core.Weave (US)+'],
    ['Data Centers Bare Metal Pricing Partners Contact', 'Acme'],
    ['Alex Example is Head of Data Centers at Acme.', 'Acme'],
    ['Acme provides networking events and social gatherings at data centers.', 'Acme']
  ];
  for (const [expected, rows] of [[true, accepted], [false, rejected]]) {
    for (const [quote, accountName] of rows) {
      const candidate = { quote, kind: 'infrastructure' };
      assert.equal(producerCandidateGuard(candidate, { accountName }), expected, `producer: ${quote}`);
      assert.equal(collector.isSubstantiveEvidenceCandidate(candidate, { accountName }), expected, `collector: ${quote}`);
    }
  }
});
test('new infrastructure candidates survive engine selection and exact native collector readback', async () => {
  for (const evidenceClause of [
    'Acme operates data centers across North America.',
    'Acme operates data centres across Europe.',
    'Acme provides bare-metal compute for production workloads.'
  ]) {
    const fixture = await actualEngineReceipt({ evidenceClause });
    try {
      assert.equal(fixture.run.state, 'completed');
      assert.equal(fixture.receipt.findings[0].quote, evidenceClause);
      assert.equal(fixture.receipt.findings[0].kind, 'infrastructure');
      assert.equal(fixture.receipt.findings[0].qualification, 'context_not_verified_intent');
      assert.equal(collector.validateLocalResearchReceipt(fixture.receipt, fixture.inferenceDirectory), true);
      const collected = collector.collectLocalResearchResults(fixture.researchDirectory, fixture.inferenceDirectory, 2_000);
      assert.equal(collected.read_state, 'DONE');
      assert.equal(collected.results.length, 1);
      assert.equal(collected.results[0].business_completion_confirmed, false);
    } finally { fixture.db.close(); fs.rmSync(fixture.directory, { recursive: true }); }
  }
});
test('collector binds account-derived subject authority before candidate validation', async () => {
  const fixture = await actualEngineReceipt({ evidenceClause: 'Acme operates data centers across North America.' });
  try {
    const changed = structuredClone(fixture.receipt);
    const request = changed.extraction_request;
    const userMessage = request.messages.find(message => message.role === 'user');
    const submitted = JSON.parse(userMessage.content);
    submitted.account = 'OtherCo';
    userMessage.content = JSON.stringify(submitted);
    const job = { ...request.routing_job, input_bytes: Buffer.byteLength(JSON.stringify(request.messages)) };
    changed.inference_receipt.request_sha256 = textHash(JSON.stringify({ job, messages: request.messages, max_tokens: request.max_tokens }));
    fs.writeFileSync(fixture.nativePath, JSON.stringify(changed.inference_receipt));
    assert.throws(() => collector.validateLocalResearchReceipt(seal(changed), fixture.inferenceDirectory), /submitted model input/);
  } finally { fixture.db.close(); fs.rmSync(fixture.directory, { recursive: true }); }
});
test('candidate recall expansion leaves legacy free-quote receipt acceptance unchanged', async () => {
  for (const [evidenceClause, accepted] of [
    ['We transfer large datasets between production infrastructure regions.', true],
    ['Acme operates data centers across North America.', false],
    ['Acme provides bare-metal compute for production workloads.', false]
  ]) {
    const fixture = await actualEngineReceipt({ evidenceClause });
    try {
      const legacy = legacyReceiptFromFixture(fixture);
      if (accepted) assert.equal(collector.validateLocalResearchReceipt(legacy, fixture.inferenceDirectory), true);
      else assert.throws(() => collector.validateLocalResearchReceipt(legacy, fixture.inferenceDirectory), /bounded native output/);
    } finally { fixture.db.close(); fs.rmSync(fixture.directory, { recursive: true }); }
  }
});
test('research completion does not rewrite or invalidate historical immutable snapshots', () => {
  const directory = '/Users/alex-byteport/gtm-command-center/data/execution-results/snapshots';
  const snapshots = fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort() : [];
  assert.ok(snapshots.length > 0, 'historical snapshot corpus must be present');
  for (const name of snapshots) assert.equal(collector.validateSnapshot(JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))), true, name);
});
test('UI and startup distinguish paced research from the preparation ledger', () => {
  const app = fs.readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(app, /nightResearchSummary\(pipeline.research\)/);
  assert.match(app, /Research being executed/);
  assert.match(app, /research held/);
  assert.match(app, /morning candidates/);
  assert.match(app, /research-queue\/jobs/);
  assert.match(app, /preparation-details/);
  assert.match(server, /startNightResearchRuntime\(\)/);
  assert.match(server, /Local engine origin required/);
});
