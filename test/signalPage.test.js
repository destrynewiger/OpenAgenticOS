import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import { signalPage } from '../src/signalPage.js';

test('signal pagination filters gaps before limiting and exposes matching totals', () => {
  resetForTests();
  const a = db.createAccount({ name: 'Pagination', website: 'pagination.example' });
  db.addSignal(a.id, { kind: 'technology_mention', label: 'Earlier real observation', detected_at: '2026-06-01T00:00:00Z' });
  for (let i = 0; i < 12; i++) db.addSignal(a.id, { kind: 'missing_data', label: `Gap ${i}`, detected_at: '2026-06-02T00:00:00Z' });
  const page = signalPage({ limit: 5 });
  assert.equal(page.total, 1);
  assert.equal(page.total_all, 13);
  assert.equal(page.rows[0].kind, 'technology_mention');
  assert.equal(page.missing_data_signals, 12);
  assert.equal(signalPage({ include_gaps: true, limit: 5 }).rows.length, 5);
  assert.equal(signalPage({ offset: 1 }).rows.length, 0);
  assert.equal(signalPage({ kind: "' OR 1=1 --" }).total, 0);
});
