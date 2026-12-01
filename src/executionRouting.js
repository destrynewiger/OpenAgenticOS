import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const source = path.join(os.homedir(), 'Documents/byteport/prospecting-assembly-line');
const dataDir = path.join(os.homedir(), 'gtm-command-center/data');
const snapshotPath = path.join(dataDir, 'pair-routing.json');
const inferenceDir = path.join(dataDir, 'execution-results/inference');
const pairDir = path.join(os.homedir(), 'Library/Application Support/Nvidia Corporation/Personal AI Router');
// Bounded research inference is at most 4096 input bytes and 256 output tokens
// on a 2B model. The synchronous transport destroys its socket at this deadline,
// so a longer bound avoids needless unknown outcomes on a busy peer; pacing is
// unchanged because the research worker never overlaps its own requests.
const INFERENCE_DEADLINE_MS = 300_000;
// Controlled recovery for uncertain outcomes (byteport.lost-inference-reconciliation.v1):
// a synchronous transport that hit its deadline can never deliver a terminal
// receipt afterwards, so after this age, with the executing node read back live
// and idle through the same authenticated transport, the attempt is recorded as
// lost. A lost receipt is terminal, is never relabeled as completed, and its
// idempotency key is never replayed; the owning task may re-queue a new attempt.
export const LOST_INFERENCE_POLICY = 'byteport.lost-inference-reconciliation.v1';
export const LOST_INFERENCE_MIN_AGE_MS = 30 * 60_000;
const LOST_INFERENCE_MAX_TELEMETRY_AGE_MS = 120_000;
const LOST_INFERENCE_HISTORY_WINDOW_MS = 15 * 60_000;
const SYNCHRONOUS_TRANSPORTS = new Set(['pair_native_mtls', 'local_managed_engine']);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
let refreshing = null;
let selecting = Promise.resolve();
let preparationRunning = false;
let current = { schema_version: 'byteport.live-routing.v1', state: 'starting', nodes: [], checked_at: null };
try { current = read(snapshotPath); } catch { /* first installed run */ }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  const descriptor = fs.openSync(temporary, 'w', 0o600);
  try { fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  fs.renameSync(temporary, file);
  syncDirectory(path.dirname(file));
}
function syncDirectory(directory) {
  const descriptor = fs.openSync(directory, 'r');
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}
function resultsModule() { return require(path.join(source, 'gtm-execution-results.js')); }
function policyModule() { return require(path.join(source, 'pair-routing-policy.js')); }
function clusterModule() { return require(path.join(source, 'pair-cluster-client.js')); }
function prepareFailedAttio() {
  if (preparationRunning) return;
  const failed = executionResults().results?.find(result => result.source === 'hermes_cron' && result.job_id === '3f3f831c1ae6' && result.state === 'FAILED');
  if (!failed) return;
  const run = `attio-signal-task-preparation:${failed.run_id}`;
  const file = path.join(dataDir, 'execution-results/preparation', `${crypto.createHash('sha256').update(run).digest('hex')}.json`);
  if (fs.existsSync(file) || fs.existsSync(`${file}.lock`)) return;
  preparationRunning = true;
  execFile(process.execPath, [path.join(source, 'scripts/prepare-attio-task-recovery.js'), failed.run_id], { timeout: 510000, maxBuffer: 16384 }, error => {
    preparationRunning = false;
    if (error) console.error('[attio-preparation] Read-only recovery failed; see its durable result.');
    refreshExecutionState().catch(() => {});
  });
}
export function executionResults() {
  try { return resultsModule().readExecutionResults(); }
  catch (error) { return { state: 'unavailable', error: String(error.message).slice(0, 200), results: [] }; }
}
export function routingStatus() {
  const age = current.checked_at ? Date.now() - Date.parse(current.checked_at) : Infinity;
  return { ...current, stale: age > 90000, refresh_in_progress: Boolean(refreshing), readonly_recovery_running: preparationRunning, cloud_execution: 'HELD: no admitted privacy-compatible capable provider route', execution: executionResults(), endpoint: 'http://127.0.0.1:4100/api/execution-results', status_url: 'http://127.0.0.1:4100/#/jobs' };
}
export function refreshExecutionState() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    let executionError = null;
    try { await resultsModule().reconcileExecutionResults(); } catch (error) { executionError = String(error.message).slice(0, 200); }
    try {
      const fleet = await clusterModule().collectFleet();
      current = { ...fleet, schema_version: 'byteport.live-routing.v1', state: 'running', execution_error: executionError, engine: 'gtm-command-center', model_policy: path.join(source, 'config/pair-routing-policy.json'), effects: { external_actions: 0, provider_mutations: 0, spend: 0 } };
    } catch (error) {
      current = { ...current, state: 'degraded', checked_at: new Date().toISOString(), error: String(error.message).slice(0, 200), execution_error: executionError, nodes: [] };
    }
    writeJson(snapshotPath, current);
    prepareFailedAttio();
    return routingStatus();
  })().finally(() => { refreshing = null; });
  return refreshing;
}
export function inferenceSnapshotNeedsRefresh(snapshot, policy, now = Date.now()) {
  const scheduler = policy?.local_scheduler;
  const limits = [scheduler?.max_observation_age_ms, scheduler?.max_telemetry_age_ms,
    scheduler?.max_future_clock_skew_ms];
  if (!Number.isFinite(now) || limits.some(value => !Number.isFinite(value) || value < 0)) return true;
  const expired = (value, limit) => {
    const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
    const age = now - timestamp;
    return !Number.isFinite(age) || age < -scheduler.max_future_clock_skew_ms || age > limit;
  };
  // Collection completion is not the age of each node's underlying observation.
  // Refresh evidence only; selectRoute still enforces trust, resources and policy.
  if (expired(snapshot?.checked_at, Math.min(30000, scheduler.max_observation_age_ms))) return true;
  if (!Array.isArray(snapshot?.nodes) || snapshot.nodes.length === 0) return true;
  return snapshot.nodes.some(node => node?.online === true && node.trusted === true && (
    expired(node.checked_at, scheduler.max_observation_age_ms) ||
    expired(node.telemetry_at, scheduler.max_telemetry_age_ms)));
}
export async function chooseInferenceRoute(job) {
  const policy = read(path.join(source, 'config/pair-routing-policy.json'));
  if (inferenceSnapshotNeedsRefresh(current, policy)) await refreshExecutionState();
  // A documented cloud candidate is not a configured/admitted execution path.
  // The existing free provider prohibits confidential/personal GTM inputs.
  policy.cloud_route.enabled = false;
  // Outstanding/uncertain requests retain their reservation across a restart.
  // Never assume a timed-out upstream request stopped consuming resources.
  const reserved = new Set();
  if (fs.existsSync(inferenceDir)) for (const name of fs.readdirSync(inferenceDir)) {
    if (!name.endsWith('.json')) continue;
    try { const receipt = read(path.join(inferenceDir, name)); if (['running', 'unknown'].includes(receipt.state)) reserved.add(receipt.node_id); } catch { throw new Error('Unreadable inference reservation; routing requires reconciliation'); }
  }
  const nodes = current.nodes.map(node => reserved.has(node.uuid) ? { ...node, pending: policy.local_scheduler.health_limits.max_pending + 1 } : node);
  return policyModule().selectRoute({ job, nodes, policy, now: new Date().toISOString() });
}
export async function executeLocalInference(body) {
  let job = body?.routing_job;
  if (!job || typeof job.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{1,120}$/.test(job.id) || typeof body.idempotency_key !== 'string' || body.idempotency_key.length > 200 || body.idempotency_key.length < 8) throw Object.assign(new Error('A stable routing_job.id and idempotency_key are required'), { status: 400 });
  if (job.bounded !== true || job.supplied_input_complete !== true || !['exact_reply', 'arithmetic', 'extraction', 'labeling', 'formatting'].includes(job.transformation)) throw Object.assign(new Error('Explicit bounded complete input and a qualified transformation are required'), { status: 400 });
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.some(m => !['user', 'system', 'assistant'].includes(m.role) || typeof m.content !== 'string') || Buffer.byteLength(JSON.stringify(body.messages)) > 4096 || body.tools?.length || !['local_transform', 'bounded_supplied_text'].includes(job.class)) throw Object.assign(new Error('This endpoint accepts up to 4096 bytes of supplied-text transformation without tools'), { status: 400 });
  job = { ...job, input_bytes: Buffer.byteLength(JSON.stringify(body.messages)) };
  const requestHash = hash({ job, messages: body.messages, max_tokens: body.max_tokens || 256 });
  const key = hash(body.idempotency_key);
  const receiptPath = path.join(inferenceDir, `${key}.json`);
  fs.mkdirSync(inferenceDir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(receiptPath)) {
    const previous = read(receiptPath);
    if (previous.request_sha256 !== requestHash) throw Object.assign(new Error('Idempotency key conflicts with the stored request'), { status: 409 });
    if (previous.state === 'completed') return previous;
    throw Object.assign(new Error(`Existing inference is ${previous.state}; reconcile its receipt before retrying`), { status: 409 });
  }
  // Serialize selection plus durable reservation, not inference itself.
  const previousSelection = selecting;
  let releaseSelection;
  selecting = new Promise(resolve => { releaseSelection = resolve; });
  await previousSelection;
  let decision, node, model, nativeModel, receipt;
  try {
  decision = await chooseInferenceRoute(job);
  if (decision.state !== 'READY' || decision.inference?.mode !== 'local_pair') return { schema_version: 'byteport.local-capacity-deferral.v1', state: 'held', job_id: job.id, idempotency_key: body.idempotency_key, request_sha256: requestHash, inference_started: false, failure_phase: 'pre_dispatch', completion_scope: 'inference_only', source_task_completed: false, decision, error: 'No qualified local route is currently available' };
  const selection = decision.inference.node;
  const nodeId = typeof selection === 'string' ? selection : selection?.uuid || selection?.id || selection?.node_id;
  node = current.nodes.find(n => n.uuid === nodeId || n.id === nodeId);
  if (!node) throw Object.assign(new Error('Selected node is absent from current native inventory'), { status: 503 });
  const modelSelection = decision.inference.model;
  model = typeof modelSelection === 'string' ? modelSelection : modelSelection?.id || modelSelection?.tag || modelSelection?.name || modelSelection?.model;
  nativeModel = node.models.find(m => m.name === model || m.model === model);
  if (!nativeModel?.digest || nativeModel.digest !== decision.inference.model.digest) throw Object.assign(new Error('Selected model digest differs from the qualified route'), { status: 503 });
  receipt = { schema_version: 'byteport.routed-inference-result.v1', job_id: job.id, idempotency_key: body.idempotency_key, request_sha256: requestHash, state: 'running', started_at: new Date().toISOString(), completion_scope: 'inference_only', source_task_completed: false, node_id: node.uuid, node_name: node.name, model, model_digest: nativeModel.digest, transport: node.transport, decision, external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0 };
  // Exclusive durable reservation happens before the inference request.
  try {
    const descriptor = fs.openSync(receiptPath, 'wx', 0o600);
    try { fs.writeFileSync(descriptor, `${JSON.stringify(receipt, null, 2)}\n`); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    syncDirectory(inferenceDir);
  }
  catch (error) { if (error.code === 'EEXIST') throw Object.assign(new Error('Inference reservation already exists'), { status: 409 }); throw error; }
  } finally { releaseSelection(); }
  try {
    const constraints = decision.inference.request_constraints;
    const response = await clusterModule().inferOnNode(node, { model, messages: body.messages, stream: false, temperature: constraints.temperature, max_tokens: Math.max(1, Math.min(Number(body.max_tokens) || 256, constraints.max_output_tokens)), reasoning_effort: constraints.reasoning_effort }, INFERENCE_DEADLINE_MS);
    const choice = response.choices?.[0];
    if (response.model !== model) throw new Error('Terminal response model differs from the selected model');
    if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' || !choice.message.content.trim()) throw new Error('Inference lacks a complete nonempty terminal response');
    const terminal = { ...receipt, state: 'completed', completed_at: new Date().toISOString(), response_id: response.id || null, response_model: response.model, model_digest_verification: 'authenticated_pre_dispatch_inventory_not_server_attestation', result: choice.message.content, result_sha256: crypto.createHash('sha256').update(choice.message.content).digest('hex'), usage: response.usage || null };
    writeJson(receiptPath, terminal);
    try { await resultsModule().reconcileExecutionResults(); }
    catch { return { ...terminal, orchestration_state: 'pending_reconciliation' }; }
    return terminal;
  } catch (error) {
    const didNotStart = error.inference_started === false;
    const terminal = { ...receipt, state: didNotStart ? 'failed' : 'unknown', observed_at: new Date().toISOString(), ...(didNotStart ? { completed_at: new Date().toISOString(), failure_phase: 'pre_dispatch', inference_started: false } : {}), error: String(error.message).slice(0, 200), recovery: didNotStart ? 'preflight_failed_no_inference_submitted' : 'readback_required_no_automatic_resubmit' };
    writeJson(receiptPath, terminal);
    try { await resultsModule().reconcileExecutionResults(); } catch { /* original terminal stays durable */ }
    return terminal;
  }
}
// Origin-side PAIR workload history around a reservation. Engine chat completions
// over pair_native_mtls are not registered as PAIR workloads (verified against
// known completed runs), so this is corroborating evidence, never proof.
export function localWorkloadHistory({ nodeId, model, from, to, directory = pairDir } = {}) {
  const files = ['workloads-history.json', 'workloads-history.json.1', 'workloads-history.json.2', 'workloads-history.json.3'];
  const summary = { source: 'origin_pair_workloads_history', files_read: 0, entries: 0, earliest_created_at: null, covers_window: false, matches: [],
    note: 'Engine chat completions over pair_native_mtls are not registered as PAIR workloads; absence here cannot confirm or deny the original request.' };
  const seen = new Set();
  let earliest = null;
  for (const name of files) {
    let rows;
    try { rows = read(path.join(directory, name)); } catch { continue; }
    if (!Array.isArray(rows)) continue;
    summary.files_read += 1;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const created = Number(row.createdAt);
      if (!Number.isFinite(created)) continue;
      const identity = `${row.id}|${row.runId}|${created}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      summary.entries += 1;
      if (earliest === null || created < earliest) earliest = created;
      if (row.scheduledOn === nodeId && created >= from && created <= to && (!model || row.model === model)) {
        summary.matches.push({ id: row.id ?? null, run_id: row.runId ?? null, model: row.model ?? null, state: row.state ?? null,
          created_at: new Date(created).toISOString(), completed_at: Number.isFinite(Number(row.completedAt)) && row.completedAt ? new Date(Number(row.completedAt)).toISOString() : null });
      }
    }
  }
  summary.covers_window = earliest !== null && earliest <= from;
  summary.earliest_created_at = earliest === null ? null : new Date(earliest).toISOString();
  return summary;
}
export function createLostInferenceReconciler(dependencies = {}) {
  const receiptFile = key => path.join(inferenceDir, `${hash(key)}.json`);
  const readStored = dependencies.readReceipt || (key => { const file = receiptFile(key); return fs.existsSync(file) ? read(file) : null; });
  const writeStored = dependencies.writeReceipt || ((key, value) => writeJson(receiptFile(key), value));
  const readFleet = dependencies.readFleet || (async () => { await refreshExecutionState(); return current; });
  const history = dependencies.workloadHistory || localWorkloadHistory;
  const reconcileResults = dependencies.reconcileExecutionResults || (() => resultsModule().reconcileExecutionResults());
  const minAgeMs = Number.isFinite(dependencies.minAgeMs) ? dependencies.minAgeMs : LOST_INFERENCE_MIN_AGE_MS;
  const maxTelemetryAgeMs = Number.isFinite(dependencies.maxTelemetryAgeMs) ? dependencies.maxTelemetryAgeMs : LOST_INFERENCE_MAX_TELEMETRY_AGE_MS;
  return async function reconcileLostInference({ idempotencyKey, fallbackReceipt = null, now, dryRun = false } = {}) {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) throw Object.assign(new Error('A stored idempotency_key is required'), { status: 400 });
    const nowIso = new Date(now ?? Date.now()).toISOString();
    const nowMs = Date.parse(nowIso);
    const refuse = (reason, extra = {}) => ({ state: 'unknown', reconciled: false, reason, idempotency_key: idempotencyKey, checked_at: nowIso, ...extra });
    let stored;
    try { stored = readStored(idempotencyKey); } catch { return refuse('stored_receipt_unreadable'); }
    if (stored && stored.state !== 'unknown') return { state: stored.state, reconciled: false, reason: 'stored_receipt_not_unknown', idempotency_key: idempotencyKey, checked_at: nowIso };
    const receipt = stored || (fallbackReceipt && typeof fallbackReceipt === 'object' && !Array.isArray(fallbackReceipt) ? fallbackReceipt : null);
    if (!receipt) return refuse('no_stored_receipt_or_durable_snapshot');
    if (receipt.state !== 'unknown') return refuse('durable_snapshot_not_unknown');
    if (receipt.schema_version !== 'byteport.routed-inference-result.v1' || receipt.idempotency_key !== idempotencyKey
      || typeof receipt.job_id !== 'string' || !/^[a-f0-9]{64}$/.test(String(receipt.request_sha256))) return refuse('receipt_identity_mismatch');
    if (receipt.completion_scope !== 'inference_only' || receipt.source_task_completed !== false) return refuse('receipt_outside_inference_only_scope');
    if (!SYNCHRONOUS_TRANSPORTS.has(receipt.transport)) return refuse('transport_not_synchronous');
    if (!receipt.node_id || !receipt.model || !receipt.model_digest) return refuse('receipt_node_or_model_identity_incomplete');
    if (typeof receipt.result === 'string' || receipt.result_sha256 || receipt.response_id) return refuse('receipt_carries_output_identity');
    const reference = Date.parse(receipt.observed_at || receipt.started_at);
    if (!Number.isFinite(reference)) return refuse('receipt_timestamps_invalid');
    const ageMs = nowMs - reference;
    if (ageMs < minAgeMs) return refuse('below_lost_age_threshold', { age_ms: ageMs, min_age_ms: minAgeMs });
    let fleet;
    try { fleet = await readFleet(); } catch { return refuse('fleet_readback_unavailable'); }
    const node = (fleet?.nodes || []).find(candidate => candidate.uuid === receipt.node_id || candidate.id === receipt.node_id);
    if (!node) return refuse('executing_node_absent_from_fleet');
    // Telemetry freshness is judged against the readback's own clock: a slow
    // fleet collection must not make fresh telemetry look like it is from the future.
    const observedMs = Number.isFinite(Date.parse(fleet?.checked_at)) ? Date.parse(fleet.checked_at) : Date.now();
    const telemetryAt = Date.parse(node.telemetry_at);
    const telemetryAge = Number.isFinite(telemetryAt) ? observedMs - telemetryAt : Infinity;
    const loaded = (node.loaded_models || []).map(entry => entry?.name || entry?.model).filter(Boolean);
    const readback = { node_id: node.uuid || node.id, node_name: node.name || null, online: node.online === true, trusted: node.trusted === true,
      telemetry_valid: node.telemetryValid === true, telemetry_at: node.telemetry_at || null, telemetry_age_ms: Number.isFinite(telemetryAge) ? telemetryAge : null,
      pending: Number.isInteger(node.pending) ? node.pending : null, loaded_models: loaded, model_resident: loaded.includes(receipt.model),
      transport: node.transport || null, checked_at: fleet.checked_at || null };
    if (!readback.online || !readback.trusted || !readback.telemetry_valid || !(telemetryAge >= -5000 && telemetryAge <= maxTelemetryAgeMs)) return refuse('executing_node_not_authenticated_live', { node_readback: readback });
    if (readback.pending !== 0) return refuse('executing_node_reports_pending_workloads', { node_readback: readback });
    let providerHistory;
    try { providerHistory = history({ nodeId: receipt.node_id, model: receipt.model, from: reference - LOST_INFERENCE_HISTORY_WINDOW_MS, to: reference + LOST_INFERENCE_HISTORY_WINDOW_MS }); }
    catch { providerHistory = { source: 'origin_pair_workloads_history', available: false, matches: [] }; }
    if ((providerHistory?.matches || []).some(match => ['running', 'queued'].includes(match.state))) return refuse('provider_history_reports_active_workload', { provider_history: providerHistory });
    const terminal = { ...receipt, state: 'lost', completed_at: nowIso, lost_at: nowIso, recovery: 'attempt_abandoned_requeue_permitted',
      reconciliation: { policy: LOST_INFERENCE_POLICY, reason: 'synchronous_transport_deadline_no_terminal_delivery', reconciled_at: nowIso, reconciled_by: 'gtm-command-center',
        receipt_file_present: Boolean(stored), receipt_source: stored ? 'stored_receipt' : 'durable_attempt_snapshot', age_ms: ageMs, min_age_ms: minAgeMs,
        node_readback: readback, provider_history: providerHistory, result_recoverable: false, replay_of_this_key_permitted: false } };
    if (dryRun) return { state: 'lost', reconciled: false, dry_run: true, receipt: terminal };
    let again;
    try { again = readStored(idempotencyKey); } catch { return refuse('stored_receipt_unreadable'); }
    if (again && again.state !== 'unknown') return { state: again.state, reconciled: false, reason: 'stored_receipt_changed_during_reconciliation', idempotency_key: idempotencyKey, checked_at: nowIso };
    writeStored(idempotencyKey, terminal);
    try { await reconcileResults(); } catch { /* The terminal receipt stays durable; the collector re-reads it on its next cycle. */ }
    return { state: 'lost', reconciled: true, receipt: terminal };
  };
}
export const reconcileLostInference = createLostInferenceReconciler();
export function startExecutionReconciliation() {
  refreshExecutionState().catch(error => console.error('[execution]', String(error.message).slice(0, 200)));
  const timer = setInterval(() => refreshExecutionState().catch(error => console.error('[execution]', String(error.message).slice(0, 200))), 30000);
  timer.unref();
  return timer;
}
