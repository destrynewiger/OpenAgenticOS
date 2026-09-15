// Identity-only bounded prefix adapter. Existing collector retains URL/DNS/redirect validation.
import https from 'node:https';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { collectPublicEvidence } from './overnightEvidence.js';
export const IDENTITY_PREFIX_MAX_BYTES = 160000;
const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function extractIdentityHead(prefix) {
  const title = prefix.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]?.replace(/<[^>]*>/g, '').trim() || '';
  const descriptions = [];
  for (const tag of prefix.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map(match => [match[1].toLowerCase(), match[3]]));
    if (['description', 'og:description', 'og:site_name'].includes(String(attrs.name || attrs.property).toLowerCase()) && attrs.content) descriptions.push(attrs.content);
  }
  // Complete observed fields only. Never treat truncated script/body text as identity evidence.
  const fields = [...new Set([title, ...descriptions].filter(Boolean))].map(value => value.slice(0, 1200));
  return { title, fields, html: fields.map(field => `<p>${escape(field)}</p>`).join('\n') };
}
function prefixTransport(observations) {
  return (url, { pinnedAddress, signal }) => new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, { method: 'GET', signal, agent: false, family: pinnedAddress.family,
      headers: { accept: 'text/html', 'accept-encoding': 'identity', 'user-agent': 'ByteportIdentityReview/1.0' },
      lookup(_hostname, options, callback) { if (options.all) callback(null, [pinnedAddress]); else callback(null, pinnedAddress.address, pinnedAddress.family); }
    }, response => {
      const chunks = []; let size = 0, settled = false;
      const finish = partial => {
        if (settled) return; settled = true;
        const bytes = Buffer.concat(chunks, size), prefix = bytes.toString('utf8'), extracted = extractIdentityHead(prefix);
        observations.set(url.href, { title: extracted.title, observed_fields: extracted.fields, captured_bytes: size,
          max_bytes: IDENTITY_PREFIX_MAX_BYTES, partial_page: partial, evidence_scope: 'title_and_meta_description_only',
          prefix_sha256: createHash('sha256').update(bytes).digest('hex') });
        resolve({ status: response.statusCode, headers: response.headers, body: extracted.html });
        if (partial) response.destroy();
      };
      response.on('data', chunk => { const remaining = IDENTITY_PREFIX_MAX_BYTES - size; const accepted = chunk.subarray(0, remaining); chunks.push(accepted); size += accepted.length; if (size >= IDENTITY_PREFIX_MAX_BYTES) finish(true); });
      response.on('end', () => finish(false)); response.on('error', error => { if (!settled) reject(error); });
    });
    request.on('error', reject); request.end();
  });
}
export async function collectSourceIdentityEvidence({ account, resolveImpl, timeoutMs } = {}) {
  const observations = new Map();
  const result = await collectPublicEvidence({ account, maxPages: 1, resolveImpl, timeoutMs, fetchImpl: prefixTransport(observations) });
  return { ...result, sources: result.sources.map(source => ({ ...source, ...observations.get(source.url),
    provenance: 'first_party_public_bounded_identity_prefix', qualification: 'identity_context_only_not_verified_account_or_buyer_fit', identity_verified: false })),
    completion_scope: 'bounded_public_identity_fields_only', qualified: false };
}
