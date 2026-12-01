// Existing-app, account-level public research. Only bounded public text may use
// the existing Codex subscription. No CRM writes, outreach or profile changes.
import fs from 'node:fs';
import { isValidatedEmptyCandidateRequest } from './research/emptyCandidateAssessment.js';
import path from 'node:path';
import os from 'node:os';
import { isIP } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { getDb } from './db.js';
import { prepareCapacityRetry, revalidateCapacityRetry } from './research/capacityRecovery.js';
import { sourceReviewReferences } from './amplemarketSourceReview.js';
import { lookupVerifiedResearchDomain } from './research/verifiedDomains.js';
import { lookupVerifiedResearchOverride, mayReviseFetchRetry } from './research/verifiedResearchOverrides.js';
import { executeRemoteResearchInference, isRemoteResearchReceipt } from './research/remoteInference.js';

const SCHEMA = 'byteport.local-research-result.v1';
const ZONE = 'America/Los_Angeles';
const INTERVAL = 120_000;
const BACKOFF = [120_000, 300_000, 900_000];
const COOLDOWN = [3_600_000, 21_600_000, 86_400_000];
const LABELS = { 'alex-newiger': 'Alex Newiger', 'john-bacchi': 'John Bacchi', 'katherine-talent': 'Katherine', 'scott-n': 'Scott N' };
const DATA = path.join(os.homedir(), 'gtm-command-center/data');
const canonical = value => JSON.stringify(ordered(value));
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
  return value;
}
export const researchSha256 = value => createHash('sha256').update(canonical(value)).digest('hex');
const textHash = text => createHash('sha256').update(text).digest('hex');
const remoteClaim = receipt => receipt?.transport === 'hermes_codex_remote' || receipt?.provider === 'openai-codex'
  || receipt?.model_digest_verification === 'not_applicable_remote_provider';
const verifiedInferenceIdentity = (receipt, request) => remoteClaim(receipt)
  ? isRemoteResearchReceipt(receipt, request) : !!receipt?.model_digest;
const parse = (value, fallback = null) => { try { return JSON.parse(value); } catch { return fallback; } };
const instant = value => { const date = new Date(value ?? Date.now()); if (!Number.isFinite(date.getTime())) throw new Error('Invalid research clock'); return date.toISOString(); };
const tableExists = (db, table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
const localHour = iso => Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)));
export function readResearchScheduleRuntime(readFile = fs.readFileSync) {
  try {
    const config = JSON.parse(readFile(path.join(os.homedir(), '.config/byteport-human-job-router/runtime.json'), 'utf8'));
    return {
      fleet_dispatch_enabled: config?.fleet_dispatch_enabled === true,
      fleet_dispatch_research_continuous: config?.fleet_dispatch_research_continuous === true,
      fleet_dispatch_policy: config?.fleet_dispatch_policy,
    };
  } catch { return {}; }
}
export function researchSchedule(now, runtime = {}) {
  const continuous = runtime?.fleet_dispatch_enabled === true
    && runtime?.fleet_dispatch_research_continuous === true;
  const hour = localHour(now), open = continuous || hour >= 21 || hour < 7;
  let next = now;
  if (!open) {
    let time = Math.ceil(Date.parse(now) / 3_600_000) * 3_600_000;
    for (let i = 0; i < 48; i++, time += 3_600_000) if (localHour(new Date(time).toISOString()) === 21) { next = new Date(time).toISOString(); break; }
  }
  return { timezone: ZONE, ...(continuous ? { mode: 'continuous' } : {}), start_hour: continuous ? null : 21, end_hour: continuous ? null : 7, interval_seconds: 120, max_concurrent: 1, window_open: open, next_window_at: next };
}
function publicDomain(account) {
  try {
    const raw = String(account.domain || account.website || '').trim();
    if (!raw) return null;
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || isIP(host)
      || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
      || /(?:^|\.)(localhost|local|internal|test|invalid|example|onion)$/.test(host)) return null;
    return host;
  } catch { return null; }
}
function sourceDomainCandidate(account, sourceOwners, personSourceIds) {
  if (String(account.domain || '').trim() || String(account.website || '').trim()) return null;
  const companyName = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const expectedName = companyName(account.name);
  if (!expectedName) return null;
  const candidates = sourceOwners.filter(source => personSourceIds.has(source.source_record_id)
    && companyName(source.company || source.company_name || source.account_name) === expectedName && String(source.domain || '').trim());
  if (candidates.length < 2) return null;
  const domains = candidates.map(source => publicDomain({ domain: source.domain }));
  if (domains.some(domain => !domain) || new Set(domains).size !== 1) return null;
  return { domain: domains[0], domain_qualification: 'research_only_candidate_requires_public_verification',
    native_domain: account.domain ?? null, native_website: account.website ?? null,
    domain_provenance: candidates.map(source => ({ source_record_id: source.source_record_id, source_ref: source.source_ref, domain: domains[0] })) };
}
const FETCH_CODES = new Set(['public_source_scope_rejected', 'public_body_too_large', 'public_content_type_rejected', 'public_content_encoding_rejected',
  'public_get_timeout', 'public_dns_rejected', 'public_dns_not_found', 'public_dns_temporary_failure', 'public_connection_reset',
  'public_connection_refused', 'public_url_rejected', 'public_off_company_redirect', 'public_redirect_limit',
  'public_https_downgrade', 'public_no_usable_text', 'public_tls_rejected', 'public_content_decoding_failed', 'public_get_failed']);
function publicFetchFailure(evidence, prefix = 'public_evidence_unavailable') {
  // Preserve actionable categories, never arbitrary provider messages, page text,
  // query strings, or full URLs in the durable visible reason.
  const classify = error => {
    const code = typeof error?.code === 'string' ? error.code : '';
    if (FETCH_CODES.has(code) || /^public_http_[1-5]\d{2}$/.test(code)) return code;
    const status = error?.http_status ?? error?.status;
    if (Number.isInteger(status) && status >= 100 && status <= 599) return `public_http_${status}`;
    const detail = [code, error?.reason, error?.error, error?.message, typeof error === 'string' ? error : '']
      .filter(value => typeof value === 'string').map(value => value.slice(0, 512)).join(' ');
    const http = detail.match(/\bHTTP ([1-5]\d{2})\b/i); if (http) return `public_http_${http[1]}`;
    if (/exceeds byte limit|body too large/i.test(detail)) return 'public_body_too_large';
    if (/unsafe.*address|private.*address|non-global address/i.test(detail)) return 'public_dns_rejected';
    if (/off-company/i.test(detail)) return 'public_off_company_redirect';
    if (/credential|invalid public URL|known company website|public company HTTP/i.test(detail)) return 'public_url_rejected';
    if (/redirect limit|redirect lacks/i.test(detail)) return 'public_redirect_limit';
    if (/HTTPS downgrade/i.test(detail)) return 'public_https_downgrade';
    if (/content type/i.test(detail)) return 'public_content_type_rejected';
    if (/encoded response|content.encoding/i.test(detail)) return 'public_content_encoding_rejected';
    if (/no usable public company text/i.test(detail)) return 'public_no_usable_text';
    if (/ENOTFOUND/i.test(detail)) return 'public_dns_not_found';
    if (/EAI_AGAIN/i.test(detail)) return 'public_dns_temporary_failure';
    if (/ECONNRESET/i.test(detail)) return 'public_connection_reset';
    if (/ECONNREFUSED/i.test(detail)) return 'public_connection_refused';
    if (/timed? ?out|timeout|AbortError/i.test(detail)) return 'public_get_timeout';
    return 'public_get_failed';
  };
  const codes = [...new Set([...(Array.isArray(evidence?.errors) ? evidence.errors.slice(0, 3) : []), evidence?.reason].filter(Boolean).map(classify))];
  const specific = codes.filter(code => code !== 'public_get_failed');
  const reasons = specific.length ? specific : ['public_get_failed'];
  const reason = `${prefix}:${reasons.join(',')}`;
  return { reason, retry: publicRetryMode(reason) !== null };
}
function publicRetryMode(reason) {
  const codes = String(reason).replace(/^public_fetch_retry_limit_reached:/, '')
    .match(/^public_(?:evidence_unavailable|fetch_failed):(.+)$/)?.[1]?.split(',');
  if (!codes?.length) return null;
  const fast = code => ['public_get_failed', 'public_get_timeout', 'public_dns_temporary_failure',
    'public_connection_reset', 'public_connection_refused'].includes(code)
    || /^public_http_(?:408|425|429|500|502|503|504)$/.test(code);
  const slow = code => ['public_body_too_large', 'public_content_type_rejected', 'public_content_encoding_rejected',
    'public_dns_not_found', 'public_redirect_limit', 'public_no_usable_text'].includes(code)
    || /^public_http_(?:202|402|403|404|410)$/.test(code);
  // Any unsafe URL/DNS/redirect category prevents retry and alternate fetches.
  if (codes.some(code => !fast(code) && !slow(code))) return null;
  return codes.every(fast) ? 'fast' : 'slow';
}
function retryDelay(reason, attempts) {
  const slow = publicRetryMode(reason) === 'slow' || reason === 'source_quote_validation_failed';
  if (!slow && attempts <= BACKOFF.length) return BACKOFF[Math.max(0, attempts - 1)];
  return COOLDOWN[Math.min(COOLDOWN.length - 1, Math.max(0, attempts - (slow ? 1 : BACKOFF.length + 1)))];
}
// Native executionRouting hashes JSON.stringify(value), including string keys.
const receiptPath = key => path.join(DATA, 'execution-results/inference', `${textHash(JSON.stringify(key))}.json`);
function readReceipt(key) {
  try { return JSON.parse(fs.readFileSync(receiptPath(key), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Inference reservation is unreadable'); }
}
function publishResult(result) {
  const directory = path.join(DATA, 'execution-results/research');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Native inference hashes insertion-order JSON, so retain the request's exact
  // key order. result_sha256 independently uses stable sorted-key hashing.
  const file = path.join(directory, `${result.job_id}.json`), bytes = `${JSON.stringify(result)}\n`;
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, 'utf8') !== bytes) throw new Error('Immutable research outbox conflict');
    return file;
  }
  const temporary = path.join(directory, `.${result.job_id}.${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.linkSync(temporary, file); }
  catch (error) { if (error.code !== 'EEXIST' || fs.readFileSync(file, 'utf8') !== bytes) throw error; }
  finally { fs.unlinkSync(temporary); }
  const directoryFd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
  return file;
}
function ownerAlive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
function researchOwner(input) {
  const explicit = [...new Set(input.sourceOwners.map(source => source.owner_id).filter(id => LABELS[id]))];
  if (explicit.length === 1) return explicit[0];
  // Prefer a single specialist prep-layer owner (recruiting/events/gradient).
  // The preparation ledger already matched a source-backed play to this
  // account's people; that is a stronger, already-recorded signal than the
  // role/context keyword heuristic below. Alex is the commercial fallback and
  // never preempts a specialist; mixed specialist owners are left to the
  // heuristic rather than guessed.
  const prepSpecialists = [...new Set((input.preparation_owners || []).filter(id => id !== 'alex-newiger' && LABELS[id]))];
  if (prepSpecialists.length === 1) return prepSpecialists[0];
  const context = `${input.account.notes} ${canonical(input.sourceOwners)}`;
  const roles = input.contacts.filter(c => !c.do_not_contact && !c.suppressed).map(c => `${c.title || ''} ${c.persona_role || ''}`).join(' ');
  if (/network|infrastructure|platform|distributed|\bSRE\b|data engineer/i.test(roles) && /network|infrastructure|platform|distributed|\bSRE\b|data|cloud|engineering/i.test(context)) return 'john-bacchi';
  if (/recruit|talent|hiring|human resources/i.test(roles) && /recruit|talent|hiring|candidate/i.test(context)) return 'katherine-talent';
  if (/media|video|editor|production|community|event/i.test(roles) && /media|upload|video|community|event/i.test(context)) return 'scott-n';
  return 'alex-newiger';
}
function configuredEvents() {
  try { const content = JSON.parse(fs.readFileSync(path.join(DATA, 'research-opportunities.json'), 'utf8')); return Array.isArray(content.opportunities) ? content.opportunities : []; }
  catch { return []; }
}
function configuredResearchDomains(filename = 'verified-research-domains.json') {
  try {
    const file = path.join(DATA, filename);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 131_072) return null;
    const bytes = fs.readFileSync(file);
    if (bytes.length > 131_072) return null;
    return JSON.parse(bytes.toString('utf8'));
  } catch { return null; }
}
const evidenceDefault = async (name, args) => (await import('./research/overnightEvidence.js'))[name](args);

// Explicit dependency injection keeps verification entirely in-memory/offline.
export function createNightResearchEngine(dependencies = {}) {
  const database = dependencies.getDb || getDb;
  const clock = dependencies.now || (() => new Date().toISOString());
  const schedule = now => researchSchedule(now, dependencies.readScheduleRuntime?.() || {});
  const instance = dependencies.instanceId || randomUUID();
  const pid = dependencies.pid || process.pid;
  const alive = dependencies.isOwnerAlive || ownerAlive;
  const collect = dependencies.collectPublicEvidence || (args => evidenceDefault('collectPublicEvidence', args));
  const build = dependencies.buildExtractionRequest || (args => evidenceDefault('buildExtractionRequest', args));
  const validate = dependencies.validateExtraction || (args => evidenceDefault('validateExtraction', args));
  const propose = dependencies.proposeAssignments || (args => evidenceDefault('proposeAssignments', args));
  const infer = dependencies.executeRemoteResearchInference || dependencies.executeLocalInference
    || (async body => (await import('./executionRouting.js')).executeLocalInference(body));
  const chooseCapacityRoute = dependencies.chooseInferenceRoute || (async job => (await import('./executionRouting.js')).chooseInferenceRoute(job));
  const readInference = dependencies.readInferenceReceipt || readReceipt;
  const publish = dependencies.publishResult || publishResult;
  const reconcileLost = dependencies.reconcileLostInference || (async args => (await import('./executionRouting.js')).reconcileLostInference(args));
  const domainManifest = () => Object.hasOwn(dependencies, 'verifiedDomainsManifest')
    ? dependencies.verifiedDomainsManifest : configuredResearchDomains();
  const overrideManifest = () => Object.hasOwn(dependencies, 'verifiedResearchOverridesManifest')
    ? dependencies.verifiedResearchOverridesManifest : configuredResearchDomains('verified-research-overrides.json');
  const nowIso = value => instant(value ?? clock());
  let inFlight = false, timer = null;

  function initializeNightResearch() {
    const db = database();
    db.exec(`
      CREATE TABLE IF NOT EXISTS gtm_night_research_jobs (
        id TEXT PRIMARY KEY, account_id INTEGER NOT NULL, account_name TEXT NOT NULL, domain TEXT,
        owner_id TEXT NOT NULL, owner_label TEXT NOT NULL, priority INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('queued','running','retry_wait','completed','held')),
        hold_reason TEXT, next_attempt_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
        input_sha256 TEXT NOT NULL, latest_input_sha256 TEXT NOT NULL, account_json TEXT NOT NULL,
        contacts_json TEXT NOT NULL, preparation_ids_json TEXT NOT NULL, source_owners_json TEXT NOT NULL,
        sources_json TEXT, full_sources_json TEXT, request_json TEXT, inference_key TEXT, inference_receipt_json TEXT,
        current_run_id TEXT, lease_instance TEXT, lease_pid INTEGER, started_at TEXT, completed_at TEXT,
        model TEXT, node_name TEXT, result_id TEXT, outbox_path TEXT, outbox_published_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
        current INTEGER NOT NULL DEFAULT 1 CHECK(current IN (0,1)),
        supersedes_job_id TEXT,
        UNIQUE(account_id,input_sha256)
      );
      CREATE TABLE IF NOT EXISTS gtm_night_research_attempts (
        id TEXT PRIMARY KEY, job_id TEXT NOT NULL, attempt INTEGER NOT NULL, state TEXT NOT NULL,
        phase TEXT NOT NULL, input_sha256 TEXT NOT NULL, sources_json TEXT, request_json TEXT,
        inference_key TEXT, inference_receipt_json TEXT, reason TEXT, started_at TEXT NOT NULL, completed_at TEXT,
        UNIQUE(job_id,attempt)
      );
      CREATE TABLE IF NOT EXISTS gtm_night_research_results (
        id TEXT PRIMARY KEY, job_id TEXT NOT NULL UNIQUE, run_id TEXT NOT NULL UNIQUE,
        result_json TEXT NOT NULL, result_sha256 TEXT NOT NULL, completed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS gtm_night_research_control (
        id INTEGER PRIMARY KEY CHECK(id=1), active_job_id TEXT, last_started_at TEXT, last_cycle_at TEXT
      );
      INSERT OR IGNORE INTO gtm_night_research_control(id) VALUES(1);
    `);
    let columns = new Set(db.prepare('PRAGMA table_info(gtm_night_research_jobs)').all().map(column => column.name));
    if (!columns.has('full_sources_json')) db.exec('ALTER TABLE gtm_night_research_jobs ADD COLUMN full_sources_json TEXT');
    if (!columns.has('revision')) db.exec('ALTER TABLE gtm_night_research_jobs ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)');
    if (!columns.has('current')) db.exec('ALTER TABLE gtm_night_research_jobs ADD COLUMN current INTEGER NOT NULL DEFAULT 1 CHECK(current IN (0,1))');
    if (!columns.has('supersedes_job_id')) db.exec('ALTER TABLE gtm_night_research_jobs ADD COLUMN supersedes_job_id TEXT');
    const accountUnique = db.prepare("PRAGMA index_list('gtm_night_research_jobs')").all().some(index => index.unique && !index.partial
      && db.prepare(`PRAGMA index_info('${String(index.name).replaceAll("'", "''")}')`).all().length === 1
      && db.prepare(`PRAGMA index_info('${String(index.name).replaceAll("'", "''")}')`).get()?.name === 'account_id');
    if (accountUnique) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(`
          ALTER TABLE gtm_night_research_jobs RENAME TO gtm_night_research_jobs_legacy;
          DROP INDEX IF EXISTS idx_night_research_queue;
          CREATE TABLE gtm_night_research_jobs (
            id TEXT PRIMARY KEY, account_id INTEGER NOT NULL, account_name TEXT NOT NULL, domain TEXT,
            owner_id TEXT NOT NULL, owner_label TEXT NOT NULL, priority INTEGER NOT NULL,
            state TEXT NOT NULL CHECK(state IN ('queued','running','retry_wait','completed','held')),
            hold_reason TEXT, next_attempt_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
            input_sha256 TEXT NOT NULL, latest_input_sha256 TEXT NOT NULL, account_json TEXT NOT NULL,
            contacts_json TEXT NOT NULL, preparation_ids_json TEXT NOT NULL, source_owners_json TEXT NOT NULL,
            sources_json TEXT, full_sources_json TEXT, request_json TEXT, inference_key TEXT, inference_receipt_json TEXT,
            current_run_id TEXT, lease_instance TEXT, lease_pid INTEGER, started_at TEXT, completed_at TEXT,
            model TEXT, node_name TEXT, result_id TEXT, outbox_path TEXT, outbox_published_at TEXT,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
            current INTEGER NOT NULL DEFAULT 1 CHECK(current IN (0,1)),
            supersedes_job_id TEXT,
            UNIQUE(account_id,input_sha256)
          );
          INSERT INTO gtm_night_research_jobs (
            id,account_id,account_name,domain,owner_id,owner_label,priority,state,hold_reason,next_attempt_at,attempts,
            input_sha256,latest_input_sha256,account_json,contacts_json,preparation_ids_json,source_owners_json,
            sources_json,full_sources_json,request_json,inference_key,inference_receipt_json,current_run_id,lease_instance,
            lease_pid,started_at,completed_at,model,node_name,result_id,outbox_path,outbox_published_at,created_at,updated_at,
            revision,current,supersedes_job_id
          ) SELECT
            id,account_id,account_name,domain,owner_id,owner_label,priority,state,hold_reason,next_attempt_at,attempts,
            input_sha256,latest_input_sha256,account_json,contacts_json,preparation_ids_json,source_owners_json,
            sources_json,full_sources_json,request_json,inference_key,inference_receipt_json,current_run_id,lease_instance,
            lease_pid,started_at,completed_at,model,node_name,result_id,outbox_path,outbox_published_at,created_at,updated_at,
            revision,current,supersedes_job_id
          FROM gtm_night_research_jobs_legacy;
          DROP TABLE gtm_night_research_jobs_legacy;
        `);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_night_research_queue ON gtm_night_research_jobs(current,state,priority DESC,next_attempt_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_night_research_current_account ON gtm_night_research_jobs(account_id) WHERE current=1;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_night_research_account_input ON gtm_night_research_jobs(account_id,input_sha256);
    `);
    // Cover account lookups without repeatedly reading large preparation rows.
    if (tableExists(db, 'gtm_pipeline_jobs')) db.exec(`CREATE INDEX IF NOT EXISTS idx_gtm_pipeline_research_account
      ON gtm_pipeline_jobs(account_id,current,priority DESC,id,owner_id)`);
    return { initialized: true };
  }
  function nativeInput(account, db, manifest, timestamp, overrides = overrideManifest()) {
    const columns = new Set(db.prepare('PRAGMA table_info(contacts)').all().map(row => row.name));
    const extra = ['do_not_contact', 'suppressed', 'unsubscribed', 'status'].filter(column => columns.has(column));
    const contacts = db.prepare(`SELECT id,name,title,email,phone,linkedin,source,persona_role${extra.length ? `,${extra.join(',')}` : ''} FROM contacts WHERE account_id=? ORDER BY id`).all(account.id);
    const prep = tableExists(db, 'gtm_pipeline_jobs') ? db.prepare('SELECT id,owner_id,priority FROM gtm_pipeline_jobs WHERE account_id=? AND current=1 ORDER BY priority DESC,id').all(account.id) : [];
    const preparationOwners = [...new Set(prep.map(row => row.owner_id).filter(id => LABELS[id]))];
    const sourceRows = tableExists(db, 'gtm_source_records') ? db.prepare('SELECT id,contact_id,record_type,status,hold_reason,record_json,source_ref FROM gtm_source_records WHERE account_id=? ORDER BY id').all(account.id) : [];
    const sourceOwners = sourceRows.filter(row => ['inserted', 'matched'].includes(row.status) && (row.record_type !== 'person' || row.contact_id)).map(row => ({
      ...parse(row.record_json, {}), source_record_id: row.id, contact_id: row.contact_id, source_ref: row.source_ref,
    }));
    const candidateDomain = lookupVerifiedResearchOverride({ account, manifest: overrides, now: timestamp })
      || sourceDomainCandidate(account, sourceOwners,
      new Set(sourceRows.filter(row => row.record_type === 'person' && row.contact_id && ['inserted', 'matched'].includes(row.status)).map(row => row.id)))
      || lookupVerifiedResearchDomain({ account, manifest, now: timestamp });
    sourceOwners.push(...sourceReviewReferences(account.id));
    const contactHolds = new Set(sourceRows.filter(row => row.status === 'held' && row.hold_reason === 'source_suppression_present' && row.record_type === 'person' && row.contact_id).map(row => row.contact_id));
    for (const row of db.prepare("SELECT DISTINCT contact_id FROM call_log WHERE account_id=? AND outcome='not_interested' AND contact_id IS NOT NULL").all(account.id)) contactHolds.add(row.contact_id);
    for (const contact of contacts) if (contactHolds.has(contact.id)) contact.do_not_contact = true;
    const clean = { id: account.id, name: account.name, domain: publicDomain(account), website: String(account.website || '').trim(), notes: account.notes || '',
      ...(candidateDomain || {}),
      do_not_contact: !!account.do_not_contact || sourceRows.some(row => row.status === 'held' && row.hold_reason === 'source_suppression_present' && row.record_type === 'account'),
      blocked: account.status === 'blocked' || account.band === 'blocked' };
    return { account: clean, contacts, preparation_ids: prep.map(row => row.id), preparation_owners: preparationOwners, sourceOwners, priority: Math.max(0, ...prep.map(row => row.priority || 0)),
      hash: researchSha256({ account: clean, contacts, preparation_ids: prep.map(row => row.id), sourceOwners }) };
  }
  function reconcileResearchQueue({ now } = {}) {
    initializeNightResearch();
    const db = database(), timestamp = nowIso(now), manifest = domainManifest(), overrides = overrideManifest();
    let created = 0, updated = 0, unchanged = 0, revised = 0, reused = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const account of db.prepare('SELECT * FROM accounts ORDER BY id').all()) {
        const input = nativeInput(account, db, manifest, timestamp, overrides), old = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE account_id=? AND current=1 ORDER BY revision DESC LIMIT 1').get(account.id);
        const owner = researchOwner(input);
        const reason = input.account.do_not_contact || input.account.blocked ? 'account_suppression_present' : !input.account.domain ? 'missing_or_unsafe_public_domain' : null;
        if (old) {
          const inputChanged = old.input_sha256 !== input.hash;
          if (!inputChanged && (old.owner_id === owner || old.attempts > 0)) { unchanged++; continue; }
          // An active attempt retains its exact submitted input and reservation.
          // Once it becomes terminal, the changed input is admitted separately.
          const fetchRetryCanRevise = inputChanged && old.state === 'retry_wait' && mayReviseFetchRetry(old,
            db.prepare('SELECT id,state,phase,reason FROM gtm_night_research_attempts WHERE id=?').get(old.current_run_id));
          if (inputChanged && (old.state === 'running' || old.state === 'retry_wait' && !fetchRetryCanRevise)) {
            db.prepare('UPDATE gtm_night_research_jobs SET latest_input_sha256=?,updated_at=? WHERE id=?').run(input.hash, timestamp, old.id);
            updated++; continue;
          }
          // Attempted/final work remains immutable. Changed native input gets a
          // forward-only job revision with a fresh id and inference key.
          if (inputChanged && (old.state === 'completed' || old.attempts > 0 || old.inference_key)) {
            const prior = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE account_id=? AND input_sha256=? ORDER BY revision DESC LIMIT 1').get(account.id, input.hash);
            // The terminal row remains a self-consistent immutable snapshot.
            // The successor, not the historical row, carries the new input.
            db.prepare('UPDATE gtm_night_research_jobs SET current=0,latest_input_sha256=input_sha256,updated_at=? WHERE id=?').run(timestamp, old.id);
            if (prior && prior.id !== old.id) {
              db.prepare('UPDATE gtm_night_research_jobs SET current=1,latest_input_sha256=?,updated_at=? WHERE id=?').run(input.hash, timestamp, prior.id);
              reused++; updated++; continue;
            }
            const revision = Number(old.revision || 1) + 1;
            const id = `night-research-account-${account.id}-revision-${revision}-${input.hash.slice(0, 12)}`;
            db.prepare(`INSERT INTO gtm_night_research_jobs(id,account_id,account_name,domain,owner_id,owner_label,priority,state,hold_reason,input_sha256,latest_input_sha256,account_json,contacts_json,preparation_ids_json,source_owners_json,created_at,updated_at,revision,current,supersedes_job_id)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, account.id, account.name, input.account.domain, owner, LABELS[owner], input.priority,
              reason ? 'held' : 'queued', reason, input.hash, input.hash, canonical(input.account), canonical(input.contacts), canonical(input.preparation_ids), canonical(input.sourceOwners), timestamp, timestamp, revision, 1, old.id);
            created++; revised++; updated++; continue;
          }
          {
            db.prepare(`UPDATE gtm_night_research_jobs SET account_name=?,domain=?,input_sha256=?,latest_input_sha256=?,account_json=?,contacts_json=?,preparation_ids_json=?,source_owners_json=?,priority=?,owner_id=?,owner_label=?,state=?,hold_reason=?,updated_at=? WHERE id=?`)
              .run(account.name, input.account.domain, input.hash, input.hash, canonical(input.account), canonical(input.contacts), canonical(input.preparation_ids), canonical(input.sourceOwners), input.priority, owner, LABELS[owner], reason ? 'held' : 'queued', reason, timestamp, old.id);
          }
          updated++; continue;
        }
        db.prepare(`INSERT INTO gtm_night_research_jobs(id,account_id,account_name,domain,owner_id,owner_label,priority,state,hold_reason,input_sha256,latest_input_sha256,account_json,contacts_json,preparation_ids_json,source_owners_json,created_at,updated_at,revision,current)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(`night-research-account-${account.id}`, account.id, account.name, input.account.domain, owner, LABELS[owner], input.priority,
          reason ? 'held' : 'queued', reason, input.hash, input.hash, canonical(input.account), canonical(input.contacts), canonical(input.preparation_ids), canonical(input.sourceOwners), timestamp, timestamp, 1, 1);
        created++;
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { created, updated, unchanged, revised, reused,
      total: db.prepare('SELECT count(*) n FROM gtm_night_research_jobs WHERE current=1').get().n,
      historical_total: db.prepare('SELECT count(*) n FROM gtm_night_research_jobs').get().n };
  }
  function hydrate(row) {
    if (!row) return null;
    const { account_json, contacts_json, preparation_ids_json, source_owners_json, sources_json, full_sources_json, request_json, inference_receipt_json, ...rest } = row;
    return { ...rest, refresh_needed: row.latest_input_sha256 !== row.input_sha256,
      owner_assignment_scope: 'research_coordination_not_sender_or_account_dispatch', business_completion_confirmed: false,
      contact_ids: parse(contacts_json, []).map(c => c.id), preparation_ids: parse(preparation_ids_json, []) };
  }
  function listNightResearchJobs({ state, status, owner, includeHistory = false, limit = 50, offset = 0 } = {}) {
    initializeNightResearch();
    limit = Number.isFinite(Number(limit)) ? Math.min(500, Math.max(1, Math.floor(Number(limit) || 50))) : 50;
    offset = Number.isFinite(Number(offset)) ? Math.max(0, Math.floor(Number(offset))) : 0;
    const filters = includeHistory ? [] : ['current=1'], args = [];
    if (state || status) { filters.push('state=?'); args.push(state || status); }
    if (owner) { filters.push('owner_id=?'); args.push(owner); }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '', db = database();
    return { rows: db.prepare(`SELECT * FROM gtm_night_research_jobs ${where} ORDER BY priority DESC,account_id,revision DESC LIMIT ? OFFSET ?`).all(...args, limit, offset).map(hydrate),
      total: db.prepare(`SELECT count(*) n FROM gtm_night_research_jobs ${where}`).get(...args).n, limit, offset };
  }
  function getNightResearchJob(id) {
    initializeNightResearch();
    const db = database(), row = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE id=?').get(id);
    if (!row) return null;
    const terminal = row.result_id ? db.prepare('SELECT * FROM gtm_night_research_results WHERE id=?').get(row.result_id) : null;
    const result = terminal ? parse(terminal.result_json) : null;
    return { ...hydrate(row), account: parse(row.account_json), contacts: parse(row.contacts_json, []), sources: parse(row.full_sources_json, []), source_windows: parse(row.sources_json, []),
      result, assignments: result?.assignments || [], inference_receipt: parse(row.inference_receipt_json),
      attempts_history: db.prepare('SELECT id,attempt,state,phase,reason,started_at,completed_at FROM gtm_night_research_attempts WHERE job_id=? ORDER BY attempt').all(id),
      result_integrity_verified: terminal ? researchSha256(Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'result_sha256'))) === terminal.result_sha256 : null };
  }
  function getNightResearchSummary() {
    initializeNightResearch();
    const db = database(), timestamp = nowIso(), jobs = { total: 0, queued: 0, running: 0, retry_wait: 0, completed: 0, held: 0 };
    for (const row of db.prepare('SELECT state,count(*) n FROM gtm_night_research_jobs WHERE current=1 GROUP BY state').all()) { jobs[row.state] = row.n; jobs.total += row.n; }
    const owners = Object.entries(LABELS).map(([id, label]) => ({ id, label, queued: 0, running: 0, completed: 0, held: 0, morning_candidates: 0, assignment_scope: 'research_proposals_not_sends' }));
    for (const row of db.prepare('SELECT owner_id,state,count(*) n FROM gtm_night_research_jobs WHERE current=1 GROUP BY owner_id,state').all()) {
      const owner = owners.find(o => o.id === row.owner_id);
      if (owner) owner[row.state === 'retry_wait' ? 'queued' : row.state] += row.n;
    }
    const assignmentRows = db.prepare("SELECT json_extract(result_json,'$.assignments') assignments_json FROM gtm_night_research_results").all();
    const candidateIds = new Map(owners.map(owner => [owner.id, new Set()]));
    for (const row of assignmentRows) for (const assignment of parse(row.assignments_json, [])) for (const id of assignment.contact_ids || []) candidateIds.get(assignment.owner_id)?.add(id);
    for (const owner of owners) owner.morning_candidates = candidateIds.get(owner.id).size;
    const recent = db.prepare(`SELECT job_id,run_id,completed_at,result_sha256,
      json_extract(result_json,'$.account_id') account_id,json_extract(result_json,'$.account_name') account_name,
      json_extract(result_json,'$.state') state,json_extract(result_json,'$.outcome') outcome,
      json_extract(result_json,'$.model') model,json_extract(result_json,'$.node_name') node_name,
      json_extract(result_json,'$.assessment_method') assessment_method,json_extract(result_json,'$.inference_started') inference_started,
      json_array_length(result_json,'$.sources') source_count,json_array_length(result_json,'$.findings') finding_count,
      json_array_length(result_json,'$.assignments') assignment_count FROM gtm_night_research_results ORDER BY completed_at DESC,id DESC LIMIT 20`).all();
    const control = db.prepare('SELECT * FROM gtm_night_research_control WHERE id=1').get(), timing = schedule(timestamp);
    return { state: control.active_job_id ? jobs.running ? 'running' : 'held' : timing.window_open ? 'ready' : 'scheduled', schedule: timing,
      jobs, owners, recent_results: recent.map(result => ({ ...result, research_task_completed: true, business_completion_confirmed: false })),
      holds: db.prepare("SELECT hold_reason,count(*) count FROM gtm_night_research_jobs WHERE current=1 AND state='held' GROUP BY hold_reason").all(),
      active_job_id: control.active_job_id, last_started_at: control.last_started_at,
      next_release_at: control.last_started_at ? new Date(Date.parse(control.last_started_at) + INTERVAL).toISOString() : timestamp,
      completion_scope: 'public_research_only', business_completion_confirmed: false, external_actions: 0, provider_mutations: 0, spend: 0 };
  }
  async function publishPending() {
    const db = database();
    for (const row of db.prepare("SELECT j.id,r.result_json FROM gtm_night_research_jobs j JOIN gtm_night_research_results r ON r.id=j.result_id WHERE j.outbox_published_at IS NULL").all()) {
      try {
        const file = await publish(parse(row.result_json));
        db.prepare('UPDATE gtm_night_research_jobs SET outbox_path=?,outbox_published_at=? WHERE id=?').run(file || 'accepted_by_result_publisher', nowIso(), row.id);
      } catch { /* Native completed result remains durable; same bytes are retried, never inference. */ }
    }
  }
  function endAttempt(row, reason, { retry = false, uncertain = false, receipt = null, now } = {}) {
    const db = database(), timestamp = nowIso(now), mayRetry = retry && !uncertain;
    const state = mayRetry ? 'retry_wait' : 'held';
    // Attempts remain monotonic. Exhausted fast retries enter a capped cooldown;
    // technical failures never become an unbounded tight loop or human gate.
    const heldReason = reason;
    const next = mayRetry ? new Date(Date.parse(timestamp) + retryDelay(reason, row.attempts)).toISOString() : null;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE gtm_night_research_jobs SET state=?,hold_reason=?,next_attempt_at=?,inference_receipt_json=?,updated_at=? WHERE id=?')
        .run(state, heldReason, next, receipt ? canonical(receipt) : row.inference_receipt_json || null, timestamp, row.id);
      db.prepare('UPDATE gtm_night_research_attempts SET state=?,reason=?,inference_receipt_json=?,completed_at=? WHERE id=?')
        .run(uncertain ? 'unknown' : state, heldReason, receipt ? canonical(receipt) : null, timestamp, row.current_run_id);
      if (!uncertain) db.prepare('UPDATE gtm_night_research_control SET active_job_id=NULL WHERE id=1 AND active_job_id=?').run(row.id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { state, job_id: row.id, reason: heldReason, next_attempt_at: next, no_automatic_resubmit: uncertain };
  }
  function expectedRequestHash(request) {
    const job = { ...request.routing_job, input_bytes: Buffer.byteLength(JSON.stringify(request.messages)) };
    return textHash(JSON.stringify({ job, messages: request.messages, max_tokens: request.max_tokens || 256 }));
  }
  async function completeEmptyCandidates(row, request, fullSources, now) {
    if (!isValidatedEmptyCandidateRequest({ request, account: parse(row.account_json), sources: fullSources, jobId: row.current_run_id })) return null;
    // Any pre-existing or unreadable reservation retains the normal inference
    // reconciliation path. A deterministic assessment cannot supersede it.
    try { if (await readInference(request.idempotency_key)) return null; } catch { return null; }
    const validation = await validate({ text: '{"selected_ids":[]}', sources: fullSources, request });
    if (validation?.valid !== true || !Array.isArray(validation.findings) || validation.findings.length !== 0) return null;
    if (!isValidatedEmptyCandidateRequest({ request, account: parse(row.account_json), sources: fullSources, jobId: row.current_run_id })) return null;
    const db = database(), completed = nowIso(now), sources = request.source_windows;
    db.exec('BEGIN IMMEDIATE');
    try {
      const fresh = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE id=?').get(row.id);
      const attempt = db.prepare('SELECT * FROM gtm_night_research_attempts WHERE id=?').get(row.current_run_id);
      const control = db.prepare('SELECT active_job_id FROM gtm_night_research_control WHERE id=1').get();
      if (!fresh || fresh.current !== 1 || fresh.state !== 'running' || fresh.revision !== row.revision
        || fresh.current_run_id !== row.current_run_id || fresh.lease_instance !== instance || fresh.lease_pid !== pid
        || fresh.input_sha256 !== row.input_sha256 || fresh.inference_key || fresh.request_json || fresh.result_id
        || control.active_job_id !== row.id || !attempt || attempt.job_id !== row.id || attempt.state !== 'running'
        || attempt.phase !== 'fetching' || attempt.attempt !== fresh.attempts || attempt.input_sha256 !== row.input_sha256
        || attempt.inference_key || attempt.inference_receipt_json || attempt.request_json) {
        db.exec('COMMIT'); return { state: 'busy', job_id: row.id, reason: 'deterministic_assessment_lease_changed' };
      }
      const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(row.account_id);
      if (!account || account.do_not_contact || account.status === 'blocked' || account.band === 'blocked'
        || fresh.latest_input_sha256 !== row.input_sha256
        || nativeInput(account, db, domainManifest(), completed).hash !== row.input_sha256) {
        db.exec('ROLLBACK'); return endAttempt(row, 'native_input_changed_during_research', { now: completed });
      }
      const contacts = parse(row.contacts_json, []), input = {
        schema_version: SCHEMA, job_id: row.id, run_id: row.current_run_id,
        account_id: row.account_id, account_name: row.account_name, owner_id: row.owner_id, state: 'completed', completed_at: completed,
        input_sha256: row.input_sha256, evidence_sha256: researchSha256(fullSources), sources: fullSources,
        source_windows: sources, source_windows_sha256: researchSha256(sources), extraction_request: request,
        extraction_request_sha256: researchSha256(request), findings: [], assignments: [],
        contact_ids: contacts.map(contact => contact.id), preparation_ids: parse(row.preparation_ids_json, []),
        outcome: 'no_qualified_signal_found', assessment_method: 'deterministic_empty_candidate_set',
        assessment_scope: 'No qualified candidate in the inspected bounded evidence; not a whole-site or account-wide conclusion.',
        icp_assessment: 'No candidate was available for selection; this does not establish ICP fit, intent or outreach eligibility.',
        inference_started: false, inference_receipt: null, inference_receipt_path: null, inference_key: null,
        model: null, node_id: null, node_name: null,
        completion_scope: 'public_research_only', research_task_completed: true, business_completion_confirmed: false, outreach_qualified: false,
        public_pages_fetched: fullSources.length, external_actions: 0, provider_mutations: 0, spend: 0,
        external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0,
      };
      const result = { ...input, result_sha256: researchSha256(input) }, id = `research-result-${result.result_sha256.slice(0, 28)}`;
      db.prepare('INSERT INTO gtm_night_research_results(id,job_id,run_id,result_json,result_sha256,completed_at) VALUES(?,?,?,?,?,?)')
        .run(id, row.id, row.current_run_id, JSON.stringify(result), result.result_sha256, completed);
      db.prepare(`UPDATE gtm_night_research_jobs SET state='completed',hold_reason=NULL,next_attempt_at=NULL,completed_at=?,updated_at=?,
        sources_json=?,full_sources_json=?,request_json=?,inference_key=NULL,inference_receipt_json=NULL,model=NULL,node_name=NULL,result_id=? WHERE id=?`)
        .run(completed, completed, canonical(sources), canonical(fullSources), JSON.stringify(request), id, row.id);
      db.prepare(`UPDATE gtm_night_research_attempts SET state='completed',phase='deterministic_empty_candidates',completed_at=?,
        sources_json=?,request_json=?,inference_key=NULL,inference_receipt_json=NULL WHERE id=?`)
        .run(completed, canonical(sources), JSON.stringify(request), row.current_run_id);
      db.prepare('UPDATE gtm_night_research_control SET active_job_id=NULL WHERE id=1 AND active_job_id=?').run(row.id);
      db.exec('COMMIT');
      await publishPending();
      return { state: 'completed', job_id: row.id, result, assignments: [], completion_scope: 'public_research_only', business_completion_confirmed: false };
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  }
  async function complete(row, receipt, now) {
    const request = parse(row.request_json), sources = parse(row.sources_json, []);
    let durable;
    try { durable = await readInference(row.inference_key); } catch { /* Missing/unreadable native completion is not success. */ }
    if (durable?.state !== 'completed') return endAttempt(row, 'durable_inference_completion_not_observed', { uncertain: true, receipt, now });
    if (durable.request_sha256 !== receipt.request_sha256 || durable.result_sha256 !== receipt.result_sha256 || durable.job_id !== receipt.job_id) return endAttempt(row, 'native_inference_receipt_mismatch', { receipt: durable, now });
    receipt = durable;
    if (!request || receipt.state !== 'completed' || receipt.idempotency_key !== row.inference_key || receipt.job_id !== request.routing_job.id
      || receipt.request_sha256 !== expectedRequestHash(request) || typeof receipt.result !== 'string'
      || receipt.result_sha256 !== textHash(receipt.result) || !receipt.node_id || !receipt.model || !verifiedInferenceIdentity(receipt, request)) {
      return endAttempt(row, 'inference_receipt_integrity_or_identity_failed', { receipt, now });
    }
    const validation = await validate({ text: receipt.result, sources, request });
    if (!validation?.valid || !Array.isArray(validation.findings)) return endAttempt(row, 'source_quote_validation_failed', { retry: true, receipt, now });
    const currentAccount = database().prepare('SELECT * FROM accounts WHERE id=?').get(row.account_id);
    if (!currentAccount || nativeInput(currentAccount, database(), domainManifest(), nowIso(now)).hash !== row.input_sha256) return endAttempt(row, 'native_input_changed_during_research', { receipt, now });
    const account = parse(row.account_json), contacts = parse(row.contacts_json, []), sourceOwners = parse(row.source_owners_json, []);
    const assignments = await propose({ account, contacts, findings: validation.findings, sources, sourceOwners, events: dependencies.events ?? configuredEvents() });
    if (!Array.isArray(assignments) || assignments.some(a => !LABELS[a.owner_id] || a.assignment_status !== 'proposed')) return endAttempt(row, 'assignment_contract_failed', { receipt, now });
    const completed = nowIso(now), input = { schema_version: SCHEMA, job_id: row.id, run_id: row.current_run_id,
      account_id: row.account_id, account_name: row.account_name, owner_id: row.owner_id, state: 'completed', completed_at: completed,
      input_sha256: row.input_sha256, evidence_sha256: researchSha256(parse(row.full_sources_json, sources)), sources: parse(row.full_sources_json, sources),
      source_windows: sources, source_windows_sha256: researchSha256(sources), extraction_request: request, findings: validation.findings, assignments,
      contact_ids: contacts.map(c => c.id), preparation_ids: parse(row.preparation_ids_json, []),
      outcome: validation.findings.length ? 'validated_source_findings' : 'no_qualified_signal_found',
      icp_assessment: 'Source findings require Byteport workflow qualification; legacy membership is not ICP proof.',
      inference_receipt: receipt, inference_receipt_path: receiptPath(row.inference_key), inference_key: row.inference_key,
      model: receipt.model, node_id: receipt.node_id, node_name: receipt.node_name || null,
      completion_scope: 'public_research_only', research_task_completed: true, business_completion_confirmed: false, outreach_qualified: false,
      public_pages_fetched: parse(row.full_sources_json, sources).length, external_actions: 0, provider_mutations: 0, spend: 0,
      external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0 };
    const result = { ...input, result_sha256: researchSha256(input) }, id = `research-result-${result.result_sha256.slice(0, 28)}`, db = database();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO gtm_night_research_results(id,job_id,run_id,result_json,result_sha256,completed_at) VALUES(?,?,?,?,?,?)')
        .run(id, row.id, row.current_run_id, JSON.stringify(result), result.result_sha256, completed);
      db.prepare("UPDATE gtm_night_research_jobs SET state='completed',hold_reason=NULL,next_attempt_at=NULL,completed_at=?,updated_at=?,model=?,node_name=?,result_id=?,inference_receipt_json=? WHERE id=?")
        .run(completed, completed, receipt.model, receipt.node_name || null, id, canonical(receipt), row.id);
      db.prepare("UPDATE gtm_night_research_attempts SET state='completed',phase='validated',completed_at=?,inference_receipt_json=? WHERE id=?").run(completed, canonical(receipt), row.current_run_id);
      db.prepare('UPDATE gtm_night_research_control SET active_job_id=NULL WHERE id=1 AND active_job_id=?').run(row.id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    await publishPending();
    return { state: 'completed', job_id: row.id, result, assignments, completion_scope: 'public_research_only', business_completion_confirmed: false };
  }
  async function recoverTechnicalResearchHolds({ now } = {}) {
    initializeNightResearch();
    const db = database(), timestamp = nowIso(now), recovered = [], skipped = [];
    if (db.prepare('SELECT active_job_id FROM gtm_night_research_control WHERE id=1').get().active_job_id)
      return { state: 'busy', recovered, skipped };
    const rows = db.prepare("SELECT * FROM gtm_night_research_jobs WHERE current=1 AND state='held' ORDER BY id").all();
    for (const row of rows) {
      const reason = row.hold_reason || '';
      const mode = publicRetryMode(reason);
      const preflight = ['transient_preflight_retry_limit_reached', 'preflight_failed_no_inference_submitted', 'no_qualified_local_route'].includes(reason);
      const validation = reason === 'source_quote_validation_failed';
      if (!mode && !preflight && !validation) continue;
      const attempt = db.prepare('SELECT * FROM gtm_night_research_attempts WHERE id=? AND job_id=?').get(row.current_run_id, row.id);
      const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(row.account_id);
      if (!account || account.do_not_contact || account.status === 'blocked' || !publicDomain(parse(row.account_json, {}))
        || nativeInput(account, db, domainManifest(), timestamp).hash !== row.input_sha256
        || !attempt || attempt.state !== 'held' || attempt.reason !== reason || !Number.isFinite(Date.parse(attempt.completed_at))
        || attempt.attempt !== row.attempts || attempt.input_sha256 !== row.input_sha256 || row.result_id) {
        skipped.push({ job_id: row.id, reason: 'terminal_attempt_or_current_input_not_verified' }); continue;
      }
      let safe = mode && attempt.phase === 'fetching' && !row.inference_key && !attempt.inference_key;
      if (!safe && (preflight || validation) && attempt.phase === 'inference_reserved' && row.inference_key === attempt.inference_key) {
        let receipt;
        try { receipt = await readInference(row.inference_key); }
        catch { skipped.push({ job_id: row.id, reason: 'inference_reservation_unreadable' }); continue; }
        if (preflight) {
          // Old terminal preflight attempts did not always persist a receipt.
          // Their matching native terminal reason proves no submission; any
          // contradictory running/unknown/completed receipt overrides it.
          safe = !receipt || receipt.state === 'held' || (receipt.state === 'failed' && receipt.inference_started === false);
          const snapshot = parse(row.inference_receipt_json);
          if (snapshot && snapshot.state !== 'held' && !(snapshot.state === 'failed' && snapshot.inference_started === false)) safe = false;
        } else {
          const request = parse(row.request_json), snapshot = parse(row.inference_receipt_json);
          safe = request?.routing_job?.id && Array.isArray(request.messages) && receipt?.state === 'completed' && receipt.idempotency_key === row.inference_key
            && receipt.job_id === request.routing_job?.id && receipt.request_sha256 === expectedRequestHash(request)
            && typeof receipt.result === 'string' && receipt.result_sha256 === textHash(receipt.result)
            && receipt.node_id && receipt.model && verifiedInferenceIdentity(receipt, request)
            && snapshot?.request_sha256 === receipt.request_sha256 && snapshot?.result_sha256 === receipt.result_sha256;
        }
      }
      if (!safe) { skipped.push({ job_id: row.id, reason: 'safe_terminal_inference_outcome_not_verified' }); continue; }
      const normalized = reason.replace(/^public_fetch_retry_limit_reached:/, '');
      const due = new Date(Math.max(Date.parse(timestamp), Date.parse(attempt.completed_at) + retryDelay(normalized, row.attempts))).toISOString();
      // Preserve terminal attempt bytes, inference keys, receipts and counters.
      // Rechecking the exact revision prevents racing another recovery process.
      const changed = db.prepare(`UPDATE gtm_night_research_jobs SET state='retry_wait',next_attempt_at=?,updated_at=?
        WHERE id=? AND current=1 AND state='held' AND current_run_id=? AND hold_reason=? AND input_sha256=?
        AND NOT EXISTS(SELECT 1 FROM gtm_night_research_control WHERE active_job_id IS NOT NULL)`)
        .run(due, timestamp, row.id, row.current_run_id, reason, row.input_sha256);
      if (changed.changes) recovered.push({ job_id: row.id, reason, next_attempt_at: due, attempts: row.attempts });
    }
    return { state: 'reconciled', recovered, skipped };
  }
  async function recover(now) {
    const db = database(), control = db.prepare('SELECT * FROM gtm_night_research_control WHERE id=1').get();
    if (!control.active_job_id) return null;
    const row = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE id=?').get(control.active_job_id);
    if (!row) return { state: 'held', reason: 'active_research_job_missing' };
    if (row.state === 'running' && row.lease_instance !== instance && alive(row.lease_pid)) return { state: 'busy', job_id: row.id };
    if (!row.inference_key) return endAttempt(row, 'interrupted_before_inference_submission', { retry: true, now });
    let receipt;
    try { receipt = await readInference(row.inference_key); }
    catch { return endAttempt(row, 'inference_reservation_unreadable', { uncertain: true, now }); }
    if (receipt?.state === 'completed') return complete(row, receipt, now);
    if (receipt?.state === 'failed' && receipt.inference_started === false) return endAttempt(row, 'preflight_failed_no_inference_submitted', { retry: true, receipt, now });
    if (receipt?.state === 'lost') return endAttempt(row, 'inference_outcome_lost_attempt_abandoned', { retry: true, receipt, now });
    if ((!receipt || receipt.state === 'unknown') && !remoteClaim(receipt || parse(row.inference_receipt_json))) {
      // Controlled recovery (byteport.lost-inference-reconciliation.v1): the
      // synchronous transport cannot deliver a terminal receipt after its
      // deadline. Once the policy age has passed and the executing node reads
      // back live and idle, the attempt is recorded as lost, never completed,
      // and this account re-queues as a new attempt under a new inference key.
      // A receipt file removed out of band is reconciled from the durable
      // attempt snapshot; without any snapshot the hold stays explicit.
      let lost = null;
      try { lost = await reconcileLost({ idempotencyKey: row.inference_key, fallbackReceipt: receipt || parse(row.inference_receipt_json), now: nowIso(now) }); }
      catch { /* The explicit unknown hold remains until evidence exists. */ }
      if (lost?.state === 'lost' && lost.receipt?.state === 'lost') return endAttempt(row, 'inference_outcome_lost_attempt_abandoned', { retry: true, receipt: lost.receipt, now });
    }
    return endAttempt(row, 'unknown_inference_outcome', { uncertain: true, receipt, now });
  }
  async function runNightResearchCycle({ now, force = false, jobId } = {}) {
    if (inFlight) return { state: 'busy', reason: 'research_cycle_already_active' };
    inFlight = true;
    let timestamp = nowIso(now);
    try {
      reconcileResearchQueue({ now: timestamp });
      await publishPending();
      const recovered = await recover(timestamp);
      if (recovered) return { ...recovered, reconciled_existing_attempt: true };
      await recoverTechnicalResearchHolds({ now: timestamp });
      const timing = schedule(timestamp);
      if (!force && !timing.window_open) return { state: 'scheduled', schedule: timing };
      const db = database();
      const capacityInputCurrent = row => {
        const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(row.account_id);
        return !!account && !account.do_not_contact && account.status !== 'blocked' && account.band !== 'blocked'
          && !!publicDomain(parse(row.account_json, {}))
          && nativeInput(account, db, domainManifest(), timestamp).hash === row.input_sha256;
      };
      // Advisory readiness only; the transaction below still serializes claims,
      // and executeLocalInference independently enforces current admission.
      const capacityCandidate = await prepareCapacityRetry({db,now:timestamp,jobId,chooseRoute:chooseCapacityRoute,isCurrent:capacityInputCurrent,readReceipt:dependencies.readCapacityReceipt || readReceipt});
      timestamp = nowIso(now);
      let row;
      db.exec('BEGIN IMMEDIATE');
      try {
        const control = db.prepare('SELECT * FROM gtm_night_research_control WHERE id=1').get();
        if (control.active_job_id) { db.exec('COMMIT'); return { state: 'busy', job_id: control.active_job_id }; }
        if (control.last_started_at && Date.parse(timestamp) - Date.parse(control.last_started_at) < INTERVAL) {
          db.exec('COMMIT'); return { state: 'paced', next_release_at: new Date(Date.parse(control.last_started_at) + INTERVAL).toISOString() };
        }
        row = db.prepare(`SELECT * FROM gtm_night_research_jobs WHERE current=1 AND state IN ('queued','retry_wait') AND (next_attempt_at IS NULL OR next_attempt_at<=?)${jobId ? ' AND id=?' : ''} ORDER BY priority DESC,account_id LIMIT 1`).get(timestamp, ...(jobId ? [jobId] : []));
        if (!row) row = revalidateCapacityRetry({db,candidate:capacityCandidate,now:timestamp,isCurrent:capacityInputCurrent,readReceipt:dependencies.readCapacityReceipt || readReceipt});
        if (!row) { db.exec('COMMIT'); return { state: 'idle', reason: 'no_eligible_account_research' }; }
        const attempt = row.attempts + 1, runId = `${row.id}-attempt-${attempt}`;
        db.prepare("UPDATE gtm_night_research_jobs SET state='running',attempts=?,current_run_id=?,lease_instance=?,lease_pid=?,started_at=?,updated_at=?,hold_reason=NULL,next_attempt_at=NULL,sources_json=NULL,request_json=NULL,inference_key=NULL WHERE id=?")
          .run(attempt, runId, instance, pid, timestamp, timestamp, row.id);
        db.prepare("INSERT INTO gtm_night_research_attempts(id,job_id,attempt,state,phase,input_sha256,started_at) VALUES(?,?,?,'running','fetching',?,?)").run(runId, row.id, attempt, row.input_sha256, timestamp);
        db.prepare('UPDATE gtm_night_research_control SET active_job_id=?,last_started_at=?,last_cycle_at=? WHERE id=1').run(row.id, timestamp, timestamp);
        db.exec('COMMIT');
        row = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE id=?').get(row.id);
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
      let evidence;
      try {
        const account = parse(row.account_json), options = dependencies.fetchImpl ? { fetchImpl: dependencies.fetchImpl } : {};
        const retrying = row.attempts > 1;
        evidence = await collect({ account, maxPages: retrying ? 1 : 2, ...options });
        if (retrying && account.domain_qualification !== 'research_only_verified_source_override' && (evidence?.state !== 'ready' || !evidence.sources?.length) && publicFetchFailure(evidence).retry) {
          // Try a bounded first-party alternate after a technical fetch failure.
          // The collector still enforces DNS, redirect, size and content limits.
          const alternate = `https://${row.domain}/${row.attempts % 2 ? 'company' : 'about'}`;
          evidence = await collect({ account: { ...account, website: alternate, domain_provenance: [] }, maxPages: 1, ...options });
        }
      }
      catch (error) {
        const failure = publicFetchFailure({ errors: [error] }, 'public_fetch_failed');
        return endAttempt(row, failure.reason, { retry: failure.retry, now: timestamp });
      }
      if (evidence?.state !== 'ready' || !evidence.sources?.length) {
        const failure = publicFetchFailure(evidence);
        return endAttempt(row, failure.reason, { retry: failure.retry, now: timestamp });
      }
      let request;
      try { request = await build({ jobId: row.current_run_id, account: parse(row.account_json), sources: evidence.sources }); }
      catch { return endAttempt(row, 'bounded_extraction_request_failed', { now: timestamp }); }
      if (!request?.routing_job || request.routing_job.id !== row.current_run_id || request.routing_job.bounded !== true
        || request.routing_job.supplied_input_complete !== true || request.routing_job.transformation !== 'extraction'
        || request.routing_job.class !== 'bounded_supplied_text' || !Array.isArray(request.messages) || !request.messages.length
        || Buffer.byteLength(JSON.stringify(request.messages)) > 4096 || request.max_tokens > 256 || request.tools?.length
        || !Array.isArray(request.source_windows) || !request.source_windows.length || typeof request.idempotency_key !== 'string'
        || request.source_windows.some(window => !evidence.sources.some(source => source.id === window.id && source.url === window.url && source.text.includes(window.text)))) return endAttempt(row, 'bounded_extraction_contract_failed', { now: timestamp });
      const deterministic = await completeEmptyCandidates(row, request, evidence.sources, now ?? clock());
      if (deterministic) return deterministic;
      // Persist the exact request and the windows actually shown to the model BEFORE calling it.
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE gtm_night_research_jobs SET sources_json=?,full_sources_json=?,request_json=?,inference_key=?,updated_at=? WHERE id=?')
          .run(canonical(request.source_windows), canonical(evidence.sources), JSON.stringify(request), request.idempotency_key, timestamp, row.id);
        db.prepare("UPDATE gtm_night_research_attempts SET phase='inference_reserved',sources_json=?,request_json=?,inference_key=? WHERE id=?")
          .run(canonical(request.source_windows), JSON.stringify(request), request.idempotency_key, row.current_run_id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      row = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE id=?').get(row.id);
      let receipt;
      try { receipt = await infer(request); }
      catch (error) {
        try { receipt = await readInference(row.inference_key); } catch { /* Remains uncertain. */ }
        if (!receipt && (error.inference_started === false || error.status === 400)) return endAttempt(row,
          error.status === 400 ? 'invalid_local_inference_request' : 'preflight_failed_no_inference_submitted', { retry: error.status !== 400, now: timestamp });
        if (!receipt) return endAttempt(row, 'unknown_inference_outcome', { uncertain: true, now: timestamp });
      }
      if (receipt?.state === 'completed') return complete(row, receipt, now ?? clock());
      if (receipt?.state === 'held') return endAttempt(row, 'no_qualified_local_route', { retry: true, receipt, now: timestamp });
      if (receipt?.state === 'failed' && receipt.inference_started === false) return endAttempt(row, 'preflight_failed_no_inference_submitted', { retry: true, receipt, now: timestamp });
      return endAttempt(row, 'unknown_inference_outcome', { uncertain: true, receipt, now: timestamp });
    } finally { inFlight = false; }
  }
  function startNightResearchRuntime() {
    initializeNightResearch(); reconcileResearchQueue();
    if (timer) return timer;
    const tick = () => runNightResearchCycle().catch(() => { /* Durable attempt is reconciled on the next cycle; no blind resubmit. */ });
    tick(); timer = setInterval(tick, INTERVAL); timer.unref?.(); return timer;
  }
  return { initializeNightResearch, reconcileResearchQueue, recoverTechnicalResearchHolds, getNightResearchSummary, listNightResearchJobs, getNightResearchJob, runNightResearchCycle, startNightResearchRuntime };
}
const engine = createNightResearchEngine({ readScheduleRuntime: readResearchScheduleRuntime });
export const initializeNightResearch = (...args) => engine.initializeNightResearch(...args);
export const reconcileResearchQueue = (...args) => engine.reconcileResearchQueue(...args);
export const recoverTechnicalResearchHolds = (...args) => engine.recoverTechnicalResearchHolds(...args);
export const getNightResearchSummary = (...args) => engine.getNightResearchSummary(...args);
export const listNightResearchJobs = (...args) => engine.listNightResearchJobs(...args);
export const getNightResearchJob = (...args) => engine.getNightResearchJob(...args);
export const runNightResearchCycle = (...args) => engine.runNightResearchCycle(...args);
export const startNightResearchRuntime = (...args) => engine.startNightResearchRuntime(...args);
