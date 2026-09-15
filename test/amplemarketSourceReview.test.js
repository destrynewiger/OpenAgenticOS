import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planSourceReview, reviewSummary, saveSourceReview, loadSourceReview, sourceReviewReferences, runIdentityReviewPass } from '../src/amplemarketSourceReview.js';
const entity = (id, domain, reasons = []) => ({ source_entity_id: id, brand: 'unknown', company: 'Example', domain, source_decision_reasons: reasons, provider_identifiers: [{person:id}] });
const accounts = [{id:1,domain:'known.example.com',do_not_contact:0,status:'new',band:'new'}];
test('exact existing account domains dedupe research references without admitting contacts or brand',()=>{
 const queue=planSourceReview({entities:[entity('a','known.example.com'),entity('b','known.example.com'),entity('c','new.example.com'),entity('d','restricted.example.com',['source_suppression_present'])]},accounts,{auditPath:'/fixture'});
 assert.deepEqual(reviewSummary(queue).states,{account_research_queued:2,identity_pending:1,restricted:1});assert.equal(reviewSummary(queue).matched_existing_accounts,1);
 assert.ok(queue.entries.every(e=>e.original_brand==='unknown'&&!e.qualified&&!e.outbound_ready));
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'source-review-'));
 saveSourceReview(queue,directory);assert.deepEqual(loadSourceReview(directory),queue);
 const ref=sourceReviewReferences(1,directory)[0];assert.deepEqual(ref.source_entity_ids,['a','b']);assert.equal(ref.byteport_preparation_scope,false);
 fs.rmSync(directory,{recursive:true});
});
test('ambiguous account domains and missing identity stay pre-account',()=>{
 const queue=planSourceReview({entities:[entity('a','known.example.com'),entity('b','')]},[...accounts,{...accounts[0],id:2}],{});
 assert.ok(queue.entries.every(e=>e.state==='identity_pending'&&e.account_id===null));
});
test('restricted state cannot silently clear on a later capture',()=>{
 const first=planSourceReview({entities:[entity('a','known.example.com',['source_suppression_present'])]},accounts,{});
 const next=planSourceReview({entities:[entity('a','known.example.com')]},accounts,{previous:first});assert.equal(next.entries[0].state,'restricted');
});
test('bounded public identity pass stores evidence without claiming resolved or qualified',async()=>{
 const queue=planSourceReview({entities:[entity('a','new.example.com'),entity('b','other.example.com'),entity('c','never.example.com',['existing_customer_account_stage'])]},accounts,{});
 let calls=0;const result=await runIdentityReviewPass(queue,{limit:1,collect:async()=>{calls++;return{state:'ready',sources:[{url:'https://new.example.com',text:'Public company overview'}]};}});
 assert.equal(calls,1);assert.equal(result.attempted,1);assert.equal(queue.entries[0].state,'identity_evidence_collected');assert.equal(queue.entries[1].state,'identity_pending');assert.equal(queue.entries[2].state,'restricted');assert.equal(result.qualified,0);assert.equal(queue.entries[0].account_id,null);
});
