import * as db from './models.js';

const HISTORY_SIGNAL_RE = /warm_account|historical_booked_meeting|prior_thread_ready_task|sf_warm_task|sales_accepted|outreach_history/i;
const BUYING_SIGNAL_RE = /new_to_role|infra_scaling|ai_initiative|eval|funding|outage|incident|status_page|pagerduty_detected|source_work_today|source_priority/i;
const CHAMPION_EDGE_RE = /known_champion|warm_intro|prior_outreach|prior_relationship/i;

function safeArray(v) {
  return Array.isArray(v) ? v : [];
}

function cleanText(v) {
  return String(v || '').replace(/\s+/g, ' ').trim();
}

function splitStack(...values) {
  return values
    .flatMap((value) => String(value || '').split(/[,;|/]+|\s(?:and|\+)\s/gi))
    .map((part) => cleanText(part))
    .filter((part) => part && !/^(unknown|not found|none|n\/a|-|—)$/i.test(part));
}

function dedupeBy(rows, keyFn) {
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const key = keyFn(row);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function contactReachLabel(contact = {}) {
  const bits = [];
  if (contact.email) bits.push('email');
  if (contact.phone) bits.push('phone');
  if (contact.linkedin) bits.push('LinkedIn');
  return bits.join(' · ');
}

function historyFromSignals(signals = []) {
  return safeArray(signals)
    .filter((signal) => HISTORY_SIGNAL_RE.test(signal.kind || ''))
    .map((signal) => ({
      kind: 'signal_history',
      title: signal.label || signal.kind,
      detail: cleanText(signal.detail || signal.source || ''),
      source: signal.source || 'signal',
      occurred_at: signal.detected_at || '',
      strength: Number(signal.confidence || 0),
    }));
}

function historyFromActivities(activities = []) {
  return safeArray(activities).map((activity) => ({
    kind: activity.kind,
    title: activity.title,
    detail: cleanText(activity.detail || ''),
    source: activity.source || '',
    occurred_at: activity.occurred_at || activity.created_at || '',
    strength: activity.kind === 'run_log' ? 55 : activity.kind === 'email_draft' ? 60 : 50,
    path: activity.path || '',
  }));
}

function buyingSignals(signals = []) {
  return safeArray(signals)
    .filter((signal) => BUYING_SIGNAL_RE.test(`${signal.kind} ${signal.label} ${signal.detail}`))
    .sort((a, b) => Number(b.confidence || 0) - Number(a.confidence || 0) || String(b.detected_at || '').localeCompare(String(a.detected_at || '')))
    .slice(0, 5)
    .map((signal) => ({
      kind: signal.kind,
      label: signal.label,
      detail: cleanText(signal.detail || ''),
      source: signal.source || '',
      occurred_at: signal.detected_at || '',
      confidence: Number(signal.confidence || 0),
    }));
}

function adjacentAccounts(account, signals = [], tech = []) {
  const stack = new Set(splitStack(
    account.incident_stack,
    ...safeArray(tech).map((row) => row.tool),
  ).map((tool) => tool.toLowerCase()));
  if (!stack.size) return [];
  const candidates = db.listAccounts({})
    .filter((candidate) => candidate.id !== account.id && candidate.band !== 'blocked')
    .map((candidate) => {
      const overlap = splitStack(candidate.incident_stack)
        .filter((tool) => stack.has(tool.toLowerCase()));
      if (!overlap.length) return null;
      const signalMatch = safeArray(signals).some((signal) => String(candidate.notes || '').toLowerCase().includes(String(signal.kind || '').toLowerCase()));
      return {
        id: candidate.id,
        name: candidate.name,
        domain: candidate.domain || '',
        overlap,
        reason: `Shared stack: ${overlap.slice(0, 3).join(', ')}`,
        score: candidate.score,
        band: candidate.band,
        signalMatch,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.overlap.length - a.overlap.length || Number(b.signalMatch) - Number(a.signalMatch) || b.score - a.score)
    .slice(0, 4);
  return candidates;
}

function summarizeWarmEdges(edges = [], contacts = []) {
  return dedupeBy(
    safeArray(edges)
      .filter((edge) => CHAMPION_EDGE_RE.test(edge.kind || ''))
      .map((edge) => {
        const contact = contacts.find((row) => row.id === edge.contact_id)
          || contacts.find((row) => cleanText(row.name).toLowerCase() === cleanText(edge.related_contact || '').toLowerCase());
        const reach = contactReachLabel(contact);
        return {
          kind: edge.kind,
          label: edge.label,
          detail: cleanText(edge.detail || ''),
          source: edge.source || '',
          strength: Number(edge.strength || 0),
          contactName: contact?.name || edge.related_contact || '',
          contactTitle: contact?.title || contact?.persona_role || '',
          reach,
        };
      })
      .sort((a, b) => b.strength - a.strength),
    (row) => `${row.contactName.toLowerCase()}|${row.label.toLowerCase()}|${row.source.toLowerCase()}`,
  ).slice(0, 6);
}

function summarizeIntroPaths(paths = []) {
  return safeArray(paths)
    .map((path) => ({
      kind: path.hops === 1 ? 'direct_known_person' : 'warm_intro',
      label: path.hops === 1
        ? `You know ${path.target_name}`
        : `${path.connector_name} → ${path.target_name}`,
      detail: cleanText(path.rationale || ''),
      source: 'relationship_graph',
      strength: Number(path.score || 0),
      contactName: path.hops === 1 ? path.target_name : path.target_name,
      contactTitle: path.target_title || '',
      connectorName: path.connector_name || '',
      connectorTitle: path.connector_title || '',
      reach: path.hops === 1 ? 'direct relationship' : 'connector intro',
      hops: Number(path.hops || 1),
    }))
    .sort((a, b) => b.strength - a.strength || a.hops - b.hops)
    .slice(0, 8);
}

function summarizeRelevantFiles(artifacts = []) {
  return safeArray(artifacts)
    .map((artifact) => ({
      kind: artifact.kind,
      title: artifact.title,
      summary: cleanText(artifact.summary || ''),
      path: artifact.path || '',
      source: artifact.source || '',
      updated_at: artifact.updated_at || artifact.created_at || '',
    }))
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
    .slice(0, 8);
}

function summaryBadges({ knownAccount, warmIntroScore, relationshipScore, historyCount, fileCount }) {
  const badges = [];
  if (knownAccount) badges.push(`Known account · ${historyCount} prior touch${historyCount === 1 ? '' : 'es'}`);
  if (warmIntroScore >= 55) badges.push(`Warm path · ${warmIntroScore}`);
  if (relationshipScore >= 60) badges.push(`Relationship score · ${relationshipScore}`);
  if (fileCount) badges.push(`${fileCount} relevant file${fileCount === 1 ? '' : 's'}`);
  return badges;
}

function recommendAction(bundle, intel) {
  const topWarm = intel.warmIntroOpportunities[0];
  if (topWarm?.connectorName && topWarm?.contactName) {
    return `Ask ${topWarm.connectorName} for context or an intro to ${topWarm.contactName}.`;
  }
  if (topWarm?.contactName && topWarm.reach) {
    return `Start with ${topWarm.contactName}${topWarm.contactTitle ? ` (${topWarm.contactTitle})` : ''} and use the existing ${topWarm.reach} path.`;
  }
  if (topWarm?.contactName) {
    return `Use ${topWarm.contactName}${topWarm.contactTitle ? ` (${topWarm.contactTitle})` : ''} as the first warm path and verify a direct channel before outreach.`;
  }
  if (intel.knownChampions[0]?.contactName) {
    return `Lead with ${intel.knownChampions[0].contactName} as the likely champion and pull the best proof from the saved files first.`;
  }
  return bundle.account.next_action || 'Run more relationship research before starting net-new outreach.';
}

export function buildRelationshipIntel(bundle) {
  const signals = safeArray(bundle.signals);
  const contacts = safeArray(bundle.contacts);
  const edges = safeArray(bundle.relationshipEdges);
  const activities = safeArray(bundle.relationshipActivities);
  const artifacts = safeArray(bundle.artifacts);
  const introPaths = safeArray(bundle.introPaths);

  const warmIntroOpportunities = dedupeBy(
    [...summarizeIntroPaths(introPaths), ...summarizeWarmEdges(edges, contacts)],
    (row) => `${row.kind}|${row.contactName}|${row.connectorName || ''}|${row.label}`.toLowerCase(),
  ).slice(0, 8);
  const knownChampions = warmIntroOpportunities.filter((row) => /known_champion|warm_intro/i.test(row.kind)).slice(0, 5);
  const history = dedupeBy(
    [...historyFromSignals(signals), ...historyFromActivities(activities)],
    (row) => `${row.kind}|${row.title.toLowerCase()}|${row.occurred_at}|${row.source.toLowerCase()}`,
  ).sort((a, b) => String(b.occurred_at || '').localeCompare(String(a.occurred_at || '')) || b.strength - a.strength);
  const recentActivity = history.slice(0, 8);
  const files = summarizeRelevantFiles(artifacts);
  const knownAccount = history.length > 0 || files.length > 0 || safeArray(bundle.callLog).length > 0 || signals.some((signal) => HISTORY_SIGNAL_RE.test(signal.kind || ''));

  let warmIntroScore = 0;
  if (warmIntroOpportunities.length) warmIntroScore += 35;
  if (knownChampions.length) warmIntroScore += 20;
  if (warmIntroOpportunities.some((row) => row.reach)) warmIntroScore += 15;
  warmIntroScore = Math.min(100, warmIntroScore);

  let relationshipScore = 0;
  if (knownAccount) relationshipScore += 25;
  relationshipScore += Math.min(30, history.length * 8);
  relationshipScore += Math.min(20, files.length * 4);
  relationshipScore += Math.min(25, warmIntroScore);
  relationshipScore = Math.min(100, relationshipScore);

  const adjacent = adjacentAccounts(bundle.account, signals, bundle.tech);
  const buying = buyingSignals(signals);

  return {
    knownAccount,
    relationshipScore,
    warmIntroScore,
    historyCount: history.length,
    fileCount: files.length,
    warmIntroOpportunities,
    knownChampions,
    pastRelationshipHistory: history.slice(0, 8),
    relevantFiles: files,
    recentActivity,
    adjacentAccounts: adjacent,
    buyingSignals: buying,
    badges: summaryBadges({
      knownAccount,
      warmIntroScore,
      relationshipScore,
      historyCount: history.length,
      fileCount: files.length,
    }),
    suggestedNextAction: recommendAction(bundle, {
      warmIntroOpportunities,
      knownChampions,
    }),
  };
}
