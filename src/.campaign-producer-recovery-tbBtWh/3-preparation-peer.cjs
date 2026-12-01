'use strict';
// A narrow transport extension of the existing Hermes Runs API. Selection is
// limited to controller-created internal preparation; it never selects senders.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const REFERENCE = /^byteport-campaign-preparation:\/\/([a-f0-9]{64})\/([1-9][0-9]{0,5})$/;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function select({ route, envelope, runtime, peerTarget, nativeIdempotencyKey }) {
  const reference = envelope?.source?.reference;
  if (typeof reference !== 'string' || !reference.startsWith('byteport-campaign-preparation://')) return null;
  const settings = runtime?.campaign_preparation;
  if (!settings?.inference) return null;
  const match = REFERENCE.exec(reference), inference = settings.inference;
  if (!match || settings.enabled !== true || settings.owner_id !== 'alex-newiger'
    || inference.provider !== 'openai-codex' || inference.model !== 'gpt-5.6-sol'
    || Object.keys(inference).some(key => !['provider', 'model'].includes(key))
    || runtime.fleet_dispatch_native_executor !== 'local'
    || (runtime.fleet_dispatcher_hermes_profile && runtime.fleet_dispatcher_hermes_profile !== 'default')
    || route?.owner_id !== 'alex-newiger' || route.target_device !== 'alex-byteport'
    || route.intended_account !== 'Byteport / Alex' || peerTarget !== 'alex-byteport'
    || envelope.assignee_id !== 'alex-newiger' || envelope.campaign_authorization
    || envelope.controls?.internal_assignment_only !== true
    || envelope.controls?.assignment_grants_target_platform_authority !== false
    || !/^human-job-[a-f0-9]{16}$/.test(envelope.assignment_id || '')
    || envelope.idempotency_key !== nativeIdempotencyKey || !/^human-job\|[a-f0-9]{64}$/.test(nativeIdempotencyKey || '')) {
    throw Error('Preparation-only remote route binding is invalid');
  }
  const directory = path.join(runtime.data_dir, 'campaign-preparation', 'inputs');
  const inputFile = path.join(directory, `${match[1]}-${match[2]}.json`);
  const stat = fs.lstatSync(inputFile);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 131072 || (stat.mode & 0o077)
    || fs.realpathSync(directory) !== directory) throw Error('Preparation input is not a bounded private regular file');
  const bytes = fs.readFileSync(inputFile), input = JSON.parse(bytes);
  if (input.schema !== 'byteport.campaign-preparation-input/1' || input.fingerprint !== match[1]
    || !/^[a-f0-9]{64}$/.test(input.source_version || '') || !/^[a-f0-9]{64}$/.test(input.context_sha256 || '')
    || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 10
    || !Number.isInteger(settings.batch_limit) || input.items.length > settings.batch_limit
    || input.items.some(item => !['research', 'followup'].includes(item.kind))) throw Error('Preparation input scope differs from the submitted task');
  return { provider: inference.provider, model: inference.model, input_sha256: sha(bytes), input_file: inputFile };
}
function submit({ selection, peerTarget, nativeIdempotencyKey, task, execute = spawnSync }) {
  if (!selection || selection.provider !== 'openai-codex' || selection.model !== 'gpt-5.6-sol'
    || peerTarget !== 'alex-byteport' || typeof task !== 'string' || Buffer.byteLength(task) > 32768) throw Error('Invalid preparation remote submission');
  const python = path.join(os.homedir(), '.hermes/tools/python-3.14.7+20260901-darwin-arm64/bin/python3');
  const result = execute(python, ['-I', path.join(__dirname, 'preparation-peer-submit.py')], {
    input: JSON.stringify({ peer_target: peerTarget, idempotency_key: nativeIdempotencyKey, task,
      provider: selection.provider, model: selection.model }), encoding: 'utf8', timeout: 45000, maxBuffer: 65536,
  });
  let payload;
  try { payload = JSON.parse(result.stdout || ''); } catch { payload = null; }
  return { command_ok: !result.error && result.status === 0,
    exit_code: result.status, error_class: result.error?.code || null,
    stderr: result.status === 0 ? null : 'Preparation Runs API did not return a verified acknowledgement', payload };
}
function matchesTerminalRuntime(submission, status) {
  if (!submission?.preparation_runtime || status?.status !== 'completed') return true;
  const expected = submission.preparation_runtime, actual = status.runtime;
  return expected.provider === 'openai-codex' && expected.model === 'gpt-5.6-sol'
    && actual?.provider === expected.provider && actual.model === expected.model
    && actual.route_source === 'raw_request';
}
function requiresZeroEffects(dispatch) {
  return Boolean(dispatch?.native_submission?.preparation_runtime)
    || String(dispatch?.admission_source_reference || dispatch?.source_reference || dispatch?.source?.reference || dispatch?.envelope?.source?.reference || '').startsWith('byteport-campaign-preparation://');
}
module.exports = { select, submit, matchesTerminalRuntime, requiresZeroEffects };
