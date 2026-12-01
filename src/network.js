import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb, nowIso } from './db.js';
import * as models from './models.js';
import { warmIntroScore } from './scoring.js';

const DEFAULT_BRAIN_FILE = path.join(os.homedir(), 'AI-Memory-Vault', '14_Brain', 'people.jsonl');
const NOT_FOUND_RE = /^(unknown|not found|none|n\/a|-|—)?$/i;

const run = (sql, args = []) => {
  const r = getDb().prepare(sql).run(...args);
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
};
const get = (sql, args = []) => getDb().prepare(sql).get(...args) || null;
const all = (sql, args = []) => getDb().prepare(sql).all(...args);

function clean(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return NOT_FOUND_RE.test(s) ? '' : s;
}

function lower(v) {
  return clean(v).toLowerCase();
}

function safeJson(v, fallback = {}) {
  try { return JSON.parse(v); } catch { return fallback; }
}

function looksHumanName(v) {
  const name = clean(v);
  if (!name) return false;
  if (/[.@]/.test(name)) return false;
  if (/\b(verification|support|sales|info|team|company|inc|llc|ltd|corp|technologies|platform|group)\b/i.test(name)) return false;
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 5) return false;
  return parts.every((part) => /^[A-Za-z][A-Za-z'’-]+$/.test(part));
}

function normalizeEmail(v) {
  const s = lower(v);
  return s.includes('@') ? s : '';
}

export function normalizeLinkedIn(v) {
  let s = String(v || '').trim().toLowerCase();
  if (!s || NOT_FOUND_RE.test(s)) return '';
  s = s.split('#')[0].split('?')[0];
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '');
  s = s.replace(/\/+$/, '');
  return s.includes('linkedin.com/in/') ? s : '';
}

function companyDomainFromEmail(email) {
  const domain = String(email || '').split('@')[1] || '';
  if (!domain || /gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com|me\.com/i.test(domain)) return '';
  return models.normalizeDomain(domain);
}

function findAccount({ company = '', domain = '' } = {}) {
  const normalizedDomain = models.normalizeDomain(domain);
  if (normalizedDomain) {
    const byDomain = get(`SELECT * FROM accounts WHERE domain = ? LIMIT 1`, [normalizedDomain]);
    if (byDomain) return byDomain;
  }
  const name = clean(company);
  if (!name) return null;
  return get(`SELECT * FROM accounts WHERE lower(name) = lower(?) LIMIT 1`, [name]);
}

function parsePersonRow(row = {}) {
  const email = normalizeEmail(row.email || row.primary_email || (Array.isArray(row.emails) ? row.emails[0] : ''));
  const company = clean(row.company || row.current_company || row.company_name || '');
  return {
    full_name: clean(row.full_name || row.name || row.person || ''),
    primary_email: email,
    linkedin: normalizeLinkedIn(row.linkedin || row.linkedin_url || row.profile_url || ''),
    current_title: clean(row.title || row.current_title || ''),
    current_company: company,
    domain: models.normalizeDomain(row.domain || row.company_domain || companyDomainFromEmail(email)),
    network_weight: Number(row.weight ?? row.network_weight ?? 0),
    network_sources: Array.isArray(row.sources) ? row.sources : clean(row.source) ? [clean(row.source)] : [],
    last_seen: clean(row.last_seen || row.last_interaction || ''),
    sent_to: Number(row.sent_to || 0),
    recv_from: Number(row.recv_from || 0),
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
  };
}

function ensureMe() {
  const ts = nowIso();
  run(
    `INSERT OR IGNORE INTO me (id, name, emails, linkedin, created_at)
     VALUES (1, 'Alex Newiger', '[]', '', ?)`,
    [ts],
  );
  let me = get(`SELECT * FROM person WHERE is_me = 1 ORDER BY id ASC LIMIT 1`);
  if (!me) {
    const { id } = run(
      `INSERT INTO person (full_name, primary_email, linkedin, current_title, current_company,
         is_me, in_network, network_weight, network_sources, last_seen, resolution_confidence, created_at, updated_at)
       VALUES ('Alex Newiger', '', '', '', '', 1, 1, 100, '[]', '', 100, ?, ?)`,
      [ts, ts],
    );
    me = get(`SELECT * FROM person WHERE id = ?`, [id]);
  }
  return me;
}

function resolveByLinkedIn(linkedin) {
  return linkedin ? get(`SELECT * FROM person WHERE linkedin = ? LIMIT 1`, [linkedin]) : null;
}

function resolveByEmail(email) {
  return email ? get(`SELECT * FROM person WHERE lower(primary_email) = lower(?) LIMIT 1`, [email]) : null;
}

function resolveByNameCompany(name, company) {
  if (!name || !company) return null;
  return get(
    `SELECT p.* FROM person p
     LEFT JOIN person_company pc ON pc.person_id = p.id
     WHERE lower(p.full_name) = lower(?)
       AND (lower(p.current_company) = lower(?) OR lower(pc.company_name) = lower(?))
     ORDER BY p.in_network DESC, p.resolution_confidence DESC
     LIMIT 1`,
    [name, company, company],
  );
}

function resolveNetworkByExactName(name) {
  if (!name) return null;
  return get(
    `SELECT * FROM person
     WHERE in_network = 1 AND lower(full_name) = lower(?)
     ORDER BY network_weight DESC, id ASC
     LIMIT 1`,
    [name],
  );
}

export function resolvePerson({ linkedin = '', email = '', name = '', company = '' } = {}) {
  const li = normalizeLinkedIn(linkedin);
  const em = normalizeEmail(email);
  let person = resolveByLinkedIn(li);
  if (person) return { person, person_id: person.id, matched_by: 'linkedin', confidence: 98 };
  person = resolveByEmail(em);
  if (person) return { person, person_id: person.id, matched_by: 'email', confidence: 92 };
  person = resolveByNameCompany(clean(name), clean(company));
  if (person) return { person, person_id: person.id, matched_by: 'name_company', confidence: 68 };
  return null;
}

function upsertIdentity(personId, { source, sourceId = '', valueKind, value, matchedBy = 'seed', confidence = 50 }) {
  const v = clean(value);
  if (!personId || !v || !valueKind) return false;
  const existing = get(
    `SELECT id FROM person_identity
     WHERE person_id = ? AND source = ? AND value_kind = ? AND lower(COALESCE(value, '')) = lower(?)
     LIMIT 1`,
    [personId, source, valueKind, v],
  );
  if (existing) return false;
  run(
    `INSERT INTO person_identity (person_id, source, source_id, value_kind, value, matched_by, confidence, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [personId, source, sourceId, valueKind, v, matchedBy, confidence, nowIso()],
  );
  return true;
}

function upsertPersonCompany(personId, { accountId = null, company = '', domain = '', title = '', source = 'system' } = {}) {
  const companyName = clean(company);
  const normalizedDomain = models.normalizeDomain(domain);
  if (!personId || (!accountId && !companyName && !normalizedDomain)) return false;
  const existing = get(
    `SELECT id FROM person_company
     WHERE person_id = ?
       AND COALESCE(account_id, 0) = COALESCE(?, 0)
       AND lower(COALESCE(company_name, '')) = lower(?)
       AND COALESCE(domain, '') = ?
     LIMIT 1`,
    [personId, accountId, companyName, normalizedDomain],
  );
  if (existing) return false;
  run(
    `INSERT INTO person_company (person_id, account_id, company_name, domain, title, is_current, source, created_at)
     VALUES (?,?,?,?,?,1,?,?)`,
    [personId, accountId, companyName, normalizedDomain, clean(title), source, nowIso()],
  );
  return true;
}

function upsertRelationship(fromPerson, toPerson, { kind = 'knows', strength = 50, direction = 'mutual', lastInteraction = '', evidence = {}, source = 'system' } = {}) {
  if (!fromPerson || !toPerson || fromPerson === toPerson) return false;
  const existing = get(
    `SELECT * FROM relationship WHERE from_person = ? AND to_person = ? AND kind = ? AND source = ? LIMIT 1`,
    [fromPerson, toPerson, kind, source],
  );
  const ts = nowIso();
  if (!existing) {
    run(
      `INSERT INTO relationship (from_person, to_person, kind, strength, direction, last_interaction, evidence, source, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [fromPerson, toPerson, kind, Number(strength || 0), direction, lastInteraction, JSON.stringify(evidence || {}), source, ts, ts],
    );
    return true;
  }
  run(
    `UPDATE relationship
     SET strength = ?, last_interaction = ?, evidence = ?, updated_at = ?
     WHERE id = ?`,
    [
      Math.max(Number(existing.strength || 0), Number(strength || 0)),
      lastInteraction || existing.last_interaction || '',
      JSON.stringify({ ...safeJson(existing.evidence, {}), ...(evidence || {}) }),
      ts,
      existing.id,
    ],
  );
  return false;
}

function createOrUpdatePerson(input, { source = 'brain', inNetwork = false, matchedBy = 'seed' } = {}) {
  const me = ensureMe();
  const p = parsePersonRow(input);
  if (!p.full_name && !p.primary_email && !p.linkedin) return { person: null, created: false, identities: 0 };
  const hit = resolvePerson({
    linkedin: p.linkedin,
    email: p.primary_email,
    name: p.full_name,
    company: p.current_company,
  }) || (inNetwork ? { person: resolveNetworkByExactName(p.full_name), matched_by: 'name' } : null);
  const ts = nowIso();
  let person = hit?.person || null;
  let created = false;
  if (!person) {
    const { id } = run(
      `INSERT INTO person (full_name, primary_email, linkedin, current_title, current_company,
         is_me, in_network, network_weight, network_sources, last_seen, resolution_confidence, created_at, updated_at)
       VALUES (?,?,?,?,?,0,?,?,?,?,?,?,?)`,
      [
        p.full_name,
        p.primary_email,
        p.linkedin,
        p.current_title,
        p.current_company,
        inNetwork ? 1 : 0,
        inNetwork ? Math.max(1, p.network_weight) : null,
        JSON.stringify(p.network_sources || []),
        p.last_seen,
        inNetwork ? 90 : 65,
        ts,
        ts,
      ],
    );
    person = get(`SELECT * FROM person WHERE id = ?`, [id]);
    created = true;
  } else {
    run(
      `UPDATE person
       SET full_name = COALESCE(NULLIF(full_name, ''), ?),
           primary_email = COALESCE(NULLIF(primary_email, ''), ?),
           linkedin = COALESCE(NULLIF(linkedin, ''), ?),
           current_title = COALESCE(NULLIF(current_title, ''), ?),
           current_company = COALESCE(NULLIF(current_company, ''), ?),
           in_network = MAX(in_network, ?),
           network_weight = MAX(COALESCE(network_weight, 0), ?),
           network_sources = CASE WHEN COALESCE(network_sources, '') = '' OR network_sources = '[]' THEN ? ELSE network_sources END,
           last_seen = CASE WHEN COALESCE(last_seen, '') < ? THEN ? ELSE last_seen END,
           resolution_confidence = MAX(resolution_confidence, ?),
           updated_at = ?
       WHERE id = ?`,
      [
        p.full_name,
        p.primary_email,
        p.linkedin,
        p.current_title,
        p.current_company,
        inNetwork ? 1 : 0,
        inNetwork ? Math.max(1, p.network_weight) : 0,
        JSON.stringify(p.network_sources || []),
        p.last_seen,
        p.last_seen,
        inNetwork ? 90 : 65,
        ts,
        person.id,
      ],
    );
    person = get(`SELECT * FROM person WHERE id = ?`, [person.id]);
  }

  let identities = 0;
  if (p.linkedin) identities += upsertIdentity(person.id, { source, sourceId: p.linkedin, valueKind: 'linkedin', value: p.linkedin, matchedBy, confidence: 98 }) ? 1 : 0;
  if (p.primary_email) identities += upsertIdentity(person.id, { source, sourceId: p.primary_email, valueKind: 'email', value: p.primary_email, matchedBy, confidence: 92 }) ? 1 : 0;
  if (p.full_name) identities += upsertIdentity(person.id, { source, sourceId: p.full_name, valueKind: 'name', value: p.full_name, matchedBy, confidence: inNetwork ? 75 : 60 }) ? 1 : 0;

  const account = findAccount({ company: p.current_company, domain: p.domain });
  const companyName = p.current_company || account?.name || '';
  const companyDomain = p.domain || account?.domain || '';
  upsertPersonCompany(person.id, {
    accountId: account?.id || null,
    company: companyName,
    domain: companyDomain,
    title: p.current_title,
    source,
  });

  if (inNetwork) {
    upsertRelationship(me.id, person.id, {
      kind: 'knows',
      strength: Math.max(1, p.network_weight),
      direction: p.recv_from > 0 ? 'mutual' : 'outbound',
      lastInteraction: p.last_seen,
      evidence: {
        sources: p.network_sources,
        sent_to: p.sent_to,
        recv_from: p.recv_from,
        subjects: p.subjects.slice(0, 5),
      },
      source,
    });
    if (p.last_seen) {
      upsertInteraction(person.id, {
        accountId: account?.id || null,
        kind: 'email',
        direction: p.recv_from > 0 ? 'mutual' : 'outbound',
        occurredAt: p.last_seen,
        subject: p.subjects[0] || '',
        summary: `Brain network interaction: ${p.sent_to} sent, ${p.recv_from} received.`,
        source,
        sourceRef: p.primary_email || p.linkedin || p.full_name,
      });
    }
  }

  return { person, created, identities };
}

function upsertInteraction(personId, { accountId = null, kind, direction = '', occurredAt = '', subject = '', summary = '', source, sourceRef = '' } = {}) {
  if (!personId || !kind || !source) return false;
  const existing = get(
    `SELECT id FROM interaction
     WHERE person_id = ? AND COALESCE(account_id, 0) = COALESCE(?, 0)
       AND kind = ? AND source = ? AND COALESCE(source_ref, '') = ? AND COALESCE(occurred_at, '') = ?
     LIMIT 1`,
    [personId, accountId, kind, source, sourceRef, occurredAt],
  );
  if (existing) return false;
  run(
    `INSERT INTO interaction (person_id, account_id, kind, direction, occurred_at, subject, summary, source, source_ref, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [personId, accountId, kind, direction, occurredAt, clean(subject), clean(summary), source, sourceRef, nowIso()],
  );
  return true;
}

export function importNetworkPeople({ file = DEFAULT_BRAIN_FILE, source = 'brain' } = {}) {
  ensureMe();
  if (!fs.existsSync(file)) return { file, people: 0, created: 0, identities: 0, skipped: 0 };
  const text = fs.readFileSync(file, 'utf8');
  const out = { file, people: 0, created: 0, identities: 0, skipped: 0 };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { out.skipped++; continue; }
    const result = createOrUpdatePerson(row, { source, inNetwork: true, matchedBy: 'brain' });
    if (!result.person) { out.skipped++; continue; }
    out.people++;
    if (result.created) out.created++;
    out.identities += result.identities;
  }
  out.deduped = dedupeExactNetworkPeople();
  return out;
}

function dedupeExactNetworkPeople() {
  const groups = all(
    `SELECT lower(COALESCE(full_name, '')) AS name_key,
            lower(COALESCE(primary_email, '')) AS email_key,
            COALESCE(linkedin, '') AS linkedin_key,
            lower(COALESCE(current_company, '')) AS company_key,
            MIN(id) AS keeper,
            COUNT(*) AS c
     FROM person
     WHERE is_me = 0 AND in_network = 1
     GROUP BY name_key, email_key, linkedin_key, company_key
     HAVING c > 1 AND (name_key <> '' OR email_key <> '' OR linkedin_key <> '')`,
  );
  let removed = 0;
  for (const group of groups) {
    const dupes = all(
      `SELECT id FROM person
       WHERE is_me = 0 AND in_network = 1
         AND lower(COALESCE(full_name, '')) = ?
         AND lower(COALESCE(primary_email, '')) = ?
         AND COALESCE(linkedin, '') = ?
         AND lower(COALESCE(current_company, '')) = ?
         AND id <> ?`,
      [group.name_key, group.email_key, group.linkedin_key, group.company_key, group.keeper],
    ).map((row) => row.id);
    for (const dupe of dupes) {
      run(`UPDATE person_identity SET person_id = ? WHERE person_id = ?`, [group.keeper, dupe]);
      run(`UPDATE person_company SET person_id = ? WHERE person_id = ?`, [group.keeper, dupe]);
      run(`UPDATE relationship SET from_person = ? WHERE from_person = ?`, [group.keeper, dupe]);
      run(`UPDATE relationship SET to_person = ? WHERE to_person = ?`, [group.keeper, dupe]);
      run(`UPDATE interaction SET person_id = ? WHERE person_id = ?`, [group.keeper, dupe]);
      run(`UPDATE asset SET person_id = ? WHERE person_id = ?`, [group.keeper, dupe]);
      run(`UPDATE contacts SET person_id = ? WHERE person_id = ?`, [group.keeper, dupe]);
      run(`UPDATE intro_path SET target_person = ? WHERE target_person = ?`, [group.keeper, dupe]);
      run(`UPDATE intro_path SET connector_person = ? WHERE connector_person = ?`, [group.keeper, dupe]);
      run(`DELETE FROM person WHERE id = ?`, [dupe]);
      removed++;
    }
  }
  return removed;
}

export function resolveContacts() {
  ensureMe();
  const contacts = models.listAllContacts();
  const out = { contacts: 0, known: 0, created: 0, unresolved: 0 };
  for (const contact of contacts) {
    const account = { id: contact.account_id, name: contact.account_name, domain: contact.account_domain };
    let hit = resolvePerson({
      linkedin: contact.linkedin,
      email: contact.email,
      name: contact.name,
      company: account.name,
    });
    if (!hit) {
      const created = createOrUpdatePerson({
        name: contact.name,
        email: contact.email,
        linkedin: contact.linkedin,
        title: contact.title || contact.persona_role,
        company: account.name,
        domain: account.domain,
      }, { source: 'gtm_contact', inNetwork: false, matchedBy: 'gtm_contact' });
      if (!created.person) { out.unresolved++; continue; }
      out.created++;
      hit = { person: created.person, person_id: created.person.id, matched_by: 'created_contact', confidence: 65 };
    }
    const known = Number(hit.person.in_network || 0) ? 1 : 0;
    run(
      `UPDATE contacts SET person_id = ?, known = ?, updated_at = ? WHERE id = ?`,
      [hit.person.id, known, nowIso(), contact.id],
    );
    const li = normalizeLinkedIn(contact.linkedin);
    const em = normalizeEmail(contact.email);
    if (li) upsertIdentity(hit.person.id, { source: 'gtm_contact', sourceId: String(contact.id), valueKind: 'linkedin', value: li, matchedBy: hit.matched_by, confidence: 98 });
    if (em) upsertIdentity(hit.person.id, { source: 'gtm_contact', sourceId: String(contact.id), valueKind: 'email', value: em, matchedBy: hit.matched_by, confidence: 92 });
    if (contact.name) upsertIdentity(hit.person.id, { source: 'gtm_contact', sourceId: String(contact.id), valueKind: 'name', value: contact.name, matchedBy: hit.matched_by, confidence: hit.confidence });
    upsertPersonCompany(hit.person.id, {
      accountId: account.id,
      company: account.name,
      domain: account.domain,
      title: contact.title || contact.persona_role,
      source: 'gtm_contact',
    });
    out.contacts++;
    out.known += known;
  }
  return out;
}

function personaLevelForPerson(accountId, personId) {
  return get(
    `SELECT persona_level FROM contacts
     WHERE account_id = ? AND person_id = ? AND COALESCE(persona_level, '') <> ''
     ORDER BY confidence DESC LIMIT 1`,
    [accountId, personId],
  )?.persona_level || '';
}

function contactForPerson(accountId, personId) {
  return get(
    `SELECT * FROM contacts WHERE account_id = ? AND person_id = ? ORDER BY confidence DESC, id ASC LIMIT 1`,
    [accountId, personId],
  );
}

function insertIntroPath({ targetPerson, targetAccount, connectorPerson = null, hops, score, rationale }) {
  const existing = get(
    `SELECT id FROM intro_path
     WHERE target_person = ? AND target_account = ? AND COALESCE(connector_person, 0) = COALESCE(?, 0)
     LIMIT 1`,
    [targetPerson, targetAccount, connectorPerson],
  );
  if (existing) return false;
  run(
    `INSERT INTO intro_path (target_person, target_account, connector_person, hops, score, rationale, computed_at)
     VALUES (?,?,?,?,?,?,?)`,
    [targetPerson, targetAccount, connectorPerson, hops, score, rationale, nowIso()],
  );
  return true;
}

export function buildIntroPaths() {
  run(`DELETE FROM intro_path`);
  run(`DELETE FROM relationship_edges WHERE source = 'relationship_graph'`);
  const accounts = models.listAccounts({});
  const out = { accounts: 0, paths: 0, direct: 0, connector: 0 };
  for (const account of accounts) {
    const networkPeople = all(
      `SELECT DISTINCT p.*
       FROM person p
       JOIN person_company pc ON pc.person_id = p.id
       WHERE p.in_network = 1 AND p.is_me = 0 AND pc.account_id = ?`,
      [account.id],
    ).filter((person) => {
      const name = clean(person.full_name);
      if (!looksHumanName(name)) return false;
      const accountName = clean(account.name).toLowerCase();
      const looksLikeCompanyOnly = name.toLowerCase() === accountName
        && !clean(person.current_title)
        && !clean(person.primary_email)
        && !clean(person.linkedin);
      return !looksLikeCompanyOnly;
    });
    if (!networkPeople.length) continue;
    out.accounts++;
    for (const person of networkPeople) {
      const score = warmIntroScore({
        networkWeight: person.network_weight || 0,
        hops: 1,
        personaLevel: personaLevelForPerson(account.id, person.id),
        hasInteraction: !!person.last_seen,
      });
      if (insertIntroPath({
        targetPerson: person.id,
        targetAccount: account.id,
        hops: 1,
        score,
        rationale: `You know ${person.full_name} at ${account.name}${person.network_weight ? ` (weight ${person.network_weight})` : ''}.`,
      })) {
        out.paths++;
        out.direct++;
      }
      const contact = contactForPerson(account.id, person.id);
      models.upsertRelationshipEdge(account.id, {
        contact_id: contact?.id || null,
        kind: 'warm_intro',
        label: `You know ${person.full_name} at ${account.name}`,
        detail: `Direct known person from Brain network${person.last_seen ? `, last seen ${person.last_seen}` : ''}.`,
        related_contact: person.full_name,
        source: 'relationship_graph',
        strength: score,
        evidence: [{ person_id: person.id, network_weight: person.network_weight, linkedin: person.linkedin }],
      });
    }

    const targetContacts = models.listContacts(account.id).filter((contact) => contact.person_id);
    for (const target of targetContacts) {
      for (const connector of networkPeople) {
        if (Number(target.person_id) === Number(connector.id)) continue;
        const score = warmIntroScore({
          networkWeight: connector.network_weight || 0,
          hops: 2,
          personaLevel: target.persona_level,
          hasInteraction: !!connector.last_seen,
        });
        if (insertIntroPath({
          targetPerson: target.person_id,
          targetAccount: account.id,
          connectorPerson: connector.id,
          hops: 2,
          score,
          rationale: `Ask ${connector.full_name} about an intro to ${target.name} at ${account.name}.`,
        })) {
          out.paths++;
          out.connector++;
          models.upsertRelationshipEdge(account.id, {
            contact_id: target.id,
            kind: 'warm_intro',
            label: `Intro path: ${connector.full_name} to ${target.name}`,
            detail: `Connector works at or is tied to ${account.name}.`,
            related_contact: target.name,
            source: 'relationship_graph',
            strength: score,
            evidence: [{ connector_person: connector.id, target_person: target.person_id, connector_weight: connector.network_weight }],
          });
        }
      }
    }
  }
  return out;
}

export function listIntroPaths(accountId, { limit = 12 } = {}) {
  const where = accountId ? `WHERE ip.target_account = ?` : '';
  const args = accountId ? [accountId, limit] : [limit];
  return all(
    `SELECT ip.*,
            tp.full_name AS target_name,
            tp.current_title AS target_title,
            tp.current_company AS target_company,
            tp.linkedin AS target_linkedin,
            cp.full_name AS connector_name,
            cp.current_title AS connector_title,
            cp.current_company AS connector_company,
            cp.linkedin AS connector_linkedin,
            cp.network_weight AS connector_weight,
            a.name AS account_name,
            a.domain AS account_domain
     FROM intro_path ip
     JOIN person tp ON tp.id = ip.target_person
     LEFT JOIN person cp ON cp.id = ip.connector_person
     LEFT JOIN accounts a ON a.id = ip.target_account
     ${where}
     ORDER BY ip.score DESC, ip.hops ASC, ip.id ASC
     LIMIT ?`,
    args,
  );
}

export function relationshipNetworkStats() {
  const c = (sql, args = []) => Number(get(sql, args)?.c || 0);
  return {
    people: c(`SELECT COUNT(*) c FROM person WHERE is_me = 0`),
    networkPeople: c(`SELECT COUNT(*) c FROM person WHERE is_me = 0 AND in_network = 1`),
    resolvedContacts: c(`SELECT COUNT(*) c FROM contacts WHERE person_id IS NOT NULL`),
    knownContacts: c(`SELECT COUNT(*) c FROM contacts WHERE known = 1`),
    introPaths: c(`SELECT COUNT(*) c FROM intro_path`),
    warmAccounts: c(`SELECT COUNT(DISTINCT target_account) c FROM intro_path WHERE target_account IS NOT NULL`),
  };
}

export function refreshRelationshipNetwork({ file = process.env.RELATIONSHIP_BRAIN_FILE || DEFAULT_BRAIN_FILE } = {}) {
  const imported = importNetworkPeople({ file });
  const resolved = resolveContacts();
  const paths = buildIntroPaths();
  return {
    imported,
    resolved,
    paths,
    stats: relationshipNetworkStats(),
  };
}
