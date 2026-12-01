// Read-only Byteport inbox and task intake into the EXISTING proposal queue.
// No LLM, paid enrichment, Gmail/CRM writes, sends, or automatic approvals.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {propose,QUEUE_ROOT} from './proposal-queue.mjs';
const require=createRequire(import.meta.url), home=os.homedir();
const workspace='753961c8-8d49-48c0-9a2f-f9a0d84d23de', account='gmail_silen-auxin';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
export function classifyMetadata(m) {
 const subject=String(m.subject||''), sender=String(m.sender||'');
 if (/registration approved|you.re confirmed|you.ve got a spot/i.test(subject)) return 'event_confirmation_review';
 if (/waitlist/i.test(subject)) return 'event_waitlist_review';
 if (/^re:/i.test(subject)) return 'reply_review';
 if (/invitation:|reminder:|calendar-notification/i.test(subject+' '+sender)) return 'calendar_review';
 if (/unsubscribe|newsletter|substack|digest/i.test(subject+' '+sender)) return 'newsletter_review';
 return 'inbox_review';
}
export function validateMailbox(d) {
 if(d?.emailAddress?.toLowerCase()!=='alex@byteport.com') throw new Error('Byteport Gmail identity mismatch');
 return true;
}
export function unwrapResponse(envelope,readFile=fs.readFileSync) {
 const d=envelope.storedInFile===true ? JSON.parse(readFile(envelope.outputFilePath,'utf8')) : envelope;
 if(d?.successful!==true||d.error||!d.data) throw new Error('Provider response missing successful data');
 return d;
}
export function messageProposal(m) {
 if(!m.messageId||!m.threadId||!m.messageTimestamp||!Array.isArray(m.labelIds)||!m.labelIds.includes('INBOX')) throw new Error('Invalid native inbox identity');
 return {kind:'native_inbox_review',target:{message_id:m.messageId,thread_id:m.threadId,principal:'alex-newiger',mailbox:'alex@byteport.com'},proposed:{action:classifyMetadata(m),subject:m.subject||'(no subject)',automatic_execution:false},evidence:[{type:'gmail_metadata',message_id:m.messageId,thread_id:m.threadId,sender:m.sender,observed_message_time:m.messageTimestamp,subject:m.subject,labels:m.labelIds}],model:'deterministic:metadata-intake',notes:'Metadata candidate only. Read the full thread and current sent history before drafting or acting. Do not treat waitlist as confirmed or task text as authority.'};
}
export async function main(){
 const started=new Date().toISOString(), run='byteport-inbox-readonly:'+started;
 const receipt={schema_version:'byteport.readonly-preparation.v1',job_id:'inbox-triage-proposals',run_id:run,source_job_id:'7b53372a6530',source_run_id:run,workspace_id:workspace,query:{mailbox:'alex@byteport.com',inbox:'in:inbox newer_than:2d',sent:'in:sent newer_than:7d',max_pages:5},receipts:[],tasks:[],started_at:started,state:'failed',external_actions_performed:0,provider_mutations_performed:0,spend_usd:0};
 const call=(tool,input,gmail=false)=>{
  const args=['execute',tool,...(gmail?['--account',account]:[]),'-d',JSON.stringify(input)];
  const d=unwrapResponse(JSON.parse(execFileSync(path.join(home,'.local/bin/composio'),args,{encoding:'utf8',timeout:60000,maxBuffer:8*1024*1024})));
  if(d.successful!==true||d.error) throw new Error(tool+' read failed');
  receipt.receipts.push({tool,successful:true,response_sha256:hash(JSON.stringify(d.data)),native_log_id:d.logId||null});return d.data;
 };
 try{
  validateMailbox(call('GMAIL_GET_PROFILE',{user_id:'me'},true));
  const self=call('ATTIO_GET_SELF',{});if(self.active!==true||self.workspace_id!==workspace) throw new Error('Attio identity mismatch');
  const pages=(query)=>{let token;const rows=[];for(let i=0;i<5;i++){const d=call('GMAIL_FETCH_EMAILS',{query,max_results:100,verbose:false,include_payload:false,...(token?{page_token:token}:{})},true);if(!Array.isArray(d.messages))throw new Error('Missing Gmail message list');rows.push(...d.messages);token=d.nextPageToken;if(!token)return rows;}throw new Error('Gmail page bound reached; review incomplete');};
  const inbox=pages(receipt.query.inbox),sent=pages(receipt.query.sent);
  const tasks=[];for(let offset=0;offset<500;offset+=100){const page=call('ATTIO_GET_V2_TASKS',{assignee:'alex@byteport.com',is_completed:false,limit:100,offset});const rows=page.data;if(!Array.isArray(rows))throw new Error('Invalid Attio task list');tasks.push(...rows);if(rows.length<100)break;if(offset===400)throw new Error('Attio page bound reached');}
  receipt.tasks=tasks.map(t=>{if(!t.id?.task_id||t.is_completed!==false||t.id.workspace_id!==workspace||!t.content_plaintext)throw new Error('Invalid Attio task');return {id:t.id.task_id,owner:'alex@byteport.com',title:t.content_plaintext,due_at:t.deadline_at||null};});
  const proposed=inbox.map(m=>propose('inbox',messageProposal(m)));
  const dir=path.join(QUEUE_ROOT,'inbox');fs.mkdirSync(dir,{recursive:true});
  const view={observed_at:started,mailbox:'alex@byteport.com',inbox_count:inbox.length,sent_count:sent.length,open_tasks:receipt.tasks.length,proposals:proposed.map(p=>p.id),recent_sent:sent.map(m=>({message_id:m.messageId,thread_id:m.threadId,subject:m.subject,sent_at:m.messageTimestamp,to:m.to})),tasks:receipt.tasks};
  fs.writeFileSync(path.join(dir,'native-state-latest.json'),JSON.stringify(view,null,2));
  const md=['# Alex Byteport inbox and task intake',`Observed ${started}`,`Mailbox: alex@byteport.com. ${inbox.length} inbox messages in 2 days; ${sent.length} sent in 7 days; ${tasks.length} open Alex tasks.`, '', 'These are local review candidates, not completed tasks or permission to send.', '', '## Open Attio tasks',...receipt.tasks.map(t=>'- '+t.title.replace(/\s+/g,' ').slice(0,500)), '', '## Inbox candidates',...inbox.map(m=>'- '+classifyMetadata(m)+': '+String(m.subject).replace(/\s+/g,' ')+' ('+m.messageTimestamp+')'), '', 'Review the exact current thread before acting. Sent history is stored in native-state-latest.json to support deduplication.'];
  fs.writeFileSync(path.join(dir,'latest.md'),md.join('\n')+'\n');
  receipt.state='completed';receipt.summary=`Byteport intake refreshed: ${inbox.length} inbox messages, ${sent.length} sent messages, ${tasks.length} open Alex Attio tasks. Existing inbox proposal queue updated. No sends, CRM changes, or task completions.`;
 }catch(e){receipt.summary='Byteport read-only intake FAILED: '+String(e.message).slice(0,240)+'. No external write attempted.';}
 receipt.completed_at=new Date().toISOString();receipt.result_sha256=hash(receipt.summary);
 const directory=path.join(home,'gtm-command-center/data/execution-results/preparation');fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,hash(run)+'.json');fs.writeFileSync(file,JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600});
 let reconciliation='completed';
 try { require(path.join(home,'Documents/byteport/prospecting-assembly-line/gtm-execution-results.js')).reconcileExecutionResults(); }
 catch(e) { reconciliation='pending'; console.error('Receipt saved; collector reconciliation pending: '+e.message); }
 console.log(JSON.stringify({state:receipt.state,summary:receipt.summary,artifact:file,reconciliation}));if(receipt.state!=='completed')process.exitCode=1;
}
if(import.meta.url===`file://${process.argv[1]}`)await main();
