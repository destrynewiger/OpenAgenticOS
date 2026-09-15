import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resetForTests, getDb } from '../src/db.js';
import { createAccount, addContact, addSignal, updateAccount } from '../src/models.js';
import { initializePipeline, reconcilePipeline, pipelineSummary, listPipelineJobs, getPipelineJob, runPreparationBatch } from '../src/gtmPipeline.js';

beforeEach(() => { resetForTests(); initializePipeline(); });
const account = (name = 'TransferCo', notes = 'Byteport account; data workflow requires qualification') => createAccount({ name, notes });
const person = (a, values = {}) => addContact(a.id, { name: 'Jane Doe', title: 'Data Engineer', email: 'jane@transfer.co', ...values });
function addSource(a, c, values = {}) {
  getDb().exec(`CREATE TABLE IF NOT EXISTS gtm_source_records (
    id TEXT PRIMARY KEY, manifest_id TEXT, source_id TEXT, source_ref TEXT, record_type TEXT, brand TEXT,
    status TEXT, hold_reason TEXT, account_id INTEGER, contact_id INTEGER, record_json TEXT, observed_at TEXT
  )`);
  const id = `source-${a.id}-${c?.id || 'account'}-${values.id || ''}`;
  getDb().prepare('INSERT INTO gtm_source_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id, 'manifest1', 'byteport_archive_people', 'archive/member.csv', values.record_type || (c ? 'person' : 'account'), 'byteport', values.status || 'matched', values.hold_reason || '', a.id, c?.id || null, JSON.stringify(values.record || {}), '2026-08-24T17:12:00');
}
const scalar = sql => getDb().prepare(sql).get().n;

test('additive reconciliation covers every account/person without modifying legacy tables', () => {
  const a = account(); person(a); account('No people');
  getDb().prepare("INSERT INTO tasks(account_id,title,status,created_at) VALUES(?,'Legacy untouched','open',?)").run(a.id, new Date().toISOString());
  const first = reconcilePipeline();
  assert.equal(first.created, 2);
  assert.equal(first.total, 2);
  assert.equal(scalar('SELECT count(*) AS n FROM accounts'), 2);
  assert.equal(scalar('SELECT count(*) AS n FROM contacts'), 1);
  assert.equal(scalar("SELECT count(*) AS n FROM tasks WHERE title='Legacy untouched' AND status='open'"), 1);
  const jobs = listPipelineJobs().rows;
  assert.equal(jobs.find(j => j.account_name === 'No people').stage, 'account_research_preparation');
  assert.ok(jobs.every(j => j.status === 'pending' && j.execution_state === 'held' && j.business_completion_confirmed === false));
  assert.ok(jobs.every(j => j.due_date === ''), 'backlog is not falsely due today');
});

test('preparation produces accepted immutable artifacts and zero business completions', () => {
  const a = account(); person(a); reconcilePipeline();
  const result = runPreparationBatch();
  assert.equal(result.processed, 1);
  assert.equal(result.receipt.status, 'accepted');
  assert.equal(result.receipt.job_ids.length, 1);
  const job = getPipelineJob(result.jobs[0].id);
  assert.equal(job.status, 'prepared');
  assert.equal(job.artifact.completion_scope, 'preparation_only');
  assert.equal(job.receipt.business_completion_confirmed, false);
  assert.equal(job.artifact.execution.engine, 'local-deterministic');
  assert.equal(job.artifact.execution.model, null);
  assert.equal(job.artifact.execution.dispatch_created, false);
  const stored = getDb().prepare('SELECT artifact_json FROM gtm_pipeline_artifacts WHERE id=?').get(job.artifact_id);
  assert.equal(createHash('sha256').update(stored.artifact_json).digest('hex'), job.artifact_sha256);
  assert.equal(job.artifact_integrity_verified, true);
  assert.equal(pipelineSummary().jobs.business_completed, 0);
  assert.equal(pipelineSummary().latest_batches[0].id, result.receipt.id);
  assert.throws(() => getDb().prepare('UPDATE gtm_pipeline_jobs SET business_completion_confirmed=1').run());
  assert.throws(() => getDb().prepare("UPDATE gtm_pipeline_jobs SET execution_state='dispatched'").run());
  getDb().prepare("UPDATE gtm_pipeline_artifacts SET artifact_json='{}' WHERE id=?").run(job.artifact_id);
  assert.equal(getPipelineJob(job.id).artifact_integrity_verified, false, 'readback detects altered artifacts');
});

test('repeat reconciliation/batches and timestamp-only changes do not reopen or duplicate receipts', () => {
  const a = account(); const c = person(a);
  const signal = addSignal(a.id, { kind: 'data_workflow', label: 'Large file transfer workflow', source: 'company', url: 'https://example.com/evidence', confidence: 80 });
  reconcilePipeline(); const first = runPreparationBatch();
  const before = getPipelineJob(first.jobs[0].id);
  getDb().prepare("UPDATE contacts SET updated_at='2099-01-01' WHERE id=?").run(c.id);
  getDb().prepare("UPDATE accounts SET updated_at='2099-01-01' WHERE id=?").run(a.id);
  getDb().prepare('UPDATE signals SET detected_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), signal.id);
  assert.equal(reconcilePipeline().changed, 0);
  assert.equal(runPreparationBatch().processed, 0);
  assert.equal(runPreparationBatch().receipt, null);
  assert.equal(getPipelineJob(before.id).artifact_id, before.artifact_id);
  assert.equal(scalar('SELECT count(*) AS n FROM gtm_pipeline_receipts'), 1);
  assert.equal(scalar('SELECT count(*) AS n FROM gtm_pipeline_batches'), 1);
});

test('material source changes create a revision and retain prior final artifacts', () => {
  const a = account(); person(a); reconcilePipeline();
  const id = runPreparationBatch().jobs[0].id;
  const first = getPipelineJob(id);
  updateAccount(a.id, { notes: 'Byteport account. Met at a conference; relationship requires confirmation.' });
  assert.equal(reconcilePipeline().changed, 1);
  assert.equal(getPipelineJob(id).status, 'pending');
  assert.equal(getPipelineJob(id).artifact, null);
  runPreparationBatch();
  const second = getPipelineJob(id);
  assert.notEqual(second.artifact_id, first.artifact_id);
  assert.equal(second.artifact_history.length, 2);
  assert.equal(scalar('SELECT count(*) AS n FROM gtm_pipeline_receipts'), 2);
});

test('conservative identity view deduplicates personal identifiers without deleting source rows', () => {
  const a = account();
  person(a, { email: ' JANE@transfer.co ', linkedin: 'https://www.linkedin.com/in/jane-doe/?trk=profile' });
  person(a, { email: 'jane@transfer.co', title: 'Director', linkedin: 'linkedin.com/in/jane-doe' });
  person(a, { name: 'Alice Smith', email: 'info@transfer.co', linkedin: '' });
  person(a, { name: 'Bob Jones', email: 'info@transfer.co', linkedin: '' });
  person(a, { name: 'Different Human', email: 'jane@transfer.co', linkedin: '' });
  reconcilePipeline();
  const summary = pipelineSummary();
  assert.equal(summary.metrics.contact_rows, 5);
  assert.equal(summary.metrics.unique_people, 4);
  assert.equal(summary.metrics.duplicate_contact_rows, 1);
  assert.equal(summary.jobs.total, 4);
  assert.equal(scalar('SELECT count(*) AS n FROM contacts'), 5);
});

test('same person in two accounts has two account plays but one unique-person count', () => {
  const a = account(), b = account('Other company'); person(a); person(b);
  reconcilePipeline();
  assert.equal(pipelineSummary().metrics.unique_people, 1);
  assert.equal(pipelineSummary().jobs.total, 2);
});

test('unnamed rows cannot bridge conflicting person identities transitively', () => {
  const a = account();
  person(a, { name: 'Jane Doe', email: 'shared@example.com', linkedin: '' });
  person(a, { name: '', email: 'shared@example.com', linkedin: 'linkedin.com/in/other-human' });
  person(a, { name: 'Other Human', email: 'other@example.com', linkedin: 'linkedin.com/in/other-human' });
  reconcilePipeline();
  assert.equal(pipelineSummary().metrics.unique_people, 2);
});

test('John requires explicit assignment; specialist lanes require actual play context', () => {
  const a = account('Gradient customer', 'Byteport prospect at Gradient; John Bacchi is mentioned in research'); person(a);
  const b = account('Explicit', 'Byteport\nOwner: John Bacchi'); person(b);
  const c = account('Talent', 'Byteport candidate sourcing play'); person(c);
  const d = account('Event', 'Byteport founder dinner invitation'); person(d);
  const e = account('Hiring signal', 'Byteport company is hiring data engineers'); person(e);
  reconcilePipeline();
  const jobs = Object.fromEntries(listPipelineJobs().rows.map(j => [j.account_name, j]));
  assert.equal(jobs['Gradient customer'].owner_id, 'alex-newiger');
  assert.equal(jobs.Explicit.owner_id, 'john-bacchi');
  assert.equal(jobs.Talent.owner_id, 'katherine-talent');
  assert.equal(jobs.Event.owner_id, 'scott-n');
  assert.equal(jobs['Hiring signal'].owner_id, 'alex-newiger');
  assert.ok(jobs.Explicit.blockers.includes('specialist_destination_acceptance_unverified'));
});

test('Katherine retains the exact proposed community play and cancelled-event restrictions', () => {
  const a = account('Community'), c = person(a);
  const nextAction = 'Verify current employment, exact identity and prior contact before selecting a future event.';
  addSource(a, c, { record: { owner_id: 'katherine-talent', assignment_status: 'proposed', source_kind: 'local_coordination',
    play: 'future community event; Halo cancelled', channel: 'LinkedIn research then draft', next_action: nextAction,
    gmail_status: 'No match; identity unresolved', attio_status: 'Needs exact identity lookup', linkedin_status: 'Research only',
    source_current_verification_required: true } });
  reconcilePipeline();
  const row = listPipelineJobs().rows[0];
  assert.equal(row.owner_id, 'katherine-talent');
  assert.equal(row.play, 'future community event; Halo cancelled');
  assert.equal(row.play_lane, 'community-and-events');
  assert.equal(row.assignment_status, 'proposed');
  assert.ok(row.blockers.includes('active_event_and_capacity_unverified'));
  assert.ok(row.blockers.includes('cancelled_halo_event_do_not_invite'));
  assert.ok(!row.blockers.includes('data_movement_workflow_unverified'), 'community invitations are not forced into a sales workflow');
  assert.match(row.next_action, /Do not invite to the cancelled Halo event/);
  runPreparationBatch();
  const packet = getPipelineJob(row.id).artifact;
  assert.equal(packet.play, row.play);
  assert.equal(packet.assignment_status, 'proposed');
  assert.deepEqual(packet.source_next_actions, [nextAction]);
  assert.equal(packet.source_play_plans[0].channel, 'LinkedIn research then draft');
  assert.equal(packet.source_play_plans[0].attio_status, 'Needs exact identity lookup');
  assert.equal(packet.qualification.active_event_verified, false);
  assert.equal(packet.qualification.event_capacity_verified, false);
  assert.equal(packet.qualification.halo_invitations_allowed, false);
  assert.equal(packet.qualification.buyer_intent_verified, false);
  assert.equal(packet.execution.dispatch_created, false);
  assert.ok(packet.next_steps.some(step => step.includes('community event audience')));
});

test('Scott retains the exact proposed media play, question, source URLs and identity uncertainty', () => {
  const a = account('Media'), c = person(a, { email: '', linkedin: '' });
  const nextAction = 'Resolve exact LinkedIn identity and current employment, then verify prior contact and qualify upload/download workflow.';
  addSource(a, c, { record: { owner_id: 'scott-n', assignment_status: 'proposed', source_kind: 'local_coordination',
    play: 'SF media-upload qualification', next_action: nextAction, workflow_evidence: 'Cloud media integrations.',
    workflow_question: 'Which routes involve slow upload or download/reupload?', workflow_urls: ['https://example.com/integrations'],
    linkedin_status: 'unverified', source_document: '/local/play-map.md', source_line: 126, source_sha256: 'source-hash' } });
  reconcilePipeline(); runPreparationBatch();
  const job = getPipelineJob(listPipelineJobs().rows[0].id), packet = job.artifact;
  assert.equal(job.owner_id, 'scott-n');
  assert.equal(job.play, 'SF media-upload qualification');
  assert.equal(job.play_lane, 'media-workflow-qualification');
  assert.equal(packet.assignment_status, 'proposed');
  assert.equal(packet.source_play_plans[0].workflow_question, 'Which routes involve slow upload or download/reupload?');
  assert.deepEqual(packet.source_play_plans[0].workflow_urls, ['https://example.com/integrations']);
  assert.equal(packet.source_play_plans[0].linkedin_status, 'unverified');
  assert.equal(packet.source_play_plans[0].source_line, 126);
  assert.deepEqual(packet.source_next_actions, [nextAction]);
  assert.ok(job.blockers.includes('source_play_current_verification_required'));
  assert.ok(job.blockers.includes('specialist_destination_acceptance_unverified'));
  assert.equal(packet.qualification.verified_pain, false);
  assert.equal(packet.business_completion_confirmed, false);
});

test('exact proposed owner plans lead generic backlog without fabricating John assignments', () => {
  const a = account('Prioritized preparation');
  for (let i = 0; i < 101; i++) person(a, { name: `Generic ${i}`, email: `generic${i}@example.com` });
  const plannedIds = [];
  for (let i = 0; i < 33; i++) {
    const c = person(a, { name: `Planned ${i}`, email: `planned${i}@example.com` });
    const owner = i < 19 ? 'alex-newiger' : i < 27 ? 'katherine-talent' : 'scott-n';
    addSource(a, c, { record: { owner_id: owner, assignment_status: 'proposed', source_kind: 'local_coordination',
      play: i < 27 ? 'future community event; Halo cancelled' : 'SF media-upload qualification', next_action: 'Verify current identity and context.' } });
    plannedIds.push(c.id);
  }
  reconcilePipeline();
  const batch = runPreparationBatch({ limit: 100 });
  assert.equal(batch.processed, 100);
  assert.equal(batch.jobs.filter(j => plannedIds.includes(j.contact_id)).length, 33);
  assert.ok(batch.jobs.slice(0, 33).every(j => j.assignment_status === 'proposed'));
  assert.equal(listPipelineJobs({ owner: 'john-bacchi' }).total, 0);
  assert.equal(listPipelineJobs({ owner: 'katherine-talent' }).rows.filter(j => j.assignment_status === 'proposed').length, 8);
  assert.equal(listPipelineJobs({ owner: 'scott-n' }).rows.filter(j => j.assignment_status === 'proposed').length, 6);
  assert.ok(listPipelineJobs({ owner: 'katherine-talent' }).rows.some(j => j.preparation_routing?.reason === 'preferred_preparation_queue_overflow'));
  assert.ok(listPipelineJobs({ owner: 'scott-n' }).rows.some(j => j.preparation_routing?.reason === 'preferred_preparation_queue_overflow'));
  assert.ok(batch.jobs.every(j => j.execution_state === 'held' && !j.business_completion_confirmed));
});

test('held play records stay inert and conflicting accepted plays are not silently selected', () => {
  const a = account('Held play'), c = person(a);
  addSource(a, c, { status: 'held', hold_reason: 'person_identifier_conflict', record: {
    owner_id: 'katherine-talent', assignment_status: 'proposed', play: 'future community event; Halo cancelled' } });
  const b = account('Conflicting plays'), d = person(b);
  addSource(b, d, { id: 'one', record: { owner_id: 'alex-newiger', assignment_status: 'proposed', play: 'Community follow-up' } });
  addSource(b, d, { id: 'two', record: { owner_id: 'alex-newiger', assignment_status: 'proposed', play: 'Data transfer qualification' } });
  reconcilePipeline();
  const jobs = listPipelineJobs().rows;
  assert.equal(jobs.find(j => j.account_id === a.id).play, 'byteport_workflow_research');
  assert.equal(jobs.find(j => j.account_id === a.id).owner_id, 'alex-newiger');
  const conflict = jobs.find(j => j.account_id === b.id);
  assert.equal(conflict.status, 'held');
  assert.ok(conflict.blockers.includes('conflicting_recorded_play_assignments'));
});

test('conflicting source assignments are held rather than silently routed', () => {
  const a = account('Conflict', 'Byteport\nOwner: John Bacchi'), c = person(a);
  addSource(a, c, { record: { owner_id: 'scott-n' } });
  reconcilePipeline();
  const job = listPipelineJobs().rows[0];
  assert.equal(job.status, 'held');
  assert.ok(job.blockers.includes('conflicting_explicit_owner_assignments'));
  assert.equal(runPreparationBatch().processed, 0);
});

test('held unresolved person ownership and context cannot propagate to other people', () => {
  const a = account('Legacy', 'Historical account without a verified Byteport source');
  updateAccount(a.id, { notes: 'Historical account without current scope' });
  person(a); person(a, { name: 'Someone Else', email: 'other@example.com' });
  addSource(a, null, { status: 'held', record_type: 'person', hold_reason: 'person_name_identifier_conflict',
    record: { owner_id: 'john-bacchi', byteport_context: 'candidate sourcing and data transfer', warm_intro_available: 'yes' } });
  reconcilePipeline();
  for (const job of listPipelineJobs().rows) {
    assert.equal(job.owner_id, 'alex-newiger');
    assert.equal(job.data_scope, 'legacy');
    assert.equal(job.priority, 10);
    assert.equal(job.status, 'pending');
    assert.ok(job.blockers.includes('account_person_intake_identity_unresolved'));
    assert.ok(!job.blockers.includes('conflicting_explicit_owner_assignments'));
    const detail = getPipelineJob(job.id);
    assert.equal(detail.evidence.evidence.sources.length, 0);
    assert.equal(detail.evidence.evidence.held_sources[0].applicability, 'account_intake_only');
  }
  runPreparationBatch();
  assert.equal(getPipelineJob(listPipelineJobs().rows[0].id).artifact.evidence.held_source_records.length, 1);
});

test('linked source suppression applies only to the exact person or account', () => {
  const a = account('Two people'), c = person(a); person(a, { name: 'Allowed Person', email: 'allowed@example.com' });
  addSource(a, c, { status: 'held', hold_reason: 'source_suppression_present', record: { do_not_contact: true, owner_id: 'john-bacchi' } });
  const b = account('Entire account'); person(b);
  addSource(b, null, { status: 'held', hold_reason: 'source_suppression_present', record: { do_not_contact: true } });
  const d = account('Unresolved person'); person(d);
  addSource(d, null, { status: 'held', record_type: 'person', hold_reason: 'source_suppression_present', record: { do_not_contact: true } });
  reconcilePipeline();
  const jobs = listPipelineJobs().rows;
  assert.equal(jobs.find(j => j.contact_id === c.id).status, 'held');
  assert.equal(jobs.find(j => j.person_name === 'Allowed Person').status, 'pending');
  assert.equal(jobs.find(j => j.account_name === 'Entire account').status, 'held');
  assert.equal(jobs.find(j => j.account_name === 'Unresolved person').status, 'pending');
  assert.equal(runPreparationBatch().processed, 2);
  assert.ok(jobs.filter(j => j.status === 'held').every(j => j.blockers.includes('source_suppression_present')));
  assert.ok(jobs.every(j => j.owner_id === 'alex-newiger'), 'held ownership remains inert even on exact-match suppression');
});

test('DNC, blocked account and not-interested contact never enter preparation or dispatch', () => {
  const a = account('DNC'), b = account('Blocked'), c = account('Declined');
  person(a); person(b); const p = person(c);
  updateAccount(a.id, { do_not_contact: true }); updateAccount(b.id, { status: 'blocked' });
  getDb().prepare("INSERT INTO call_log(account_id,contact_id,outcome,created_at) VALUES(?,?,'not_interested',?)").run(c.id, p.id, new Date().toISOString());
  reconcilePipeline();
  assert.equal(pipelineSummary().jobs.by_status.held, 3);
  assert.equal(runPreparationBatch().processed, 0);
  assert.ok(listPipelineJobs().rows.every(j => j.stage === 'suppressed' && j.priority === 0));
});

test('technology mentions and stale records are not verified pain or current intent', () => {
  const a = account('Technology'); person(a);
  addSignal(a.id, { kind: 'technology_mention', label: 'Mentioned AWS S3 data transfer', detail: 'Could improve transfers', source: 'sumble', confidence: 95, url: 'https://example.com' });
  const b = account('Historical'); person(b);
  const s = addSignal(b.id, { kind: 'workflow', label: 'Transfers terabyte datasets', source: 'company', url: 'https://example.com/old', confidence: 90 });
  getDb().prepare("UPDATE signals SET detected_at='2020-01-01T00:00:00Z' WHERE id=?").run(s.id);
  reconcilePipeline(); runPreparationBatch();
  const jobs = listPipelineJobs().rows;
  const tech = getPipelineJob(jobs.find(j => j.account_name === 'Technology').id);
  const historical = getPipelineJob(jobs.find(j => j.account_name === 'Historical').id);
  assert.equal(tech.artifact.qualification.data_movement_observed, false);
  assert.equal(tech.artifact.qualification.verified_pain, false);
  assert.equal(historical.artifact.qualification.current_workflow_evidence, false);
  assert.ok(historical.blockers.includes('current_source_research_required'));
  assert.equal(pipelineSummary().metrics.fresh_signals, 1);
});

test('Byteport source coverage and scope filters do not relabel the historical database', () => {
  const a = account('Historical', 'Rootly incident-management target'), b = account('Source linked', 'Imported account');
  person(a); const c = person(b); addSource(b, c, { record: { qualification: 'requires_current_research', unqualified_intent: true } });
  addSignal(a.id, { kind: 'missing_data', label: 'Missing PagerDuty' });
  reconcilePipeline();
  const summary = pipelineSummary();
  assert.equal(summary.metrics.accounts, 2);
  assert.equal(summary.metrics.byteport_accounts, 1);
  assert.equal(summary.metrics.byteport_people, 1);
  assert.equal(summary.metrics.missing_data_signals, 1);
  assert.equal(summary.metrics.signal_observations, 0);
  assert.equal(listPipelineJobs({ scope: 'byteport' }).total, 1);
  assert.equal(listPipelineJobs({ scope: 'legacy' }).rows[0].stage, 'legacy_scope_review');
  assert.equal(listPipelineJobs().rows[0].account_name, 'Source linked');
  assert.equal(listPipelineJobs({ offset: Infinity }).offset, 0);
});

test('pagination, owner filter, bounded batches and source supersession are durable', () => {
  const a = account(); person(a, { name: 'One', email: 'one@example.com' }); person(a, { name: 'Two', email: 'two@example.com' });
  reconcilePipeline();
  assert.equal(listPipelineJobs({ limit: 1 }).total, 2);
  assert.equal(listPipelineJobs({ limit: 1, offset: 1 }).rows.length, 1);
  assert.equal(listPipelineJobs({ owner: 'john-bacchi' }).total, 0);
  assert.equal(runPreparationBatch({ limit: 1 }).processed, 1);
  assert.equal(runPreparationBatch({ limit: 1 }).remaining, 0);
  assert.equal(runPreparationBatch({ limit: 1 }).processed, 0);
  const old = listPipelineJobs().rows;
  // This isolated fixture simulates an upstream identity reconciliation. The
  // production pipeline itself never alters or deletes contacts.
  getDb().prepare("UPDATE contacts SET name='One',email='one@example.com' WHERE name='Two'").run();
  assert.equal(reconcilePipeline().retired, 1);
  assert.equal(listPipelineJobs().total, 1);
  const retired = old.map(j => getPipelineJob(j.id)).find(j => !j.current);
  assert.equal(retired.status, 'held');
  assert.ok(retired.artifact_history.length > 0);
});
