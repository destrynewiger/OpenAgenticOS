import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inferenceSnapshotNeedsRefresh as refresh } from '../src/executionRouting.js';
const now=Date.parse('2026-09-21T23:00:00Z');
const ago=ms=>new Date(now-ms).toISOString();
const policy={local_scheduler:{max_observation_age_ms:60000,max_telemetry_age_ms:30000,max_future_clock_skew_ms:5000}};
const snapshot=()=>({checked_at:ago(29000),nodes:[{online:true,trusted:true,checked_at:ago(29000),telemetry_at:ago(32000)}]});
test('refreshes 32-second telemetry despite 29-second collection timestamp',()=>assert.equal(refresh(snapshot(),policy,now),true));
test('uses tightened policy telemetry age rather than fixed 30-second cache',()=>{
 const s=snapshot();s.checked_at=ago(1000);s.nodes[0].checked_at=ago(1000);s.nodes[0].telemetry_at=ago(6000);
 assert.equal(refresh(s,{local_scheduler:{...policy.local_scheduler,max_telemetry_age_ms:5000}},now),true);
});
test('fresh telemetry stays cached and exact age limit matches policy',()=>{
 const s=snapshot();s.nodes[0].telemetry_at=ago(30000);assert.equal(refresh(s,policy,now),false);
});
test('stale observation forces refresh even with fresh telemetry',()=>{
 const s=snapshot();s.nodes[0].telemetry_at=ago(1000);s.nodes[0].checked_at=ago(60001);assert.equal(refresh(s,policy,now),true);
});
test('invalid and excessive future timestamps refresh without changing eligibility',()=>{
 for(const timestamp of ['bad',null,ago(-5001)]) {const s=snapshot();s.nodes[0].telemetry_at=timestamp;assert.equal(refresh(s,policy,now),true);}
 const s=snapshot();s.checked_at='bad';assert.equal(refresh(s,policy,now),true);
});
test('offline and untrusted nodes do not force every selection to poll',()=>{
 for(const changes of [{online:false},{trusted:false}]) {const s=snapshot();Object.assign(s.nodes[0],changes);assert.equal(refresh(s,policy,now),false);}
});
test('missing nodes, invalid policy and old collection still refresh',()=>{
 assert.equal(refresh({...snapshot(),nodes:[]},policy,now),true);
 assert.equal(refresh(snapshot(),{},now),true);
 assert.equal(refresh({...snapshot(),checked_at:ago(30001)},policy,now),true);
});
