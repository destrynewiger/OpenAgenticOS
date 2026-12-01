import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildRelationshipIntel as buildStoredRelationshipIntel } from './relationshipIntelligence.js';

const COMPANY_SUFFIX_RE = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|company|co|plc|gmbh|sa|ag)\b/gi;
const STOP_COMPANY_KEYS = new Set(['', 'www', 'com', 'io', 'ai', 'app', 'cloud', 'email']);
const ADJACENT_SIGNAL_RE = /security|platform|infra|infrastructure|devops|sre|reliability|cloud|data|ai|endpoint|trust|fraud|marketplace/i;

export function companyKey(value = '') {
  let s = String(value || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  if (s.includes('@')) s = s.split('@').pop();
  if (s.includes('.')) s = s.split('.')[0];
  s = s
    .replace(/&/g, ' and ')
    .replace(COMPANY_SUFFIX_RE, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-');
  return STOP_COMPANY_KEYS.has(s) ? '' : s;
}

function clean(value = '') {
  return String(value ?? '').trim();
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function personKey(person = {}) {
  const name = clean(person.name || person.full_name || person.email).toLowerCase();
  const email = clean(person.email || safeArray(person.emails)[0]).toLowerCase();
  return email || name;
}

function interactionCount(person = {}) {
  return Number(person.interactionCount ?? person.weight ?? 0)
    + Number(person.sent_to || 0)
    + Number(person.recv_from || 0)
    + Number(person.messages || 0);
}

function normalizePerson(person = {}) {
  const sources = [...new Set(safeArray(person.sources).map(clean).filter(Boolean))];
  return {
    name: clean(person.name || person.full_name || person.email || 'Unknown'),
    title: clean(person.title || person.role),
    company: clean(person.company || person.organization || person.account),
    companyInferred: Boolean(person.company_inferred || person.companyInferred),
    email: clean(person.email || safeArray(person.emails)[0]),
    linkedin: clean(person.linkedin || person.linkedin_url),
    sources,
    firstSeen: clean(person.first_seen || person.firstSeen),
    lastSeen: clean(person.last_seen || person.lastSeen),
    interactionCount: interactionCount(person),
    subjects: safeArray(person.subjects).slice(0, 5),
  };
}

function mergePeople(people = []) {
  const byKey = new Map();
  for (const raw of people) {
    const person = normalizePerson(raw);
    const key = personKey(person);
    if (!key) continue;
    const prior = byKey.get(key);
    if (!prior) {
      byKey.set(key, person);
      continue;
    }
    byKey.set(key, {
      ...prior,
      title: prior.title || person.title,
      company: prior.company || person.company,
      companyInferred: prior.companyInferred && person.companyInferred,
      email: prior.email || person.email,
      linkedin: prior.linkedin || person.linkedin,
      sources: [...new Set([...prior.sources, ...person.sources])],
      firstSeen: [prior.firstSeen, person.firstSeen].filter(Boolean).sort()[0] || '',
      lastSeen: [prior.lastSeen, person.lastSeen].filter(Boolean).sort().at(-1) || '',
      interactionCount: Math.max(prior.interactionCount, person.interactionCount),
      subjects: [...new Set([...prior.subjects, ...person.subjects])].slice(0, 5),
    });
  }
  return [...byKey.values()].sort((a, b) => b.interactionCount - a.interactionCount || a.name.localeCompare(b.name));
}

function relevantTextForAccount(account = {}, bundle = {}) {
  return [
    account.name,
    account.domain,
    account.incident_stack,
    account.notes,
    ...safeArray(bundle.tech).map((t) => t.tool),
    ...safeArray(bundle.signals).flatMap((s) => [s.label, s.detail]),
  ].filter(Boolean).join(' ');
}

function matchesAccountCompany(person, account) {
  const accountKeys = new Set([companyKey(account.name), companyKey(account.domain), companyKey(account.website)].filter(Boolean));
  const personKeys = new Set([companyKey(person.company), companyKey(person.email)].filter(Boolean));
  return [...personKeys].some((key) => accountKeys.has(key));
}

function mentionsAccount(person, account) {
  const accountKeys = [companyKey(account.name), companyKey(account.domain), companyKey(account.website)].filter(Boolean);
  const subjectText = safeArray(person.subjects).join(' ').toLowerCase();
  return accountKeys.some((key) => subjectText.includes(key.replace(/-/g, ' ')) || subjectText.includes(key));
}

function isAdjacentPerson(person, account, bundle) {
  if (matchesAccountCompany(person, account)) return false;
  if (!person.company || person.companyInferred) return false;
  if (person.company.includes('@')) return false;
  if (!mentionsAccount(person, account)) return false;
  if (/sendgrid-parse|no-reply|noreply|notification|authentication-check|spam-lists-check/i.test(`${person.email} ${person.name}`)) return false;
  const text = `${person.company} ${person.title} ${safeArray(person.subjects).join(' ')} ${relevantTextForAccount(account, bundle)}`;
  const personContext = `${person.company} ${person.title} ${safeArray(person.subjects).join(' ')}`;
  return ADJACENT_SIGNAL_RE.test(text) && ADJACENT_SIGNAL_RE.test(personContext);
}

function relevantFilesForAccount(files = [], account = {}) {
  const keys = [companyKey(account.name), companyKey(account.domain), companyKey(account.website)].filter(Boolean);
  return files
    .filter((file) => {
      const hay = `${file.path || ''} ${file.label || ''}`.toLowerCase();
      const matchedKeys = safeArray(file.accountKeys);
      return keys.some((key) => key && (hay.includes(key) || matchedKeys.includes(key)));
    })
    .map((file) => ({
      label: clean(file.label) || path.basename(file.path || ''),
      path: clean(file.path),
      source: clean(file.source || 'local_file'),
    }))
    .slice(0, 12);
}

function historyForBundle(bundle = {}) {
  const rows = [];
  for (const activity of safeArray(bundle.relationshipActivities)) {
    rows.push({
      kind: activity.kind || 'activity',
      label: activity.title || activity.kind || 'Activity',
      detail: clean(activity.detail),
      source: activity.source || 'relationship_activity',
      at: clean(activity.occurred_at || activity.created_at),
      path: clean(activity.path),
    });
  }
  for (const log of safeArray(bundle.callLog)) {
    const outcome = clean(log.outcome || 'call_log');
    rows.push({
      kind: outcome,
      label: outcome.replace(/_/g, ' '),
      detail: clean(log.note),
      source: 'call_log',
      at: clean(log.created_at),
    });
  }
  for (const signal of safeArray(bundle.signals)) {
    if (!/warm_account|outreach_history|historical_booked_meeting|call_ready|sales_accepted|prior_thread_ready_task|sf_warm_task/i.test(signal.kind)) continue;
    rows.push({
      kind: signal.kind,
      label: signal.label,
      detail: signal.detail,
      source: signal.source || 'signal',
      at: signal.detected_at || '',
    });
  }
  for (const task of safeArray(bundle.tasks)) {
    if (!/follow|intro|call|meeting|reply/i.test(`${task.title} ${task.kind}`)) continue;
    rows.push({
      kind: task.kind || 'task',
      label: task.title,
      detail: task.status || '',
      source: 'task',
      at: task.created_at || '',
    });
  }
  return rows.slice(0, 12);
}

function buyingSignalsForBundle(bundle = {}) {
  return safeArray(bundle.signals)
    .filter((s) => s.kind !== 'missing_data')
    .map((s) => ({ kind: s.kind, label: s.label, detail: s.detail || '', source: s.source || '', confidence: s.confidence || 0 }))
    .slice(0, 12);
}

export function scoreRelationship({ knownPeople = [], adjacentPeople = [], history = [], files = [], signals = [] } = {}) {
  let score = 0;
  const reasons = [];
  const add = (points, reason) => {
    score += points;
    reasons.push(`${reason} (+${points})`);
  };

  if (knownPeople.length) add(Math.min(50, knownPeople.length * 25), 'Known people at account');
  const sourceCount = new Set(knownPeople.flatMap((p) => p.sources || [])).size;
  if (sourceCount >= 2) add(12, 'Multiple relationship sources');
  const directInteractions = knownPeople.reduce((sum, p) => sum + Number(p.interactionCount || 0), 0);
  if (directInteractions >= 10) add(25, 'Prior conversation volume');
  else if (directInteractions >= 5) add(15, 'Prior conversation volume');
  else if (directInteractions > 0) add(8, 'Prior conversation exists');
  if (history.length) add(Math.min(25, history.length * 8), 'Past Rootly or GTM history');
  if (adjacentPeople.length) add(Math.min(18, adjacentPeople.length * 6), 'Adjacent intro paths');
  if (files.length) add(Math.min(12, files.length * 4), 'Relevant files found');
  if (signals.some((s) => /warm_account|historical_booked_meeting|meeting_booked|sales_accepted/i.test(`${s.kind} ${s.label}`))) add(15, 'Meeting-oriented buying signal');

  const bounded = Math.max(0, Math.min(100, score));
  const warmIntroLevel = bounded >= 50 ? 'strong' : bounded >= 30 ? 'medium' : bounded >= 15 ? 'weak' : 'cold';
  return { score: bounded, warmIntroLevel, reasons };
}

function suggestedNextAction({ knownPeople, adjacentPeople, history, account }) {
  const bestKnown = knownPeople[0];
  if (bestKnown) return `Ask ${bestKnown.name} for context or an intro into ${account.name}.`;
  const bestAdjacent = adjacentPeople[0];
  if (bestAdjacent && Number(bestAdjacent.interactionCount || 0) >= 20) {
    return `Review ${bestAdjacent.name} as a possible adjacent path, then verify the right ${account.name} buyer.`;
  }
  if (history.length) return `Review prior ${account.name} history, then follow up with the most relevant contact.`;
  return `No warm path found yet. Enrich LinkedIn/Apollo and look for platform or SRE leaders at ${account.name}.`;
}

export function buildRelationshipIntel({ account, bundle = {}, brainPeople = [], files = [] } = {}) {
  const stored = buildStoredRelationshipIntel({ ...bundle, account });
  const normalizedPeople = brainPeople.map(normalizePerson);
  const knownPeople = mergePeople(normalizedPeople.filter((person) => matchesAccountCompany(person, account))).slice(0, 10);
  const adjacentPeople = mergePeople(normalizedPeople.filter((person) => isAdjacentPerson(person, account, bundle))).slice(0, 8);
  const relevantFiles = [
    ...safeArray(stored.relevantFiles).map((file) => ({
      label: clean(file.title || file.label || path.basename(file.path || '')),
      path: clean(file.path),
      source: clean(file.source || 'artifact'),
    })),
    ...relevantFilesForAccount(files, account),
  ].filter((file, index, arr) => arr.findIndex((row) => `${row.path}|${row.label}` === `${file.path}|${file.label}`) === index).slice(0, 12);
  const history = [
    ...safeArray(stored.pastRelationshipHistory).map((row) => ({
      kind: row.kind || 'history',
      label: row.title || row.label || 'History',
      detail: clean(row.detail),
      source: clean(row.source || ''),
      at: clean(row.occurred_at),
      path: clean(row.path),
    })),
    ...historyForBundle(bundle),
  ].filter((row, index, arr) => arr.findIndex((other) => `${other.kind}|${other.label}|${other.at}|${other.source}` === `${row.kind}|${row.label}|${row.at}|${row.source}`) === index).slice(0, 12);
  const signals = safeArray(stored.buyingSignals).length ? stored.buyingSignals : buyingSignalsForBundle(bundle);
  const relationship = scoreRelationship({ knownPeople, adjacentPeople, history, files: relevantFiles, signals });
  const techStack = safeArray(bundle.tech).map((t) => ({ tool: t.tool, category: t.category || 'other', source: t.source || '' }));
  const storedWarm = safeArray(stored.warmIntroOpportunities).map((row) => ({
    type: row.kind || 'stored',
    person: row.connectorName && row.contactName ? `${row.connectorName} to ${row.contactName}` : row.contactName || row.label,
    title: row.contactTitle || '',
    company: account.name,
    why: clean([row.detail, row.reach, row.source].filter(Boolean).join(' · ')),
  }));
  const directWarm = knownPeople.slice(0, 5).map((person) => ({
    type: 'direct',
    person: person.name,
    title: person.title,
    company: person.company,
    why: `${person.sources.join(', ') || 'local brain'}${person.interactionCount ? `, ${person.interactionCount} interactions` : ''}`,
  }));
  const adjacentWarm = adjacentPeople.slice(0, 3).map((person) => ({
    type: 'adjacent',
    person: person.name,
    title: person.title,
    company: person.company,
    why: person.sources.join(', ') || 'local brain',
  }));
  const warmIntroOpportunities = [...storedWarm, ...directWarm, ...adjacentWarm]
    .filter((row, index, arr) => arr.findIndex((other) => `${other.person}|${other.company}|${other.type}` === `${row.person}|${row.company}|${row.type}`) === index)
    .slice(0, 8);
  const combinedScore = Math.max(Number(stored.relationshipScore || 0), relationship.score);
  const warmIntroLevel = combinedScore >= 60 ? 'strong' : combinedScore >= 35 ? 'medium' : combinedScore >= 15 ? 'weak' : 'cold';
  const storedSuggestion = /^Run more relationship research/i.test(stored.suggestedNextAction || '') ? '' : stored.suggestedNextAction;

  return {
    account: account.name,
    domain: account.domain || account.website || '',
    knownAccount: Boolean(stored.knownAccount || knownPeople.length || history.length || relevantFiles.length),
    relationshipScore: combinedScore,
    warmIntroLevel,
    scoreReasons: [...new Set([...(stored.badges || []), ...relationship.reasons])].slice(0, 8),
    warmIntroOpportunities,
    knownPeople,
    knownChampions: safeArray(stored.knownChampions),
    adjacentPeople,
    history,
    recentActivity: safeArray(stored.recentActivity),
    files: relevantFiles,
    buyingSignals: signals,
    technologyStack: techStack,
    adjacentAccounts: safeArray(stored.adjacentAccounts),
    suggestedNextAction: storedSuggestion || suggestedNextAction({ knownPeople, adjacentPeople, history, account }),
  };
}

export function summarizeRelationships({ accounts = [], brainPeople = [], files = [], bundleForAccount } = {}) {
  return accounts
    .map((account) => buildRelationshipIntel({
      account,
      bundle: bundleForAccount ? bundleForAccount(account.id) : {},
      brainPeople,
      files,
    }))
    .sort((a, b) => b.relationshipScore - a.relationshipScore || a.account.localeCompare(b.account));
}

export function loadBrainPeople(file = path.join(os.homedir(), 'AI-Memory-Vault', '14_Brain', 'people.jsonl')) {
  try {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function discoverRelationshipFiles({ roots = [], accounts = [], limit = 400 } = {}) {
  const accountKeys = new Set(accounts.flatMap((a) => [companyKey(a.name), companyKey(a.domain), companyKey(a.website)]).filter(Boolean));
  const out = [];
  const wantedExt = new Set(['.md', '.txt', '.csv', '.json']);
  const matchedKeysForFile = (full) => {
    const hay = full.toLowerCase();
    const keys = new Set([...accountKeys].filter((key) => key && hay.includes(key)));
    try {
      const stat = fs.statSync(full);
      if (stat.size > 500_000) return [...keys];
      const text = fs.readFileSync(full, 'utf8').toLowerCase();
      for (const key of accountKeys) if (key && text.includes(key)) keys.add(key);
      return [...keys];
    } catch {
      return [...keys];
    }
  };
  const walk = (root, depth = 0) => {
    if (!root || out.length >= limit || depth > 4) return;
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (out.length >= limit) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile() || !wantedExt.has(path.extname(entry.name).toLowerCase())) continue;
      const accountKeysForFile = matchedKeysForFile(full);
      if (!accountKeysForFile.length) continue;
      out.push({ path: full, label: path.basename(full), source: 'local_file', accountKeys: accountKeysForFile });
    }
  };
  roots.forEach((root) => walk(root));
  return out;
}
