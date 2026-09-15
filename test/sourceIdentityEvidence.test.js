import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIdentityHead, collectSourceIdentityEvidence, IDENTITY_PREFIX_MAX_BYTES } from '../src/research/sourceIdentityEvidence.js';
test('identity extractor only uses complete title and explicit descriptive meta fields', () => {
 const data=extractIdentityHead('<title>Example Company</title><meta name="description" content="Company identity overview."><script>unclosed malicious body');
 assert.deepEqual(data.fields,['Example Company','Company identity overview.']);assert.ok(!data.html.includes('malicious'));assert.equal(IDENTITY_PREFIX_MAX_BYTES,160000);
 assert.deepEqual(extractIdentityHead('<title>Unclosed title').fields,[]);
});
test('identity adapter preserves existing unsafe URL and private DNS rejection',async()=>{
 const url=await collectSourceIdentityEvidence({account:{domain:'localhost'}});assert.equal(url.state,'held');assert.equal(url.sources.length,0);
 const dns=await collectSourceIdentityEvidence({account:{domain:'public-domain.com'},resolveImpl:async()=>[{address:'127.0.0.1',family:4}]});assert.equal(dns.state,'held');assert.equal(dns.sources.length,0);
});
test('streaming prefix never stores more than 160000 bytes and keeps checked address pinning', async () => {
 const {default:https}=await import('node:https');const{EventEmitter}=await import('node:events');
 const original=https.request;let destroyed=false,pinned=null;
 https.request=(_url,options,callback)=>{const request=new EventEmitter();options.lookup('public-domain.com',{},(_error,address)=>{pinned=address;});request.end=()=>queueMicrotask(()=>{const response=new EventEmitter();response.statusCode=200;response.headers={'content-type':'text/html'};response.destroy=()=>{destroyed=true;};callback(response);response.emit('data',Buffer.from('<title>Public Example Company Identity</title><meta name="description" content="Observed public company description.">'+ 'x'.repeat(200000)));});return request;};
 try {const result=await collectSourceIdentityEvidence({account:{domain:'public-domain.com'},resolveImpl:async()=>[{address:'93.184.216.34',family:4}]});assert.equal(result.state,'ready');assert.equal(result.sources[0].captured_bytes,160000);assert.equal(result.sources[0].partial_page,true);assert.equal(result.sources[0].identity_verified,false);assert.equal(destroyed,true);assert.equal(pinned,'93.184.216.34');assert.ok(!result.sources[0].text.includes('x'.repeat(10)));}finally{https.request=original;}
});
