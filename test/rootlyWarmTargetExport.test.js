import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeRootlyWarmTargetSnapshot } from '../src/rootlyWarmTargetExport.js';

test('writeRootlyWarmTargetSnapshot writes actionable and hold artifacts from a relationship snapshot', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-warm-export-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const relationshipSyncFile = path.join(root, 'relationship-sync-latest.json');
  const rootlyTargetsDir = path.join(root, 'rootly_pd_targets');
  const outDir = path.join(root, 'exports');
  const signalEngineAccountsFile = path.join(root, 'accounts.json');
  const pagerDutyTargetsFile = path.join(rootlyTargetsDir, 'pagerduty_customer_targets.md');

  fs.mkdirSync(rootlyTargetsDir, { recursive: true });
  fs.writeFileSync(relationshipSyncFile, JSON.stringify({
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
  }, null, 2));
  fs.writeFileSync(pagerDutyTargetsFile, [
    '### Tier 3, broad enterprise',
    '',
    '| Account | Why prioritize | Suggested angle |',
    '|---|---|---|',
    '| Reltio | Strong fit | Reliability and incident posture |',
  ].join('\n'));
  fs.writeFileSync(signalEngineAccountsFile, JSON.stringify([{ account: 'Harness' }], null, 2));
  fs.writeFileSync(path.join(rootlyTargetsDir, 'rootly_pd_master_send_control_2026-06-23.csv'), [
    'name,title,company',
    'Warm Person,VP Engineering,Asana',
  ].join('\n'));
  fs.writeFileSync(path.join(rootlyTargetsDir, 'rootly_pd_first8_apollo_import_ready.csv'), 'name,title,company\n');

  const out = writeRootlyWarmTargetSnapshot({
    relationshipSyncFile,
    rootlyTargetsDir,
    signalEngineAccountsFile,
    pagerDutyTargetsFile,
    outDir,
  });

  assert.equal(out.stats.actionableWarmTargets, 2);
  assert.equal(out.stats.alreadyQueued, 1);
  assert.equal(out.topAccounts[0]?.account, 'Reltio');
  assert.ok(fs.existsSync(out.csvFile));
  assert.ok(fs.existsSync(out.holdCsvFile));
  assert.ok(fs.existsSync(out.mdFile));

  const markdown = fs.readFileSync(out.mdFile, 'utf8');
  assert.match(markdown, /Reltio/);
  assert.match(markdown, /Harness/);
  assert.doesNotMatch(markdown, /\| Asana \|/);

  const holdCsv = fs.readFileSync(out.holdCsvFile, 'utf8');
  assert.doesNotMatch(holdCsv, /Asana/);
});
