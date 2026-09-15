import { test } from 'node:test';
import assert from 'node:assert/strict';
import {applySourceReviewDecisions,selectSourceReviews} from '../src/sourceReviewDecisions.js';
const now='2026-09-10T01:00:00Z';
const queue=()=>({entries:['a','b','c','d'].map(entity_id=>({entity_id,original_brand:'unknown',state:'identity_evidence_collected',outbound_ready:false}))});
const decision=(entity_id='a',decision='continue_research')=>({entity_id,decision,reason:'Observed public overview needs actual workflow research',preserved_original_brand:'unknown',next_review_at:'2026-09-11T01:00:00Z',sources:[{url:'https://company.com/about',quote:'Company provides infrastructure services.',observed_at:now}],external_actions:0,provider_mutations:0});
const batch=d=>({schema_version:'byteport.source-review-decisions.v1',decisions:[d]});
test('continuation rotates selection and unchanged replay is idempotent even after due date',()=>{
 const result=applySourceReviewDecisions(queue(),batch(decision()),{now});assert.deepEqual(selectSourceReviews(result.queue,{limit:3,now}).map(e=>e.entity_id),['b','c','d']);
 const replay=applySourceReviewDecisions(result.queue,batch(decision()),{now:'2026-09-12T01:00:00Z'});assert.equal(replay.receipts.length,0);assert.equal(replay.outcomes[0].status,'unchanged');
});
test('invalid or admission-claiming batch cannot partly change the input queue',()=>{
 const original=queue();for(const invalid of [{...decision(),sources:[]},{...decision(),account_id:123},{...decision(),qualified:true},{...decision(),preserved_original_brand:'byteport'}])assert.throws(()=>applySourceReviewDecisions(original,batch(invalid),{now}));assert.ok(original.entries.every(e=>!e.last_review_at));
});
test('disqualification stays recorded and ready for intake is never admitted',()=>{
 let result=applySourceReviewDecisions(queue(),batch(decision('a','disqualified_with_evidence')),{now});assert.equal(result.queue.entries[0].state,'disqualified_with_evidence');assert.equal(selectSourceReviews(result.queue,{now}).some(e=>e.entity_id==='a'),false);
 result=applySourceReviewDecisions(queue(),batch(decision('a','ready_for_local_intake')),{now});assert.equal(result.queue.entries[0].state,'awaiting_verified_local_intake');assert.equal(result.receipts[0].admitted,false);assert.equal(result.queue.entries[0].qualified,false);
});
test('restricted entities cannot be released by research decisions',()=>{const input=queue();input.entries[0].state='restricted';assert.throws(()=>applySourceReviewDecisions(input,batch(decision()),{now}));});
