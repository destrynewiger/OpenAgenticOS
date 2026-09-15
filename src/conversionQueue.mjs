import { openSync, fstatSync, readSync, closeSync } from 'node:fs';

// Audit evidence only: neither this module nor any returned field authorizes execution.
const MAX_BYTES = 1024 * 1024;
const DAY = 86400000;
const STAGES = ['meeting_scheduled_pending_acceptance', 'past_accepted_meeting', 'meeting_requested', 'waiting_for_reply', 'reply_needs_response', 'declined', 'referred', 'requalification'];
const SOURCE_HOSTS = { gmail: ['mail.google.com'], googlecalendar: ['calendar.google.com'], calendar: ['calendar.google.com'], attio: ['app.attio.com'], amplemarket: ['app.amplemarket.com', 'amplemarket.com'] };
const FLAGS = { source_mode: 'verified_audit_snapshot', outbound_enabled: false, auto_refresh: false };
const unavailable = error => ({ ...FLAGS, state: 'unavailable', error, rows: [], total: null });
const fail = reason => { throw new Error(reason); };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function string(x, max, name, empty = false) {
  if (typeof x !== 'string' || x.length > max || (!empty && !x.trim()) || /[\u0000-\u001f\u007f]/.test(x)) fail(`Invalid ${name}`);
  return x;
}
function instant(x, name, nullable = false) {
  if (nullable && x === null) return null;
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(x) || !Number.isFinite(Date.parse(x))) fail(`Invalid ${name}`);
  const [year, month, day] = x.slice(0, 10).split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) fail(`Invalid ${name}`);
  return x;
}
function metadata(x, depth = 0) {
  if (depth > 5) fail('Invalid coverage');
  if (x === null || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x))) return x;
  if (typeof x === 'string') return string(x, 4000, 'coverage', true);
  if (Array.isArray(x) && x.length <= 100) return x.map(y => metadata(y, depth + 1));
  if (!object(x) || Object.keys(x).length > 100) fail('Invalid coverage');
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [string(k, 100, 'coverage key'), metadata(v, depth + 1)]));
}
function source(s) {
  if (!object(s) || !Object.hasOwn(SOURCE_HOSTS, s.provider)) fail('Invalid source provider');
  string(s.url, 2048, 'source URL');
  let url;
  try { url = new URL(s.url); } catch { fail('Invalid source URL'); }
  const nativeCalendarLink = ['calendar', 'googlecalendar'].includes(s.provider) && url.hostname === 'www.google.com' && url.pathname === '/calendar/event';
  if (url.protocol !== 'https:' || url.username || url.password || url.port || (!SOURCE_HOSTS[s.provider].includes(url.hostname) && !nativeCalendarLink)) fail('Unsafe source URL');
  return { provider: s.provider, id: string(s.id, 240, 'source id'), url: url.href, observed_at: instant(s.observed_at, 'source observation'), event_at: instant(s.event_at, 'source event time', true), note: string(s.note, 1500, 'source note', true) };
}
function calendar(c, stage, now) {
  if (c === null) {
    if (stage === STAGES[0] || stage === STAGES[1]) fail('Calendar evidence required');
    return null;
  }
  if (!object(c)) fail('Invalid calendar evidence');
  const result = { event_id: string(c.event_id, 240, 'calendar event id'), start_at: instant(c.start_at, 'calendar start'), end_at: instant(c.end_at, 'calendar end'), status: c.status, attendee_status: c.attendee_status };
  if (!['confirmed', 'tentative'].includes(c.status) || !['needsAction', 'accepted', 'tentative', 'declined'].includes(c.attendee_status) || Date.parse(c.end_at) <= Date.parse(c.start_at)) fail('Invalid calendar status or interval');
  if (stage === STAGES[0] && !['needsAction', 'tentative'].includes(c.attendee_status)) fail('Pending meeting attendee status mismatch');
  if (stage === STAGES[1] && (c.attendee_status !== 'accepted' || Date.parse(c.end_at) > now)) fail('Past accepted meeting evidence mismatch');
  return result;
}
function priority(row, now) {
  if (row.stage === 'declined') return ['DO_NOT_CONTACT', 'No outreach; retain the decline evidence.'];
  if (row.stage === 'reply_needs_response') return [row.kind === 'buyer' ? 'P0' : row.kind === 'partner' ? 'P2' : 'P3', 'Review the inbound reply before any follow-up.'];
  if (row.stage === 'meeting_requested') {
    const newerInbound = row.latest_inbound_at && Date.parse(row.latest_inbound_at) > Date.parse(row.latest_outbound_at);
    if (row.latest_outbound_at && !newerInbound && now - Date.parse(row.latest_outbound_at) < 2 * DAY) return ['WAIT', 'A follow-up was sent less than 48 hours ago; verify newer replies before sending again.'];
    return [row.kind === 'buyer' ? 'P0' : 'P2', 'Resolve the meeting request with verified availability.'];
  }
  if (row.stage === STAGES[0]) return ['P1', Date.parse(row.calendar.end_at) <= now ? 'The event is past; verify its outcome. An invitation is not attendance.' : 'Invitation exists; attendee acceptance is not confirmed.'];
  if (row.stage === STAGES[1]) return ['P1', 'Verify the meeting outcome. A past accepted event is not proof the meeting occurred.'];
  if (row.stage === 'requalification') return ['P2', 'Verify current fit and context before proposing outreach.'];
  return ['P3', 'Review existing conversation and ownership before any action.'];
}

/** Pure manifest -> audit queue. Bad evidence is unavailable, never an empty success. */
export function buildConversionQueue(manifest, { now = new Date().toISOString(), limit = 50, offset = 0 } = {}) {
  try {
    const clock = Date.parse(instant(now, 'current time'));
    if (!object(manifest) || manifest.schema_version !== 'byteport.conversion-evidence.v1') fail('Unsupported evidence schema');
    const observedAt = instant(manifest.observed_at, 'manifest observation');
    if (Date.parse(observedAt) > clock + 300000) fail('Observation is in the future');
    if (!object(manifest.coverage)) fail('Invalid coverage');
    const coverage = metadata(manifest.coverage);
    if (!Array.isArray(manifest.items) || manifest.items.length > 1000) fail('Invalid evidence items');
    const seen = new Set();
    const rows = manifest.items.map(item => {
      if (!object(item) || !STAGES.includes(item.stage) || !['buyer', 'partner', 'referral'].includes(item.kind)) fail('Invalid item stage or kind');
      const id = string(item.id, 160, 'item id');
      if (seen.has(id)) fail('Duplicate item id');
      seen.add(id);
      if (!Array.isArray(item.sources) || item.sources.length < 1 || item.sources.length > 20) fail('Invalid item sources');
      const sources = item.sources.map(source);
      if (sources.some(s => Date.parse(s.observed_at) > clock + 300000)) fail('Source observation is in the future');
      const row = { id, person: string(item.person, 240, 'person'), company: string(item.company, 240, 'company'), owner: string(item.owner, 120, 'owner'), kind: item.kind, stage: item.stage, latest_inbound_at: instant(item.latest_inbound_at, 'latest inbound', true), latest_outbound_at: instant(item.latest_outbound_at, 'latest outbound', true), next_action: string(item.next_action, 1500, 'next action'), sources, calendar: calendar(item.calendar, item.stage, clock) };
      if (row.calendar && !sources.some(s => ['calendar', 'googlecalendar'].includes(s.provider) && s.id === row.calendar.event_id)) fail('Calendar source binding required');
      if ([row.latest_inbound_at, row.latest_outbound_at].some(t => t && Date.parse(t) > clock + 300000)) fail('Message time is in the future');
      const stale = clock - Math.min(Date.parse(observedAt), ...sources.map(s => Date.parse(s.observed_at))) > DAY;
      const [tier, reason] = priority(row, clock);
      return { ...row, priority: tier, priority_reason: reason, evidence_stale: stale, freshness_note: stale ? 'Evidence is over 24 hours old; refresh native sources before acting.' : 'Point-in-time audit only; newer provider activity may exist.' };
    });
    const rank = { P0: 0, P1: 1, P2: 2, P3: 3, WAIT: 4, DO_NOT_CONTACT: 5 };
    rows.sort((a, b) => rank[a.priority] - rank[b.priority] || (Date.parse(a.latest_inbound_at || observedAt) - Date.parse(b.latest_inbound_at || observedAt)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const countsByStage = Object.fromEntries(STAGES.map(stage => [stage, 0]));
    for (const row of rows) countsByStage[row.stage]++;
    const size = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(100, Math.trunc(Number(limit)))) : 50;
    const start = Number.isFinite(Number(offset)) ? Math.max(0, Math.trunc(Number(offset))) : 0;
    return { ...FLAGS, state: clock - Date.parse(observedAt) > DAY || rows.some(row => row.evidence_stale) ? 'stale' : 'ready', observed_at: observedAt, coverage, rows: rows.slice(start, start + size), total: rows.length, counts_by_stage: countsByStage, limit: size, offset: start };
  } catch (error) {
    return unavailable(error instanceof Error && /^(Invalid|Unsupported|Unsafe|Duplicate|Calendar|Pending|Past|Observation|Source observation|Message time)/.test(error.message) ? error.message : 'Invalid conversion evidence');
  }
}

/** Synchronous, read-only bounded file reader; no provider calls or execution. */
export function readConversionQueue(file, options) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) return unavailable('Evidence file exceeds the size limit or is not a regular file');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const read = readSync(fd, buffer, size, buffer.length - size, null);
      if (!read) break;
      size += read;
    }
    if (size > MAX_BYTES) return unavailable('Evidence file exceeds the size limit');
    return buildConversionQueue(JSON.parse(buffer.subarray(0, size).toString('utf8')), options);
  } catch { return unavailable('Evidence file could not be read or parsed'); }
  finally { if (fd !== undefined) closeSync(fd); }
}
