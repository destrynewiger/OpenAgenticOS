import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from '../src/schema.js';
import { initializeSources, normalizeCoordinationContacts, reconcileSourceInputs, sourceCoverage } from '../src/sourceReconciliation.js';

const now = '2026-09-09T23:30:00Z';
const account = { account_name: 'Byteport candidate', domain: 'candidate.example', byteport_fit_context: 'Unverified workflow to research' };
const person = { company: account.account_name, domain: account.domain, name: 'Pat Example', title: 'Data Engineer', email: 'pat@candidate.example', linkedin_url: 'https://linkedin.com/in/pat-example' };
function database() { const db = new DatabaseSync(':memory:'); db.exec(SCHEMA); return db; }
function source(record_type, rows, overrides = {}) { return { source_id: `fixture_${record_type}`, source_kind: 'local_export', source_ref: 'fixture.csv', fingerprint: `${record_type}-v1`, record_type, rows, ...overrides }; }
function run(db, inputs, apply = true) { return reconcileSourceInputs(inputs, { database: db, apply, now }); }

test('Byteport intake is additive, native-linked and idempotent', () => {
  const db = database();
  const inputs = [source('account', [account]), source('person', [person])];
  const first = run(db, inputs);
  assert.equal(first.accounts_inserted, 1); assert.equal(first.contacts_inserted, 1);
  const rows = db.prepare('SELECT * FROM gtm_source_records').all();
  assert.equal(rows.length, 2); assert.ok(rows.every(row => row.account_id));
  assert.ok(rows.find(row => row.record_type === 'person').contact_id);
  assert.equal(JSON.parse(rows[0].record_json).unqualified_intent, true);
  assert.equal(JSON.parse(rows[0].record_json).native_provider_live, false);
  assert.equal(run(db, inputs).unchanged, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM contacts').get().n, 1);
  assert.equal(sourceCoverage({ database: db }).counts.byteport_linked_people, 1);
  db.close();
});

test('check mode never writes schema or native rows to target database', () => {
  const db = database();
  assert.equal(run(db, [source('account', [account])], false).accounts_inserted, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM accounts').get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='gtm_source_records'").get().n, 0);
  db.close();
});

test('existing suppression and all legacy fields survive intact', () => {
  const db = database();
  db.prepare('INSERT INTO accounts(name,domain,website,score,band,status,do_not_contact,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(account.account_name, account.domain, account.domain, 999, 'work_today', 'blocked', 1, 'operator note', now, now);
  const before = db.prepare('SELECT * FROM accounts').get();
  const result = run(db, [source('person', [person])]);
  assert.equal(result.held, 1); assert.equal(result.contacts_inserted, 0);
  assert.deepEqual(db.prepare('SELECT * FROM accounts').get(), before);
  assert.equal(db.prepare('SELECT hold_reason FROM gtm_source_records').get().hold_reason, 'existing_account_suppression');
  db.close();
});

test('different known domain for exact company name is quarantined', () => {
  const db = database(); run(db, [source('account', [account])]);
  const result = run(db, [source('person', [{ ...person, domain: 'different.example' }])]);
  assert.equal(result.held, 1); assert.equal(result.contacts_inserted, 0);
  assert.equal(db.prepare("SELECT hold_reason FROM gtm_source_records WHERE record_type='person'").get().hold_reason, 'account_name_domain_conflict');
  db.close();
});

test('cross-account strong person identity is not reassigned', () => {
  const db = database(); run(db, [source('person', [person])]);
  const result = run(db, [source('person', [{ ...person, company: 'Other company', domain: 'other.example' }], { source_id: 'another_source' })]);
  assert.equal(result.held, 1); assert.equal(result.contacts_inserted, 0);
  assert.equal(db.prepare("SELECT hold_reason FROM gtm_source_records WHERE source_id='another_source'").get().hold_reason, 'person_identifier_linked_to_different_account');
  db.close();
});

test('missing person title is held without a manufactured contact', () => {
  const db = database(); const result = run(db, [source('person', [{ ...person, title: '' }])]);
  assert.equal(result.held, 1); assert.equal(db.prepare('SELECT count(*) n FROM contacts').get().n, 0);
  db.close();
});

test('provider-format engine downloads register coverage only', () => {
  const db = database(); const result = run(db, [source(undefined, [], { source_kind: 'engine_export', row_count: 3483 })]);
  assert.equal(result.records_inserted, 0); assert.equal(result.accounts_inserted, 0);
  assert.equal(sourceCoverage({ database: db }).manifests[0].status, 'coverage_only');
  assert.equal(sourceCoverage({ database: db }).manifests[0].row_count, 3483);
  db.close();
});

test('screenshots only create signals for resolved native accounts, never buyer intent', () => {
  const db = database(); run(db, [source('account', [account])]);
  const rows = [{ account_name: account.account_name, technology: 'Databricks' }, { account_name: 'Unresolved screenshot firm', technology: 'AWS S3' }];
  const input = source('technology_mention', rows, { source_kind: 'user_screenshot' });
  const result = run(db, [input]);
  assert.equal(result.signals_inserted, 1); assert.equal(result.held, 1);
  const signal = db.prepare('SELECT * FROM signals').get();
  assert.equal(signal.kind, 'technology_mention'); assert.equal(signal.detected_at, now);
  assert.match(signal.detail, /not verified/); assert.equal(signal.confidence, 25);
  assert.equal(run(db, [input]).signals_inserted, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM signals').get().n, 1);
  db.close();
});

test('exact duplicate source rows are recorded only once', () => {
  const db = database(); const result = run(db, [source('account', [account, account])]);
  assert.equal(result.records_inserted, 1); assert.equal(result.unchanged, 1);
  assert.equal(result.manifests[0].duplicate, 1);
  db.close();
});

test('matching email with conflicting person name is quarantined', () => {
  const db = database(); run(db, [source('person', [person])]);
  const result = run(db, [source('person', [{ ...person, name: 'Different Person' }], { source_id: 'changed_name' })]);
  assert.equal(result.held, 1); assert.equal(result.contacts_inserted, 0);
  assert.equal(db.prepare("SELECT hold_reason FROM gtm_source_records WHERE source_id='changed_name'").get().hold_reason, 'person_name_identifier_conflict');
  db.close();
});

test('shared inboxes, descriptive placeholders and role-only names cannot create people', () => {
  const db = database();
  const rows = [
    { ...person, email: 'info@candidate.example' },
    { ...person, name: 'TBD engineering leader', email: '' },
    { ...person, name: 'Target buyer', email: '' },
    { ...person, name: 'Head of Data', email: '' },
  ];
  const result = run(db, [source('person', rows)]);
  assert.equal(result.held, 4); assert.equal(result.contacts_inserted, 0);
  db.close();
});

test('blocked account band prevents intake even when status is not blocked', () => {
  const db = database(); run(db, [source('account', [account])]);
  db.prepare("UPDATE accounts SET band='blocked',status='research_needed'").run();
  const result = run(db, [source('person', [person])]);
  assert.equal(result.held, 1); assert.equal(result.contacts_inserted, 0);
  db.close();
});

test('source restriction links verified existing person without native mutations', () => {
  const db = database(); run(db, [source('person', [person])]);
  const beforeAccount = db.prepare('SELECT * FROM accounts').get();
  const beforePerson = db.prepare('SELECT * FROM contacts').get();
  const result = run(db, [source('person', [{ ...person, title: '', do_not_contact: true }], { source_id: 'restricted_person' })]);
  assert.equal(result.held, 1); assert.equal(result.accounts_inserted, 0); assert.equal(result.contacts_inserted, 0);
  const restricted = db.prepare("SELECT * FROM gtm_source_records WHERE source_id='restricted_person'").get();
  assert.equal(restricted.hold_reason, 'source_suppression_present');
  assert.equal(restricted.account_id, beforeAccount.id); assert.equal(restricted.contact_id, beforePerson.id);
  assert.equal(JSON.parse(restricted.record_json).suppression_scope, 'person');
  assert.deepEqual(db.prepare('SELECT * FROM accounts').get(), beforeAccount);
  assert.deepEqual(db.prepare('SELECT * FROM contacts').get(), beforePerson);
  db.close();
});

test('unresolved source-restricted person creates no people and retains person-only scope', () => {
  const db = database(); run(db, [source('account', [account])]);
  const result = run(db, [source('person', [{ ...person, do_not_contact: true }])]);
  assert.equal(result.held, 1); assert.equal(result.contacts_inserted, 0);
  const restricted = db.prepare("SELECT * FROM gtm_source_records WHERE record_type='person'").get();
  assert.equal(restricted.contact_id, null);
  assert.equal(JSON.parse(restricted.record_json).suppression_scope, 'person');
  assert.equal(JSON.parse(restricted.record_json).identity_hold_reason, 'restricted_person_identity_unresolved');
  assert.equal(db.prepare('SELECT do_not_contact FROM accounts').get().do_not_contact, 0);
  db.close();
});

test('unresolved source-restricted account never creates a native account', () => {
  const db = database();
  const result = run(db, [source('account', [{ ...account, suppressed: 'yes' }])]);
  assert.equal(result.held, 1); assert.equal(result.accounts_inserted, 0);
  const restricted = db.prepare('SELECT * FROM gtm_source_records').get();
  assert.equal(restricted.account_id, null); assert.equal(restricted.hold_reason, 'source_suppression_present');
  assert.equal(db.prepare('SELECT count(*) n FROM accounts').get().n, 0);
  db.close();
});

test('held screenshot resolves once when an exact existing account later arrives', () => {
  const db = database();
  const input = source('technology_mention', [{ account_name: account.account_name, technology: 'Databricks' }], { source_kind: 'user_screenshot' });
  assert.equal(run(db, [input]).held, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM accounts').get().n, 0);
  const initial = db.prepare("SELECT * FROM gtm_source_records WHERE record_type='technology_mention'").get();
  run(db, [source('account', [account])]);
  const later = '2026-09-10T10:00:00Z';
  const result = reconcileSourceInputs([input], { database: db, apply: true, now: later });
  assert.equal(result.records_resolved, 1); assert.equal(result.signals_inserted, 1); assert.equal(result.accounts_inserted, 0);
  const resolved = db.prepare('SELECT * FROM gtm_source_records WHERE id=?').get(initial.id);
  assert.equal(resolved.status, 'inserted'); assert.equal(resolved.hold_reason, null); assert.ok(resolved.account_id); assert.ok(resolved.signal_id);
  assert.equal(resolved.observed_at, initial.observed_at); assert.equal(resolved.imported_at, initial.imported_at);
  assert.equal(JSON.parse(resolved.record_json).hold_history[0].hold_reason, 'screenshot_account_identity_unresolved');
  assert.equal(JSON.parse(resolved.record_json).hold_history[0].resolved_at, later);
  assert.equal(db.prepare('SELECT detected_at FROM signals').get().detected_at, initial.observed_at);
  const manifest = db.prepare('SELECT * FROM gtm_source_manifests WHERE id=?').get(initial.manifest_id);
  assert.equal(manifest.status, 'reconciled'); assert.equal(JSON.parse(manifest.coverage_json).held, 0);
  assert.equal(run(db, [input]).records_resolved, 0); assert.equal(db.prepare('SELECT count(*) n FROM signals').get().n, 1);
  db.close();
});

test('repeat screenshot intake never releases explicit source suppression', () => {
  const db = database();
  const input = source('technology_mention', [{ account_name: account.account_name, technology: 'Databricks', do_not_contact: true }], { source_kind: 'user_screenshot' });
  assert.equal(run(db, [input]).held, 1);
  run(db, [source('account', [account])]);
  assert.equal(run(db, [input]).records_resolved, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM signals').get().n, 0);
  assert.equal(db.prepare("SELECT hold_reason FROM gtm_source_records WHERE record_type='technology_mention'").get().hold_reason, 'source_suppression_present');
  db.close();
});

test('coordination normalization retains proposed ownership, original event play and channel holds', () => {
  const original = { name: 'Pat Example', title: 'Engineer', account_name: 'Candidate', proposed_owner: 'Katherine', linkedin: 'https://linkedin.com/in/pat-example', play: 'future community event; Halo cancelled', linkedin_status: 'history unknown', next_action: 'Verify active event and exact identity' };
  const row = normalizeCoordinationContacts([original])[0];
  assert.equal(row.company, original.account_name); assert.equal(row.linkedin_url, original.linkedin);
  assert.equal(row.owner_id, 'katherine-talent'); assert.equal(row.assignment_status, 'proposed');
  assert.equal(row.play, 'future community event; Halo cancelled');
  assert.equal(row.linkedin_status, 'history unknown'); assert.equal(row.next_action, original.next_action);
  assert.equal(row.domain, undefined); assert.equal(row.source_current_verification_required, true);
});

test('six Scott first contacts plus 27 community contacts retain independent plays and import once', () => {
  const db = database();
  const community = normalizeCoordinationContacts(Array.from({ length: 27 }, (_, index) => ({ name: `Person ${index}`, title: 'Engineer', account_name: `Community account ${index}`, email: `person${index}@community.example`, proposed_owner: index < 19 ? 'Alex' : 'Katherine', play: 'future community event; Halo cancelled', channel: 'LinkedIn', linkedin_status: 'unknown', next_action: 'Verify active event' })));
  const evidence = JSON.parse(fs.readFileSync(new URL('../data/source-evidence/scott-media-upload-2026-09-08.json', import.meta.url), 'utf8'));
  assert.equal(evidence.people.length, 6);
  assert.deepEqual(evidence.people.map(row => row.name), ['Julia Enthoven', 'Andrew Mason', 'Luke Igel', 'Jae Lee', 'Mokshith Voodarla', 'Jon Dahl']);
  assert.equal(evidence.people.find(row => row.name === 'Andrew Mason').linkedin_url, '');
  assert.ok(evidence.people.every(row => !row.domain && !row.email && row.workflow_question && row.workflow_urls.length));
  const scott = evidence.people.map(row => ({ ...row, owner_id: 'scott-n', play: 'SF media-upload qualification', assignment_status: 'proposed' }));
  const inputs = [source('person', community, { source_id: 'community', source_kind: 'local_coordination' }), source('person', scott, { source_id: 'scott', source_kind: 'local_coordination' })];
  assert.equal(run(db, inputs).contacts_inserted, 33);
  assert.equal(run(db, inputs).unchanged, 33);
  assert.equal(db.prepare('SELECT count(*) n FROM contacts').get().n, 33);
  const rows = db.prepare('SELECT record_json FROM gtm_source_records').all().map(row => JSON.parse(row.record_json));
  assert.equal(rows.filter(row => row.owner_id === 'alex-newiger').length, 19);
  assert.equal(rows.filter(row => row.owner_id === 'katherine-talent' && row.play === 'future community event; Halo cancelled').length, 8);
  assert.equal(rows.filter(row => row.owner_id === 'scott-n' && row.play === 'SF media-upload qualification').length, 6);
  assert.ok(rows.every(row => row.assignment_status === 'proposed' && row.qualification === 'requires_current_research' && row.native_provider_live === false));
  db.close();
});
