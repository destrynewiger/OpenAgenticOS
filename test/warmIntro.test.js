import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetForTests, getDb, nowIso } from '../src/db.js';
import * as db from '../src/models.js';
import { importNetworkPeople, resolveContacts, buildIntroPaths } from '../src/network.js';
import { reconcilePeople, linkAffiliationsByCompanyKey, companyKey, companyKeysRelated } from '../src/reconcile.js';
import { isRealConnector, pruneNoisyIntroPaths, listWarmAccounts, warmSummaryForAccount } from '../src/warmAccounts.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

beforeEach(() => resetForTests());

// Write a temp brain file, return its path.
function brainFile(rows) {
  const p = path.join(os.tmpdir(), `brain-test-${Math.abs(rows.length * 7 + rows[0]?.weight || 1)}-${rows.map((r) => r.name).join('').length}.jsonl`);
  fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n'));
  return p;
}

test('companyKey + companyKeysRelated: bluejay ⊂ getbluejay related; short tokens not', () => {
  assert.equal(companyKey('Getbluejay'), 'getbluejay');
  assert.equal(companyKey('rohan@getbluejay.ai'), 'getbluejay');
  assert.ok(companyKeysRelated('bluejay', 'getbluejay'));
  assert.ok(companyKeysRelated('ergo', 'joinergo'));   // name-anchored reconcile case
  assert.ok(!companyKeysRelated('hr', 'hrblock'));      // short side < 4 → not anchored
  assert.ok(!companyKeysRelated('acme', 'globex'));     // unrelated
});

test('isRealConnector rejects brands, automated senders, single-token handles', () => {
  assert.ok(isRealConnector('Rohan Vasishth', 'rohan@getbluejay.ai'));
  assert.ok(!isRealConnector('Duolingo', 'hello@duolingo.com'));        // single token
  assert.ok(!isRealConnector('Your Benefits Center', 'noreply@x.com')); // automated
  assert.ok(!isRealConnector('', ''));
});

test('reconcilePeople unifies a split identity and preserves network weight', () => {
  // Account + its CRM contact (the Bluejay CEO).
  const acct = db.createAccount({ name: 'Bluejay', domain: '' });
  db.addContact(acct.id, { name: 'Rohan Vasishth', title: 'CEO & Co-Founder', persona_level: 'decision_maker' });
  // Network person from the brain, labelled with the near-but-not-equal company.
  importNetworkPeople({ file: brainFile([
    { name: 'Rohan Vasishth', email: 'rohan@getbluejay.ai', company: 'Getbluejay', weight: 39, last_seen: '2026-05-26', sources: ['gmail'] },
  ]) });
  resolveContacts();
  const before = getDb().prepare(`SELECT COUNT(*) c FROM person WHERE full_name = 'Rohan Vasishth'`).get().c;
  assert.equal(before, 2, 'starts split into two person rows');

  const merged = reconcilePeople();
  assert.equal(merged, 1);
  const rows = getDb().prepare(`SELECT * FROM person WHERE full_name = 'Rohan Vasishth'`).all();
  assert.equal(rows.length, 1, 'merged to one identity');
  assert.equal(rows[0].network_weight, 39, 'kept the network weight');
  const contact = db.listContacts(acct.id)[0];
  assert.equal(contact.known, 1, 'contact is now flagged known');
  assert.equal(Number(contact.person_id), rows[0].id);
});

test('end-to-end: warm account ranks by best path and names the connector', () => {
  const bluejay = db.createAccount({ name: 'Bluejay', domain: '' });
  db.addContact(bluejay.id, { name: 'Rohan Vasishth', title: 'CEO', persona_level: 'decision_maker' });
  const cold = db.createAccount({ name: 'Nobody Corp', domain: 'nobody.com' });
  db.addContact(cold.id, { name: 'Stranger Person', title: 'SRE' });

  importNetworkPeople({ file: brainFile([
    { name: 'Rohan Vasishth', email: 'rohan@getbluejay.ai', company: 'Getbluejay', weight: 39, last_seen: '2026-05-26', sources: ['gmail'] },
  ]) });
  resolveContacts();
  reconcilePeople();
  linkAffiliationsByCompanyKey();
  const paths = buildIntroPaths();
  pruneNoisyIntroPaths();

  assert.ok(paths.paths >= 1);
  const warm = listWarmAccounts({ limit: 10 });
  assert.equal(warm[0].name, 'Bluejay', 'warm account ranks first');
  assert.equal(warm[0].warm_via, 'Rohan Vasishth');
  assert.ok(warm[0].best_intro_score > 0);
  assert.ok(!warm.some((a) => a.name === 'Nobody Corp'), 'cold account has no warm path');

  const summary = warmSummaryForAccount(bluejay.id);
  assert.ok(['warm', 'connected', 'customer'].includes(summary.tier));
  assert.ok(summary.pathCount >= 1);
});

test('pruneNoisyIntroPaths removes paths whose connector is a brand', () => {
  const acct = db.createAccount({ name: 'Duolingo', domain: 'duolingo.com' });
  // Brand-only network "person" whose company maps to the account.
  importNetworkPeople({ file: brainFile([
    { name: 'Duolingo', email: 'noreply@duolingo.com', company: 'Duolingo', weight: 20, sources: ['gmail'] },
  ]) });
  resolveContacts();
  linkAffiliationsByCompanyKey();
  buildIntroPaths();
  const removed = pruneNoisyIntroPaths();
  assert.ok(removed >= 0);
  const left = getDb().prepare(`SELECT COUNT(*) c FROM intro_path`).get().c;
  assert.equal(left, 0, 'no warm path survives through a brand sender');
});
