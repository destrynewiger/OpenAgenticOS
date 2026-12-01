import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function homeDir() {
  return os.homedir();
}

function defaultRootlyTargetsDir() {
  return path.join(homeDir(), '.openclaw', 'workspace', 'rootly_pd_targets');
}

function hermesWorkspaceDir() {
  return path.join(homeDir(), 'hermes-workspace');
}

const DEFAULT_ROOTLY_TARGETS_DIR = defaultRootlyTargetsDir();

function bookingLinkCreationPacketPath() {
  return path.join(hermesWorkspaceDir(), 'state', 'ROOTLY_BOOKING_LINK_CREATION_PACKET_latest.md');
}

function rootlyApolloUnblockWrapperPath() {
  return path.join(hermesWorkspaceDir(), 'automation', 'rootly_apollo_unblock_and_next3.py');
}

function rootlyApolloGateStatusPath() {
  return path.join(hermesWorkspaceDir(), 'automation', 'rootly_apollo_gate_status.py');
}

function rootlyWave2ApplyApolloIdsPath() {
  return path.join(hermesWorkspaceDir(), 'automation', 'rootly_wave2_apply_apollo_ids.py');
}

function rootlyWave2FillSessionNotePath() {
  return path.join(hermesWorkspaceDir(), 'state', 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest.md');
}

function envOrDefault(name, fallback) {
  return String(process.env[name] || '').trim() || fallback;
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function findFirstMatch(text, pattern) {
  const match = String(text || '').match(pattern);
  return match ? match[1].trim() : '';
}

function extractSection(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(text || '').match(new RegExp(`## ${escaped}\\r?\\n(?:\\r?\\n)?([\\s\\S]*?)(?=\\r?\\n## |$)`));
  return match ? match[1].trim() : '';
}

function extractCodeBlockAfterLabel(block, label) {
  const match = String(block || '').match(new RegExp(`- ${label}:\\n\\s+\`([^\`]+)\``));
  return match ? match[1].trim() : '';
}

function extractQueueRow(queueText) {
  const match = String(queueText || '').match(/### 1\)\s+([^\n]+)\n([\s\S]*?)(?=\n### |\n## |$)/);
  if (!match) return null;
  const label = match[1].trim();
  const block = match[2];
  const [name = '', company = ''] = label.split(' — ').map((part) => part.trim());
  return {
    label,
    name,
    company,
    title: findFirstMatch(block, /- Title:\s+`([^`]+)`/),
    apolloId: findFirstMatch(block, /- Apollo ID:\s+`([^`]+)`/),
    recommendedChannel: findFirstMatch(block, /- Recommended channel:\s+`([^`]+)`/),
    titleCheckRequired: findFirstMatch(block, /- Title check required:\s+`([^`]+)`/),
    opener: extractCodeBlockAfterLabel(block, 'Opener'),
    logCommand: extractCodeBlockAfterLabel(block, 'Log command'),
  };
}

function extractIndentedCommand(section, label) {
  const match = String(section || '').match(new RegExp(`- ${label}\\n\\s+\`([^\`]+)\``));
  return match ? match[1].trim() : '';
}

function resolveBookingLinkCreationPacket() {
  const latestPacketPath = bookingLinkCreationPacketPath();
  if (fs.existsSync(latestPacketPath)) {
    return latestPacketPath;
  }
  const stateDir = path.join(hermesWorkspaceDir(), 'state');
  if (!fs.existsSync(stateDir)) {
    return latestPacketPath;
  }
  const matches = fs.readdirSync(stateDir)
    .filter((name) => /^ROOTLY_BOOKING_LINK_CREATION_PACKET_\d{4}-\d{2}-\d{2}\.md$/.test(name))
    .sort();
  return matches.length
    ? path.join(stateDir, matches.at(-1))
    : latestPacketPath;
}

function parseProviderSnapshot(queueText) {
  const sectionMatch = String(queueText || '').match(/## Provider readiness snapshot\r?\n([\s\S]*?)(?=\r?\n## |$)/);
  const section = sectionMatch ? sectionMatch[1].trim() : '';
  return {
    bookingLinkArmed: findFirstMatch(section, /- Booking link armed:\s+`([^`]+)`/),
    bookingPacket: findFirstMatch(section, /- Booking packet:\s+`([^`]+)`/),
    bookingBlocker: findFirstMatch(section, /- Current booking blocker:\s+([^\n]+)/),
    bookingArmCommand: extractIndentedCommand(section, 'Next step: arm the packet with the real 20-min Rootly booking link'),
    providerEnvReady: findFirstMatch(section, /- Provider env ready:\s+`([^`]+)`/),
    placeholderKeys: findFirstMatch(section, /- Placeholder keys still present:\s+([^\n]+)/),
    providerBlocker: findFirstMatch(section, /- Current provider blocker:\s+([^\n]+)/),
    openEnvCommand: extractIndentedCommand(section, 'Next step: Open provider env and fill the remaining approved ROOTLY_PROVIDER_\\* URLs'),
    startBridgeCommand: extractIndentedCommand(section, 'Next step: Start the local status-only bridge after the env is filled'),
  };
}

function parseReadinessCommands(readinessText) {
  const sectionMatch = String(readinessText || '').match(/## Copy\/paste next commands\r?\n([\s\S]*?)(?=\r?\n## |$)/);
  const section = sectionMatch ? sectionMatch[1].trim() : '';
  return {
    refreshHandoffCommand: extractIndentedCommand(section, 'Refresh the latest Rootly Apollo handoff artifacts before any live send window:'),
    rerunStatusCommand: extractIndentedCommand(section, 'Re-run status-only provider check after env is ready:'),
  };
}

function parseWave2Rows(statusText) {
  const section = extractSection(statusText, 'Blocked rows');
  const blocks = section ? section.split(/\n(?=### Row )/) : [];
  return blocks
    .map((block) => {
      const rowMatch = String(block).match(/### Row (\d+) - ([^\n]+)/);
      const rowLabel = rowMatch ? `Row ${rowMatch[1]} - ${rowMatch[2]}` : '';
      if (!rowLabel) return null;
      const company = findFirstMatch(block, /- Company:\s+([^\n]+)/);
      const title = findFirstMatch(block, /- Title target:\s+([^\n]+)/);
      const linkedinMatch = String(block).match(/- Current LinkedIn URL:\s+(?:`([^`]+)`|([^\n]+))/);
      const linkedin = linkedinMatch ? (linkedinMatch[1] || linkedinMatch[2] || '').trim() : '';
      const apolloMissing = /apollo_person_id is still placeholder/i.test(block);
      const hold = /row should be held or replaced/i.test(block);
      const rowNumber = Number(rowMatch[1]);
      const name = rowMatch[2].trim();
      return {
        rowNumber,
        name,
        company,
        title,
        linkedin: linkedin && linkedin !== 'missing' ? linkedin : 'missing',
        apollo: hold ? 'hold' : (apolloMissing ? 'missing' : 'filled'),
      };
    })
    .filter(Boolean);
}

function parseWave2Summary(statusText) {
  return {
    prepCsv: findFirstMatch(statusText, /- Prep CSV:\s+`([^`]+)`/),
    totalRows: findFirstMatch(statusText, /- Total rows:\s+([^\n]+)/),
    readyRows: findFirstMatch(statusText, /- Ready rows:\s+([^\n]+)/),
    apolloIdsComplete: findFirstMatch(statusText, /- Apollo IDs complete:\s+([^\n]+)/),
    linkedinUrlsComplete: findFirstMatch(statusText, /- LinkedIn URLs complete:\s+([^\n]+)/),
    rowsToHoldOrReplace: findFirstMatch(statusText, /- Rows to hold or replace:\s+([^\n]+)/),
    nextStep: extractSection(statusText, 'Next step').replace(/\n+/g, ' ').trim(),
  };
}

function buildMarkdown({
  generatedAt,
  provider,
  readiness,
  queueRow,
  wave2,
  packetPath,
  queuePath,
  readinessPath,
  wave2Path,
}) {
  const wave2MissingRows = wave2.rows.filter((row) => row.apollo === 'missing');
  const wave2ApplyCommand = wave2MissingRows.length
    ? [
      `python3 ${rootlyWave2ApplyApolloIdsPath()} \\`,
      ...wave2MissingRows.map((row, index) => {
        const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        const suffix = index === wave2MissingRows.length - 1 ? '' : ' \\';
        return `  --set '${row.rowNumber}=<${slug}_apollo_id>'${suffix}`;
      }),
    ].join('\n')
    : '';
  const lines = [
    `# Rootly Apollo - Unblock Now (${String(generatedAt).slice(0, 10)})`,
    '',
    '**One step unlocks the next Wave 1 send. Do this first.**',
    '',
    '---',
    '',
    '## The Only Blocker',
    '',
    provider.bookingBlocker || 'BOOKING_LINK is still blocking the queue.',
    '',
    `Booking link armed: \`${provider.bookingLinkArmed || 'unknown'}\``,
    `Provider env ready: \`${provider.providerEnvReady || 'unknown'}\``,
    '',
    '---',
    '',
    '## Step 1: Arm the booking link (~2 min)',
    '',
    'Create or confirm the real public 20-minute Rootly booking link first.',
    '',
    `If you do not have it yet, start here: \`${resolveBookingLinkCreationPacket()}\``,
    '',
    'Then run:',
    '',
    '```bash',
    '# Copy the real Rootly 20-minute link to the clipboard first.',
    `python3 ${rootlyApolloUnblockWrapperPath()} --clipboard`,
    '```',
    '',
    'This reads the copied URL, validates it, arms the packet, rechecks the gate, and prints the next three prospects.',
    '',
    'Do not use an inferred, draft, or 404 link.',
    '',
    '**If the link is already known-good but the URL check is slow:** add `--skip-url-check`.',
    '',
    '**Verify it worked:**',
    '',
    '```bash',
    `python3 ${rootlyApolloGateStatusPath()}`,
    '```',
    '',
    'Expected: `State: ready_to_send` and `Booking link armed: yes`.',
    '',
  ];

  if (provider.providerEnvReady === 'false' || readiness.rerunStatusCommand || provider.startBridgeCommand) {
    lines.push('## Step 2: Provider readiness check (~2 min)', '');
    lines.push('Do not detour here before the real booking link exists. Provider cleanup does not unblock Wave 1 on its own.', '');
    if (provider.providerBlocker) lines.push(provider.providerBlocker, '');
    if (provider.placeholderKeys) lines.push(`Placeholder keys: ${provider.placeholderKeys}`, '');
    if (provider.openEnvCommand) {
      lines.push('Open the provider env if the placeholder URLs are still there:', '', '```bash', provider.openEnvCommand, '```', '');
    }
    if (provider.startBridgeCommand) {
      lines.push('Start the local status-only bridge:', '', '```bash', provider.startBridgeCommand, '```', '');
    }
    if (readiness.refreshHandoffCommand) {
      lines.push('Refresh the latest handoff before any live window:', '', '```bash', readiness.refreshHandoffCommand, '```', '');
    }
    if (readiness.rerunStatusCommand) {
      lines.push('Re-run the status-only readiness check:', '', '```bash', readiness.rerunStatusCommand, '```', '', 'Expected: provider env ready and bridge up.');
      lines.push('');
    }
  }

  if (queueRow) {
    lines.push(`## Step 3: Send ${queueRow.label} (~1 min)`, '');
    lines.push(`Send from: \`${queueRow.recommendedChannel || 'approved Rootly identity only'}\``);
    if (queueRow.title) lines.push(`Title context: \`${queueRow.title}\``);
    if (queueRow.titleCheckRequired) lines.push(`Title check required: \`${queueRow.titleCheckRequired}\``);
    lines.push('');
    if (queueRow.opener) {
      lines.push('**Opener:**', '', `> ${queueRow.opener}`, '');
    }
    if (queueRow.apolloId) {
      lines.push('**Run:**', '', '```bash', `cd ${path.dirname(packetPath)} && python3 rootly_next_apollo_send.py --next-one`, '```', '');
      lines.push(`Expected next Apollo ID: \`${queueRow.apolloId}\``, '');
    }
    if (queueRow.logCommand) {
      lines.push('**Log immediately after send:**', '', '```bash', queueRow.logCommand, '```', '');
    }
  }

  lines.push('---', '', '## Wave 2 Status (prep only)', '');
  if (wave2.summary.prepCsv) lines.push(`Prep CSV: \`${path.basename(wave2.summary.prepCsv)}\`  `);
  lines.push(`Status: ${wave2.summary.readyRows || '0'}/${wave2.summary.totalRows || '0'} ready. Apollo IDs ${wave2.summary.apolloIdsComplete || 'unknown'}. LinkedIn ${wave2.summary.linkedinUrlsComplete || 'unknown'}.${wave2.summary.rowsToHoldOrReplace ? ` Hold/replace: ${wave2.summary.rowsToHoldOrReplace}.` : ''}`);
  if (wave2.summary.nextStep) lines.push('', wave2.summary.nextStep);
  lines.push('', '| Lead | Company | Title | LinkedIn | Apollo ID |', '|------|---------|-------|----------|-----------|');
  for (const row of wave2.rows) {
    const linkedin = row.linkedin === 'missing' ? '**missing**' : `✓ \`${row.linkedin.replace(/^https?:\/\/www\.linkedin\.com\/in\//, '').replace(/\/$/, '')}\``;
    const apollo = row.apollo === 'hold' ? '**hold**' : row.apollo === 'missing' ? '**missing**' : 'filled';
    lines.push(`| ${row.name} | ${row.company} | ${row.title} | ${linkedin} | ${apollo} |`);
  }
  if (wave2ApplyCommand) {
    lines.push('', 'Fastest safe apply path if Apollo is already open:', '', '```bash', wave2ApplyCommand, '```', '');
    lines.push('This validates 24-character IDs, backs up the prep CSV, reruns status, and refreshes the Hermes fill-session note.', '');
    lines.push(`Reference note: \`${rootlyWave2FillSessionNotePath()}\``, '');
  }
  lines.push('', 'After fill, run these separately:', '', '```bash');
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --status-only --status-file ${DEFAULT_ROOTLY_TARGETS_DIR}/rootly_pd_wave2_packet_status_latest.md`);
  lines.push(`python3 ${DEFAULT_ROOTLY_TARGETS_DIR}/build_rootly_wave2_candidate_packet.py --merge-preview`);
  lines.push('```', '', 'Do not merge into the live canonical queue until `BOOKING_LINK` is armed.', '', '## Source files', '');
  lines.push(`- Queue packet: \`${queuePath}\``);
  lines.push(`- Send readiness: \`${readinessPath}\``);
  lines.push(`- Wave 2 status: \`${wave2Path}\``);

  return `${lines.join('\n')}\n`;
}

export function writeRootlyApolloUnblockPacket({
  rootlyTargetsDir = envOrDefault('ROOTLY_TARGETS_DIR', defaultRootlyTargetsDir()),
  generatedAt = new Date().toISOString(),
} = {}) {
  const queuePath = path.join(rootlyTargetsDir, 'rootly_pd_apollo_remaining_queue_latest.md');
  const readinessPath = path.join(rootlyTargetsDir, 'rootly_send_now_readiness_latest.md');
  const wave2Path = path.join(rootlyTargetsDir, 'rootly_pd_wave2_packet_status_latest.md');
  const packetPath = path.join(rootlyTargetsDir, 'ROOTLY_APOLLO_UNBLOCK_NOW_latest.md');

  const queueText = readIfExists(queuePath);
  const readinessText = readIfExists(readinessPath);
  const wave2Text = readIfExists(wave2Path);
  if (!queueText || !wave2Text) {
    return {
      packetPath,
      written: false,
      missing: [
        !queueText ? queuePath : '',
        !wave2Text ? wave2Path : '',
      ].filter(Boolean),
    };
  }

  const packet = buildMarkdown({
    generatedAt,
    provider: parseProviderSnapshot(queueText),
    readiness: parseReadinessCommands(readinessText),
    queueRow: extractQueueRow(queueText),
    wave2: {
      summary: parseWave2Summary(wave2Text),
      rows: parseWave2Rows(wave2Text),
    },
    packetPath,
    queuePath,
    readinessPath,
    wave2Path,
  });
  fs.writeFileSync(packetPath, packet);
  return {
    packetPath,
    written: true,
  };
}
