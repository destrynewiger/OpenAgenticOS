// Local research decisions require evidence and never manufacture admission or send authority.
import { createHash } from 'node:crypto';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const text = value => typeof value === 'string' && value.trim().length > 0;
function publicSource(source) {
  if (!source || !text(source.quote) || source.quote.length > 4000 || !validDate(source.observed_at)) return false;
  try { const url = new URL(source.url); return url.protocol === 'https:' && !url.username && !url.password && /\./.test(url.hostname) && !/(^|\.)(localhost|local|internal|invalid)$/.test(url.hostname); } catch { return false; }
}
export function applySourceReviewDecisions(queue, batch, { now = new Date().toISOString() } = {}) {
  if (!validDate(now) || batch?.schema_version !== 'byteport.source-review-decisions.v1' || !Array.isArray(batch.decisions) || batch.decisions.length < 1 || batch.decisions.length > 3) throw new Error('Require a bounded 1-3 decision batch');
  const next = structuredClone(queue), seen = new Set(), receipts = [], outcomes = [];
  for (const decision of batch.decisions) {
    if (!text(decision.entity_id) || seen.has(decision.entity_id)) throw new Error('Duplicate or missing entity'); seen.add(decision.entity_id);
    const entry = next.entries.find(row => row.entity_id === decision.entity_id);
    if (!entry || entry.state === 'restricted' || entry.outbound_ready !== false) throw new Error('Unknown or restricted review entity');
    if (!['continue_research', 'disqualified_with_evidence', 'ready_for_local_intake'].includes(decision.decision)
      || !text(decision.reason) || decision.reason.length > 4000 || decision.preserved_original_brand !== entry.original_brand
      || decision.external_actions !== 0 || decision.provider_mutations !== 0 || !Array.isArray(decision.sources)
      || !decision.sources.length || decision.sources.length > 10 || !decision.sources.every(publicSource)
      || decision.qualified === true || decision.admitted === true || decision.outbound_ready === true || decision.native_intake_receipt != null || decision.account_id != null || decision.inference_receipt != null) throw new Error('Invalid source-backed decision or unsupported admission claim');
    const id = `source-review-decision-${digest(decision)}`;
    if ((entry.review_decision_ids || []).includes(id)) { outcomes.push({entity_id:entry.entity_id,status:'unchanged',decision_id:id}); continue; }
    if (decision.decision === 'continue_research' && (!validDate(decision.next_review_at) || Date.parse(decision.next_review_at) <= Date.parse(now))) throw new Error('Continue research needs a future next_review_at');
    if (entry.state === 'disqualified_with_evidence') throw new Error('Cannot silently reopen recorded disqualification');
    const receipt = { schema_version: 'byteport.source-review-decision-receipt.v1', decision_id: id, recorded_at: now,
      decision, qualified: false, admitted: false, outbound_ready: false, external_actions: 0, provider_mutations: 0 };
    entry.review_decision_ids = [...(entry.review_decision_ids || []), id]; entry.last_review_at = now;
    entry.next_review_at = decision.decision === 'continue_research' ? decision.next_review_at : null;
    entry.review_state = decision.decision;
    if (decision.decision === 'disqualified_with_evidence') entry.state = 'disqualified_with_evidence';
    if (decision.decision === 'ready_for_local_intake') entry.state = 'awaiting_verified_local_intake';
    entry.qualified = false; entry.outbound_ready = false;
    receipts.push(receipt); outcomes.push({entity_id:entry.entity_id,status:'recorded',decision_id:id,admitted:false});
  }
  if (receipts.length) next.updated_at = now;
  return { queue: next, receipts, outcomes };
}
export function selectSourceReviews(queue, { limit = 3, now = new Date().toISOString() } = {}) {
  return queue.entries.filter(entry => entry.state === 'identity_evidence_collected' && (!entry.next_review_at || entry.next_review_at <= now))
    .sort((a,b) => (a.last_review_at || '').localeCompare(b.last_review_at || '') || a.entity_id.localeCompare(b.entity_id)).slice(0,limit);
}
