import http from 'node:http'
import path from 'node:path'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { config } from '../config.js'
import { loadAccountResearchIndex, loadResearchOverlay } from '../lib/gtm-account-research.js'
import { safeSubprocessEnvironment } from '../lib/secrets.js'
import { createByteportGmailRuntime } from '../lib/gtm-gmail-runtime.js'
import { BYTEPORT_MAILBOX } from '../lib/gtm-gmail-reader.js'
import { sanitizeCampaignCompletion } from '../lib/gtm-observability.js'
import {
  buildGmailSentQuery,
  buildGtmActionCandidates,
  normalizeEngineOutreachEvidence,
  normalizeGmailEvidence,
  normalizeEmail,
  parseComposioEnvelope,
  recentOutreachWindow,
  reconcileGtmOverview,
} from '../lib/gtm-outreach-reconciliation.js'

const MAX_ACCOUNT_DETAILS = 50
const MAX_GMAIL_PAGES = 5

async function probe() {
  try {
    // The engine serves requests sequentially; allow a heavy read to finish
    // before treating the engine as down (a false negative spawns npm start).
    const res = await fetch(`${config.gtmUrl}/api/health`, { signal: AbortSignal.timeout(4000) })
    return res.ok
  } catch { return false }
}

let starting = false
function startGtm() {
  if (starting || !fs.existsSync(config.gtmDir)) return false
  starting = true
  const logDir = path.join(config.home, '.local', 'log')
  fs.mkdirSync(logDir, { recursive: true })
  const log = fs.openSync(path.join(logDir, 'gtm-command-center.log'), 'a')
  let child
  try {
    child = spawn('npm', ['start'], {
      cwd: config.gtmDir,
      detached: true,
      stdio: ['ignore', log, log],
      env: safeSubprocessEnvironment(),
    })
  } catch (error) {
    fs.closeSync(log)
    starting = false
    console.error('[gtm] start failed:', error.message)
    return false
  }
  child.on('error', e => { console.error('[gtm] start failed:', e.message); starting = false })
  child.unref()
  setTimeout(() => { starting = false }, 15000)
  return true
}

export function summarizeGtmStatus({ up, url, directoryAvailable }) {
  if (up) return { up: true, url, starting: false, setupRequired: false, reason: null }
  if (!directoryAvailable) {
    return { up: false, url, starting: false, setupRequired: true, reason: 'missing_engine' }
  }
  return { up: false, url, starting: true, setupRequired: false, reason: null }
}

async function engineJson(endpoint, { fetchFn = fetch } = {}) {
  const response = await fetchFn(`${config.gtmUrl}/api/${endpoint}`, {
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error(`GTM engine ${endpoint} returned HTTP ${response.status}`)
  return response.json()
}

function resultValue(result, fallback) {
  return result.status === 'fulfilled' ? result.value : fallback
}

function failedReads(namedResults) {
  return Object.entries(namedResults)
    .filter(([, result]) => result.status === 'rejected')
    .map(([name]) => name)
}

function queryReference(mailbox, query) {
  return `gmail:sent:${crypto.createHash('sha256').update(`${mailbox}\n${query}`).digest('hex').slice(0, 20)}`
}

export async function readRecentGmailEvidence({
  recipientEmails,
  now = new Date().toISOString(),
  runtime = createByteportGmailRuntime(),
} = {}) {
  const window = recentOutreachWindow(now)
  const recipients = [...new Set((recipientEmails || []).map(normalizeEmail).filter(Boolean))]
    .slice(0, 50)
  const query = buildGmailSentQuery(recipients, window)
  const base = {
    provider: 'gmail',
    window: { from: window.from, to: window.to },
    scope: { recipientEmails: recipients },
    complete: false,
    pagesExhausted: false,
    queryReference: '',
    connectedAccount: '',
  }
  let connection = { state: 'unknown', expectedMailbox: BYTEPORT_MAILBOX }
  try {
    const health = await runtime.health()
    if (!health.connected) throw new Error('Gmail runtime is not connected')
    const profile = parseComposioEnvelope(await runtime.execute({
      toolSlug: 'GMAIL_GET_PROFILE',
      arguments: { user_id: 'me' },
    }))
    const mailbox = String(profile.emailAddress || '').trim().toLowerCase()
    if (mailbox !== BYTEPORT_MAILBOX) throw Object.assign(new Error('Wrong Gmail identity'), { code: 'GMAIL_IDENTITY_MISMATCH' })
    connection = { state: 'connected', mailbox, checkedAt: now }
    if (!query) {
      return {
        providerRead: { ...base, connectedAccount: mailbox, error: 'no_exact_recipient_scope' },
        observations: [],
        source: { state: 'not_scanned', reason: 'no_exact_recipient_scope', mailbox,
          connection, checkedAt: now, pages: 0, messageCount: null },
      }
    }
    const reference = queryReference(mailbox, query)
    const messages = []
    let pageToken = null
    let pages = 0
    do {
      const data = parseComposioEnvelope(await runtime.execute({
        toolSlug: 'GMAIL_FETCH_EMAILS',
        arguments: {
          user_id: 'me',
          query,
          max_results: 100,
          include_payload: false,
          verbose: false,
          include_spam_trash: false,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      }))
      if (!Array.isArray(data.messages)
        || (data.nextPageToken != null && typeof data.nextPageToken !== 'string')
        || data.messages.some(message => !message
          || typeof message !== 'object'
          || !String(message.messageId || '').trim()
          || !String(message.threadId || '').trim()
          || !normalizeEmail(message.sender)
          || !normalizeEmail(message.to)
          || !Number.isFinite(Date.parse(message.messageTimestamp))
          || !Array.isArray(message.labelIds)
          || !message.labelIds.includes('SENT'))) {
        throw new Error('Gmail Sent query returned malformed message metadata')
      }
      messages.push(...data.messages)
      pageToken = typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null
      pages += 1
    } while (pageToken && pages < MAX_GMAIL_PAGES)

    const exhausted = !pageToken
    const providerRead = {
      ...base,
      connectedAccount: mailbox,
      queryReference: reference,
      complete: exhausted,
      pagesExhausted: exhausted,
      ...(exhausted ? {} : { error: 'pagination_limit_reached' }),
    }
    return {
      providerRead,
      observations: normalizeGmailEvidence(messages, {
        connectedAccount: mailbox,
        queryReference: reference,
      }),
      source: {
        state: exhausted ? 'complete' : 'partial',
        connection,
        mailbox,
        queryReference: reference,
        checkedAt: now,
        pages,
        messageCount: messages.length,
        pagesExhausted: exhausted,
      },
    }
  } catch (error) {
    const reason = error.code === 'GMAIL_IDENTITY_MISMATCH' ? 'gmail_identity_mismatch' : 'gmail_read_failed'
    return {
      providerRead: { ...base, error: reason },
      observations: [],
      source: { state: 'failed', reason, connection, pages: 0, messageCount: null },
    }
  }
}

export async function loadReconciledGtmOverview({
  fetchFn = fetch,
  gmailReader = readRecentGmailEvidence,
  now = new Date().toISOString(),
} = {}) {
  const [home, queue, accounts, planned] = await Promise.allSettled([
    engineJson('home', { fetchFn }),
    engineJson('queue', { fetchFn }),
    engineJson('accounts?band=work_today', { fetchFn }),
    engineJson('planned-outreach', { fetchFn }),
  ])
  const reads = { home, queue, accounts, plannedOutreach: planned }
  const readFailures = failedReads(reads)
  const homeData = resultValue(home, {})
  const queueRows = resultValue(queue, [])
  const accountRows = resultValue(accounts, [])
  const plannedRows = resultValue(planned, [])

  const plannedIds = [...new Set((Array.isArray(plannedRows) ? plannedRows : [])
    .map(item => Number(item?.id))
    .filter(Number.isFinite))]
    .slice(0, MAX_ACCOUNT_DETAILS)
  const detailResults = await Promise.allSettled(plannedIds.map(id => engineJson(`accounts/${id}`, { fetchFn })))
  const accountDetails = detailResults.filter(result => result.status === 'fulfilled').map(result => result.value)
  const detailFailures = detailResults.filter(result => result.status === 'rejected').length
  const candidates = buildGtmActionCandidates({
    queue: queueRows,
    plannedOutreach: plannedRows,
    accountDetails,
  })
  const recipients = candidates.map(candidate => candidate.contact.email).filter(Boolean)

  let gmail
  // Connection identity is independent of whether the upstream engine can
  // supply exact recipients. No recipients means no message search.
  {
    try {
      gmail = await gmailReader({ recipientEmails: recipients, now })
    } catch {
      gmail = {
        providerRead: {
          provider: 'gmail',
          window: recentOutreachWindow(now),
          scope: { recipientEmails: recipients },
          complete: false,
          pagesExhausted: false,
          error: 'gmail_reader_failed',
        },
        observations: [],
        source: { state: 'failed', reason: 'gmail_reader_failed', pages: 0, messageCount: 0 },
      }
    }
  }

  return {
    ...reconcileGtmOverview({
      homeData,
      queue: queueRows,
      accounts: accountRows,
      plannedOutreach: plannedRows,
      accountDetails,
      providerRead: gmail.providerRead,
      observations: [
        ...gmail.observations,
        ...normalizeEngineOutreachEvidence([...queueRows, ...plannedRows, ...accountDetails]),
      ],
      now,
    }),
    sources: {
      engine: {
        state: readFailures.length || detailFailures ? 'partial' : 'complete',
        failedReads: readFailures,
        detailFailures,
        directActionSurface: 'withheld',
      },
      gmail: gmail.source,
    },
  }
}

// guarded read-only proxy: /gtm-api/foo?x=1 -> http://127.0.0.1:4100/api/foo?x=1
export function gtmProxy(req, res, pathname, url) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { 'content-type': 'application/json', allow: 'GET, HEAD' })
    res.end(JSON.stringify({ error: 'GTM integration proxy is read-only' }))
    return
  }
  if (/^\/gtm-api\/(?:home|queue(?:\/|$)|planned-outreach|closeout|cockpit(?:\/|$)|export(?:\/|$)|sheet(?:\/|$))/.test(pathname)) {
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'Use the reconciled GTM overview for action-capable data' }))
    return
  }
  const target = new URL(config.gtmUrl)
  const options = {
    hostname: target.hostname,
    port: target.port,
    path: '/api/' + pathname.slice('/gtm-api/'.length) + url.search,
    method: req.method,
    headers: { ...req.headers, host: `${target.hostname}:${target.port}` },
  }
  const upstream = http.request(options, up => {
    res.writeHead(up.statusCode, up.headers)
    up.pipe(res)
  })
  upstream.on('error', () => {
    startGtm() // engine down: kick it and tell the client to retry
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'gtm engine starting, retry shortly' }))
  })
  req.pipe(upstream)
}

export const routes = [
  { method: 'GET', pattern: /^\/api\/gtm\/account-research$/, handler: async () => loadAccountResearchIndex() },
  { method: 'GET', pattern: /^\/api\/gtm\/account-research\/(?<id>\d+)$/, handler: async ({ params }) => loadResearchOverlay(params.id) || { openings: [], findings: [], technologies: [], observedAt: null } },
  // Same projection the account table ranks with, so detail and list scores agree.
  { method: 'GET', pattern: /^\/api\/gtm\/account-priority\/(?<id>\d+)$/, handler: async ({ params }) => {
    const index = loadAccountResearchIndex()
    return { research: index.accounts?.[params.id] || null, databaseState: index.databaseState, routingCoverage: index.routingCoverage, observedAt: index.observedAt }
  } },
  {
    method: 'GET', pattern: /^\/api\/gtm\/hub-context$/,
    handler: async () => loadGtmHubContext(),
  },
  {
    method: 'GET', pattern: /^\/api\/gtm\/status$/,
    handler: async () => {
      const up = await probe()
      const directoryAvailable = fs.existsSync(config.gtmDir)
      if (!up && directoryAvailable) startGtm()
      return summarizeGtmStatus({ up, url: config.gtmUrl, directoryAvailable })
    },
  },
  {
    method: 'GET', pattern: /^\/api\/gtm\/reconciled-overview$/,
    handler: async () => loadReconciledGtmOverview(),
  },
]

// Read the existing engine projection. This does not sync providers or dispatch jobs.
export async function loadGtmHubContext({ fetchFn = fetch } = {}) {
  const reads = await Promise.allSettled(['pipeline', 'research-queue'].map(async endpoint => {
    const response = await fetchFn(`${config.gtmUrl}/api/${endpoint}`, {
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error(`Read failed: ${endpoint}`)
    return response.json()
  }))
  const pipeline = resultValue(reads[0], null)
  const research = resultValue(reads[1], null)
  return {
    observedAt: new Date().toISOString(),
    state: reads.every(r => r.status === 'fulfilled') ? 'complete' : 'partial',
    failedReads: ['pipeline', 'research-queue'].filter((_, i) => reads[i].status === 'rejected'),
    metrics: pipeline?.metrics ?? null,
    coverage: pipeline?.coverage ?? [],
    liveSources: pipeline?.live_sources ?? null,
    campaign: sanitizeCampaignCompletion(pipeline?.runtime?.campaign),
    research: research ? { jobs: research.jobs, recentResults: research.recent_results || [], owners: research.owners || [] } : null,
    scope: 'Local engine coverage; not a complete live CRM or verified target market. Research completion is not outreach completion.',
  }
}
