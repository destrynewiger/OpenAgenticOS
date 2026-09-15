import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
for (const args of [
  ['scripts/verify-pipeline-offline.mjs'],
  ['--test', '--test-reporter=tap', '/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/tests/pair-nested-transport.test.js'],
]) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  console.log(output.split('\n').filter(line => /^# (tests|pass|fail)|VERIFICATION PASSED|^not ok|^  error:/.test(line)).join('\n'));
  assert.equal(result.status, 0, output.slice(-5000));
}
console.log('NIGHT_RESEARCH_OFFLINE_PASS');
