// Bounded, local-only source intake. Provider-format engine downloads are NOT
// provider imports. Existing account/contact values and suppression are immutable.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { getDb } from './db.js';
import { SCHEMA } from './schema.js';
import { parseCsvToObjects } from './csv.js';

export const ARCHIVE_PATH = '/Users/alex-byteport/Downloads/prospecting_exports_bundle.zip';
export const ARCHIVE_SHA256 = '7b14276961874181a4114b44824fda3b0f0484bb863e630d8f538b919357ed5e';
const EVIDENCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/source-evidence/sumble-observations-2026-09-09.json');
const COORDINATION_CONTACTS = '/Users/alex-byteport/.buzz/RESEARCH/ACCOUNT_PLAY_MAP_20260908/CONTACTS.csv';
const COORDINATION_CONTACTS_SHA256 = 'a147c0e702dbce35f1be4146d69000f5ba391bf7f7af077581015d52cab78c52';
const PLAY_MAP = '/Users/alex-byteport/.buzz/RESEARCH/ACCOUNT_PLAY_MAP_20260908/ACCOUNT_PLAY_MAP.md';
const PLAY_MAP_SHA256 = '6f4ab40dcd4476cb2406e681f49d932ba4b03e405cdf2c036e338769c78f7770';
const SCOTT_EVIDENCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/source-evidence/scott-media-upload-2026-09-08.json');
const MEMBERS = [
  { source_id: 'byteport_archive_accounts', member: '03_byteport_accounts.csv', record_type: 'account', hash: 'cba22f10a5aa14a0f9dc44712b6dd1f0dedce2bf7467f9b3f552e98ba3bc8c29' },
  { source_id: 'byteport_archive_people', member: '04_byteport_people_targets.csv', record_type: 'person', hash: '7c24ad5adb7a8a14923470c8202d6a346f7cce624762514e91e06ef081c1630a' },
];
const DOWNLOADS = [
  { source_id: 'engine_export_apollo', file: '/Users/alex-byteport/Downloads/apollo_export.csv', hash: '75e6535bdd11b3e8ba1d199eb0e05d264b5e612829350b40b9d9d326fb393b36' },
  { source_id: 'engine_export_amplemarket', file: '/Users/alex-byteport/Downloads/amplemarket_export.csv', hash: 'f36731a8dbffd2a2f07e8f3db015ae6766ab7b5d0ca8ba82786ef9205bcc7c3d' },
];
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const clean = value => String(value ?? '').trim();
const norm = value => clean(value).toLowerCase().replace(/\s+/g, ' ');
const linked = value => norm(value).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
function domain(value) {
  if (!clean(value)) return '';
  try { const u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); return u.hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}
const exists = (database, name) => !!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

export function initializeSources({ database = getDb() } = {}) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS gtm_source_manifests (
      id TEXT PRIMARY KEY, source_id TEXT NOT NULL, source_kind TEXT NOT NULL,
      source_ref TEXT NOT NULL, input_fingerprint TEXT NOT NULL, parent_fingerprint TEXT,
      source_exported_at TEXT, observed_at TEXT NOT NULL, imported_at TEXT NOT NULL,
      row_count INTEGER NOT NULL, status TEXT NOT NULL, coverage_json TEXT NOT NULL,
      UNIQUE(source_id,input_fingerprint)
    );
    CREATE TABLE IF NOT EXISTS gtm_source_records (
      id TEXT PRIMARY KEY, manifest_id TEXT NOT NULL, source_id TEXT NOT NULL,
      source_ref TEXT NOT NULL, record_fingerprint TEXT NOT NULL, record_type TEXT NOT NULL,
      brand TEXT NOT NULL, status TEXT NOT NULL, hold_reason TEXT,
      account_id INTEGER, contact_id INTEGER, signal_id INTEGER,
      record_json TEXT NOT NULL, observed_at TEXT NOT NULL, imported_at TEXT NOT NULL,
      UNIQUE(source_id,record_fingerprint)
    );
    CREATE INDEX IF NOT EXISTS idx_gtm_source_account ON gtm_source_records(account_id);
    CREATE INDEX IF NOT EXISTS idx_gtm_source_contact ON gtm_source_records(contact_id);
  `);
}

export function normalizeCoordinationContacts(records) {
  const ownerIds = { Alex: 'alex-newiger', Katherine: 'katherine-talent' };
  return records.map(row => ({ ...row, company: clean(row.account_name), linkedin_url: clean(row.linkedin), owner_id: ownerIds[clean(row.proposed_owner)] || '', assignment_status: 'proposed', source_declared_date: '2026-09-08', source_current_verification_required: true }));
}

function readInputs(archivePath) {
  const inputs = [], unavailable = [];
  try {
    const archiveHash = hash(fs.readFileSync(archivePath));
    if (archiveHash !== ARCHIVE_SHA256) throw new Error('archive fingerprint changed; intake held');
    for (const spec of MEMBERS) {
      const bytes = execFileSync('/usr/bin/unzip', ['-p', archivePath, spec.member], { maxBuffer: 2 * 1024 * 1024, timeout: 10000 });
      if (hash(bytes) !== spec.hash) throw new Error(`member fingerprint changed: ${spec.member}`);
      const { records } = parseCsvToObjects(bytes.toString('utf8'));
      inputs.push({ ...spec, source_kind: 'local_export', source_ref: `${archivePath}#${spec.member}`, fingerprint: spec.hash, parent_fingerprint: archiveHash, source_exported_at: '2026-08-24T17:12:00 (timezone unknown)', rows: records });
    }
  } catch (error) { unavailable.push({ source_id: 'byteport_archive', status: 'HELD', reason: error.code === 'ENOENT' ? 'Pinned archive unavailable' : error.message }); }
  for (const spec of DOWNLOADS) {
    try {
      const bytes = fs.readFileSync(spec.file);
      if (hash(bytes) !== spec.hash) throw new Error('download fingerprint changed; coverage not refreshed automatically');
      const parsed = parseCsvToObjects(bytes.toString('utf8'));
      inputs.push({ ...spec, source_kind: 'engine_export', source_ref: spec.file, fingerprint: spec.hash, source_exported_at: fs.statSync(spec.file).mtime.toISOString(), rows: [], row_count: parsed.records.length, coverage: { interpretation: 'Same existing engine contacts, formatted for upload. Not a provider download or a second population.', unique_account_names: new Set(parsed.records.map(r => norm(r.company || r.account))).size, native_provider_live: false } });
    } catch (error) { unavailable.push({ source_id: spec.source_id, status: 'HELD', reason: error.code === 'ENOENT' ? 'Pinned download unavailable' : error.message }); }
  }
  if (fs.existsSync(EVIDENCE)) {
    const bytes = fs.readFileSync(EVIDENCE), evidence = JSON.parse(bytes.toString('utf8'));
    inputs.push({ source_id: 'sumble_user_screenshots_2026_09_09', source_kind: 'user_screenshot', source_ref: EVIDENCE, fingerprint: hash(bytes), record_type: 'technology_mention', source_exported_at: null, rows: evidence.observations.map(row => ({ ...row, source_observed_date: evidence.source_observed_date, source_displayed_date: evidence.source_displayed_date, image_sources: evidence.images.filter(image => image.image === row.image) })) });
  }
  try {
    const bytes = fs.readFileSync(COORDINATION_CONTACTS);
    if (hash(bytes) !== COORDINATION_CONTACTS_SHA256) throw new Error('coordination contact fingerprint changed; intake held');
    const records = parseCsvToObjects(bytes.toString('utf8')).records;
    inputs.push({ source_id: 'byteport_community_play_map_2026_09_08', source_kind: 'local_coordination', source_ref: COORDINATION_CONTACTS, fingerprint: COORDINATION_CONTACTS_SHA256, record_type: 'person', source_exported_at: '2026-09-08 (source declared PT date; exact time unknown)', rows: normalizeCoordinationContacts(records) });
  } catch (error) { unavailable.push({ source_id: 'byteport_community_play_map_2026_09_08', status: 'HELD', reason: error.code === 'ENOENT' ? 'Pinned coordination contacts unavailable' : error.message }); }
  try {
    const documentHash = hash(fs.readFileSync(PLAY_MAP));
    if (documentHash !== PLAY_MAP_SHA256) throw new Error('Scott play source fingerprint changed; intake held');
    const bytes = fs.readFileSync(SCOTT_EVIDENCE), evidence = JSON.parse(bytes.toString('utf8'));
    if (evidence.source_sha256 !== documentHash || evidence.people.length !== 6) throw new Error('Scott evidence does not match pinned six-person source contract');
    inputs.push({ source_id: 'byteport_scott_media_play_2026_09_08', source_kind: 'local_coordination', source_ref: SCOTT_EVIDENCE, fingerprint: hash(bytes), parent_fingerprint: documentHash, record_type: 'person', source_exported_at: '2026-09-08 (source declared PT date; exact time unknown)', rows: evidence.people.map(row => ({ ...row, owner_id: 'scott-n', play: 'SF media-upload qualification', assignment_status: 'proposed', source_declared_date: '2026-09-08', source_current_verification_required: true, source_document: PLAY_MAP, source_sha256: documentHash })) });
  } catch (error) { unavailable.push({ source_id: 'byteport_scott_media_play_2026_09_08', status: 'HELD', reason: error.code === 'ENOENT' ? 'Pinned Scott play evidence unavailable' : error.message }); }
  return { inputs, unavailable };
}

function resolveAccount(database, row, type, now, { create = true } = {}) {
  const name = clean(type === 'person' ? row.company : row.account_name);
  const d = domain(row.domain || row.url || '');
  if (!name) return { hold: 'missing_account_name' };
  if (clean(row.domain || row.url) && (!d || !d.includes('.') || /[\s@]/.test(d))) return { hold: 'invalid_account_domain' };
  const byName = database.prepare('SELECT * FROM accounts').all().filter(candidate => norm(candidate.name) === norm(name));
  const byDomain = d ? database.prepare('SELECT * FROM accounts WHERE lower(domain)=?').all(d) : [];
  const candidateIds = new Set([...byName, ...byDomain].map(a => a.id));
  if (candidateIds.size > 1) return { hold: 'account_identity_conflict' };
  const found = byDomain[0] || byName[0];
  if (found && d && found.domain && domain(found.domain) !== d) return { hold: 'account_name_domain_conflict' };
  if (found) return { account: found, created: false };
  if (!create) return { hold: 'restricted_account_identity_unresolved' };
  if (type === 'technology_mention') return { hold: 'screenshot_account_identity_unresolved' };
  const result = database.prepare("INSERT INTO accounts(name,domain,website,notes,created_at,updated_at) VALUES(?,?,?,?,?,?)").run(name, d || null, clean(row.url) || d, 'Byteport source-backed intake; current qualification required. See source records.', now, now);
  return { account: database.prepare('SELECT * FROM accounts WHERE id=?').get(Number(result.lastInsertRowid)), created: true };
}

function resolvePerson(database, account, row, now, { create = true, strongOnly = false } = {}) {
  const name = clean(row.name), title = clean(row.title), email = clean(row.email), linkedin = clean(row.linkedin_url);
  const placeholderName = /^(?:unknown\b|n\/?a\b|tbd\b|none\b|target\b|to be (?:determined|identified)\b|not (?:identified|available)\b|contact (?:name|needed|unknown)\b|[-—]+$)/i.test(name);
  const roleOnlyName = /^(?:(?:head|director|vp|vice president|chief|manager|engineer)(?:\s+of)?\s+(?:data|engineering|platform|infrastructure|it|technology)|(?:data|platform|infrastructure|software)\s+(?:engineer|engineering|team|lead))\b/i.test(name) || norm(name) === norm(title);
  if (!name || (!strongOnly && !title) || placeholderName || roleOnlyName || (!strongOnly && /^(unknown|n\/?a|tbd|none|-)\b/i.test(title))) return { hold: 'missing_person_name_or_title' };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { hold: 'invalid_email' };
  if (email && /^(?:info|sales|support|contact|hello|admin|team|office|careers|jobs|recruiting|noreply|no-reply|marketing|press|billing|help|security|privacy|legal|hr|partners|partnerships)(?:[.+-][^@]*)?@/i.test(email)) return { hold: 'shared_role_email_not_person_identity' };
  if (linkedin && !/^(https?:\/\/)?(www\.)?linkedin\.com\/in\/[^\s/?#]+\/?$/i.test(linkedin)) return { hold: 'invalid_linkedin_identity' };
  const all = database.prepare('SELECT * FROM contacts').all();
  const strong = all.filter(c => (email && norm(c.email) === norm(email)) || (linkedin && linked(c.linkedin) === linked(linkedin)));
  if (strong.some(c => c.account_id !== account.id)) return { hold: 'person_identifier_linked_to_different_account' };
  if (new Set(strong.map(c => c.id)).size > 1) return { hold: 'person_identifier_conflict' };
  if (strong.some(c => norm(c.name) !== norm(name))) return { hold: 'person_name_identifier_conflict' };
  if (strongOnly && !strong.length) return { hold: 'restricted_person_identity_unresolved' };
  const exact = all.filter(c => c.account_id === account.id && norm(c.name) === norm(name) && norm(c.title) === norm(title));
  if (exact.length > 1) return { hold: 'duplicate_existing_person_identity' };
  const found = strong[0] || exact[0];
  if (found && ((email && found.email && norm(email) !== norm(found.email)) || (linkedin && found.linkedin && linked(linkedin) !== linked(found.linkedin)))) return { hold: 'person_details_conflict' };
  if (found) return { contact: found, created: false };
  if (!create) return { hold: 'restricted_person_identity_unresolved' };
  const result = database.prepare('INSERT INTO contacts(account_id,name,title,email,linkedin,source,confidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(account.id, name, title, email, linkedin, 'byteport_source_archive', 50, now, now);
  return { contact: database.prepare('SELECT * FROM contacts WHERE id=?').get(Number(result.lastInsertRowid)), created: true };
}

function cloneForCheck(database) {
  const clone = new DatabaseSync(':memory:');
  clone.exec(SCHEMA); initializeSources({ database: clone });
  for (const table of ['accounts', 'contacts', 'gtm_source_manifests', 'gtm_source_records']) {
    if (!exists(database, table)) continue;
    const columns = database.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    const insert = clone.prepare(`INSERT INTO ${table}(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')})`);
    for (const row of database.prepare(`SELECT * FROM ${table}`).all()) insert.run(...columns.map(c => row[c]));
  }
  return clone;
}

// Revisit only the one safely recoverable screenshot hold. Suppression and
// identity-conflict decisions never pass through this automatic recovery path.
function resolveHeldScreenshots(database, manifest, now) {
  if (manifest.source_kind !== 'user_screenshot') return 0;
  const rows = database.prepare("SELECT * FROM gtm_source_records WHERE manifest_id=? AND record_type='technology_mention' AND status='held' AND hold_reason='screenshot_account_identity_unresolved' AND signal_id IS NULL").all(manifest.id);
  let resolved = 0;
  for (const source of rows) {
    const record = JSON.parse(source.record_json);
    const match = resolveAccount(database, record, 'technology_mention', now, { create: false });
    if (!match.account || match.hold || match.account.do_not_contact || match.account.status === 'blocked' || match.account.band === 'blocked') continue;
    const signal = database.prepare('INSERT INTO signals(account_id,kind,label,detail,source,confidence,detected_at) VALUES(?,?,?,?,?,?,?)').run(match.account.id, 'technology_mention', `${clean(record.technology)} mentioned in user-supplied Sumble screenshot`, 'Observed technology mention only; native source, actual event date, current use, business intent and Byteport qualification are not verified. Source displayed Today; event timezone/date unresolved.', 'user_screenshot:sumble', 25, source.observed_at);
    record.hold_history = [...(Array.isArray(record.hold_history) ? record.hold_history : []), { status: 'held', hold_reason: source.hold_reason, recorded_at: source.imported_at, resolved_at: now, resolution: 'exact_existing_native_account_match' }];
    record.identity_resolved_at = now;
    database.prepare("UPDATE gtm_source_records SET account_id=?,signal_id=?,status='inserted',hold_reason=NULL,record_json=? WHERE id=? AND status='held' AND hold_reason='screenshot_account_identity_unresolved'").run(match.account.id, Number(signal.lastInsertRowid), JSON.stringify(record), source.id);
    resolved++;
  }
  if (resolved) {
    const counts = database.prepare("SELECT sum(status='inserted') inserted,sum(status='matched') matched,sum(status='held') held FROM gtm_source_records WHERE manifest_id=?").get(manifest.id);
    const coverage = { ...JSON.parse(manifest.coverage_json), ...counts };
    database.prepare('UPDATE gtm_source_manifests SET status=?,coverage_json=? WHERE id=?').run(counts.held ? 'partial' : 'reconciled', JSON.stringify(coverage), manifest.id);
  }
  return resolved;
}

// Separate deterministic core permits in-memory verification without files,
// provider calls, secret loading, or synthetic dispatched model jobs.
export function reconcileSourceInputs(inputs, { database = getDb(), apply = false, now = new Date().toISOString() } = {}) {
  const target = apply ? database : cloneForCheck(database);
  if (apply) initializeSources({ database: target });
  const result = { mode: apply ? 'apply' : 'check', native_provider_live: false, accounts_inserted: 0, contacts_inserted: 0, signals_inserted: 0, records_inserted: 0, records_resolved: 0, matched: 0, held: 0, unchanged: 0, manifests: [] };
  target.exec('BEGIN IMMEDIATE');
  try {
    for (const input of inputs) {
      const manifestId = `source-${hash(`${input.source_id}:${input.fingerprint}`).slice(0, 32)}`;
      const previous = target.prepare('SELECT * FROM gtm_source_manifests WHERE id=?').get(manifestId);
      if (previous) {
        const resolved = resolveHeldScreenshots(target, previous, now);
        result.records_resolved += resolved; result.signals_inserted += resolved;
        result.unchanged += previous.row_count - resolved;
        result.manifests.push({ id: manifestId, source_id: input.source_id, status: resolved ? 'held_identity_resolved' : 'unchanged', rows: previous.row_count, resolved });
        continue;
      }
      const counts = { inserted: 0, matched: 0, held: 0, duplicate: 0 };
      const observedAt = input.observed_at || now;
      const rowCount = input.row_count ?? input.rows.length;
      for (let index = 0; index < input.rows.length; index++) {
        const row = input.rows[index];
        const rowHash = hash(JSON.stringify(row));
        const id = `source-record-${hash(`${input.source_id}:${rowHash}`).slice(0, 32)}`;
        if (target.prepare('SELECT id FROM gtm_source_records WHERE id=?').get(id)) { counts.duplicate++; result.unchanged++; continue; }
        const type = input.record_type;
        const suppressed = [row.do_not_contact, row.unsubscribed, row.suppressed].some(value => /^(true|yes|1)$/i.test(clean(value)));
        const resolution = resolveAccount(target, row, type, now, { create: !suppressed });
        let contact = null, signalId = null, hold = suppressed ? 'source_suppression_present' : resolution.hold;
        let identityHoldReason = suppressed ? resolution.hold || null : null;
        if (suppressed && type === 'person' && resolution.account) {
          contact = resolvePerson(target, resolution.account, row, now, { create: false, strongOnly: true });
          identityHoldReason = contact.hold || null;
        }
        if (!hold && (resolution.account.do_not_contact || resolution.account.status === 'blocked' || resolution.account.band === 'blocked')) hold = 'existing_account_suppression';
        if (!hold && type === 'person') {
          contact = resolvePerson(target, resolution.account, row, now);
          hold = contact.hold;
        }
        if (!hold && type === 'technology_mention') {
          const signal = target.prepare('INSERT INTO signals(account_id,kind,label,detail,source,confidence,detected_at) VALUES(?,?,?,?,?,?,?)').run(resolution.account.id, 'technology_mention', `${clean(row.technology)} mentioned in user-supplied Sumble screenshot`, 'Observed technology mention only; native source, actual event date, current use, business intent and Byteport qualification are not verified. Source displayed Today; event timezone/date unresolved.', 'user_screenshot:sumble', 25, observedAt);
          signalId = Number(signal.lastInsertRowid); result.signals_inserted++;
        }
        if (resolution.created) result.accounts_inserted++;
        if (contact?.created) result.contacts_inserted++;
        const status = hold ? 'held' : resolution.created || contact?.created || signalId ? 'inserted' : 'matched';
        counts[status]++; result[status === 'inserted' ? 'records_inserted' : status]++;
        const record = { ...row, source_kind: input.source_kind, qualification: 'requires_current_research', unqualified_intent: true, native_provider_live: false, source_exported_at: input.source_exported_at || null, source_date_timezone: input.source_kind === 'user_screenshot' ? 'unknown; Today is screenshot text' : 'unknown unless timestamp includes explicit zone', ...(suppressed ? { suppression_scope: type === 'person' ? 'person' : 'account', identity_hold_reason: identityHoldReason } : {}) };
        target.prepare('INSERT INTO gtm_source_records(id,manifest_id,source_id,source_ref,record_fingerprint,record_type,brand,status,hold_reason,account_id,contact_id,signal_id,record_json,observed_at,imported_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, manifestId, input.source_id, `${input.source_ref}#row=${index + 2}`, rowHash, type, 'byteport', status, hold || null, resolution.account?.id || null, contact?.contact?.id || null, signalId, JSON.stringify(record), observedAt, now);
      }
      const coverage = { ...input.coverage, ...counts, native_provider_live: false };
      const status = input.source_kind === 'engine_export' ? 'coverage_only' : counts.held ? 'partial' : 'reconciled';
      target.prepare('INSERT INTO gtm_source_manifests(id,source_id,source_kind,source_ref,input_fingerprint,parent_fingerprint,source_exported_at,observed_at,imported_at,row_count,status,coverage_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(manifestId, input.source_id, input.source_kind, input.source_ref, input.fingerprint, input.parent_fingerprint || null, input.source_exported_at || null, observedAt, now, rowCount, status, JSON.stringify(coverage));
      result.manifests.push({ id: manifestId, source_id: input.source_id, status, rows: rowCount, ...counts });
    }
    target.exec('COMMIT');
  } catch (error) { target.exec('ROLLBACK'); throw error; }
  finally { if (!apply) target.close(); }
  return result;
}

export function reconcileSources({ database = getDb(), archivePath = ARCHIVE_PATH, apply = false, now } = {}) {
  const { inputs, unavailable } = readInputs(archivePath);
  return { ...reconcileSourceInputs(inputs, { database, apply, now }), unavailable };
}

export function sourceCoverage({ database = getDb() } = {}) {
  if (!exists(database, 'gtm_source_manifests')) return { status: 'not_initialized', native_provider_live: false, manifests: [], counts: {} };
  const manifests = database.prepare('SELECT * FROM gtm_source_manifests ORDER BY imported_at DESC,source_id').all().map(row => ({ ...row, coverage: JSON.parse(row.coverage_json), coverage_json: undefined }));
  const grouped = database.prepare('SELECT record_type,status,count(*) count FROM gtm_source_records GROUP BY record_type,status').all();
  const holds = database.prepare("SELECT hold_reason,count(*) count FROM gtm_source_records WHERE status='held' GROUP BY hold_reason ORDER BY count DESC").all();
  const counts = database.prepare("SELECT count(*) source_records,count(distinct CASE WHEN status<>'held' THEN account_id END) byteport_linked_accounts,count(distinct CASE WHEN status<>'held' THEN contact_id END) byteport_linked_people,sum(status='held') held FROM gtm_source_records").get();
  return { status: manifests.length ? 'reconciled_local_sources' : 'empty', native_provider_live: false, manifests, counts, grouped, holds, warning: 'Local historical exports and screenshot observations are not live provider sync or verified buyer intent.' };
}
