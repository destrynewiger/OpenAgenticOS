import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsvToObjects, stringifyCsv } from './csv.js';
import {
  buildRootlyWarmTargetSnapshot,
  findLatestMatchingFile,
  parsePagerDutyTargets,
} from './rootlyWarmTargets.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = os.homedir();
const DEFAULT_OUT_DIR = path.join(ROOT, 'data', 'exports');

const EXTRA_QUEUE_FILE_SPECS = [
  {
    envName: 'ROOTLY_DIRECT_SEND_FILE',
    pattern: /^rootly_pd_apollo_direct_send_block_\d{4}-\d{2}-\d{2}\.csv$/,
  },
  {
    envName: 'ROOTLY_SEND_NOW_PACKET_FILE',
    pattern: /^rootly_pd_apollo_send_now_top\d+_packet_\d{4}-\d{2}-\d{2}\.csv$/,
  },
  {
    envName: 'ROOTLY_EXECUTION_PACKET_FILE',
    pattern: /^rootly_pd_apollo_send_execution_packet_\d{4}-\d{2}-\d{2}\.csv$/,
  },
  {
    envName: 'ROOTLY_CANONICAL_SHORT_WINDOW_FILE',
    pattern: /^rootly_pd_apollo_canonical_short_window_packet_\d{4}-\d{2}-\d{2}\.csv$/,
  },
  {
    envName: 'ROOTLY_MANUAL_SEND_RUN_FILE',
    pattern: /^rootly_pd_manual_send_run_\d{4}-\d{2}-\d{2}\.csv$/,
  },
];

function envOrDefault(name, fallback) {
  return String(process.env[name] || '').trim() || fallback;
}

function resolveRootlyQueueFile({ envName, dir, pattern, fallback = '' }) {
  const explicit = String(process.env[envName] || '').trim();
  if (explicit) return explicit;
  const latest = findLatestMatchingFile(dir, pattern);
  return latest ? path.join(dir, latest) : fallback;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readCsv(file) {
  return parseCsvToObjects(fs.readFileSync(file, 'utf8')).records;
}

function resolveQueueFiles({ dir, specs }) {
  const files = [];
  const seen = new Set();
  for (const spec of specs) {
    const file = resolveRootlyQueueFile({ envName: spec.envName, dir, pattern: spec.pattern });
    if (!file || seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    files.push(file);
  }
  return files;
}

function writeMarkdown({ generatedAt, rows, stats, file }) {
  const recommended = rows.slice(0, 4);
  const lines = [
    '# Rootly Warm Targets Snapshot',
    '',
    `Generated: ${generatedAt}`,
    '',
    '## Summary',
    '',
    `- Warm accounts reviewed: ${stats.warmAccountsReviewed}`,
    `- Warm accounts already in active send files: ${stats.alreadyQueued}`,
    `- Warm accounts already in Signal Engine: ${stats.alreadyInSignalEngine}`,
    `- Warm accounts surfaced for immediate action: ${stats.actionableWarmTargets}`,
    `- Warm accounts held for later review: ${stats.holdWarmTargets}`,
    '',
    '## Recommended now',
    '',
    ...(recommended.length
      ? recommended.map((row, index) => `${index + 1}. ${row.account} (${row.rootly_priority_score}) - ${row.recommendation_reason || row.suggested_next_step}`)
      : ['_No warm targets cleared the recommendation threshold yet._']),
    '',
    '## Immediate action warm targets',
    '',
    '| Account | Rootly priority | Tier | ICP band | Intro score | Via | Lane | Suggested next step |',
    '|---|---:|---|---|---:|---|---|---|',
    ...rows.map((row) => `| ${row.account} | ${row.rootly_priority_score} | ${row.rootly_priority_tier || 'Not on JJ list'} | ${row.band || '?'} | ${row.intro_score} | ${row.via || '?'} | ${row.execution_lane} | ${row.suggested_next_step} |`),
    '',
  ];

  if (!rows.length) {
    lines.splice(lines.length - 1, 0, '_No net-new warm targets found in the current sync snapshot._', '');
  }

  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

export function writeRootlyWarmTargetSnapshot({
  relationshipSyncFile = envOrDefault('RELATIONSHIP_SYNC_FILE', path.join(DEFAULT_OUT_DIR, 'relationship-sync-latest.json')),
  rootlyTargetsDir = envOrDefault('ROOTLY_TARGETS_DIR', path.join(HOME, '.openclaw', 'workspace', 'rootly_pd_targets')),
  pagerDutyTargetsFile = envOrDefault('PAGERDUTY_TARGETS_FILE', path.join(rootlyTargetsDir, 'pagerduty_customer_targets.md')),
  signalEngineAccountsFile = envOrDefault('ROOTLY_SIGNAL_ENGINE_ACCOUNTS_FILE', path.join(HOME, 'Documents', 'Daily Targets', 'rootly_signal_engine_v2', 'data', 'accounts.json')),
  outDir = envOrDefault('ROOTLY_WARM_TARGETS_OUT_DIR', DEFAULT_OUT_DIR),
} = {}) {
  const masterSendFile = resolveRootlyQueueFile({
    envName: 'ROOTLY_MASTER_SEND_FILE',
    dir: rootlyTargetsDir,
    pattern: /^rootly_pd_master_send_control_\d{4}-\d{2}-\d{2}\.csv$/,
  });
  const first8File = resolveRootlyQueueFile({
    envName: 'ROOTLY_FIRST8_FILE',
    dir: rootlyTargetsDir,
    pattern: /^rootly_pd_first8_apollo_import_ready\.csv$/,
    fallback: path.join(rootlyTargetsDir, 'rootly_pd_first8_apollo_import_ready.csv'),
  });
  const extraQueueFiles = resolveQueueFiles({
    dir: rootlyTargetsDir,
    specs: EXTRA_QUEUE_FILE_SPECS,
  });

  const relationshipSync = readJson(relationshipSyncFile);
  const masterSend = masterSendFile ? readCsv(masterSendFile) : [];
  const first8 = first8File && fs.existsSync(first8File) ? readCsv(first8File) : [];
  const extraQueuedRows = extraQueueFiles.flatMap((file) => readCsv(file));
  const signalEngineAccounts = readJson(signalEngineAccountsFile);
  const pagerDutyTargets = parsePagerDutyTargets(fs.readFileSync(pagerDutyTargetsFile, 'utf8'));
  const snapshot = buildRootlyWarmTargetSnapshot({
    relationshipSync,
    masterSend,
    first8,
    extraQueuedRows,
    signalEngineAccounts,
    pagerDutyTargets,
  });
  const { actionableRows, holdRows, stats } = snapshot;

  fs.mkdirSync(outDir, { recursive: true });
  const csvFile = path.join(outDir, 'rootly-warm-targets-latest.csv');
  const holdCsvFile = path.join(outDir, 'rootly-warm-targets-hold-latest.csv');
  const mdFile = path.join(outDir, 'rootly-warm-targets-latest.md');

  fs.writeFileSync(csvFile, stringifyCsv(actionableRows, [
    'account',
    'rootly_priority_score',
    'recommendation_bucket',
    'recommendation_reason',
    'execution_lane',
    'icp_score',
    'band',
    'intro_score',
    'via',
    'hops',
    'path_count',
    'on_jj_target_list',
    'rootly_priority_tier',
    'why_prioritize',
    'suggested_angle',
    'already_in_master_send_or_first8',
    'already_in_signal_engine',
    'suggested_next_step',
    'rationale',
  ]));
  fs.writeFileSync(holdCsvFile, stringifyCsv(holdRows, [
    'account',
    'rootly_priority_score',
    'recommendation_bucket',
    'recommendation_reason',
    'execution_lane',
    'icp_score',
    'band',
    'intro_score',
    'via',
    'hops',
    'path_count',
    'on_jj_target_list',
    'rootly_priority_tier',
    'why_prioritize',
    'suggested_angle',
    'already_in_master_send_or_first8',
    'already_in_signal_engine',
    'suggested_next_step',
    'rationale',
  ]));

  writeMarkdown({
    generatedAt: new Date().toISOString(),
    rows: actionableRows,
    stats,
    file: mdFile,
  });

  return {
    actionableRows,
    holdRows,
    inputFiles: {
      relationshipSync: relationshipSyncFile,
      pagerDutyTargets: pagerDutyTargetsFile,
      masterSend: masterSendFile,
      first8: first8File,
      extraQueueFiles,
      signalEngineAccounts: signalEngineAccountsFile,
    },
    csvFile,
    holdCsvFile,
    mdFile,
    stats,
    topAccounts: actionableRows.slice(0, 5).map((row) => ({
      account: row.account,
      rootly_priority_score: row.rootly_priority_score,
      execution_lane: row.execution_lane,
      intro_score: row.intro_score,
      on_jj_target_list: row.on_jj_target_list,
      tier: row.rootly_priority_tier || null,
    })),
  };
}
