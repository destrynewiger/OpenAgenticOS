#!/usr/bin/env node
// Deterministic Attio-vs-engine reconciliation. Reads Attio through the Composio CLI (read-only) and the
// engine database read-only; writes proposals to the attio and accounts queues; never touches Attio.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { propose, QUEUE_ROOT } from './proposal-queue.mjs';

const DB = process.env.DATABASE_FILE || path.join(process.env.HOME, 'gtm-command-center/data/gtm.db');
const CAP = Number(process.env.GAP_CAP || 150);
const STUB = /is a company with (a domain of|[0-9])/i;
const norm = d => String(d || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').trim();
const first = arr => (Array.isArray(arr) && arr.length) ? (arr[0].value ?? arr[0].option?.title ?? arr[0].domain ?? null) : null;

const findRecords = (o, depth = 0) => {
  if (depth > 6 || o == null) return null;
  if (Array.isArray(o)) return (o.length === 0 || (o[0] && typeof o[0] === 'object' && 'values' in o[0])) ? o : null;
  if (typeof o === 'object') { for (const v of Object.values(o)) { const r = findRecords(v, depth + 1); if (r) return r; } }
  return null;
};

function attioCompanies() {
  const out = []; let offset = 0;
  for (;;) {
    const raw = execFileSync('composio', ['execute', 'ATTIO_LIST_RECORDS', '-d', JSON.stringify({ object_type: 'companies', limit: 500, offset })],
      { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
    let parsed = JSON.parse(raw);
    if (parsed.successful === false) throw new Error(String(parsed.error || 'composio failure'));
    if (parsed.storedInFile && parsed.outputFilePath) parsed = JSON.parse(fs.readFileSync(parsed.outputFilePath, 'utf8'));
    const records = findRecords(parsed.data) || [];
    for (const r of records) out.push({
      record_id: r.id?.record_id, web_url: r.web_url, name: first(r.values?.name),
      domains: (r.values?.domains || []).map(d => norm(d.domain)).filter(Boolean),
      outbound_status: first(r.values?.outbound_status), stack_fit: first(r.values?.stack_fit),
      last_signal_date: first(r.values?.last_signal_date), description: first(r.values?.description),
      product_lifecycle: first(r.values?.product_lifecycle), source: first(r.values?.source),
      categories: (r.values?.categories || []).map(c => c.option?.title).filter(Boolean),
    });
    process.stderr.write(`attio page offset=${offset} records=${records.length}\n`);
    if (records.length < 500) break;
    offset += 500;
  }
  return out;
}

const db = new DatabaseSync(DB, { readOnly: true });
const accounts = db.prepare(`select a.*, (select max(detected_at) from signals s where s.account_id = a.id) as last_signal_at,
  (select count(*) from signals s where s.account_id = a.id) as signal_count from accounts a`).all();
const briefs = new Map();
for (const b of db.prepare('select * from account_briefs order by created_at').all()) briefs.set(b.account_id, b);
const attio = attioCompanies();
if (attio.length === 0) { console.error('no Attio companies returned; refusing to write proposals'); process.exit(3); }
const attioByDomain = new Map();
for (const c of attio) for (const d of c.domains) if (!attioByDomain.has(d)) attioByDomain.set(d, c);
const engineDomains = new Set(accounts.map(a => norm(a.domain)).filter(Boolean));

const counts = {}; const samples = {};
const add = (workflow, kind, target, proposed, evidence, notes) => {
  counts[kind] = (counts[kind] || 0) + 1;
  if ((counts[kind] || 0) > CAP) return;
  const row = propose(workflow, { kind, target, proposed, evidence, model: 'deterministic:attio-gap-report', notes });
  (samples[kind] ||= []).length < 10 && samples[kind].push(row);
};

for (const a of accounts) {
  const domain = norm(a.domain); if (!domain || a.do_not_contact) continue;
  const brief = briefs.get(a.id); const c = attioByDomain.get(domain);
  const evidence = [{ type: 'engine_account', account_id: a.id, status: a.status, band: a.band, score: a.score }];
  if (brief) evidence.push({ type: 'engine_brief', brief_id: brief.id, generated_by: brief.generated_by, created_at: brief.created_at });
  if (!c) {
    if (brief || ['work_today', 'this_week'].includes(a.band)) add('attio', 'create_company', { domain, name: a.name },
      { name: a.name, domains: [domain], source: 'Manual', outbound_status: brief ? 'Researching' : 'New',
        description: brief && !STUB.test(brief.company_overview || '') ? brief.company_overview : undefined },
      evidence, `engine ${a.status} / ${a.band}, ${a.signal_count} signals`);
    continue;
  }
  const target = { record_id: c.record_id, domain, name: c.name, web_url: c.web_url };
  if (!c.outbound_status && brief) add('attio', 'set_outbound_status', target, { outbound_status: 'Researching' }, evidence, 'brief exists, status empty');
  if (a.last_signal_at && (!c.last_signal_date || c.last_signal_date < a.last_signal_at.slice(0, 10))) {
    const sig = db.prepare('select label, url, detected_at from signals where account_id = ? order by detected_at desc limit 1').get(a.id);
    add('attio', 'set_last_signal_date', target, { last_signal_date: a.last_signal_at.slice(0, 10) },
      [...evidence, { type: 'engine_signal', label: sig?.label, url: sig?.url, detected_at: sig?.detected_at }], `attio has ${c.last_signal_date || 'none'}`);
  }
  if (!c.description && brief?.company_overview && !STUB.test(brief.company_overview)) add('attio', 'set_description', target, { description: brief.company_overview.slice(0, 1000) }, evidence, 'from engine brief');
  const note = [brief?.why_care, brief?.outbound_angle, brief?.call_prep_notes].filter(t => t && !STUB.test(t)).join('\n\n').trim();
  if (note.length > 80) add('attio', 'add_research_note', target, { title: `Engine research brief (${(brief.created_at || '').slice(0, 10)})`, note: note.slice(0, 1500) }, evidence, 'why-care, angle, call prep');
}
const attioOnly = attio.filter(c => c.domains.length && !c.domains.some(d => engineDomains.has(d)) && ['New', 'Researching'].includes(c.outbound_status || ''))
  .sort((x, y) => String(y.last_signal_date || '').localeCompare(String(x.last_signal_date || '')));
for (const c of attioOnly.slice(0, CAP)) add('accounts', 'queue_research', { record_id: c.record_id, domain: c.domains[0], name: c.name, web_url: c.web_url },
  { action: 'add to overnight research', outbound_status: c.outbound_status, last_signal_date: c.last_signal_date }, [{ type: 'attio_company', record_id: c.record_id, source: c.source }], 'in Attio, unknown to the engine');
counts.queue_research_total = attioOnly.length;

const summary = { generated_at: new Date().toISOString(), attio_companies: attio.length, attio_with_domain: attio.filter(c => c.domains.length).length,
  engine_accounts: accounts.length, engine_briefs: briefs.size, matched_by_domain: accounts.filter(a => attioByDomain.has(norm(a.domain))).length, cap_per_kind: CAP, counts };
fs.writeFileSync(path.join(QUEUE_ROOT, 'attio', `gap-summary-${summary.generated_at.slice(0, 10)}.json`), JSON.stringify(summary, null, 2));
const md = [`# Attio gap report, ${summary.generated_at.slice(0, 16).replace('T', ' ')} UTC`, '',
  `Attio companies: ${summary.attio_companies} (${summary.attio_with_domain} with a domain). Engine accounts: ${summary.engine_accounts} (${summary.engine_briefs} with briefs). Matched by domain: ${summary.matched_by_domain}.`, '',
  '| kind | proposals (capped per kind at ' + CAP + ') |', '|---|---|', ...Object.entries(counts).map(([k, v]) => `| ${k} | ${v} |`), ''];
for (const [kind, rows] of Object.entries(samples)) { md.push(`## ${kind}`, ''); for (const r of rows) md.push(`- \`${r.id}\` ${r.target.name || r.target.domain}: ${JSON.stringify(r.proposed).slice(0, 140)}`); md.push(''); }
md.push('Approve with `node ~/gtm-command-center/scripts/proposal-queue.mjs approve attio <id> [<id>...]`; the executor job applies approved rows and leaves receipts.');
fs.writeFileSync(path.join(QUEUE_ROOT, 'attio', 'latest.md'), md.join('\n'));
console.log(JSON.stringify(summary, null, 2));
