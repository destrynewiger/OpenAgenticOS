// Native capture adapter. Pure normalization; never calls a provider or invents ICP fit.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const clean = value => String(value ?? '').trim();
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm = value => clean(value).toLowerCase();
const yes = value => value === true || value === 1 || /^(true|yes|1)$/i.test(clean(value));
function linkedin(value) {
  try { const url = new URL(/^https?:\/\//i.test(clean(value)) ? value : `https://${value}`);
    return /^(www\.)?linkedin\.com$/i.test(url.hostname) && /^\/in\/[^/]+\/?$/.test(url.pathname)
      ? `https://www.linkedin.com${url.pathname.replace(/\/$/, '')}`.toLowerCase() : ''; } catch { return ''; }
}
function pages(value) { return Array.isArray(value) ? value : Array.isArray(value?.pages) ? value.pages : value ? [value] : []; }
function entries(capture, key, prefix) {
  return pages(capture).flatMap((page, pageIndex) => (page?.[key] || []).map((raw, index) => ({ raw, reference: `${prefix}#page=${pageIndex + 1}&row=${index + 1}` })));
}
function normalized(source) {
  const raw = source.raw;
  const person = raw.person || raw.contact || raw;
  const company = raw.company || raw.account || {};
  const skip = raw.enrollment_skip_status || raw.contact?.enrollment_skip_status || {};
  const sequences = raw.sequence ? [raw.sequence] : Array.isArray(raw.sequences) ? raw.sequences : source.kind === 'sequence' ? [source.metadata] : [];
  const memberStatus = source.kind === 'sequence' ? norm(raw.status).replace(/[ -]+/g, '_') : '';
  const terminalStatuses = new Set(['completed', 'removed', 'unsubscribed', 'spam_blocked', 'hard_bounced', 'email_unavailable', 'error']);
  const ongoingMember = ['active', 'paused'].includes(memberStatus);
  const parentOngoing = sequences.some(sequence => ['active', 'live', 'paused'].includes(norm(sequence.status)));
  const membershipConflict = ongoingMember || (!terminalStatuses.has(memberStatus) && parentOngoing);
  const restrictionStatus = ['unsubscribed', 'spam_blocked'].includes(memberStatus);
  const qualityStatus = ['hard_bounced', 'email_unavailable', 'error'].includes(memberStatus) ? memberStatus : null;
  const labels = [raw.brand, raw.program_tenant, raw.signal?.name, source.metadata?.name, ...(Array.isArray(raw.tags) ? raw.tags : []), ...sequences.map(s => s.name)].filter(v => typeof v === 'string');
  return {
    name: clean(person.name || raw.full_name || raw.name || [person.first_name, person.last_name].filter(Boolean).join(' ')), title: clean(person.title || raw.contact?.title || raw.title),
    email: norm(person.email || raw.email), linkedin_url: linkedin(person.linkedin_url || raw.linkedin_url || raw.linkedin || raw.data?.linkedin_public_url),
    company: clean(company.name || raw.company_name), domain: clean(company.domain || raw.company_domain),
    url: clean(company.website), provider_ids: { contact: raw.contact?.id || (source.kind === 'contacts' ? raw.id : null), person: raw.person?.id || raw.person_id || null, list_entry: source.kind === 'list' ? raw.id : null, sequence_lead: source.kind === 'sequence' ? raw.id : null, duo_lead: source.kind === 'duo' ? raw.id : null },
    signal: raw.signal || null, sequence: raw.sequence || (source.kind === 'sequence' ? source.metadata : null),
    account_stage: clean(raw.account_stage || raw.data?.account_stage || company.stage),
    byteport_evidence: labels.filter(label => /\bbyteport\b/i.test(label)),
    explicit_other_brand: !!(raw.brand && norm(raw.brand) !== 'byteport') || !!(raw.program_tenant && norm(raw.program_tenant) !== 'byteport'),
    sequence_member_status: memberStatus || null, contact_quality_hold: qualityStatus,
    prior_touch: yes(raw.contacted),
    suppressed: restrictionStatus || [raw.opted_out, raw.unsubscribed, raw.do_not_contact, raw.suppressed, raw.data?.opted_out, raw.data?.unsubscribed, raw.data?.do_not_contact, skip.email_in_exclusion_list, skip.domain_in_exclusion_list].some(yes),
    active_sequence_conflict: yes(skip.in_active_sequence) || raw.status === 'on_autopilot' || membershipConflict,
    recent_touch: yes(skip.recently_contacted), draft_sequence: yes(skip.in_draft_sequence) || sequences.some(s => s.status === 'draft'),
    raw_provenance: { source: source.reference, kind: source.kind, membership_metadata: source.metadata || null, native_record: raw }
  };
}

function paginatedScopeComplete(value, key) {
  const items = pages(value);
  if (!items.length) return false;
  const last = items.at(-1)?._pagination;
  if (!last || !Number.isInteger(last.total_pages) || !Number.isInteger(last.total_entries)) return false;
  const expectedPages = Math.max(1, last.total_pages);
  return items.length === expectedPages
    && new Set(items.map(item => item?._pagination?.page)).size === expectedPages
    && items.every((item, i) => item?._pagination?.page === i + 1 && item._pagination.total_pages === last.total_pages
      && item._pagination.total_entries === last.total_entries && Array.isArray(item[key]))
    && items.reduce((sum, item) => sum + item[key].length, 0) === last.total_entries;
}

export function prepareAmplemarketCapture(captures, { sourceRef = 'amplemarket-capture', observedAt = new Date().toISOString(), maxRows = 100000 } = {}) {
  if (!Number.isFinite(Date.parse(observedAt))) throw new Error('A valid observedAt is required.');
  const inventory = captures.inventory || {};
  const contacts = captures.contacts || inventory.contacts;
  const duo = captures.duo || { pending: inventory.duo_pending, on_autopilot: inventory.duo_autopilot };
  const sources = entries(contacts, 'contacts', `${sourceRef}/contacts`).map(s => ({ ...s, kind: 'contacts' }));
  for (const status of ['pending', 'on_autopilot']) sources.push(...entries(duo[status], 'duo_leads', `${sourceRef}/duo/${status}`).map(s => ({ ...s, kind: 'duo' })));
  for (const capture of captures.memberships || []) {
    if (!['list', 'sequence'].includes(capture.kind)) throw new Error('Unsupported membership capture kind');
    sources.push(...entries(capture, 'leads', `${sourceRef}/${capture.kind}-leads-${capture.source?.id || 'unknown'}`).map(s => ({ ...s, kind: capture.kind, metadata: capture.source })));
  }
  if (sources.length > maxRows) throw new Error(`Capture exceeds bounded limit ${maxRows}; no rows processed.`);
  const rows = sources.map(normalized);
  // Union exact native IDs or canonical email/profile identities. Conflicting identifiers
  // are held after grouping, so a duplicate cannot hide suppression or a name collision.
  const parents = rows.map((_, i) => i), identities = new Map();
  const find = i => parents[i] === i ? i : (parents[i] = find(parents[i]));
  rows.forEach((row, i) => {
    const keys = [row.email && `email:${row.email}`, row.linkedin_url && `linkedin:${row.linkedin_url}`,
      ...Object.entries(row.provider_ids).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`)].filter(Boolean);
    keys.forEach(key => { if (identities.has(key)) parents[find(i)] = find(identities.get(key)); else identities.set(key, i); });
  });
  const groups = new Map(); rows.forEach((row, i) => { const key = find(i); if (!groups.has(key)) groups.set(key, []); groups.get(key).push({ row, index: i }); });
  const decisions = [], accepted = [], entities = [];
  for (const members of groups.values()) {
    const groupRows = members.map(m => m.row);
    const values = key => [...new Set(groupRows.map(r => r[key]).filter(Boolean))];
    const representative = { ...groupRows[0] };
    for (const key of ['name', 'title', 'email', 'linkedin_url', 'company', 'domain', 'url']) representative[key] = values(key)[0] || '';
    const reasons = [];
    const brand = groupRows.some(r => r.explicit_other_brand) ? 'conflicting_or_non_byteport' : groupRows.some(r => r.byteport_evidence.length) ? 'byteport' : 'unknown';
    if (brand !== 'byteport') reasons.push('byteport_scope_not_evidenced');
    for (const key of ['name', 'email', 'linkedin_url', 'company', 'domain']) if (new Set(values(key).map(norm)).size > 1) reasons.push(`conflicting_${key}`);
    if (groupRows.some(r => /customer|client|closed[ _-]?won/i.test(r.account_stage))) reasons.push('existing_customer_account_stage');
    if (groupRows.some(r => r.suppressed)) reasons.push('source_suppression_present');
    if (groupRows.some(r => r.active_sequence_conflict)) reasons.push('active_amplemarket_sequence_requires_reconciliation');
    if (groupRows.some(r => r.prior_touch)) reasons.push('prior_touch_requires_conversation_reconciliation');
    for (const quality of [...new Set(groupRows.map(r => r.contact_quality_hold).filter(Boolean))]) reasons.push(`contact_quality_${quality}`);
    if (groupRows.some(r => r.recent_touch)) reasons.push('recent_touch_requires_conversation_reconciliation');
    if (!representative.name || !representative.title || !representative.company) reasons.push('missing_person_role_or_account_context');
    if (!representative.email && !representative.linkedin_url) reasons.push('missing_strong_person_identity');
    if (representative.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(representative.email)) reasons.push('invalid_email');
    if (!groupRows.some(r => r.signal || r.byteport_evidence.length)) reasons.push('missing_source_context');
    const entityId = `amplemarket-person-${hash({ email: representative.email, linkedin_url: representative.linkedin_url, ids: groupRows.flatMap(r => Object.entries(r.provider_ids).filter(([, value]) => value).map(([key, value]) => `${key}:${value}`)).sort() }).slice(0, 24)}`;
    const decision = reasons.length ? 'held' : 'candidate_for_research';
    const record = { ...representative, source_entity_id: entityId, brand, byteport_fit_verified: false, unqualified_intent: true,
      qualification_state: 'research_required', outreach_eligible: false, active_sequence_conflict: groupRows.some(r => r.active_sequence_conflict),
      suppressed: groupRows.some(r => r.suppressed), prior_touch: groupRows.some(r => r.prior_touch),
      recent_touch: groupRows.some(r => r.recent_touch), contact_quality_holds: [...new Set(groupRows.map(r => r.contact_quality_hold).filter(Boolean))],
      source_provenance: groupRows.map(r => r.raw_provenance),
      provider_identifiers: groupRows.map(r => r.provider_ids), signals: groupRows.map(r => r.signal).filter(Boolean),
      source_decision: decision, source_decision_reasons: reasons };
    entities.push(record);
    if (!reasons.length) accepted.push(record);
    for (const member of members) decisions.push({ source_row_index: member.index, entity_id: entityId, source_ref: member.row.raw_provenance.source,
      brand, decision, reasons, duplicate_of: members[0].index === member.index ? null : members[0].index, normalized: member.row });
  }
  decisions.sort((a, b) => a.source_row_index - b.source_row_index);
  const metadata = { lists: captures.lists || inventory.lists || null, sequences: captures.sequences || inventory.sequences || null };
  const membershipCoverage = {};
  for (const [kind, key] of [['list', 'lead_lists'], ['sequence', 'sequences']]) {
    const expected = entries(metadata[kind === 'list' ? 'lists' : 'sequences'], key, 'metadata').map(entry => entry.raw.id);
    const found = (captures.memberships || []).filter(capture => capture.kind === kind);
    const ids = new Set(found.map(capture => capture.source?.id));
    membershipCoverage[kind] = { expected_count: expected.length, captured_count: found.length, captured_lead_rows: sources.filter(source => source.kind === kind).length,
      missing_ids: expected.filter(id => !ids.has(id)), unexpected_ids: [...ids].filter(id => !expected.includes(id)),
      incomplete_ids: found.filter(capture => capture.complete !== true || capture.error).map(capture => capture.source?.id),
      metadata_complete: metadata[kind === 'list' ? 'lists' : 'sequences']?.complete === true };
  }
  const duoCompleteness = Object.fromEntries(['pending', 'on_autopilot'].map(status => [status, paginatedScopeComplete(duo[status], 'duo_leads')]));
  const contactsComplete = !!captures.contacts && contacts.complete === true && !contacts.cursor && !contacts.error;
  const membershipsComplete = Object.values(membershipCoverage).every(scope => scope.metadata_complete && !scope.missing_ids.length
    && !scope.incomplete_ids.length && !scope.unexpected_ids.length && scope.expected_count === scope.captured_count);
  const allCapturedScopesComplete = contactsComplete && Object.values(duoCompleteness).every(Boolean) && membershipsComplete;
  const report = { schema_version: 'byteport.amplemarket-capture-intake.v1', observed_at: observedAt,
    source_rows: rows.length, unique_entities: groups.size, candidate_entities: accepted.length,
    held_entities: groups.size - accepted.length, duplicate_source_rows: rows.length - groups.size,
    source_coverage: { contacts_full_capture_present: !!captures.contacts, duo_full_capture_present: !!captures.duo,
      contacts_complete: contactsComplete, duo_status_completeness: duoCompleteness, all_captured_scopes_complete: allCapturedScopesComplete,
      coverage_boundary: 'Captured owner/status inventory only; account-wide visibility and uncaptured owner populations remain unknown',
      contacts_capture_metadata: contacts ? Object.fromEntries(Object.entries(contacts).filter(([k]) => k !== 'pages' && k !== 'contacts')) : null,
      list_and_sequence_metadata_only: !(captures.memberships || []).length, membership_coverage: membershipCoverage, all_provider_leads_coverage_verified: false },
    metadata, entities, decisions, external_actions: 0, provider_mutations: 0 };
  return { report, inputs: [{ source_id: 'amplemarket_native_capture', source_kind: 'native_provider_capture', source_ref: sourceRef,
    fingerprint: hash({ rows: accepted, metadata }), observed_at: observedAt, record_type: 'person', rows: accepted,
    coverage: { captured_source_rows: rows.length, held_entities: report.held_entities, candidate_entities: accepted.length, qualification: 'unverified_research_candidates_only' } }] };
}


// Full evidence stays on disk; the intake API reads only this bounded summary.
export function persistAmplemarketIntakeAudit(report, { directory } = {}) {
  if (!directory || report.source_coverage?.all_captured_scopes_complete !== true) throw new Error('Complete capture and audit directory required');
  const content = JSON.stringify(report, null, 2) + '\n';
  const digest = crypto.createHash('sha256').update(content).digest('hex');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const auditPath = path.resolve(directory, `amplemarket-capture-${digest}.json`);
  if (!fs.existsSync(auditPath)) fs.writeFileSync(auditPath, content, { flag: 'wx', mode: 0o600 });
  if (fs.readFileSync(auditPath, 'utf8') !== content) throw new Error('Native intake audit readback mismatch');
  const categories = { non_byteport_quarantine: 0, restriction_or_customer_review: 0, conversation_reconciliation: 0, research_candidates: 0, other_research_holds: 0 };
  const heldReasons = {};
  for (const entity of report.entities || []) {
    const reasons = entity.source_decision_reasons || [];
    for (const reason of reasons) heldReasons[reason] = (heldReasons[reason] || 0) + 1;
    if (entity.brand !== 'byteport') categories.non_byteport_quarantine++;
    else if (reasons.some(reason => /suppression|customer/.test(reason))) categories.restriction_or_customer_review++;
    else if (reasons.some(reason => /sequence|touch/.test(reason))) categories.conversation_reconciliation++;
    else if (entity.source_decision === 'candidate_for_research') categories.research_candidates++;
    else categories.other_research_holds++;
  }
  const summary = { schema_version: 'byteport.amplemarket-intake-summary.v1', status: 'captured_local_intake_audit',
    observed_at: report.observed_at, source_rows: report.source_rows, unique_entities: report.unique_entities,
    candidate_entities: report.candidate_entities, held_entities: report.held_entities,
    categories, held_reasons: heldReasons, all_captured_scopes_complete: true,
    coverage_boundary: report.source_coverage.coverage_boundary, report_path: auditPath, report_sha256: digest,
    execution_state: 'review_and_research_only', outbound_ready: false, business_completion_confirmed: false,
    external_actions: 0, provider_mutations: 0 };
  const summaryPath = path.resolve(directory, 'amplemarket-intake-latest.json');
  if (fs.existsSync(summaryPath)) execFileSync('python3', ['/Users/alex-byteport/.codex/scripts/codex_snapshot.py', 'create', summaryPath, '--label', 'before-amplemarket-intake-summary'], { stdio: 'pipe' });
  const summaryContent = JSON.stringify(summary, null, 2) + '\n';
  const temp = `${summaryPath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, summaryContent, { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, summaryPath);
  if (fs.readFileSync(summaryPath, 'utf8') !== summaryContent) throw new Error('Intake summary readback mismatch');
  return summary;
}

export function readAmplemarketIntakeAudit({ directory } = {}) {
  try {
    const file = path.resolve(directory, 'amplemarket-intake-latest.json');
    if (fs.statSync(file).size > 65536) throw new Error('Intake summary exceeds bounded size');
    const summary = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (summary.schema_version !== 'byteport.amplemarket-intake-summary.v1' || !fs.existsSync(summary.report_path)
      || summary.outbound_ready !== false || summary.business_completion_confirmed !== false) throw new Error('Invalid intake summary');
    const publicKeys = ['schema_version', 'status', 'observed_at', 'source_rows', 'unique_entities', 'candidate_entities', 'held_entities',
      'categories', 'held_reasons', 'all_captured_scopes_complete', 'coverage_boundary', 'report_path', 'report_sha256',
      'execution_state', 'outbound_ready', 'business_completion_confirmed', 'external_actions', 'provider_mutations'];
    return Object.fromEntries(publicKeys.map(key => [key, summary[key]]));
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'not_captured' : 'held_invalid_audit', outbound_ready: false,
      business_completion_confirmed: false, external_actions: 0, provider_mutations: 0 };
  }
}
