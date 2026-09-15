import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const app = fs.readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');
const start = app.indexOf('function conversionQueuePane('), end = app.indexOf('async function renderPlannedOutreach(', start);
const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const context = vm.createContext({ URL, esc, attr: esc, count: String, safeArray: v => Array.isArray(v) ? v : [], badge: esc });
vm.runInContext(app.slice(start, end), context);
test('conversion view distinguishes audit coverage, scheduled acceptance and unsafe content', () => {
  const rendered = context.conversionQueuePane({ state: 'stale', observed_at: '2026-09-14T06:10:00Z', total: 1, rows: [{
    person: '<script>bad</script>', company: 'Acme', owner: 'Alex', kind: 'buyer', priority: 'P1', stage: 'meeting_scheduled_pending_acceptance',
    next_action: 'Verify existing invite', sources: [{provider:'Gmail',url:'https://mail.google.com/mail/u/0/#all/example'}, {provider:'Unsafe',url:'javascript:alert(1)'}] }] });
  assert.match(rendered, /guest acceptance pending/); assert.match(rendered, /STALE/);
  assert.match(rendered, /Provider feeds are not auto-synced/); assert.match(rendered, /No automatic sends/);
  assert.match(rendered, /&lt;script&gt;/); assert.doesNotMatch(rendered, /<script>|javascript:/);
});
test('unavailable conversion source is unknown, not zero; successful empty audit stays scoped', () => {
  assert.match(context.conversionQueuePane({state:'unavailable'}), /not zero replies/);
  assert.match(context.conversionQueuePane({state:'ready',rows:[],total:0}), /Unread channels remain unknown/);
});
