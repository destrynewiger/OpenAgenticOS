import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConversionQueue, readConversionQueue } from '../src/conversionQueue.mjs';

const now = '2026-09-14T06:00:00.000Z';
const item = (extra = {}) => {
  const row = { id: 'buyer-1', person: 'Buyer One', company: 'Example', owner: 'Alex', kind: 'buyer', stage: 'reply_needs_response', latest_inbound_at: '2026-09-14T04:00:00Z', latest_outbound_at: null, next_action: 'Review reply and prepare meeting options.', sources: [{ provider: 'gmail', id: 'thread-1', url: 'https://mail.google.com/mail/u/0/#all/thread-1', observed_at: now, event_at: '2026-09-14T04:00:00Z', note: 'Native thread readback' }], calendar: null, ...extra };
  if (row.calendar && !Object.hasOwn(extra, 'sources')) row.sources.push({ provider: 'calendar', id: row.calendar.event_id, url: 'https://www.google.com/calendar/event?eid=fixture', observed_at: now, event_at: row.calendar.start_at, note: 'Native event readback' });
  return row;
};
const manifest = (items = [item()], extra = {}) => ({ schema_version: 'byteport.conversion-evidence.v1', observed_at: now, coverage: { window: { start: '2026-09-01', end: '2026-09-14' }, gmail: 'bounded thread audit; not all outreach' }, items, ...extra });
const build = (m, options = {}) => buildConversionQueue(m, { now, ...options });
const event = (extra = {}) => ({ event_id: 'evt-1', start_at: '2026-09-15T14:00:00Z', end_at: '2026-09-15T15:00:00Z', status: 'confirmed', attendee_status: 'needsAction', ...extra });

test('preserves evidence and exposes no execution authority or automatic refresh', () => {
  const m = manifest(), before = structuredClone(m), r = build(m);
  assert.equal(r.state, 'ready'); assert.equal(r.total, 1); assert.equal(r.rows[0].priority, 'P0');
  assert.equal(r.source_mode, 'verified_audit_snapshot'); assert.equal(r.outbound_enabled, false); assert.equal(r.auto_refresh, false);
  assert.deepEqual(m, before); assert.deepEqual(r.coverage, m.coverage);
  assert.equal(r.counts_by_stage.reply_needs_response, 1);
});
test('invalid, duplicate, dangerous and wrong-provider URL evidence fails closed', () => {
  for (const m of [null, {}, manifest([item(), item()]), manifest([item({ stage: 'booked' })]), manifest([item({ sources: [] })]), manifest([item({ latest_inbound_at: '2026-02-30T01:00:00Z' })]), manifest([], { coverage: { bad: 'x'.repeat(4001) } })]) {
    const r = build(m); assert.equal(r.state, 'unavailable'); assert.equal(r.total, null); assert.deepEqual(r.rows, []);
  }
  for (const url of ['javascript:alert(1)', 'http://mail.google.com/', 'https://mail.google.com.evil.test/', 'https://user:secret@mail.google.com/', 'https://app.attio.com/', 'https://mail.google.com:444/']) {
    const i = item(); i.sources[0].url = url; assert.equal(build(manifest([i])).state, 'unavailable', url);
  }
});
test('48-hour cooldown and priority order are time-aware without changing stages', () => {
  const r = build(manifest([item({ id: 'decline', stage: 'declined' }), item({ id: 'partner', kind: 'partner' }), item({ id: 'wait', stage: 'meeting_requested', latest_inbound_at: '2026-09-12T06:00:00Z', latest_outbound_at: '2026-09-13T06:00:00Z' }), item({ id: 'request', stage: 'meeting_requested', latest_outbound_at: '2026-09-12T06:00:00Z' }), item({ id: 'buyer' })]));
  assert.deepEqual(r.rows.map(x => x.priority), ['P0', 'P0', 'P2', 'WAIT', 'DO_NOT_CONTACT']);
  assert.equal(r.rows.find(x => x.id === 'wait').stage, 'meeting_requested');
  assert.equal(build(manifest([item({ stage: 'meeting_requested', latest_inbound_at: null, latest_outbound_at: '2026-09-13T06:00:00Z' })]), { now: '2026-09-15T06:00:00Z' }).rows[0].priority, 'P0');
});
test('new buyer replies override cooldown, while equal or absent inbound does not', () => {
  const requested = item({ stage: 'meeting_requested', latest_outbound_at: '2026-09-14T03:00:00Z' });
  assert.equal(build(manifest([requested])).rows[0].priority, 'P0');
  for (const latest_inbound_at of [null, '2026-09-14T03:00:00Z', '2026-09-14T02:00:00Z']) assert.equal(build(manifest([{ ...requested, latest_inbound_at }])).rows[0].priority, 'WAIT');
});
test('native Google calendar event links are allowed only on their exact path', () => {
  for (const provider of ['calendar', 'googlecalendar']) {
    const i = item(); i.sources[0] = { ...i.sources[0], provider, url: 'https://www.google.com/calendar/event?eid=verified-event' };
    assert.equal(build(manifest([i])).state, 'ready');
    for (const url of ['https://www.google.com/other', 'https://www.google.com/calendar/event/other', 'https://www.google.com/url?url=https://evil.test/']) {
      i.sources[0].url = url; assert.equal(build(manifest([i])).state, 'unavailable', url);
    }
  }
});
test('calendar stages require native status, interval and distinct attendee acceptance', () => {
  const pending = item({ stage: 'meeting_scheduled_pending_acceptance', calendar: event() });
  assert.equal(build(manifest([pending])).rows[0].priority, 'P1');
  for (const calendar of [null, event({ status: 'cancelled' }), event({ attendee_status: 'accepted' }), event({ end_at: '2026-09-15T13:00:00Z' }), event({ event_id: '' })]) assert.equal(build(manifest([{ ...pending, calendar }])).state, 'unavailable');
  assert.equal(build(manifest([item({ stage: 'past_accepted_meeting', calendar: event({ attendee_status: 'accepted' }) })])).state, 'unavailable');
  const past = event({ start_at: '2026-09-12T14:00:00Z', end_at: '2026-09-12T15:00:00Z', attendee_status: 'accepted' });
  const r = build(manifest([item({ stage: 'past_accepted_meeting', calendar: past })]));
  assert.match(r.rows[0].priority_reason, /not proof/); assert.equal(r.rows[0].stage, 'past_accepted_meeting');
  const agedPending = build(manifest([pending]), { now: '2026-09-16T06:00:00Z' });
  assert.match(agedPending.rows[0].priority_reason, /verify its outcome/);
});
test('every calendar object requires an exact native source provider and event id', () => {
  for (const stage of ['meeting_scheduled_pending_acceptance', 'meeting_requested']) {
    const bound = item({ stage, calendar: event() });
    assert.equal(build(manifest([bound])).state, 'ready');
    const gmailOnly = { ...bound, sources: bound.sources.filter(s => s.provider === 'gmail') };
    const wrongId = { ...bound, calendar: { ...bound.calendar, event_id: 'unrelated-event' } };
    for (const row of [gmailOnly, wrongId]) {
      const r = build(manifest([row])); assert.equal(r.state, 'unavailable'); assert.equal(r.error, 'Calendar source binding required');
    }
  }
});
test('freshness follows observation, not old message date, and preserves coverage', () => {
  assert.equal(build(manifest([item({ latest_inbound_at: '2026-08-01T00:00:00Z' })])).state, 'ready');
  const r = build(manifest(), { now: '2026-09-15T06:00:01Z' });
  assert.equal(r.state, 'stale'); assert.equal(r.rows[0].evidence_stale, true); assert.match(r.rows[0].freshness_note, /24 hours/);
  assert.equal(build(manifest([], { observed_at: '2026-09-14T07:00:00Z' })).state, 'unavailable');
});
test('pagination is deterministic, bounded and counts the full evidence set', () => {
  const m = manifest(Array.from({ length: 105 }, (_, n) => item({ id: `id-${String(n).padStart(3, '0')}` })));
  const r = build(m, { limit: 999, offset: 2 });
  assert.equal(r.rows.length, 100); assert.equal(r.total, 105); assert.equal(r.rows[0].id, 'id-002'); assert.equal(r.counts_by_stage.reply_needs_response, 105);
  assert.equal(build(m, { limit: -1, offset: -9 }).rows.length, 1);
  assert.equal(build(m, { offset: 999 }).total, 105); assert.equal(build(m, { offset: 999 }).rows.length, 0);
  assert.equal(build(manifest([])).total, 0);
});
test('file failures remain unavailable with safe errors, never pretend no prospects', () => {
  for (const path of ['/nonexistent/conversion-evidence.json', new URL(import.meta.url)]) {
    const r = readConversionQueue(path, { now }); assert.equal(r.state, 'unavailable'); assert.equal(r.total, null); assert.ok(!r.error.includes(String(path)));
  }
});
test('file reader accepts a real audit and rejects oversized evidence before parsing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conversion-queue-test-'));
  const path = join(dir, 'evidence.json');
  try {
    writeFileSync(path, JSON.stringify(manifest()));
    const r = readConversionQueue(path, { now });
    assert.equal(r.state, 'ready'); assert.equal(r.total, 1); assert.equal(r.rows[0].person, 'Buyer One');
    writeFileSync(path, ' '.repeat(1024 * 1024 + 1));
    const tooLarge = readConversionQueue(path, { now });
    assert.equal(tooLarge.state, 'unavailable'); assert.equal(tooLarge.total, null); assert.match(tooLarge.error, /size limit/);
    assert.equal(readConversionQueue(dir, { now }).state, 'unavailable');
  } finally { unlinkSync(path); rmdirSync(dir); }
});
