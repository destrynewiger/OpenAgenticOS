#!/usr/bin/env node
import { bridgePipelinePlay } from '../src/pipelinePlayBridge.js';
const args = process.argv.slice(2);
const admit = args[0] === '--admit';
if (admit || args[0] === '--preview') args.shift();
const ownerFlag = args.indexOf('--owner');
const executorOwner = ownerFlag >= 0 ? args.splice(ownerFlag, 2)[1] : 'alex-newiger';
if (args.length !== 1 || !/^night-research-account-\d+$/.test(args[0])) {
  console.error('Usage: node --experimental-sqlite scripts/pipeline-play-bridge.mjs [--preview|--admit] NIGHT_JOB_ID [--owner alex-newiger|katherine-talent]');
  process.exitCode = 2;
} else {
  try { console.log(JSON.stringify(bridgePipelinePlay(args[0], { admit, executorOwner }), null, 2)); }
  catch (error) { console.error(`HELD: ${error.message}`); process.exitCode = 1; }
}
