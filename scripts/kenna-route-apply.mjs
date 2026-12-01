#!/usr/bin/env node
// Write the Kenna healthcare sector/ICP/channel classification into the engine.
// Idempotent: skips signals already present; appends notes only if the marker is
// missing. Saves a pre-write backup of affected account notes for rollback.
// Read/write against data/gtm.db using the engine's own data layer (WAL-safe).
import fs from 'node:fs';
import path from 'node:path';
import { connect, getDb } from '../src/db.js';
import * as db from '../src/models.js';

const SOURCE = 'kenna-healthcare-routing-2026-09-16';
const CLASS_FILE = path.join(process.env.HOME, 'gtm-command-center/data/exports/kenna-2026-09-16/classification.json');
const BACKUP_FILE = path.join(process.env.HOME, 'gtm-command-center/data/exports/kenna-2026-09-16/notes-backup-pre-apply.json');

const classification = JSON.parse(fs.readFileSync(CLASS_FILE, 'utf8'));
connect();

// pre-write backup of every account that will be touched
const touched = new Map();
for (const [contactIdStr] of Object.entries(classification)) {
  const row = getDb().prepare('SELECT id, account_id FROM contacts WHERE id=?').get(Number(contactIdStr));
  if (!row) continue;
  const acct = db.getAccount(row.account_id);
  if (acct && !touched.has(acct.id)) touched.set(acct.id, { id: acct.id, name: acct.name, notes: acct.notes });
}
fs.writeFileSync(BACKUP_FILE, JSON.stringify([...touched.values()], null, 2));
process.stderr.write(`backup wrote ${touched.size} accounts -> ${BACKUP_FILE}\n`);

let hcSignals = 0, hcSkipped = 0, nhcSignals = 0, nhcSkipped = 0, notesAppended = 0, notesSkipped = 0, missing = 0;

for (const [contactIdStr, entry] of Object.entries(classification)) {
  const contactRow = getDb().prepare('SELECT id, account_id FROM contacts WHERE id=?').get(Number(contactIdStr));
  if (!contactRow) { missing++; continue; }
  const accountId = contactRow.account_id;
  const isHc = entry.byteport_icp === true;

  const kind = isHc ? 'sector_classification' : 'sector_reclassification';
  const label = isHc ? 'healthcare_or_medical_candidate' : `not_healthcare_${entry.sector}`;
  const detail = isHc
    ? `Byteport ICP healthcare candidate for the Kenna healthcare lane.`
    : `Excluded from the Kenna healthcare lane; source sector label was healthcare but company is ${entry.sector}.`;
  const url = entry.sector_evidence_url || '';

  // dedupe signal by kind+label+source
  const existing = db.listSignals(accountId).find(s => s.kind === kind && s.label === label && s.source === SOURCE);
  if (existing) { (isHc ? hcSkipped++ : nhcSkipped++); }
  else {
    db.addSignal(accountId, { kind, label, detail, source: SOURCE, url, confidence: 90 });
    (isHc ? hcSignals++ : nhcSignals++);
  }

  // append note (only if marker absent)
  const marker = 'kenna-healthcare-routing-2026-09-16';
  const acct = db.getAccount(accountId);
  if (acct && !String(acct.notes || '').includes(marker)) {
    const noteLine = isHc
      ? `Byteport ICP healthcare candidate: sector=healthcare_or_medical, channel=kenna-healthcare-linkedin, principal=kenna, sector_evidence_reference=${entry.sector_evidence_url || ''}, source=${SOURCE}`
      : `Excluded from Kenna healthcare lane: sector=${entry.sector}, source=${SOURCE}`;
    const merged = acct.notes ? `${acct.notes} | ${noteLine}` : noteLine;
    db.updateAccount(accountId, { notes: merged });
    notesAppended++;
  } else {
    notesSkipped++;
  }
}

console.log(JSON.stringify({
  source: SOURCE,
  contacts_processed: Object.keys(classification).length,
  missing_contacts: missing,
  healthcare_signals_added: hcSignals,
  healthcare_signals_skipped: hcSkipped,
  nonhealthcare_signals_added: nhcSignals,
  nonhealthcare_signals_skipped: nhcSkipped,
  notes_appended: notesAppended,
  notes_skipped: notesSkipped,
  accounts_touched: touched.size,
  backup_file: BACKUP_FILE,
}, null, 2));
