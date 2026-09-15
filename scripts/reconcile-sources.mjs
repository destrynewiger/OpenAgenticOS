#!/usr/bin/env node
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { reconcileSources, sourceCoverage } from '../src/sourceReconciliation.js';

const args = process.argv.slice(2);
if (args.some(arg => !['--check', '--apply'].includes(arg)) || (args.includes('--check') && args.includes('--apply'))) {
  console.error('Usage: node scripts/reconcile-sources.mjs [--check|--apply]');
  process.exit(2);
}
const apply = args.includes('--apply');
const database = new DatabaseSync(fileURLToPath(new URL('../data/gtm.db', import.meta.url)), { readOnly: !apply });
try {
  const result = reconcileSources({ database, apply });
  console.log(JSON.stringify({ ...result, current_coverage: sourceCoverage({ database }) }, null, 2));
  if (result.unavailable.length) process.exitCode = 2;
} finally { database.close(); }
