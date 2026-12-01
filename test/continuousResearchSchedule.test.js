import { test } from 'node:test';
import assert from 'node:assert/strict';
import { researchSchedule, readResearchScheduleRuntime } from '../src/overnightResearch.js';

const day = '2026-09-22T19:00:00.000Z';
const active = { fleet_dispatch_enabled: true, fleet_dispatch_research_continuous: true, fleet_dispatch_policy: 'pipeline-play-v1' };

test('continuous research opens daytime while preserving native pacing and concurrency', () => {
  const schedule = researchSchedule(day, active);
  assert.equal(schedule.window_open, true);
  assert.equal(schedule.mode, 'continuous');
  assert.equal(schedule.next_window_at, day);
  assert.equal(schedule.interval_seconds, 120);
  assert.equal(schedule.max_concurrent, 1);
  assert.equal(schedule.start_hour, null);
  assert.equal(schedule.end_hour, null);
});

test('missing, inactive and malformed research config retain night scheduling', () => {
  for (const config of [undefined, null, {}, { ...active, fleet_dispatch_enabled: false },
    { ...active, fleet_dispatch_research_continuous: false }, { ...active, fleet_dispatch_research_continuous: 'true' }]) {
    const schedule = researchSchedule(day, config);
    assert.equal(schedule.window_open, false);
    assert.equal(schedule.next_window_at, '2026-09-23T04:00:00.000Z');
    assert.equal(schedule.start_hour, 21);
    assert.equal(schedule.end_hour, 7);
    assert.equal(researchSchedule('2026-09-23T05:00:00.000Z', config).window_open, true);
  }
});

test('runtime reader ignores unrelated fields and fails closed without filesystem access', () => {
  assert.deepEqual(readResearchScheduleRuntime(() => JSON.stringify({ ...active, secret: 'excluded' })), active);
  assert.deepEqual(readResearchScheduleRuntime(() => { throw new Error('unreadable'); }), {});
  assert.deepEqual(readResearchScheduleRuntime(() => '{'), {});
  assert.equal(readResearchScheduleRuntime(() => 'null').fleet_dispatch_enabled, false);
});

test('explicit public research continuity survives removal or replacement of unrelated outbound policy', () => {
  for (const fleet_dispatch_policy of [undefined, 'qualified-campaigns-v1']) {
    const schedule = researchSchedule(day, { ...active, fleet_dispatch_policy });
    assert.equal(schedule.window_open, true); assert.equal(schedule.mode, 'continuous');
    assert.equal(schedule.max_concurrent, 1); assert.equal(schedule.interval_seconds, 120);
  }
});
