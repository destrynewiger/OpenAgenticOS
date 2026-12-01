// Read projections of the existing controller and ledger. No queue, provider
// calls, scheduler, or dispatch authority is created by this module.
import { createHash } from 'node:crypto'
import { maskDiagnosticText } from './adapter-diagnostic-log.js'

export const OBSERVABILITY_STALE_MS = 3 * 60_000
const LABELS = ['TAM', 'ICP · 50–5,000 employees', 'Signals', '3–12 Contacts', 'Profile Routing', 'Outbound Execution', 'Closed Loop']
const OWNERS = { 'alex-newiger': 'Alex', 'john-bacchi': 'John', 'scott-n': 'Scott', 'katherine-talent': 'Katherine', 'mckenna-shade': 'Kenna' }
const FAILED = /(?:delivery-failed|dead-lettered|\.failed|\.failure|\.timed-out)$/
const iso = value => value != null && value !== '' && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : null
const count = value => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
const idText = value => typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\u0000-\u001f]/g, '').slice(0, 300) || null : null
const list = value => Array.isArray(value) ? value.filter(row => row && typeof row === 'object' && !Array.isArray(row)) : []
const age = (value, now) => iso(value) && Date.parse(value) <= now + 60_000 ? Math.max(0, now - Date.parse(value)) : Infinity
const companyName = value => String(value ?? '').trim().toLowerCase()
const otherCompany = value => Boolean(companyName(value)) && companyName(value) !== 'byteport'
const object = value => value && typeof value === 'object' && !Array.isArray(value)

// Only historical aggregate evidence crosses this boundary. In particular, do
// not project campaign packets, CRM mappings, destinations or diagnostic gaps.
export function sanitizeCampaignCompletion(value) {
  if (value?.schema !== 'byteport.campaign-pipeline-status/1' || !object(value.completion)) return null
  const totals = row => ({ native_delivered: count(row.native_delivered), crm_logged: count(row.crm_logged), unverified_attempts: count(row.unverified_attempts) })
  const byOwner = Object.fromEntries(Object.keys(OWNERS).filter(id => object(value.completion.by_owner?.[id])).map(id => {
    const row = value.completion.by_owner[id]
    return [id, { ...totals(row), last_delivery_at: iso(row.last_delivery_at), last_crm_log_at: iso(row.last_crm_log_at) }]
  }))
  return { schema: value.schema, observed_at: iso(value.observed_at), completion: { ...totals(value.completion), by_owner: byOwner } }
}

function historicalCompletionProjection(value, source, now) {
  const safe = sanitizeCampaignCompletion(value), completion = safe?.completion
  const observedAt = safe?.observed_at ?? null
  const totals = { nativeDelivered: completion?.native_delivered ?? null, crmLogged: completion?.crm_logged ?? null,
    unverifiedAttempts: completion?.unverified_attempts ?? null }
  const state = !safe || !observedAt ? 'unavailable'
    : source.state === 'stale' || source.state === 'unavailable' || age(observedAt, now) > OBSERVABILITY_STALE_MS ? 'stale'
      : Object.values(totals).some(value => value === null) ? 'partial' : 'fresh'
  const byOwner = Object.fromEntries(Object.entries(completion?.by_owner || {}).map(([id, row]) => [id, {
    nativeDelivered: row.native_delivered, crmLogged: row.crm_logged,
    lastDeliveryAt: row.last_delivery_at, lastCrmLogAt: row.last_crm_log_at,
  }]))
  return { observedAt, state, ...totals, byOwner }
}

export function redactDiagnostic(value, maxChars = 4000, environment = process.env) {
  let text = String(value ?? '')
  // Exact environment values are masked before patterns, including short local
  // session tokens. Nothing from this environment is returned to the caller.
  for (const [key, secret] of Object.entries(environment)) {
    if (/(?:token|secret|password|credential|authorization|cookie|api.?key)/i.test(key) && typeof secret === 'string' && secret.length >= 4) text = text.split(secret).join('[REDACTED]')
  }
  text = text.replace(/\b((?:set-)?cookie|authorization|proxy-authorization)(["']?\s*[:=]\s*)[^\r\n]+/gi, '$1$2[REDACTED]')
    .replace(/\/(?:Users|home)\/[^/\s]+/g, '[HOME]')
    .replace(/[A-Z]:\\Users\\[^\\\s]+/gi, '[HOME]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/([?&](?:code|state|access_token|refresh_token|token|api_key|key|signature)=)[^&#\s]*/gi, '$1[REDACTED]')
    .replace(/\b((?:[a-z0-9]+[_-])*(?:password|passwd|secret|token|api[_-]?key))["']?\s*[:=]\s*(["'])(.*?)\2/gi, '$1=[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]')
  // Preserve the beginning of a stack (error + first frames), not an arbitrary
  // tail. Reuse the existing diagnostic masker for home paths and token shapes.
  return maskDiagnosticText(text, { maxChars: Math.max(text.length, maxChars) }).slice(0, maxChars)
}

export function captureGtmDiagnostic(error, { recordId = null, runId = null, stageId = '5', code = null, retryDisposition = 'inspect-before-retry' } = {}) {
  return {
    stageId: /^[1-7]$/.test(String(stageId)) ? String(stageId) : '5',
    recordId: idText(recordId),
    runId: idText(runId || error?.runId || error?.run_id),
    code: redactDiagnostic(code || error?.code || 'unknown-error', 100),
    message: redactDiagnostic(error?.message || (typeof error === 'string' ? error : 'Failure details unavailable'), 1000),
    stack: error?.stack ? redactDiagnostic(error.stack, 4000) : null,
    retryDisposition,
  }
}

export function incidentFromEvent(event, source = 'agentic-os-ledger') {
  if (!FAILED.test(event?.type || '')) return null
  const payload = event.payload || {}
  // Explicit company scope outranks naming conventions and workflow labels.
  // Device directives are generic, so their prefix never implies Byteport.
  if (otherCompany(event.company) || otherCompany(payload.company)) return null
  const explicitlyByteport = companyName(payload.company || event.company) === 'byteport' || payload.workflow === 'byteport-gtm'
  if (!event.type.startsWith('gtm.') && !explicitlyByteport) return null
  const diagnostic = payload.diagnostic || {}
  const defaultStage = event.type.startsWith('gtm.research') ? '3' : event.type.startsWith('gtm.enrichment') ? '4' : event.type.startsWith('worker-run') ? '6' : '5'
  const normalized = captureGtmDiagnostic({
    code: diagnostic.code || payload.code || payload.error?.code,
    message: diagnostic.message || payload.error?.message || (typeof payload.error === 'string' ? payload.error : null),
    stack: diagnostic.stack || payload.error?.stack,
  }, {
    stageId: diagnostic.stageId || payload.stageId || defaultStage,
    recordId: diagnostic.recordId || payload.recordId || payload.itemRef || payload.id,
    runId: diagnostic.runId || payload.runId || payload.run_id,
    retryDisposition: diagnostic.retryDisposition || (payload.nextAttemptAt ? 'scheduled-retry' : 'inspect-before-retry'),
  })
  return { id: `gtm-incident-${createHash('sha256').update(`${source}|${event.eventId || event.sequence || ''}|${event.type}|${event.occurredAt}|${normalized.recordId}`).digest('hex').slice(0, 24)}`,
    ...normalized, company: 'byteport', occurredAt: iso(event.occurredAt), source,
    nextAttemptAt: iso(payload.nextAttemptAt), resolved: payload.resolved === true }
}

function sanitizeIncident(row, source) {
  if (!row || !row.id || otherCompany(row.company)) return null
  const diagnostic = captureGtmDiagnostic({ code: row.code, message: row.message, stack: row.stack }, row)
  return { id: idText(row.id), ...diagnostic, occurredAt: iso(row.occurredAt), source: idText(row.source) || source,
    nextAttemptAt: iso(row.nextAttemptAt), resolved: row.resolved === true }
}

function workerProjection(owner, router, source, now) {
  const summary = owner.summary || owner.load || {}
  const proof = owner.health || owner.readiness || {}
  const observedAt = iso(proof.observedAt || proof.checkedAt)
  const fresh = age(observedAt, now) <= OBSERVABILITY_STALE_MS
  const missingExecutor = !owner.route || owner.dispatch?.state === 'dashboard-only'
  const runtime = router.runtime || {}
  const ownerAllowed = !Array.isArray(runtime.dispatchAllowlist) || runtime.dispatchAllowlist.includes(owner.id)
  const dispatchBlocked = router.installed === false || router.configured === false || runtime.dispatchEnabled === false || Boolean(runtime.dispatchHold) || !ownerAllowed
    || Boolean(owner.dispatch?.state && owner.dispatch.state !== 'automatic')
  const executable = router.installed === true && router.configured === true && runtime.dispatchEnabled === true
    && !runtime.dispatchHold && ownerAllowed && owner.dispatch?.state === 'automatic' && !missingExecutor
  const explicitReady = executable && fresh && proof.ready === true && proof.sessionVerified === true && proof.executorVerified === true
  const sourceFresh = source.state !== 'stale' && source.state !== 'unavailable'
  const ready = !sourceFresh ? null : missingExecutor || dispatchBlocked ? false : explicitReady ? true : proof.ready === false && fresh ? false : null
  return {
    id: idText(owner.id), name: OWNERS[owner.id] || idText(owner.profile) || idText(owner.id),
    authorization: 'campaign-qualified',
    runtimeStatus: !sourceFresh ? source.state : missingExecutor || dispatchBlocked ? 'not-live' : explicitReady ? 'active' : 'configured',
    ready,
    reason: !sourceFresh ? 'Controller evidence is unavailable or stale; current worker readiness is unknown.'
      : missingExecutor ? 'No executable owner route is configured in this source.'
        : dispatchBlocked ? 'The controller or owner route currently prevents executable dispatch, even if the sender session is verified.'
        : explicitReady ? 'Fresh executor and sender-session readiness evidence.'
          : 'Owner route is configured; fresh native executor and sender-session proof is not exposed by this source.',
    queueDepth: summary.readable === true && summary.dashboardOnly !== true ? count(summary.active) : null,
    queueScope: 'Router assignment states; includes prepared and historical assignments, not running-worker count.',
    observedAt, source: source.controller,
    dispatch: idText(owner.dispatch?.state), device: idText(owner.route?.targetDevice),
  }
}

// Component evidence names the operation actually observed. A healthy reader
// never establishes that campaigns are sending or that a planned node ran.
function workflowComponents(snapshot, source, workers, incidents, now) {
  const fresh = !['stale', 'unavailable'].includes(source.state)
  const available = name => list(snapshot.reads).some(row => row.name === name && row.state === 'available')
  const components = []
  const add = (id, status, detail, href, extra = {}) => components.push({
    id, status: fresh ? status : 'unknown', detail: fresh ? detail : 'Current controller evidence is unavailable or stale. ' + detail,
    observedAt: source.observedAt, source: source.controller, href, scope: 'This Agentic OS instance; component-specific evidence only.', incidentIds: [], ...extra,
  })
  const ownerNodes = { 'alex-newiger': 'route-alex', 'john-bacchi': 'route-john', 'scott-n': 'route-scott', 'katherine-talent': 'route-katherine', 'mckenna-shade': 'route-kenna' }
  for (const worker of workers) {
    add(ownerNodes[worker.id], worker.ready === true ? 'live' : worker.ready === false ? 'blocked' : 'build', worker.reason,
      '#/gtm/routing', { observedAt: worker.observedAt || source.observedAt, scope: 'Owner route readiness. Readiness does not establish sending or delivery.' })
  }
  const researchJobs = snapshot.hub?.research?.jobs
  const researchFailures = count(researchJobs?.dead_lettered ?? researchJobs?.dead_letter ?? researchJobs?.failed)
  if (researchFailures !== null) add('research-dlq', researchFailures > 0 ? 'blocked' : 'live',
    `${researchFailures} failed/dead-letter research jobs in the existing engine. Queue readback only; research execution and retry outcomes are separate.`,
    '#/gtm/accounts', { recordCount: researchFailures, scope: 'Research failure queue readback; no per-record causes supplied.' })
  const executionIncidents = incidents.filter(row => row.stageId === '6' && !row.resolved)
  if (executionIncidents.length || available('workerRuns')) add('native-outcome', executionIncidents.length ? 'blocked' : 'live',
    executionIncidents.length ? `${executionIncidents.length} unresolved execution diagnostic(s): ${executionIncidents.map(row => row.code).join(', ')}. Inspect their exact records before retrying.`
      : 'The native run ledger is readable. No unresolved Byteport execution failure is exposed by this response; this does not prove delivery.',
    '#/runs', { incidentIds: executionIncidents.map(row => row.id), scope: 'Native run diagnostics and receipt evidence, not active campaign execution.' })
  const unresolved = incidents.filter(row => !row.resolved)
  if (available('health') || unresolved.length) add('ops-dlq', unresolved.length ? 'blocked' : 'live',
    unresolved.length ? `${unresolved.length} unresolved controller incidents are available for inspection.` : 'The controller incident reader is available; no unresolved incident is exposed by this source.',
    '#/gtm/workflow', { incidentIds: unresolved.map(row => row.id), scope: 'Controller incident readback. An empty list is not proof of complete fleet health.' })
  const attioSources = list(snapshot.native?.source_status).filter(row => row.kind === 'attio_crm')
  if (attioSources.length) {
    const allCurrent = attioSources.every(row => row.stale === false && age(row.last_checked_at || row.observedAt, now) <= OBSERVABILITY_STALE_MS)
    const blocked = attioSources.some(row => row.read_error || ['rate_limited', 'throttled', 'unavailable', 'failed', 'error'].includes(row.state))
    const connected = attioSources.every(row => row.state === 'connected')
    add('attio-activity', !allCurrent ? 'unknown' : blocked ? 'blocked' : connected ? 'live' : 'build',
      !allCurrent ? 'Attio activity observation is stale; current connectivity is unknown.' : blocked ? 'The Attio activity reader reports a source error or throttle. Inspect native source diagnostics.'
        : connected ? 'Fresh native Attio activity reads succeeded. This verifies observation only; CRM writes and outcome reconciliation are separate.' : 'Attio source exists but current connected observation is not established.',
      '#/gtm/workflow', { observedAt: iso(attioSources.map(row => row.last_checked_at || row.observedAt).sort()[0]), scope: 'Byteport Attio activity observation only; not write capability or completed reconciliation.' })
  }
  return components
}

export function buildGtmObservability(snapshot = {}, {
  now = Date.now(), controller = 'local Agentic OS; canonical controller not configured', sourceState = null,
} = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) snapshot = {}
  const observedAt = iso(snapshot.observedAt)
  const stale = age(observedAt, now) > OBSERVABILITY_STALE_MS
  const state = sourceState || (!observedAt ? 'unavailable' : stale ? 'stale' : snapshot.partial ? 'partial' : 'fresh')
  const source = { controller, state, observedAt, reads: snapshot.reads || [],
    scope: snapshot.scope || 'Existing controller projections; missing telemetry is unknown, never zero activity.' }
  const historicalCompletion = historicalCompletionProjection(snapshot.hub?.campaign, source, now)
  const health = snapshot.health || snapshot.routing?.health || {}
  const incidentMap = new Map()
  for (const event of list(snapshot.events)) {
    const incident = incidentFromEvent(event, controller)
    if (incident) incidentMap.set(incident.id, incident)
  }
  for (const row of [...list(health.incidents), ...list(snapshot.incidents), ...list(snapshot.router?.incidents)]) {
    const incident = sanitizeIncident(row, controller)
    if (incident) incidentMap.set(incident.id, incident)
  }
  for (const run of list(snapshot.workerRuns?.runs)) {
    if (!['failed', 'timed-out'].includes(run.state)) continue
    const input = run.input || {}
    if (otherCompany(run.company) || otherCompany(input.company)) continue
    if (companyName(input.company || run.company) !== 'byteport' && input.workflow !== 'byteport-gtm' && input.gtmStateRef?.schema !== 'byteport.gtm.state/1') continue
    const incident = incidentFromEvent({ eventId: `worker-run:${run.id}:${run.state}`, type: `worker-run.${run.state}`,
      occurredAt: run.finishedAt || run.updatedAt,
      payload: { company: 'byteport', stageId: input.stageId || '6', recordId: input.recordId || input.entityKey || run.workItemId,
        runId: run.id, error: run.error } }, `${controller}: worker-runs`)
    if (incident) incidentMap.set(incident.id, incident)
  }
  const nativeView = snapshot.native || {}
  const observer = snapshot.loops?.native_observer || {}
  const cycleError = nativeView.cycle_error || observer.cycle_error
  if (cycleError) {
    const incident = incidentFromEvent({ eventId: `native-observer:${cycleError.at}:${cycleError.code}`, type: 'gtm.observer.failed',
      occurredAt: cycleError.at,
      payload: { stageId: '7', recordId: 'native-observer', error: cycleError } }, `${controller}: native-observer`)
    incidentMap.set(incident.id, incident)
  }
  // Source failures are diagnostic observations, not claimed record failures.
  // Old readers expose neither a per-record ID nor a stack; retain explicit nulls.
  for (const row of list(nativeView.source_status)) {
    if (!row.read_error || row.state === 'rate_limited') continue
    const incident = incidentFromEvent({ eventId: `source:${row.id}:${row.last_checked_at}`, type: 'gtm.source.failed',
      occurredAt: row.last_checked_at,
      payload: { stageId: row.kind === 'attio_crm' ? '7' : '6', recordId: row.id,
        error: { code: row.read_error, message: `Native source ${row.id} reported ${row.read_error}; per-record details were not provided.` } } }, `${controller}: native-source`)
    incidentMap.set(incident.id, incident)
  }
  const incidents = [...incidentMap.values()].sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt))).slice(0, 100)
  const router = snapshot.router || snapshot.routing?.router || {}
  const roster = new Map(list(router.owners).map(owner => [owner.id, owner]))
  const workers = Object.keys(OWNERS).map(id => {
    const history = historicalCompletion.byOwner[id]
    const completion = history ? { historicalCompletion: { ...history, observedAt: historicalCompletion.observedAt, state: historicalCompletion.state } } : {}
    // An incomplete router roster proves nothing about an absent owner's route.
    if (!roster.has(id)) return { id, name: OWNERS[id], authorization: 'campaign-qualified', runtimeStatus: 'unknown', ready: null,
      reason: 'This controller response does not contain this owner.', queueDepth: null, observedAt: null, source: controller, ...completion }
    return { ...workerProjection(roster.get(id), router, source, now), ...completion }
  })
  const native = nativeView
  const providerRows = [...list(snapshot.providers), ...list(native.source_status).map(row => ({
    ...row, id: row.provider || (row.kind === 'attio_crm' ? 'attio' : null),
    observedAt: row.last_checked_at || row.observedAt, retryAfter: row.retry_after,
  }))]
  const providers = ['attio', 'apollo', 'composio'].map(id => {
    const row = providerRows.find(item => String(item.id || '').toLowerCase() === id)
    const checked = iso(row?.observedAt)
    const fresh = state !== 'stale' && state !== 'unavailable' && age(checked, now) <= OBSERVABILITY_STALE_MS
    return { id, status: !row ? 'unknown' : !fresh ? 'stale' : ['rate_limited', 'throttled'].includes(row.state || row.status) ? 'throttled' : 'unknown',
      retryAfter: row?.retryAfter == null ? null : redactDiagnostic(row.retryAfter, 100), remaining: count(row?.remaining),
      observedAt: checked, source: row ? `${controller}: ${id} observer` : 'not exposed by controller',
      scope: 'Observer evidence only; no provider-wide quota inference.' }
  })
  const stages = LABELS.map((label, i) => ({ id: String(i + 1), label, status: 'unknown', queueDepth: null, failures: null, source: controller, observedAt: null,
    detail: i === 1 ? 'Campaign qualification uses 50–5,000 employees inclusive. Eligibility coverage is not exposed by this source.' : 'This source does not expose a complete stage measurement.' }))
  // Completed native actions and CRM logs do not establish current capacity,
  // worker readiness, recipient delivery/read status, or an active observer.
  Object.assign(stages[5], { historicalNativeDelivered: historicalCompletion.nativeDelivered,
    historicalObservedAt: historicalCompletion.observedAt, historicalState: historicalCompletion.state })
  Object.assign(stages[6], { historicalCrmLogged: historicalCompletion.crmLogged,
    historicalObservedAt: historicalCompletion.observedAt, historicalState: historicalCompletion.state })
  function measure(id, values) {
    Object.assign(stages[Number(id) - 1], values, { observedAt })
  }
  const hub = snapshot.hub || {}
  const accounts = count(hub.metrics?.byteport_accounts ?? hub.metrics?.accounts)
  const contacts = count(hub.metrics?.byteport_people ?? hub.metrics?.contacts)
  if (accounts !== null) measure('1', {
    recordCount: accounts,
    detail: 'Accounts stored in the existing engine. This is inventory coverage, not a verified complete TAM.',
  })
  if (contacts !== null) measure('4', {
    recordCount: contacts,
    detail: 'Contacts stored in the existing engine. Per-account 3–12 contact coverage and enrichment queue depth are not exposed.',
  })
  const researchJobs = hub.research?.jobs
  if (researchJobs && !Array.isArray(researchJobs)) {
    const depth = count(researchJobs.queued)
    const failures = count(researchJobs.dead_lettered ?? researchJobs.dead_letter ?? researchJobs.failed)
    const running = count(researchJobs.running)
    const held = count(researchJobs.held)
    const retrying = count(researchJobs.retry_wait)
    measure('3', { queueDepth: depth, failures, held, retrying, running,
      status: failures > 0 || held > 0 ? 'attention' : running > 0 ? 'active' : depth > 0 || retrying > 0 ? 'queued' : depth === 0 && running === 0 ? 'idle' : 'unknown',
      detail: `Existing engine research-job states.${held > 0 ? ` ${held} research jobs are marked held; per-record causes are not exposed here.` : ''} Research completion is separate from enrichment and outreach execution.` })
  }
  if (snapshot.routing && count(snapshot.routing.total) !== null) {
    const depth = snapshot.routing.total
    const failureCount = count(health.routes?.deadLettered)
    measure('5', { queueDepth: depth, failures: failureCount,
      status: failureCount > 0 ? 'attention' : depth > 0 ? 'queued' : 'idle',
      detail: 'Unrouted candidates from the controller routing queue. Recorded routes are not running executions.' })
  }
  const summaries = [...roster.values()].filter(owner => owner.route && owner.dispatch?.state !== 'dashboard-only').map(owner => owner.summary || owner.load || {})
  if (summaries.length && summaries.every(summary => summary.readable === true && count(summary.active) !== null)) {
    const depth = summaries.reduce((total, summary) => total + summary.active, 0)
    measure('6', { queueDepth: depth, status: depth ? 'queued' : 'idle',
      detail: 'Open router assignments across configured owners, including prepared and historical rows. This does not prove sending or delivery.' })
  }
  const nativeAt = iso(native.observed_at)
  const nativeSources = list(native.source_status)
  if (native.enabled === true && nativeAt && nativeSources.length) {
    const current = age(nativeAt, now) <= OBSERVABILITY_STALE_MS && nativeSources.every(row => row.stale === false)
    const unhealthy = nativeSources.some(row => row.read_error || ['rate_limited', 'throttled', 'unavailable', 'partial', 'failed', 'error'].includes(row.state))
    const connected = nativeSources.every(row => row.state === 'connected')
    measure('7', { status: !current ? 'stale' : unhealthy ? 'attention' : connected ? 'active' : 'unknown', observedAt: nativeAt,
      detail: `Native activity observation is enabled.${unhealthy ? ' At least one source is partial, unavailable, or throttled.' : ''} Sent, received and booked remain distinct; closed-loop reconciliation completion is not inferred.` })
    stages[6].observedAt = nativeAt
  }
  for (const stage of stages) {
    const currentIncidents = incidents.filter(incident => incident.stageId === stage.id && !incident.resolved)
    if (currentIncidents.length) {
      stage.failures = Math.max(stage.failures || 0, currentIncidents.length)
      stage.status = 'attention'
      stage.detail += ` ${currentIncidents.length} captured incident(s); inspect before retrying.`
    }
    if (state === 'stale' && stage.status !== 'unknown') stage.status = 'stale'
    if (state === 'unavailable') { stage.status = 'unknown'; stage.queueDepth = null; stage.failures = null }
  }
  const components = workflowComponents(snapshot, source, workers, incidents, now)
  return { schemaVersion: 1, generatedAt: new Date(now).toISOString(), source, stages, workers, providers, incidents, components, historicalCompletion }
}

function controllerEndpoint(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new Error('invalid-controller-url')
  return url
}

function validProjection(name, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  switch (name) {
    case 'router': return Array.isArray(value.owners) && typeof value.configured === 'boolean'
    case 'routing': return Array.isArray(value.rows) && count(value.total) !== null
    case 'health': return value.routes != null && typeof value.routes === 'object' && !Array.isArray(value.routes)
    case 'native': return Array.isArray(value.source_status) && typeof value.enabled === 'boolean'
    case 'hub': return Object.hasOwn(value, 'metrics') && Object.hasOwn(value, 'research')
    case 'workerRuns': return Array.isArray(value.runs)
    case 'loops': return value.native_observer != null && typeof value.native_observer === 'object'
    default: return false
  }
}

export function createGtmObservability({
  readSnapshot = async () => ({}),
  controllerUrl = process.env.AGENTIC_OS_GTM_CONTROLLER_URL || '',
  controllerToken = process.env.AGENTIC_OS_GTM_CONTROLLER_TOKEN || '',
  fetchFn = fetch, now = Date.now, cacheMs = 5000,
} = {}) {
  let cached = null
  let checkedAt = null
  let pending = null
  const controller = controllerUrl ? (() => { try { return controllerEndpoint(controllerUrl).origin } catch { return 'invalid controller URL' } })()
    : 'local Agentic OS; canonical controller not configured'

  async function remoteSnapshot() {
    const base = controllerEndpoint(controllerUrl)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
    if (controllerToken && base.protocol !== 'https:' && !loopback) throw new Error('controller-bearer-requires-https-or-loopback')
    const headers = { accept: 'application/json' }
    if (controllerToken) headers.authorization = `Bearer ${controllerToken}`
    else if (loopback) {
      const bootstrap = await fetchFn(base.href, { redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!bootstrap.ok) throw new Error(`controller-bootstrap-http-${bootstrap.status}`)
      const cookies = bootstrap.headers.getSetCookie?.() || [bootstrap.headers.get('set-cookie') || '']
      const session = cookies.map(cookie => cookie.split(';')[0]).find(cookie => /^aos_session(?:_\d+)?=/.test(cookie))
      if (!session) throw new Error('controller-session-unavailable')
      headers.cookie = session
    }
    const paths = { router: '/api/gtm/router', routing: '/api/gtm/routing', health: '/api/gtm/orchestration/health', native: '/api/gtm/native-activity', hub: '/api/gtm/hub-context', workerRuns: '/api/worker-runs', loops: '/api/system/loops' }
    const rows = await Promise.allSettled(Object.entries(paths).map(async ([name, pathname]) => {
      const response = await fetchFn(new URL(pathname, base), { headers, redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!response.ok) throw new Error(`http-${response.status}`)
      const value = await response.json()
      if (!validProjection(name, value)) throw new Error('invalid-response')
      return [name, value]
    }))
    const succeeded = rows.filter(row => row.status === 'fulfilled')
    if (!succeeded.length) throw new Error(`controller-unavailable: ${rows[0].reason?.message || 'read-failed'}`)
    const reads = Object.keys(paths).map((name, i) => ({ name, state: rows[i].status === 'fulfilled' ? 'available' : 'unavailable',
      code: rows[i].status === 'rejected' ? redactDiagnostic(rows[i].reason?.message, 80) : null }))
    return { ...Object.fromEntries(succeeded.map(row => row.value)), reads, partial: succeeded.length !== rows.length, observedAt: new Date(now()).toISOString() }
  }

  async function refresh() {
    try {
      const snapshot = await (controllerUrl ? remoteSnapshot() : readSnapshot())
      cached = { snapshot, error: null }
    } catch (error) {
      cached = { snapshot: cached?.snapshot || {}, error: redactDiagnostic(error?.message || 'source-unavailable', 120) }
    }
    checkedAt = now()
    return current()
  }

  function current() {
    const sourceState = cached?.error ? cached.snapshot.observedAt ? 'stale' : 'unavailable' : null
    const result = buildGtmObservability(cached?.snapshot || {}, { now: now(), controller, sourceState })
    if (cached?.error) result.source.error = cached.error
    return result
  }

  return {
    async status() {
      if (pending) return pending
      if (cached && checkedAt != null && now() - checkedAt < cacheMs) return current()
      pending = refresh().finally(() => { pending = null })
      return pending
    },
    async incident(id) { return (await this.status()).incidents.find(incident => incident.id === id) || null },
  }
}
