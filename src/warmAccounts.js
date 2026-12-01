// Additive read + quality layer over the canonical person spine (src/network.js).
// Two jobs the build pipeline doesn't cover:
//   1. listWarmAccounts() — the daily worklist: rank EVERY account by its best
//      warm-intro path and name who the path runs through. Single fast read.
//   2. pruneNoisyIntroPaths() — drop paths whose connector is a brand / newsletter
//      / automated sender, so a rep never wastes a touch on a fake warm path.
// Pure adds — no writes to network.js's tables except the targeted prune DELETE.
import { getDb } from './db.js';

const get = (sql, args = []) => getDb().prepare(sql).get(...args) || null;
const all = (sql, args = []) => getDb().prepare(sql).all(...args);
const run = (sql, args = []) => { const r = getDb().prepare(sql).run(...args); return { changes: Number(r.changes) }; };

const AUTOMATED_RE = /no-?reply|notification|mailer|sendgrid|amplemarket|mailchimp|substack|spam-lists|authentication-check/i;

// Is this a real human I could actually ask for an intro (not a brand/bot)?
export function isRealConnector(name = '', email = '') {
  const n = String(name || '').trim();
  if (!n) return false;
  if (!/\s/.test(n.replace(/,/g, ' ').trim())) return false; // single token = brand/handle
  if (AUTOMATED_RE.test(`${email || ''} ${n}`)) return false;
  return true;
}

// Remove intro paths whose warm contact (connector for 2-hop, target for 1-hop)
// is not a real person. Returns count removed.
export function pruneNoisyIntroPaths() {
  const rows = all(
    `SELECT ip.id,
            COALESCE(cp.full_name, tp.full_name) AS via_name,
            COALESCE(cp.primary_email, tp.primary_email) AS via_email
     FROM intro_path ip
     JOIN person tp ON tp.id = ip.target_person
     LEFT JOIN person cp ON cp.id = ip.connector_person`);
  const noisy = rows.filter((r) => !isRealConnector(r.via_name, r.via_email)).map((r) => r.id);
  let removed = 0;
  for (let i = 0; i < noisy.length; i += 200) {
    const chunk = noisy.slice(i, i + 200);
    removed += run(`DELETE FROM intro_path WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk).changes;
  }
  return removed;
}

function tierFor(rootlyCustomer, bestScore) {
  if (rootlyCustomer === 'yes') return 'customer';
  if (bestScore >= 60) return 'warm';
  if (bestScore > 0) return 'connected';
  return 'cold';
}

// Rank every account by its strongest warm-intro path. The headline worklist:
// "which of my accounts can I get a warm intro into, ranked, and through whom."
export function listWarmAccounts({ limit = 100 } = {}) {
  const accounts = all(
    `SELECT a.id, a.name, a.domain, a.score AS icp_score, a.band, a.rootly_customer,
            MAX(ip.score) AS best_intro_score, COUNT(ip.id) AS path_count
     FROM accounts a JOIN intro_path ip ON ip.target_account = a.id
     WHERE a.do_not_contact = 0
     GROUP BY a.id
     ORDER BY best_intro_score DESC, path_count DESC
     LIMIT ?`, [limit]);
  return accounts.map((r) => {
    const top = get(
      `SELECT ip.hops, ip.rationale,
              tp.full_name AS target_name,
              cp.full_name AS connector_name,
              COALESCE(cp.full_name, tp.full_name) AS warm_via,
              COALESCE(cp.current_company, tp.current_company) AS warm_company,
              COALESCE(cp.network_weight, tp.network_weight) AS warm_weight
       FROM intro_path ip
       JOIN person tp ON tp.id = ip.target_person
       LEFT JOIN person cp ON cp.id = ip.connector_person
       WHERE ip.target_account = ?
       ORDER BY ip.score DESC LIMIT 1`, [r.id]);
    return {
      ...r,
      tier: tierFor(r.rootly_customer, r.best_intro_score),
      warm_via: top?.warm_via || null,
      warm_company: top?.warm_company || null,
      warm_weight: top?.warm_weight ?? null,
      hops: top?.hops ?? null,
      rationale: top?.rationale || null,
    };
  });
}

// One-line summary for the account detail card.
export function warmSummaryForAccount(accountId) {
  const best = get(
    `SELECT MAX(score) AS best, COUNT(*) AS paths FROM intro_path WHERE target_account = ?`, [accountId]);
  const cust = get(`SELECT rootly_customer FROM accounts WHERE id = ?`, [accountId])?.rootly_customer;
  return { tier: tierFor(cust, best?.best || 0), bestScore: best?.best || 0, pathCount: best?.paths || 0 };
}
