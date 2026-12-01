'use strict';
// Preparation uses the existing controller lock, router and dispatcher only.
const fs = require('node:fs');
const path = require('node:path');
const autonomy = require('./campaign-autonomy.cjs');
const loop = require('./campaign-pipeline.cjs');
const JOB = /^human-job-[a-f0-9]{16}$/;
const TERMINAL = new Set(['DONE', 'FAILED', 'INCOMPLETE', 'CANCELLED']);
const SOURCE_VERSION = loop.stableHash({ schema: 'byteport.campaign-preparation/1',
  source: fs.readFileSync(__filename, 'utf8'), compiler: fs.readFileSync(path.join(__dirname, 'campaign-pipeline.cjs'), 'utf8') });
function load(file) { return fs.existsSync(file) ? autonomy.readPrivateJson(file) : null; }
// Observation refresh is not new business evidence. Native event dates, usage
// day/count, identity, signal values and revocations remain in the fingerprint.
const OBSERVATION_FIELDS = new Set(['observed_at', 'checked_at', 'last_checked_at', 'fetched_at', 'updated_at', 'verified_at', 'expires_at']);
function semantic(value) {
  if (Array.isArray(value)) return value.map(semantic);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !OBSERVATION_FIELDS.has(key)).map(([key, v]) => [key, semantic(v)]));
}
function outputProof(job, receipt) {
  const input = load(job.input_file), output = load(job.output_file), snapshot = load(job.definition_snapshot);
  if (!input || !output || !snapshot || loop.stableHash(input) !== job.input_sha256
    || receipt.preparation_output_sha256 !== loop.stableHash(output)
    || output.schema !== 'byteport.campaign-preparation-output/1'
    || output.input_sha256 !== job.input_sha256 || output.context_sha256 !== job.context_sha256
    || output.source_version !== job.source_version || output.definition_sha256 !== loop.stableHash(snapshot)
    || snapshot.schema !== 'byteport.campaign-producer/1' || !Array.isArray(snapshot.campaigns)
    || !Array.isArray(output.dispositions) || output.dispositions.length !== job.items.length) return false;
  const seen = new Set();
  for (const item of output.dispositions) {
    if (seen.has(item.source_key) || !job.items.some(j => j.source_key === item.source_key)) return false;
    seen.add(item.source_key);
    if (item.state === 'qualified') {
      const source = job.items.find(j => j.source_key === item.source_key);
      const plan = snapshot.campaigns.find(c => c.campaign?.id === item.campaign_id);
      const candidate = plan?.candidates?.find(c => c.id === item.candidate_id);
      const accountId = source.kind === 'research' ? source.account_id : /^gtm-account-(\d+)$/.exec(source.account_id || '')?.[1];
      if (!item.evidence_ref || !candidate || accountId == null || String(candidate.account_id) !== String(accountId)) return false;
      if (source.kind === 'followup' && (plan.campaign.id !== source.campaign_id
        || candidate.person?.canonical_id !== source.contact_id || candidate.sequence?.predecessor_packet_id !== source.packet_id)) return false;
    } else if (item.state !== 'gap' || !item.reason || !item.recovery_owner) return false;
  }
  return true;
}
function jobState(id, dataDir, history, job) {
  if (!JOB.test(id || '')) throw Error('Invalid preparation assignment ID');
  const dispatch = history.find(d => d.assignment_id === id) || load(path.join(dataDir, 'dispatches', `${id}.json`));
  const assignment = load(path.join(dataDir, 'assignments', `${id}.json`));
  if (!dispatch && !assignment) return null;
  let status = String(dispatch?.status || assignment?.status || 'UNKNOWN').toUpperCase();
  if (status === 'DONE' || status === 'FAILED') {
    const r = dispatch?.executor_receipt, terminal = dispatch?.native_terminal_response, submission = dispatch?.native_submission;
    const bound = ['assignment_id', 'idempotency_key', 'dispatch_id', 'envelope_sha256'].every(k => dispatch?.[k] && r?.[k] === dispatch[k]);
    if (!bound || dispatch.assignment_id !== id || assignment?.idempotency_key !== dispatch.idempotency_key
      || r.schema_version !== 'byteport.human-job-executor-receipt.v1' || r.status !== status
      || !(status === 'DONE' ? terminal?.status === 'completed' : ['failed', 'cancelled', 'completed'].includes(terminal?.status)) || !submission?.run_id || terminal.run_id !== submission.run_id
      || submission.native_idempotency_key !== dispatch.caller_idempotency_key
      || loop.stableHash(submission) !== dispatch.native_submission_sha256
      || r.native_submission_sha256 !== dispatch.native_submission_sha256
      || r.external_actions_performed !== 0 || r.provider_mutations_performed !== 0 || r.spend_usd !== 0
      || loop.stableHash(r) !== dispatch.executor_receipt_sha256 || loop.stableHash(terminal) !== dispatch.terminal_response_sha256) status = 'UNKNOWN';
    else if (status === 'DONE' && job) {
      try { if (!outputProof(job, r)) status = 'INCOMPLETE'; }
      catch { status = 'INCOMPLETE'; }
    }
  }
  return { status, completed_at: dispatch?.completed_at, assignment_id: id };
}
function prepareNextBatch({ db, runtime, definition, policy, evidence, router, config, history, journals, now, dryRun = false }) {
  const settings = runtime.campaign_preparation;
  if (settings?.enabled !== true) return { state: 'disabled' };
  if (settings.owner_id !== 'alex-newiger' || !Number.isInteger(settings.batch_limit) || settings.batch_limit < 1 || settings.batch_limit > 10
    || !Array.isArray(settings.seed_assignment_ids) || !settings.seed_assignment_ids.every(id => JOB.test(id))) throw Error('Invalid bounded preparation settings');
  const directory = path.join(runtime.data_dir, 'campaign-preparation'), stateFile = path.join(directory, 'state.json');
  const state = load(stateFile) || { schema: 'byteport.campaign-preparation-state/1', jobs: [] };
  if (state.schema !== 'byteport.campaign-preparation-state/1' || !Array.isArray(state.jobs)) throw Error('Invalid preparation checkpoint');
  const options = { config, dataDir: runtime.data_dir, originDevice: 'alex-byteport', now };
  // Recover the exact durable intent before inspecting refreshed sources. A
  // crash during queue admission cannot orphan work or mint a new fingerprint.
  for (const job of state.jobs.filter(j => j.admission_pending)) {
    if (dryRun) return { state: 'pending_admission', assignment_id: job.assignment_id, source_version: SOURCE_VERSION };
    const prepared = router.prepareHumanJob(job.request, { ...options, now: job.created_at });
    if (prepared.assignment.assignment_id !== job.assignment_id) throw Error('Preparation assignment binding drift');
    job.admission_pending = false; loop.writePrivate(stateFile, state);
  }
  const ids = [...new Set([...settings.seed_assignment_ids, ...state.jobs.map(j => j.assignment_id)])];
  const statuses = new Map(ids.map(id => [id, jobState(id, runtime.data_dir, history, state.jobs.find(j => j.assignment_id === id))]));
  const active = ids.map(id => statuses.get(id) || { assignment_id: id, status: 'UNKNOWN' }).filter(s => !TERMINAL.has(s.status));
  if (active.length) return { state: 'existing_work', assignments: active, source_version: SOURCE_VERSION };
  const contextHash = loop.stableHash({ source_version: SOURCE_VERSION, owner_limits: semantic(policy.owner_limits),
    sessions: semantic(evidence.sessions || {}), contacts: semantic(evidence.contacts || {}), sender_usage: semantic(evidence.sender_usage || {}) });
  const completed = state.jobs.filter(j => statuses.get(j.assignment_id)?.status === 'DONE');
  const handled = new Set(completed.filter(j => j.context_sha256 === contextHash).flatMap(j => j.items.map(r => r.source_key)));
  const failures = state.jobs.filter(j => j.context_sha256 === contextHash && ['FAILED', 'INCOMPLETE'].includes(statuses.get(j.assignment_id)?.status));
  const exhausted = failures.filter(j => failures.filter(other => other.fingerprint === j.fingerprint).length >= 2);
  const recoveryDiagnostics = [...new Set(exhausted.map(j => j.fingerprint))].map(fingerprint => ({ fingerprint, recovery_owner: 'alex-newiger',
    assignment_ids: exhausted.filter(j => j.fingerprint === fingerprint).map(j => j.assignment_id), reason: 'preparation-attempts-exhausted-for-unchanged-sources' }));
  for (const job of [...exhausted, ...state.jobs.filter(j => statuses.get(j.assignment_id)?.status === 'CANCELLED')]) {
    for (const item of job.items) handled.add(item.source_key);
  }
  const followups = [];
  for (const dispatch of history) {
    try {
      const receipt = loop.confirmedDelivery(dispatch), journal = journals[dispatch.assignment_id];
      if (journal?.status !== 'LOGGED' || journal.delivery_sha256 !== receipt.delivery_sha256) continue;
      const signals = Object.fromEntries(Object.entries(evidence.sequencing || {}).filter(([, s]) => s.company === 'byteport'
        && s.contact_id === receipt.auth.contact_id && s.predecessor_assignment_id === dispatch.assignment_id));
      const item = { kind: 'followup', assignment_id: dispatch.assignment_id, account_id: receipt.auth.account_id,
        contact_id: receipt.auth.contact_id, campaign_id: receipt.auth.campaign_id, packet_id: receipt.auth.packet_id, delivery_sha256: receipt.delivery_sha256, signals };
      item.source_key = loop.stableHash(semantic(item));
      if (!handled.has(item.source_key)) followups.push(item);
    } catch { /* An uncertain attempt cannot release another play. */ }
  }
  followups.sort((a, b) => a.assignment_id.localeCompare(b.assignment_id));
  const owned = new Set(policy.campaigns.flatMap(c => Object.keys(c.accounts || {})));
  const rows = db.prepare(`SELECT j.id,j.account_id,j.result_id,j.input_sha256,j.revision,a.score,max(p.priority) AS priority
    FROM gtm_night_research_jobs j JOIN accounts a ON a.id=j.account_id
    JOIN gtm_pipeline_jobs p ON p.account_id=j.account_id AND p.current=1 AND p.data_scope='byteport'
    WHERE j.current=1 AND j.state='completed' GROUP BY j.id ORDER BY a.score DESC,priority DESC,j.id LIMIT 10000`).all();
  const pending = new Map();
  for (const plan of definition.campaigns || []) for (const candidate of plan.candidates || []) {
    const items = pending.get(String(candidate.account_id)) || [];
    items.push({ campaign_id: plan.campaign?.id, candidate_id: candidate.id, candidate_sha256: loop.stableHash(semantic(candidate)) });
    pending.set(String(candidate.account_id), items);
  }
  const records = rows.map(row => {
    const candidates = pending.get(String(row.account_id)) || [];
    return { kind: 'research', ...row, pending_candidates: candidates,
      source_key: loop.stableHash([row.id, row.result_id, row.input_sha256, row.revision, candidates]) };
  }).filter(row => !handled.has(row.source_key) && !owned.has(`gtm-account-${row.account_id}`))
    .sort((a, b) => Number(b.pending_candidates.length > 0) - Number(a.pending_candidates.length > 0));
  const items = [...followups, ...records].slice(0, settings.batch_limit);
  if (!items.length) return { state: recoveryDiagnostics.length ? 'recovery_needed' : completed.some(j => j.context_sha256 === contextHash) ? 'up_to_date' : 'no_source_work', recovery_diagnostics: recoveryDiagnostics, source_version: SOURCE_VERSION };
  const fingerprint = loop.stableHash({ context_sha256: contextHash, items: items.map(r => r.source_key) });
  const previous = state.jobs.filter(j => j.fingerprint === fingerprint);
  if (previous.length >= 2) return { state: 'recovery_needed', reason: 'Two internal preparation attempts failed for unchanged sources; inspect their diagnostics.', assignments: previous.map(j => j.assignment_id), source_version: SOURCE_VERSION };
  const last = previous.at(-1), terminal = last && statuses.get(last.assignment_id);
  if (last && !['FAILED', 'INCOMPLETE'].includes(terminal?.status)) return { state: 'existing_work', assignments: [terminal || { assignment_id: last.assignment_id, status: 'UNKNOWN' }], source_version: SOURCE_VERSION };
  if (terminal) {
    const retryAt = Date.parse(terminal.completed_at) + 10 * 60_000;
    if (!Number.isFinite(retryAt) || Date.parse(now) < retryAt) return { state: 'retry_wait', assignment_id: last.assignment_id,
      retry_at: Number.isFinite(retryAt) ? new Date(retryAt).toISOString() : null, reason: terminal.status === 'INCOMPLETE' ? 'preparation-output-proof-incomplete' : 'preparation-failed', source_version: SOURCE_VERSION };
  }
  const attempt = previous.length + 1, base = path.join(directory, 'inputs', `${fingerprint}-${attempt}`);
  const inputFile = `${base}.json`, outputFile = `${base}.output.json`, definitionSnapshot = `${base}.definitions.json`;
  const input = { schema: 'byteport.campaign-preparation-input/1', observed_at: now, source_version: SOURCE_VERSION,
    context_sha256: contextHash, fingerprint, items, preparer_module: __filename, compiler_module: path.join(__dirname, 'campaign-pipeline.cjs'), definition_path: runtime.campaign_producer_definition_path,
    output_file: outputFile, definition_snapshot: definitionSnapshot,
    output_contract: { schema: 'byteport.campaign-preparation-output/1', input_sha256: 'stableHash(this input)', context_sha256: contextHash,
      source_version: SOURCE_VERSION, definition_sha256: 'stableHash(immutable validated definition snapshot)',
      dispositions: 'Exactly one {source_key,state:qualified,campaign_id,candidate_id,evidence_ref} or {source_key,state:gap,reason,recovery_owner} per item; no omissions.',
      receipt: 'Add preparation_output_sha256=stableHash(output file JSON) to the one native structured zero-effect receipt.' },
    owner_recovery_addendum: path.join(path.dirname(runtime.campaign_producer_definition_path), 'owner-recovery-policy-addendum.json'),
    recovery_assignments: settings.seed_assignment_ids, previous_assignments: previous.map(j => j.assignment_id), source_gaps: definition.source_gaps || [] };
  const request = { requested_by: config.requested_by, assignee: settings.owner_id,
    title: 'Refresh sourced Byteport campaign definitions and next plays',
    objective: 'Convert new completed ranked research and verified delivery or reply signals into sourced, QC-checked campaign definitions for the existing autonomous cycle.',
    requested_action: `Read ${inputFile}. Verify pinned source version ${SOURCE_VERSION}. Process only its at most ${settings.batch_limit} total items, prioritizing listed pending candidates. Verify QC facts, never merely flip flags. Use predefined TAM/ICP50-5000, exact person/employment/destination, public research provenance, prior-touch/customer/DNC clearance, owner voice and message QC. Read canonical channel-routes.json and native evidence for Alex, John, Scott, Katherine and Kenna. John never Attio. Controller Attio reads require verified Byteport alex@byteport.com workspace${loop.WORKSPACE}. Recover missing inputs programmatically. Operator permits newly configured conservative1/day1active for exact verified owner/channel without established cap; preserve existing ceilings and label new caps. Never invent counters, suppression, identity, acceptance or cadence. Snapshot; atomically persist validated definitions at input.definition_path under qualified-producer lock, using distinct producer-owned IDs and preserving foreign campaigns. Validate compileCampaigns/runCampaignCycle dryRun. Save an immutable definition snapshot and exact per-item output using input.output_contract, then include its stableHash in your native receipt. Gaps require reason and recovery owner. No direct prospect send, provider mutation, spend or account switch; separate trusted campaign contracts execute qualified packets autonomously.`,
    completion_condition: 'Persist validated definition, immutable snapshot and bound per-item dispositions; return one structured native receipt with preparation_output_sha256 and zero external actions/provider mutations/spend. Prose alone does not complete work.',
    source_reference: `byteport-campaign-preparation://${fingerprint}/${attempt}`, dedupe_key: `campaign-preparation|${fingerprint}|${attempt}` };
  if (request.requested_action.length > 2000) throw Error('Preparation instructions exceed router bound');
  if (dryRun) return { state: 'would_prepare', candidate_count: items.length, fingerprint, source_version: SOURCE_VERSION };
  loop.writePrivate(inputFile, input);
  const assignment = router.buildHumanJobAssignment(request, options);
  const job = { assignment_id: assignment.assignment_id, fingerprint, context_sha256: contextHash, source_version: SOURCE_VERSION,
    items, input_file: inputFile, input_sha256: loop.stableHash(input), output_file: outputFile, definition_snapshot: definitionSnapshot,
    created_at: now, request, admission_pending: true };
  state.jobs.push(job); loop.writePrivate(stateFile, state);
  const prepared = router.prepareHumanJob(request, options);
  if (prepared.assignment.assignment_id !== job.assignment_id) throw Error('Preparation assignment binding drift');
  job.admission_pending = false; loop.writePrivate(stateFile, state);
  return { state: 'prepared', assignment_id: prepared.assignment.assignment_id, assignment_status: prepared.assignment.status,
    candidate_count: items.length, fingerprint, recovery_diagnostics: recoveryDiagnostics, source_version: SOURCE_VERSION };
}
module.exports = { SOURCE_VERSION, prepareNextBatch };
