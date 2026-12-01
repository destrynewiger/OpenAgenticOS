import fs from 'node:fs';
import path from 'node:path';
import * as db from './models.js';
import { classifyAndAddContact, rescoreAccount } from './service.js';

const DEFAULT_DAILY_TARGETS_DIR = '/Users/destrynewiger/Documents/Daily Targets';
const DEFAULT_ROOTLY_TARGETS_DIR = '/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets';
const MAX_FILE_BYTES = 512 * 1024;

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function splitList(value) {
  return String(value || '')
    .split(/[,;|]+/)
    .map((part) => clean(part))
    .filter(Boolean);
}

function safeJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch { return ''; }
}

function fileDate(file) {
  const hit = String(file).match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (hit) return hit[1];
  try { return fs.statSync(file).mtime.toISOString().slice(0, 10); }
  catch { return ''; }
}

function snippet(text, query) {
  const source = String(text || '').replace(/\r/g, '');
  const lower = source.toLowerCase();
  const term = String(query || '').toLowerCase();
  const idx = term ? lower.indexOf(term) : -1;
  if (idx < 0) return clean(source.split('\n').find(Boolean) || '').slice(0, 180);
  return clean(source.slice(Math.max(0, idx - 80), idx + term.length + 160)).slice(0, 220);
}

function findLatestFile(dir, prefix, ext = '.json') {
  if (!fs.existsSync(dir)) return '';
  return fs.readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(ext))
    .sort()
    .at(-1) || '';
}

function addSignalOnce(accountId, kind, label, detail, source, confidence = 80) {
  const dupes = db.listSignals(accountId).find((row) =>
    row.kind === kind
    && clean(row.label).toLowerCase() === clean(label).toLowerCase()
    && clean(row.detail).toLowerCase() === clean(detail).toLowerCase()
    && clean(row.source).toLowerCase() === clean(source).toLowerCase());
  if (dupes) return null;
  return db.addSignal(accountId, { kind, label, detail, source, confidence });
}

function addTechOnce(accountId, tool, source, confidence = 80) {
  const normalized = clean(tool);
  if (!normalized) return null;
  const exists = db.listTech(accountId).find((row) => clean(row.tool).toLowerCase() === normalized.toLowerCase());
  if (exists) return exists;
  return db.addTech(accountId, {
    tool: normalized,
    category: /pagerduty|incident|status|rootly|opsgenie|jira|slack/i.test(normalized) ? 'incident' : 'other',
    source,
    confidence,
  });
}

function ensureAccount(name, domain = '') {
  const { account } = db.upsertAccount({
    name,
    website: domain || '',
  });
  return account;
}

function addArtifactAndActivity(accountId, { kind, title, file, source, summary, occurredAt, detail = '' }) {
  db.upsertAccountArtifact(accountId, {
    kind,
    title,
    path: file,
    source,
    summary,
  });
  db.addRelationshipActivity(accountId, {
    kind,
    title,
    detail: detail || summary,
    source,
    path: file,
    occurred_at: occurredAt,
    metadata: { file },
  });
}

function parseWhoToContactBlock(section = '') {
  const lines = String(section).split('\n');
  const out = [];
  for (const line of lines) {
    const match = line.match(/^- \[([^\]]+)\]\(([^)]+)\)\s*-\s*(.+)$/);
    if (!match) continue;
    out.push({
      name: clean(match[1]),
      linkedin: clean(match[2]),
      title: clean(match[3]),
    });
  }
  return out;
}

function parseMarkdownSections(text) {
  return String(text || '')
    .split(/^##\s+/m)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [heading, ...rest] = chunk.split('\n');
      return { heading: clean(heading), body: rest.join('\n').trim() };
    });
}

function importRootlySignalEngine({ dailyTargetsDir, summary }) {
  const dataDir = path.join(dailyTargetsDir, 'rootly_signal_engine_v2', 'data');
  const accountsFile = path.join(dataDir, 'accounts.json');
  const prospectsFile = path.join(dataDir, 'prospects.json');
  const sumbleName = findLatestFile(dataDir, 'sumble_briefs_', '.json');
  const sumbleFile = sumbleName ? path.join(dataDir, sumbleName) : '';

  const accounts = safeJsonFile(accountsFile);
  const prospects = safeJsonFile(prospectsFile);
  const sumble = sumbleFile ? safeJsonFile(sumbleFile) : null;
  if (!Array.isArray(accounts)) return;

  const byAccount = new Map();
  for (const accountRow of accounts) {
    const account = ensureAccount(accountRow.account, accountRow.domain || '');
    byAccount.set(clean(accountRow.account).toLowerCase(), account);
    summary.accountsTouched.add(account.id);
    summary.structuredAccounts++;

    if (!account.incident_stack && Array.isArray(accountRow.tech_stack) && accountRow.tech_stack.length) {
      db.updateAccount(account.id, { incident_stack: accountRow.tech_stack.join(', ') });
    }
    for (const tool of accountRow.tech_stack || []) if (addTechOnce(account.id, tool, 'rootly_signal_engine_v2', 90)) summary.tech++;

    addSignalOnce(account.id, 'source_priority', `${accountRow.tier || 'Target'} account from Rootly Signal Engine v2`, clean(accountRow.primary_signal), 'rootly_signal_engine_v2', 90) && summary.signals++;
    addSignalOnce(account.id, 'source_work_today', clean(accountRow.secondary_signal || accountRow.primary_signal || 'Visible-signal account snapshot'), clean(accountRow.rootly_angle), 'rootly_signal_engine_v2', 86) && summary.signals++;

    addArtifactAndActivity(account.id, {
      kind: 'account_snapshot',
      title: `${accountRow.account} visible-signal snapshot`,
      file: accountsFile,
      source: 'rootly_signal_engine_v2',
      summary: clean(accountRow.primary_signal || accountRow.secondary_signal || accountRow.rootly_angle),
      occurredAt: clean(accountRow.last_updated),
      detail: clean(accountRow.secondary_signal || accountRow.rootly_angle),
    });
    summary.activities++;
    summary.artifacts++;
  }

  if (Array.isArray(prospects)) {
    for (const prospect of prospects) {
      const account = byAccount.get(clean(prospect.company).toLowerCase()) || ensureAccount(prospect.company, prospect.company_domain || '');
      summary.accountsTouched.add(account.id);
      const contact = classifyAndAddContact(account.id, {
        name: clean(prospect.full_name),
        title: clean(prospect.title),
        email: clean(prospect.email) === 'not found' ? '' : clean(prospect.email),
        phone: clean(prospect.mobile) === 'not found' ? '' : clean(prospect.mobile),
        linkedin: clean(prospect.linkedin_url) === 'not found' ? '' : clean(prospect.linkedin_url),
        source: clean(prospect.source || 'rootly_signal_engine_v2'),
        confidence: 88,
      });
      summary.contacts++;
      db.upsertRelationshipEdge(account.id, {
        contact_id: contact?.id || null,
        kind: 'known_champion',
        label: `${prospect.full_name} surfaced in Rootly workflow`,
        detail: clean(prospect.why_them || prospect.best_angle || prospect.primary_signal),
        related_contact: clean(prospect.full_name),
        related_account: clean(prospect.company),
        related_domain: clean(prospect.company_domain),
        source: 'rootly_signal_engine_v2',
        strength: clean(prospect.email) !== 'not found' || clean(prospect.mobile) !== 'not found' ? 82 : 68,
        evidence: [prospectsFile],
      });
      summary.edges++;
      addSignalOnce(account.id, 'call_ready', `${prospect.full_name} mapped from Rootly Signal Engine`, clean(prospect.source), 'rootly_signal_engine_v2', 84) && summary.signals++;
      addArtifactAndActivity(account.id, {
        kind: 'prospect_snapshot',
        title: `${prospect.full_name} prospect snapshot`,
        file: prospectsFile,
        source: 'rootly_signal_engine_v2',
        summary: clean(prospect.primary_signal || prospect.best_angle),
        occurredAt: fileDate(prospectsFile),
        detail: clean(prospect.why_them || prospect.best_angle),
      });
      summary.activities++;
      summary.artifacts++;
    }
  }

  if (sumble && typeof sumble === 'object') {
    const records = Array.isArray(sumble) ? sumble : Object.values(sumble);
    for (const row of records) {
      const accountName = clean(row.company || row.account || row.requested?.slug || '');
      if (!accountName) continue;
      const account = byAccount.get(accountName.toLowerCase()) || db.listAccounts({ q: accountName }).find((candidate) => candidate.name.toLowerCase() === accountName.toLowerCase());
      if (!account) continue;
      const brief = row.brief || {};
      db.upsertRelationshipEdge(account.id, {
        kind: 'prior_relationship',
        label: `${account.name} has a Sumble fit brief`,
        detail: clean(brief.intel || brief.angle || row.fitLabel),
        related_account: account.name,
        source: 'sumble_brief',
        strength: 72,
        evidence: [sumbleFile],
      });
      summary.edges++;
      addArtifactAndActivity(account.id, {
        kind: 'sumble_brief',
        title: `${account.name} Sumble brief`,
        file: sumbleFile,
        source: 'sumble_brief',
        summary: clean(brief.angle || brief.intel || row.fitLabel),
        occurredAt: fileDate(sumbleFile),
        detail: clean(brief.best_fit_teams || brief.who_to_contact),
      });
      summary.activities++;
      summary.artifacts++;
    }
  }
}

function importDailyBriefs({ dailyTargetsDir, summary }) {
  const file = path.join(dailyTargetsDir, 'daily_account_briefs', `${fileDate(path.join(dailyTargetsDir, 'daily_account_briefs')) || '2026-06-18'}.md`);
  const dir = path.join(dailyTargetsDir, 'daily_account_briefs');
  if (!fs.existsSync(dir)) return;
  const target = fs.readdirSync(dir).filter((name) => name.endsWith('.md')).sort().at(-1);
  if (!target) return;
  const full = path.join(dir, target);
  const text = readText(full);
  for (const section of parseMarkdownSections(text)) {
    if (/^rootly daily target account briefs/i.test(section.heading)) continue;
    const account = db.listAccounts({ q: section.heading }).find((row) => row.name.toLowerCase() === section.heading.toLowerCase());
    if (!account) continue;
    summary.accountsTouched.add(account.id);
    const contacts = parseWhoToContactBlock(section.body);
    for (const person of contacts) {
      const contact = classifyAndAddContact(account.id, {
        name: person.name,
        title: person.title,
        linkedin: person.linkedin,
        source: 'daily_account_brief',
        confidence: 82,
      });
      summary.contacts++;
      db.upsertRelationshipEdge(account.id, {
        contact_id: contact?.id || null,
        kind: 'known_champion',
        label: `${person.name} named in daily account brief`,
        detail: person.title,
        related_contact: person.name,
        related_account: account.name,
        source: 'daily_account_brief',
        strength: 76,
        evidence: [full],
      });
      summary.edges++;
    }
    addArtifactAndActivity(account.id, {
      kind: 'daily_brief',
      title: `${account.name} daily account brief`,
      file: full,
      source: 'daily_account_brief',
      summary: snippet(section.body, "### What's the angle"),
      occurredAt: fileDate(full),
      detail: snippet(section.body, '### The Intel'),
    });
    summary.activities++;
    summary.artifacts++;
  }
}

function importEmailDrafts({ dailyTargetsDir, summary }) {
  const dir = path.join(dailyTargetsDir, 'alex_email_drafts');
  if (!fs.existsSync(dir)) return;
  const target = fs.readdirSync(dir).filter((name) => name.endsWith('.md')).sort().at(-1);
  if (!target) return;
  const full = path.join(dir, target);
  const text = readText(full);
  for (const section of parseMarkdownSections(text)) {
    if (/^alex email drafts/i.test(section.heading)) continue;
    const match = section.heading.match(/^(.*?)\s+-\s+(.*)$/);
    if (!match) continue;
    const accountName = clean(match[1]);
    const personName = clean(match[2]);
    const account = db.listAccounts({ q: accountName }).find((row) => row.name.toLowerCase() === accountName.toLowerCase());
    if (!account) continue;
    summary.accountsTouched.add(account.id);
    const linkedin = clean(section.body.match(/^LinkedIn:\s*(.+)$/m)?.[1] || '');
    const phone = clean(section.body.match(/^Mobile:\s*(.+)$/m)?.[1] || '');
    const email = clean(section.body.match(/^To:\s*(.+)$/m)?.[1] || '');
    const contact = classifyAndAddContact(account.id, {
      name: personName,
      title: '',
      linkedin: linkedin === 'not found' ? '' : linkedin,
      phone: phone === 'not found' ? '' : phone,
      email: email === 'not found' ? '' : email,
      source: 'alex_email_draft',
      confidence: 75,
    });
    summary.contacts++;
    db.upsertRelationshipEdge(account.id, {
      contact_id: contact?.id || null,
      kind: 'prior_outreach',
      label: `${personName} already has draft outreach`,
      detail: clean(section.body.match(/^Subject:\s*(.+)$/m)?.[1] || ''),
      related_contact: personName,
      related_account: account.name,
      source: 'alex_email_draft',
      strength: 70,
      evidence: [full],
    });
    summary.edges++;
    addArtifactAndActivity(account.id, {
      kind: 'email_draft',
      title: `${account.name} draft to ${personName}`,
      file: full,
      source: 'alex_email_draft',
      summary: snippet(section.body, 'Subject:'),
      occurredAt: fileDate(full),
      detail: snippet(section.body, `${personName},`),
    });
    summary.activities++;
    summary.artifacts++;
  }
}

function importRunLogs({ dailyTargetsDir, summary }) {
  const dir = path.join(dailyTargetsDir, 'rootly_signal_engine_v2', 'runs');
  if (!fs.existsSync(dir)) return;
  const target = fs.readdirSync(dir).filter((name) => name.endsWith('.md')).sort().at(-1);
  if (!target) return;
  const full = path.join(dir, target);
  const text = readText(full);
  for (const account of db.listAccounts()) {
    const name = clean(account.name);
    if (!name || !new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) continue;
    summary.accountsTouched.add(account.id);
    addArtifactAndActivity(account.id, {
      kind: 'run_log',
      title: `${account.name} run log mention`,
      file: full,
      source: 'rootly_signal_engine_v2',
      summary: snippet(text, account.name),
      occurredAt: fileDate(full),
      detail: snippet(text, account.name),
    });
    summary.activities++;
    summary.artifacts++;
  }
}

function scanWorkspaceMentions({ roots, summary }) {
  const accounts = db.listAccounts()
    .filter((account) => clean(account.name).length >= 4)
    .map((account) => ({
      account,
      nameRe: new RegExp(`\\b${clean(account.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
      domainRe: account.domain ? new RegExp(account.domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null,
    }));
  const files = [];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    for (const name of fs.readdirSync(root)) {
      const full = path.join(root, name);
      const stat = fs.statSync(full);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES || !/\.(md|csv|json)$/i.test(name)) continue;
      files.push(full);
    }
  }
  for (const file of files) {
    const text = readText(file);
    if (!text) continue;
    for (const item of accounts) {
      if (!item.nameRe.test(text) && !(item.domainRe && item.domainRe.test(text))) continue;
      summary.accountsTouched.add(item.account.id);
      db.upsertAccountArtifact(item.account.id, {
        kind: 'local_file',
        title: `${item.account.name} referenced in ${path.basename(file)}`,
        path: file,
        source: 'workspace_scan',
        summary: snippet(text, item.account.name),
      });
      summary.artifacts++;
    }
  }
}

export function importRelationshipWorkspace({
  dailyTargetsDir = DEFAULT_DAILY_TARGETS_DIR,
  rootlyTargetsDir = DEFAULT_ROOTLY_TARGETS_DIR,
} = {}) {
  const summary = {
    accountsTouched: new Set(),
    structuredAccounts: 0,
    contacts: 0,
    signals: 0,
    tech: 0,
    edges: 0,
    activities: 0,
    artifacts: 0,
  };

  importRootlySignalEngine({ dailyTargetsDir, summary });
  importDailyBriefs({ dailyTargetsDir, summary });
  importEmailDrafts({ dailyTargetsDir, summary });
  importRunLogs({ dailyTargetsDir, summary });
  scanWorkspaceMentions({
    roots: [
      path.join(dailyTargetsDir, 'rhona_founder_connects'),
      path.join(dailyTargetsDir, 'ias_strategy', '2026-06-10'),
      rootlyTargetsDir,
    ],
    summary,
  });

  for (const accountId of summary.accountsTouched) rescoreAccount(accountId);
  db.audit({
    action: 'import_relationship_workspace',
    source: 'workspace',
    result: `accounts ${summary.accountsTouched.size}, contacts ${summary.contacts}, signals ${summary.signals}, tech ${summary.tech}, edges ${summary.edges}, activities ${summary.activities}, artifacts ${summary.artifacts}`,
    confidence: 100,
  });
  return {
    accounts: summary.accountsTouched.size,
    structuredAccounts: summary.structuredAccounts,
    contacts: summary.contacts,
    signals: summary.signals,
    tech: summary.tech,
    edges: summary.edges,
    activities: summary.activities,
    artifacts: summary.artifacts,
  };
}
