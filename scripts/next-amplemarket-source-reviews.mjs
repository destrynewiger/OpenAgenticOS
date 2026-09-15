#!/usr/bin/env node
// Read-only bounded handoff to the hourly Codex research consumer.
import { selectSourceReviews } from '../src/sourceReviewDecisions.js';
import { loadSourceReview } from '../src/amplemarketSourceReview.js';
const limit = Number(process.argv[2] || 3);
if (!Number.isInteger(limit) || limit < 1 || limit > 3) throw new Error('Select 1-3 pre-account reviews');
const queue = loadSourceReview();
const entries = selectSourceReviews(queue || { entries: [] }, { limit }).map(entry => ({ entity_id: entry.entity_id, company: entry.company, supplied_domain: entry.supplied_domain,
    original_brand: entry.original_brand, audit_path: entry.audit_path, evidence: entry.identity_evidence,
    next_action: 'Verify public company identity and current data-movement workflow using first-party evidence. Title/meta is a starting point, not qualification.',
    required_result: { entity_id: entry.entity_id, decision: 'continue_research | disqualified_with_evidence | ready_for_local_intake',
      sources: [{ url: 'Exact HTTPS first-party URL', quote: 'Exact observed quotation', observed_at: 'ISO timestamp' }],
      reason: 'Source-backed decision rationale', next_review_at: 'Future ISO timestamp when continue_research',
      workflow_evidence_sources: 'Exact observed URLs, quotes and capture timestamps; technology alone is insufficient',
      preserved_original_brand: entry.original_brand,
      admission_rule: 'ready_for_local_intake is awaiting admission, never admitted; do not invent account or receipt fields',
      external_actions: 0, provider_mutations: 0 }, qualified: false, outbound_ready: false }));
console.log(JSON.stringify({ schema_version: 'byteport.pre-account-agent-review-batch.v1', selected: entries.length,
  queue_path: 'data/source-evidence/amplemarket-source-review.json', entries,
  rule: 'Research findings require source evidence. Admit through existing local intake only after verified identity and documented Byteport scope; preserve original history. No outreach or external CRM changes.' }, null, 2));
