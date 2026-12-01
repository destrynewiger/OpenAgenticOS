import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import { runRelationshipSync } from '../src/relationshipSync.js';

beforeEach(() => resetForTests());

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test('runRelationshipSync imports workspace artifacts, rebuilds warm paths, and writes summary files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relationship-sync-'));
  const daily = path.join(root, 'Daily Targets');
  const rootly = path.join(root, 'rootly_pd_targets');
  const outDir = path.join(root, 'exports');
  const brain = path.join(root, 'people.jsonl');

  write(path.join(daily, 'rootly_signal_engine_v2', 'data', 'accounts.json'), JSON.stringify([{
    account: 'Bluejay',
    domain: 'getbluejay.ai',
    tier: 'Hot',
    primary_signal: 'Visible stack includes PagerDuty.',
    secondary_signal: 'Platform leadership mapped.',
    tech_stack: ['PagerDuty'],
    rootly_angle: 'Incidents move across multiple teams.',
    last_updated: '2026-06-20',
  }], null, 2));
  write(path.join(daily, 'rootly_signal_engine_v2', 'data', 'prospects.json'), JSON.stringify([{
    full_name: 'Rohan Vasishth',
    title: 'CEO & Co-Founder',
    company: 'Bluejay',
    company_domain: 'getbluejay.ai',
    linkedin_url: 'https://www.linkedin.com/in/rohanvasishth',
    email: 'not found',
    mobile: 'not found',
    primary_signal: 'Founder still close to reliability workflow.',
    why_them: 'Exec owner with platform context.',
    best_angle: 'Reduce manual incident coordination.',
    source: 'manual',
  }], null, 2));
  write(path.join(rootly, 'rootly_pd_manual_send_run_2026-06-16.csv'), [
    'send_order,master_global_order,send_stage,name,title,company,linkedin_url,apollo_person_id,profile_match_needed,message_chars,connection_request,fit_reason,evidence_or_note,send_result,provider_id,sent_at,reply_status,operator_notes',
    '1,1,1_ready_apollo_verified,Rohan Vasishth,CEO & Co-Founder,Bluejay,https://www.linkedin.com/in/rohanvasishth,,,120,"Would love to connect",Warm intro candidate,Verified,pending,,,,',
    '2,2,1_ready_apollo_verified,Jane Example,VP Engineering,Harness,https://www.linkedin.com/in/jane-example,,,120,"Would love to connect",Already queued,Verified,pending,,,,',
  ].join('\n'));
  fs.mkdirSync(rootly, { recursive: true });
  fs.writeFileSync(brain, `${JSON.stringify({
    name: 'Rohan Vasishth',
    email: 'rohan@getbluejay.ai',
    company: 'Getbluejay',
    weight: 46,
    sources: ['gmail'],
    last_seen: '2026-06-19',
  })}\n`);

  const out = runRelationshipSync({
    dailyTargetsDir: daily,
    rootlyTargetsDir: rootly,
    brainFile: brain,
    warmLimit: 5,
    outDir,
  });

  assert.equal(out.workspace.accounts, 1);
  assert.equal(out.network.reconciled, 1);
  assert.ok(out.network.stats.warmAccounts >= 1);
  assert.equal(out.warmAccounts[0]?.name, 'Bluejay');
  assert.equal(out.sendQueueOverlap.files.length, 1);
  assert.equal(out.sendQueueOverlap.matchedCompanies, 1);
  assert.equal(out.sendQueueOverlap.totalCompanies, 2);
  assert.equal(out.sendQueueOverlap.matchedAccounts[0]?.account, 'Bluejay');
  assert.equal(out.sendQueueOverlap.matchedAccounts[0]?.prospects[0]?.name, 'Rohan Vasishth');

  const account = db.listAccounts({ q: 'Bluejay' })[0];
  assert.ok(account);
  assert.ok(account.score > 0);

  assert.ok(fs.existsSync(path.join(outDir, 'relationship-sync-latest.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'relationship-sync-latest.md')));
  assert.ok(fs.existsSync(path.join(outDir, 'relationship-send-queue-overlap-latest.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'relationship-send-queue-overlap-latest.md')));
  assert.match(fs.readFileSync(path.join(outDir, 'relationship-sync-latest.md'), 'utf8'), /Rootly send-queue overlap/);
});
