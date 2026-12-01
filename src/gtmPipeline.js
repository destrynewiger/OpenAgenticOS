// Byteport's durable preparation ledger. This module never dispatches, calls a
// provider/model, sends outreach, or modifies the legacy task/queue records.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getDb, nowIso } from './db.js';
import { buildContactCoverage } from './contactCoverage.mjs';

const POLICY = 'byteport-preparation-v1';
const DAY = 86_400_000;
const OWNER_FILE = '/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/config/human-job-router.json';
const FALLBACK_OWNERS = {
  'alex-newiger': { display_name: 'Alex Newiger', lane: 'byteport-commercial-operator' },
  'john-bacchi': { display_name: 'John Bacchi', lane: 'gradient-network', requires_explicit_assignment: true },
  'katherine-talent': { display_name: 'Katherine', lane: 'recruiting-and-talent' },
  'scott-n': { display_name: 'Scott N', lane: 'network-and-events' },
};
// These limits measure local preparation queue depth, never sender availability.
export const PREPARATION_ROUTING_POLICY = Object.freeze({
  version: 'byteport-preparation-capacity-v1',
  preferred_pending_limit: 20,
  minimum_queue_advantage: 5,
});
function routingPolicy(overrides = {}) {
  const policy = { ...PREPARATION_ROUTING_POLICY, ...overrides };
  if (policy.version !== PREPARATION_ROUTING_POLICY.version ||
      !Number.isInteger(policy.preferred_pending_limit) || policy.preferred_pending_limit < 1 ||
      !Number.isInteger(policy.minimum_queue_advantage) || policy.minimum_queue_advantage < 1) {
    throw new Error('Invalid preparation capacity routing policy');
  }
  return policy;
}

export function routePreparation(description, evidence, pending, registry, overrides = {}) {
  const policy = routingPolicy(overrides);
  const preferred = description.owner_id;
  // Explicit source assignments, restrictions and unrelated work are binding.
  if (description.suppression || !description.byteport_scope || description.assignment_status !== 'suggested') return description;
  const recruiting = description.play === 'talent_research';
  const events = description.play === 'network_events_research';
  // John requires task-specific Byteport preparation scope, not a broad name match.
  const johnEligible = evidence.sources.some(source => source.applicability === 'exact_person' &&
    source.brand === 'byteport' && source.status !== 'held' &&
    source.record.byteport_preparation_scope === true &&
    Array.isArray(source.record.eligible_preparation_owners) &&
    source.record.eligible_preparation_owners.includes('john-bacchi'));
  const candidates = recruiting ? ['katherine-talent', 'alex-newiger']
    : events ? ['scott-n', 'alex-newiger', 'katherine-talent']
    : ['alex-newiger', 'katherine-talent', 'scott-n'];
  if (johnEligible) candidates.push('john-bacchi');
  const depth = id => Number.isInteger(pending[id]) && pending[id] >= 0 ? pending[id] : Infinity;
  const alternatives = candidates.filter(id => id !== preferred && registry[id])
    .sort((a, b) => depth(a) - depth(b) || candidates.indexOf(a) - candidates.indexOf(b));
  const alternative = alternatives[0];
  const overflow = alternative && Number.isFinite(depth(preferred)) &&
    depth(preferred) >= policy.preferred_pending_limit &&
    depth(preferred) - depth(alternative) >= policy.minimum_queue_advantage;
  const selected = overflow ? alternative : preferred;
  return { ...description, owner_id: selected, owner_label: registry[selected].display_name,
    owner_lane: registry[selected].lane,
    // Purpose remains commercial/events/recruiting even when the preparer changes.
    preparation_routing: { policy, preferred_owner_id: preferred, selected_owner_id: selected,
      reason: overflow ? 'preferred_preparation_queue_overflow' : 'preferred_profile_retained',
      pending_at_assignment: Object.fromEntries(candidates.map(id => [id, Number.isFinite(depth(id)) ? depth(id) : null])),
      capacity_scope: 'local_preparation_only', sender_readiness_verified: false },
    assignment_rationale: overflow
      ? `Local preparation overflow from ${registry[preferred].display_name} (${depth(preferred)} pending) to ${registry[selected].display_name} (${depth(selected)} pending). Task purpose is unchanged; sender readiness and execution are unverified.`
      : description.assignment_rationale,
    blockers: [...new Set([...description.blockers, ...(selected !== 'alex-newiger' ? ['specialist_destination_acceptance_unverified'] : [])])] };
}
function ownerRegistry() {
  try {
    const registry = JSON.parse(readFileSync(OWNER_FILE, 'utf8')).owners;
    return Object.fromEntries(Object.entries(FALLBACK_OWNERS).map(([id, fallback]) => {
      const row = registry?.[id] || fallback;
      return [id, { display_name: row.display_name || fallback.display_name, lane: row.lane || fallback.lane }];
    }));
  } catch { return FALLBACK_OWNERS; }
}
const stable = value => JSON.stringify(sortValue(value));
function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, sortValue(value[k])]));
  return value;
}
const hash = value => createHash('sha256').update(stable(value)).digest('hex');
const parse = (value, fallback = null) => { try { return JSON.parse(value); } catch { return fallback; } };
const text = value => String(value || '').trim();
const normalName = value => text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
function emailIdentity(value) {
  const email = text(value).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return '';
  if (/^(info|sales|support|hello|contact|admin|office|team|careers|jobs|recruiting|hr|marketing|billing|noreply|no-reply|press|events|founders|investors|partnerships)([+._-].*)?@/.test(email)) return '';
  return email;
}
function linkedinIdentity(value) {
  try {
    const input = text(value);
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return '';
    const match = url.pathname.match(/^\/in\/([^/]+)\/?$/i);
    return match ? `linkedin.com/in/${decodeURIComponent(match[1]).toLowerCase()}` : '';
  } catch { return ''; }
}

// Read-time identity reconciliation; raw rows remain unchanged. Shared role
// inboxes and contradictory person names never collapse two people together.
function peopleIndex(contacts) {
  const parent = new Map(contacts.map(c => [c.id, c.id]));
  const find = id => { let p = id; while (parent.get(p) !== p) p = parent.get(p); return p; };
  const groupNames = new Map(contacts.map(c => [c.id, new Set([normalName(c.name)].filter(Boolean))]));
  const rows = new Map(contacts.map(c => [c.id, c]));
  const keys = new Map();
  for (const contact of contacts) {
    const name = normalName(contact.name);
    for (const identity of [emailIdentity(contact.email), linkedinIdentity(contact.linkedin)].filter(Boolean)) {
      for (const existing of keys.get(identity) || []) {
        const otherName = normalName(rows.get(existing).name);
        if (name && otherName && name !== otherName) continue;
        const a = find(contact.id), b = find(existing);
        const names = new Set([...groupNames.get(a), ...groupNames.get(b)]);
        if (names.size > 1) continue; // An unnamed row cannot bridge conflicting named people.
        parent.set(Math.max(a, b), Math.min(a, b));
        groupNames.set(Math.min(a, b), names);
      }
      keys.set(identity, [...(keys.get(identity) || []), contact.id]);
    }
  }
  const byAccount = new Map();
  for (const row of contacts) {
    const key = `${row.account_id}:${find(row.id)}`;
    const group = byAccount.get(key) || { canonical_id: find(row.id), account_id: row.account_id, rows: [] };
    group.rows.push(row);
    byAccount.set(key, group);
  }
  return { groups: [...byAccount.values()], unique: new Set(contacts.map(c => find(c.id))).size };
}

export function initializePipeline() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS gtm_pipeline_jobs (
      id TEXT PRIMARY KEY, account_id INTEGER NOT NULL, contact_id INTEGER,
      canonical_person_id INTEGER, contact_ids_json TEXT NOT NULL,
      account_name TEXT NOT NULL, person_name TEXT NOT NULL DEFAULT '',
      owner_id TEXT NOT NULL, owner_label TEXT NOT NULL, owner_lane TEXT NOT NULL,
      assignment_rationale TEXT NOT NULL, play TEXT NOT NULL, stage TEXT NOT NULL,
      data_scope TEXT NOT NULL CHECK(data_scope IN ('byteport','legacy')),
      priority INTEGER NOT NULL, priority_reasons_json TEXT NOT NULL,
      next_action TEXT NOT NULL, blockers_json TEXT NOT NULL, source_refs_json TEXT NOT NULL,
      input_fingerprint TEXT NOT NULL, evidence_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','prepared','held')),
      execution_state TEXT NOT NULL DEFAULT 'held' CHECK(execution_state = 'held'),
      business_completion_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(business_completion_confirmed = 0),
      due_date TEXT NOT NULL, current INTEGER NOT NULL DEFAULT 1,
      artifact_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, prepared_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_gtm_pipeline_queue ON gtm_pipeline_jobs(current,status,priority DESC,owner_id);
    CREATE TABLE IF NOT EXISTS gtm_pipeline_artifacts (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL, input_fingerprint TEXT NOT NULL,
      artifact_json TEXT NOT NULL, artifact_sha256 TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(job_id,input_fingerprint)
    );
    CREATE TABLE IF NOT EXISTS gtm_pipeline_receipts (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL, artifact_id TEXT NOT NULL UNIQUE,
      input_fingerprint TEXT NOT NULL, artifact_sha256 TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status = 'accepted'),
      completion_scope TEXT NOT NULL CHECK(completion_scope = 'preparation_only'),
      business_completion_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(business_completion_confirmed = 0),
      accepted_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gtm_pipeline_batches (
      id TEXT PRIMARY KEY, receipt_json TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT NOT NULL
    );
  `);
  return { initialized: true, policy: POLICY };
}

function snapshot() {
  const db = getDb();
  const accounts = db.prepare('SELECT * FROM accounts ORDER BY id').all();
  const contacts = db.prepare('SELECT * FROM contacts ORDER BY id').all();
  const signals = db.prepare('SELECT * FROM signals ORDER BY id').all();
  const quotes = db.prepare('SELECT * FROM research_quotes ORDER BY id').all();
  const sourceTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gtm_source_records'").get();
  const sources = sourceTable ? db.prepare('SELECT * FROM gtm_source_records WHERE account_id IS NOT NULL ORDER BY id').all() : [];
  const negativeContacts = new Set(db.prepare("SELECT DISTINCT contact_id FROM call_log WHERE outcome = 'not_interested' AND contact_id IS NOT NULL").all().map(r => r.contact_id));
  const people = peopleIndex(contacts);
  const group = list => {
    const out = new Map();
    for (const row of list) { const bucket = out.get(row.account_id) || []; bucket.push(row); out.set(row.account_id, bucket); }
    return out;
  };
  return { accounts, contacts, signals, quotes, sources, people, negativeContacts,
    signalsByAccount: group(signals), quotesByAccount: group(quotes), sourcesByAccount: group(sources), peopleByAccount: group(people.groups) };
}

function evidenceFor(account, person, data, clock) {
  const signals = (data.signalsByAccount.get(account.id) || []).filter(s => s.kind !== 'missing_data').map(s => ({
    id: s.id, kind: s.kind, label: s.label, detail: s.detail || '', source: s.source || '', url: s.url || '', confidence: s.confidence,
    observed_at: s.detected_at, freshness: freshness(s.detected_at, clock),
  }));
  const quotes = (data.quotesByAccount.get(account.id) || []).map(q => ({
    id: q.id, quote: q.quote, source_name: q.source_name, source_date: q.source_date,
    url: q.url || '', interpretation: q.interpretation || '', freshness: freshness(q.source_date, clock),
  }));
  const contactIds = person?.rows.map(c => c.id) || [];
  const exactApplication = s => s.record_type === 'person' ? contactIds.includes(s.contact_id) : ['account', 'technology_mention'].includes(s.record_type);
  const resolved = s => ['matched', 'inserted'].includes(s.status) && exactApplication(s);
  const sourceRows = (data.sourcesByAccount.get(account.id) || []).filter(s => !s.contact_id || exactApplication(s));
  const sourceView = s => ({
    id: s.id, manifest_id: s.manifest_id, source_id: s.source_id, source_ref: s.source_ref,
    record_type: s.record_type, brand: s.brand, status: s.status, hold_reason: s.hold_reason,
    account_id: s.account_id, contact_id: s.contact_id,
    applicability: exactApplication(s) ? s.record_type === 'person' ? 'exact_person' : 'exact_account' : 'account_intake_only',
    observed_at: s.observed_at, record: parse(s.record_json, {}),
  });
  const sources = sourceRows.filter(resolved).map(sourceView);
  const heldSources = sourceRows.filter(s => !resolved(s)).map(sourceView);
  const contacts = (person?.rows || []).map(c => ({ id: c.id, name: c.name, title: c.title, email: c.email,
    phone: c.phone, linkedin: c.linkedin, source: c.source, persona_role: c.persona_role, confidence: c.confidence }));
  return { account: { id: account.id, name: account.name, domain: account.domain, website: account.website,
    notes: account.notes || '', do_not_contact: !!account.do_not_contact, blocked: account.status === 'blocked' || account.band === 'blocked' },
  contacts, signals, quotes, sources, held_sources: heldSources,
  suppressed_source: heldSources.some(s => s.hold_reason === 'source_suppression_present' && ['exact_person', 'exact_account'].includes(s.applicability)),
  suppressed_contact: contactIds.some(id => data.negativeContacts.has(id)) };
}
function freshness(value, clock) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return 'unknown';
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time > clock) return 'unknown';
  return clock - time <= 30 * DAY ? 'fresh' : 'stale';
}
function semanticInput(value) {
  if (Array.isArray(value)) return value.map(semanticInput);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !['created_at', 'updated_at', 'observed_at', 'detected_at', 'source_date', 'source_exported_at', 'imported_at'].includes(key))
    .map(([key, child]) => [key, semanticInput(child)]));
}

// Read-only admission check for a bounded research bridge. Reuse the exact
// pipeline identity and evidence projection without reconciling or scheduling.
export function currentPipelineEvidence(jobId) {
  const row = getDb().prepare('SELECT * FROM gtm_pipeline_jobs WHERE id=?').get(String(jobId));
  if (!row || row.current !== 1) throw new Error('Current pipeline source missing');
  const data = snapshot();
  const account = data.accounts.find(item => item.id === row.account_id);
  const person = row.canonical_person_id == null ? null
    : data.people.groups.find(item => item.account_id === row.account_id && item.canonical_id === row.canonical_person_id);
  if (!account || (row.canonical_person_id != null && !person) ||
      (row.canonical_person_id == null && data.peopleByAccount.has(row.account_id))) {
    throw new Error('Pipeline source identity changed');
  }
  return evidenceFor(account, person, data, Date.now());
}
function ownerId(value) {
  const ids = { alex: 'alex-newiger', 'alex newiger': 'alex-newiger', john: 'john-bacchi', 'john bacchi': 'john-bacchi',
    katherine: 'katherine-talent', catherine: 'katherine-talent', scott: 'scott-n', 'scott n': 'scott-n' };
  const normalized = text(value).toLowerCase();
  return own(FALLBACK_OWNERS, normalized) ? normalized : ids[normalized] || null;
}
function recordOwners(record) {
  return [...new Set(Object.entries(record || {}).filter(([key]) => /^(owner(_id)?|assigned[_ ]to|assignee)$/i.test(key))
    .map(([, value]) => ownerId(value)).filter(Boolean))];
}
function explicitOwner(evidence) {
  const values = [];
  for (const source of evidence.sources) {
    values.push(...recordOwners(source.record));
  }
  for (const match of evidence.account.notes.matchAll(/(?:^|\n)\s*(?:owner|assigned to|assignee)\s*:\s*([^\n;]+)/gi)) values.push(ownerId(match[1]));
  const resolved = [...new Set(values.filter(Boolean))];
  return { id: resolved.length === 1 ? resolved[0] : null, conflict: resolved.length > 1 };
}
function linkedPlayPlans(evidence, owner) {
  if (!owner) return [];
  return evidence.sources.filter(s => s.applicability === 'exact_person' && recordOwners(s.record).length === 1
    && recordOwners(s.record)[0] === owner && text(s.record.play)).map(s => ({
    source_record_id: s.id, source_ref: s.source_ref, source_document: s.record.source_document || null,
    source_line: s.record.source_line || null, source_sha256: s.record.source_sha256 || null,
    owner_id: owner, assignment_status: s.record.assignment_status || 'recorded', play: text(s.record.play),
    channel: s.record.channel || null, next_action: s.record.next_action || null,
    workflow_evidence: s.record.workflow_evidence || null, workflow_question: s.record.workflow_question || null,
    workflow_urls: Array.isArray(s.record.workflow_urls) ? s.record.workflow_urls : [],
    gmail_status: s.record.gmail_status || null, attio_status: s.record.attio_status || null, linkedin_status: s.record.linkedin_status || null,
    source_current_verification_required: s.record.source_current_verification_required !== false,
  }));
}
function describe(evidence, registry) {
  const sourceText = evidence.sources.map(s => stable(s.record)).join(' ');
  const signalText = evidence.signals.map(s => `${s.kind} ${s.label} ${s.detail}`).join(' ');
  const context = `${evidence.account.notes} ${sourceText} ${signalText}`;
  const explicit = explicitOwner(evidence);
  let owner = 'alex-newiger', rationale = 'Alex owns commercial triage; no explicit specialist play assignment is present.';
  if (explicit.id) { owner = explicit.id; rationale = 'Explicit owner assignment in a linked native record.'; }
  else if (/\b(candidate outreach|candidate sourcing|recruiting play|talent sourcing|recruiting pipeline|hiring pipeline)\b/i.test(context)) {
    owner = 'katherine-talent'; rationale = 'Suggested recruiting/talent preparation lane from explicit play context; destination acceptance is not confirmed.';
  } else if (/\b(event invitation|dinner invit(?:e|ation)|network introduction|event promotion|poker night|founder dinner|social amplification)\b/i.test(context)) {
    owner = 'scott-n'; rationale = 'Suggested network/events preparation lane from explicit play context; destination acceptance is not confirmed.';
  }
  const plans = linkedPlayPlans(evidence, explicit.id);
  const recordedPlays = [...new Set(plans.map(plan => plan.play))];
  const playConflict = recordedPlays.length > 1;
  const proposedPlan = plans.length > 0 && !playConflict && plans.every(plan => plan.assignment_status === 'proposed');
  const communityPlay = recordedPlays.some(play => /\bcommunity event\b/i.test(play));
  const cancelledHalo = communityPlay && recordedPlays.some(play => /\bHalo\b.*\bcancelled\b|\bcancelled\b.*\bHalo\b/i.test(play));
  if (plans.length) rationale = `${proposedPlan ? 'Proposed' : 'Recorded'} exact-person owner/play assignment from a linked source; not an accepted dispatch or permission to send.`;
  const byteport = evidence.sources.some(s => s.brand === 'byteport' && s.status !== 'held') || /\bbyteport\b/i.test(evidence.account.notes);
  const movement = /\b(data (?:transfer|movement|migration|replication|ingestion)|file (?:transfer|delivery)|large[- ]file|petabyte|terabyte|bulk (?:upload|download)|media (?:transfer|workflow)|dataset (?:transfer|replication))\b/i;
  const techOnly = s => /technology[_ ]mention|technographic|tech_stack/i.test(s.kind) || /\bmentioned\b/i.test(s.label);
  const movementSignals = evidence.signals.filter(s => movement.test(`${s.label} ${s.detail}`) && !techOnly(s) && s.confidence >= 60 && (s.url || s.source) && !/^(system|template|fixture)$/i.test(s.source));
  const movementQuotes = evidence.quotes.filter(q => movement.test(q.quote) && q.url);
  const freshMovement = movementSignals.some(s => s.freshness === 'fresh') || movementQuotes.some(q => q.freshness === 'fresh');
  const movementObserved = movementSignals.length + movementQuotes.length > 0;
  const knownRelation = /\b(shared (?:work history|background|school)|former colleague|introduced by|met at|mutual (?:friend|connection)|existing relationship)\b/i.test(context)
    || evidence.sources.some(s => s.status !== 'held' && (/^(yes|true|available)$/i.test(text(s.record.warm_intro_available)) || Number(s.record.meeting_count) > 0));
  const sourceHypothesis = evidence.sources.some(s => s.status !== 'held' && movement.test([s.record.byteport_context, s.record.byteport_fit_context, s.record.account_brief].filter(Boolean).join(' ')));
  const stale = evidence.signals.some(s => s.freshness === 'stale') || evidence.quotes.some(q => q.freshness === 'stale');
  let priority = byteport ? 25 : 5;
  const reasons = [byteport ? 'Linked Byteport source; current qualification still required.' : 'Legacy or unqualified scope; needs Byteport-fit review.'];
  if (movementObserved) { priority += 30; reasons.push('A source describes a data-movement workflow; not a verified buying intent.'); }
  if (freshMovement) { priority += 20; reasons.push('Workflow evidence is dated within 30 days.'); }
  if (knownRelation) { priority += 10; reasons.push('A recorded relationship can support a relevant introduction; verify it before use.'); }
  if (sourceHypothesis && !movementObserved) { priority += 5; reasons.push('The Byteport source contains a data-workflow hypothesis to verify, not established pain.'); }
  if (proposedPlan) { priority += 20; reasons.push('An exact linked person has an existing proposed owner/play plan ready for local preparation, not outreach.'); }
  if (evidence.contacts.some(c => c.email || c.linkedin || c.phone)) priority += 5;
  if (!evidence.contacts.length) reasons.push('No named contact is linked.');
  if (stale && !freshMovement) reasons.push('Historical evidence must be refreshed before outreach.');
  const suppressed = evidence.account.do_not_contact || evidence.account.blocked || evidence.suppressed_contact || evidence.suppressed_source;
  const blockers = [];
  if (suppressed) blockers.push('suppressed_do_not_contact_or_blocked');
  if (evidence.suppressed_source) blockers.push('source_suppression_present');
  if (evidence.held_sources.length) blockers.push('linked_source_records_held_for_review');
  if (evidence.held_sources.some(s => s.applicability === 'account_intake_only')) blockers.push('account_person_intake_identity_unresolved');
  if (explicit.conflict) blockers.push('conflicting_explicit_owner_assignments');
  if (playConflict) blockers.push('conflicting_recorded_play_assignments');
  if (plans.length) blockers.push('source_play_current_verification_required', 'proposed_assignment_not_accepted_dispatch');
  if (communityPlay) blockers.push('active_event_and_capacity_unverified', 'historical_event_participation_not_current_intent');
  if (cancelledHalo) blockers.push('cancelled_halo_event_do_not_invite');
  if (!byteport) blockers.push('byteport_scope_unverified');
  if (!movementObserved && !communityPlay) blockers.push('data_movement_workflow_unverified');
  if (!freshMovement) blockers.push('current_source_research_required');
  if (!evidence.contacts.length) blockers.push('named_contact_required');
  blockers.push('prior_contact_and_channel_eligibility_required', 'outbound_approval_required', 'execution_route_not_admitted');
  if (owner !== 'alex-newiger') blockers.push('specialist_destination_acceptance_unverified');
  const stage = suppressed ? 'suppressed' : !evidence.contacts.length ? 'account_research_preparation' : !byteport ? 'legacy_scope_review' : plans.length || movementObserved ? 'play_preparation' : 'qualification_preparation';
  const play = recordedPlays.length === 1 ? recordedPlays[0] : playConflict ? 'conflicting_recorded_plays_require_review'
    : owner === 'katherine-talent' ? 'talent_research' : owner === 'scott-n' ? 'network_events_research' : owner === 'john-bacchi' ? 'explicit_gradient_network_research' : 'byteport_workflow_research';
  const sourceNextActions = [...new Set(plans.map(plan => text(plan.next_action)).filter(Boolean))];
  const next = suppressed ? 'Do not contact. Review the recorded restriction before any further action.'
    : playConflict ? 'Resolve the conflicting recorded plays before preparing an owner-specific action.'
    : communityPlay ? `Verify an active future community event and current capacity before preparing any invitation.${cancelledHalo ? ' Do not invite to the cancelled Halo event.' : ''}${sourceNextActions.length ? ` Source next step: ${sourceNextActions.join(' ')}` : ''}`
    : plans.length && sourceNextActions.length ? `Preparation only: ${sourceNextActions.join(' ')}`
    : !byteport ? 'Confirm Byteport relevance and a specific data-movement workflow before enriching or proposing outreach.'
    : !evidence.contacts.length ? 'Identify a relevant data-workflow owner and attach a dated, attributable source.'
    : !freshMovement ? 'Research the actual data-movement workflow and record a current source; technology presence alone is not pain.'
    : 'Verify prior contact, the workflow bottleneck, and the appropriate channel; prepare a useful recipient-specific play for review.';
  return { owner_id: owner, owner_label: registry[owner].display_name, owner_lane: registry[owner].lane,
    assignment_status: proposedPlan ? 'proposed' : explicit.conflict ? 'conflict' : explicit.id ? 'recorded_preparation_assignment' : 'suggested',
    play_lane: communityPlay ? 'community-and-events' : /media-upload qualification/i.test(play) ? 'media-workflow-qualification' : registry[owner].lane,
    source_play_plans: plans, source_next_actions: sourceNextActions,
    assignment_rationale: rationale, play, stage, priority: suppressed ? 0 : Math.min(priority, 100), priority_reasons: reasons,
    next_action: next, blockers, suppression: suppressed || explicit.conflict || playConflict, byteport_scope: byteport, data_scope: byteport ? 'byteport' : 'legacy',
    qualification: { data_movement_observed: movementObserved, current_workflow_evidence: freshMovement, verified_pain: false, outreach_eligible: false,
      buyer_intent_verified: false, ...(communityPlay ? { active_event_verified: false, event_capacity_verified: false, halo_invitations_allowed: false } : {}) } };
}

export function reconcilePipeline({ preparationRouting = {} } = {}) {
  const routing = routingPolicy(preparationRouting);
  initializePipeline();
  const db = getDb(), started = nowIso(), clock = Date.parse(started), registry = ownerRegistry();
  const seen = new Set();
  let created = 0, changed = 0, unchanged = 0, retired = 0;
  const columns = ['id', 'account_id', 'contact_id', 'canonical_person_id', 'contact_ids_json', 'account_name', 'person_name',
    'owner_id', 'owner_label', 'owner_lane', 'assignment_rationale', 'play', 'stage', 'data_scope', 'priority', 'priority_reasons_json',
    'next_action', 'blockers_json', 'source_refs_json', 'input_fingerprint', 'evidence_json', 'status', 'execution_state',
    'business_completion_confirmed', 'due_date', 'current', 'artifact_id', 'created_at', 'updated_at', 'prepared_at'];
  const upsert = db.prepare(`INSERT INTO gtm_pipeline_jobs (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})
    ON CONFLICT(id) DO UPDATE SET ${columns.filter(c => !['id', 'created_at'].includes(c)).map(c => `${c}=excluded.${c}`).join(',')}`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const data = snapshot();
    const previous = new Map(db.prepare('SELECT * FROM gtm_pipeline_jobs').all().map(row => [row.id, row]));
    const pending = Object.fromEntries(Object.keys(registry).map(id => [id, 0]));
    for (const row of previous.values()) if (row.current && row.status === 'pending' && own(pending, row.owner_id)) pending[row.owner_id]++;
    for (const account of data.accounts) {
      const groups = data.peopleByAccount.get(account.id) || [null];
      for (const person of groups) {
        const evidence = evidenceFor(account, person, data, clock);
        const id = `gtm-prep-${hash([POLICY, account.id, person?.canonical_id || 'account-gap']).slice(0, 24)}`;
        const old = previous.get(id), priorInput = parse(old?.evidence_json, {});
        // Pin stable preparations so polling or draining queues cannot churn owners
        // or reopen completed local preparation. Reconsider when evidence changes.
        const stableEvidence = old?.current === 1 && stable(semanticInput(priorInput.evidence)) === stable(semanticInput(evidence));
        const stablePolicy = stable(priorInput.description?.preparation_routing?.policy) === stable(routing);
        const reuse = stableEvidence && (old.status !== 'pending' || stablePolicy || priorInput.description?.assignment_status !== 'suggested');
        if (!reuse && old?.current && old.status === 'pending' && own(pending, old.owner_id)) pending[old.owner_id]--;
        const description = reuse ? priorInput.description : routePreparation(describe(evidence, registry), evidence, pending, registry, routing);
        seen.add(id);
        // Semantic source content/freshness, not mutable updated_at, determines
        // a new preparation revision. Repeated polling cannot reopen work.
        const input = { policy: POLICY, evidence, description };
        const fingerprint = hash(semanticInput(input));
        if (old?.input_fingerprint === fingerprint && old.current === 1) {
          if (!reuse && old.status === 'pending') pending[old.owner_id]++;
          unchanged++; continue;
        }
        const sourceRefs = [ { table: 'accounts', id: account.id }, ...evidence.contacts.map(c => ({ table: 'contacts', id: c.id })),
          ...evidence.signals.map(s => ({ table: 'signals', id: s.id, source: s.source, url: s.url, observed_at: s.observed_at })),
          ...evidence.quotes.map(q => ({ table: 'research_quotes', id: q.id, url: q.url, source_date: q.source_date })),
          ...[...evidence.sources, ...evidence.held_sources].map(s => ({ table: 'gtm_source_records', id: s.id, manifest_id: s.manifest_id, source_id: s.source_id, source_ref: s.source_ref, status: s.status, applicability: s.applicability })) ];
        const priorArtifact = db.prepare('SELECT id,created_at FROM gtm_pipeline_artifacts WHERE job_id=? AND input_fingerprint=?').get(id, fingerprint);
        const row = { id, account_id: account.id, contact_id: person?.rows[0].id || null, canonical_person_id: person?.canonical_id || null,
          contact_ids_json: stable(evidence.contacts.map(c => c.id)), account_name: account.name, person_name: person?.rows.find(c => c.name)?.name || '',
          ...description, priority_reasons_json: stable(description.priority_reasons), blockers_json: stable(description.blockers),
          source_refs_json: stable(sourceRefs), input_fingerprint: fingerprint, evidence_json: stable(input),
          status: description.suppression ? 'held' : priorArtifact ? 'prepared' : 'pending', execution_state: 'held', business_completion_confirmed: 0,
          due_date: old?.due_date || '', current: 1, artifact_id: priorArtifact?.id || null,
          created_at: old?.created_at || started, updated_at: started, prepared_at: priorArtifact?.created_at || null };
        upsert.run(...columns.map(column => row[column]));
        if (!reuse && row.status === 'pending') pending[row.owner_id]++;
        if (old) changed++; else created++;
      }
    }
    for (const [id, old] of previous) if (!seen.has(id) && old.current) {
      const blockers = [...new Set([...parse(old.blockers_json, []), 'source_identity_superseded_or_removed'])];
      db.prepare("UPDATE gtm_pipeline_jobs SET current=0,status='held',blockers_json=?,updated_at=? WHERE id=?").run(stable(blockers), started, id);
      retired++;
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { created, changed, unchanged, retired, total: seen.size, generated_at: started, external_actions: 0, provider_mutations: 0 };
}

function hydrateJob(row) {
  if (!row) return null;
  const { contact_ids_json, priority_reasons_json, blockers_json, source_refs_json, evidence_json, ...rest } = row;
  const description = parse(evidence_json, {})?.description || {};
  return { ...rest, current: !!row.current, business_completion_confirmed: false,
    assignment_status: description.assignment_status || 'suggested', play_lane: description.play_lane || row.owner_lane,
    preparation_routing: description.preparation_routing || null,
    contact_ids: parse(contact_ids_json, []), priority_reasons: parse(priority_reasons_json, []),
    blockers: parse(blockers_json, []), source_refs: parse(source_refs_json, []) };
}
export function listPipelineJobs({ owner, status, scope, limit = 50, offset = 0 } = {}) {
  initializePipeline();
  limit = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(500, Math.floor(Number(limit) || 50))) : 50;
  offset = Number.isFinite(Number(offset)) ? Math.max(0, Math.floor(Number(offset) || 0)) : 0;
  const where = ['current=1'], args = [];
  if (owner) { where.push('owner_id=?'); args.push(String(owner)); }
  if (status) { where.push('status=?'); args.push(String(status)); }
  if (scope) { where.push('data_scope=?'); args.push(String(scope)); }
  const condition = where.join(' AND '), db = getDb();
  const total = db.prepare(`SELECT count(*) AS n FROM gtm_pipeline_jobs WHERE ${condition}`).get(...args).n;
  const rows = db.prepare(`SELECT * FROM gtm_pipeline_jobs WHERE ${condition} ORDER BY CASE data_scope WHEN 'byteport' THEN 0 ELSE 1 END,priority DESC,due_date,id LIMIT ? OFFSET ?`).all(...args, limit, offset).map(hydrateJob);
  return { rows, total, limit, offset };
}
export function getPipelineJob(id) {
  initializePipeline();
  const db = getDb(), row = db.prepare('SELECT * FROM gtm_pipeline_jobs WHERE id=?').get(String(id));
  if (!row) return null;
  const artifact = row.artifact_id ? db.prepare('SELECT * FROM gtm_pipeline_artifacts WHERE id=?').get(row.artifact_id) : null;
  const history = db.prepare('SELECT id,input_fingerprint,artifact_sha256,created_at FROM gtm_pipeline_artifacts WHERE job_id=? ORDER BY created_at,id').all(row.id);
  const receipt = artifact ? db.prepare('SELECT * FROM gtm_pipeline_receipts WHERE artifact_id=?').get(artifact.id) : null;
  const artifactIntegrity = artifact ? createHash('sha256').update(artifact.artifact_json).digest('hex') === artifact.artifact_sha256 : null;
  return { ...hydrateJob(row), evidence: parse(row.evidence_json, {}), artifact: artifact ? parse(artifact.artifact_json, {}) : null,
    artifact_sha256: artifact?.artifact_sha256 || null, artifact_integrity_verified: artifactIntegrity,
    receipt: receipt ? { ...receipt, business_completion_confirmed: false } : null, artifact_history: history };
}

export function runPreparationBatch({ limit = 100 } = {}) {
  initializePipeline();
  limit = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(500, Math.floor(Number(limit) || 100))) : 100;
  const db = getDb(), started = nowIso(), completed = [];
  let batchReceipt = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const rows = db.prepare("SELECT * FROM gtm_pipeline_jobs WHERE current=1 AND status='pending' ORDER BY CASE data_scope WHEN 'byteport' THEN 0 ELSE 1 END,priority DESC,due_date,id LIMIT ?").all(limit);
    for (const row of rows) {
      const input = parse(row.evidence_json, {}), job = hydrateJob(row);
      const packet = { schema_version: 'byteport.gtm-preparation-artifact.v1', policy: POLICY,
        job_id: row.id, input_fingerprint: row.input_fingerprint, owner_id: row.owner_id,
        assignment_status: input.description.assignment_status || job.assignment_status, play_lane: input.description.play_lane || job.play_lane,
        source_play_plans: input.description.source_play_plans || [], source_next_actions: input.description.source_next_actions || [],
        assignment_rationale: row.assignment_rationale, account: input.evidence.account, contacts: input.evidence.contacts,
        play: row.play, stage: row.stage, priority: row.priority, priority_reasons: job.priority_reasons,
        evidence: { signals: input.evidence.signals, quotes: input.evidence.quotes, source_records: input.evidence.sources,
          held_source_records: input.evidence.held_sources },
        source_refs: job.source_refs, qualification: input.description.qualification,
        next_action: row.next_action, blockers: job.blockers,
        next_steps: [...((input.description.source_play_plans || []).some(plan => /\bcommunity event\b/i.test(plan.play))
          ? ['Verify an active future event and current capacity; never invite to the cancelled Halo event.', 'Confirm the person fits the future community event audience using attributable sources.']
          : ['Verify current Byteport workflow relevance using attributable sources.']),
          'Confirm identity, prior contact and channel eligibility.',
          'Prepare the owner-specific useful play; obtain required outreach approval.', 'Dispatch only through an admitted exact-owner route; require a native business receipt.'],
        execution: { engine: 'local-deterministic', model: null, execution_state: 'held', dispatch_created: false },
        completion_scope: 'preparation_only', business_completion_confirmed: false, external_actions: 0, provider_mutations: 0, spend: 0 };
      const artifactHash = hash(packet), artifactId = `gtm-artifact-${artifactHash.slice(0, 24)}`;
      db.prepare('INSERT OR IGNORE INTO gtm_pipeline_artifacts(id,job_id,input_fingerprint,artifact_json,artifact_sha256,created_at) VALUES(?,?,?,?,?,?)')
        .run(artifactId, row.id, row.input_fingerprint, stable(packet), artifactHash, started);
      const receiptId = `gtm-receipt-${hash([artifactId, row.input_fingerprint]).slice(0, 24)}`;
      db.prepare("INSERT OR IGNORE INTO gtm_pipeline_receipts(id,job_id,artifact_id,input_fingerprint,artifact_sha256,status,completion_scope,business_completion_confirmed,accepted_at) VALUES(?,?,?,?,?,'accepted','preparation_only',0,?)")
        .run(receiptId, row.id, artifactId, row.input_fingerprint, artifactHash, started);
      db.prepare("UPDATE gtm_pipeline_jobs SET status='prepared',artifact_id=?,prepared_at=?,updated_at=?,due_date=? WHERE id=? AND input_fingerprint=? AND status='pending'")
        .run(artifactId, started, started, started.slice(0, 10), row.id, row.input_fingerprint);
      completed.push({ ...job, status: 'prepared', artifact_id: artifactId, artifact_sha256: artifactHash,
        receipt_id: receiptId, prepared_at: started, due_date: started.slice(0, 10), completion_scope: 'preparation_only', business_completion_confirmed: false });
    }
    if (completed.length) {
      const id = `gtm-batch-${hash(completed.map(job => [job.id, job.input_fingerprint])).slice(0, 24)}`;
      batchReceipt = { id, started_at: started, completed_at: nowIso(), status: 'accepted', job_ids: completed.map(job => job.id),
        artifacts: completed.map(job => ({ job_id: job.id, artifact_id: job.artifact_id, artifact_sha256: job.artifact_sha256, receipt_id: job.receipt_id })),
        completion_scope: 'preparation_only', business_completion_confirmed: false, external_actions: 0, provider_mutations: 0, spend: 0 };
      db.prepare('INSERT OR IGNORE INTO gtm_pipeline_batches(id,receipt_json,started_at,completed_at) VALUES(?,?,?,?)').run(id, stable(batchReceipt), started, batchReceipt.completed_at);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  const remaining = db.prepare("SELECT count(*) AS n FROM gtm_pipeline_jobs WHERE current=1 AND status='pending'").get().n;
  return { jobs: completed, receipt: batchReceipt, processed: completed.length, prepared: completed.length, remaining,
    started_at: started, completed_at: nowIso(), completion_scope: 'preparation_only', business_completion_confirmed: false,
    external_actions: 0, provider_mutations: 0, spend: 0 };
}

export function pipelineSummary() {
  initializePipeline();
  const db = getDb(), data = snapshot(), registry = ownerRegistry(), generated = nowIso();
  const count = sql => db.prepare(sql).get().n;
  const byStatus = { pending: 0, prepared: 0, held: 0 };
  const linkedByteportSources = data.sources.filter(s => s.brand === 'byteport' && ['matched', 'inserted'].includes(s.status)
    && (s.record_type !== 'person' || s.contact_id));
  const byteportAccounts = new Set(linkedByteportSources.map(s => s.account_id));
  const byteportContacts = new Set(linkedByteportSources.filter(s => s.record_type === 'person' && s.contact_id).map(s => s.contact_id));
  const byteportPeople = new Set(data.people.groups.filter(g => g.rows.some(c => byteportContacts.has(c.id))).map(g => g.canonical_id));
  for (const row of db.prepare('SELECT status,count(*) AS n FROM gtm_pipeline_jobs WHERE current=1 GROUP BY status').all()) byStatus[row.status] = row.n;
  const owners = Object.entries(registry).map(([id, owner]) => {
    const rows = db.prepare('SELECT status,count(*) AS n FROM gtm_pipeline_jobs WHERE current=1 AND owner_id=? GROUP BY status').all(id);
    const counts = Object.fromEntries(rows.map(r => [r.status, r.n]));
    return { id, label: owner.display_name, lane: owner.lane, total: rows.reduce((sum, r) => sum + r.n, 0),
      pending: counts.pending || 0, prepared: counts.prepared || 0, held: counts.held || 0,
      execution_held: rows.reduce((sum, r) => sum + r.n, 0), assignment_scope: 'preparation_lane_not_accepted_dispatch' };
  });
  return { generated_at: generated, policy: POLICY,
    contact_coverage: buildContactCoverage({ ...data, sourceAvailable: Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gtm_source_records'").get()) }, generated),
    metrics: { accounts: data.accounts.length, byteport_accounts: byteportAccounts.size, byteport_people: byteportPeople.size,
      contact_rows: data.contacts.length, unique_people: data.people.unique,
      duplicate_contact_rows: data.contacts.length - data.people.unique, signals: data.signals.length,
      signal_observations: data.signals.filter(s => s.kind !== 'missing_data').length,
      missing_data_signals: data.signals.filter(s => s.kind === 'missing_data').length,
      fresh_signals: data.signals.filter(s => s.kind !== 'missing_data' && freshness(s.detected_at, Date.parse(generated)) === 'fresh').length,
      legacy_open_tasks: count("SELECT count(*) AS n FROM tasks WHERE status='open'"), call_queue: count('SELECT count(*) AS n FROM call_queue'),
      accounts_without_contacts: data.accounts.filter(a => !data.peopleByAccount.has(a.id)).length }, owners,
    jobs: { total: Object.values(byStatus).reduce((a, b) => a + b, 0), by_status: byStatus,
      dispatched: 0, business_completed: 0, completion_scope: 'preparation_only', execution_state: 'held',
      next_batch_capacity: Math.min(100, byStatus.pending), batch_limit: 100,
      due_date_meaning: 'Local preparation date when processed; blank means backlog, not a business deadline.' },
    coverage: [ { source: 'existing_engine_database', status: 'counted', accounts: data.accounts.length, contact_rows: data.contacts.length,
      scope: 'Mixed historical records; not all qualified Byteport targets.' },
    { source: 'identity_reconciliation', status: 'non_destructive', method: 'Matching personal email or LinkedIn with no conflicting names; generic inboxes excluded.' },
    { source: 'execution', status: 'held', reason: 'Preparation is automatic; business execution requires an admitted owner route, eligibility and applicable approval.' } ],
    latest_receipts: db.prepare('SELECT * FROM gtm_pipeline_receipts ORDER BY accepted_at DESC,id DESC LIMIT 20').all().map(r => ({ ...r, business_completion_confirmed: false })),
    latest_batches: db.prepare('SELECT receipt_json FROM gtm_pipeline_batches ORDER BY completed_at DESC,id DESC LIMIT 20').all().map(r => parse(r.receipt_json, {})),
    counts_note: 'Accounts, raw contact rows, unique people, source observations, research gaps and execution jobs are different populations.' };
}
