import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import {
  buildRelationshipIntel,
  companyKey,
  scoreRelationship,
  summarizeRelationships,
} from '../src/relationship.js';
import { detailView } from '../src/service.js';

beforeEach(() => resetForTests());

test('companyKey normalizes domains and noisy company suffixes', () => {
  assert.equal(companyKey('https://www.Reltio.com/path'), 'reltio');
  assert.equal(companyKey('Reltio Inc.'), 'reltio');
  assert.equal(companyKey('ZipRecruiter, Inc.'), 'ziprecruiter');
});

test('scoreRelationship weights direct known people above weak file-only context', () => {
  const direct = scoreRelationship({
    knownPeople: [{ name: 'Sam Buyer', sources: ['gmail', 'linkedin'], interactionCount: 6 }],
    adjacentPeople: [],
    history: [{ kind: 'email_thread' }],
    files: [],
    signals: [],
  });
  const fileOnly = scoreRelationship({
    knownPeople: [],
    adjacentPeople: [],
    history: [],
    files: [{ path: '/tmp/Reltio.md' }],
    signals: [],
  });
  assert.ok(direct.score > fileOnly.score);
  assert.equal(direct.warmIntroLevel, 'strong');
  assert.equal(fileOnly.warmIntroLevel, 'cold');
});

test('buildRelationshipIntel dedupes known people, tracks history, and suggests a meeting-oriented action', () => {
  const account = db.createAccount({ name: 'Reltio', website: 'reltio.com', incident_stack: 'Slack, PagerDuty, Kubernetes' });
  db.addSignal(account.id, { kind: 'warm_account', label: 'Founder intro path', detail: 'Alex has a prior thread', source: 'unit' });
  db.addQuote(account.id, { quote: 'Reltio platform reliability note', source_name: 'local research' });
  db.addCallLog(account.id, null, { outcome: 'meeting_booked', note: 'Prior Rootly conversation with platform team.' });

  const intel = buildRelationshipIntel({
    account: db.getAccount(account.id),
    bundle: db.getAccountBundle(account.id),
    brainPeople: [
      { name: 'Sam Buyer', company: 'Reltio', sources: ['gmail'], sent_to: 2, recv_from: 3, subjects: ['Reltio intro'] },
      { name: 'Sam Buyer', company: 'Reltio, Inc.', sources: ['linkedin'], sent_to: 1, recv_from: 0, subjects: ['duplicate'] },
      { name: 'Chris Neighbor', company: 'Tanium', sources: ['gmail'], sent_to: 1, recv_from: 1, subjects: ['security ops'] },
    ],
    files: [
      { path: '/notes/Reltio Account Brief.md', label: 'Reltio Account Brief', source: 'vault' },
      { path: '/notes/Tanium call.md', label: 'Tanium call', source: 'vault' },
    ],
  });

  assert.equal(intel.account, 'Reltio');
  assert.equal(intel.knownPeople.length, 1);
  assert.equal(intel.knownPeople[0].name, 'Sam Buyer');
  assert.ok(intel.history.some((h) => h.kind === 'meeting_booked'));
  assert.ok(intel.files.some((f) => f.label === 'Reltio Account Brief'));
  assert.equal(intel.knownAccount, true);
  assert.match(intel.suggestedNextAction, /Ask Sam Buyer/i);
});

test('buildRelationshipIntel excludes mailbox labels from adjacent intro paths', () => {
  const account = db.createAccount({ name: 'Zepto', website: 'zepto.com', incident_stack: 'Kubernetes, data platform' });
  const intel = buildRelationshipIntel({
    account: db.getAccount(account.id),
    bundle: db.getAccountBundle(account.id),
    brainPeople: [
      {
        name: 'Wells Fargo Online',
        company: 'destrynewiger@gmail.com',
        email: 'alerts@notify.wellsfargo.com',
        sources: ['gmail'],
        subjects: ['Data platform notification'],
        messages: 886,
      },
      {
        name: 'Real Connector',
        company: 'Acme Ventures',
        title: 'Platform Partner',
        email: 'connector@acme.example',
        sources: ['gmail'],
        subjects: ['Zepto platform intro'],
        messages: 4,
      },
    ],
    files: [],
  });

  assert.equal(intel.adjacentPeople.length, 1);
  assert.equal(intel.adjacentPeople[0].name, 'Real Connector');
  assert.equal(intel.warmIntroOpportunities.length, 1);
  assert.equal(intel.relationshipScore, 6);
});

test('summarizeRelationships ranks accounts by relationship strength', () => {
  const warm = db.createAccount({ name: 'Reltio', website: 'reltio.com' });
  const cold = db.createAccount({ name: 'Unknown Co', website: 'unknown.example' });
  const out = summarizeRelationships({
    accounts: [db.getAccount(warm.id), db.getAccount(cold.id)],
    brainPeople: [{ name: 'Sam Buyer', company: 'Reltio', sources: ['gmail'], sent_to: 2 }],
    files: [],
    bundleForAccount: (id) => db.getAccountBundle(id),
  });
  assert.equal(out[0].account, 'Reltio');
  assert.ok(out[0].relationshipScore > out[1].relationshipScore);
});

test('detailView exposes relationship intelligence for the dashboard', () => {
  process.env.RELATIONSHIP_BRAIN_FILE = new URL('./fixtures/missing-people.jsonl', import.meta.url).pathname;
  const account = db.createAccount({ name: 'Reltio', website: 'reltio.com' });
  db.addSignal(account.id, { kind: 'warm_account', label: 'Known account', detail: 'Prior intro path', source: 'unit' });
  const detail = detailView(account.id, {
    brainPeople: [{ name: 'Sam Buyer', company: 'Reltio', sources: ['gmail'], sent_to: 1 }],
    files: [{ path: '/notes/reltio.md', label: 'Reltio notes', source: 'unit' }],
  });
  assert.equal(detail.relationshipIntel.account, 'Reltio');
  assert.equal(detail.relationshipIntel.knownAccount, true);
  assert.equal(detail.relationshipIntel.knownPeople[0].name, 'Sam Buyer');
});
