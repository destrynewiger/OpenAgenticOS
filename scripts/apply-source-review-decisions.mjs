#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { loadSourceReview, saveSourceReview, REVIEW_DIRECTORY } from '../src/amplemarketSourceReview.js';
import { applySourceReviewDecisions } from '../src/sourceReviewDecisions.js';
const args=process.argv.slice(2); if(args.length!==1) throw new Error('Usage: apply-source-review-decisions.mjs BATCH.json');
const lock=path.join(REVIEW_DIRECTORY,'amplemarket-source-review.lock');const fd=fs.openSync(lock,'wx');
try {
 const result=applySourceReviewDecisions(loadSourceReview(),JSON.parse(fs.readFileSync(args[0],'utf8')));
 const directory=path.join(REVIEW_DIRECTORY,'source-review-decisions');fs.mkdirSync(directory,{recursive:true,mode:0o700});
 for(const receipt of result.receipts){const file=path.join(directory,`${receipt.decision_id}.json`);if(fs.existsSync(file)){const old=JSON.parse(fs.readFileSync(file));if(JSON.stringify(old.decision)!==JSON.stringify(receipt.decision))throw new Error('Immutable decision receipt conflict');}else fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});if(JSON.stringify(JSON.parse(fs.readFileSync(file,'utf8')).decision)!==JSON.stringify(receipt.decision))throw new Error('Decision receipt readback mismatch');}
 if(result.receipts.length)saveSourceReview(result.queue);
 console.log(JSON.stringify({outcomes:result.outcomes,admitted:0,qualified:0,external_actions:0,provider_mutations:0},null,2));
}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
