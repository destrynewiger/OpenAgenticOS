import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { annotateWarmTarget, buildRootlyWarmTargetSnapshot, findLatestMatchingFile, parsePagerDutyTargets, sortWarmTargets } from '../src/rootlyWarmTargets.js';

test('warm target ranking favors Rootly fit plus real warm-path strength', () => {
  const rows = [
    {
      account: 'Bluejay',
      icp_score: 103,
      band: 'work_today',
      intro_score: 83,
      path_count: 4,
      rootly_priority_tier: '',
      already_in_signal_engine: 'no',
    },
    {
      account: 'Harness',
      icp_score: 118,
      band: 'work_today',
      intro_score: 53,
      path_count: 10,
      rootly_priority_tier: '',
      already_in_signal_engine: 'no',
    },
    {
      account: 'Reltio',
      icp_score: 125,
      band: 'work_today',
      intro_score: 53,
      path_count: 3,
      rootly_priority_tier: 'Tier 3, broad enterprise / operational software / logistics / media / gaming',
      already_in_signal_engine: 'no',
    },
    {
      account: 'Ergo',
      icp_score: 103,
      band: 'work_today',
      intro_score: 65,
      path_count: 4,
      rootly_priority_tier: '',
      already_in_signal_engine: 'no',
    },
  ].map(annotateWarmTarget);

  const ranked = sortWarmTargets(rows);
  assert.deepEqual(
    ranked.map((row) => row.account),
    ['Reltio', 'Bluejay', 'Harness', 'Ergo'],
  );
  assert.equal(ranked[0].recommendation_bucket, 'source first');
  assert.match(ranked[0].recommendation_reason, /JJ target list|strong Rootly fit/i);
});

test('parsePagerDutyTargets keeps tier metadata', () => {
  const rows = parsePagerDutyTargets([
    '### Tier 3, broad enterprise',
    '',
    '| Account | Why prioritize | Suggested angle |',
    '|---|---|---|',
    '| Reltio | Strong fit | Reliability and incident posture |',
  ].join('\n'));

  assert.equal(rows.length, 1);
  assert.equal(rows[0].account, 'Reltio');
  assert.match(rows[0].tier, /Tier 3/);
});

test('snapshot splits immediate action rows from warm holds', () => {
  const snapshot = buildRootlyWarmTargetSnapshot({
    relationshipSync: {
      warmAccounts: [
        {
          name: 'Reltio',
          icp_score: 125,
          band: 'work_today',
          best_intro_score: 53,
          warm_via: 'Don Bulmer',
          warm_company: 'Reltio',
          hops: 1,
          path_count: 3,
          rationale: 'Warm intro path',
        },
        {
          name: 'Best Buy',
          icp_score: 63,
          band: 'research_more',
          best_intro_score: 45,
          warm_via: 'Vishruth Vasistha',
          warm_company: 'Best Buy',
          hops: 1,
          path_count: 9,
          rationale: 'Warm intro path',
        },
        {
          name: 'TradingView',
          icp_score: 33,
          band: 'low',
          best_intro_score: 43,
          warm_via: 'German Arutyunov',
          warm_company: 'TradingView',
          hops: 1,
          path_count: 9,
          rationale: 'Warm intro path',
        },
      ],
    },
    pagerDutyTargets: [
      {
        account: 'Reltio',
        tier: 'Tier 3, broad enterprise',
        why_prioritize: 'Strong fit',
        suggested_angle: 'Reliability and incident posture',
      },
    ],
  });

  assert.deepEqual(
    snapshot.actionableRows.map((row) => row.account),
    ['Reltio'],
  );
  assert.equal(snapshot.actionableRows[0].execution_lane, 'stage_new_packet');
  assert.deepEqual(snapshot.holdRows.map((row) => row.account), ['Best Buy', 'TradingView']);
  assert.equal(snapshot.stats.actionableWarmTargets, 1);
  assert.equal(snapshot.stats.holdWarmTargets, 2);
});

test('signal engine accounts move to the expand lane', () => {
  const snapshot = buildRootlyWarmTargetSnapshot({
    relationshipSync: {
      warmAccounts: [
        {
          name: 'Harness',
          icp_score: 118,
          band: 'work_today',
          best_intro_score: 53,
          warm_via: 'Gleb Brichko',
          warm_company: 'Harness',
          hops: 1,
          path_count: 10,
          rationale: 'Warm intro path',
        },
      ],
    },
    signalEngineAccounts: [{ account: 'Harness' }],
  });

  assert.equal(snapshot.actionableRows.length, 1);
  assert.equal(snapshot.actionableRows[0].execution_lane, 'expand_signal_engine');
});

test('extra queued rows keep staged accounts out of net-new actions', () => {
  const snapshot = buildRootlyWarmTargetSnapshot({
    relationshipSync: {
      warmAccounts: [
        {
          name: 'Asana',
          icp_score: 122,
          band: 'work_today',
          best_intro_score: 54,
          warm_via: 'Warm Person',
          warm_company: 'Asana',
          hops: 1,
          path_count: 4,
          rationale: 'Warm intro path',
        },
      ],
    },
    extraQueuedRows: [{ company: 'Asana' }],
  });

  assert.equal(snapshot.actionableRows.length, 0);
  assert.equal(snapshot.stats.alreadyQueued, 1);
});

test('send-now packet rows count as queued even when they use live-send headers', () => {
  const snapshot = buildRootlyWarmTargetSnapshot({
    relationshipSync: {
      warmAccounts: [
        {
          name: 'Discord',
          icp_score: 110,
          band: 'work_today',
          best_intro_score: 61,
          warm_via: 'Warm Person',
          warm_company: 'Discord',
          hops: 1,
          path_count: 5,
          rationale: 'Warm intro path',
        },
      ],
    },
    extraQueuedRows: [{ live_send_order: '1', name: 'Lance Bradley', company: 'Discord' }],
  });

  assert.equal(snapshot.actionableRows.length, 0);
  assert.equal(snapshot.stats.alreadyQueued, 1);
});

test('findLatestMatchingFile prefers the newest dated queue artifact', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-warm-targets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'rootly_pd_apollo_direct_send_block_2026-06-19.csv'), '');
  fs.writeFileSync(path.join(dir, 'rootly_pd_apollo_direct_send_block_2026-06-20.csv'), '');
  fs.writeFileSync(path.join(dir, 'rootly_pd_apollo_direct_send_block_2026-06-18.csv'), '');

  const latest = findLatestMatchingFile(dir, /^rootly_pd_apollo_direct_send_block_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.equal(latest, 'rootly_pd_apollo_direct_send_block_2026-06-20.csv');
});
