import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCsvToObjects, stringifyCsv } from './csv.js';

const HOME = os.homedir();

const DEFAULT_ROOTLY_TARGETS_DIR = path.join(HOME, '.openclaw', 'workspace', 'rootly_pd_targets');
const OPERATOR_NOTE_PATH = '~/hermes-workspace/state/ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest.md';
const FILL_SESSION_PACKET_PATH = '~/hermes-workspace/state/rootly_wave2_fill_session_packet_latest.md';
const ROOTLY_BOOKING_PACKET_PATH = '~/hermes-workspace/state/ROOTLY_BOOKING_LINK_CREATION_PACKET_latest.md';
const ROOTLY_UNBLOCK_WRAPPER_PATH = '~/hermes-workspace/automation/rootly_apollo_unblock_and_next3.py';
const ROOTLY_GATE_STATUS_PATH = '~/hermes-workspace/automation/rootly_apollo_gate_status.py';
const DEFAULT_CHANNEL = 'Apollo or approved provider';
const DEFAULT_PHASE = 'wave2';
const DEFAULT_ACCOUNT_LIMIT = 4;
const PREP_CSV_FIELDS = [
  'window_order',
  'send_phase',
  'name',
  'company',
  'title',
  'apollo_person_id',
  'linkedin_url',
  'recommended_channel',
  'title_check_required',
  'safe_opener',
  'guardrail',
  'research_verified',
  'verified_title',
  'verification_notes',
  'log_command',
];
const LOOKUP_CSV_FIELDS = [
  'order',
  'company',
  'name',
  'title_target',
  'linkedin_url',
  'apollo_search_query',
  'apollo_person_id',
  'status',
  'verified_title',
  'verification_notes',
  'is_held',
];

const ACCOUNT_PLAYBOOKS = {
  Reltio: [
    {
      label: 'Lead 1',
      title: 'VP Engineering or Director of Platform Engineering',
      searchQuery: 'site:linkedin.com/in "Reltio" ("VP Engineering" OR "Director of Platform Engineering")',
      opener: 'Saw you lead platform/engineering at Reltio. With data unification at scale, the messy part is usually coordination across infra and product when alerts fire. Open to compare notes?',
      guardrail: 'Title/company wording is safe to use as written; verify exact title before send.',
    },
    {
      label: 'Lead 2',
      title: 'Head of SRE or Head of DevOps',
      searchQuery: 'site:linkedin.com/in "Reltio" ("Head of SRE" OR "Head of DevOps")',
      opener: 'Noticed you own SRE/DevOps at Reltio. Given the data-heavy infra there, I would love to compare notes on shortening the path from alert to clear ownership.',
      guardrail: 'Personalize around SRE / DevOps / reliability; avoid assuming VP vs Director.',
    },
  ],
  Bluejay: [
    {
      label: 'Lead 1',
      title: 'Head of Engineering or VP Engineering',
      searchQuery: 'site:linkedin.com/in "Bluejay" ("VP Engineering" OR "Head of Engineering")',
      opener: 'Saw you lead engineering at Bluejay. When incident management crosses teams, the hard part after the alert is usually ownership and comms. Open to connect?',
      guardrail: 'Keep opener company/function anchored; avoid CEO references in outreach.',
    },
    {
      label: 'Lead 2',
      title: 'Platform Lead or Engineering Manager',
      searchQuery: 'site:linkedin.com/in "Bluejay" ("Platform Lead" OR "Engineering Manager")',
      opener: 'Noticed your platform work at Bluejay. With AI-powered incident automation, I am curious how you handle handoffs from detection to resolution in your stack.',
      guardrail: 'Match to Bluejay AI incident-automation positioning; title-check live.',
    },
  ],
  Harness: [
    {
      label: 'Lead 1',
      title: 'Head of Platform or Director of Engineering',
      searchQuery: 'site:linkedin.com/in "Harness" ("Head of Platform" OR "Director of Engineering")',
      opener: 'Saw you lead platform/engineering at Harness. Given how close you are to change intelligence and incident response, I would love to compare notes on ownership during incidents.',
      guardrail: 'Title-check live in Apollo before send; avoid assuming Director vs VP.',
    },
    {
      label: 'Lead 2',
      title: 'Head of SRE or Staff Engineer',
      searchQuery: 'site:linkedin.com/in "Harness" ("Head of SRE" OR "Staff Engineer")',
      opener: 'Noticed your SRE/platform work at Harness. The open question I keep hearing is whether teams shorten mean-time-to-resolution or just mean-time-to-alert. Where are you on that?',
      guardrail: 'Use SRE/platform language; verify exact title and LinkedIn before send.',
    },
  ],
  Ergo: [
    {
      label: 'Lead 1',
      title: 'Engineering Director or VP Engineering',
      searchQuery: 'site:linkedin.com/in "Ergo" ("Engineering Director" OR "VP Engineering")',
      opener: 'Saw you lead engineering at Ergo. With managed cloud services and incident response across clients, the coordination layer is usually where things get messy. Open to compare notes?',
      guardrail: 'Confirm the intro path if it runs through Ishan Sheth; opener is already title-light.',
    },
    {
      label: 'Lead 2',
      title: 'Founding Engineer or Member of Technical Staff',
      searchQuery: 'site:linkedin.com/in "Ergo (YC W25)" ("Founding Engineer" OR "Member of Technical Staff")',
      opener: 'Noticed you are close to the engineering buildout at Ergo. For early teams, incident ownership usually gets messy once more customer work is live. Open to compare notes?',
      guardrail: 'Do not imply platform/SRE ownership; keep this as an early engineering-team angle and title-check live before send.',
    },
  ],
};

function envOrDefault(name, fallback) {
  return String(process.env[name] || '').trim() || fallback;
}

function toDateTag(generatedAt) {
  return String(generatedAt || new Date().toISOString()).slice(0, 10);
}

function titleCaseWords(value) {
  return String(value || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function connectorName(via = '') {
  return String(via || '').split('@')[0].trim() || 'Unknown connector';
}

function connectorLabel(via = '') {
  return String(via || '').trim() || 'Unknown connector';
}

function tierLabel(value = '') {
  return String(value || '').trim() || 'Not on JJ list';
}

function accountLeadTemplates(row) {
  if (ACCOUNT_PLAYBOOKS[row.account]) return ACCOUNT_PLAYBOOKS[row.account];
  const account = row.account;
  const angle = row.suggested_angle || 'incident ownership and response coordination';
  return [
    {
      label: 'Lead 1',
      title: 'VP Engineering or Head of Platform',
      searchQuery: `site:linkedin.com/in "${account}" ("VP Engineering" OR "Head of Platform")`,
      opener: `Saw you lead engineering/platform at ${account}. The messy part in incidents is usually ownership after the alert. Open to compare notes?`,
      guardrail: `Keep the opener anchored to ${account}; verify exact title before send.`,
    },
    {
      label: 'Lead 2',
      title: 'Head of SRE or Engineering Manager',
      searchQuery: `site:linkedin.com/in "${account}" ("Head of SRE" OR "Engineering Manager")`,
      opener: `Noticed your reliability/platform work at ${account}. I am curious how you handle ${angle.toLowerCase()}.`,
      guardrail: 'Use title-light language and confirm the live title before send.',
    },
  ];
}

function prepRow({ row, template, order, rootlyTargetsDir }) {
  const accountSlug = slugify(row.account);
  const labelSlug = slugify(template.label);
  return {
    window_order: order,
    send_phase: DEFAULT_PHASE,
    name: `${row.account} ${titleCaseWords(template.label)}`,
    company: row.account,
    title: template.title,
    apollo_person_id: 'APOLLO_SEARCH_REQUIRED',
    linkedin_url: '',
    recommended_channel: DEFAULT_CHANNEL,
    title_check_required: 'yes',
    safe_opener: template.opener,
    guardrail: template.guardrail,
    research_verified: '',
    verified_title: '',
    verification_notes: '',
    log_command: `python3 ${rootlyTargetsDir}/record_rootly_apollo_send_result.py --apollo-person-id <ID> --provider-id <provider_id> --send-result sent_apollo_manual --operator-note "${DEFAULT_PHASE} ${accountSlug} ${labelSlug}"`,
  };
}

function buildPrepRows(rows, rootlyTargetsDir) {
  const prepRows = [];
  let order = 1;
  for (const row of rows) {
    for (const template of accountLeadTemplates(row)) {
      prepRows.push(prepRow({ row, template, order, rootlyTargetsDir }));
      order += 1;
    }
  }
  return prepRows;
}

function prepRowKey(row) {
  return `${String(row.company || '').trim().toLowerCase()}::${String(row.title || '').trim().toLowerCase()}`;
}

function readExistingPrepRows(rootlyTargetsDir) {
  const file = path.join(rootlyTargetsDir, 'rootly_pd_wave2_apollo_send_prep_latest.csv');
  if (!fs.existsSync(file)) return [];
  return parseCsvToObjects(fs.readFileSync(file, 'utf8')).records;
}

function mergeExistingPrepRows(prepRows, rootlyTargetsDir) {
  const existingRows = readExistingPrepRows(rootlyTargetsDir);
  if (!existingRows.length) return prepRows;
  const existingByKey = new Map(existingRows.map((row) => [prepRowKey(row), row]));
  const carryForwardFields = PREP_CSV_FIELDS.filter((field) => !['window_order', 'send_phase'].includes(field));
  return prepRows.map((row) => {
    const existing = existingByKey.get(prepRowKey(row));
    if (!existing) return row;
    const merged = { ...row };
    for (const field of carryForwardFields) {
      const value = String(existing[field] || '');
      if (!value.trim()) continue;
      merged[field] = value;
    }
    return merged;
  });
}

function prepRowIssues(row) {
  const issues = [];
  const apolloPersonId = String(row.apollo_person_id || '').trim();
  const linkedinUrl = String(row.linkedin_url || '').trim();
  if (!apolloPersonId || apolloPersonId === 'APOLLO_SEARCH_REQUIRED') issues.push('Apollo Person ID still missing');
  if (!linkedinUrl) issues.push('LinkedIn URL still missing');
  else if (!linkedinUrl.includes('linkedin.com/in/')) issues.push('LinkedIn URL needs profile-format check');
  return issues;
}

function isPlaceholderLeadName(name = '', company = '') {
  const normalizedName = String(name || '').trim().toLowerCase();
  const normalizedCompany = String(company || '').trim().toLowerCase();
  if (!normalizedName) return false;
  if (/lead\s+\d+$/i.test(normalizedName)) return true;
  return normalizedCompany ? normalizedName === `${normalizedCompany} lead 1` || normalizedName === `${normalizedCompany} lead 2` : false;
}

function chooseApolloTitleQuery(title = '') {
  const choices = String(title || '')
    .split(/\s+or\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!choices.length) return '';
  const preferredPatterns = [
    /head of platform/i,
    /head of sre/i,
    /head of devops/i,
    /platform lead/i,
    /head of engineering/i,
    /vp engineering/i,
    /director of platform engineering/i,
    /engineering director/i,
    /director of engineering/i,
    /staff engineer/i,
    /engineering manager/i,
  ];
  for (const pattern of preferredPatterns) {
    const match = choices.find((choice) => pattern.test(choice));
    if (match) return match;
  }
  return choices[0];
}

function buildApolloLookupQuery(row) {
  const company = String(row.company || '').trim();
  const name = String(row.name || '').trim();
  if (isPlaceholderLeadName(name, company)) {
    const titleQuery = chooseApolloTitleQuery(row.title);
    if (titleQuery && company) return `${titleQuery} ${company}`;
    if (titleQuery) return titleQuery;
  }
  if (name && company) return `"${name}" ${company}`;
  return name || company || 'Manual search required';
}

function buildApolloPeopleSearchUrl(query = '') {
  const trimmed = String(query || '').trim();
  if (!trimmed) return '';
  return `https://app.apollo.io/#/people?q=${encodeURIComponent(trimmed)}`;
}

function buildApolloQuickStartCommand(query = '') {
  const url = buildApolloPeopleSearchUrl(query);
  if (!url) return '';
  return `open '${url}'`;
}

function isHeldPrepRow(row) {
  const verifiedTitle = String(row?.verified_title || '').trim().toUpperCase();
  const notes = String(row?.verification_notes || '').trim().toLowerCase();
  return verifiedTitle === 'UNFILLABLE' || notes.includes('held or replaced');
}

function rowStatusLabel(row) {
  if (isHeldPrepRow(row)) return 'Held';
  const issues = prepRowIssues(row);
  if (!issues.length) return 'Ready';
  if (issues.length === 1 && issues[0] === 'Apollo Person ID still missing') return 'Ready except Apollo Person ID';
  return issues.join('; ');
}

function googleSearchLink(query = '') {
  const trimmed = String(query || '').trim();
  if (!trimmed) return '';
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function buildWave2Status({ prepRows, prepCsvFile }) {
  const fillableRows = prepRows.filter((row) => !isHeldPrepRow(row));
  const heldRows = prepRows.filter((row) => isHeldPrepRow(row));
  const blockedRows = fillableRows.filter((row) => prepRowIssues(row).length > 0);
  const readyRows = fillableRows.filter((row) => prepRowIssues(row).length === 0);
  const missingApolloRows = fillableRows.filter((row) =>
    prepRowIssues(row).includes('Apollo Person ID still missing'),
  );
  const missingLinkedinRows = fillableRows.filter((row) =>
    prepRowIssues(row).includes('LinkedIn URL still missing'),
  );
  const apolloOnlyBlockedRows = blockedRows.filter((row) => {
    const issues = prepRowIssues(row);
    return issues.length === 1 && issues[0] === 'Apollo Person ID still missing';
  });
  const nextStep = blockedRows.length === 0
    ? 'All fillable rows are ready. Run the merge preview only after `BOOKING_LINK` is armed.'
    : missingApolloRows.length && missingLinkedinRows.length
      ? `Fill LinkedIn URLs and Apollo Person IDs for the ${blockedRows.length} fillable blocked row(s), then rerun this status check.`
      : missingApolloRows.length
        ? `Fill Apollo Person IDs for the ${blockedRows.length} fillable blocked row(s), then rerun this status check.`
        : `Fill LinkedIn URLs for the ${blockedRows.length} fillable blocked row(s), then rerun this status check.`;

  const lines = [
    '# Rootly Wave 2 Packet Status',
    '',
    `- Prep CSV: \`${prepCsvFile}\``,
    `- Total rows: ${prepRows.length}`,
    `- Ready rows: ${readyRows.length}`,
    `- Blocked rows: ${blockedRows.length}`,
    `- Apollo IDs complete: ${fillableRows.length - missingApolloRows.length} / ${fillableRows.length}`,
    `- LinkedIn URLs complete: ${fillableRows.length - missingLinkedinRows.length} / ${fillableRows.length}`,
    `- Apollo-only blocked rows: ${apolloOnlyBlockedRows.length}`,
    `- Fillable blocked rows: ${blockedRows.length}`,
    `- Rows missing Apollo IDs: ${missingApolloRows.length}`,
    `- Fillable rows missing Apollo IDs: ${missingApolloRows.length}`,
    `- Rows missing LinkedIn URLs: ${missingLinkedinRows.length}`,
    `- Rows to hold or replace: ${heldRows.length}`,
    `- Status: ${blockedRows.length ? 'still blocked' : 'ready to merge after BOOKING_LINK'}`,
    '',
    '## Next step',
    '',
    nextStep,
    'Do not merge into the live canonical send queue until `BOOKING_LINK` is armed.',
    '',
    '## Blocked rows',
    '',
  ];

  if (!blockedRows.length) {
    lines.push('No fillable blocked rows remain.', '');
    return `${lines.join('\n')}\n`;
  }

  for (const row of blockedRows) {
    const issues = prepRowIssues(row);
    const linkedin = String(row.linkedin_url || '').trim();
    const query = buildApolloLookupQuery(row);
    const searchLink = googleSearchLink(query);
    const apolloQuickStart = buildApolloQuickStartCommand(query);
    lines.push(`### Row ${row.window_order || '-'} - ${row.name || 'Manual search required'}`, '');
    lines.push(`- Company: ${row.company || 'Unknown company'}`);
    lines.push(`- Title target: ${row.verified_title || row.title || 'Unknown title'}`);
    if (issues.includes('Apollo Person ID still missing')) {
      lines.push('- apollo_person_id is still placeholder');
    }
    lines.push(`- Current LinkedIn URL: ${linkedin ? `\`${linkedin}\`` : 'missing'}`);
    lines.push(`- Suggested search: \`${query}\``);
    if (apolloQuickStart) {
      lines.push(`- Apollo quick-start: \`${apolloQuickStart}\``);
    }
    if (searchLink) {
      lines.push(`- Google link: <${searchLink}>`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

function buildMinimumFillRows(prepRows) {
  const fillableRows = prepRows.filter((row) => !isHeldPrepRow(row));
  const readyForApolloIdRows = fillableRows.filter((row) => {
    const issues = prepRowIssues(row);
    return (
      issues.length === 1 &&
      issues[0] === 'Apollo Person ID still missing' &&
      !isPlaceholderLeadName(row.name, row.company)
    );
  });
  if (readyForApolloIdRows.length) return readyForApolloIdRows;
  return fillableRows.slice(0, Math.min(fillableRows.length, 3));
}

function buildStagingPacket({ rows, prepCsvBase, searchBriefBase, generatedAt }) {
  const lines = [
    '# Rootly Apollo - Wave 2 Staging Packet',
    '',
    `Generated: ${generatedAt}`,
    `Source: gtm-command-center warm-target snapshot (${rows.length} staged accounts)`,
    'Status: prep-only; no sends staged until Wave 1 clears or Destry explicitly approves parallel prep',
    '',
    '---',
    '',
    '## Summary',
    '',
    '| Account | Priority | Intro Score | Via | Lane |',
    '|---|---:|---:|---|---|',
    ...rows.map((row) => `| ${row.account} | ${row.rootly_priority_score} | ${row.intro_score} | ${connectorName(row.via)} | ${row.execution_lane} |`),
    '',
  ];

  rows.forEach((row, index) => {
    lines.push(`## ${index + 1}. ${row.account}`, '');
    lines.push(`- **Connector:** ${connectorLabel(row.via)}`);
    lines.push(`- **Tier:** ${tierLabel(row.rootly_priority_tier)}`);
    lines.push(`- **Why now:** ${row.recommendation_reason || row.suggested_next_step}`);
    lines.push(`- **Suggested angle:** ${row.suggested_angle || row.rationale || 'Compare notes on incident ownership and response coordination.'}`);
    lines.push(`- **Target count:** ${accountLeadTemplates(row).length} leads`);
    lines.push('- **Placeholder rows:**', '');
    lines.push('| Send Order | Name | Company | Title | Apollo Person ID | Safe Opener | Guardrail |');
    lines.push('|---|---|---|---|---|---|---|');
    accountLeadTemplates(row).forEach((template) => {
      lines.push(`| - | - | ${row.account} | ${template.title} | - | ${template.opener} | ${template.guardrail} |`);
    });
    lines.push('');
  });

  lines.push('## How to activate', '');
  lines.push(`1. Open \`${prepCsvBase}\` for the staged lead rows.`);
  lines.push('2. Search Apollo for each suggested title pair and pick the best live match.');
  lines.push('3. Verify LinkedIn URL and current title before turning any placeholder row into a real send row.');
  lines.push(`4. Build the candidate packet plus merged preview with \`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview\`.`);
  lines.push('5. Review the merged preview and replace the live queue files only after `BOOKING_LINK` is armed.');
  lines.push(`6. Re-run \`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_next_apollo_send.py --all\` after the merge.`);
  lines.push('');
  lines.push('## Reuse');
  lines.push('');
  lines.push(`- Search brief: \`${searchBriefBase}\``);
  lines.push('- Reply kit: `rootly_apollo_followup_reply_kit_2026-06-22.md`');
  lines.push('- Call prep: `rootly_apollo_call_prep_discovery_brief_2026-06-22.md`');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildSearchBrief({ rows, prepRows, prepCsvBase, generatedAt }) {
  const lines = [
    '# Rootly Apollo - Wave 2 Search Brief',
    '',
    `Generated: ${toDateTag(generatedAt)}`,
    `Source prep CSV: \`${prepCsvBase}\``,
    'Canonical target CSV (output): `rootly_pd_apollo_canonical_short_window_packet_<date>.csv`',
    '',
    'One-time usage per row:',
    '1. Paste the Apollo search query into Apollo.',
    '2. Find the best active lead at the account.',
    '3. Copy the Apollo Person ID and LinkedIn URL into the prep CSV.',
    '4. Verify the current title matches the guardrail before merge.',
    `5. Run \`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview\` once the prep CSV is fully filled.`,
    '6. Review the merged preview and replace the live queue files only after `BOOKING_LINK` is armed.',
    '7. Run `rootly_next_apollo_send.py --all` after the canonical packet is updated.',
    '',
  ];

  rows.forEach((row, index) => {
    const templates = accountLeadTemplates(row);
    const start = index * templates.length + 1;
    const end = start + templates.length - 1;
    const accountPrepRows = prepRows.slice(start - 1, end);
    lines.push(`## ${row.account} (rows ${start}-${end} in prep CSV)`, '');
    lines.push(`Account connector: ${connectorLabel(row.via)}  `);
    lines.push(`Tier notes: ${tierLabel(row.rootly_priority_tier)}`, '');
    accountPrepRows.forEach((prepRow, templateIndex) => {
      const query = buildApolloLookupQuery(prepRow);
      lines.push(`Row ${start + templateIndex} - Lead target: ${prepRow.title}`);
      lines.push('- Title check required: yes');
      lines.push(`- Apollo search query: \`${query}\``);
      lines.push(`- Safe opener: \`${prepRow.safe_opener}\``);
      lines.push(`- Guardrail: ${prepRow.guardrail}`);
      lines.push('- Log command operator note: keep the generated wave2 placeholder until the real lead is confirmed.');
      lines.push('');
    });
  });

  lines.push('## Done checklist', '');
  lines.push('- [ ] Update `apollo_person_id` in the prep CSV for each selected row');
  lines.push('- [ ] Confirm `linkedin_url` matches the selected lead');
  lines.push('- [ ] Confirm live title matches the target lane above');
  lines.push('- [ ] Run `build_rootly_wave2_candidate_packet.py --merge-preview` to generate candidate and merged-preview files');
  lines.push('- [ ] Replace the live canonical/manual queue files only after `BOOKING_LINK` is armed and still passes the live URL check');
  lines.push(`- [ ] Run \`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_next_apollo_send.py --all\` to confirm queue state`);
  lines.push('- [ ] Execute sends only from the approved Rootly identity or approved provider bridge');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildFillGuide({ rows, prepCsvBase, prepRows }) {
  const readyRows = prepRows.filter((row) => prepRowIssues(row).length === 0).length;
  const missingApolloRows = prepRows.filter((row) => prepRowIssues(row).includes('Apollo Person ID still missing')).length;
  const missingLinkedinRows = prepRows.filter((row) => prepRowIssues(row).includes('LinkedIn URL still missing')).length;
  const lines = [
    '# Rootly Wave 2 - One-Sheet Fill Guide',
    '',
    '_Use this when you have 10-15 minutes and want to advance Wave 2._',
    '',
    '## Status',
    `- Prep CSV: \`${prepCsvBase}\``,
    '- Lookup CSV: `rootly_pd_wave2_apollo_lookup_sheet_latest.csv`',
    `- Operator note: \`${OPERATOR_NOTE_PATH}\``,
    `- Generated packet: \`${FILL_SESSION_PACKET_PATH}\``,
    `- Current ready rows: ${readyRows} / ${prepRows.length}`,
    `- Rows still missing Apollo Person ID: ${missingApolloRows}`,
    `- Rows still missing LinkedIn URL: ${missingLinkedinRows}`,
    '',
    '## Fill Order (fastest path)',
    'Run in this account order. Each row should take about 60-90 seconds in Apollo.',
    '',
  ];

  let rowNumber = 1;
  for (const row of rows) {
    lines.push(`### ${row.account}`);
    lines.push(`- Connector: ${connectorLabel(row.via)}`);
    lines.push(`- Why now: ${row.recommendation_reason || row.suggested_next_step}`);
    lines.push(`- Angle: ${row.suggested_angle || row.rationale || 'Compare notes on incident ownership and response coordination.'}`);
    lines.push('');
    for (const template of accountLeadTemplates(row)) {
      const prepRow = prepRows[rowNumber - 1];
      const issues = prepRowIssues(prepRow);
      lines.push(`#### Row ${rowNumber} - ${prepRow.name}`);
      lines.push(`- Title target: ${prepRow.title}`);
      lines.push(`- Apollo search: \`${buildApolloLookupQuery(prepRow)}\``);
      lines.push(`- Current blocker: ${issues.length ? issues.join('; ') : 'none'}.`);
      lines.push(`- Fill column 6 with \`apollo_person_id\`${issues.includes('Apollo Person ID still missing') ? '.' : ' only if the current ID is wrong.'}`);
      lines.push(`- Fill column 7 with the matching LinkedIn profile URL${issues.includes('LinkedIn URL still missing') ? '.' : ' only if the current URL is wrong.'}`);
      if (prepRow.linkedin_url) lines.push(`- Current LinkedIn: \`${prepRow.linkedin_url}\``);
      if (prepRow.verified_title) lines.push(`- Verified title so far: ${prepRow.verified_title}`);
      if (prepRow.verification_notes) lines.push(`- Verification note: ${prepRow.verification_notes}`);
      lines.push(`- Title-check: ${prepRow.title}.`);
      lines.push(`- Guardrail: ${template.guardrail}`);
      lines.push('');
      rowNumber += 1;
    }
  }

  lines.push('## After all rows are filled', '');
  lines.push('1. Re-run the status check:');
  lines.push('   ```bash');
  lines.push(`   python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md`);
  lines.push('   ```');
  lines.push('   Expected: ready rows should match the full staged row count.');
  lines.push('');
  lines.push('2. Build and review the merged preview:');
  lines.push('   ```bash');
  lines.push(`   python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview`);
  lines.push('   ```');
  lines.push('');
  lines.push('3. Only after `BOOKING_LINK` is armed, replace the live queue files.');
  lines.push('');
  lines.push('## Safety');
  lines.push('- Do not merge into the live canonical queue until Wave 1 clears or Destry explicitly approves parallel prep.');
  lines.push('- Do not send anything. This is prep only.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildLookupSheet({ prepRows, prepCsvBase, generatedAt }) {
  const lines = [
    '# Rootly Wave 2 — Apollo ID Lookup Sheet (One-Session Fill)',
    '',
    '**Use:** Open Apollo (app.apollo.io), paste each search query into the people search, click the best matching active profile, copy the Person ID from the URL (`/people/<ID>/`), paste into column 6 of the prep CSV, confirm title, then move to the next row.',
    '',
    `**Generated:** ${generatedAt}`,
    `**Prep CSV:** \`${prepCsvBase}\`  `,
    '**Lookup CSV:** `rootly_pd_wave2_apollo_lookup_sheet_latest.csv`  ',
    `**Operator note:** \`${OPERATOR_NOTE_PATH}\`  `,
    `**Generated packet:** \`${FILL_SESSION_PACKET_PATH}\`  `,
    `**Status after fill:** \`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md\``,
    '',
    '---',
    '',
    '| Order | Company | Name | Title Target | LinkedIn URL | Apollo Search Query | Notes |',
    '|-------|---------|------|-------------|--------------|-------------------|-------|',
  ];

  for (const row of prepRows) {
    const order = String(row.window_order || '').trim() || '-';
    const company = String(row.company || '').trim() || '-';
    const name = String(row.name || '').trim() || '-';
    const title = String(row.title || '').trim() || '-';
    const linkedin = String(row.linkedin_url || '').trim() || '_(blank)_';
    const notes = String(row.verification_notes || '').trim() || String(row.verified_title || '').trim() || 'Verify live title in Apollo.';
    const query = buildApolloLookupQuery(row);
    lines.push(`| ${order} | ${company} | ${name} | ${title} | ${linkedin} | ${query} | ${notes} |`);
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## After All Fillable Rows Are Filled');
  lines.push('');
  lines.push('```bash');
  lines.push('# Confirm ready count');
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md`);
  lines.push('');
  lines.push('# Build merged preview (do NOT replace live queue until BOOKING_LINK is armed)');
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview`);
  lines.push('```');
  lines.push('');
  lines.push('## Safety Guardrails');
  lines.push('');
  lines.push('- Do not merge into the live canonical queue until `BOOKING_LINK` is armed.');
  lines.push('- Do not send anything. This is prep only.');
  lines.push('- Rows with blank LinkedIn URLs or unfillable roles should stay held until replaced or explicitly reworked.');
  lines.push('- Title-check each row in Apollo before merging. Public-web verification is only a starting point.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildLookupCsvRows(prepRows) {
  return prepRows.map((row) => {
    const issues = prepRowIssues(row);
    const company = String(row.company || '').trim();
    const name = String(row.name || '').trim();
    const verifiedTitle = String(row.verified_title || '').trim();
    const notes = String(row.verification_notes || '').trim();
    const isHeld = verifiedTitle.toUpperCase() === 'UNFILLABLE' || notes.toLowerCase().includes('held or replaced');
    const apolloPersonId = String(row.apollo_person_id || '').trim();
    const query = buildApolloLookupQuery(row);
    return {
      order: String(row.window_order || '').trim() || '',
      company,
      name,
      title_target: String(row.title || '').trim(),
      linkedin_url: String(row.linkedin_url || '').trim(),
      apollo_search_query: query,
      apollo_person_id: apolloPersonId === 'APOLLO_SEARCH_REQUIRED' ? '' : apolloPersonId,
      status: isHeld ? 'held' : (issues.length ? 'needs_fill' : 'ready'),
      verified_title: verifiedTitle,
      verification_notes: notes,
      is_held: isHeld ? 'yes' : 'no',
    };
  });
}

function buildFillSessionPacket({ prepRows, generatedAt }) {
  const heldRows = prepRows.filter((row) => isHeldPrepRow(row));
  const fillableRows = prepRows.filter((row) => !heldRows.includes(row));
  const lines = [
    `# Rootly Wave 2 — Operator Fill Session Packet (${fillableRows.length} Fillable Rows)`,
    '',
    '**Use:** One-session Apollo Person ID fill pass from the approved Rootly/Apollo identity.',
    `**Generated:** ${generatedAt}`,
    '**Prep CSV:** `rootly_pd_wave2_apollo_send_prep_latest.csv`',
    '**Gate:** Do not merge into the live queue until `BOOKING_LINK` is armed.',
    '',
    '## Fill Session Checklist',
    '',
    'For each row below:',
    '1. Open Apollo people search.',
    '2. Paste the query shown below.',
    '3. Pick the best active profile and copy the Person ID from `/people/<ID>/`.',
    '4. Paste it into column 6 (`apollo_person_id`) of `rootly_pd_wave2_apollo_send_prep_latest.csv`.',
    '5. Confirm the live title still fits the verified-title note or guardrail before moving on.',
    'Optional: if you captured IDs into a patch CSV first, apply it with `python3 ~/.openclaw/workspace/rootly_pd_targets/apply_rootly_wave2_fill_patch.py --patch-csv <PATCH.csv>`.',
    '',
    '## Fill Queue',
    '',
  ];

  for (const row of fillableRows) {
    const query = buildApolloLookupQuery(row);
    lines.push(`### Row ${row.window_order || '-'} — ${row.name || 'Manual search required'} (${row.company || 'Unknown company'})`, '');
    lines.push(`- Title target: ${String(row.title || '').trim() || '-'}`);
    lines.push(`- Apollo search query: \`${query}\``);
    if (String(row.verified_title || '').trim()) lines.push(`- Verified title: ${String(row.verified_title || '').trim()}`);
    if (String(row.linkedin_url || '').trim()) lines.push(`- LinkedIn: ${String(row.linkedin_url || '').trim()}`);
    if (String(row.verification_notes || '').trim()) lines.push(`- Notes: ${String(row.verification_notes || '').trim()}`);
    if (String(row.guardrail || '').trim()) lines.push(`- Guardrail: ${String(row.guardrail || '').trim()}`);
    lines.push('');
  }

  if (heldRows.length) {
    lines.push('## Held Rows', '');
    for (const row of heldRows) {
      lines.push(`- Row ${row.window_order || '-'} — ${row.name || 'Held row'} (${row.company || 'Unknown company'}): ${row.verification_notes || 'Hold or replace before lookup.'}`);
    }
    lines.push('');
  }

  lines.push('## After Fill', '');
  lines.push('```bash');
  lines.push(`# Optional: apply a prepared patch CSV instead of hand-editing the prep sheet`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/apply_rootly_wave2_fill_patch.py`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview`);
  lines.push('```');
  lines.push('');
  lines.push('Only merge into the live queue after `BOOKING_LINK` is armed.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildFillSessionOnePager({ prepRows, generatedAt }) {
  const heldRows = prepRows.filter((row) => isHeldPrepRow(row));
  const fillableRows = prepRows.filter((row) => !heldRows.includes(row));
  const lines = [
    `# Rootly Wave 2 — Apollo Fill Session One-Pager (${toDateTag(generatedAt)})`,
    '',
    'Use this as the single operator read. Paste each query into Apollo people search, open the best active profile, then copy the Person ID from the profile URL.',
    'Row status and quick-start commands here replace file-hopping.',
    '',
    '---',
    '',
    '## Fill Status',
    '',
    '| Row | Company | Name | Current status |',
    '|---|---|---|---|',
    ...fillableRows.map((row) => `| ${row.window_order || '-'} | ${row.company || '-'} | ${row.name || '-'} | ${rowStatusLabel(row)} |`),
    '',
  ];

  if (heldRows.length) {
    lines.push(`Held row${heldRows.length === 1 ? '' : 's'} to keep out of this fill pass: ${heldRows.map((row) => row.name || `Row ${row.window_order || '-'}`).join(', ')}.`, '');
  }

  lines.push('## Apollo Search + Paste Commands', '');
  lines.push('Use these to start the search step fast.', '');

  for (const row of fillableRows) {
    const query = buildApolloLookupQuery(row);
    const quickStartUrl = buildApolloPeopleSearchUrl(query);
    lines.push(`### Row ${row.window_order || '-'} — ${row.name || 'Manual search required'} (${row.company || 'Unknown company'})`, '');
    lines.push(`Title target: ${String(row.title || '').trim() || '-'}`);
    if (String(row.linkedin_url || '').trim()) lines.push(`LinkedIn: ${String(row.linkedin_url || '').trim()}`);
    lines.push(`Apollo query: \`${query}\``);
    if (String(row.verified_title || '').trim()) lines.push(`Verified title: ${String(row.verified_title || '').trim()}`);
    if (String(row.verification_notes || '').trim()) lines.push(`Note: ${String(row.verification_notes || '').trim()}`);
    if (String(row.guardrail || '').trim()) lines.push(`Guardrail: ${String(row.guardrail || '').trim()}`);
    lines.push('');
    lines.push('Quick-start:');
    lines.push(`\`open '${quickStartUrl}'\``);
    lines.push('');
  }

  if (heldRows.length) {
    lines.push('## Held Row', '');
    for (const row of heldRows) {
      lines.push(`- Row ${row.window_order || '-'} — ${row.name || 'Held row'} (${row.company || 'Unknown company'}): ${row.verification_notes || 'Hold or replace before lookup.'}`);
    }
    lines.push('');
  }

  lines.push('## Post-Fill Steps', '');
  lines.push('1. Paste each found Person ID into `rootly_pd_wave2_apollo_send_prep_latest.csv` column `apollo_person_id`.');
  lines.push('2. Title-check live in Apollo before leaving the row.');
  lines.push('3. Run readiness:');
  lines.push(`\`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only\``);
  lines.push('4. Only after `BOOKING_LINK` is armed, run:');
  lines.push(`\`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview\``);
  lines.push('');
  lines.push('If Apollo URLs do not open from the current Mac session, follow the sequential query flow instead.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildMinimumFillPass({ prepRows }) {
  const minimumFillRows = buildMinimumFillRows(prepRows);
  const selectedRowKeys = new Set(minimumFillRows.map((row) => String(row.window_order || '')));
  const heldRows = prepRows.filter((row) => isHeldPrepRow(row));
  const deferredRows = prepRows.filter((row) => !isHeldPrepRow(row) && !selectedRowKeys.has(String(row.window_order || '')));
  const lines = [
    '# Rootly Wave 2 — Minimum Apollo ID Pass',
    '',
    'Prep CSV: `~/.openclaw/workspace/rootly_pd_targets/rootly_pd_wave2_apollo_send_prep_latest.csv`',
    `Status check: \`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md\``,
    '',
    '## Find now',
    '',
  ];

  minimumFillRows.forEach((row, index) => {
    const query = buildApolloLookupQuery(row);
    const apolloQuickStart = buildApolloQuickStartCommand(query);
    lines.push(`${index + 1}. ${row.name || `Row ${row.window_order || '-'}`} — ${String(row.title || '').trim() || 'Title check required'}`);
    lines.push(`   Apollo query: \`${query}\``);
    if (apolloQuickStart) lines.push(`   Quick-start: \`${apolloQuickStart}\``);
    if (String(row.linkedin_url || '').trim()) lines.push(`   LinkedIn: ${String(row.linkedin_url || '').trim()}`);
    if (String(row.verified_title || '').trim()) lines.push(`   Verified title: ${String(row.verified_title || '').trim()}`);
    lines.push('   Open the best active profile, copy the ID from `/people/<ID>/`, paste it into column 6.');
    if (String(row.guardrail || '').trim()) lines.push(`   Guardrail: ${String(row.guardrail || '').trim()}`);
    lines.push('');
  });

  if (deferredRows.length) {
    lines.push('## Leave for the longer pass', '');
    deferredRows.forEach((row, index) => {
      lines.push(`${index + 1}. ${row.name || `Row ${row.window_order || '-'}`} — ${rowStatusLabel(row)}`);
      lines.push(`   Query when you come back: \`${buildApolloLookupQuery(row)}\``);
    });
    lines.push('');
  }

  if (heldRows.length) {
    lines.push('## Decision now', '');
    heldRows.forEach((row, index) => {
      lines.push(`${index + 1}. ${row.name || `Row ${row.window_order || '-'}`} — ${row.verification_notes || 'Hold or replace before merge.'}`);
    });
    lines.push('');
  }

  lines.push('## Stop rule');
  lines.push('Do not merge into the live queue until `BOOKING_LINK` is armed.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function buildExecutionPacket({ prepRows, generatedAt }) {
  const readyRows = prepRows.filter((row) => prepRowIssues(row).length === 0).length;
  const linkedinReadyRows = prepRows.filter((row) => !prepRowIssues(row).includes('LinkedIn URL still missing')).length;
  const apolloReadyRows = prepRows.filter((row) => !prepRowIssues(row).includes('Apollo Person ID still missing')).length;
  const heldRows = prepRows.filter((row) => isHeldPrepRow(row));
  const fillableRows = prepRows.filter((row) => !heldRows.includes(row));
  const lines = [
    '# Rootly Wave 2 + Wave 1 - 10-Minute Execution Packet',
    '',
    `_Generated: ${generatedAt} | Purpose: single-sit unblock_`,
    '_Latest prep CSV: `rootly_pd_wave2_apollo_send_prep_latest.csv`_',
    '_Lookup CSV: `rootly_pd_wave2_apollo_lookup_sheet_latest.csv`_',
    `_Operator note: \`${OPERATOR_NOTE_PATH}\`_`,
    `_Generated packet: \`${FILL_SESSION_PACKET_PATH}\`_`,
    '_Lookup sheet: `rootly_pd_wave2_apollo_lookup_sheet_latest.md`_',
    '',
    '---',
    '## Wave 1: Arm booking link first (~2 min)',
    '',
    '**This is still the only blocker for the live Wave 1 send queue. Do this before any Wave 2 merge work.**',
    '',
    `1. If you still need the real public 20-minute Rootly link, start here: \`${ROOTLY_BOOKING_PACKET_PATH}\`.`,
    `2. Copy the real Rootly 20-minute link to the clipboard, then run \`python3 ${ROOTLY_UNBLOCK_WRAPPER_PATH} --clipboard\`.`,
    `3. Verify with \`python3 ${ROOTLY_GATE_STATUS_PATH}\` until it shows \`State: ready_to_send\` and \`Booking link armed: yes\`.`,
    '',
    'Do not use an inferred, draft, or 404 link. If the URL is already known-good but the check is slow, add `--skip-url-check` to the clipboard command.',
    '',
    '---',
    '## Wave 2: Fill Apollo Person IDs (~8-10 min)',
    '',
    '**Only prep/fill here until the booking-link gate clears.**',
    '',
    `**Status:** ${readyRows}/${prepRows.length} rows ready. ${linkedinReadyRows}/${prepRows.length} LinkedIn URLs filled. ${apolloReadyRows}/${prepRows.length} Apollo IDs filled.${heldRows.length ? ` ${heldRows.length} row(s) still held.` : ''}`,
    '',
    `### ${fillableRows.length} fillable rows`,
    '',
    '| # | Company | Name | Title (best known) | LinkedIn | Apollo search query |',
    '|---|---|---|---|---|---|',
    ...fillableRows.map((row, index) => {
      const title = String(row.verified_title || '').trim() || String(row.title || '').trim() || '-';
      const linkedin = String(row.linkedin_url || '').trim() || '_(blank)_';
      const query = buildApolloLookupQuery(row);
      return `| ${index + 1} | ${row.company} | ${row.name} | ${title} | ${linkedin} | \`${query}\` |`;
    }),
    '',
  ];

  if (heldRows.length) {
    lines.push('### Held rows', '');
    lines.push('| # | Company | Name | Status |');
    lines.push('|---|---|---|---|');
    heldRows.forEach((row) => {
      lines.push(`| ${row.window_order || '-'} | ${row.company} | ${row.name} | ${row.verification_notes || 'Hold or replace before lookup.'} |`);
    });
    lines.push('');
  }

  lines.push('### Per-row steps', '');
  lines.push('1. Search Apollo with the query from the table or use the latest lookup sheet.');
  lines.push('2. Open the best active profile and copy the Person ID from `/people/<ID>/`.');
  lines.push('3. Paste it into column 6 (`apollo_person_id`) in `rootly_pd_wave2_apollo_send_prep_latest.csv`.');
  lines.push('4. Confirm the live title still fits the guardrail before moving on.');
  lines.push('Optional: if you filled a patch CSV instead, run `python3 ~/.openclaw/workspace/rootly_pd_targets/apply_rootly_wave2_fill_patch.py --patch-csv <PATCH.csv>` before the status check.');
  lines.push('');
  lines.push('### After fill', '');
  lines.push('```bash');
  lines.push(`# Optional: apply a prepared patch CSV first`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/apply_rootly_wave2_fill_patch.py`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview`);
  lines.push('```');
  lines.push('');
  lines.push('Do not merge into the live canonical queue until the booking-link gate is clear or Destry explicitly approves parallel prep.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

export function writeRootlyApolloWave2Artifacts({
  warmTargets,
  rootlyTargetsDir = envOrDefault('ROOTLY_TARGETS_DIR', DEFAULT_ROOTLY_TARGETS_DIR),
  generatedAt = new Date().toISOString(),
  accountLimit = DEFAULT_ACCOUNT_LIMIT,
} = {}) {
  const stagedAccounts = (warmTargets?.actionableRows || [])
    .filter((row) => row.execution_lane === 'stage_new_packet')
    .slice(0, accountLimit);

  fs.mkdirSync(rootlyTargetsDir, { recursive: true });
  const dateTag = toDateTag(generatedAt);
  const prepCsvBase = `rootly_pd_wave2_apollo_send_prep_${dateTag}.csv`;
  const stagingPacketBase = `rootly_pd_wave2_staging_packet_${dateTag}.md`;
  const searchBriefBase = `rootly_pd_wave2_apollo_search_brief_${dateTag}.md`;
  const fillGuideBase = `rootly_pd_wave2_fill_guide_${dateTag}.md`;
  const lookupSheetBase = `rootly_pd_wave2_apollo_lookup_sheet_${dateTag}.md`;
  const lookupCsvBase = `rootly_pd_wave2_apollo_lookup_sheet_${dateTag}.csv`;
  const fillSessionPacketBase = `rootly_wave2_fill_session_packet_${dateTag}.md`;
  const executionPacketBase = `rootly_wave2_execution_packet_${dateTag}.md`;
  const fillSessionOnePagerBase = `rootly_pd_wave2_apollo_fill_session_one_pager_${dateTag}.md`;
  const minimumFillPassBase = `ROOTLY_WAVE2_MINIMUM_FILL_PASS_${dateTag}.md`;
  const statusBase = `rootly_pd_wave2_packet_status_${dateTag}.md`;
  const prepCsvFile = path.join(rootlyTargetsDir, prepCsvBase);
  const stagingPacketFile = path.join(rootlyTargetsDir, stagingPacketBase);
  const searchBriefFile = path.join(rootlyTargetsDir, searchBriefBase);
  const fillGuideFile = path.join(rootlyTargetsDir, fillGuideBase);
  const lookupSheetFile = path.join(rootlyTargetsDir, lookupSheetBase);
  const lookupCsvFile = path.join(rootlyTargetsDir, lookupCsvBase);
  const fillSessionPacketFile = path.join(rootlyTargetsDir, fillSessionPacketBase);
  const executionPacketFile = path.join(rootlyTargetsDir, executionPacketBase);
  const fillSessionOnePagerFile = path.join(rootlyTargetsDir, fillSessionOnePagerBase);
  const minimumFillPassFile = path.join(rootlyTargetsDir, minimumFillPassBase);
  const statusFile = path.join(rootlyTargetsDir, statusBase);
  const latestPrepCsvFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_apollo_send_prep_latest.csv');
  const latestStagingPacketFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_staging_packet_latest.md');
  const latestSearchBriefFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_apollo_search_brief_latest.md');
  const latestFillGuideFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_fill_guide_latest.md');
  const latestLookupSheetFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.md');
  const latestLookupCsvFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.csv');
  const latestFillSessionPacketFile = path.join(rootlyTargetsDir, 'rootly_wave2_fill_session_packet_latest.md');
  const latestExecutionPacketFile = path.join(rootlyTargetsDir, 'rootly_wave2_execution_packet_latest.md');
  const latestFillSessionOnePagerFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_apollo_fill_session_one_pager_latest.md');
  const latestMinimumFillPassFile = path.join(rootlyTargetsDir, 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest.md');
  const latestStatusFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_packet_status_latest.md');
  const legacyLatestFillSessionPacketFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_fill_session_packet_latest.md');
  const legacyLatestExecutionPacketFile = path.join(rootlyTargetsDir, 'rootly_pd_wave2_execution_packet_latest.md');

  const prepRows = mergeExistingPrepRows(buildPrepRows(stagedAccounts, rootlyTargetsDir), rootlyTargetsDir);
  const prepCsv = stringifyCsv(prepRows, PREP_CSV_FIELDS);
  const stagingPacket = buildStagingPacket({
    rows: stagedAccounts,
    prepCsvBase,
    searchBriefBase,
    generatedAt,
  });
  const searchBrief = buildSearchBrief({
    rows: stagedAccounts,
    prepRows,
    prepCsvBase,
    generatedAt,
  });
  const fillGuide = buildFillGuide({
    rows: stagedAccounts,
    prepCsvBase,
    prepRows,
  });
  const lookupSheet = buildLookupSheet({
    prepRows,
    prepCsvBase,
    generatedAt,
  });
  const lookupCsv = stringifyCsv(buildLookupCsvRows(prepRows), LOOKUP_CSV_FIELDS);
  const fillSessionPacket = buildFillSessionPacket({
    prepRows,
    generatedAt,
  });
  const fillSessionOnePager = buildFillSessionOnePager({
    prepRows,
    generatedAt,
  });
  const minimumFillPass = buildMinimumFillPass({
    prepRows,
  });
  const status = buildWave2Status({
    prepRows,
    prepCsvFile: latestPrepCsvFile,
  });
  const executionPacket = buildExecutionPacket({
    prepRows,
    generatedAt,
  });

  fs.writeFileSync(prepCsvFile, prepCsv);
  fs.writeFileSync(stagingPacketFile, stagingPacket);
  fs.writeFileSync(searchBriefFile, searchBrief);
  fs.writeFileSync(fillGuideFile, fillGuide);
  fs.writeFileSync(lookupSheetFile, lookupSheet);
  fs.writeFileSync(lookupCsvFile, lookupCsv);
  fs.writeFileSync(fillSessionPacketFile, fillSessionPacket);
  fs.writeFileSync(fillSessionOnePagerFile, fillSessionOnePager);
  fs.writeFileSync(minimumFillPassFile, minimumFillPass);
  fs.writeFileSync(statusFile, status);
  fs.writeFileSync(executionPacketFile, executionPacket);
  fs.writeFileSync(latestPrepCsvFile, prepCsv);
  fs.writeFileSync(latestStagingPacketFile, stagingPacket);
  fs.writeFileSync(latestSearchBriefFile, searchBrief);
  fs.writeFileSync(latestFillGuideFile, fillGuide);
  fs.writeFileSync(latestLookupSheetFile, lookupSheet);
  fs.writeFileSync(latestLookupCsvFile, lookupCsv);
  fs.writeFileSync(latestFillSessionPacketFile, fillSessionPacket);
  fs.writeFileSync(latestFillSessionOnePagerFile, fillSessionOnePager);
  fs.writeFileSync(latestMinimumFillPassFile, minimumFillPass);
  fs.writeFileSync(latestStatusFile, status);
  fs.writeFileSync(latestExecutionPacketFile, executionPacket);
  fs.writeFileSync(legacyLatestFillSessionPacketFile, fillSessionPacket);
  fs.writeFileSync(legacyLatestExecutionPacketFile, executionPacket);

  return {
    generatedAt,
    stagedAccounts: stagedAccounts.map((row) => ({
      account: row.account,
      connector: connectorLabel(row.via),
      priority: row.rootly_priority_score,
      lane: row.execution_lane,
    })),
    prepCsvFile,
    stagingPacketFile,
    searchBriefFile,
    fillGuideFile,
    lookupSheetFile,
    lookupCsvFile,
    fillSessionPacketFile,
    fillSessionOnePagerFile,
    minimumFillPassFile,
    statusFile,
    executionPacketFile,
    latestPrepCsvFile,
    latestStagingPacketFile,
    latestSearchBriefFile,
    latestFillGuideFile,
    latestLookupSheetFile,
    latestLookupCsvFile,
    latestFillSessionPacketFile,
    latestFillSessionOnePagerFile,
    latestMinimumFillPassFile,
    latestStatusFile,
    latestExecutionPacketFile,
    legacyLatestFillSessionPacketFile,
    legacyLatestExecutionPacketFile,
    prepRowCount: prepRows.length,
  };
}
