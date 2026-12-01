// Readiness can shorten only a definitively unsubmitted local-capacity cooldown.
// Never mutate attempts here; the existing scheduler owns claim/pacing/leases.
import { createHash } from 'node:crypto';
const INTERVAL = 120_000;
const parse = x => { try { return JSON.parse(x); } catch { return null; } };
const sha = x => createHash('sha256').update(x).digest('hex');
const SELECT = `SELECT j.*,a.id AS capacity_attempt_id,a.job_id AS capacity_attempt_job_id,
 a.state AS capacity_attempt_state,a.reason AS capacity_attempt_reason,a.attempt AS capacity_attempt_number,
 a.input_sha256 AS capacity_attempt_input,a.completed_at AS capacity_attempt_completed,
 a.inference_receipt_json AS capacity_attempt_receipt
 FROM gtm_night_research_jobs j JOIN gtm_night_research_attempts a ON a.id=j.current_run_id AND a.job_id=j.id`;
export function safeCapacityRetry(row, now) {
  if (!row || row.current !== 1 || row.state !== 'retry_wait' || row.hold_reason !== 'no_qualified_local_route'
    || row.result_id || row.outbox_published_at || row.input_sha256 !== row.latest_input_sha256
    || !Number.isFinite(Date.parse(now)) || !(Date.parse(row.next_attempt_at) > Date.parse(now))
    || row.capacity_attempt_id !== row.current_run_id || row.capacity_attempt_job_id !== row.id
    || row.capacity_attempt_state !== 'retry_wait' || row.capacity_attempt_reason !== row.hold_reason
    || row.capacity_attempt_number !== row.attempts || row.capacity_attempt_input !== row.input_sha256
    || !Number.isFinite(Date.parse(row.capacity_attempt_completed))
    || Date.parse(row.capacity_attempt_completed) > Date.parse(now)
    || row.inference_receipt_json !== row.capacity_attempt_receipt) return false;
  const receipt = parse(row.inference_receipt_json), request = parse(row.request_json);
  if (receipt?.schema_version !== 'byteport.local-capacity-deferral.v1' || receipt.state !== 'held'
    || receipt.inference_started !== false || receipt.failure_phase !== 'pre_dispatch'
    || receipt.completion_scope !== 'inference_only' || receipt.source_task_completed !== false
    || receipt.job_id !== row.current_run_id || receipt.idempotency_key !== row.inference_key
    || receipt.decision?.state !== 'HELD' || !Array.isArray(receipt.decision.reasons) || !receipt.decision.reasons.some(r => r?.code === 'no_eligible_local_node')
    || receipt.provider || receipt.transport || receipt.node_id || receipt.response_id || receipt.result || receipt.result_sha256
    || request?.routing_job?.id !== row.current_run_id || request.routing_job.class !== 'bounded_supplied_text'
    || request.routing_job.transformation !== 'extraction' || request.routing_job.bounded !== true
    || request.routing_job.supplied_input_complete !== true || !Array.isArray(request.messages) || !request.messages.length
    || request.messages.some(m => !m || !['system','user','assistant'].includes(m.role) || typeof m.content !== 'string')
    || request.tools?.length || !Number.isInteger(request.max_tokens) || request.max_tokens < 1 || request.max_tokens > 256
    || request.idempotency_key !== row.inference_key) return false;
  const input_bytes = Buffer.byteLength(JSON.stringify(request.messages));
  if (input_bytes > 4096) return false;
  const requestHash = sha(JSON.stringify({job:{...request.routing_job,input_bytes},messages:request.messages,max_tokens:request.max_tokens||256}));
  return receipt.request_sha256 === requestHash;
}
export async function prepareCapacityRetry({db,now,jobId,chooseRoute,isCurrent,readReceipt}) {
  const control = db.prepare('SELECT * FROM gtm_night_research_control WHERE id=1').get();
  if (!control || control.active_job_id || (control.last_started_at && Date.parse(now)-Date.parse(control.last_started_at)<INTERVAL)) return null;
  const scope = jobId ? ' AND id=?' : '';
  const due = db.prepare(`SELECT id FROM gtm_night_research_jobs WHERE current=1 AND state IN ('queued','retry_wait') AND (next_attempt_at IS NULL OR next_attempt_at<=?)${scope} LIMIT 1`).get(now,...(jobId?[jobId]:[]));
  if (due) return null;
  const rows = db.prepare(`${SELECT} WHERE j.current=1 AND j.state='retry_wait' AND j.hold_reason='no_qualified_local_route' AND j.next_attempt_at>? AND CASE WHEN json_valid(j.inference_receipt_json) THEN json_extract(j.inference_receipt_json,'$.schema_version') END='byteport.local-capacity-deferral.v1'${jobId?' AND j.id=?':''} ORDER BY j.priority DESC,j.account_id LIMIT 32`).all(now,...(jobId?[jobId]:[]));
  const row = rows.find(row => safeCapacityRetry(row,now) && isCurrent(row));
  if (!row) return null;
  try { if (readReceipt(row.inference_key)) return null; } catch { return null; }
  const request = parse(row.request_json);
  let decision;
  try { decision = await chooseRoute({...request.routing_job,input_bytes:Buffer.byteLength(JSON.stringify(request.messages))}); }
  catch { return null; }
  if (decision?.state !== 'READY' || decision.inference?.mode !== 'local_pair') return null;
  return {id:row.id,current_run_id:row.current_run_id,inference_key:row.inference_key,request_sha256:parse(row.inference_receipt_json).request_sha256};
}
// Call only inside the scheduler's existing BEGIN IMMEDIATE, after rechecking
// active_job_id and last_started_at. Inference itself rechecks native admission.
export function revalidateCapacityRetry({db,candidate,now,isCurrent,readReceipt}) {
  if (!candidate) return null;
  const row = db.prepare(`${SELECT} WHERE j.id=?`).get(candidate.id);
  if (!safeCapacityRetry(row,now) || row.current_run_id !== candidate.current_run_id || row.inference_key !== candidate.inference_key
    || parse(row.inference_receipt_json).request_sha256 !== candidate.request_sha256 || !isCurrent(row)) return null;
  try { if (readReceipt(row.inference_key)) return null; } catch { return null; }
  return row;
}
