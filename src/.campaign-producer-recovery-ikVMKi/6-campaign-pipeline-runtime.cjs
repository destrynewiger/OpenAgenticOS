'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const autonomy = require('./campaign-autonomy.cjs');
const loop = require('./campaign-pipeline.cjs');
const preparation = require('./campaign-preparation.cjs');
function composioCrm({ command, account, execute = execFileSync }) {
  if (!path.isAbsolute(command || '') || !/^ca_[A-Za-z0-9_-]+$/.test(account || '')) throw new Error('Explicit controller Composio executable/account required');
  function call(slug, payload) {
    const response = JSON.parse(execute(command, ['execute', slug, '--account', account, '-d', '-'], {
      input: JSON.stringify(payload), encoding: 'utf8', timeout: 25_000, maxBuffer: 2 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    }));
    if (response.successful !== true || response.error) throw new Error(`Attio ${slug} did not confirm success`);
    return response.data;
  }
  const normalize = note => ({ id: note.id?.note_id, workspace_id: note.id?.workspace_id,
    parent_record_id: note.parent_record_id, title: note.title, content: note.content_plaintext ?? note.content });
  const company = record => ({ id: record?.id?.record_id, workspace_id: record?.id?.workspace_id,
    domains: (record?.values?.domains || []).filter(value => !value.active_until).map(value => value.domain) });
  return {
    identity() {
      const identity = call('ATTIO_GET_SELF', {});
      const members = call('ATTIO_LIST_WORKSPACE_MEMBERS', {}).data;
      const member = members?.find(m => m.id?.workspace_member_id === identity.authorized_by_workspace_member_id && m.id?.workspace_id === identity.workspace_id);
      const result = { ...identity, email: member?.email_address };
      loop.assertByteportIdentity(result); return result;
    },
    getCompany(recordId) {
      const response = call('ATTIO_GET_RECORD', { object_type: 'companies', record_id: recordId });
      return company(response.data || response);
    },
    findCompany(domain) {
      const response = call('ATTIO_QUERY_RECORDS', { object: 'companies', filter: { domains: { domain: { $eq: domain } } }, limit: 2, offset: 0 });
      if (!Array.isArray(response.data)) throw new Error('Attio company query shape invalid');
      return { records: response.data.map(company), complete: response.has_more !== true && response.data.length < 2 };
    },
    find(request) {
      const notes = [];
      // A full page cap is incomplete, never absence. No POST follows it.
      for (let page = 0; page < 10; page++) {
        const rows = call('ATTIO_LIST_NOTES', { parent_object: request.parent_object, parent_record_id: request.parent_record_id, limit: 50, offset: page * 50 }).data;
        if (!Array.isArray(rows)) throw new Error('Attio note list shape invalid');
        for (const row of rows.filter(n => n.title === request.title)) {
          const response = call('ATTIO_GET_NOTE', { note_id: row.id?.note_id });
          const note = response.data || response;
          notes.push(normalize(note));
        }
        if (rows.length < 50) return { notes, complete: true };
      }
      return { notes, complete: false };
    },
    create(request) { return call('ATTIO_CREATE_NOTE', request); },
  };
}
function loadSource(db, candidate) {
  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(candidate.account_id);
  const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(candidate.contact_id);
  const job = db.prepare('SELECT * FROM gtm_night_research_jobs WHERE account_id=? AND current=1 ORDER BY revision DESC LIMIT 1').get(candidate.account_id);
  const row = job?.result_id ? db.prepare('SELECT * FROM gtm_night_research_results WHERE id=?').get(job.result_id) : null;
  const rank = db.prepare("SELECT * FROM gtm_pipeline_jobs WHERE account_id=? AND current=1 AND data_scope='byteport' AND contact_id=? ORDER BY priority DESC LIMIT 1").get(candidate.account_id, candidate.contact_id);
  const suppressedSource = db.prepare("SELECT 1 FROM gtm_source_records WHERE account_id=? AND status='held' AND hold_reason='source_suppression_present' LIMIT 1").get(candidate.account_id);
  const negativeContact = db.prepare("SELECT 1 FROM call_log WHERE contact_id=? AND outcome='not_interested' LIMIT 1").get(candidate.contact_id);
  return { account, contact, job, result: row ? JSON.parse(row.result_json) : null,
    suppressed: Boolean(suppressedSource || negativeContact),
    priority: rank && { company: account.score, prospect: rank.priority, evidence_ref: `sqlite://gtm_pipeline_jobs/${rank.id}?fingerprint=${rank.input_fingerprint}` } };
}
function files(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(x => /^human-job-[a-f0-9]{16}\.json$/.test(x)).map(x => autonomy.readPrivateJson(path.join(dir, x))) : [];
}
function runCampaignCycle({ db, home = os.homedir(), now = new Date().toISOString(), dryRun = false, dependencies = {} } = {}) {
  const installed = path.join(home, '.local/share/byteport-human-job-router');
  const runtimePath = path.join(home, '.config/byteport-human-job-router/runtime.json');
  const runtime = autonomy.readPrivateJson(runtimePath);
  const stateDir = path.join(home, '.byteport-human-job-router/campaign-reconciliation');
  const summary = { schema: 'byteport.campaign-pipeline-status/1', observed_at: now, dry_run: dryRun,
    source: 'existing-gtm-producer', admitted: [], reconciled: [], gaps: [], provider_sends: 0 };
  const router = dependencies.router || require(path.join(installed, 'human-job-router.js'));
  const fleet = dependencies.fleet || require(path.join(installed, 'human-job-fleet-bridge.js'));
  const dataDir = runtime.data_dir;
  fs.mkdirSync(path.join(dataDir, 'dispatch-locks'), { recursive: true, mode: 0o700 });
  return router.withRecoverableLock(dataDir, 'dispatch-locks', 'qualified-producer', () => {
    const history = files(path.join(dataDir, 'dispatches')).filter(d => d.campaign_authorization);
    const journals = Object.fromEntries(files(stateDir).map(row => [row.assignment_id, row]));
    const crm = dependencies.crm || (runtime.campaign_attio_account ? composioCrm({ command: path.join(home, '.local/bin/composio'), account: runtime.campaign_attio_account }) : null);
    // Completion uses the immutable definition saved before dispatch. Changes to
    // current plans cannot redirect CRM writes or strand an expired completion.
    for (const dispatch of history.filter(d => d.status === 'DONE')) {
      try {
        const definitionFile = path.join(stateDir, 'definitions', `${dispatch.campaign_authorization.campaign_sha256}.json`);
        let saved;
        if (fs.existsSync(definitionFile)) saved = autonomy.readPrivateJson(definitionFile);
        else {
          // A campaign sent before this collector was installed can be recovered
          // only when its exact immutable definition still exists, never guessed.
          saved = autonomy.readPrivateJson(runtime.campaign_policy_path).campaigns.find(c => autonomy.hash(c) === dispatch.campaign_authorization.campaign_sha256);
          if (!saved) throw new Error('Historical campaign definition requires recovery');
          if (!dryRun) loop.writePrivate(definitionFile, saved);
        }
        if (autonomy.hash(saved) !== dispatch.campaign_authorization.campaign_sha256) throw new Error('Saved campaign definition drift');
        let packet = saved.packets[dispatch.campaign_authorization.packet_id];
        if (!packet?.crm) {
          const journal = journals[dispatch.assignment_id], mappingFile = path.join(stateDir, 'mappings', `${dispatch.assignment_id}.json`);
          if (journal?.crm_resolution && journal.delivery_sha256 === loop.confirmedDelivery(dispatch).delivery_sha256) {
            // A prior POST fixes its destination. Never resolve a different target
            // after a timeout, crash, or a later company-domain change.
            packet = { ...packet, crm: journal.crm_resolution };
          } else if (fs.existsSync(mappingFile)) {
            const mapping = autonomy.readPrivateJson(mappingFile);
            if (mapping.schema !== 'byteport.campaign-crm-mapping/1' || mapping.assignment_id !== dispatch.assignment_id
              || mapping.authorization_sha256 !== dispatch.campaign_authorization_sha256 || mapping.account_id !== dispatch.campaign_authorization.account_id
              || mapping.contact_id !== dispatch.campaign_authorization.contact_id || mapping.delivery_sha256 !== loop.confirmedDelivery(dispatch).delivery_sha256) throw new Error('Historical CRM mapping differs from exact native delivery');
            packet = { ...packet, crm: mapping.crm };
          } else packet = { ...packet, crm: loop.resolveCompanyTarget({ dispatch, campaign: saved, crm, now }) };
        }
        if (!crm) throw new Error('Byteport Attio account selector missing');
        const result = loop.reconcileDelivery({ dispatch, packet,
          journalPath: path.join(stateDir, `${dispatch.assignment_id}.json`), crm, now, dryRun });
        journals[dispatch.assignment_id] = result;
        summary.reconciled.push({ assignment_id: dispatch.assignment_id, state: result.status });
      } catch (error) { summary.gaps.push({ assignment_id: dispatch.assignment_id, reason: error.message }); }
    }
    summary.completion = { native_delivered: 0, crm_logged: 0, unverified_attempts: 0, by_owner: {} };
    for (const dispatch of history) {
      const ownerId = dispatch.campaign_authorization.owner_id;
      const owner = summary.completion.by_owner[ownerId] ||= { native_delivered: 0, crm_logged: 0, unverified_attempts: 0, last_delivery_at: null, last_crm_log_at: null };
      try {
        const verified = loop.confirmedDelivery(dispatch);
        summary.completion.native_delivered++; owner.native_delivered++;
        if (!owner.last_delivery_at || dispatch.completed_at > owner.last_delivery_at) owner.last_delivery_at = dispatch.completed_at;
        const journal = journals[dispatch.assignment_id];
        if (journal?.status === 'LOGGED' && journal.delivery_sha256 === verified.delivery_sha256) {
          summary.completion.crm_logged++; owner.crm_logged++;
          if (!owner.last_crm_log_at || journal.logged_at > owner.last_crm_log_at) owner.last_crm_log_at = journal.logged_at;
        }
      } catch { summary.completion.unverified_attempts++; owner.unverified_attempts++; }
    }
    if (!runtime.campaign_producer_definition_path) {
      summary.state = 'source_inputs_missing'; summary.gaps.push({ reason: 'No sourced TAM/play/message-QC producer definition configured.' });
      if (!dryRun) loop.writePrivate(path.join(stateDir, 'status.json'), summary);
      return summary;
    }
    const definition = autonomy.readPrivateJson(runtime.campaign_producer_definition_path);
    const policy = autonomy.readPrivateJson(runtime.campaign_policy_path);
    const evidence = autonomy.readPrivateJson(runtime.campaign_evidence_path);
    const compiled = loop.compileCampaigns({ definition, policy, loadCandidate: dependencies.loadCandidate || (c => loadSource(db, c)), now });
    summary.campaigns = { existing: policy.campaigns.length, producer_definitions: definition.campaigns.length, compiled_packets: compiled.ready.length };
    summary.gaps.push(...compiled.gaps);
    const config = router.loadRouterConfig(path.join(installed, 'human-job-router.json'));
    const routes = fleet.loadRoutesConfig(path.join(installed, 'human-job-executor-routes.json'));
    const catalog = JSON.parse(fs.readFileSync(path.join(installed, 'campaign-autonomy/channel-routes.json'), 'utf8'));
    for (const pointer of compiled.ready) {
      const c = compiled.policy.campaigns.find(c => c.id === pointer.campaign_id), p = c.packets[pointer.packet_id];
      try {
        p.execution_ready = loop.sequenceReady({ campaign: c, packet: p, histories: history, journals, evidence, now });
        if (p.execution_ready && p.sequence.condition !== 'initial') {
          const prior = history.find(d => d.campaign_authorization?.campaign_id === c.id && d.campaign_authorization?.packet_id === p.sequence.predecessor_packet_id);
          p.readiness_proof = { predecessor_assignment_id: prior.assignment_id, delivery_sha256: journals[prior.assignment_id].delivery_sha256,
            attio_ref: journals[prior.assignment_id].attio_ref, not_before: new Date(Date.parse(prior.completed_at) + p.sequence.delay_seconds * 1000).toISOString(),
            ...(p.sequence.condition === 'native_signal' ? { signal_sha256: autonomy.hash(evidence.sequencing[p.sequence.signal_key]) } : {}) };
        }
      }
      catch (error) { summary.gaps.push({ campaign_id: c.id, packet_id: pointer.packet_id, reason: error.message }); }
    }
    if (!dryRun) {
      for (const campaign of compiled.policy.campaigns.filter(c => c.producer === 'qualified-pipeline/1')) {
        const file = path.join(stateDir, 'definitions', `${autonomy.hash(campaign)}.json`);
        if (!fs.existsSync(file)) loop.writePrivate(file, campaign);
        else if (autonomy.hash(autonomy.readPrivateJson(file)) !== autonomy.hash(campaign)) throw new Error('Immutable definition collision');
      }
      // Preserve changes from another producer between our read and atomic write.
      if (autonomy.hash(autonomy.readPrivateJson(runtime.campaign_policy_path)) !== autonomy.hash(policy)) throw new Error('Concurrent campaign policy change; retry on next cycle');
      if (autonomy.hash(policy) !== autonomy.hash(compiled.policy)) loop.writePrivate(runtime.campaign_policy_path, compiled.policy);
    }
    for (const pointer of compiled.ready) {
      if (summary.admitted.length >= 1) break; // Scheduling throughput only, never a sender quota.
      try {
        const c = compiled.policy.campaigns.find(c => c.id === pointer.campaign_id), p = c.packets[pointer.packet_id];
        if (p.execution_ready !== true) continue;
        const binding = c.bindings[p.binding_id];
        const input = { requested_by: config.requested_by, assignee: binding.owner_id, title: `Qualified Byteport ${p.action}`,
          objective: 'Execute the exact controller-defined campaign packet.', requested_action: 'Use the trusted campaign envelope.',
          completion_condition: 'Native provider confirmation, then controller-owned CRM reconciliation.',
          source_reference: `byteport-campaign://${c.id}/${pointer.packet_id}`, dedupe_key: `qualified|${c.id}|${pointer.packet_id}`, expires_at: c.expires_at };
        const options = { config, dataDir, originDevice: 'alex-byteport', now };
        const assignment = router.buildHumanJobAssignment(input, options);
        if (history.some(d => d.assignment_id === assignment.assignment_id)
          || fs.existsSync(path.join(dataDir, 'assignments', `${assignment.assignment_id}.json`))) continue;
        const route = fleet.routeForAssignment(assignment, routes);
        const auth = autonomy.authorizeCampaign({ pointer, assignment, executorRoute: route, channelCatalog: catalog, policy: compiled.policy, evidence, now });
        autonomy.enforceCapacity(auth, history, assignment.assignment_id, now);
        if (runtime.campaign_autonomy_enabled !== true || runtime.fleet_dispatch_enabled !== true || runtime.fleet_dispatch_hold_evidence
          || runtime.fleet_dispatch_policy != null || !runtime.fleet_dispatch_owner_allowlist?.includes(binding.owner_id)
          || fleet.nativePeerTarget(route, runtime) !== auth.peer_target) throw new Error('Exact owner runtime dispatch is not ready');
        const prepared = dryRun ? { assignment } : router.prepareHumanJob(input, options);
        summary.admitted.push({ assignment_id: prepared.assignment.assignment_id, campaign_id: c.id, packet_id: pointer.packet_id, owner_id: binding.owner_id, state: dryRun ? 'would_admit' : prepared.receipt?.outcome || 'queued' });
      } catch (error) { summary.gaps.push({ campaign_id: pointer.campaign_id, packet_id: pointer.packet_id, reason: error.message }); }
    }
    try { summary.preparation = preparation.prepareNextBatch({ db, runtime, home, definition, policy: compiled.policy, evidence,
      router, config, history, journals, now, dryRun }); }
    catch (error) { summary.preparation = { state: 'error', reason: error.message }; summary.gaps.push({ reason: `Preparation recovery: ${error.message}` }); }
    if (!compiled.ready.length && !definition.campaigns.length) {
      summary.gaps.push({ reason: 'No compiler-owned campaign definitions yet; existing campaigns are preserved and source recovery is running or queued.', recovery_assignments: definition.recovery_assignments || [] });
      summary.state = 'source_inputs_missing';
    } else summary.state = summary.gaps.length ? 'partial' : 'ready';
    if (!dryRun) loop.writePrivate(path.join(stateDir, 'status.json'), summary);
    return summary;
  });
}
module.exports = { composioCrm, loadSource, runCampaignCycle };
