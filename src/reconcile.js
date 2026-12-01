// Identity reconciliation — the join this whole layer exists for.
// network.js resolves contacts↔network by exact linkedin/email/name+company.
// That MISSES the common case where the same human appears under near-but-not-
// equal company labels: brain has "Rohan Vasishth @ Getbluejay" (weight 39) while
// the CRM has "Rohan Vasishth @ Bluejay" — two person rows, so the strongest warm
// path is invisible. This pass unifies them and links affiliations, using a
// conservative key-relation (equal OR one token contains the other, len ≥ 4).
import { getDb, nowIso } from './db.js';

const run = (sql, args = []) => { const r = getDb().prepare(sql).run(...args); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; };
const get = (sql, args = []) => getDb().prepare(sql).get(...args) || null;
const all = (sql, args = []) => getDb().prepare(sql).all(...args);

const COMPANY_SUFFIX_RE = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|company|co|plc|gmbh|sa|ag|hq|technologies|technology|software|labs|group)\b/gi;
const STOP = new Set(['', 'www', 'com', 'io', 'ai', 'app', 'cloud', 'email', 'gmail', 'co', 'the']);

export function companyKey(value = '') {
  let s = String(value || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  if (s.includes('@')) s = s.split('@').pop();
  if (s.includes('.')) s = s.split('.')[0];
  s = s.replace(/&/g, ' and ').replace(COMPANY_SUFFIX_RE, '').replace(/[^a-z0-9]+/g, '').trim();
  return STOP.has(s) ? '' : s;
}
const normName = (n = '') => String(n || '').trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');

// Conservative: equal, or one fully contains the other and the shorter is ≥4
// chars ("bluejay" ⊂ "getbluejay"). Avoids merging unrelated short tokens.
export function companyKeysRelated(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.includes(short);
}

function accountKeysFor(personId) {
  const rows = all(
    `SELECT a.name, a.domain FROM person_company pc JOIN accounts a ON a.id = pc.account_id WHERE pc.person_id = ?`,
    [personId]);
  const keys = new Set();
  for (const r of rows) { for (const k of [companyKey(r.name), companyKey(r.domain)]) if (k) keys.add(k); }
  return keys;
}

function mergePerson(loserId, winnerId) {
  if (loserId === winnerId) return;
  run(`UPDATE contacts SET person_id = ?, known = 1 WHERE person_id = ?`, [winnerId, loserId]);
  run(`UPDATE person_company SET person_id = ? WHERE person_id = ?`, [winnerId, loserId]);
  run(`UPDATE person_identity SET person_id = ? WHERE person_id = ?`, [winnerId, loserId]);
  run(`UPDATE interaction SET person_id = ? WHERE person_id = ?`, [winnerId, loserId]);
  run(`UPDATE relationship SET from_person = ? WHERE from_person = ?`, [winnerId, loserId]);
  run(`UPDATE relationship SET to_person = ? WHERE to_person = ?`, [winnerId, loserId]);
  // Fill any blanks on the winner from the loser, then drop the loser.
  const w = get(`SELECT * FROM person WHERE id = ?`, [winnerId]);
  const l = get(`SELECT * FROM person WHERE id = ?`, [loserId]);
  if (w && l) {
    run(`UPDATE person SET
           current_title = CASE WHEN COALESCE(current_title,'')='' THEN ? ELSE current_title END,
           current_company = CASE WHEN COALESCE(current_company,'')='' THEN ? ELSE current_company END,
           primary_email = CASE WHEN COALESCE(primary_email,'')='' THEN ? ELSE primary_email END,
           updated_at = ? WHERE id = ?`,
      [l.current_title || '', l.current_company || '', l.primary_email || '', nowIso(), winnerId]);
  }
  run(`DELETE FROM person WHERE id = ?`, [loserId]);
}

// Merge non-network contact-persons into matching network-persons: same exact
// name AND a related company/account key. Winner = network person (carries weight).
export function reconcilePeople() {
  const networkByName = new Map();
  for (const p of all(`SELECT id, full_name, current_company, primary_email, network_weight FROM person WHERE in_network = 1 AND is_me = 0`)) {
    const key = normName(p.full_name);
    if (!key || !/\s/.test(key)) continue; // require a real two-token name
    if (!networkByName.has(key)) networkByName.set(key, []);
    networkByName.get(key).push(p);
  }
  const contactPersons = all(`SELECT id, full_name, current_company FROM person WHERE in_network = 0 AND is_me = 0`);
  let merged = 0;
  for (const c of contactPersons) {
    const cand = networkByName.get(normName(c.full_name));
    if (!cand || !cand.length) continue;
    const cKeys = new Set([companyKey(c.current_company), ...accountKeysFor(c.id)].filter(Boolean));
    if (!cKeys.size) continue;
    const winner = cand.find((n) => {
      const nKey = companyKey(n.current_company) || companyKey(n.primary_email);
      return nKey && [...cKeys].some((ck) => companyKeysRelated(nKey, ck));
    });
    if (!winner) continue;
    mergePerson(c.id, winner.id);
    merged++;
  }
  return merged;
}

// Link in-network people to target accounts by company key, when network
// resolution left person_company.account_id null. Surfaces "you know someone
// there" even with no CRM contact. With NO name to anchor the match, only EXACT
// key equality is safe — substring relation here produces garbage ("Mail" ⊂
// "Mailgun", "Service" ⊂ "...Financial Services"). companyKey already normalizes
// suffixes/punctuation, so equality still catches "Best Buy" == "BestBuy".
export function linkAffiliationsByCompanyKey() {
  const accounts = all(`SELECT id, name, domain, website FROM accounts WHERE do_not_contact = 0`);
  const accountKeys = accounts.map((a) => ({
    id: a.id,
    keys: new Set([companyKey(a.name), companyKey(a.domain), companyKey(a.website)].filter(Boolean)),
  }));
  const people = all(
    `SELECT id, current_company, primary_email FROM person WHERE in_network = 1 AND is_me = 0
       AND (current_company IS NOT NULL AND current_company <> '')`);
  let linked = 0;
  for (const p of people) {
    const pKey = companyKey(p.current_company) || companyKey(p.primary_email);
    if (!pKey || pKey.length < 4) continue; // too-short keys over-match
    for (const a of accountKeys) {
      if (![...a.keys].some((ak) => ak === pKey)) continue;
      const exists = get(`SELECT id FROM person_company WHERE person_id = ? AND account_id = ? LIMIT 1`, [p.id, a.id]);
      if (exists) continue;
      run(`INSERT INTO person_company (person_id, account_id, company_name, domain, title, is_current, source, created_at)
           VALUES (?,?,?,?,?,1,'reconcile_companykey',?)`,
        [p.id, a.id, p.current_company || '', '', '', nowIso()]);
      linked++;
    }
  }
  return linked;
}
