import fs from 'node:fs';

function parseTierNumber(tier = '') {
  const match = String(tier || '').match(/tier\s+(\d+)/i);
  return match ? Number(match[1]) : 0;
}

function normalizeCompany(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(incorporated|corporation|corp|company|co|inc|ltd|llc|plc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function aliasKeys(name) {
  const raw = String(name || '').trim();
  if (!raw) return [];
  const pieces = raw
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
  const keys = new Set([normalizeCompany(raw)]);
  for (const part of pieces) {
    keys.add(normalizeCompany(part));
    const compact = normalizeCompany(part).replace(/\s+/g, '');
    if (compact) keys.add(compact);
  }
  return [...keys].filter(Boolean);
}

function normalizeFileDateKey(name = '') {
  const dated = String(name).match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (dated) return dated[1];
  return String(name);
}

export function findLatestMatchingFile(dir, pattern) {
  if (!dir || !pattern) return '';
  if (!fs.existsSync(dir)) return '';
  const files = fs.readdirSync(dir)
    .filter((name) => pattern.test(name))
    .sort((a, b) => normalizeFileDateKey(a).localeCompare(normalizeFileDateKey(b)));
  return files.at(-1) || '';
}

function bandBonus(band = '') {
  if (band === 'work_today') return 16;
  if (band === 'sequence_week') return 8;
  if (band === 'research_more') return 0;
  if (band === 'low') return -12;
  if (band === 'blocked') return -40;
  return 0;
}

function jjTierBonus(tier = '') {
  const n = parseTierNumber(tier);
  if (n === 1) return 30;
  if (n === 2) return 24;
  if (n === 3) return 18;
  return 0;
}

function recommendationBucket(score) {
  if (score >= 190) return 'source first';
  if (score >= 175) return 'strong next';
  if (score >= 150) return 'keep warm';
  return 'later';
}

function recommendationReason(row) {
  const reasons = [];
  if ((row.rootly_priority_tier || '').toLowerCase().startsWith('tier')) reasons.push('already on JJ target list');
  if ((row.icp_score || 0) >= 110) reasons.push('strong Rootly fit');
  else if ((row.icp_score || 0) >= 90) reasons.push('solid Rootly fit');
  if ((row.intro_score || 0) >= 75) reasons.push('very strong connector');
  else if ((row.intro_score || 0) >= 50) reasons.push('usable warm path');
  if ((row.path_count || 0) >= 8) reasons.push('multiple intro paths');
  if (row.already_in_signal_engine === 'yes') reasons.push('account already exists in Signal Engine');
  return reasons.slice(0, 3).join('; ');
}

function classifyExecutionLane(row) {
  if (row.already_in_master_send_or_first8 === 'yes') {
    return {
      execution_lane: 'already_queued',
      suggested_next_step: 'Use existing approved send row before sourcing net-new.',
    };
  }
  if (row.already_in_signal_engine === 'yes') {
    return {
      execution_lane: 'expand_signal_engine',
      suggested_next_step: 'Add 2-3 Rootly-fit contacts to the existing Signal Engine account.',
    };
  }
  if (row.on_jj_target_list === 'yes' || row.band === 'work_today') {
    return {
      execution_lane: 'stage_new_packet',
      suggested_next_step: 'Source 2-3 SRE, platform, or eng leaders and stage a new Rootly packet.',
    };
  }
  return {
    execution_lane: 'hold',
    suggested_next_step: 'Hold for later unless a stronger Rootly-fit signal shows up.',
  };
}

export function scoreWarmTarget(row) {
  const icp = Number(row.icp_score || 0);
  const intro = Number(row.intro_score || 0);
  const pathCount = Math.min(Number(row.path_count || 0) * 2, 20);
  const signalPenalty = row.already_in_signal_engine === 'yes' ? 8 : 0;
  return Math.round((icp * 0.9) + (intro * 0.9) + pathCount + bandBonus(row.band) + jjTierBonus(row.rootly_priority_tier) - signalPenalty);
}

export function annotateWarmTarget(row) {
  const rootlyPriorityScore = scoreWarmTarget(row);
  const lane = classifyExecutionLane(row);
  return {
    ...row,
    ...lane,
    rootly_priority_score: rootlyPriorityScore,
    recommendation_bucket: recommendationBucket(rootlyPriorityScore),
    recommendation_reason: recommendationReason(row),
  };
}

export function sortWarmTargets(rows) {
  return [...rows].sort((a, b) => {
    const scoreDiff = Number(b.rootly_priority_score || 0) - Number(a.rootly_priority_score || 0);
    if (scoreDiff) return scoreDiff;
    const introDiff = Number(b.intro_score || 0) - Number(a.intro_score || 0);
    if (introDiff) return introDiff;
    return Number(b.path_count || 0) - Number(a.path_count || 0);
  });
}

export function parsePagerDutyTargets(markdown) {
  const rows = markdown.split(/\r?\n/);
  const targets = [];
  let currentTier = '';

  for (const row of rows) {
    const trimmed = row.trim();
    const tierMatch = trimmed.match(/^###\s+(Tier\s+\d+.*?)$/i);
    if (tierMatch) {
      currentTier = tierMatch[1].trim();
      continue;
    }
    if (!trimmed.startsWith('|')) continue;
    if (/^(\|---|\| Account \|)/i.test(trimmed)) continue;
    const cols = trimmed
      .split('|')
      .slice(1, -1)
      .map((part) => part.trim());
    if (!cols.length) continue;
    const account = cols[0];
    if (!account || /^account$/i.test(account)) continue;
    targets.push({
      account,
      tier: currentTier || 'Unspecified',
      why_prioritize: cols[1] || '',
      suggested_angle: cols[2] || '',
    });
  }
  return targets;
}

export function buildRootlyWarmTargetSnapshot({
  relationshipSync,
  masterSend = [],
  first8 = [],
  extraQueuedRows = [],
  signalEngineAccounts = [],
  pagerDutyTargets = [],
}) {
  const queuedCompanies = new Set([
    ...masterSend.map((row) => row.company),
    ...first8.map((row) => row.account),
    ...extraQueuedRows.map((row) => row.company || row.account),
  ].flatMap(aliasKeys));

  const signalEngineCompanies = new Set(
    signalEngineAccounts.flatMap((row) => aliasKeys(row.account || row.company || row.name)),
  );

  const pagerDutyTargetByKey = new Map();
  for (const target of pagerDutyTargets) {
    for (const key of aliasKeys(target.account)) {
      pagerDutyTargetByKey.set(key, target);
    }
  }

  const rows = sortWarmTargets(
    (relationshipSync.warmAccounts || []).map((warm) => {
      const warmKeys = aliasKeys(warm.name);
      const jjTarget = warmKeys.map((key) => pagerDutyTargetByKey.get(key)).find(Boolean) || null;
      const inQueue = warmKeys.some((key) => queuedCompanies.has(key));
      const inSignalEngine = warmKeys.some((key) => signalEngineCompanies.has(key));
      return annotateWarmTarget({
        account: warm.name,
        icp_score: warm.icp_score,
        band: warm.band,
        intro_score: warm.best_intro_score,
        via: [warm.warm_via, warm.warm_company].filter(Boolean).join(' @ '),
        hops: warm.hops,
        path_count: warm.path_count,
        rationale: warm.rationale,
        on_jj_target_list: jjTarget ? 'yes' : 'no',
        rootly_priority_tier: jjTarget?.tier || '',
        why_prioritize: jjTarget?.why_prioritize || '',
        suggested_angle: jjTarget?.suggested_angle || '',
        already_in_master_send_or_first8: inQueue ? 'yes' : 'no',
        already_in_signal_engine: inSignalEngine ? 'yes' : 'no',
      });
    }),
  );

  const actionableRows = rows.filter(
    (row) => row.already_in_master_send_or_first8 !== 'yes' &&
      row.execution_lane !== 'hold' &&
      row.recommendation_bucket !== 'later',
  );
  const holdRows = rows.filter(
    (row) => row.already_in_master_send_or_first8 !== 'yes' && !actionableRows.includes(row),
  );

  return {
    rows,
    actionableRows,
    holdRows,
    stats: {
      warmAccountsReviewed: rows.length,
      alreadyQueued: rows.filter((row) => row.already_in_master_send_or_first8 === 'yes').length,
      alreadyInSignalEngine: rows.filter((row) => row.already_in_signal_engine === 'yes').length,
      actionableWarmTargets: actionableRows.length,
      holdWarmTargets: holdRows.length,
    },
  };
}
