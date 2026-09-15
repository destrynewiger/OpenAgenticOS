// Pure admission of independently verified public identity evidence. This does
// not fetch a page, prove a quote, mutate native records, or authorize outreach.
import { isIP } from 'node:net';

export const VERIFIED_RESEARCH_DOMAIN_SCHEMA = 'byteport.verified-research-domains.v1';
const MAX_AGE_MS = 90 * 86_400_000;
const FIELDS = ['account_id', 'account_name', 'domain', 'source_url', 'observed_at', 'evidence_quote'];
const plainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value, min, max) => typeof value === 'string' && value === value.trim()
  && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

function canonicalPublicDomain(value) {
  if (!cleanText(value, 3, 253) || value !== value.toLowerCase() || isIP(value)
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return false;
  return !/(?:^|\.)(?:localhost|local|localdomain|internal|home|lan|onion|test|invalid|example|alt|arpa)$/.test(value)
    && !/(?:^|\.)example\.(?:com|org|net)$/.test(value);
}

function timestamp(value) {
  if (typeof value !== 'string') return NaN;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return NaN;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, zone] = parts;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59
    || (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59))) return NaN;
  return Date.parse(value);
}

function sameCompanySource(value, domain) {
  if (!cleanText(value, 8, 2_000) || !value.startsWith('https://') || /[\\\s?#]/u.test(value)) return false;
  try {
    const url = new URL(value);
    const authority = value.slice('https://'.length).split('/')[0];
    return url.protocol === 'https:' && !url.username && !url.password && !authority.includes('@') && !url.port
      && canonicalPublicDomain(url.hostname) && (url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  } catch { return false; }
}

function recordValid(record, nowMs) {
  if (!plainObject(record) || !Number.isSafeInteger(record.account_id) || record.account_id <= 0
    || !cleanText(record.account_name, 1, 300) || !canonicalPublicDomain(record.domain)
    || !sameCompanySource(record.source_url, record.domain) || !cleanText(record.evidence_quote, 20, 500)) return false;
  const observed = timestamp(record.observed_at), age = nowMs - observed;
  return Number.isFinite(observed) && age >= 0 && age <= MAX_AGE_MS;
}

/**
 * Returns null unless the complete supplied manifest is well-formed, fresh and
 * unambiguous. Identical duplicate rows are harmless; any conflicting duplicate
 * account ID fails closed. `now` must be an explicit zoned ISO timestamp, Date,
 * or millisecond epoch. Public DNS/IP checks still occur during the actual GET.
 */
export function lookupVerifiedResearchDomain({ account, manifest, now } = {}) {
  if (!plainObject(account) || !Number.isSafeInteger(account.id) || account.id <= 0
    || !cleanText(account.name, 1, 300) || String(account.domain ?? '').trim() || String(account.website ?? '').trim()
    || !plainObject(manifest) || manifest.schema_version !== VERIFIED_RESEARCH_DOMAIN_SCHEMA
    || !Array.isArray(manifest.mappings) || manifest.mappings.length > 10_000) return null;
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : timestamp(now);
  if (!Number.isFinite(nowMs)) return null;
  const records = new Map();
  for (const mapping of manifest.mappings) {
    if (!recordValid(mapping, nowMs)) return null;
    // Copy only the contract fields; never expose unrelated provider payloads.
    const record = Object.fromEntries(FIELDS.map(field => [field, mapping[field]]));
    const prior = records.get(record.account_id);
    if (prior && JSON.stringify(prior) !== JSON.stringify(record)) return null;
    records.set(record.account_id, record);
  }
  const match = records.get(account.id);
  if (!match || match.account_name !== account.name) return null;
  return {
    domain: match.domain,
    domain_qualification: 'research_only_verified_manifest_identity',
    native_domain: account.domain ?? null,
    native_website: account.website ?? null,
    domain_provenance: [{ schema_version: VERIFIED_RESEARCH_DOMAIN_SCHEMA, ...match }],
  };
}
