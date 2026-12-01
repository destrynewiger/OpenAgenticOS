import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import {
  buildIntroPaths,
  importNetworkPeople,
  listIntroPaths,
  resolveContacts,
  resolvePerson,
} from '../src/network.js';

beforeEach(() => resetForTests());

function writeJsonl(rows) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brain-people-')), 'people.jsonl');
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
  return file;
}

test('imports Brain people into the durable person graph', () => {
  db.createAccount({ name: 'Reltio', website: 'https://www.reltio.com' });
  const file = writeJsonl([{
    name: 'Don Bulmer',
    email: 'don.bulmer@reltio.com',
    company: 'Reltio',
    title: 'Strategic Advisor',
    sources: ['gmail'],
    sent_to: 3,
    recv_from: 0,
    first_seen: '2025-03-31',
    last_seen: '2025-04-04',
    weight: 9,
  }]);

  const out = importNetworkPeople({ file });

  assert.equal(out.people, 1);
  assert.equal(out.identities, 2);
  const hit = resolvePerson({ email: 'don.bulmer@reltio.com' });
  assert.equal(hit.matched_by, 'email');
  assert.equal(hit.person.in_network, 1);
  assert.equal(hit.person.current_company, 'Reltio');
  assert.equal(hit.person.network_weight, 9);
});

test('resolves account contacts by LinkedIn first and marks known contacts', () => {
  const account = db.createAccount({ name: 'Acme', website: 'https://acme.com' });
  db.addContact(account.id, {
    name: 'Casey Lee',
    title: 'VP Engineering',
    email: 'old@example.com',
    linkedin: 'https://www.linkedin.com/in/caseylee/?trk=foo',
    source: 'apollo',
  });
  const file = writeJsonl([{
    name: 'Casey Lee',
    email: 'casey@acme.com',
    linkedin: 'https://linkedin.com/in/caseylee',
    company: 'Acme',
    title: 'VP Engineering',
    weight: 64,
    sources: ['linkedin'],
  }]);
  importNetworkPeople({ file });

  const out = resolveContacts();

  assert.equal(out.contacts, 1);
  assert.equal(out.known, 1);
  const contact = db.listContacts(account.id)[0];
  assert.ok(contact.person_id);
  assert.equal(contact.known, 1);
  const hit = resolvePerson({ linkedin: 'https://linkedin.com/in/caseylee/' });
  assert.equal(hit.matched_by, 'linkedin');
  assert.equal(hit.person.primary_email, 'casey@acme.com');
});

test('builds direct and connector warm intro paths for a target account', () => {
  const account = db.createAccount({ name: 'Reltio', website: 'https://reltio.com' });
  db.addContact(account.id, {
    name: 'Praveen Grover',
    title: 'SVP Engineering',
    linkedin: 'https://linkedin.com/in/praveengrover',
    persona_level: 'department_head',
    source: 'amplemarket',
  });
  const file = writeJsonl([{
    name: 'Don Bulmer',
    email: 'don.bulmer@reltio.com',
    linkedin: 'https://www.linkedin.com/in/donbulmer',
    company: 'Reltio',
    title: 'Strategic Advisor',
    weight: 72,
    sources: ['gmail', 'linkedin'],
  }]);
  importNetworkPeople({ file });
  resolveContacts();

  const out = buildIntroPaths();
  const paths = listIntroPaths(account.id);
  const target = db.listContacts(account.id).find((row) => row.name === 'Praveen Grover');

  assert.equal(out.accounts, 1);
  assert.ok(paths.some((p) => p.hops === 1 && p.target_name === 'Don Bulmer'));
  assert.ok(paths.some((p) => p.hops === 2 && p.target_person === target.person_id));
  assert.equal(paths[0].target_account, account.id);
  assert.match(paths[0].rationale, /Don Bulmer|Praveen Grover/);
});
