// Pre-account review is separate from commercial admission. No contacts or brands are changed.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
export const REVIEW_DIRECTORY = path.join(os.homedir(), 'gtm-command-center/data/source-evidence');
const normalize = value => String(value || '').trim().toLowerCase().replace(/^www\./, '');
export function planSourceReview(report, accounts, { auditPath, previous = null, now = new Date().toISOString() } = {}) {
  const byDomain = new Map();
  for (const account of accounts) { const key = normalize(account.domain); if (!byDomain.has(key)) byDomain.set(key, []); byDomain.get(key).push(account); }
  const prior = new Map((previous?.entries || []).map(entry => [entry.entity_id, entry]));
  const entries = (report.entities || []).filter(entity => entity.brand !== 'byteport').map(entity => {
    const old = prior.get(entity.source_entity_id), domain = normalize(entity.domain);
    const candidates = domain ? byDomain.get(domain) || [] : [];
    const match = candidates.length === 1 && !candidates[0].do_not_contact && candidates[0].status !== 'blocked' && candidates[0].band !== 'blocked' ? candidates[0] : null;
    const restricted = old?.state === 'restricted' || entity.source_decision_reasons.some(reason => /suppression|customer/.test(reason));
    const state = restricted ? 'restricted' : old?.state === 'disqualified_with_evidence' ? old.state : match ? 'account_research_queued' : ['identity_evidence_collected', 'disqualified_with_evidence', 'awaiting_verified_local_intake'].includes(old?.state) ? old.state : 'identity_pending';
    return { entity_id: entity.source_entity_id, original_brand: entity.brand, company: entity.company, supplied_domain: domain,
      state, account_id: restricted ? null : match?.id || null, source_reasons: entity.source_decision_reasons, audit_path: auditPath,
      provider_identifiers: entity.provider_identifiers, evidence_history: old?.evidence_history || [], identity_evidence: old?.identity_evidence || null,
      review_decision_ids: old?.review_decision_ids || [], last_review_at: old?.last_review_at || null, next_review_at: old?.next_review_at || null, review_state: old?.review_state || null,
      last_attempt_at: old?.last_attempt_at || null, next_attempt_at: old?.next_attempt_at || null,
      outbound_ready: false, qualified: false };
  });
  return { schema_version: 'byteport.amplemarket-source-review.v1', updated_at: now, audit_path: auditPath, entries, external_actions: 0, provider_mutations: 0 };
}
export function reviewSummary(queue) {
  const states = {}, accountIds = new Set();
  for (const entry of queue.entries) { states[entry.state] = (states[entry.state] || 0) + 1; if (entry.account_id) accountIds.add(entry.account_id); }
  return { schema_version: 'byteport.source-review-summary.v1', updated_at: queue.updated_at, entities: queue.entries.length,
    states, matched_existing_accounts: accountIds.size, audit_path: queue.audit_path, qualified: 0, outbound_ready: false,
    completion_scope: 'identity_and_public_research_only', external_actions: 0, provider_mutations: 0 };
}
export function loadSourceReview(directory = REVIEW_DIRECTORY) {
  try { return JSON.parse(fs.readFileSync(path.join(directory, 'amplemarket-source-review.json'), 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
export function saveSourceReview(queue, directory = REVIEW_DIRECTORY) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const [name, value] of [['amplemarket-source-review.json', queue], ['amplemarket-source-review-summary.json', reviewSummary(queue)]]) {
    const filename = path.join(directory, name);
    if (fs.existsSync(filename)) execFileSync('python3', ['/Users/alex-byteport/.codex/scripts/codex_snapshot.py', 'create', filename, '--label', 'before-source-review-update'], { stdio: 'pipe' });
    const content = JSON.stringify(value) + '\n', temp = `${filename}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, content, { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, filename);
    if (fs.readFileSync(filename, 'utf8') !== content) throw new Error('Source-review readback mismatch');
  }
  return reviewSummary(queue);
}
export function sourceReviewSummary(directory = REVIEW_DIRECTORY) {
  try { const value = JSON.parse(fs.readFileSync(path.join(directory, 'amplemarket-source-review-summary.json'), 'utf8')); return { ...value, queue_path: path.join(directory, 'amplemarket-source-review.json') }; }
  catch { return { state: 'not_initialized', outbound_ready: false }; }
}
let cached = { stamp: null, byAccount: new Map() };
export function sourceReviewReferences(accountId, directory = REVIEW_DIRECTORY) {
  const filename = path.join(directory, 'amplemarket-source-review.json');
  let stamp; try { const stat = fs.statSync(filename); stamp = `${filename}:${stat.mtimeMs}:${stat.size}`; } catch { return []; }
  if (cached.stamp !== stamp) {
    const queue = loadSourceReview(directory), byAccount = new Map();
    for (const entry of queue.entries) if (entry.state === 'account_research_queued' && entry.account_id) {
      if (!byAccount.has(entry.account_id)) byAccount.set(entry.account_id, []); byAccount.get(entry.account_id).push(entry.entity_id);
    }
    cached = { stamp, byAccount, auditPath: queue.audit_path };
  }
  const ids = cached.byAccount.get(accountId);
  return ids ? [{ source_record_id: `amplemarket-source-review-account-${accountId}`, source_ref: cached.auditPath,
    source_entity_ids: ids, original_brand: 'unknown_or_non_byteport', source_review_only: true,
    byteport_preparation_scope: false, qualification: 'unknown_brand_requires_public_research', owner_id: null }] : [];
}
export async function runIdentityReviewPass(queue, { limit = 3, now = new Date().toISOString(), collect } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error('Identity pass limit must be 1-25');
  const collector = collect || (await import('./research/sourceIdentityEvidence.js')).collectSourceIdentityEvidence;
  const selected = queue.entries.filter(entry => entry.state === 'identity_pending' && entry.supplied_domain && (!entry.next_attempt_at || entry.next_attempt_at <= now)).slice(0, limit);
  const results = [];
  for (const entry of selected) {
    let evidence;
    try { evidence = await collector({ account: { name: entry.company, domain: entry.supplied_domain }, maxPages: 1 }); }
    catch (error) { evidence = { state: 'held', errors: [{ reason: String(error.message).slice(0, 200) }], sources: [] }; }
    entry.last_attempt_at = now; entry.next_attempt_at = new Date(Date.parse(now) + 86400000).toISOString();
    entry.identity_evidence = evidence;
    if (evidence.state === 'ready' && evidence.sources?.length) entry.state = 'identity_evidence_collected';
    results.push({ entity_id: entry.entity_id, state: entry.state, source_count: evidence.sources?.length || 0, qualified: false });
  }
  queue.updated_at = now;
  return { attempted: results.length, results, completion_scope: 'public_identity_evidence_only', qualified: 0, external_actions: 0, provider_mutations: 0 };
}
