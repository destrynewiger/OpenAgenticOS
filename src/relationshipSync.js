import fs from 'node:fs';
import path from 'node:path';
import { importRelationshipWorkspace } from './workspaceRelationshipImport.js';
import { importNetworkPeople, resolveContacts, buildIntroPaths, relationshipNetworkStats } from './network.js';
import { reconcilePeople, linkAffiliationsByCompanyKey, companyKey, companyKeysRelated } from './reconcile.js';
import { pruneNoisyIntroPaths, listWarmAccounts } from './warmAccounts.js';
import { rescoreAll } from './service.js';
import { parseCsvToObjects } from './csv.js';

const DEFAULT_DAILY_TARGETS_DIR = '/Users/destrynewiger/Documents/Daily Targets';
const DEFAULT_ROOTLY_TARGETS_DIR = '/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets';
const SEND_QUEUE_PATTERNS = [
  /^rootly_pd_manual_send_run_\d{4}-\d{2}-\d{2}\.csv$/,
  /^rootly_pd_master_send_control_\d{4}-\d{2}-\d{2}\.csv$/,
  /^rootly_pd_first8_apollo_import_ready\.csv$/,
  /^rootly_pd_apollo_direct_send_block_\d{4}-\d{2}-\d{2}\.csv$/,
  /^rootly_pd_apollo_canonical_short_window_packet_\d{4}-\d{2}-\d{2}\.csv$/,
  /^rootly_pd_apollo_send_now_top\d+_packet_\d{4}-\d{2}-\d{2}\.csv$/,
  /^rootly_pd_apollo_send_execution_packet_\d{4}-\d{2}-\d{2}\.csv$/,
];

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function normalize(value) {
  return clean(value).toLowerCase();
}

function relatedCompany(a, b) {
  const aKey = companyKey(a);
  const bKey = companyKey(b);
  return !!aKey && !!bKey && companyKeysRelated(aKey, bKey);
}

function findSendQueueFiles(rootlyTargetsDir) {
  if (!rootlyTargetsDir || !fs.existsSync(rootlyTargetsDir)) return '';
  const files = fs.readdirSync(rootlyTargetsDir)
    .filter((name) => SEND_QUEUE_PATTERNS.some((pattern) => pattern.test(name)))
    .sort();
  return files.map((name) => path.join(rootlyTargetsDir, name));
}

function buildSendQueueOverlap({ rootlyTargetsDir, warmAccounts }) {
  const files = findSendQueueFiles(rootlyTargetsDir);
  if (!files.length) {
    return {
      file: '',
      files: [],
      totalRows: 0,
      totalCompanies: 0,
      matchedAccounts: [],
      unmatchedWarmAccounts: warmAccounts.slice(0, 8),
    };
  }

  const records = [];
  const queueByCompany = new Map();
  for (const file of files) {
    const parsed = parseCsvToObjects(fs.readFileSync(file, 'utf8')).records;
    for (const row of parsed) {
      records.push(row);
      const company = clean(row.company || row.account);
      const key = companyKey(company);
      if (!key) continue;
      const existing = queueByCompany.get(key) || [];
      existing.push({
        name: clean(row.name || row.full_name),
        title: clean(row.title),
        company,
        send_stage: clean(row.send_stage || row.execution_lane),
        status: clean(row.status || row.send_result || row.row_status),
        provider_id: clean(row.provider_id),
        sent_at: clean(row.sent_at),
        linkedin_url: clean(row.linkedin_url),
        fit_reason: clean(row.fit_reason || row.recommendation_reason),
        evidence_or_note: clean(row.evidence_or_note || row.suggested_next_step),
        source_file: file,
      });
      queueByCompany.set(key, existing);
    }
  }

  const matchedAccounts = [];
  const unmatchedWarmAccounts = [];
  for (const account of warmAccounts) {
    const matchEntry = [...queueByCompany.entries()].find(([queueKey, prospects]) => {
      return queueKey === companyKey(account.name) || relatedCompany(prospects[0]?.company, account.name);
    });
    if (!matchEntry) {
      unmatchedWarmAccounts.push(account);
      continue;
    }
    const [, prospects] = matchEntry;
    matchedAccounts.push({
      account: account.name,
      best_intro_score: account.best_intro_score,
      warm_via: account.warm_via || '',
      warm_company: account.warm_company || '',
      hops: account.hops || '',
      path_count: account.path_count,
      prospects,
    });
  }

  return {
    file: files.at(-1) || '',
    files,
    totalRows: records.length,
    totalCompanies: queueByCompany.size,
    matchedAccounts,
    matchedCompanies: matchedAccounts.length,
    unmatchedWarmAccounts: unmatchedWarmAccounts.slice(0, 8),
  };
}

function writeSummaryArtifacts({ outDir, summary }) {
  if (!outDir) return;
  const peopleImported = Number(summary.network.imported.people || 0);
  const contactsResolved = Number(summary.network.resolved.contacts || 0);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'relationship-sync-latest.json'), JSON.stringify(summary, null, 2));
  const lines = [
    '# Relationship Sync Snapshot',
    '',
    `Generated: ${summary.generatedAt}`,
    '',
    '## Workspace import',
    '',
    `- Accounts touched: ${summary.workspace.accounts}`,
    `- Contacts imported: ${summary.workspace.contacts}`,
    `- Signals imported: ${summary.workspace.signals}`,
    `- Artifacts linked: ${summary.workspace.artifacts}`,
    '',
    '## Network refresh',
    '',
    `- People imported: ${peopleImported}`,
    `- Contacts resolved: ${contactsResolved}`,
    `- Identities reconciled: ${summary.network.reconciled}`,
    `- Company links added: ${summary.network.linked}`,
    `- Intro paths built: ${summary.network.paths.paths}`,
    `- Noisy paths pruned: ${summary.network.pruned}`,
    '',
    '## Warm accounts',
    '',
    '| Account | Intro score | Via | Hops | Paths |',
    '|---|---:|---|---:|---:|',
    ...summary.warmAccounts.map((row) =>
      `| ${row.name} | ${row.best_intro_score} | ${row.warm_via || '?'}${row.warm_company ? ` @ ${row.warm_company}` : ''} | ${row.hops || ''} | ${row.path_count} |`),
  ];
  if (summary.sendQueueOverlap.file) {
    lines.push(
      '',
      '## Rootly send-queue overlap',
      '',
      `- Queue files: ${summary.sendQueueOverlap.files.length}`,
      ...summary.sendQueueOverlap.files.map((file) => `- Included queue file: ${file}`),
      `- Queue rows: ${summary.sendQueueOverlap.totalRows}`,
      `- Queue companies: ${summary.sendQueueOverlap.totalCompanies}`,
      `- Warm accounts already in queue: ${summary.sendQueueOverlap.matchedCompanies}`,
      `- Warm accounts not yet in queue: ${summary.sendQueueOverlap.unmatchedWarmAccounts.length}`,
      '',
      '| Account | Intro score | Via | Queued prospects | Stages | Statuses |',
      '|---|---:|---|---:|---|---|',
      ...summary.sendQueueOverlap.matchedAccounts.map((row) => {
        const statuses = [...new Set(row.prospects.map((prospect) => prospect.status || 'pending'))].join(', ');
        const stages = [...new Set(row.prospects.map((prospect) => prospect.send_stage || ''))].filter(Boolean).join(', ');
        return `| ${row.account} | ${row.best_intro_score} | ${row.warm_via || '?'}${row.warm_company ? ` @ ${row.warm_company}` : ''} | ${row.prospects.length} | ${stages} | ${statuses} |`;
      }),
      '',
      '### Warm accounts not yet in the queue',
      '',
      '| Account | Intro score | Via | Hops | Paths |',
      '|---|---:|---|---:|---:|',
      ...summary.sendQueueOverlap.unmatchedWarmAccounts.map((row) =>
        `| ${row.name} | ${row.best_intro_score} | ${row.warm_via || '?'}${row.warm_company ? ` @ ${row.warm_company}` : ''} | ${row.hops || ''} | ${row.path_count} |`),
    );
    fs.writeFileSync(path.join(outDir, 'relationship-send-queue-overlap-latest.json'), JSON.stringify(summary.sendQueueOverlap, null, 2));
    const overlapLines = [
      '# Rootly Send Queue Overlap',
      '',
      `Generated: ${summary.generatedAt}`,
      '',
      `Queue files: ${summary.sendQueueOverlap.files.length}`,
      ...summary.sendQueueOverlap.files.map((file) => `Included queue file: ${file}`),
      `Queue rows: ${summary.sendQueueOverlap.totalRows}`,
      `Queue companies: ${summary.sendQueueOverlap.totalCompanies}`,
      '',
      '## Warm accounts already in queue',
      '',
      '| Account | Intro score | Via | Queued prospects | Stages | Statuses |',
      '|---|---:|---|---:|---|---|',
      ...summary.sendQueueOverlap.matchedAccounts.map((row) => {
        const statuses = [...new Set(row.prospects.map((prospect) => prospect.status || 'pending'))].join(', ');
        const stages = [...new Set(row.prospects.map((prospect) => prospect.send_stage || ''))].filter(Boolean).join(', ');
        return `| ${row.account} | ${row.best_intro_score} | ${row.warm_via || '?'}${row.warm_company ? ` @ ${row.warm_company}` : ''} | ${row.prospects.length} | ${stages} | ${statuses} |`;
      }),
      '',
      '## Warm accounts not yet in queue',
      '',
      '| Account | Intro score | Via | Hops | Paths |',
      '|---|---:|---|---:|---:|',
      ...summary.sendQueueOverlap.unmatchedWarmAccounts.map((row) =>
        `| ${row.name} | ${row.best_intro_score} | ${row.warm_via || '?'}${row.warm_company ? ` @ ${row.warm_company}` : ''} | ${row.hops || ''} | ${row.path_count} |`),
    ];
    fs.writeFileSync(path.join(outDir, 'relationship-send-queue-overlap-latest.md'), overlapLines.join('\n'));
  }
  fs.writeFileSync(path.join(outDir, 'relationship-sync-latest.md'), lines.join('\n'));
}

export function runRelationshipSync({
  dailyTargetsDir = DEFAULT_DAILY_TARGETS_DIR,
  rootlyTargetsDir = DEFAULT_ROOTLY_TARGETS_DIR,
  brainFile,
  warmLimit = 15,
  outDir,
} = {}) {
  const workspace = importRelationshipWorkspace({ dailyTargetsDir, rootlyTargetsDir });
  const imported = importNetworkPeople({ file: brainFile });
  const resolved = resolveContacts();
  const reconciled = reconcilePeople();
  const linked = linkAffiliationsByCompanyKey();
  const paths = buildIntroPaths();
  const pruned = pruneNoisyIntroPaths();
  const rescored = rescoreAll();
  const stats = relationshipNetworkStats();
  const warmAccounts = listWarmAccounts({ limit: warmLimit });
  const sendQueueOverlap = buildSendQueueOverlap({ rootlyTargetsDir, warmAccounts });

  const summary = {
    generatedAt: new Date().toISOString(),
    workspace,
    network: {
      imported,
      resolved,
      reconciled,
      linked,
      paths,
      pruned,
      stats,
    },
    rescored,
    warmAccounts,
    sendQueueOverlap,
  };

  writeSummaryArtifacts({ outDir, summary });
  return summary;
}
