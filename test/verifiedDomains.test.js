import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupVerifiedResearchDomain, VERIFIED_RESEARCH_DOMAIN_SCHEMA } from '../src/research/verifiedDomains.js';

const NOW = '2026-09-10T04:00:00.000Z';
const account = () => ({ id: 42, name: 'Acme Corporation', domain: '', website: '' });
const record = changes => ({ account_id: 42, account_name: 'Acme Corporation', domain: 'acme.com', source_url: 'https://www.acme.com/about',
  observed_at: '2026-09-09T20:00:00-07:00', evidence_quote: 'Acme Corporation builds infrastructure for distributed data teams.', ...changes });
const manifest = mappings => ({ schema_version: VERIFIED_RESEARCH_DOMAIN_SCHEMA, mappings: mappings || [record()] });
const lookup = (changes = {}) => lookupVerifiedResearchDomain({ account: account(), manifest: manifest(), now: NOW, ...changes });

test('exact verified identity returns research-only candidate and exact bounded provenance', () => {
  const candidate = lookup();
  assert.equal(candidate.domain, 'acme.com');
  assert.equal(candidate.domain_qualification, 'research_only_verified_manifest_identity');
  assert.equal(candidate.native_domain, ''); assert.equal(candidate.native_website, '');
  assert.deepEqual(candidate.domain_provenance, [{ schema_version: VERIFIED_RESEARCH_DOMAIN_SCHEMA, ...record() }]);
  assert.equal(Object.hasOwn(candidate, 'outreach_eligible'), false);
  assert.ok(lookup({ now: new Date(NOW) })); assert.ok(lookup({ now: Date.parse(NOW) }));
});

test('lookup requires exact typed account ID and exact native name without fuzzy matching', () => {
  for (const change of [{ id: '42' }, { id: 0 }, { id: -42 }, { id: 43 }, { id: 1.5 }, { id: Number.MAX_SAFE_INTEGER + 1 },
    { name: 'ACME Corporation' }, { name: 'Acme' }, { name: 'Acme Corporation ' }]) assert.equal(lookup({ account: { ...account(), ...change } }), null);
  for (const change of [{ account_id: '42' }, { account_id: 0 }, { account_id: NaN }, { account_id: 43 }, { account_name: 'Acme corporation' }]) {
    assert.equal(lookup({ manifest: manifest([record(change)]) }), null);
  }
});

test('any existing native site field prevents overriding it even when malformed', () => {
  for (const change of [{ domain: 'existing.com' }, { website: 'https://existing.com' }, { domain: 'malformed' }, { website: 'not a website' }]) {
    assert.equal(lookup({ account: { ...account(), ...change } }), null);
  }
  const blank = { ...account(), domain: null, website: '  ' }, candidate = lookup({ account: blank });
  assert.ok(candidate); assert.equal(candidate.native_domain, null); assert.equal(candidate.native_website, '  ');
});

test('canonical domain rejects private, reserved, malformed, noncanonical and IP forms', () => {
  for (const domain of ['localhost', 'printer.local', 'router.internal', 'company.home', 'office.lan', 'a.localdomain', 'x.home.arpa', 'a.arpa',
    'a.test', 'a.invalid', 'a.example', 'a.alt', 'a.onion', 'example.com', 'www.example.org', 'example.net',
    '127.0.0.1', '10.0.0.1', '100.95.103.98', '192.0.2.1', '[::1]', '0x7f000001', '2130706433',
    'Acme.com', 'acme.com.', ' acme.com', 'https://acme.com', 'acme.com/path', 'acme.com:443', 'person@acme.com',
    'bad_host.com', '-bad.com', 'bad-.com', '.acme.com', 'acme..com', `${'a'.repeat(64)}.com`, `${'a.'.repeat(127)}com`]) {
    assert.equal(lookup({ manifest: manifest([record({ domain, source_url: `https://${domain}/` })]) }), null, domain);
  }
});

test('source URL admits only credential-free HTTPS same-domain or proper subdomain pages', () => {
  for (const source_url of ['https://acme.com', 'https://acme.com/', 'https://about.acme.com/company', 'https://www.acme.com:443/about']) {
    assert.ok(lookup({ manifest: manifest([record({ source_url })]) }), source_url);
  }
  for (const source_url of ['http://acme.com', '//acme.com', 'javascript:alert(1)', 'file:///etc/passwd', 'https://evilacme.com/',
    'https://acme.com.evil.com/', 'https://other.com/', 'https://user:password@acme.com/', 'https://@acme.com/',
    'https://acme.com@other.com/', 'https://acme.com:444/', 'https://127.0.0.1/', 'https://acme.com/?token=secret',
    'https://acme.com/?page=about', 'https://acme.com/#identity', 'https://acme.com\\@other.com/', 'https://acme.com/\nabout',
    'https://acme.com /about', `https://acme.com/${'a'.repeat(2_000)}`]) assert.equal(lookup({ manifest: manifest([record({ source_url })]) }), null, source_url);
});

test('strict zoned ISO evidence is never future, stale over 90 days, or silently calendar-normalized', () => {
  const cutoff = Date.parse(NOW) - 90 * 86_400_000;
  assert.ok(lookup({ manifest: manifest([record({ observed_at: new Date(cutoff).toISOString() })]) }));
  assert.ok(lookup({ manifest: manifest([record({ observed_at: NOW })]) }));
  for (const observed_at of [new Date(cutoff - 1).toISOString(), new Date(Date.parse(NOW) + 1).toISOString(),
    '2026-02-30T04:00:00Z', '2026-09-09', '2026-09-09T04:00:00', '2026-09-09T24:00:00Z',
    '2026-09-09T04:60:00Z', '2026-09-09T04:00:60Z', '2026-09-09T04:00:00+24:00', '2026-09-09T04:00:00+00:60',
    '2026-13-01T04:00:00Z', '2026-09-00T04:00:00Z', 'not-a-date', null, 0]) assert.equal(lookup({ manifest: manifest([record({ observed_at })]) }), null);
  for (const now of [undefined, NaN, Infinity, 'invalid', '2026-09-10', new Date(NaN)]) assert.equal(lookup({ now }), null);
});

test('whole manifest fails closed on malformed records and conflicting duplicate account IDs', () => {
  for (const bad of [null, {}, [], { schema_version: 'wrong', mappings: [record()] }, { schema_version: VERIFIED_RESEARCH_DOMAIN_SCHEMA, mappings: {} },
    manifest([record(), null]), manifest([record(), record({ account_id: 7, domain: 'unsafe.local' })]),
    manifest([record(), record({ domain: 'other.com', source_url: 'https://other.com/' })]),
    manifest([record(), record({ evidence_quote: 'A different observed identity quote with conflicting provenance.' })])]) {
    assert.equal(lookup({ manifest: bad }), null);
  }
  assert.equal(lookup({ manifest: manifest([]) }), null);
  assert.ok(lookup({ manifest: manifest([record(), record()]) }), 'identical duplicate evidence is unambiguous');
});

test('identity quote is bounded plain text and lookup never changes input objects or copies unrelated fields', () => {
  for (const evidence_quote of ['', 'too short', 'a'.repeat(501), '\nAcme Corporation identity.', 'Acme Corporation\u0000 identity page.', null, {}]) {
    assert.equal(lookup({ manifest: manifest([record({ evidence_quote })]) }), null);
  }
  const native = Object.freeze(account()), entry = Object.freeze(record({ unrelated_payload: 'do-not-copy' }));
  const input = Object.freeze({ schema_version: VERIFIED_RESEARCH_DOMAIN_SCHEMA, mappings: Object.freeze([entry]) });
  const before = JSON.stringify({ native, input }), first = lookup({ account: native, manifest: input });
  assert.equal(JSON.stringify({ native, input }), before); assert.doesNotMatch(JSON.stringify(first), /unrelated_payload|do-not-copy/);
  first.domain_provenance[0].domain = 'changed-result-only.com';
  assert.equal(lookup({ account: native, manifest: input }).domain_provenance[0].domain, 'acme.com');
});
