#!/usr/bin/env node
import { bridgePipelineResearch } from '../src/pipelineResearchBridge.js';
const args = process.argv.slice(2);
const dispatch = args[0] === '--dispatch';
const admit = args[0] === '--admit';
if (args[0] === '--prepare' || dispatch || admit) args.shift();
const [jobId, flag, approvalReference] = args;
if (!/^gtm-prep-[a-f0-9]{24}$/.test(jobId || '') ||
    (dispatch ? args.length !== 3 || flag !== '--approval-reference' || !approvalReference : args.length !== 1)) {
  console.error('Usage: node --experimental-sqlite scripts/pipeline-research-bridge.mjs [--prepare|--admit] JOB_ID\n       node --experimental-sqlite scripts/pipeline-research-bridge.mjs --dispatch JOB_ID --approval-reference REFERENCE');
  process.exitCode = 2;
} else {
  try { console.log(JSON.stringify(bridgePipelineResearch(jobId, { dispatch, admit, approvalReference }), null, 2)); }
  catch (error) { console.error(`HELD: ${error.message}`); process.exitCode = 1; }
}
