'use strict';
// Producer and receipt projection only. The human-job router remains the sole
// executable queue; this module never invokes a sending worker or retries one.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const autonomy = require('./campaign-autonomy.cjs');
const WORKSPACE = '753961c8-8d49-48c0-9a2f-f9a0d84d23de';
const ALEX = 'cc1f147c-455e-4e6a-9270-16bfc1a5153e';
const requireThat = (ok, reason) => { if (!ok) throw new Error(`pipeline:${reason}`); };
const canonical = x => Array.isArray(x) ? x.map(canonical) : x && typeof x === 'object'
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, canonical(x[k])])) : x;
const stableHash = x => autonomy.hash(canonical(x));
const ref = x => typeof x === 'string' && x.trim().length > 0;
const clone = x => JSON.parse(JSON.stringify(x));
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function sameDestination(left, right) {
  if (left === right) return true;
  try {
    const a = new URL(left), b = new URL(right);
    return a.protocol === 'https:' && b.protocol === 'https:' && a.origin === b.origin && a.hostname === 'www.linkedin.com'
      && !a.search && !b.search && !a.hash && !b.hash && !a.username && !b.username
      && a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '');
  } catch { return false; }
}
function dated(evidence, now, age) {
  const elapsed = Date.parse(now) - Date.parse(evidence?.observed_at);
  requireThat(ref(evidence?.evidence_ref) && Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= age * 1000, 'source-evidence-missing-or-stale');
}
function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const directory = fs.lstatSync(path.dirname(file));
  requireThat(directory.isDirectory() && !directory.isSymbolicLink() && !(directory.mode & 0o077)
    && (!process.getuid || directory.uid === process.getuid()) && fs.realpathSync(path.dirname(file)) === path.dirname(file), 'private-output-directory-required');
  if (fs.existsSync(file)) autonomy.readPrivateJson(file);
  const temp = `${file}.${randomUUID()}.pending`;
  const fd = fs.openSync(temp, 'wx', 0o600);
  try { fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(temp, file);
  const dir = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
}
// The campaign definition is controller-owned private data. It supplies sourced
// qualification, reviewed copy and accepted play rules. SQLite supplies current
// source/research/rank; legacy notes or draft labels never grant send authority.
function compileCampaigns({ definition, policy, loadCandidate, now }) {
  requireThat(definition?.schema === 'byteport.campaign-producer/1' && Array.isArray(definition.campaigns), 'producer-definition-missing');
  requireThat(policy?.schema === 'byteport.qualified-campaigns/1', 'campaign-policy-missing');
  const next = clone(policy), ready = [], gaps = [];
  next.campaigns = next.campaigns.filter(c => c.producer !== 'qualified-pipeline/1');
  for (const plan of definition.campaigns) {
    requireThat(plan.campaign?.company === 'byteport' && Array.isArray(plan.candidates), 'producer-company-or-candidates-invalid');
    const c = { ...clone(plan.campaign), accounts: {}, messages: {}, packets: {}, producer: 'qualified-pipeline/1' };
    const existing = policy.campaigns.find(x => x.id === c.id);
    if (existing && existing.producer !== 'qualified-pipeline/1') {
      gaps.push({ campaign_id: c.id, reason: 'pipeline:another-producer-owns-campaign',
        recovery: 'Preserve the existing campaign; prepare a distinct producer-owned campaign ID and validate before publishing.' });
      continue;
    }
    if (!plan.candidates.length) {
      gaps.push({ campaign_id: c.id, reason: 'pipeline:no-qualified-candidates-defined',
        recovery: 'Continue source research and message QC; publish sourced candidate packets when complete.' });
      continue;
    }
    requireThat(c.tam?.account_ids?.length && ref(c.tam.evidence_ref), 'defined-tam-required');
    const packetIds = new Set();
    for (const candidate of plan.candidates) {
      try {
        requireThat(/^[a-z0-9][a-z0-9._-]{0,79}$/.test(candidate.id) && !packetIds.has(candidate.id), 'packet-id-duplicate-or-invalid');
        packetIds.add(candidate.id);
        const { account, contact, job, result, priority, suppressed } = loadCandidate(candidate);
        requireThat(account && contact?.account_id === account.id && account.id === candidate.account_id && contact.id === candidate.contact_id, 'current-account-contact-mismatch');
        requireThat(!account.do_not_contact && !['blocked', 'do_not_contact'].includes(account.status) && account.band !== 'blocked' && suppressed === false, 'current-source-suppressed-or-unknown');
        const accountId = `gtm-account-${account.id}`, contactId = `gtm-contact-${contact.id}`;
        requireThat(c.tam.account_ids.includes(accountId), 'account-outside-defined-tam');
        const content = clone(result || {}); delete content.result_sha256;
        const resultPrefix = /^research-result-([a-f0-9]{24,64})$/.exec(job?.result_id || '')?.[1];
        requireThat(job?.state === 'completed' && job.current !== 0 && !job.hold_reason && job.account_id === account.id && job.input_sha256 === job.latest_input_sha256
          && result?.input_sha256 === job.input_sha256 && resultPrefix && result.result_sha256?.startsWith(resultPrefix)
          && result.job_id === job.id && result.account_id === account.id && stableHash(content) === result.result_sha256
          && candidate.research_sha256 === result.result_sha256 && result.contact_ids?.includes(contact.id)
          && result.schema_version === 'byteport.local-research-result.v1' && result.state === 'completed'
          && result.completion_scope === 'public_research_only' && result.research_task_completed === true
          && result.external_actions_performed === 0 && result.provider_mutations_performed === 0 && result.spend_usd === 0, 'completed-research-drift');
        const research = { evidence_ref: `sqlite://gtm_night_research_results/${job.result_id}?sha256=${result.result_sha256}`, observed_at: result.completed_at };
        dated(research, now, c.research_max_age_seconds);
        const q = candidate.qualification;
        requireThat(q?.company === 'byteport' && q.tam_id === c.tam.id && q.workflow_fit === true && Number.isInteger(q.employees) && q.employees >= 50 && q.employees <= 5000 && ref(q.industry), 'sourced-icp-qualification-required');
        dated(q, now, c.research_max_age_seconds);
        const person = candidate.person;
        requireThat(person?.current_employment_verified === true && ref(person.canonical_id) && [contact.email, contact.linkedin].some(d => sameDestination(d, person.destination)), 'researched-person-destination-required');
        dated(person, now, c.research_max_age_seconds);
        const message = { subject: candidate.message?.subject || '', body: candidate.message?.body, rubric_ref: candidate.message?.rubric_ref };
        message.sha256 = autonomy.hash({ subject: message.subject, body: message.body });
        const qc = candidate.qc;
        requireThat(qc?.company === 'byteport' && qc.message_sha256 === message.sha256 && qc.research_sha256 === result.result_sha256
          && qc.claims_verified === true && qc.identity_voice_verified === true && qc.rubric_passed === true && ref(message.rubric_ref), 'message-qc-required');
        dated(qc, now, c.research_max_age_seconds);
        if (candidate.action === 'connection_request') requireThat(typeof message.body === 'string' && message.body.length < 300, 'connection-note-too-long');
        requireThat(Number.isFinite(priority?.company) && Number.isFinite(priority?.prospect) && ref(priority?.evidence_ref), 'current-company-and-prospect-rank-required');
        requireThat(['people', 'companies'].includes(candidate.crm?.parent_object) && UUID.test(candidate.crm.parent_record_id || '') && candidate.crm.workspace_id === WORKSPACE, 'resolved-byteport-crm-person-required');
        dated(candidate.crm, now, c.research_max_age_seconds);
        const existingAccount = c.accounts[accountId];
        requireThat(!existingAccount || (existingAccount.employees === q.employees && existingAccount.industry === q.industry), 'conflicting-account-qualification');
        c.accounts[accountId] = { employees: q.employees, industry: q.industry, research, contacts: { ...(existingAccount?.contacts || {}), [contactId]: { canonical_id: person.canonical_id, destination: person.destination, research: { observed_at: person.observed_at, evidence_ref: person.evidence_ref } } } };
        c.messages[candidate.id] = message;
        c.packets[candidate.id] = { account_id: accountId, contact_id: contactId, message_id: candidate.id, message_sha256: message.sha256,
          binding_id: candidate.binding_id, touch_id: candidate.touch_id, action: candidate.action, purpose: candidate.purpose,
          producer_proof: { research_sha256: result.result_sha256, qc_ref: qc.evidence_ref, qualification_ref: q.evidence_ref, rank: priority },
          crm: clone(candidate.crm), sequence: clone(candidate.sequence || { condition: 'initial' }), execution_ready: false };
        ready.push({ campaign_id: c.id, packet_id: candidate.id, priority });
      } catch (error) { gaps.push({ campaign_id: c.id, packet_id: candidate.id, reason: error.message }); }
    }
    // Preserve other producers' campaigns. A changed current definition cannot
    // resurrect a dropped candidate; past attempts retain their saved authority.
    next.campaigns = next.campaigns.filter(x => x.id !== c.id).concat(c);
  }
  ready.sort((a, b) => b.priority.company - a.priority.company || b.priority.prospect - a.priority.prospect || a.packet_id.localeCompare(b.packet_id));
  return { policy: next, ready, gaps };
}
function confirmedDelivery(dispatch) {
  const auth = dispatch?.campaign_authorization, receipt = dispatch?.executor_receipt;
  requireThat(auth?.company === 'byteport' && dispatch.campaign_authorization_sha256 === autonomy.hash(auth), 'saved-campaign-authority-invalid');
  requireThat(dispatch.status === 'DONE' && receipt?.status === 'DONE' && receipt.schema_version === 'byteport.human-job-executor-receipt.v1'
    && stableHash(receipt) === dispatch.executor_receipt_sha256 && dispatch.native_terminal_response?.status === 'completed'
    && stableHash(dispatch.native_terminal_response) === dispatch.terminal_response_sha256 && !autonomy.receiptFailure(auth, receipt), 'native-delivery-unconfirmed');
  for (const key of ['assignment_id', 'idempotency_key', 'dispatch_id', 'envelope_sha256']) requireThat(ref(dispatch[key]) && receipt[key] === dispatch[key], 'native-receipt-binding-mismatch');
  requireThat(auth.assignment_id === dispatch.assignment_id && auth.idempotency_key === dispatch.idempotency_key && ref(receipt.native_receipt_ref), 'native-authority-binding-mismatch');
  requireThat(Number.isFinite(Date.parse(dispatch.completed_at)), 'native-completion-time-missing');
  return { auth, receipt, delivery_sha256: stableHash({ authorization: auth, receipt }) };
}
function crmRequest(dispatch, packet) {
  const verified = confirmedDelivery(dispatch), crm = packet?.crm;
  requireThat(crm?.workspace_id === WORKSPACE && ['people', 'companies'].includes(crm.parent_object) && UUID.test(crm.parent_record_id || ''), 'byteport-crm-target-missing');
  const title = `Byteport delivery ${dispatch.assignment_id}`;
  return { ...verified, request: { parent_object: crm.parent_object, parent_record_id: crm.parent_record_id, title,
    content: JSON.stringify({ schema: 'byteport.campaign-delivery/1', company: 'byteport', assignment_id: dispatch.assignment_id,
      campaign_id: verified.auth.campaign_id, packet_id: verified.auth.packet_id, contact_id: verified.auth.contact_id,
      channel: verified.auth.channel, sender: verified.auth.identity, touch_id: verified.auth.touch_id,
      message_sha256: verified.auth.message_sha256, provider_receipt_ref: verified.receipt.provider_receipt_ref,
      native_receipt_ref: verified.receipt.native_receipt_ref, completed_at: dispatch.completed_at, delivery_sha256: verified.delivery_sha256 }) } };
}
function assertByteportIdentity(identity) {
  requireThat(identity?.active === true && identity.workspace_id === WORKSPACE && identity.authorized_by_workspace_member_id === ALEX && identity.email === 'alex@byteport.com', 'byteport-controller-identity-required');
}
function normalizedDomain(value) {
  const raw = String(value || '').trim().toLowerCase();
  requireThat(raw.length > 0 && raw.length <= 253 && !/[\s@?#\\]/.test(raw), 'immutable-company-domain-required');
  const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
  const domain = url.hostname.replace(/\.$/, '').replace(/^www\./, '');
  requireThat(['https:', 'http:'].includes(url.protocol) && !url.port && !url.username && !url.password
    && (url.pathname === '/' || url.pathname === '') && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain), 'immutable-company-domain-required');
  return domain;
}
function resolveCompanyTarget({ dispatch, campaign, crm, now }) {
  const { auth } = confirmedDelivery(dispatch);
  requireThat(autonomy.hash(campaign) === auth.campaign_sha256, 'saved-campaign-definition-drift');
  const account = campaign.accounts?.[auth.account_id], domain = normalizedDomain(account?.domain);
  requireThat(crm && typeof crm.identity === 'function', 'byteport-crm-resolver-required');
  assertByteportIdentity(crm.identity());
  requireThat(!account.crm || (account.crm.parent_object === 'companies' && account.crm.workspace_id === WORKSPACE), 'canonical-company-workspace-mismatch');
  const canonical = account.attio_company_record_id || (account.crm?.parent_object === 'companies' && account.crm.workspace_id === WORKSPACE ? account.crm.parent_record_id : null);
  let records;
  if (canonical) {
    requireThat(UUID.test(canonical) && typeof crm.getCompany === 'function', 'canonical-company-record-invalid');
    records = [crm.getCompany(canonical)];
  } else {
    requireThat(typeof crm.findCompany === 'function', 'native-company-domain-resolver-required');
    const found = crm.findCompany(domain);
    requireThat(Array.isArray(found?.records), 'native-company-domain-coverage-incomplete');
    requireThat(found.records.length <= 1, 'native-company-domain-ambiguous');
    requireThat(found.complete === true, 'native-company-domain-coverage-incomplete');
    records = found.records;
  }
  requireThat(records.length === 1, records.length ? 'native-company-domain-ambiguous' : 'native-company-domain-unmatched');
  const record = records[0];
  requireThat(record?.workspace_id === WORKSPACE && UUID.test(record.id || '') && (!canonical || record.id === canonical)
    && record.domains?.some(value => { try { return normalizedDomain(value) === domain; } catch { return false; } }), 'native-company-record-domain-mismatch');
  return { workspace_id: WORKSPACE, parent_object: 'companies', parent_record_id: record.id, observed_at: now,
    evidence_ref: `attio://companies/${record.id}`, resolution: 'native-exact-company-domain', account_id: auth.account_id,
    domain, campaign_sha256: auth.campaign_sha256 };
}
// Caller holds existing router recoverable lock across these synchronous I/O.
// STARTED is committed before POST. A timeout or crash permits only GET/LIST
// reconciliation, even when an empty response tempts a second creation.
function reconcileDelivery({ dispatch, packet, journalPath, crm, now, dryRun = false }) {
  const { request, delivery_sha256 } = crmRequest(dispatch, packet);
  const requestHash = stableHash(request);
  let state = fs.existsSync(journalPath) ? autonomy.readPrivateJson(journalPath) : null;
  requireThat(!state || state.request_sha256 === requestHash, 'crm-reconciliation-target-drift');
  if (state?.status === 'LOGGED') return state;
  if (dryRun) return { status: 'WOULD_RECONCILE', assignment_id: dispatch.assignment_id, request_sha256: requestHash };
  assertByteportIdentity(crm.identity());
  const found = crm.find(request);
  requireThat(found.complete === true && Array.isArray(found.notes), 'crm-readback-incomplete');
  const exact = found.notes.filter(n => n.title === request.title && n.parent_record_id === request.parent_record_id && n.content === request.content);
  requireThat(exact.length <= 1 && !found.notes.some(n => n.title === request.title && !exact.includes(n)), 'crm-receipt-collision');
  if (!exact.length && state) return { ...state, status: 'UNKNOWN', reason: 'Prior CRM write needs positive native readback; automatic retry forbidden.' };
  if (!exact.length) {
    state = { schema: 'byteport.campaign-reconciliation/1', assignment_id: dispatch.assignment_id, delivery_sha256,
      request_sha256: requestHash, request, crm_resolution: clone(packet.crm), status: 'STARTED', started_at: now };
    writePrivate(journalPath, state);
    try { crm.create(request); } catch { /* The destination, never a retry, resolves an uncertain write. */ }
  }
  const second = exact.length ? { notes: exact, complete: true } : crm.find(request);
  const readback = second.complete === true ? second.notes : [];
  const confirmed = readback?.filter(n => n.title === request.title && n.parent_record_id === request.parent_record_id && n.content === request.content) || [];
  if (confirmed.length !== 1 || !UUID.test(confirmed[0].id || '') || confirmed[0].workspace_id !== WORKSPACE) {
    const uncertain = { ...state, status: 'UNKNOWN', reason: 'CRM write lacks exact native readback.' };
    writePrivate(journalPath, uncertain); return uncertain;
  }
  const completed = { ...state, schema: 'byteport.campaign-reconciliation/1', assignment_id: dispatch.assignment_id,
    delivery_sha256, request_sha256: requestHash, request, crm_resolution: clone(packet.crm), status: 'LOGGED', logged_at: now,
    attio_note_id: confirmed[0].id, attio_ref: `attio://notes/${confirmed[0].id}`, completion_scope: 'provider_delivery_and_crm_log' };
  writePrivate(journalPath, completed); return completed;
}
function sequenceReady({ campaign, packet, histories, journals, evidence, now }) {
  const sequence = packet.sequence;
  requireThat(sequence && ['initial', 'after_verified_delivery', 'native_signal'].includes(sequence.condition), 'defined-sequence-required');
  if (sequence.condition === 'initial') { requireThat(!sequence.predecessor_packet_id, 'initial-step-has-predecessor'); return true; }
  const predecessor = campaign.packets[sequence.predecessor_packet_id];
  requireThat(predecessor && predecessor.contact_id === packet.contact_id && predecessor.account_id === packet.account_id && predecessor.touch_id !== packet.touch_id, 'sequence-predecessor-mismatch');
  requireThat(Number.isInteger(sequence.delay_seconds) && sequence.delay_seconds >= 0, 'defined-sequence-delay-required');
  const prior = histories.filter(d => d.campaign_authorization?.campaign_id === campaign.id && d.campaign_authorization?.packet_id === sequence.predecessor_packet_id);
  if (prior.length !== 1 || prior[0].status !== 'DONE') return false;
  const verified = confirmedDelivery(prior[0]), journal = journals[prior[0].assignment_id];
  const person = campaign.accounts?.[predecessor.account_id]?.contacts?.[predecessor.contact_id];
  const binding = campaign.bindings?.[predecessor.binding_id];
  const expected = { account_id: predecessor.account_id, contact_id: person?.canonical_id, destination: person?.destination,
    action: predecessor.action, touch_id: predecessor.touch_id, message_sha256: predecessor.message_sha256,
    owner_id: binding?.owner_id, channel_route_id: binding?.channel_route_id, peer_target: binding?.peer_target,
    hermes_profile: binding?.hermes_profile, native_host: binding?.native_host };
  requireThat(Object.entries(expected).every(([key, value]) => ref(value) && verified.auth[key] === value), 'sequence-predecessor-authorization-drift');
  if (journal?.status !== 'LOGGED' || journal.delivery_sha256 !== verified.delivery_sha256 || !ref(journal.attio_ref)) return false;
  if (Date.parse(now) < Date.parse(prior[0].completed_at) + sequence.delay_seconds * 1000) return false;
  if (sequence.condition === 'native_signal') {
    const signal = evidence.sequencing?.[sequence.signal_key];
    if (!signal) return false;
    dated(signal, now, campaign.suppression_max_age_seconds);
    requireThat(signal.company === 'byteport' && signal.contact_id === verified.auth.contact_id && signal.predecessor_assignment_id === prior[0].assignment_id
      && signal.kind === sequence.signal_kind && signal.value === true, 'native-sequence-condition-unproven');
  }
  return true;
}
module.exports = { WORKSPACE, ALEX, stableHash, writePrivate, compileCampaigns, confirmedDelivery, crmRequest, assertByteportIdentity, normalizedDomain, resolveCompanyTarget, reconcileDelivery, sequenceReady };
