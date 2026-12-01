// Research-only source correction. The native account and all outreach state
// remain untouched. Every override is bound to the exact old account identity.
import {lookupVerifiedResearchDomain,VERIFIED_RESEARCH_DOMAIN_SCHEMA} from './verifiedDomains.js';
export const VERIFIED_RESEARCH_OVERRIDE_SCHEMA='byteport.verified-research-overrides.v1';
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const nativeField=x=>x===null||typeof x==='string'&&x.length<=2000&&!/[\u0000-\u001f\u007f-\u009f]/u.test(x);
export function lookupVerifiedResearchOverride({account,manifest,now}={}) {
 if(!object(account)||!object(manifest)||manifest.schema_version!==VERIFIED_RESEARCH_OVERRIDE_SCHEMA||!Array.isArray(manifest.mappings)||manifest.mappings.length>10000)return null;
 const seen=new Map();
 for(const row of manifest.mappings){
  if(!object(row)||!Object.hasOwn(row,'expected_native_domain')||!Object.hasOwn(row,'expected_native_website')||!nativeField(row.expected_native_domain)||!nativeField(row.expected_native_website)||!String(row.expected_native_domain||row.expected_native_website||'').trim())return null;
  const prior=seen.get(row.account_id);if(prior&&JSON.stringify(prior)!==JSON.stringify(row))return null;seen.set(row.account_id,row);
 }
 const row=seen.get(account.id);
 if(!row||row.expected_native_domain!==(account.domain??null)||row.expected_native_website!==(account.website??null))return null;
 const base=lookupVerifiedResearchDomain({account:{...account,domain:null,website:null},manifest:{schema_version:VERIFIED_RESEARCH_DOMAIN_SCHEMA,mappings:manifest.mappings},now});
 if(!base)return null;
 return {...base,website:row.source_url,native_domain:account.domain??null,native_website:account.website??null,
  domain_qualification:'research_only_verified_source_override',
  domain_provenance:[{schema_version:VERIFIED_RESEARCH_OVERRIDE_SCHEMA,account_id:row.account_id,account_name:row.account_name,domain:row.domain,source_url:row.source_url,observed_at:row.observed_at,evidence_quote:row.evidence_quote,expected_native_domain:row.expected_native_domain,expected_native_website:row.expected_native_website}]};
}
// A completed fetch failure has never submitted inference. Only that precise
// case can adopt a changed source without waiting through the old backoff.
export function mayReviseFetchRetry(job,attempt){
 return job?.state==='retry_wait'&&!job.inference_key&&!job.result_id
  &&attempt?.id===job.current_run_id&&attempt.state==='retry_wait'&&attempt.phase==='fetching'
  &&typeof attempt.reason==='string'&&/^public_(?:evidence_unavailable|fetch_failed):/.test(attempt.reason);
}
