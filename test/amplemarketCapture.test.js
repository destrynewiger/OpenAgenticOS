import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from '../src/schema.js';
import { prepareAmplemarketCapture } from '../src/amplemarketCapture.js';
import { reconcileSourceInputs } from '../src/sourceReconciliation.js';
function lead(overrides = {}) { return { id: 'duo-1', status: 'pending', person: { id: 'person-1', name: 'Alex Example', title: 'VP Engineering', email: 'alex@example.com', linkedin_url: 'https://www.linkedin.com/in/alex-example' }, company: { name: 'Example', domain: 'example.com' }, signal: { name: 'Byteport — New technical leader', kind: 'job_change' }, ...overrides }; }
function prepare(duoRows, contacts = []) { return prepareAmplemarketCapture({ contacts: { pages: [{ contacts }] }, duo: { pending: [{ duo_leads: duoRows }] } }, { observedAt: '2026-09-10T00:00:00Z' }); }
test('source-backed Byteport candidates retain signal and native provenance without qualification', () => {
 const result = prepare([lead()]); assert.equal(result.inputs[0].rows.length, 1);
 const row = result.inputs[0].rows[0]; assert.equal(row.byteport_fit_verified, false); assert.equal(row.outreach_eligible, false);
 assert.equal(row.provider_identifiers[0].duo_lead, 'duo-1'); assert.equal(row.source_provenance[0].native_record.person.id, 'person-1');
});
test('exact identity dedupe preserves every source row and merges contact context', () => {
 const result = prepare([lead()], [{ id: 'contact-1', name: 'Alex Example', email: 'alex@example.com', company_name: 'Example' }]);
 assert.equal(result.report.source_rows, 2); assert.equal(result.report.unique_entities, 1); assert.equal(result.report.decisions.length, 2);
 assert.equal(result.inputs[0].rows[0].source_provenance.length, 2);
});
test('suppression and active sequences anywhere in a group block intake', () => {
 for (const field of ['email_in_exclusion_list', 'in_active_sequence']) {
 const result = prepare([lead()], [{ id: 'contact-1', name: 'Alex Example', email: 'alex@example.com', company_name: 'Example', enrollment_skip_status: { [field]: true } }]);
 assert.equal(result.inputs[0].rows.length, 0); assert.equal(result.report.held_entities, 1);
 }
});
test('legacy or missing-brand records are never relabeled Byteport', () => {
 for (const raw of [lead({ signal: null }), lead({ brand: 'other-company' })]) {
 const result = prepare([raw]); assert.equal(result.inputs[0].rows.length, 0); assert.notEqual(result.report.decisions[0].brand, 'byteport');
 }
});
test('missing role and conflicting identities remain audited holds', () => {
 const missing = lead(); delete missing.person.title;
 assert.ok(prepare([missing]).report.decisions[0].reasons.includes('missing_person_role_or_account_context'));
 const other = lead(); other.person.name = 'Someone Else';
 const result = prepare([lead(), other]); assert.equal(result.inputs[0].rows.length, 0); assert.equal(result.report.decisions.length, 2);
 assert.ok(result.report.decisions[0].reasons.includes('conflicting_name'));
});
test('bounded capture refuses excess rows rather than truncating silently', () => {
 assert.throws(() => prepareAmplemarketCapture({ duo: { pending: [{ duo_leads: [lead()] }] } }, { maxRows: 0 }), /bounded limit/);
});
test('native reconciliation check leaves DB untouched and apply is idempotent', () => {
 const database = new DatabaseSync(':memory:'); database.exec(SCHEMA);
 const { inputs } = prepare([lead()]);
 const check = reconcileSourceInputs(inputs, { database, apply: false }); assert.equal(check.contacts_inserted, 1);
 assert.equal(database.prepare('SELECT count(*) n FROM contacts').get().n, 0);
 const first = reconcileSourceInputs(inputs, { database, apply: true }); assert.equal(first.contacts_inserted, 1);
 const second = reconcileSourceInputs(inputs, { database, apply: true }); assert.equal(second.unchanged, 1);
 database.close();
});
function membership(kind, id, row, extra = {}) { return { kind, source: { id, name: 'Byteport prospects', status: kind === 'sequence' ? 'active' : 'completed' }, pages: [{ leads: [row] }], complete: true, ...extra }; }
const listPerson = { id: 'entry-1', person_id: 'native-person-1', first_name: 'Alex', last_name: 'Example', email: 'alex@example.com', title: 'VP Engineering', company_name: 'Example', company_domain: 'example.com' };
test('list people normalize and explicit list provenance proves brand only, not ICP', () => {
 const result = prepareAmplemarketCapture({ memberships: [membership('list', 'list-1', listPerson)] });
 assert.equal(result.inputs[0].rows[0].name, 'Alex Example'); assert.equal(result.inputs[0].rows[0].byteport_fit_verified, false);
 assert.equal(result.report.entities[0].source_provenance[0].membership_metadata.id, 'list-1');
});
test('active sequence membership blocks duplicate list candidate and retains both native rows', () => {
 const result = prepareAmplemarketCapture({ memberships: [membership('list', 'list-1', listPerson), membership('sequence', 'seq-1', { ...listPerson, id: 'seq-person' })] });
 assert.equal(result.report.source_rows, 2); assert.equal(result.report.unique_entities, 1); assert.equal(result.inputs[0].rows.length, 0);
 assert.ok(result.report.decisions.every(row => row.reasons.includes('active_amplemarket_sequence_requires_reconciliation')));
});
test('customer account stage remains a net-new hold without mutating suppression', () => {
 const result = prepareAmplemarketCapture({ memberships: [membership('list', 'list-1', { ...listPerson, data: { account_stage: 'Customer' } })] });
 assert.equal(result.inputs[0].rows.length, 0); assert.ok(result.report.decisions[0].reasons.includes('existing_customer_account_stage'));
 assert.equal(result.report.entities[0].account_stage, 'Customer');
});
test('metadata completeness distinguishes missing exports and partial pages', () => {
 const result = prepareAmplemarketCapture({ lists: { complete: true, pages: [{ lead_lists: [{ id: 'list-1' }, { id: 'list-2' }] }] }, memberships: [membership('list', 'list-1', listPerson, { complete: false, cursor: 'next' })] });
 const coverage = result.report.source_coverage.membership_coverage.list;
 assert.deepEqual(coverage.missing_ids, ['list-2']); assert.deepEqual(coverage.incomplete_ids, ['list-1']);
 assert.equal(coverage.metadata_complete, true); assert.equal(result.report.source_rows, result.report.decisions.length);
});
function completeCaptures() { return {
 contacts: { pages: [{ contacts: [] }], complete: true, cursor: null },
 duo: Object.fromEntries(['pending', 'on_autopilot'].map(status => [status, { duo_leads: [], _pagination: { page: 1, total_pages: 1, total_entries: 0 } }])),
 lists: { pages: [{ lead_lists: [] }], complete: true }, sequences: { pages: [{ sequences: [] }], complete: true }, memberships: []
}; }
test('complete captured scopes does not claim unknown account-wide visibility', () => {
 const result = prepareAmplemarketCapture(completeCaptures());
 assert.equal(result.report.source_coverage.all_captured_scopes_complete, true);
 assert.equal(result.report.source_coverage.all_provider_leads_coverage_verified, false);
});
test('missing Duo pages or incomplete contacts prevent complete capture claim', () => {
 for (const mutate of [data => { data.contacts.complete = false; }, data => { data.duo.pending._pagination.total_pages = 2; }, data => { data.duo.pending._pagination.total_entries = 1; }]) {
 const data = completeCaptures(); mutate(data); assert.equal(prepareAmplemarketCapture(data).report.source_coverage.all_captured_scopes_complete, false);
 }
});
test('sequence full_name is preserved as person name', () => {
 const result = prepareAmplemarketCapture({ memberships: [membership('sequence', 'seq-1', { ...listPerson, first_name: null, last_name: null, full_name: 'Alex Example' })] });
 assert.equal(result.report.entities[0].name, 'Alex Example');
});
test('CLI apply refuses incomplete scopes before creating database or report', async () => {
 const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path'); const { spawnSync } = await import('node:child_process');
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amplemarket-intake-test-'));
 const data = completeCaptures(); data.contacts.complete = false;
 for (const [key, file] of Object.entries({ contacts: 'contacts-all-pages.json', duo: 'duo-all-pages.json', lists: 'lists-all-pages.json', sequences: 'sequences-all-pages.json' })) fs.writeFileSync(path.join(dir, file), JSON.stringify(data[key]));
 const db = path.join(dir, 'never-created.db'), report = path.join(dir, 'never-created.json');
 const child = spawnSync(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', 'scripts/import-amplemarket-capture.mjs', '--apply', '--capture-dir', dir, '--database', db, '--report', report], { encoding: 'utf8' });
 assert.notEqual(child.status, 0); assert.match(child.stderr, /Capture inventory incomplete/); assert.equal(fs.existsSync(db), false); assert.equal(fs.existsSync(report), false);
 fs.rmSync(dir, { recursive: true });
});
test('completed or removed member does not inherit active parent but contacted evidence remains a hold', () => {
 for (const status of ['completed', 'removed']) {
 const result = prepareAmplemarketCapture({ memberships: [membership('sequence', 'seq-1', { ...listPerson, status, contacted: true })] });
 assert.equal(result.report.entities[0].active_sequence_conflict, false);
 assert.ok(result.report.decisions[0].reasons.includes('prior_touch_requires_conversation_reconciliation'));
 }
});
test('paused member remains active conflict even when parent is draft', () => {
 const source = membership('sequence', 'seq-1', { ...listPerson, status: 'paused' }); source.source.status = 'draft';
 assert.equal(prepareAmplemarketCapture({ memberships: [source] }).report.entities[0].active_sequence_conflict, true);
});
test('native unsubscribe and spam block are restrictions, bounce is separate quality hold', () => {
 for (const status of ['unsubscribed', 'spam_blocked', 'hard_bounced', 'email_unavailable', 'error']) {
 const result = prepareAmplemarketCapture({ memberships: [membership('sequence', 'seq-1', { ...listPerson, status })] });
 const suppressed = ['unsubscribed', 'spam_blocked'].includes(status);
 assert.equal(result.report.entities[0].suppressed, suppressed);
 assert.equal(result.report.entities[0].active_sequence_conflict, false);
 assert.ok(result.report.decisions[0].reasons.includes(suppressed ? 'source_suppression_present' : `contact_quality_${status}`));
 }
});
test('contact active-enrollment flag overrides completed membership and Live parent holds unknown membership', () => {
 const member = membership('sequence', 'seq-1', { ...listPerson, status: 'completed', enrollment_skip_status: { in_active_sequence: true } });
 assert.equal(prepareAmplemarketCapture({ memberships: [member] }).report.entities[0].active_sequence_conflict, true);
 const unknown = membership('sequence', 'seq-1', listPerson); unknown.source.status = 'Live';
 assert.equal(prepareAmplemarketCapture({ memberships: [unknown] }).report.entities[0].active_sequence_conflict, true);
});
test('complete intake audit preserves every raw row on disk and API exposes bounded summary only', async () => {
 const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
 const { persistAmplemarketIntakeAudit, readAmplemarketIntakeAudit } = await import('../src/amplemarketCapture.js');
 const { pipelineIntake } = await import('../src/pipelineRuntime.js');
 const { resetForTests, getDb } = await import('../src/db.js');
 resetForTests(); reconcileSourceInputs([], { database: getDb(), apply: true });
 const captures = completeCaptures(); captures.lists.pages[0].lead_lists = [{ id: 'list-1' }];
 captures.memberships = [membership('list', 'list-1', { ...listPerson, data: { account_stage: 'Customer' } })];
 const { report } = prepareAmplemarketCapture(captures);
 const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'amplemarket-audit-test-'));
 const summary = persistAmplemarketIntakeAudit(report, { directory });
 assert.deepEqual(JSON.parse(fs.readFileSync(summary.report_path, 'utf8')), report);
 assert.equal(summary.categories.restriction_or_customer_review, 1);
 assert.equal(summary.held_reasons.existing_customer_account_stage, 1);
 assert.deepEqual(readAmplemarketIntakeAudit({ directory }), summary);
 const api = pipelineIntake({ auditDirectory: directory });
 assert.equal(api.amplemarket_capture.source_rows, 1); assert.equal(api.amplemarket_capture.outbound_ready, false);
 assert.equal(JSON.stringify(api.amplemarket_capture).includes('alex@example.com'), false);
 assert.equal(Object.hasOwn(api.amplemarket_capture, 'entities'), false);
 assert.equal(readAmplemarketIntakeAudit({ directory: path.join(directory, 'absent') }).status, 'not_captured');
 assert.equal(pipelineIntake({ auditDirectory: path.join(directory, 'absent') }).amplemarket_capture.status, 'not_captured');
 fs.rmSync(directory, { recursive: true });
});
