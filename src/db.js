// SQLite connection (Node built-in node:sqlite — zero external deps).
// Run node with --experimental-sqlite (baked into package.json scripts).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { getConfig, DATA_DIR } from './config.js';
import { SCHEMA } from './schema.js';
import { PERSON_SCHEMA } from './schema.person.js';

let _db = null;

// SQLite has no ADD COLUMN IF NOT EXISTS — add only when missing. Idempotent.
function addColumnIfMissing(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

// Open (once) and migrate. Pass an explicit file to force a connection
// (tests use ':memory:'). Honors DATABASE_FILE / DATABASE_URL otherwise.
export function connect(file) {
  if (_db) return _db;
  const target = file || getConfig().databaseFile;
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  } else {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  _db = new DatabaseSync(target);
  _db.exec('PRAGMA foreign_keys = ON;');
  if (target !== ':memory:') _db.exec('PRAGMA journal_mode = WAL;');
  _db.exec(SCHEMA);
  _db.exec(PERSON_SCHEMA);
  // Person-spine links onto existing contacts. Non-breaking nullable columns.
  addColumnIfMissing(_db, 'contacts', 'person_id', 'person_id INTEGER REFERENCES person(id)');
  addColumnIfMissing(_db, 'contacts', 'known', 'known INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(_db, 'person', 'is_me', 'is_me INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(_db, 'person', 'network_sources', 'network_sources TEXT');
  addColumnIfMissing(_db, 'person', 'last_seen', 'last_seen TEXT');
  refreshIntroPathShape(_db);
  return _db;
}

function refreshIntroPathShape(db) {
  const cols = db.prepare(`PRAGMA table_info(intro_path)`).all().map((c) => c.name);
  if (cols.length && (!cols.includes('target_account') || !cols.includes('target_person'))) {
    db.exec(`DROP TABLE intro_path`);
    db.exec(PERSON_SCHEMA);
  }
}

export function getDb() {
  return _db || connect();
}

// Test helper: drop the singleton and reopen a fresh in-memory DB.
export function resetForTests() {
  if (_db) { try { _db.close(); } catch {} }
  _db = null;
  return connect(':memory:');
}

export function nowIso() {
  return new Date().toISOString();
}
