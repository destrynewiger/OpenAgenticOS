import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const tests = fs.readdirSync(new URL('../test/', import.meta.url)).filter(file => file.endsWith('.test.js')).map(file => `test/${file}`);
const run = spawnSync(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning',
  '--import', './scripts/offline-test-guard.mjs', '--test', '--test-reporter=tap', ...tests], { cwd: new URL('../', import.meta.url), encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
const output = `${run.stdout || ''}\n${run.stderr || ''}`;
if (run.status !== 0) {
  console.error(output.split('\n').filter(line => /^not ok|^# (tests|pass|fail)|^  error:|^  location:/.test(line)).join('\n').slice(0, 3000));
  process.exit(run.status || 1);
}
assert.match(output, /^# fail 0$/m);
assert.match(output, /^# tests [1-9]\d*$/m);
console.log(output.split('\n').filter(line => /^# (tests|pass|fail|cancelled|skipped|duration_ms) /.test(line)).join('\n'));
console.log('OFFLINE PIPELINE VERIFICATION PASSED');
