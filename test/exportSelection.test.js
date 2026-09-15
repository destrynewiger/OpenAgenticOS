import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import { buildApolloCsv, buildAmplemarketCsv } from '../src/exporter.js';

test('an empty explicit export selection never falls back to all contacts', () => {
  resetForTests();
  const account = db.createAccount({ name: 'Selection control', website: 'selection.example' });
  db.upsertContact(account.id, { name: 'Control Person', email: 'control@selection.example' });
  for (const build of [buildApolloCsv, buildAmplemarketCsv]) {
    assert.equal(build().count, 1, 'positive control: unspecified selection includes existing person');
    assert.equal(build([]).count, 0);
    assert.equal(build(db.listAccounts({ status: 'ready_to_sequence' }).map(a => a.id)).count, 0);
    db.updateAccount(account.id, { do_not_contact: 1 });
    assert.equal(build([account.id]).count, 0, 'suppression survives explicit selection');
    db.updateAccount(account.id, { do_not_contact: 0 });
  }
});
