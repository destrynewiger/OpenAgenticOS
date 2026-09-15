#!/usr/bin/env node
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { prepareAmplemarketCapture, persistAmplemarketIntakeAudit } from '../src/amplemarketCapture.js';
import { reconcileSourceInputs } from '../src/sourceReconciliation.js';
const args = process.argv.slice(2);
const options = {};
for (let i = 0; i < args.length; i++) {
  if (['--apply', '--check'].includes(args[i])) { if (options.mode) throw new Error('Specify only one mode'); options.mode = args[i]; }
  else if (['--capture-dir', '--report', '--database'].includes(args[i]) && args[i + 1]) options[args[i].slice(2)] = args[++i];
  else throw new Error('Usage: import-amplemarket-capture.mjs --check|--apply --capture-dir DIR --report NEW_FILE [--database DB]');
}
if (!options['capture-dir'] || !options.report) throw new Error('Capture directory and new report path are required.');
if (fs.existsSync(options.report)) throw new Error('Report already exists; choose a new filename to preserve evidence.');
const captures = {};
for (const [key, name] of Object.entries({ contacts: 'contacts-all-pages.json', duo: 'duo-all-pages.json', lists: 'lists-all-pages.json', sequences: 'sequences-all-pages.json', inventory: 'inventory-first-pages.json' })) {
  const filename = path.join(options['capture-dir'], name);
  if (fs.existsSync(filename)) captures[key] = JSON.parse(fs.readFileSync(filename, 'utf8'));
}
captures.memberships = fs.readdirSync(options['capture-dir']).filter(name => /^(list|sequence)-leads-.+\.json$/.test(name)).sort().map(name => JSON.parse(fs.readFileSync(path.join(options['capture-dir'], name), 'utf8')));
if (!captures.contacts || !captures.duo) throw new Error('Full contacts and Duo captures are required; no database opened.');
const prepared = prepareAmplemarketCapture(captures, { sourceRef: path.resolve(options['capture-dir']) });
const apply = options.mode === '--apply';
if (apply && !prepared.report.source_coverage.all_captured_scopes_complete) throw new Error('Capture inventory incomplete; apply refused before database open. Run --check to record missing scopes.');
const databasePath = options.database || fileURLToPath(new URL('../data/gtm.db', import.meta.url));
if (apply && fs.existsSync(databasePath)) execFileSync('python3', ['/Users/alex-byteport/.codex/scripts/codex_snapshot.py', 'create', databasePath, '--label', 'before-amplemarket-capture-import'], { stdio: 'pipe' });
const database = new DatabaseSync(databasePath, { readOnly: !apply });
try {
  const reconciliation = reconcileSourceInputs(prepared.inputs, { database, apply });
  fs.writeFileSync(options.report, JSON.stringify({ ...prepared.report, reconciliation }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const intakeAudit = apply ? persistAmplemarketIntakeAudit({ ...prepared.report, reconciliation }, { directory: fileURLToPath(new URL('../data/source-evidence', import.meta.url)) }) : null;
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'check', source_rows: prepared.report.source_rows,
    candidate_entities: prepared.report.candidate_entities, held_entities: prepared.report.held_entities,
    reconciliation, intake_audit: intakeAudit, report: path.resolve(options.report), external_actions: 0, provider_mutations: 0 }, null, 2));
} finally { database.close(); }
