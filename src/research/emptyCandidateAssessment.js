import { buildExtractionRequest, validateExtraction } from './overnightEvidence.js';
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
const canonical = value => JSON.stringify(ordered(value));

// An empty model-selection domain has exactly one valid answer. Rebuild with
// the production candidate/window bounds, not merely a caller's empty array.
// This proves only absence in inspected bounded evidence, never across a site.
export function isValidatedEmptyCandidateRequest({ request, account, sources, jobId }) {
  try {
    if (request?.extraction_format !== 'candidate_selection_v1' || !Array.isArray(request.candidates)
      || request.candidates.length !== 0 || !Array.isArray(sources) || !sources.length) return false;
    const rebuilt = buildExtractionRequest({ jobId, account, sources });
    if (canonical(rebuilt) !== canonical(request)) return false;
    const checked = validateExtraction({ text: '{"selected_ids":[]}', sources, request });
    return checked.valid === true && Array.isArray(checked.findings) && checked.findings.length === 0;
  } catch { return false; }
}
