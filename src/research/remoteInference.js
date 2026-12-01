// Public source selection through the existing ChatGPT subscription. No local
// inference, browser, tools, paid API fallback, or automatic ambiguous replay.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isIP } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { validateExtraction } from './overnightEvidence.js';

export const REMOTE_RESEARCH_SYSTEM_SHA256 = '600fce02c9c9384fc460837a78b1afaee4ffb2dd4e1d736767ebc3791146f5ce';
const hash = value => createHash('sha256').update(value).digest('hex');
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
const invalid = () => Object.assign(new Error('Invalid bounded public research request'), { status: 400, inference_started: false });
export function validateRemoteResearchRequest(body) {
  if (!exact(body, ['routing_job', 'extraction_format', 'candidates', 'idempotency_key', 'messages', 'max_tokens', 'source_windows'])
    || !exact(body.routing_job, ['id', 'class', 'transformation', 'bounded', 'supplied_input_complete'])
    || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{1,120}$/.test(body.routing_job.id)
    || body.routing_job.class !== 'bounded_supplied_text' || body.routing_job.transformation !== 'extraction'
    || body.routing_job.bounded !== true || body.routing_job.supplied_input_complete !== true
    || !/^night-research\|[a-f0-9]{64}$/.test(body.idempotency_key)
    || body.extraction_format !== 'candidate_selection_v1' || body.max_tokens !== 256
    || !Array.isArray(body.messages) || body.messages.length !== 2
    || body.messages.some(message => !exact(message, ['role', 'content']) || typeof message.content !== 'string')
    || body.messages[0].role !== 'system' || body.messages[1].role !== 'user'
    || hash(body.messages[0].content) !== REMOTE_RESEARCH_SYSTEM_SHA256
    || Buffer.byteLength(JSON.stringify(body.messages)) > 4096) throw invalid();
  let submitted;
  try { submitted = JSON.parse(body.messages[1].content); } catch { throw invalid(); }
  if (!exact(submitted, ['extraction_format', 'account', 'sources', 'candidates'])
    || submitted.extraction_format !== body.extraction_format
    || typeof submitted.account !== 'string' || !submitted.account || submitted.account !== submitted.account.trim() || submitted.account.length > 100
    || JSON.stringify(submitted.sources) !== JSON.stringify(body.source_windows)
    || JSON.stringify(submitted.candidates) !== JSON.stringify(body.candidates)
    || !Array.isArray(body.source_windows) || body.source_windows.length < 1 || body.source_windows.length > 3) throw invalid();
  for (const source of body.source_windows) {
    if (!exact(source, ['id', 'url', 'title', 'text', 'fetched_at', 'published_at'])
      || typeof source.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(source.id)
      || typeof source.url !== 'string' || source.url.length > 2000 || /[\u0000-\u0020\u007f]/.test(source.url)
      || typeof source.title !== 'string' || source.title !== source.title.trim() || source.title.length > 160
      || typeof source.text !== 'string' || !source.text.trim() || source.text.length > 950
      || typeof source.fetched_at !== 'string' || !Number.isFinite(Date.parse(source.fetched_at))
      || (source.published_at !== null && (typeof source.published_at !== 'string' || !Number.isFinite(Date.parse(source.published_at))
        || Date.parse(source.published_at) > Date.parse(source.fetched_at)))) throw invalid();
    let url;
    try { url = new URL(source.url); } catch { throw invalid(); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port
      || isIP(url.hostname) || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname)
      || /(?:^|\.)(localhost|local|internal|home|lan|test|invalid|example|onion)$/i.test(url.hostname)) throw invalid();
    for (const key of url.searchParams.keys()) if (/^(?:access_token|api_key|apikey|auth|authorization|code|credential|key|password|secret|signature|token)$/i.test(key)) throw invalid();
  }
  if (!validateExtraction({ text: '{"selected_ids":[]}', sources: body.source_windows, request: body }).valid) throw invalid();
  const messages = JSON.stringify(body.messages);
  return { public_input_sha256: hash(messages), request_sha256: hash(JSON.stringify({
    job: { ...body.routing_job, input_bytes: Buffer.byteLength(messages) }, messages: body.messages, max_tokens: body.max_tokens,
  })) };
}

export function isRemoteResearchReceipt(receipt, request) {
  const usage = receipt?.quota_usage;
  return receipt?.transport === 'hermes_codex_remote' && receipt.provider === 'openai-codex'
    && receipt.endpoint_origin === 'https://chatgpt.com' && receipt.public_input_only === true
    && receipt.model === 'gpt-5.6-sol' && receipt.response_model === receipt.model
    && receipt.model_digest === null && receipt.model_digest_verification === 'not_applicable_remote_provider'
    && receipt.state === 'completed' && /^resp_[A-Za-z0-9_-]{8,190}$/.test(receipt.response_id)
    && receipt.public_input_sha256 === hash(JSON.stringify(request.messages))
    && hash(request.messages[0]?.content || '') === REMOTE_RESEARCH_SYSTEM_SHA256
    && receipt.billing === 'existing_chatgpt_subscription'
    && receipt.requested_max_output_tokens === 256 && receipt.output_limit_enforcement === 'accepted_response_only'
    && exact(usage, ['input_tokens', 'output_tokens', 'total_tokens'])
    && Object.values(usage).every(value => Number.isSafeInteger(value) && value >= 0)
    && usage.total_tokens >= usage.input_tokens + usage.output_tokens
    && usage.output_tokens <= 256
    && receipt.external_actions_performed === 0 && receipt.provider_mutations_performed === 0 && receipt.spend_usd === 0;
}

function writeDurable(file, value, exclusive = false) {
  const temporary = exclusive ? file : `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(fd, `${JSON.stringify(value)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (!exclusive) fs.renameSync(temporary, file);
  const dir = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
}
export function invokeHermesCodex(messages) {
  const python = path.join(os.homedir(), '.hermes/tools/python-3.14.7+20260901-darwin-arm64/bin/python3');
  const helper = fileURLToPath(new URL('./hermesCodexExtraction.py', import.meta.url));
  return new Promise((resolve, reject) => {
    let stdout = '', settled = false;
    const child = spawn(python, ['-I', helper], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(new Error('remote_inference_deadline_unknown')); }, 55_000);
    child.on('error', () => finish(Object.assign(new Error('remote_helper_unavailable'), { inference_started: false })));
    child.stdout.on('data', chunk => { stdout += chunk; if (Buffer.byteLength(stdout) > 32_768) { child.kill('SIGKILL'); finish(new Error('remote_receipt_overflow_unknown')); } });
    child.stderr.resume(); // Auth/provider diagnostics must not enter telemetry.
    child.stdin.on('error', () => {});
    child.on('close', () => {
      if (settled) return;
      try { const result = JSON.parse(stdout); finish(null, result); }
      catch { finish(new Error('remote_terminal_receipt_unavailable')); }
    });
    child.stdin.end(JSON.stringify({ messages }));
  });
}

export function createRemoteResearchInference({ directory = path.join(os.homedir(), 'gtm-command-center/data/execution-results/inference'),
  transport = invokeHermesCodex, clock = () => new Date().toISOString() } = {}) {
  return async function execute(body) {
    const fingerprints = validateRemoteResearchRequest(body);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, `${hash(JSON.stringify(body.idempotency_key))}.json`);
    try {
      const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (previous.request_sha256 !== fingerprints.request_sha256) throw Object.assign(new Error('Inference idempotency conflict'), { status: 409 });
      // A running/unknown reservation is preserved. No automatic resubmission.
      return previous;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const receipt = { schema_version: 'byteport.routed-inference-result.v1', job_id: body.routing_job.id,
      idempotency_key: body.idempotency_key, ...fingerprints, state: 'running', started_at: clock(),
      completion_scope: 'inference_only', source_task_completed: false, node_id: os.hostname(), node_name: os.hostname(),
      transport: 'hermes_codex_remote', provider: 'openai-codex', endpoint_origin: 'https://chatgpt.com',
      model: 'gpt-5.6-sol', model_digest: null, model_digest_verification: 'not_applicable_remote_provider',
      requested_max_output_tokens: 256, output_limit_enforcement: 'accepted_response_only',
      public_input_only: true, billing: 'existing_chatgpt_subscription',
      external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0 };
    writeDurable(file, receipt, true);
    let terminal;
    try {
      const response = await transport(body.messages);
      if (response?.state !== 'completed') throw Object.assign(new Error('remote_inference_not_completed'), { inference_started: response?.inference_started });
      terminal = { ...receipt, state: 'completed', completed_at: clock(), response_id: response.response_id,
        response_model: response.response_model, quota_usage: response.quota_usage,
        result: response.result, result_sha256: typeof response.result === 'string' ? hash(response.result) : null };
      if (!isRemoteResearchReceipt(terminal, body) || typeof terminal.result !== 'string' || !terminal.result.trim()
        || Buffer.byteLength(terminal.result) > 8192 || terminal.quota_usage.output_tokens > 256) throw new Error('remote_terminal_provenance_invalid');
    } catch (error) {
      const didNotStart = error.inference_started === false;
      const observed = terminal && /^resp_[A-Za-z0-9_-]{8,190}$/.test(terminal.response_id)
        && exact(terminal.quota_usage, ['input_tokens', 'output_tokens', 'total_tokens'])
        && Object.values(terminal.quota_usage).every(value => Number.isSafeInteger(value) && value >= 0)
        ? { response_id: terminal.response_id, response_model: String(terminal.response_model).slice(0, 200),
          quota_usage: terminal.quota_usage, result_sha256: terminal.result_sha256,
          result_bytes: typeof terminal.result === 'string' ? Buffer.byteLength(terminal.result) : null } : null;
      terminal = { ...receipt, state: didNotStart ? 'failed' : 'unknown', observed_at: clock(),
        ...(observed ? { native_response_observation: observed } : {}),
        ...(didNotStart ? { completed_at: clock(), failure_phase: 'pre_dispatch', inference_started: false } : {}),
        error: didNotStart ? 'remote_preflight_rejected' : 'remote_terminal_outcome_unknown',
        recovery: didNotStart ? 'preflight_failed_no_inference_submitted' : 'readback_required_no_automatic_resubmit' };
    }
    writeDurable(file, terminal);
    return terminal;
  };
}
export const executeRemoteResearchInference = createRemoteResearchInference();
