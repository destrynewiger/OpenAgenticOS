// Existing-engine scheduler and durable outbox; no remote execution or providers.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { getDb } from './db.js';
import { DATA_DIR } from './config.js';
import { readAmplemarketIntakeAudit } from './amplemarketCapture.js';
import { sourceReviewSummary } from './amplemarketSourceReview.js';
import { initializeSources, reconcileSources, sourceCoverage } from './sourceReconciliation.js';
import { initializePipeline, reconcilePipeline, pipelineSummary, runPreparationBatch } from './gtmPipeline.js';

const require = createRequire(import.meta.url);
// qualified-campaign-producer/1
const qualifiedCampaigns = require("/Users/alex-byteport/.local/share/byteport-human-job-router/campaign-autonomy/campaign-pipeline-runtime.cjs");
const results = require('/Users/alex-byteport/Documents/byteport/prospecting-assembly-line/gtm-execution-results.js');
const outputDir = path.join(DATA_DIR, 'execution-results/preparation');
let active = false;
let runtime = { state: 'starting', interval_seconds: 60, batch_capacity: 100, last_cycle_at: null,
  external_actions: 0, provider_mutations: 0, spend: 0 };

export function publishPreparationOutbox({ outputDirectory = outputDir } = {}) {
  const database = getDb();
  database.exec(`CREATE TABLE IF NOT EXISTS gtm_pipeline_published (
    artifact_id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, receipt_path TEXT NOT NULL, published_at TEXT NOT NULL
  )`);
  const unpublished = database.prepare(`SELECT r.* FROM gtm_pipeline_receipts r
    LEFT JOIN gtm_pipeline_published p ON p.artifact_id=r.artifact_id
    WHERE p.artifact_id IS NULL ORDER BY r.accepted_at,r.id LIMIT 100`).all();
  if (!unpublished.length) return { published: 0 };
  const artifacts = unpublished.map(receipt => {
    const row = database.prepare('SELECT * FROM gtm_pipeline_artifacts WHERE id=?').get(receipt.artifact_id);
    if (!row) throw new Error('Preparation artifact missing; receipt publication held');
    const packet = JSON.parse(row.artifact_json);
    if (results.stableSha256(packet) !== row.artifact_sha256 || receipt.artifact_sha256 !== row.artifact_sha256 ||
        packet.completion_scope !== 'preparation_only' || packet.business_completion_confirmed !== false ||
        packet.external_actions !== 0 || packet.provider_mutations !== 0 || packet.spend !== 0) {
      throw new Error('Preparation artifact failed integrity or scope verification');
    }
    return { receipt, row, packet };
  });
  const digest = results.stableSha256(unpublished.map(r => [r.id, r.artifact_sha256]));
  const batchId = `gtm-local-preparation-${digest.slice(0, 24)}`;
  const summary = `${artifacts.length} local evidence packets prepared and read back. These are research inputs and next-action plans, not completed research, remote dispatch, or outreach.`;
  const native = {
    schema_version: 'byteport.readonly-preparation.v1', job_id: batchId, run_id: digest,
    source_job_id: 'gtm-owned-preparation-pipeline', source_run_id: digest,
    workspace_id: 'local-gtm-command-center', state: 'completed',
    started_at: artifacts[0].receipt.accepted_at,
    completed_at: artifacts.at(-1).receipt.accepted_at,
    query: { source: 'data/gtm.db', operation: 'prepare_and_verify_local_evidence_packets', business_completion: false },
    receipts: artifacts.map(({ row, receipt }) => ({ id: receipt.id, artifact_id: row.id,
      artifact_sha256: row.artifact_sha256, source: `sqlite://gtm_pipeline_artifacts/${row.id}` })),
    tasks: artifacts.map(({ row, packet }) => ({ id: row.job_id, owner: packet.owner_id,
      title: `${packet.stage}: ${packet.account.name}`, due_at: null })),
    summary, result_sha256: results.stableSha256(summary),
    external_actions_performed: 0, provider_mutations_performed: 0, spend_usd: 0,
  };
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  const file = path.join(outputDirectory, `${batchId}.json`);
  const content = `${JSON.stringify(native, null, 2)}\n`;
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, 'utf8') !== content) throw new Error('Existing preparation outbox receipt conflicts; no overwrite');
  } else {
    // Publish a complete, fsynced inode without overwriting a concurrent writer.
    // A crash before link leaves only an ignored .pending file, never partial JSON.
    const pending = path.join(outputDirectory, `.${batchId}.${randomUUID()}.pending`);
    const fd = fs.openSync(pending, 'wx', 0o600);
    try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(pending, file); }
    catch (error) {
      if (error.code !== 'EEXIST' || fs.readFileSync(file, 'utf8') !== content) throw error;
    }
    const directory = fs.openSync(outputDirectory, 'r');
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    fs.unlinkSync(pending); // Only our new temporary link; final receipt stays durable.
  }
  const readback = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (results.stableSha256(readback) !== results.stableSha256(native)) throw new Error('Preparation outbox readback mismatch');
  database.exec('BEGIN IMMEDIATE');
  try {
    const insert = database.prepare('INSERT OR IGNORE INTO gtm_pipeline_published VALUES(?,?,?,?)');
    for (const item of artifacts) insert.run(item.row.id, batchId, file, new Date().toISOString());
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
  return { published: artifacts.length, batch_id: batchId, receipt_path: file };
}

export function runPipelineCycle({ limit = 100 } = {}) {
  if (active) return { ...runtime, state: 'running' };
  active = true;
  const started = new Date().toISOString();
  try {
    initializeSources();
    const sources = reconcileSources({ apply: true });
    initializePipeline();
    const reconciliation = reconcilePipeline();
    const batch = runPreparationBatch({ limit });
    let campaign;
    try { campaign = qualifiedCampaigns.runCampaignCycle({ db: getDb() }); }
    catch (error) { campaign = { state: 'error', reason: String(error.message).slice(0, 300), observed_at: started }; }
    let published = 0;
    // Drain only durable local receipts, never repeat a provider/model request.
    for (let i = 0; i < 10; i++) {
      const out = publishPreparationOutbox();
      published += out.published;
      if (!out.published) break;
    }
    runtime = { ...runtime, state: 'running', last_cycle_at: started, completed_at: new Date().toISOString(),
      reconciliation, campaign, prepared_this_cycle: batch.processed, pending_preparation: batch.remaining,
      published_this_cycle: published, source_state: sources.unavailable?.length ? 'partial' : 'reconciled',
      source_unavailable: sources.unavailable || [],
      model: null, executor: 'local-deterministic', business_execution: 'held', error: null };
  } catch (error) {
    runtime = { ...runtime, state: 'held', last_cycle_at: started, error: String(error.message).slice(0, 240) };
    console.error('[gtm-pipeline] Local cycle held:', runtime.error);
  } finally { active = false; }
  return runtime;
}

export function livePipelineSummary() {
  const summary = pipelineSummary();
  const sources = sourceCoverage();
  const manifests = (sources.manifests || []).map(source => ({
    ...source, source: source.source_id, last_observed_at: source.observed_at,
    records: source.row_count,
    matched: source.source_kind === 'engine_export' ? null : (source.coverage?.matched || 0) + (source.coverage?.inserted || 0),
    held: source.source_kind === 'engine_export' ? null : source.coverage?.held || 0,
    reason: source.source_kind === 'engine_export' ? 'Outbound engine export; not a second imported prospect population.'
      : source.source_kind === 'user_screenshot' ? 'Observed technology mention; event date and buyer intent unverified.'
      : source.source_kind === 'local_coordination' ? 'Existing proposed owner/play assignment; current identity, channel and play checks remain required. Not accepted dispatch.'
      : 'Historical Byteport source bundle; qualification and current contact history still required.',
  }));
  return { ...summary, coverage: [...summary.coverage, ...manifests, ...(runtime.source_unavailable || [])], source_coverage: sources, runtime };
}

export function pipelineIntake({ limit = 50, offset = 0, auditDirectory = path.join(DATA_DIR, 'source-evidence') } = {}) {
  limit = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(500, Math.floor(Number(limit)))) : 50;
  offset = Number.isFinite(Number(offset)) ? Math.max(0, Math.floor(Number(offset))) : 0;
  const database = getDb();
  const total = database.prepare("SELECT COUNT(*) n FROM gtm_source_records WHERE status='held'").get().n;
  const rows = database.prepare("SELECT * FROM gtm_source_records WHERE status='held' ORDER BY record_type,id LIMIT ? OFFSET ?").all(limit, offset).map(row => {
    const record = JSON.parse(row.record_json);
    return { id: row.id, account_id: row.account_id, account_name: record.account_name || record.company || '',
      person_name: row.record_type === 'person' ? record.name || '' : '', record_type: row.record_type,
      hold_reason: row.hold_reason, source_ref: row.source_ref, owner_id: 'alex-newiger',
      observed_at: row.observed_at, technology: record.technology || '',
      next_action: /suppression|blocked/.test(row.hold_reason || '') ? 'Preserve the restriction; do not contact.'
        : 'Verify the source identity and account match before this observation can enter an actionable play.',
      status: 'held', business_completion_confirmed: false };
  });
  return { rows, total, limit, offset, amplemarket_capture: readAmplemarketIntakeAudit({ directory: auditDirectory }), source_review: sourceReviewSummary(auditDirectory) };
}

export function startPipelineRuntime() {
  runPipelineCycle({ limit: 100 });
  const timer = setInterval(() => runPipelineCycle(), 60_000);
  timer.unref();
  return timer;
}
