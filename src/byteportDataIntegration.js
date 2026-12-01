import { createHash } from 'node:crypto';
export const canonicalEmail = v => String(v || '').trim().toLowerCase();
export function canonicalLinkedin(v) {
  if (!v) return '';
  try { const u = new URL(/^https?:/.test(v) ? v : `https://${v}`); return /(^|\.)linkedin\.com$/.test(u.hostname) && /^\/in\/[^/]+\/?$/.test(u.pathname) ? `https://www.linkedin.com${u.pathname.replace(/\/$/, '').toLowerCase()}` : ''; } catch { return ''; }
}
const arr = v => { try { return Array.isArray(v) ? v : JSON.parse(v || '[]'); } catch { return []; } };
const keys = r => ({ linkedin: [r.linkedin_url, r.linkedin, ...arr(r.linkedin_urls)].map(canonicalLinkedin).filter(Boolean), email: [r.email, ...arr(r.emails)].map(canonicalEmail).filter(Boolean) });
export function exactMatches(candidate, rows) {
  const a = keys(candidate);
  return rows.filter(r => { const b = keys(r); return a.linkedin.some(k => b.linkedin.includes(k)) || a.email.some(k => b.email.includes(k)); });
}
export function prepareIntegration(source, engine, drafts, owners = {}) {
  const people = source.prepare('SELECT * FROM people').all();
  const accounts = source.prepare('SELECT * FROM accounts').all();
  const contacts = engine.prepare('SELECT * FROM contacts').all();
  return { version: 1, generated_at: new Date().toISOString(), records: drafts.map(d => {
    const matches = exactMatches(d, people);
    const p = matches.length === 1 ? matches[0] : null;
    const engineMatches = p ? exactMatches(p, contacts) : [];
    const assignments = owners.assignments || owners;
    const owner = assignments[p?.person_id] || Object.entries(assignments).find(([k]) => canonicalLinkedin(k) === canonicalLinkedin(d.linkedin_url))?.[1] || owners.default_owner || 'alex-newiger';
    const suppression = p?.suppression || 'unknown';
    let status = matches.length > 1 ? 'AMBIGUOUS_SOURCE' : !p ? 'NO_EXACT_SOURCE' : engineMatches.length > 1 ? 'AMBIGUOUS_ENGINE' : 'PREPARED';
    if (p && d.local_record?.person_id && p.person_id !== d.local_record.person_id) status = 'IDENTITY_MISMATCH';
    if (p && canonicalLinkedin(d.linkedin_url) && canonicalLinkedin(p.linkedin_url) !== canonicalLinkedin(d.linkedin_url)) status = 'IDENTITY_MISMATCH';
    if (suppression === 'do_not_contact') status = 'DO_NOT_CONTACT';
    return { status, name: d.name, target: canonicalLinkedin(d.linkedin_url), approval_state: d.approval_state || 'PENDING_EXACT_OWNER_BATCH_APPROVAL', execution_state: 'NOT_DISPATCHED', identity_precheck: 'FRESH_NATIVE_CHECK_REQUIRED', channel: 'linkedin', owner, message: d.copy, message_source: d.source, person: p, account: accounts.find(a => a.account_id === p?.account_id) || null, engine_contact_id: engineMatches.length === 1 ? engineMatches[0].id : null, suppression, provenance: p ? { source_context: p.source_context, source_ids: p.source_ids, source_refs: p.source_refs, review_flags: p.review_flags } : null };
  }) };
}
export const INTEGRATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS byteport_identity_map (source_person_id TEXT PRIMARY KEY, contact_id INTEGER NOT NULL REFERENCES contacts(id), source_account_id TEXT, owner TEXT NOT NULL, provenance_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS byteport_action_bindings (action_key TEXT PRIMARY KEY, binding_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS byteport_receipts (receipt_key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, native_confirmed INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS byteport_activity_projection (receipt_key TEXT PRIMARY KEY REFERENCES byteport_receipts(receipt_key), action_key TEXT NOT NULL UNIQUE, contact_id INTEGER NOT NULL REFERENCES contacts(id), activity_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS byteport_attio_outbox (receipt_key TEXT PRIMARY KEY REFERENCES byteport_receipts(receipt_key), workspace_id TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'prepared_review');
CREATE TRIGGER IF NOT EXISTS byteport_receipt_no_update BEFORE UPDATE ON byteport_receipts BEGIN SELECT RAISE(ABORT,'immutable receipt'); END;
CREATE TRIGGER IF NOT EXISTS byteport_receipt_no_delete BEFORE DELETE ON byteport_receipts BEGIN SELECT RAISE(ABORT,'immutable receipt'); END;`;
export function applyIntegration(db, packet, { approved = false } = {}) {
  if (!approved) throw new Error('Explicit approval required');
  db.exec(INTEGRATION_SCHEMA); db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of packet.records.filter(r => r.status === 'PREPARED')) {
      const p = r.person; const prior = db.prepare('SELECT * FROM byteport_identity_map WHERE source_person_id=?').get(p.person_id);
      if (prior) { if (prior.owner !== r.owner) throw new Error('Owner conflict'); continue; }
      const hits = exactMatches(p, db.prepare('SELECT * FROM contacts').all());
      if (hits.length > 1) throw new Error('Ambiguous engine identity');
      if ((r.engine_contact_id || null) !== (hits[0]?.id || null)) throw new Error('Stale prepared contact identity');
      if (hits[0] && r.account?.domain) {
        const a = db.prepare('SELECT domain FROM accounts WHERE id=?').get(hits[0].account_id);
        if (a?.domain && a.domain.toLowerCase() !== r.account.domain.toLowerCase()) throw new Error('Account domain mismatch');
      }
      let contactId = hits[0]?.id;
      if (!contactId) {
        const domain = String(r.account?.domain || '').trim().toLowerCase();
        const accountHits = domain ? db.prepare('SELECT id FROM accounts WHERE lower(domain)=?').all(domain) : [];
        if (accountHits.length > 1) throw new Error('Ambiguous account domain');
        let accountId = accountHits[0]?.id; const ts = new Date().toISOString();
        if (!accountId) accountId = Number(db.prepare('INSERT INTO accounts(name,domain,notes,created_at,updated_at) VALUES(?,?,?,?,?)').run(p.account_name || 'Unresolved Byteport account', domain || null, JSON.stringify({ historical_context: p.source_context, source_account_id: p.account_id }), ts, ts).lastInsertRowid);
        contactId = Number(db.prepare('INSERT INTO contacts(account_id,name,title,email,linkedin,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(accountId,p.name,p.title || '',p.email || '',canonicalLinkedin(p.linkedin_url),'byteport_snapshot',ts,ts).lastInsertRowid);
      }
      db.prepare('INSERT INTO byteport_identity_map VALUES(?,?,?,?,?)').run(p.person_id, contactId, p.account_id || null, r.owner, JSON.stringify({ ...r.provenance, suppression: r.suppression }));
    }
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function recordReceipt(db, r) {
  for (const k of ['provider','action','action_ref','sender','target','payload','status','observation_id']) if (!r[k]) throw new Error(`Missing ${k}`);
  const target = canonicalLinkedin(r.target) || canonicalEmail(r.target);
  const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(r.contact_id);
  if (!contact || exactMatches({ linkedin_url: canonicalLinkedin(r.target), email: canonicalLinkedin(r.target) ? '' : target }, [contact]).length !== 1) throw new Error('Contact target mismatch');
  const mapping = db.prepare('SELECT owner FROM byteport_identity_map WHERE contact_id=?').all(r.contact_id);
  if (mapping.length !== 1 || mapping[0].owner !== r.sender) throw new Error('Contact sender owner mismatch');
  const actionKey = createHash('sha256').update(JSON.stringify([r.provider,r.action,r.action_ref,r.sender,target])).digest('hex');
  const binding = JSON.stringify({payload:r.payload,contact_id:r.contact_id,sender:r.sender,target});
  const bound = db.prepare('SELECT binding_json FROM byteport_action_bindings WHERE action_key=?').get(actionKey);
  if (bound && bound.binding_json !== binding) throw new Error('Receipt payload conflict');
  const receiptKey = createHash('sha256').update(JSON.stringify([actionKey,r.observation_id])).digest('hex');
  const json = JSON.stringify({ ...r, target });
  const old = db.prepare('SELECT * FROM byteport_receipts WHERE receipt_key=?').get(receiptKey);
  if (old) { if (old.payload_json !== json) throw new Error('Receipt observation conflict'); return { receiptKey, duplicate:true, projected:!!old.native_confirmed }; }
  const evidence = r.native_evidence;
  const confirmed = r.status === 'native_confirmed' && typeof r.native_id === 'string' && !!r.native_id.trim() && evidence?.target === target && evidence?.sender === r.sender && evidence?.provider === r.provider && evidence?.native_id === r.native_id && evidence?.action_ref === r.action_ref && !!evidence?.observed_at && !!evidence?.source && evidence?.payload_sha256 === createHash('sha256').update(JSON.stringify(r.payload)).digest('hex');
  if (r.status === 'native_confirmed' && !confirmed) throw new Error('Incomplete native confirmation evidence');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!bound) db.prepare('INSERT INTO byteport_action_bindings VALUES(?,?)').run(actionKey,binding);
    db.prepare('INSERT INTO byteport_receipts VALUES(?,?,?,?)').run(receiptKey,json,confirmed ? 1 : 0,new Date().toISOString());
    if (confirmed && !db.prepare('SELECT receipt_key FROM byteport_activity_projection WHERE action_key=?').get(actionKey)) {
      const projection = JSON.stringify({ ...r, target, integration_action_key:actionKey });
      db.prepare('INSERT INTO byteport_activity_projection VALUES(?,?,?,?)').run(receiptKey,actionKey,r.contact_id,projection);
      db.prepare('INSERT INTO byteport_attio_outbox(receipt_key,workspace_id,payload_json) VALUES(?,?,?)').run(receiptKey,'753961c8-8d49-48c0-9a2f-f9a0d84d23de',projection);
    }
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
  return { receiptKey, duplicate:false, projected:!!confirmed };
}

// Activity observations never pretend that a UI observation is a provider ID.
export const OBSERVATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS byteport_approved_activity_targets (
 action_key TEXT PRIMARY KEY, batch_sha256 TEXT NOT NULL, owner TEXT NOT NULL,
 target TEXT NOT NULL, message_sha256 TEXT NOT NULL, message TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS byteport_activity_observations (
 observation_id TEXT PRIMARY KEY, action_key TEXT NOT NULL REFERENCES byteport_approved_activity_targets(action_key),
 contact_id INTEGER REFERENCES contacts(id), state TEXT NOT NULL, provider_invitation_id TEXT,
 readback_at TEXT NOT NULL, send_at TEXT, evidence_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS byteport_activity_review_outbox (
 action_key TEXT PRIMARY KEY REFERENCES byteport_approved_activity_targets(action_key),
 observation_id TEXT NOT NULL REFERENCES byteport_activity_observations(observation_id),
 destination TEXT NOT NULL DEFAULT 'attio', workspace_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'prepared_review', payload_json TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS byteport_observation_no_update BEFORE UPDATE ON byteport_activity_observations BEGIN SELECT RAISE(ABORT,'immutable activity observation'); END;
CREATE TRIGGER IF NOT EXISTS byteport_observation_no_delete BEFORE DELETE ON byteport_activity_observations BEGIN SELECT RAISE(ABORT,'immutable activity observation'); END;`;
const sha256 = text => createHash('sha256').update(text).digest('hex');
const sortedJson = v => Array.isArray(v) ? v.map(sortedJson) : v && typeof v==='object' ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,sortedJson(v[k])])) : v;
export const approvedBatchHash = batch => sha256(JSON.stringify(sortedJson({owners:batch.owners,packet_sha256:batch.integration_packet_sha256,source_sha256:batch.source_sha256})).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')));
export function approvedActivityTargets(batch) {
 if (!/^[a-f0-9]{64}$/.test(batch.batch_sha256 || '')) throw Error('Invalid approved batch hash');
 if(approvedBatchHash(batch)!==batch.batch_sha256)throw Error('Approved batch content hash mismatch');
 const targets = Object.values(batch.owners || {}).flatMap(owner => owner.contacts.map(c => {
  const target = canonicalLinkedin(c.target);
  if (!target || sha256(c.message) !== c.message_sha256) throw Error('Approved target/message hash mismatch');
  return { action_key:sha256(JSON.stringify([batch.batch_sha256,owner.owner_id,target])),batch_sha256:batch.batch_sha256,owner:owner.owner_id,target,message_sha256:c.message_sha256,message:c.message };
 }));
 if (new Set(targets.map(t=>t.target)).size !== targets.length) throw Error('Duplicate approved target');
 return targets;
}
export function ingestActivityObservations(db, batch, observations, { approved=false }={}) {
 if (!approved) throw Error('Explicit approval required');
 const targets = approvedActivityTargets(batch);
 const states = ['native_ui_verified_accepted','native_tool_ui_verified_accepted','native_sent_invitation_verified_accepted','already_pending_before_send_skipped','precheck_unknown','native_job_running','native_job_cancelled','dispatch_unknown'];
 const validated=observations.map(r=>{
  const target=canonicalLinkedin(r.target);
  const binding=targets.find(t=>t.target===target && t.owner===r.sender);
  if (!binding || r.payload!==binding.message || r.message_sha256!==binding.message_sha256) throw Error('Approved owner/target/message binding mismatch');
  if (!r.observation_id || !states.includes(r.status)) throw Error('Invalid activity observation');
  const e=r.native_evidence || {};
  const readback=e.readback_at || e.observed_at;
  if (!readback || !Number.isFinite(Date.parse(readback))) throw Error('Native readback timestamp required');
  if (['native_ui_verified_accepted','already_pending_before_send_skipped'].includes(r.status)) {
   if (canonicalLinkedin(e.target)!==target || e.connection_state!=='Pending' || e.actor_owner!==r.sender || e.authenticated_identity_verified!==true || !e.native_sender_display || !e.source || !e.screenshot) throw Error('Incomplete authenticated UI evidence');
   if (r.status==='native_ui_verified_accepted' && !e.alert?.startsWith('Invitation sent to ')) throw Error('Native invitation acceptance alert required');
   if (r.status==='already_pending_before_send_skipped' && e.pending_before_action!==true) throw Error('Skipped invitation requires before-action evidence');
   if (r.native_id!=null && e.provider_invitation_id!==r.native_id) throw Error('Provider invitation ID binding mismatch');
  }
  if (r.status==='native_tool_ui_verified_accepted') {
   if (canonicalLinkedin(e.target)!==target || e.actor_owner!==r.sender || e.authenticated_identity_verified!==true || !canonicalLinkedin(e.native_sender_identity) || e.source!=='hermes-native-browser-tool-readback' || !e.run_id || !e.native_status_receipt || !e.tool_message_id || e.copy_exact!==true || e.connection_state!=='Pending' || !e.alert?.startsWith('Invitation sent to ') || e.message_sha256!==binding.message_sha256) throw Error('Incomplete authenticated browser-tool evidence');
   if (r.native_id!=null || e.provider_invitation_id!=null) throw Error('Browser tool observation has no provider invitation ID');
  }
  if (r.status==='native_sent_invitation_verified_accepted') {
   if (canonicalLinkedin(e.target)!==target || e.actor_owner!==r.sender || e.authenticated_identity_verified!==true || !canonicalLinkedin(e.native_sender_identity) || e.source!=='hermes-native-sent-invitation-readback' || !e.run_id || !e.native_status_receipt || e.sent_invitation?.status!=='sent_verified' || e.sent_invitation?.reason!=='sent_invitation_verified' || canonicalLinkedin(e.sent_invitation?.matched_invitation_url)!==target || !e.sent_invitation?.matched_invitation_name?.includes('Withdraw') || e.message_sha256!==binding.message_sha256) throw Error('Incomplete authenticated sent-invitation evidence');
   if (r.native_id!=null || e.provider_invitation_id!=null) throw Error('Sent invitation observation has no provider invitation ID');
  }
  const contacts=exactMatches({linkedin_url:target},db.prepare('SELECT * FROM contacts').all());
  const maps=contacts.length===1 ? db.prepare('SELECT owner FROM byteport_identity_map WHERE contact_id=?').all(contacts[0].id) : [];
  const contactId=contacts.length===1 && maps.length===1 && maps[0].owner===r.sender ? contacts[0].id : null;
  if (r.contact_id!=null && r.contact_id!==contactId) throw Error('Observation contact target/owner mismatch');
  return {r,target,binding,readback,contactId,json:JSON.stringify({...r,target,contact_id:contactId,provider_invitation_id:e.provider_invitation_id || null,delivery_state:'UNKNOWN'})};
 });
 db.exec(OBSERVATION_SCHEMA);db.exec('BEGIN IMMEDIATE');
 try {
  for(const t of targets){
   const old=db.prepare('SELECT * FROM byteport_approved_activity_targets WHERE action_key=?').get(t.action_key);
   if(old && (old.message!==t.message || old.owner!==t.owner || old.target!==t.target))throw Error('Approved activity binding conflict');
   if(!old)db.prepare('INSERT INTO byteport_approved_activity_targets VALUES(?,?,?,?,?,?)').run(t.action_key,t.batch_sha256,t.owner,t.target,t.message_sha256,t.message);
  }
  let inserted=0;
  for(const v of validated){
   const old=db.prepare('SELECT * FROM byteport_activity_observations WHERE observation_id=?').get(v.r.observation_id);
   if(old){if(old.evidence_json!==v.json)throw Error('Immutable observation conflict');continue;}
   db.prepare('INSERT INTO byteport_activity_observations VALUES(?,?,?,?,?,?,?,?,?)').run(v.r.observation_id,v.binding.action_key,v.contactId,v.r.status,v.r.native_evidence?.provider_invitation_id || null,v.readback,null,v.json,new Date().toISOString());inserted++;
   if(['native_ui_verified_accepted','native_tool_ui_verified_accepted','native_sent_invitation_verified_accepted'].includes(v.r.status) && v.contactId)db.prepare('INSERT OR IGNORE INTO byteport_activity_review_outbox(action_key,observation_id,workspace_id,payload_json) VALUES(?,?,?,?)').run(v.binding.action_key,v.r.observation_id,'753961c8-8d49-48c0-9a2f-f9a0d84d23de',v.json);
  }
  db.exec('COMMIT');return {inserted,approved_targets:targets.length,external_writes:0};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function activityIntegrationStatus(db,batchHash) {
 const exists=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
 const mappings=exists('byteport_identity_map')?db.prepare('SELECT * FROM byteport_identity_map').all():[];
 const targets=exists('byteport_approved_activity_targets')?db.prepare('SELECT * FROM byteport_approved_activity_targets WHERE batch_sha256=?').all(batchHash):[];
 return {read_only:true,mappings,targets:targets.map(t=>({...t,observations:db.prepare('SELECT * FROM byteport_activity_observations WHERE action_key=? ORDER BY readback_at,observation_id').all(t.action_key)})),attio_synced:false,apollo_synced:false,amplemarket_synced:false,delivery_state:'UNKNOWN'};
}
