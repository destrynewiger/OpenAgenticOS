#!/usr/bin/env node
// Build a named candidate queue for one principal from the engine's own records. Read-only against the
// database; writes proposals to the invites queue. Never contacts anyone and never opens a browser.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { propose, QUEUE_ROOT } from './proposal-queue.mjs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const PRINCIPAL = flag('principal', 'john');
const LIMIT = Number(flag('limit', 40));
const DB = process.env.DATABASE_FILE || path.join(process.env.HOME, 'gtm-command-center/data/gtm.db');

// John's authorized scope is founder introductions, with management/executive overflow (channel-matrix.json,
// config/outbound-routing-engine.json). Tier A is a founder-level introduction; tier B is that overflow.
const TIER_A = /\b(founder|co-?founder|ceo|chief executive|cto|chief technology|chief [a-z]+ officer|president|owner|managing partner)\b/i;
const TIER_B = /\b(vp|vice president|head of|svp|evp|chief of staff)\b/i;
const NON_SIGNAL_KINDS = new Set(['missing_data', 'source_priority']);
const NON_SIGNAL_LABEL = /^(no public quote|customer status unverified|no status page found|pagerduty status unknown|no contacts mapped|no incident stack)/i;
const scrub = t => String(t || '').replace(/[\w.+-]+@([\w.-]+\.\w+)/g, 'a contact at $1');
const realSignal = s => !!s?.label && !NON_SIGNAL_KINDS.has(s.kind) && !NON_SIGNAL_LABEL.test(s.label.trim());

const canonicalLinkedIn = raw => {
  try {
    const url = new URL(String(raw).trim().startsWith('http') ? raw : `https://${raw}`);
    if (!/(^|\.)linkedin\.com$/i.test(url.hostname) || !/^\/in\//i.test(url.pathname)) return null;
    return `https://www.linkedin.com${url.pathname.replace(/\/+$/, '')}`;
  } catch { return null; }
};

const db = new DatabaseSync(DB, { readOnly: true });
const rows = db.prepare(`select c.id contact_id, c.name, c.title, c.linkedin, c.persona_level, c.confidence,
    a.id account_id, a.name company, a.domain, a.band, a.status, a.score, a.next_action
  from contacts c join accounts a on a.id = c.account_id
  where a.do_not_contact = 0 and coalesce(c.linkedin,'') <> '' and a.band in ('work_today','sequence_week')
  order by a.score desc`).all();
const signalsFor = db.prepare(`select kind, label, detail, source, url, confidence, detected_at from signals
  where account_id = ? and kind not in ('missing_data','source_priority')
    and label not like 'No public quote%' and label not like 'Customer status unverified%'
    and label not like 'No status page found%' and label not like 'PagerDuty status unknown%'
    and label not like 'No contacts mapped%' and label not like 'No incident stack%'
  order by case when coalesce(url,'') <> '' then 0 else 1 end, detected_at desc limit 3`);
const briefFor = db.prepare('select why_care, outbound_angle, created_at from account_briefs where account_id = ? order by created_at desc limit 1');

const seen = new Set(); const candidates = [];
for (const r of rows) {
  const linkedin_url = canonicalLinkedIn(r.linkedin);
  if (!linkedin_url || seen.has(linkedin_url)) continue;
  const title = r.title || '';
  const roleText = title.replace(/\boffice of the\b[^,;]*/gi, ' ');   // a department reference is not a role
  const tier = TIER_B.test(roleText) ? 'B' : TIER_A.test(roleText) ? 'A' : null;   // a Vice President is overflow, not founder level
  if (!tier) continue;
  const signals = signalsFor.all(r.account_id).filter(realSignal);
  if (!signals.length) continue;              // no evidence, no candidate
  signals.sort((x, y) => (y.url ? 1 : 0) - (x.url ? 1 : 0));
  seen.add(linkedin_url);
  const brief = briefFor.get(r.account_id) || {};
  const evidence_quality = signals.some(x => x.url) ? 'public_url' : 'internal_record';
  candidates.push({ ...r, linkedin_url, tier, signals, evidence_quality, why_care: scrub(brief.why_care) || null, outbound_angle: scrub(brief.outbound_angle) || null });
}
candidates.sort((x, y) => (x.tier === y.tier ? y.score - x.score : x.tier < y.tier ? -1 : 1));
const batch = candidates.slice(0, LIMIT);

const written = batch.map(c => propose('invites', {
  kind: 'candidate_for_principal',
  target: { person_ref: `contact-${c.contact_id}`, name: c.name, title: c.title, company: c.company, domain: c.domain, linkedin_url: c.linkedin_url, principal: PRINCIPAL },
  proposed: { principal: PRINCIPAL, channel: 'linkedin', action: 'prepare_connection_request_for_approval', tier: c.tier, evidence_quality: c.evidence_quality, note_draft: null },
  evidence: [
    { type: 'engine_account', account_id: c.account_id, band: c.band, status: c.status, score: c.score },
    ...c.signals.map(s => ({ type: 'engine_signal', kind: s.kind, label: scrub(s.label), source: s.source, url: s.url || null, detected_at: s.detected_at })),
    ...(c.why_care ? [{ type: 'engine_brief', why_care: c.why_care.slice(0, 400), outbound_angle: (c.outbound_angle || '').slice(0, 400) }] : []),
  ],
  model: 'deterministic:principal-candidates',
  notes: `tier ${c.tier} · ${c.band} · score ${c.score} · evidence ${c.evidence_quality}`,
}));

const md = [`# ${PRINCIPAL} candidate queue, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '',
  `${candidates.length} contacts in the engine match ${PRINCIPAL}'s authorized scope with a canonical LinkedIn profile, a contactable account in a hot band, and at least one recorded signal. The ${batch.length} below are this batch, tier A (founder level) first.`, '',
  'Most rows carry an internal engine record (a prior task, an imported export) rather than a public signal, so a public reason to reach out still has to be found per person before any note is written.', '',
  'Nothing here has been sent or opened. Each row waits for an approve decision, then the executor on the device holding the principal\'s Chrome session prepares and, with action-time approval, sends.', '',
  '| tier | person | title | company | signal | evidence |', '|---|---|---|---|---|---|',
  ...batch.map(c => `| ${c.tier} | [${c.name}](${c.linkedin_url}) | ${(c.title || '').replace(/\|/g, '/').slice(0, 52)} | ${c.company} | ${scrub(c.signals[0].label).replace(/\|/g, '/').slice(0, 60)} | ${c.evidence_quality === 'public_url' ? 'public source' : 'engine record only'} |`), '',
  `Approve: \`node ~/gtm-command-center/scripts/proposal-queue.mjs approve invites <id>...\``, '',
  '## ids', '', ...written.map((w, i) => `- \`${w.id}\` ${batch[i].name} (${batch[i].company})`)];
fs.writeFileSync(path.join(QUEUE_ROOT, 'invites', 'latest.md'), md.join('\n'));
console.log(JSON.stringify({ principal: PRINCIPAL, matched: candidates.length, written: written.length,
  matched_tier_a: candidates.filter(c => c.tier === 'A').length, matched_tier_b: candidates.filter(c => c.tier === 'B').length,
  public_url_evidence: candidates.filter(c => c.evidence_quality === 'public_url').length,
  tier_a: batch.filter(c => c.tier === 'A').length, tier_b: batch.filter(c => c.tier === 'B').length,
  companies: [...new Set(batch.map(c => c.company))].length }, null, 2));
