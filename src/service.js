// Workflow service: the glue between data (models), scoring, and personas.
// Keeps models.js a pure data layer and avoids import cycles with research.
import * as db from './models.js';
import { scoreAccount, bandFor, BANDS } from './scoring.js';
import { classifyPersona, pickFirstContact, buildTeamMap } from './personas.js';
import { sequenceDisposition } from './exporter.js';
import { ROOT } from './config.js';
import {
  buildRelationshipIntel,
  discoverRelationshipFiles,
  loadBrainPeople,
  summarizeRelationships,
} from './relationship.js';
import { listIntroPaths } from './network.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const WHY_NOW_ORDER = [
  'outage', 'new_to_role', 'infra_scaling', 'ai_initiative', 'eval', 'filing_quote',
  'pagerduty_detected', 'status_page', 'incident_stack', 'warm_account',
  'source_work_today', 'source_priority', 'historical_booked_meeting',
  'prior_thread_ready_task', 'sf_warm_task', 'sales_accepted', 'call_ready',
  'apollo_presence', 'amplemarket_presence',
];
const ACCOUNT_RESEARCH_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const PLACEHOLDER_ONLY = /^(unknown|needs research|run research|no research yet|none|n\/a|—|-)?$/i;

function placeholderText(value) {
  const s = String(value || '').replace(/\s+/g, ' ').trim();
  if (PLACEHOLDER_ONLY.test(s)) return true;
  return /no public data found|placeholder|sample only|template only/i.test(s);
}

export function accountResearchStatus(bundle, { now = new Date() } = {}) {
  const brief = bundle.latestAccountBrief || null;
  const reasons = [];
  if (!brief) {
    reasons.push('missing');
  } else {
    if (brief.generated_by === 'template') reasons.push('templated');
    const created = Date.parse(brief.created_at || '');
    if (created && Number(now) - created > ACCOUNT_RESEARCH_STALE_MS) reasons.push('stale');

    const textFields = [
      brief.company_overview,
      brief.incident_stack,
      brief.why_care,
      brief.outbound_angle,
      brief.call_prep_notes,
    ];
    const meaningfulTextCount = textFields.filter((v) => !placeholderText(v)).length;
    const evidenceCount =
      (brief.sources || []).length +
      (brief.recent_signals || []).length +
      (brief.relevant_people || []).length +
      (bundle.signals || []).filter((s) => s.kind !== 'missing_data').length +
      (bundle.tech || []).length +
      (bundle.quotes || []).length +
      (bundle.statusPage?.url ? 1 : 0);
    if (!evidenceCount && meaningfulTextCount < 2) reasons.push('placeholder');
  }
  return {
    hasRealResearch: reasons.length === 0,
    needsResearch: reasons.length > 0,
    reasons,
    latestAccountBriefId: brief?.id || null,
    generatedBy: brief?.generated_by || '',
    refreshedAt: brief?.created_at || '',
  };
}

// Classify a contact's persona from its title, then dedupe-insert it.
export function classifyAndAddContact(accountId, c) {
  const p = classifyPersona(c.title);
  const confidence = c.confidence ?? (p.matched ? Math.max(40, p.relevance) : 30);
  return db.upsertContact(accountId, {
    ...c,
    persona_level: c.persona_level || p.level,
    persona_role: c.persona_role || p.role,
    confidence,
  });
}

// Recompute score + band from everything currently known, persist, refresh the
// next-best-action, and keep workflow status coherent with the data.
export function rescoreAccount(id) {
  const bundle = db.getAccountBundle(id);
  if (!bundle) return null;
  const { score, band, reasons } = scoreAccount(bundle);

  const patch = { score, band, score_reasons: reasons, next_action: computeNextAction(bundle, band) };

  // Keep workflow status sane without overriding deliberate operator states.
  const a = bundle.account;
  if (a.rootly_customer === 'yes') {
    if (a.status !== 'already_worked') patch.status = 'blocked';
  } else if (a.status === 'blocked') {
    patch.status = 'research_needed'; // un-block if data changed
  }
  return db.updateAccount(id, patch);
}

export function rescoreAll() {
  const ids = db.listAccounts().map((a) => a.id);
  ids.forEach(rescoreAccount);
  return { rescored: ids.length };
}

// Short, operator-friendly "do this next" string. Never invents facts.
export function computeNextAction(bundle, band = bundle.account.band) {
  const a = bundle.account;
  if (a.rootly_customer === 'yes') return 'Already a customer — skip / hand to CS';

  const contacts = bundle.contacts || [];
  const first = pickFirstContact(contacts);
  const reachable = contacts.filter((c) => c.email || c.phone);

  if (!contacts.length) return 'Find contacts (provider/import) — no people mapped yet';
  if (!reachable.length) return `Enrich contact data for ${first ? first.name : 'mapped people'} (no email/phone)`;

  if (a.status === 'ready_to_call') {
    const who = first ? `${first.name}${first.persona_role ? ' (' + first.persona_role + ')' : ''}` : 'top contact';
    return `Call today: ${who}`;
  }

  if (band === 'work_today') {
    const who = first ? `${first.name}${first.persona_role ? ' (' + first.persona_role + ')' : ''}` : 'top contact';
    return `Work today: sequence/call ${who}`;
  }
  if (band === 'sequence_week') return `Sequence ${first ? first.name : 'top contact'} this week`;
  if (band === 'blocked') return 'Blocked — do not work';

  // research_more / low
  const gaps = missingResearch(bundle);
  if (gaps.length) return `Research more: ${gaps.slice(0, 2).join(', ')}`;
  return 'Review and decide';
}

// What is still missing for a confident decision. Drives the "Missing data" rail.
export function missingResearch(bundle) {
  const a = bundle.account;
  const gaps = [];
  if (a.pagerduty_customer === 'unknown') gaps.push('PagerDuty status unknown');
  if (a.rootly_customer === 'unknown') gaps.push('Customer status unverified');
  if (!a.incident_stack && (bundle.tech || []).length === 0) gaps.push('No incident stack');
  if (!a.status_page_url) gaps.push('No status page found');
  if (!(bundle.contacts || []).length) gaps.push('No contacts mapped');
  if (!(bundle.quotes || []).length) gaps.push('No public quote');
  return gaps;
}

// Operator actions.
export function approveForSequencing(id) {
  rescoreAccount(id);
  return db.updateAccount(id, { status: 'ready_to_sequence' });
}
export function markReadyToCall(id) { return db.updateAccount(id, { status: 'ready_to_call' }); }
export function markAlreadyWorked(id) { return db.updateAccount(id, { status: 'already_worked' }); }
export function setStatus(id, status) { return db.updateAccount(id, { status }); }

// Compact card for the homepage / accounts table. Adds first contact, a short
// human reason, and band presentation. One extra contacts query per account —
// fine for a single-operator local tool.
export function bestWhyNow(signals = [], account = {}) {
  for (const kind of WHY_NOW_ORDER) {
    const s = signals.find((x) => x.kind === kind);
    if (s) return s.label + (s.detail ? ` — ${s.detail}` : '');
  }
  if (account.pagerduty_customer === 'yes') return 'PagerDuty detected';
  return 'Needs research';
}

function exportSummary(latest = {}) {
  const one = (target) => latest[target]
    ? { exported: true, at: latest[target].created_at, contactCount: latest[target].contact_count, file: latest[target].file_path || '' }
    : { exported: false, at: '', contactCount: 0, file: '' };
  return { apollo: one('apollo'), amplemarket: one('amplemarket') };
}

export function accountCard(account, latestExports = {}) {
  const contacts = db.listContacts(account.id);
  const signals = db.listSignals(account.id);
  const bundle = {
    account,
    contacts,
    signals,
    tech: db.listTech(account.id),
    quotes: db.listQuotes(account.id),
    relationshipEdges: db.listRelationshipEdges(account.id),
    relationshipActivities: db.listRelationshipActivities(account.id),
    artifacts: db.listAccountArtifacts(account.id),
    introPaths: listIntroPaths(account.id),
  };
  const relationshipIntel = buildRelationshipIntel({ account, bundle, brainPeople: [], files: [] });
  const first = pickFirstContact(contacts);
  const positives = (account.score_reasons || []).filter((r) => !/\(-/.test(r));
  const reason = positives.slice(0, 3).join(' · ') || 'Needs research';
  const gaps = missingResearch(bundle);
  return {
    id: account.id,
    name: account.name,
    domain: account.domain,
    website: account.website,
    score: account.score,
    band: account.band,
    bandLabel: BANDS[account.band]?.label || account.band,
    color: BANDS[account.band]?.color || 'gray',
    status: account.status,
    pagerduty_customer: account.pagerduty_customer,
    rootly_customer: account.rootly_customer,
    incident_stack: account.incident_stack || '',
    next_action: account.next_action || '',
    reason,
    whyNow: bestWhyNow(signals, account),
    gapCount: gaps.length,
    gaps: gaps.slice(0, 4),
    needsVerification: account.rootly_customer === 'unknown' || account.pagerduty_customer === 'unknown',
    exportStatus: exportSummary(latestExports),
    contactCount: contacts.length,
    knownAccount: relationshipIntel.knownAccount,
    relationshipScore: relationshipIntel.relationshipScore,
    warmIntroLevel: relationshipIntel.warmIntroLevel,
    relationshipBadges: relationshipIntel.scoreReasons.slice(0, 2),
    firstContact: first ? { id: first.id, name: first.name, title: first.title, persona_level: first.persona_level, persona_role: first.persona_role } : null,
  };
}

export function listCards(filter = {}) {
  const latest = db.latestExportsByAccount();
  return db.listAccounts(filter).map((a) => accountCard(a, latest.get(a.id) || {}));
}

function outreachBucket(account) {
  const notes = String(account.notes || '');
  const m = notes.match(/(?:Outreach bucket|Bucket):\s*([^\n]+)/i);
  return m ? m[1].trim() : '';
}

function targetPersonaFor(bucket = '') {
  if (/incident|cyber|security/i.test(bucket)) return 'SRE / Platform / Security Eng leader';
  if (/developer|cloud|data/i.test(bucket)) return 'Platform / Infra / Data leader';
  if (/fintech|crypto|payments/i.test(bucket)) return 'Engineering / Reliability leader';
  if (/consumer|marketplace|gaming/i.test(bucket)) return 'Platform / LiveOps / Eng leader';
  if (/enterprise|operations/i.test(bucket)) return 'Ops / Platform / Eng leader';
  return 'Engineering / Platform leader';
}

function signalWeight(s = {}) {
  const text = `${s.kind} ${s.label} ${s.detail}`.toLowerCase();
  if (/priority 1|p1|source_priority/.test(text)) return 100;
  if (/recently funded|recent funding|funding|series|raised|investment/.test(text)) return 99;
  if (/splash_logo|splash logo/.test(text)) return 98;
  if (/firehydrant|pagerduty|incident|status|outage/.test(text)) return 88;
  if (/new_to_role|hiring|funding|new project|platform|ai|infra/.test(text)) return 76;
  if (/planned outreach|bucket|source_work_today/.test(text)) return 62;
  return Number(s.confidence || 0);
}

function hasFundingSignal(signals = []) {
  return signals.some((s) => /funding|series|raised|investment/i.test(`${s.kind} ${s.label} ${s.detail}`));
}

function hasSplashSignal(signals = []) {
  return signals.some((s) => /splash_logo|splash logo/i.test(`${s.kind} ${s.label} ${s.detail}`));
}

function jjLane(signals = []) {
  if (hasFundingSignal(signals)) return 'Recently funded';
  if (hasSplashSignal(signals)) return 'Splash logo';
  return 'Build thesis';
}

function jjLaneRank(lane) {
  return lane === 'Recently funded' ? 3 : lane === 'Splash logo' ? 2 : 1;
}

export function plannedOutreachView() {
  const cards = listCards({});
  return cards
    .filter((c) => {
      const bundle = db.getAccountBundle(c.id);
      return c.band !== 'blocked' && (
        (bundle.signals || []).some((s) => s.kind === 'planned_outreach') ||
        /Outreach bucket:/i.test(bundle.account.notes || '')
      );
    })
    .map((c) => {
      const bundle = db.getAccountBundle(c.id);
      const allSignals = bundle.signals || [];
      const signals = allSignals
        .filter((s) => s.kind !== 'missing_data')
        .sort((a, b) => signalWeight(b) - signalWeight(a))
        .slice(0, 6);
      const bucket = outreachBucket(bundle.account);
      const lane = jjLane(allSignals);
      return {
        id: c.id,
        account: c.name,
        domain: c.domain || '',
        bucket,
        jjLane: lane,
        jjLaneRank: jjLaneRank(lane),
        priority: signals.some((s) => /priority 1|p1/i.test(`${s.label} ${s.detail}`)) ? 'P1' : '',
        score: c.score,
        status: c.status,
        targetName: c.firstContact?.name || '',
        targetTitle: c.firstContact?.title || c.firstContact?.persona_role || targetPersonaFor(bucket),
        targetKnown: Boolean(c.firstContact?.name),
        signals: signals.map((s) => ({
          kind: s.kind,
          label: s.label,
          detail: s.detail || '',
          source: s.source || '',
          confidence: s.confidence || 0,
          weight: signalWeight(s),
        })),
        signalSort: Math.max(0, ...signals.map(signalWeight)),
        nextAction: c.firstContact?.name ? c.next_action : `Find target: ${targetPersonaFor(bucket)}`,
      };
    })
    .sort((a, b) => b.jjLaneRank - a.jjLaneRank || (b.priority === 'P1') - (a.priority === 'P1') || b.score - a.score || b.signalSort - a.signalSort || a.account.localeCompare(b.account));
}

function relationshipRoots() {
  if (process.env.RELATIONSHIP_FILE_ROOTS) {
    return process.env.RELATIONSHIP_FILE_ROOTS
      .split(/[,:]/)
      .map((root) => root.trim())
      .filter(Boolean);
  }
  return [
    path.join(os.homedir(), 'Documents', 'Daily Targets', 'rootly_signal_engine_v2'),
    path.join(os.homedir(), 'Documents', 'Daily Targets', 'daily_account_briefs'),
    path.join(os.homedir(), 'Documents', 'Daily Targets', 'alex_email_drafts'),
    path.join(os.homedir(), '.openclaw', 'workspace', 'rootly_pd_targets'),
    path.join(os.homedir(), '.openclaw', 'workspace', 'rootly_gtm', 'signal_outbound_workflow'),
    path.join(ROOT, 'data', 'exports'),
  ];
}

function relationshipSourceContext(accounts, overrides = {}) {
  const brainFile = process.env.RELATIONSHIP_BRAIN_FILE || undefined;
  const brainPeople = overrides.brainPeople || loadBrainPeople(brainFile);
  const files = overrides.files || discoverRelationshipFiles({
    roots: relationshipRoots(),
    accounts,
    limit: 500,
  });
  return { brainPeople, files };
}

export function relationshipSummaryView({ limit = 200, ...overrides } = {}) {
  const accounts = db.listAccounts().slice(0, Math.max(1, Math.min(500, Number(limit || 200))));
  const sources = relationshipSourceContext(accounts, overrides);
  return summarizeRelationships({
    accounts,
    ...sources,
    bundleForAccount: (id) => {
      const bundle = db.getAccountBundle(id);
      if (bundle) bundle.introPaths = listIntroPaths(id);
      return bundle;
    },
  });
}

// Enriched detail bundle for the API: adds team map, first contact, gaps.
export function detailView(id, relationshipOverrides = {}) {
  const bundle = db.getAccountBundle(id);
  if (!bundle) return null;
  bundle.introPaths = listIntroPaths(id);
  const firstContact = pickFirstContact(bundle.contacts);
  const firstCallNote = firstContact
    ? bundle.callNotes.find((n) => n.contact_id === firstContact.id) || null
    : bundle.callNotes.find((n) => !n.contact_id) || null;
  const latestResearchBrief = firstContact
    ? bundle.researchBriefs.find((b) => b.contact_id === firstContact.id) || bundle.researchBriefs[0] || null
    : bundle.researchBriefs[0] || null;
  return {
    ...bundle,
    teamMap: buildTeamMap(bundle.contacts),
    firstContact,
    firstCallNote,
    latestResearchBrief,
    accountResearch: accountResearchStatus(bundle),
    whyNow: bestWhyNow(bundle.signals, bundle.account),
    missing: missingResearch(bundle),
    exportStatus: exportSummary(bundle.latestExports),
    relationshipIntel: buildRelationshipIntel({
      account: bundle.account,
      bundle,
      ...relationshipSourceContext([bundle.account], relationshipOverrides),
    }),
  };
}

function trustFlags(bundle) {
  const a = bundle.account;
  return {
    rootly: a.rootly_customer === 'unknown' ? 'verify before sequencing' : a.rootly_customer,
    pagerduty: a.pagerduty_customer === 'unknown' ? 'unknown' : a.pagerduty_customer,
    incidentStack: a.incident_stack || (bundle.tech || []).map((t) => t.tool).join(', ') || 'unknown',
    sequence: sequenceDisposition(a, bundle.signals || []),
  };
}

export function closeoutView() {
  const cards = listCards({});
  const top = cards.filter((c) => c.band !== 'blocked').slice(0, 20).map((c) => {
    const bundle = db.getAccountBundle(c.id);
    return {
      id: c.id,
      account: c.name,
      domain: c.domain,
      score: c.score,
      band: c.band,
      firstContact: c.firstContact,
      nextAction: c.next_action,
      whyNow: c.whyNow,
      gaps: c.gaps,
      trust: trustFlags(bundle),
      exportStatus: c.exportStatus,
    };
  });
  const needsCustomerCheck = top.filter((x) => x.trust.rootly === 'verify before sequencing');
  const needsPagerDuty = top.filter((x) => x.trust.pagerduty === 'unknown');
  const needsStack = top.filter((x) => x.trust.incidentStack === 'unknown');
  const activeSequence = top.filter((x) => /active sequence|review active sequence/i.test(x.trust.sequence));
  const notExported = top.filter((x) => !x.exportStatus.apollo.exported || !x.exportStatus.amplemarket.exported);
  return {
    generatedAt: new Date().toISOString(),
    stats: db.stats(),
    top,
    criticalReview: [
      `${needsCustomerCheck.length} of top ${top.length} still need customer/prospect verification before sequencing.`,
      `${needsPagerDuty.length} of top ${top.length} still have unknown PagerDuty status.`,
      `${needsStack.length} of top ${top.length} still have unknown incident stack.`,
      `${activeSequence.length} of top ${top.length} already show Apollo/Amplemarket sequence activity; call/review before duplicate enrollment.`,
      `${notExported.length} of top ${top.length} are not exported to both Apollo and Amplemarket.`,
    ],
    pendingTasks: [
      ...needsCustomerCheck.slice(0, 8).map((x) => `Verify customer/prospect status: ${x.account}`),
      ...needsPagerDuty.slice(0, 8).map((x) => `Research PagerDuty/incident stack: ${x.account}`),
      ...activeSequence.slice(0, 8).map((x) => `Review active sequence before adding duplicate: ${x.account}`),
    ],
  };
}

function normalizeFileDateKey(name = '') {
  const dated = String(name).match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (dated) return dated[1];
  return String(name);
}

function findLatestMatchingFile(dir, pattern) {
  if (!dir || !pattern || !fs.existsSync(dir)) return '';
  const files = fs.readdirSync(dir)
    .filter((name) => pattern.test(name))
    .sort((a, b) => normalizeFileDateKey(a).localeCompare(normalizeFileDateKey(b)));
  return files.at(-1) || '';
}

function extractMarkdownSection(markdown, heading) {
  const lines = String(markdown || '').split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return [];
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^##\s+/.test(line)) break;
    out.push(line);
  }
  return out;
}

function parseRootlyList(lines = []) {
  return lines
    .map((line) => line.trim())
    .filter((line) => /^- /.test(line))
    .map((line) => line.replace(/^- /, '').trim());
}

function parseRootlyShortWindow(lines = []) {
  const sendNow = [];
  const titleCheck = [];
  let lane = 'sendNow';
  for (const line of lines) {
    const trimmed = String(line || '').trim();
    if (!trimmed.startsWith('- ')) continue;
    const value = trimmed.replace(/^- /, '').trim();
    if (/^Then title-check/i.test(value)) {
      lane = 'titleCheck';
      continue;
    }
    if (lane === 'titleCheck') titleCheck.push(value);
    else sendNow.push(value);
  }
  return { sendNow, titleCheck };
}

function parseRootlyCommands(lines = []) {
  const commands = [];
  for (let i = 0; i < lines.length; i++) {
    const labelLine = lines[i].trim();
    if (!labelLine.startsWith('- ')) continue;
    const label = labelLine.replace(/^- /, '').replace(/:$/, '').trim();
    const commandLine = String(lines[i + 1] || '').trim();
    const match = commandLine.match(/^`(.+)`$/);
    if (!match) continue;
    commands.push({ label, command: match[1] });
  }
  return commands;
}

function parseRootlySummary(lines = []) {
  const summary = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('- ')) continue;
    const sep = trimmed.indexOf(': ');
    if (sep === -1) continue;
    const key = trimmed.slice(2, sep).trim();
    const value = trimmed.slice(sep + 2).trim();
    summary[key] = value;
  }
  return summary;
}

function parseRootlySummaryValues(lines = [], wantedKey = '') {
  const values = [];
  for (const line of lines) {
    const trimmed = String(line || '').trim();
    if (!trimmed.startsWith('- ')) continue;
    const sep = trimmed.indexOf(': ');
    if (sep === -1) continue;
    const key = trimmed.slice(2, sep).trim();
    if (key !== wantedKey) continue;
    values.push(trimmed.slice(sep + 2).trim());
  }
  return values;
}

function parseRootlyChecks(lines = []) {
  const checks = {};
  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(/^- \[(OK|BLOCKED)\] (.+?): (.+)$/);
    if (!match) continue;
    checks[match[2].trim()] = {
      ok: match[1] === 'OK',
      detail: match[3].trim(),
    };
  }
  return checks;
}

function parseNumberedSteps(lines = []) {
  return lines
    .map((line) => String(line || '').trim())
    .filter((line) => /^\d+\.\s+/.test(line));
}

function parseWave2BlockedRows(lines = []) {
  const blockedRows = [];
  let current = null;
  for (const line of lines) {
    const trimmed = String(line || '').trim();
    const heading = trimmed.match(/^###\s+(.+)$/);
    if (heading) {
      if (current) blockedRows.push(current);
      current = {
        label: heading[1].trim(),
        reasons: [],
        company: '',
        titleTarget: '',
        currentLinkedinUrl: '',
        suggestedSearch: '',
        googleLink: '',
        isHeld: false,
      };
      continue;
    }
    if (!current) continue;
    if (!/^- /.test(trimmed)) continue;
    const detail = trimmed.replace(/^- /, '').trim();
    if (/^Company:/i.test(detail)) {
      current.company = detail.replace(/^Company:\s*/i, '').trim();
      continue;
    }
    if (/^Title target:/i.test(detail)) {
      current.titleTarget = detail.replace(/^Title target:\s*/i, '').trim();
      continue;
    }
    if (/^Current LinkedIn URL:/i.test(detail)) {
      current.currentLinkedinUrl = detail.replace(/^Current LinkedIn URL:\s*/i, '').trim().replace(/^`|`$/g, '');
      continue;
    }
    if (/^Suggested search:/i.test(detail)) {
      current.suggestedSearch = detail.replace(/^Suggested search:\s*/i, '').trim().replace(/^`|`$/g, '');
      continue;
    }
    if (/^Google link:/i.test(detail)) {
      current.googleLink = detail.replace(/^Google link:\s*/i, '').trim().replace(/^<|>$/g, '');
      continue;
    }
    if (/held|replace/i.test(detail)) {
      current.isHeld = true;
    }
    current.reasons.push(detail);
  }
  if (current) blockedRows.push(current);
  return blockedRows;
}

function parseWave2LookupRows(lines = []) {
  const lookupRows = [];
  for (const line of lines) {
    const trimmed = String(line || '').trim();
    if (!trimmed.startsWith('|')) continue;
    if (/^\|\s*-+/.test(trimmed)) continue;
    const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 7) continue;
    if (/^Order$/i.test(cells[0])) continue;
    const [order, company, name, titleTarget, linkedinUrl, apolloSearchQuery, notes] = cells;
    const normalizedLinkedin = linkedinUrl === '_(blank)_' ? '' : linkedinUrl;
    const needsApolloId = !/already has apollo id|apollo id ready|has apollo id/i.test(notes);
    lookupRows.push({
      order,
      company,
      name,
      titleTarget,
      linkedinUrl: normalizedLinkedin,
      apolloSearchQuery,
      notes,
      needsApolloId,
      isHeld: !normalizedLinkedin || /held|replace|unfillable|no public evidence/i.test(notes),
    });
  }
  return lookupRows;
}

function rootlyOperatorStateDir() {
  return process.env.ROOTLY_OPERATOR_STATE_DIR
    || path.join(os.homedir(), 'hermes-workspace', 'state');
}

function rootlyOperatorOpportunitiesDir() {
  return path.join(rootlyOperatorStateDir(), 'opportunities');
}

function hermesWorkspaceDir() {
  return path.join(os.homedir(), 'hermes-workspace');
}

function rootlyApolloUnblockWrapperPath() {
  return path.join(hermesWorkspaceDir(), 'automation', 'rootly_apollo_unblock_and_next3.py');
}

function firstFencedCodeBlock(markdown = '') {
  const match = String(markdown || '').match(/```(?:\w+)?\n([\s\S]*?)```/);
  return match?.[1]?.trim() || '';
}

function fencedCodeBlocks(markdown = '') {
  return Array.from(String(markdown || '').matchAll(/```(?:\w+)?\n([\s\S]*?)```/g))
    .map((match) => match?.[1]?.trim())
    .filter(Boolean);
}

function firstParagraph(lines = []) {
  const paragraph = [];
  for (const rawLine of lines) {
    const line = String(rawLine || '').trim();
    if (!line) {
      if (paragraph.length) break;
      continue;
    }
    if (line === '---' || line.startsWith('```')) break;
    if (/^[*-]\s/.test(line)) break;
    paragraph.push(line);
  }
  return paragraph.join(' ').trim();
}

function firstPlainUrl(lines = []) {
  for (const rawLine of lines) {
    const line = String(rawLine || '').trim();
    if (!line || line.startsWith('```')) continue;
    const match = line.match(/https?:\/\/\S+/);
    if (match) return match[0].replace(/[)>.,]+$/g, '');
  }
  return '';
}

function firstInlineCode(lines = [], predicate = null) {
  for (const rawLine of lines) {
    const line = String(rawLine || '');
    for (const match of line.matchAll(/`([^`\n]+)`/g)) {
      const value = String(match[1] || '').trim();
      if (!value) continue;
      if (!predicate || predicate(value)) return value;
    }
  }
  return '';
}

function parseOperatorNote(markdown = '', sections = []) {
  const title = String(markdown || '').match(/^#\s+(.+)$/m)?.[1]?.trim() || '';
  const parsedSections = {};
  for (const heading of sections) {
    const rawBodyLines = extractMarkdownSection(markdown, heading);
    const bodyLines = rawBodyLines
      .map((line) => String(line || '').trim())
      .filter(Boolean);
    parsedSections[heading] = {
      lines: bodyLines,
      bullets: parseRootlyList(bodyLines),
      codeBlock: firstFencedCodeBlock(bodyLines.join('\n')),
      codeBlocks: fencedCodeBlocks(bodyLines.join('\n')),
      paragraph: firstParagraph(rawBodyLines),
      text: bodyLines.join(' ').trim(),
    };
  }
  return { title, sections: parsedSections };
}

function noteBulletsFromAnySection(note, headings = []) {
  return headings.flatMap((heading) => note?.sections?.[heading]?.bullets || []);
}

function parseWave2NextFiveMinutePacket(markdown = '') {
  if (!String(markdown || '').trim()) return null;
  return {
    currentBlocker: String(markdown || '').match(/\*\*Current blocker:\*\*\s*(.+)$/m)?.[1]?.trim() || '',
    hardGate: String(markdown || '').match(/\*\*Hard gate:\*\*\s*(.+)$/m)?.[1]?.trim() || '',
    fillCommand: firstFencedCodeBlock(extractMarkdownSection(markdown, '## Fill Command').join('\n')),
    verifyCommand: firstFencedCodeBlock(extractMarkdownSection(markdown, '## Verify After Fill').join('\n')),
    exactNextAction: parseNumberedSteps(extractMarkdownSection(markdown, '## Exact Next Action')),
  };
}

function parseFirstCodeBlockUnderHeading(markdown = '', heading = '') {
  return firstFencedCodeBlock(extractMarkdownSection(markdown, heading).join('\n'));
}

function parseFirstCodeBlockAfterLabel(markdown = '', label = '') {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(markdown || '').match(new RegExp(`${escaped}\\s*\\n\\s*\\n\`\`\`(?:\\w+)?\\n([\\s\\S]*?)\`\`\``, 'm'));
  return match?.[1]?.trim() || '';
}

function parseRootlyNextFifteenCard(markdown = '') {
  if (!String(markdown || '').trim()) return null;
  const bestMoveHeading = '## Single best move if Destry has 15 minutes';
  const bestMoveLines = extractMarkdownSection(markdown, bestMoveHeading);
  const bestMoveText = firstParagraph(bestMoveLines);
  const whyLine = bestMoveLines
    .map((line) => String(line || '').trim())
    .find((line) => /^Why:/i.test(line));
  const liveActionPath = String(markdown || '').match(/rootly-live-action-queue[^\s`]*\.md/i)?.[0] || '';
  return {
    title: String(markdown || '').match(/^#\s+(.+)$/m)?.[1]?.trim() || '',
    status: String(markdown || '').match(/^Status:\s*(.+)$/m)?.[1]?.trim() || '',
    gateCheckCommand: parseFirstCodeBlockUnderHeading(markdown, '## Source checks'),
    bestMoveText,
    why: whyLine ? whyLine.replace(/^Why:\s*/i, '').trim() : '',
    pasteText: parseFirstCodeBlockAfterLabel(markdown, 'Copy/paste:'),
    bookingLinkCommand: parseFirstCodeBlockUnderHeading(markdown, '## If the real booking link is ready instead'),
    fallbackOptions: parseNumberedSteps(extractMarkdownSection(markdown, '## If David is not available')),
    boundary: firstParagraph(extractMarkdownSection(markdown, '## Boundary')),
    liveActionQueuePath: liveActionPath ? path.join(rootlyOperatorOpportunitiesDir(), path.basename(liveActionPath)) : '',
  };
}

function parseRootlyDavidSendNowCard(markdown = '') {
  if (!String(markdown || '').trim()) return null;
  const dryRunMatch = String(markdown || '').match(/Dry-run proof[^:\n]*:\s+```(?:\w+)?\n([\s\S]*?)```/m);
  return {
    threadUrl: firstPlainUrl(extractMarkdownSection(markdown, '## Open the exact thread')),
    prepCommand: parseFirstCodeBlockUnderHeading(markdown, '## One-command local prep'),
    pasteText: parseFirstCodeBlockUnderHeading(markdown, '## Paste exactly this'),
    dryRunCommand: dryRunMatch?.[1]?.trim() || '',
  };
}

function ensureRootlyFallbackOption(baseOptions = [], predicate, optionText) {
  if (!optionText) return baseOptions;
  if (baseOptions.some((item) => predicate(String(item || '')))) return baseOptions;
  return [...baseOptions, optionText];
}

function deriveWave2CurrentBlocker(summary = {}) {
  const totalRows = String(summary['Total rows'] || '').trim();
  const readyRows = String(summary['Ready rows'] || '').trim();
  const linkedinUrlsComplete = String(summary['LinkedIn URLs complete'] || '').trim();
  const apolloIdsComplete = String(summary['Apollo IDs complete'] || '').trim();
  const rowsToHoldOrReplace = String(summary['Rows to hold or replace'] || '').trim();
  if (!totalRows && !readyRows && !linkedinUrlsComplete && !apolloIdsComplete) return '';

  const parts = [];
  if (readyRows || totalRows) parts.push(`${readyRows || '0'}/${totalRows || '0'} rows ready.`);
  if (linkedinUrlsComplete) parts.push(`${linkedinUrlsComplete} LinkedIn URLs filled.`);
  if (apolloIdsComplete) parts.push(`${apolloIdsComplete} Apollo Person IDs filled.`);
  if (rowsToHoldOrReplace && rowsToHoldOrReplace !== '0') {
    const rowLabel = rowsToHoldOrReplace === '1' ? 'row' : 'rows';
    parts.push(`${rowsToHoldOrReplace} ${rowLabel} need hold/replace.`);
  }
  return parts.join(' ');
}

function leadingCount(value = '') {
  const match = String(value || '').trim().match(/^(\d+)/);
  return match ? Number(match[1]) : 0;
}

function remainingFromFraction(value = '') {
  const match = String(value || '').trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) return 0;
  const complete = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(complete) || !Number.isFinite(total) || total < complete) return 0;
  return total - complete;
}

function deriveWave2LiveNextSteps(summary = {}, {
  fillCommand = '',
  verifyCommand = '',
  hardGate = '',
} = {}) {
  const steps = ['1. Open `rootly_pd_wave2_apollo_send_prep_latest.csv`.'];
  const missingApolloIds = leadingCount(summary['Fillable rows missing Apollo IDs'] || summary['Rows missing Apollo IDs'])
    || remainingFromFraction(summary['Apollo IDs complete']);
  const missingLinkedinUrls = leadingCount(summary['Rows missing LinkedIn URLs'])
    || remainingFromFraction(summary['LinkedIn URLs complete']);
  const heldRows = leadingCount(summary['Rows to hold or replace']);

  if (missingApolloIds > 0 && missingLinkedinUrls > 0) {
    steps.push(`2. Fill the ${missingApolloIds} missing Apollo Person IDs and fix the ${missingLinkedinUrls} missing LinkedIn URL${missingLinkedinUrls === 1 ? '' : 's'}.`);
  } else if (missingApolloIds > 0) {
    steps.push(`2. Fill the ${missingApolloIds} missing Apollo Person ID${missingApolloIds === 1 ? '' : 's'}.`);
  } else if (missingLinkedinUrls > 0) {
    steps.push(`2. Fix the ${missingLinkedinUrls} missing LinkedIn URL${missingLinkedinUrls === 1 ? '' : 's'}.`);
  } else {
    steps.push('2. Confirm the prep rows still match the current lookup sheet before merging.');
  }

  if (heldRows > 0) {
    steps.push(`3. Decide on the ${heldRows} held/replacement row${heldRows === 1 ? '' : 's'}.`);
  }

  if (fillCommand) {
    steps.push(`${steps.length + 1}. Run fill-verify command above.`);
  }
  if (verifyCommand) {
    steps.push(`${steps.length + 1}. Run merge-preview command above.`);
  }
  if (hardGate) {
    steps.push(`${steps.length + 1}. Stop. Do not replace live queue until Wave 1 booking link is armed.`);
  }
  return steps;
}

function rootlyOperatorDir() {
  return process.env.ROOTLY_PD_TARGETS_DIR
    || path.join(os.homedir(), '.openclaw', 'workspace', 'rootly_pd_targets');
}

function fileUpdatedAt(filePath = '') {
  if (!filePath) return '';
  try {
    return fs.statSync(filePath).mtime.toISOString();
  } catch {
    return '';
  }
}

function newestExistingPath(paths = []) {
  const existing = paths
    .filter(Boolean)
    .filter((filePath) => fs.existsSync(filePath))
    .map((filePath) => ({ filePath, mtimeMs: fs.statSync(filePath).mtimeMs || 0 }));
  if (!existing.length) return '';
  existing.sort((a, b) => b.mtimeMs - a.mtimeMs || a.filePath.localeCompare(b.filePath));
  return existing[0].filePath;
}

function renumberNumberedSteps(items = []) {
  return items
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .map((item, index) => item.replace(/^\d+\.\s*/, `${index + 1}. `));
}

export function rootlyOperatorView() {
  const dir = rootlyOperatorDir();
  if (!fs.existsSync(dir)) {
    return {
      available: false,
      reason: `missing rootly target dir: ${dir}`,
      dir,
    };
  }

  const readinessName = fs.existsSync(path.join(dir, 'rootly_send_now_readiness_latest.md'))
    ? 'rootly_send_now_readiness_latest.md'
    : findLatestMatchingFile(dir, /^rootly_send_now_readiness_\d{4}-\d{2}-\d{2}T\d{4}Z\.md$/);
  if (!readinessName) {
    return {
      available: false,
      reason: 'no send-now readiness artifact found',
      dir,
    };
  }

  const readinessPath = path.join(dir, readinessName);
  const readiness = fs.readFileSync(readinessPath, 'utf8');
  const handoffName = findLatestMatchingFile(dir, /^rootly_pd_apollo_canonical_send_handoff_\d{4}-\d{2}-\d{2}\.md$/);
  const handoffPath = handoffName ? path.join(dir, handoffName) : '';
  const armCheckName = fs.existsSync(path.join(dir, 'rootly_apollo_send_window_readiness_latest.md'))
    ? 'rootly_apollo_send_window_readiness_latest.md'
    : findLatestMatchingFile(dir, /^rootly_apollo_send_window_readiness_\d{4}-\d{2}-\d{2}\.md$/);
  const armCheckPath = armCheckName ? path.join(dir, armCheckName) : '';
  const armCheck = armCheckPath ? fs.readFileSync(armCheckPath, 'utf8') : '';
  const wave2StatusName = fs.existsSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'))
    ? 'rootly_pd_wave2_packet_status_latest.md'
    : findLatestMatchingFile(dir, /^rootly_pd_wave2_packet_status_\d{4}-\d{2}-\d{2}\.md$/);
  const wave2StatusPath = wave2StatusName ? path.join(dir, wave2StatusName) : '';
  const wave2Status = wave2StatusPath ? fs.readFileSync(wave2StatusPath, 'utf8') : '';
  const wave2LookupName = fs.existsSync(path.join(dir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.md'))
    ? 'rootly_pd_wave2_apollo_lookup_sheet_latest.md'
    : findLatestMatchingFile(dir, /^rootly_pd_wave2_apollo_lookup_sheet_\d{4}-\d{2}-\d{2}\.md$/);
  const wave2LookupPath = wave2LookupName ? path.join(dir, wave2LookupName) : '';
  const wave2LookupCsvName = fs.existsSync(path.join(dir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.csv'))
    ? 'rootly_pd_wave2_apollo_lookup_sheet_latest.csv'
    : findLatestMatchingFile(dir, /^rootly_pd_wave2_apollo_lookup_sheet_\d{4}-\d{2}-\d{2}\.csv$/);
  const wave2LookupCsvPath = wave2LookupCsvName ? path.join(dir, wave2LookupCsvName) : '';
  const wave2FillSessionName = fs.existsSync(path.join(dir, 'rootly_wave2_fill_session_packet_latest.md'))
    ? 'rootly_wave2_fill_session_packet_latest.md'
    : (
      fs.existsSync(path.join(dir, 'rootly_pd_wave2_fill_session_packet_latest.md'))
        ? 'rootly_pd_wave2_fill_session_packet_latest.md'
        : findLatestMatchingFile(dir, /^(rootly|rootly_pd)_wave2_fill_session_packet_\d{4}-\d{2}-\d{2}\.md$/)
    );
  const wave2FillSessionPath = wave2FillSessionName ? path.join(dir, wave2FillSessionName) : '';
  const wave2FillGuideName = fs.existsSync(path.join(dir, 'rootly_pd_wave2_fill_guide_latest.md'))
    ? 'rootly_pd_wave2_fill_guide_latest.md'
    : findLatestMatchingFile(dir, /^rootly_pd_wave2_fill_guide_\d{4}-\d{2}-\d{2}\.md$/);
  const wave2FillGuidePath = wave2FillGuideName ? path.join(dir, wave2FillGuideName) : '';
  const wave2FillSessionOnePagerName = fs.existsSync(path.join(dir, 'rootly_pd_wave2_apollo_fill_session_one_pager_latest.md'))
    ? 'rootly_pd_wave2_apollo_fill_session_one_pager_latest.md'
    : findLatestMatchingFile(dir, /^rootly_pd_wave2_apollo_fill_session_one_pager_\d{4}-\d{2}-\d{2}\.md$/);
  const wave2FillSessionOnePagerPath = wave2FillSessionOnePagerName ? path.join(dir, wave2FillSessionOnePagerName) : '';
  const wave2MinimumFillPassName = fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest.md'))
    ? 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest.md'
    : (
      fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_LATEST.md'))
        ? 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_LATEST.md'
        : (
          fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest.md'))
            ? 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest.md'
            : findLatestMatchingFile(dir, /^ROOTLY_WAVE2_MINIMUM_FILL_PASS_\d{4}-\d{2}-\d{2}\.md$/)
        )
    );
  const wave2MinimumFillPassPath = wave2MinimumFillPassName ? path.join(dir, wave2MinimumFillPassName) : '';
  const wave2NextFiveMinuteName = fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_LATEST.md'))
    ? 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_LATEST.md'
    : (
      fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_latest.md'))
        ? 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_latest.md'
        : findLatestMatchingFile(dir, /^ROOTLY_WAVE2_NEXT_5_MIN_PACKET_\d{4}-\d{2}-\d{2}\.md$/)
    );
  const wave2NextFiveMinutePath = wave2NextFiveMinuteName ? path.join(dir, wave2NextFiveMinuteName) : '';
  const wave2NextFiveMinute = wave2NextFiveMinutePath ? fs.readFileSync(wave2NextFiveMinutePath, 'utf8') : '';
  const wave2PriorityFillName = fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_4_ID_FILL_SESSION_LATEST.md'))
    ? 'ROOTLY_WAVE2_4_ID_FILL_SESSION_LATEST.md'
    : (
      fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_4_ID_FILL_SESSION_latest.md'))
        ? 'ROOTLY_WAVE2_4_ID_FILL_SESSION_latest.md'
        : findLatestMatchingFile(dir, /^ROOTLY_WAVE2_4_ID_FILL_SESSION_\d{4}-\d{2}-\d{2}\.md$/)
    );
  const wave2PriorityFillPath = wave2PriorityFillName ? path.join(dir, wave2PriorityFillName) : '';
  const wave2LoginUnblockName = fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_latest.md'))
    ? 'ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_latest.md'
    : (
      fs.existsSync(path.join(dir, 'ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_LATEST.md'))
        ? 'ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_LATEST.md'
        : findLatestMatchingFile(dir, /^ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_\d{4}-\d{2}-\d{2}\.md$/)
    );
  const wave2LoginUnblockPath = wave2LoginUnblockName ? path.join(dir, wave2LoginUnblockName) : '';
  const wave2LoginUnblock = wave2LoginUnblockPath ? fs.readFileSync(wave2LoginUnblockPath, 'utf8') : '';
  const wave2Lookup = wave2LookupPath ? fs.readFileSync(wave2LookupPath, 'utf8') : '';
  const unblockPacketName = fs.existsSync(path.join(dir, 'ROOTLY_APOLLO_UNBLOCK_NOW_latest.md'))
    ? 'ROOTLY_APOLLO_UNBLOCK_NOW_latest.md'
    : (
      fs.existsSync(path.join(dir, 'ROOTLY_APOLLO_UNBLOCK_NOW_LATEST.md'))
        ? 'ROOTLY_APOLLO_UNBLOCK_NOW_LATEST.md'
        : findLatestMatchingFile(dir, /^ROOTLY_APOLLO_UNBLOCK_NOW_\d{4}-\d{2}-\d{2}\.md$/)
    );
  const unblockPacketPath = unblockPacketName ? path.join(dir, unblockPacketName) : '';
  const unblockPacket = unblockPacketPath ? parseOperatorNote(
    fs.readFileSync(unblockPacketPath, 'utf8'),
    ['## The Only Blocker', '## Step 1: Arm the booking link (~2 min)', '## Step 2: Provider readiness check (~2 min)'],
  ) : null;
  const stateDir = rootlyOperatorStateDir();
  const datedBookingOperatorNoteName = findLatestMatchingFile(stateDir, /^ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_\d{4}-\d{2}-\d{2}\.md$/);
  const bookingOperatorNotePath = newestExistingPath([
    path.join(stateDir, 'ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_LATEST.md'),
    path.join(stateDir, 'ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_latest.md'),
    datedBookingOperatorNoteName ? path.join(stateDir, datedBookingOperatorNoteName) : '',
    path.join(stateDir, 'rootly-apollo-unblock-now-operator-note.md'),
  ]);
  const bookingOperatorNote = bookingOperatorNotePath ? parseOperatorNote(
    fs.readFileSync(bookingOperatorNotePath, 'utf8'),
    [
      '## Blocker confirmed',
      '## Verified state',
      '## Exact unblock',
      '## The only unblock that matters',
      '## Verify succeeded',
      '## Verify',
      '## After arming',
    ],
  ) : null;
  const wave2OperatorNoteName = fs.existsSync(path.join(stateDir, 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_LATEST.md'))
    ? 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_LATEST.md'
    : (
      fs.existsSync(path.join(stateDir, 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest.md'))
        ? 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest.md'
        : (
          findLatestMatchingFile(stateDir, /^ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_\d{4}-\d{2}-\d{2}\.md$/)
          || (fs.existsSync(path.join(stateDir, 'rootly_wave2_fill_session_packet_latest.md'))
            ? 'rootly_wave2_fill_session_packet_latest.md'
            : '')
        )
    );
  const wave2OperatorNotePath = wave2OperatorNoteName ? path.join(stateDir, wave2OperatorNoteName) : '';
  const wave2OperatorNote = wave2OperatorNotePath ? parseOperatorNote(
    fs.readFileSync(wave2OperatorNotePath, 'utf8'),
    ['## Row status', '## Missing Apollo IDs', '## Already ready', '## After fill'],
  ) : null;

  const generatedAt = readiness.match(/Generated:\s*([0-9TZ:-]+)/)?.[1] || '';
  const readinessSummaryLines = extractMarkdownSection(readiness, '## Summary');
  const summary = parseRootlySummary(readinessSummaryLines);
  const artifactWarnings = parseRootlySummaryValues(readinessSummaryLines, 'Artifact warning');
  const shortWindow = parseRootlyShortWindow(extractMarkdownSection(readiness, '## Canonical short live window'));
  const operatorNotes = parseRootlyList(extractMarkdownSection(readiness, '## Operator note'));
  const commands = parseRootlyCommands(extractMarkdownSection(readiness, '## Copy/paste next commands'));
  const armCheckGeneratedAt = armCheck.match(/Generated:\s*([0-9TZ: -]+)/)?.[1] || '';
  const armCheckSummary = parseRootlySummary(extractMarkdownSection(armCheck, '## Summary'));
  const armChecks = parseRootlyChecks(extractMarkdownSection(armCheck, '## Checks'));
  const armCheckSteps = parseNumberedSteps(extractMarkdownSection(armCheck, '## Exact unblock step'));
  const bookingLinkCheck = armChecks['Booking link'] || null;
  const firstSend = operatorNotes.find((line) => /^Canonical short-window first send:/i.test(line))?.replace(/^Canonical short-window first send:\s*/i, '') || '';
  const rawFirstReady = operatorNotes.find((line) => /^Raw first ready row:/i.test(line))?.replace(/^Raw first ready row:\s*/i, '') || '';
  const titleCheckContext = operatorNotes.find((line) => /^Canonical short-window title context:/i.test(line))?.replace(/^Canonical short-window title context:\s*/i, '') || '';
  const wave2Summary = parseRootlySummary(wave2Status.split(/\r?\n/));
  const wave2NextStep = extractMarkdownSection(wave2Status, '## Next step')
    .map((line) => String(line || '').trim())
    .filter(Boolean)
    .join(' ');
  const wave2BlockedRows = parseWave2BlockedRows(extractMarkdownSection(wave2Status, '## Blocked rows'));
  const wave2FillableBlockedRows = wave2BlockedRows.filter((row) => !row.isHeld);
  const wave2HeldBlockedRows = wave2BlockedRows.filter((row) => row.isHeld);
  const wave2LookupRows = parseWave2LookupRows(wave2Lookup.split(/\r?\n/));
  const wave2FillableLookupRows = wave2LookupRows.filter((row) => !row.isHeld && row.needsApolloId);
  const wave2NextFiveMinutePacket = parseWave2NextFiveMinutePacket(wave2NextFiveMinute);
  const liveWave2CurrentBlocker = deriveWave2CurrentBlocker(wave2Summary);
  const packetWave2CurrentBlocker = wave2NextFiveMinutePacket?.currentBlocker || '';
  const wave2NextFiveMinutePacketDrifted = Boolean(
    liveWave2CurrentBlocker
      && packetWave2CurrentBlocker
      && liveWave2CurrentBlocker !== packetWave2CurrentBlocker,
  );
  const wave2LiveNextSteps = deriveWave2LiveNextSteps(wave2Summary, {
    fillCommand: wave2NextFiveMinutePacket?.fillCommand || '',
    verifyCommand: wave2NextFiveMinutePacket?.verifyCommand || '',
    hardGate: wave2NextFiveMinutePacket?.hardGate || '',
  });
  const wave2NextFiveMinuteSteps = wave2NextFiveMinutePacketDrifted || !(wave2NextFiveMinutePacket?.exactNextAction || []).length
    ? wave2LiveNextSteps
    : wave2NextFiveMinutePacket.exactNextAction;
  const wave2LoginAuthBlocked = /Apollo redirected to login|blocked by Apollo authentication|If still logged out|log into Apollo in the .*browser profile/i
    .test(wave2LoginUnblock);
  const wave2LoginNote = wave2LoginUnblockPath ? parseOperatorNote(
    wave2LoginUnblock,
    ['## Safe apply command after login', '## Verify after filling', '## If still logged out'],
  ) : null;
  const wave2LoginNextStep = wave2LoginUnblock
    ? extractMarkdownSection(wave2LoginUnblock, '## If still logged out')
      .map((line) => String(line || '').trim())
      .filter(Boolean)
      .join(' ')
    : '';
  const providerEnvReady = !/not ready|missing/i.test(summary['Provider env'] || '');
  const providerBridgeUp = /^yes$/i.test(summary['Provider probe bridge :8781 up'] || '');
  const providerBlocker = summary['Provider probe blocker'] || '';
  const bookingLinkArmed = bookingLinkCheck ? bookingLinkCheck.ok : null;
  const bookingLinkStatus = bookingLinkCheck?.detail || '';
  const bookingClipboardHelperCommand = `python3 ${rootlyApolloUnblockWrapperPath()} --clipboard`;
  const opportunitiesDir = rootlyOperatorOpportunitiesDir();
  const nextFifteenCardName = fs.existsSync(path.join(opportunitiesDir, 'rootly-next-15min-card-latest.md'))
    ? 'rootly-next-15min-card-latest.md'
    : findLatestMatchingFile(opportunitiesDir, /^rootly-next-15min-card.*\.md$/);
  const nextFifteenCardPath = nextFifteenCardName ? path.join(opportunitiesDir, nextFifteenCardName) : '';
  const nextFifteenCard = nextFifteenCardPath ? parseRootlyNextFifteenCard(fs.readFileSync(nextFifteenCardPath, 'utf8')) : null;
  const liveActionQueueName = fs.existsSync(path.join(opportunitiesDir, 'rootly-live-action-queue-latest.md'))
    ? 'rootly-live-action-queue-latest.md'
    : findLatestMatchingFile(opportunitiesDir, /^rootly-live-action-queue-.*\.md$/);
  const liveActionQueuePath = liveActionQueueName ? path.join(opportunitiesDir, liveActionQueueName) : (nextFifteenCard?.liveActionQueuePath || '');
  const bookingLinkLauncherPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-apollo-arm-booking-link.command'))
    ? path.join(opportunitiesDir, 'rootly-apollo-arm-booking-link.command')
    : '';
  const davidSendNowName = fs.existsSync(path.join(opportunitiesDir, 'rootly-david-murargi-send-now-latest.md'))
    ? 'rootly-david-murargi-send-now-latest.md'
    : findLatestMatchingFile(opportunitiesDir, /^rootly-david-murargi-send-now.*\.md$/);
  const davidSendNowPath = davidSendNowName ? path.join(opportunitiesDir, davidSendNowName) : '';
  const davidPrepLauncherPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-david-murargi-prep.command'))
    ? path.join(opportunitiesDir, 'rootly-david-murargi-prep.command')
    : '';
  const davidThreadShortcutPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-david-murargi-thread.webloc'))
    ? path.join(opportunitiesDir, 'rootly-david-murargi-thread.webloc')
    : '';
  const davidSendNowCard = davidSendNowPath ? parseRootlyDavidSendNowCard(fs.readFileSync(davidSendNowPath, 'utf8')) : null;
  const duiApprovalPacketPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-paynearme-dui-toledo-approval-packet-latest.md'))
    ? path.join(opportunitiesDir, 'rootly-paynearme-dui-toledo-approval-packet-latest.md')
    : '';
  const duiPrepLauncherPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-dui-toledo-prep.command'))
    ? path.join(opportunitiesDir, 'rootly-dui-toledo-prep.command')
    : '';
  const hussainApprovalPacketPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-hussain-axelerant-presend-check-latest.md'))
    ? path.join(opportunitiesDir, 'rootly-hussain-axelerant-presend-check-latest.md')
    : '';
  const hussainPrepLauncherPath = fs.existsSync(path.join(opportunitiesDir, 'rootly-hussain-axelerant-prep.command'))
    ? path.join(opportunitiesDir, 'rootly-hussain-axelerant-prep.command')
    : '';
  const hussainPrepCommandPath = path.join('/Users/destrynewiger/hermes-workspace/automation', 'rootly_hussain_axelerant_prep.sh');
  const amplemarketReopenerName = fs.existsSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-latest.md'))
    ? 'rootly-amplemarket-first3-reopener-drafts-latest.md'
    : findLatestMatchingFile(opportunitiesDir, /^rootly-amplemarket-first3-reopener-drafts-.*\.md$/);
  const amplemarketReopenerPath = amplemarketReopenerName ? path.join(opportunitiesDir, amplemarketReopenerName) : '';
  const amplemarketReopenerCommandPath = path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command');
  const fallbackOptions = (() => {
    let base = [...(nextFifteenCard?.fallbackOptions || [])];
    const normalizedAmplemarketOption = (
      amplemarketReopenerPath
      && fs.existsSync(amplemarketReopenerPath)
    ) ? (
      fs.existsSync(amplemarketReopenerCommandPath)
        ? `1. Sean Park / Brightcove Amplemarket re-opener: use \`${amplemarketReopenerPath}\` or \`${amplemarketReopenerCommandPath}\`.`
        : `1. Sean Park / Brightcove Amplemarket re-opener: use \`${amplemarketReopenerPath}\`.`
    ) : '';
    const amplemarketIndex = base.findIndex((item) => /Amplemarket re-opener/i.test(String(item || '')));
    if (normalizedAmplemarketOption && amplemarketIndex >= 0) {
      base[amplemarketIndex] = normalizedAmplemarketOption;
    } else if (normalizedAmplemarketOption) {
      base.unshift(normalizedAmplemarketOption);
    }
    if (duiApprovalPacketPath) {
      base = ensureRootlyFallbackOption(
        base,
        (item) => /Dui Toledo\s*\/\s*PayNearMe/i.test(item),
        duiPrepLauncherPath
          ? `1. Dui Toledo / PayNearMe LinkedIn touch: use \`${duiApprovalPacketPath}\` or \`${duiPrepLauncherPath}\`.`
          : `1. Dui Toledo / PayNearMe LinkedIn touch: use \`${duiApprovalPacketPath}\`.`,
      );
    }
    if (hussainApprovalPacketPath) {
      base = ensureRootlyFallbackOption(
        base,
        (item) => /Hussain Abbas\s*\/\s*Axelerant/i.test(item),
        hussainPrepLauncherPath
          ? `1. Hussain Abbas / Axelerant email: use \`${hussainApprovalPacketPath}\` or \`${hussainPrepLauncherPath}\`.`
          : `1. Hussain Abbas / Axelerant email: use \`${hussainApprovalPacketPath}\` or \`${hussainPrepCommandPath}\`.`,
      );
    }
    return renumberNumberedSteps(base);
  })();
  const shouldLeadWithDavidReply = bookingLinkArmed === false && Boolean(nextFifteenCard?.bestMoveText);
  const primaryBlocker = bookingLinkArmed === false
    ? bookingLinkStatus || 'Booking link still needs to be armed.'
    : (!providerEnvReady ? (providerBlocker || 'Provider env is not ready.') : '');
  const primaryAction = shouldLeadWithDavidReply
    ? nextFifteenCard.bestMoveText
    : bookingLinkArmed === false
    ? 'Copy the real public 20-minute booking link, then run the clipboard helper.'
    : (commands[0]?.label || (!providerEnvReady ? 'Fill the approved provider env.' : 'Run the next approved row.'));
  const primaryCommand = shouldLeadWithDavidReply
    ? (davidSendNowCard?.prepCommand || '')
    : bookingLinkArmed === false
    ? bookingClipboardHelperCommand
    : (commands[0]?.command || '');

  return {
    available: true,
    dir,
    generatedAt,
    readinessPath,
    handoffPath,
    summary,
    artifactWarnings,
    shortWindow: shortWindow.sendNow,
    titleCheckWindow: shortWindow.titleCheck,
    operatorNotes,
    firstSend,
    rawFirstReady,
    titleCheckContext,
    commands,
    armCheckPath,
    armCheckGeneratedAt,
    armCheckSummary,
    armCheckSteps,
    unblockPacket: unblockPacket ? {
      path: unblockPacketPath,
      title: unblockPacket.title,
      blockerText: unblockPacket.sections['## The Only Blocker']?.paragraph || '',
      armCommand: unblockPacket.sections['## Step 1: Arm the booking link (~2 min)']?.codeBlock || '',
      verifyCommand: unblockPacket.sections['## Step 1: Arm the booking link (~2 min)']?.codeBlocks?.[1] || '',
      providerCommand: unblockPacket.sections['## Step 2: Provider readiness check (~2 min)']?.codeBlock || '',
    } : null,
    bookingOperatorNote: bookingOperatorNote ? {
      path: bookingOperatorNotePath,
      title: bookingOperatorNote.title,
      blockerSummary: (bookingOperatorNote.sections['## Blocker confirmed']?.bullets || []).length
        ? bookingOperatorNote.sections['## Blocker confirmed'].bullets
        : (bookingOperatorNote.sections['## Verified state']?.bullets || []),
      launcherPath: firstInlineCode(
        bookingOperatorNote.sections['## The only unblock that matters']?.lines || [],
        (value) => value.endsWith('.command'),
      ) || '',
      unblockCommand: bookingOperatorNote.sections['## Exact unblock']?.codeBlock
        || bookingOperatorNote.sections['## The only unblock that matters']?.codeBlock
        || '',
      verifyCommand: bookingOperatorNote.sections['## Verify succeeded']?.codeBlock
        || bookingOperatorNote.sections['## Verify']?.codeBlock
        || '',
      afterArmingCommand: bookingOperatorNote.sections['## After arming']?.codeBlock || '',
    } : null,
    bookingLinkArmed,
    bookingLinkStatus,
    wave2: wave2StatusPath ? {
      path: wave2StatusPath,
      lookupSheetPath: wave2LookupPath,
      lookupCsvPath: wave2LookupCsvPath,
      fillSessionPacketPath: wave2FillSessionPath,
      fillGuidePath: wave2FillGuidePath,
      fillSessionOnePagerPath: wave2FillSessionOnePagerPath,
      minimumFillPassPath: wave2MinimumFillPassPath,
      nextFiveMinutePacketPath: wave2NextFiveMinutePath,
      priorityFillSessionPath: wave2PriorityFillPath,
      loginUnblockPath: wave2LoginUnblockPath,
      prepCsv: wave2Summary['Prep CSV'] || '',
      totalRows: wave2Summary['Total rows'] || '',
      readyRows: wave2Summary['Ready rows'] || '',
      blockedRows: wave2Summary['Blocked rows'] || '',
      fillableBlockedRows: wave2Summary['Fillable blocked rows'] || '',
      apolloIdsComplete: wave2Summary['Apollo IDs complete'] || '',
      linkedinUrlsComplete: wave2Summary['LinkedIn URLs complete'] || '',
      apolloOnlyBlockedRows: wave2Summary['Apollo-only blocked rows'] || '',
      rowsMissingApolloIds: wave2Summary['Rows missing Apollo IDs'] || '',
      fillableRowsMissingApolloIds: wave2Summary['Fillable rows missing Apollo IDs'] || '',
      rowsMissingLinkedinUrls: wave2Summary['Rows missing LinkedIn URLs'] || '',
      rowsToHoldOrReplace: wave2Summary['Rows to hold or replace'] || '',
      status: wave2Summary.Status || '',
      nextStep: wave2NextStep,
      operatorNotePath: wave2OperatorNotePath,
      operatorNoteTitle: wave2OperatorNote?.title || '',
      operatorRowStatus: noteBulletsFromAnySection(wave2OperatorNote, [
        '## Row status',
        '## Missing Apollo IDs',
        '## Already ready',
      ]),
      operatorAfterFillText: wave2OperatorNote?.sections['## After fill']?.text || '',
      authBlocked: wave2LoginAuthBlocked,
      loginApplyCommand: wave2LoginNote?.sections['## Safe apply command after login']?.codeBlock || '',
      loginVerifyCommand: wave2LoginNote?.sections['## Verify after filling']?.codeBlock || '',
      loginNextStep: wave2LoginNextStep,
      nextFiveMinuteCurrentBlocker: liveWave2CurrentBlocker || packetWave2CurrentBlocker,
      nextFiveMinutePacketCurrentBlocker: packetWave2CurrentBlocker,
      nextFiveMinutePacketDrifted: wave2NextFiveMinutePacketDrifted,
      nextFiveMinuteStepsSource: wave2NextFiveMinutePacketDrifted || !(wave2NextFiveMinutePacket?.exactNextAction || []).length ? 'live' : 'packet',
      nextFiveMinuteHardGate: wave2NextFiveMinutePacket?.hardGate || '',
      nextFiveMinuteFillCommand: wave2NextFiveMinutePacket?.fillCommand || '',
      nextFiveMinuteVerifyCommand: wave2NextFiveMinutePacket?.verifyCommand || '',
      nextFiveMinuteSteps: wave2NextFiveMinuteSteps,
      lookupRows: wave2LookupRows,
      topLookupRows: wave2FillableLookupRows.slice(0, 4),
      blockedLeadRows: wave2BlockedRows,
      fillableBlockedLeadRows: wave2FillableBlockedRows,
      heldBlockedLeadRows: wave2HeldBlockedRows,
      topBlockedLeadRows: wave2FillableBlockedRows.slice(0, 4),
    } : null,
    providerEnvReady,
    providerBridgeUp,
    providerBlocker,
    primaryBlocker,
    primaryAction,
    primaryCommand,
    manualApproval: nextFifteenCard ? {
      path: nextFifteenCardPath,
      updatedAt: fileUpdatedAt(nextFifteenCardPath),
      title: nextFifteenCard.title,
      status: nextFifteenCard.status,
      gateCheckCommand: nextFifteenCard.gateCheckCommand,
      bestMoveText: nextFifteenCard.bestMoveText,
      why: nextFifteenCard.why,
      pasteText: davidSendNowCard?.pasteText || nextFifteenCard.pasteText,
      bookingLinkCommand: nextFifteenCard.bookingLinkCommand,
      bookingLinkLauncherPath,
      fallbackOptions,
      boundary: nextFifteenCard.boundary,
      liveActionQueuePath,
      liveActionQueueUpdatedAt: fileUpdatedAt(liveActionQueuePath),
      davidSendNowPath,
      davidSendNowUpdatedAt: fileUpdatedAt(davidSendNowPath),
      davidPrepCommand: davidSendNowCard?.prepCommand || '',
      davidPrepLauncherPath,
      davidPrepDryRunCommand: davidSendNowCard?.dryRunCommand || '',
      davidThreadUrl: davidSendNowCard?.threadUrl || '',
      davidThreadShortcutPath,
    } : null,
  };
}
