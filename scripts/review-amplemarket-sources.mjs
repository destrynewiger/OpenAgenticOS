#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getDb } from '../src/db.js';
import { planSourceReview, loadSourceReview, saveSourceReview, runIdentityReviewPass, REVIEW_DIRECTORY, reviewSummary } from '../src/amplemarketSourceReview.js';
import { reconcileResearchQueue } from '../src/overnightResearch.js';
const args = process.argv.slice(2), apply = args.includes('--apply');
const value = key => args.includes(key) ? args[args.indexOf(key) + 1] : null;
const auditPath = value('--audit'), limit = Number(value('--identity-limit') || 0);
if (!auditPath || args.some((arg, i) => arg.startsWith('--') && !['--apply', '--check', '--audit', '--identity-limit'].includes(arg))) throw new Error('Usage: --audit FILE --check|--apply [--identity-limit 1..25]');
const lock = path.join(REVIEW_DIRECTORY, 'amplemarket-source-review.lock'); fs.mkdirSync(REVIEW_DIRECTORY, { recursive: true });
const fd = fs.openSync(lock, 'wx');
try {
 const report = JSON.parse(fs.readFileSync(auditPath, 'utf8')); const database = getDb();
 const queue = planSourceReview(report, database.prepare('SELECT id,domain,do_not_contact,status,band FROM accounts').all(), { auditPath: path.resolve(auditPath), previous: loadSourceReview() });
 let identity = null, research = null;
 if (apply) {
   if (limit) identity = await runIdentityReviewPass(queue, { limit });
   saveSourceReview(queue);
   execFileSync('python3', ['/Users/alex-byteport/.codex/scripts/codex_snapshot.py', 'create', path.resolve('data/gtm.db'), '--label', 'before-source-review-research-queue'], { stdio: 'pipe' });
   research = reconcileResearchQueue();
 }
 console.log(JSON.stringify({ mode: apply ? 'apply' : 'check', summary: reviewSummary(queue), identity, research, external_actions: 0, provider_mutations: 0 }, null, 2));
} finally { fs.closeSync(fd); fs.unlinkSync(lock); }
