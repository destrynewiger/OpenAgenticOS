import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyMetadata,validateMailbox,messageProposal,unwrapResponse} from '../scripts/byteport-inbox-readonly.mjs';
test('reads spilled large CLI responses and rejects missing data',()=>{
 const full={successful:true,data:{messages:[{messageId:'m1'}]}};
 assert.deepEqual(unwrapResponse({successful:true,storedInFile:true,outputFilePath:'/fixture'},p=>{assert.equal(p,'/fixture');return JSON.stringify(full);}),full);
 assert.throws(()=>unwrapResponse({successful:true}));
 assert.throws(()=>unwrapResponse({successful:false,error:'denied',data:{}}));
});
test('refuses personal mailbox, accepts only Alex Byteport',()=>{assert.throws(()=>validateMailbox({emailAddress:'destrynewiger@gmail.com'}));assert.equal(validateMailbox({emailAddress:'alex@byteport.com'}),true);});
test('waitlist and approval are distinct review candidates',()=>{assert.equal(classifyMetadata({subject:"You're on the waitlist"}),'event_waitlist_review');assert.equal(classifyMetadata({subject:'Registration approved for Stripe'}),'event_confirmation_review');});
test('native message identity mandatory and no automatic execution',()=>{assert.throws(()=>messageProposal({}));const p=messageProposal({messageId:'m1',threadId:'t1',messageTimestamp:'2026-09-21T22:00:00Z',labelIds:['INBOX'],subject:'Re: next steps'});assert.equal(p.target.principal,'alex-newiger');assert.equal(p.proposed.automatic_execution,false);assert.equal(p.proposed.action,'reply_review');});
