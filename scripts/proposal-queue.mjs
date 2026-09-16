#!/usr/bin/env node
// Proposal queue: jobs propose, humans decide, executors act only on approvals. Append-only JSONL.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const QUEUE_ROOT = process.env.PROPOSAL_QUEUE_ROOT
  || path.join(process.env.HOME, '.buzz/RESEARCH/GTM_CONSOLIDATION_20260914/QUEUES');
const WORKFLOWS = ['attio', 'accounts', 'invites', 'engage', 'seo', 'inbox'];

function file(workflow, name) {
  if (!WORKFLOWS.includes(workflow)) throw new Error(`unknown workflow: ${workflow}`);
  fs.mkdirSync(path.join(QUEUE_ROOT, workflow), { recursive: true });
  return path.join(QUEUE_ROOT, workflow, name);
}
function readRows(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}
function appendRow(p, row) { fs.appendFileSync(p, JSON.stringify(row) + '\n'); return row; }

export function propose(workflow, { kind, target, proposed, evidence = [], model = null, notes = '' }) {
  if (!kind || !target || proposed == null) throw new Error('proposal needs kind, target, proposed');
  const created_at = new Date().toISOString();
  const id = `${workflow}-${createHash('sha256').update(JSON.stringify({ kind, target, proposed })).digest('hex').slice(0, 12)}`;
  const existing = readRows(file(workflow, 'proposals.jsonl')).find(r => r.id === id);
  if (existing) return existing;
  return appendRow(file(workflow, 'proposals.jsonl'), { id, workflow, created_at, kind, target, proposed, evidence, model, notes });
}
export function decide(workflow, proposal_id, decision, { by = 'alex', reason = '' } = {}) {
  if (!['approve', 'reject', 'hold'].includes(decision)) throw new Error('decision must be approve|reject|hold');
  if (!readRows(file(workflow, 'proposals.jsonl')).some(r => r.id === proposal_id)) throw new Error(`unknown proposal ${proposal_id}`);
  return appendRow(file(workflow, 'decisions.jsonl'), { proposal_id, decision, by, at: new Date().toISOString(), reason });
}
export function receipt(workflow, proposal_id, { executor, result, external_actions = 0, provider_mutations = 0 }) {
  return appendRow(file(workflow, 'receipts.jsonl'), { proposal_id, executed_at: new Date().toISOString(), executor, result, external_actions, provider_mutations });
}
export function status(workflow) {
  const proposals = readRows(file(workflow, 'proposals.jsonl'));
  const decisions = readRows(file(workflow, 'decisions.jsonl'));
  const receipts = readRows(file(workflow, 'receipts.jsonl'));
  const last = new Map(); for (const d of decisions) last.set(d.proposal_id, d);
  const done = new Set(receipts.map(r => r.proposal_id));
  return proposals.map(p => ({ ...p, decision: last.get(p.id)?.decision || 'pending', executed: done.has(p.id) }));
}
export function approvedUnexecuted(workflow) { return status(workflow).filter(p => p.decision === 'approve' && !p.executed); }

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, workflow, ...rest] = process.argv.slice(2);
  const flag = name => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
  const ids = rest.filter((v, i) => !v.startsWith('--') && (i === 0 || !rest[i - 1].startsWith('--')));
  const show = rows => { for (const r of rows) console.log(`${r.id}\t${r.decision}${r.executed ? ' (executed)' : ''}\t${r.kind}\t${typeof r.target === 'string' ? r.target : JSON.stringify(r.target)}\t${String(r.notes || '').slice(0, 80)}`); };
  if (cmd === 'pending') show(status(workflow).filter(p => p.decision === 'pending'));
  else if (cmd === 'list') show(status(workflow));
  else if (cmd === 'summary') { for (const w of WORKFLOWS) { const s = status(w); const c = {}; for (const p of s) c[p.decision] = (c[p.decision] || 0) + 1; console.log(`${w}\t${s.length} proposals\t${JSON.stringify(c)}\texecuted=${s.filter(p => p.executed).length}`); } }
  else if (['approve', 'reject', 'hold'].includes(cmd)) { for (const id of ids) console.log(JSON.stringify(decide(workflow, id, cmd, { by: flag('by') || 'alex', reason: flag('reason') || '' }))); }
  else { console.error('usage: proposal-queue.mjs {pending|list|summary|approve|reject|hold} <workflow> [id...] [--by name] [--reason text]'); process.exit(2); }
}
