import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the GTM HTTP server binds to loopback instead of every interface', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'server.js'), 'utf8');
  assert.match(source, /server\.listen\(cfg\.port,\s*['"]127\.0\.0\.1['"]/);
  assert.doesNotMatch(source, /server\.listen\(cfg\.port,\s*\(\)\s*=>/);
});
