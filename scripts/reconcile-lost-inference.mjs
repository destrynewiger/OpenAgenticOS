#!/usr/bin/env node
// Operator entry point for the controlled lost-inference policy
// (byteport.lost-inference-reconciliation.v1). Read-only by default and prints
// the exact evidence it gathered; --apply writes the terminal `lost` receipt
// through the same code path the running engine uses. It never fabricates a
// completion, never relabels an outcome as completed, and never replays a key.
//
//   node scripts/reconcile-lost-inference.mjs --job night-research-account-259
//   node scripts/reconcile-lost-inference.mjs --key '<idempotency key>' --apply
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { reconcileLostInference, LOST_INFERENCE_MIN_AGE_MS, LOST_INFERENCE_POLICY } from '../src/executionRouting.js';

const args = process.argv.slice(2);
const flag = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const apply = args.includes('--apply');
const jobId = flag('--job'), keyArg = flag('--key');
if (!jobId && !keyArg) {
  console.error('Usage: node scripts/reconcile-lost-inference.mjs (--job <night-research job id> | --key <idempotency key>) [--apply]');
  process.exit(2);
}
let idempotencyKey = keyArg, fallbackReceipt = null, job = null;
if (jobId) {
  // Read-only snapshot of the durable attempt; the running engine owns every write.
  const db = new DatabaseSync(path.join(os.homedir(), 'gtm-command-center/data/gtm.db'), { readOnly: true });
  try {
    job = db.prepare('SELECT id,state,hold_reason,attempts,current_run_id,inference_key,inference_receipt_json,started_at FROM gtm_night_research_jobs WHERE id=?').get(jobId) || null;
  } finally { db.close(); }
  if (!job) { console.error(`Unknown research job ${jobId}`); process.exit(2); }
  idempotencyKey = idempotencyKey || job.inference_key;
  try { fallbackReceipt = JSON.parse(job.inference_receipt_json); } catch { fallbackReceipt = null; }
}
if (!idempotencyKey) { console.error('The job has no stored inference key; nothing to reconcile.'); process.exit(2); }
const result = await reconcileLostInference({ idempotencyKey, fallbackReceipt, now: new Date().toISOString(), dryRun: !apply });
console.log(JSON.stringify({
  policy: LOST_INFERENCE_POLICY, min_age_ms: LOST_INFERENCE_MIN_AGE_MS, mode: apply ? 'apply' : 'dry_run',
  job: job ? { id: job.id, state: job.state, hold_reason: job.hold_reason, attempts: job.attempts, current_run_id: job.current_run_id, inference_key: job.inference_key, started_at: job.started_at } : null,
  result,
}, null, 2));
process.exit(result.state === 'lost' ? 0 : 1);
