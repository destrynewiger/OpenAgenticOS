import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rootlyOperatorView } from '../src/service.js';

test('rootlyOperatorView parses the latest Rootly readiness snapshot', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-'));
  const opportunitiesDir = path.join(stateDir, 'opportunities');
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  fs.mkdirSync(opportunitiesDir, { recursive: true });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), `# Rootly send-now readiness

Generated: 2026-06-22T0423Z

## Summary
- Artifact warning: Send block is 63.5h old and should be refreshed before an approved live send window.
- Artifact warning: Manual run sheet is 48.7h old and may not reflect the current send block.
- Provider env: not ready (\`/tmp/.env.provider.local\`)
- Provider probe blocker: Placeholder provider URLs still need approval.
- Provider probe bridge :8781 up: no

## Canonical short live window
- 1. Prakash Shankor — Asana — Apollo or approved provider — ready_not_sent
- 2. Lance Bradley — Discord — Apollo or approved provider — ready_not_sent
- Then title-check in Apollo before sending:
- Kamran Rahmani — Asana — Apollo or approved provider — ready_not_sent

## Operator note
- Canonical short-window first send: Prakash Shankor at Asana

## Copy/paste next commands
- Open provider env and fill the remaining approved ROOTLY_PROVIDER_* URLs:
  \`open -a TextEdit /tmp/.env.provider.local\`
- Re-run status-only provider check after env is ready:
  \`cd /tmp/rootly && python3 rootly_send_now_readiness.py --check-provider --write-default\`
`);
  fs.writeFileSync(path.join(dir, 'rootly_apollo_send_window_readiness_latest.md'), `# Rootly Apollo Send Window — Arm Check

Generated: 2026-06-23 15:29:19Z

## Summary
- Canonical total: 11
- Logged sent in manual CSV: 0
- Pending in queue: 11

## Checks
- [OK] Execution sheet: rootly_apollo_send_window_execution_sheet_2026-06-23.md
- [BLOCKED] Booking link: still placeholder, Branch D not armed

## Exact unblock step
1. Copy the real 20-min Calendly/cal.com link.
2. Run \`python3 arm_rootly_apollo_booking_link.py --link 'REAL_LINK'\`.
3. Re-run \`python3 rootly_apollo_arm_check.py --write-latest\`.
`);
  fs.writeFileSync(path.join(dir, 'ROOTLY_APOLLO_UNBLOCK_NOW_latest.md'), `# Rootly Apollo - Unblock Now (2026-06-25)

## The Only Blocker

BOOKING_LINK is still blank in the meeting-booking packet.

## Step 1: Arm the booking link (~2 min)

\`\`\`bash
cd /tmp/rootly_pd_targets && python3 arm_rootly_apollo_booking_link.py --link 'REAL_LINK'
\`\`\`

\`\`\`bash
python3 rootly_apollo_arm_check.py --write-latest
\`\`\`

## Step 2: Provider readiness check (~2 min)

\`\`\`bash
cd /tmp/rootly && python3 rootly_send_now_readiness.py --check-provider --write-default
\`\`\`
`);
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), `# Rootly Wave 2 Packet Status

- Prep CSV: \`/tmp/rootly_pd_wave2_apollo_send_prep_latest.csv\`
- Total rows: 8
- Ready rows: 0
- Blocked rows: 8
- Fillable blocked rows: 7
- Apollo IDs complete: 0 / 8
- LinkedIn URLs complete: 6 / 8
- Apollo-only blocked rows: 0
- Rows missing Apollo IDs: 8
- Fillable rows missing Apollo IDs: 7
- Rows missing LinkedIn URLs: 2
- Rows to hold or replace: 0
- Status: still blocked

## Next step

The main blocker is Apollo Person IDs for 8 row(s). LinkedIn research is already complete for 6 / 8 row(s).
Only 2 row(s) still need LinkedIn cleanup or replacement.
Do not merge into the live canonical send queue until \`BOOKING_LINK\` is armed.

## Blocked rows

### Row 1 - Bluejay Lead 1

- Company: Bluejay
- Title target: Head of Engineering or VP Engineering
- apollo_person_id is still placeholder
- linkedin_url is blank
- Suggested search: \`site:linkedin.com/in "Bluejay" ("Head of Engineering" OR "VP Engineering")\`
- Google link: <https://www.google.com/search?q=bluejay>

### Row 2 - Reltio Lead 1

- Company: Reltio
- Title target: VP Engineering or Director of Platform Engineering
- apollo_person_id is still placeholder
- linkedin_url is blank
- Current LinkedIn URL: \`https://www.linkedin.com/in/james-lok-72710b217\`
- Suggested search: \`site:linkedin.com/in "Reltio" ("VP Engineering" OR "Director of Platform Engineering")\`

### Row 8 - Ergo Lead 2

- Company: Ergo
- Title target: Head of Platform or Head of SRE
- apollo_person_id is still placeholder
- row should be held or replaced
`);
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.md'), `# Rootly Wave 2 — Apollo ID Lookup Sheet (One-Session Fill)

| Order | Company | Name | Title Target | LinkedIn URL | Apollo Search Query | Notes |
|-------|---------|------|-------------|--------------|-------------------|-------|
| 1 | Bluejay | Faraz Siddiqi | Head of Engineering or VP Engineering | https://www.linkedin.com/in/farazmsiddiqi/ | "Faraz Siddiqi" Bluejay | Title verified via public search. |
| 2 | Reltio | James Lok | VP Engineering or Director of Platform Engineering | https://www.linkedin.com/in/james-lok-72710b217 | "James Lok" Reltio | Title verified via public search. |
| 8 | Ergo | Ergo Lead 2 | Head of Platform or Head of SRE | _(blank)_ | "Ergo Lead 2" Ergo | Row should be held or replaced with another account/role. |
  `);
  fs.writeFileSync(path.join(dir, 'rootly_pd_apollo_canonical_send_handoff_2026-06-22.md'), '# handoff');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.csv'), 'order,company,name,title_target,linkedin_url,apollo_search_query,apollo_person_id,status,verified_title,verification_notes,is_held\n1,Bluejay,Faraz Siddiqi,Head of Engineering or VP Engineering,https://www.linkedin.com/in/farazmsiddiqi/,\"\"\"Faraz Siddiqi\"\" Bluejay\",,needs_fill,,,no\n');
  fs.writeFileSync(path.join(dir, 'rootly_wave2_fill_session_packet_latest.md'), '# fill session');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_fill_guide_latest.md'), '# fill guide');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_apollo_fill_session_one_pager_latest.md'), '# fill one pager');
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest.md'), '# minimum fill pass');
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_latest.md'), `# Rootly Wave 2 — Apollo Login Unblock + Direct ID Fill Links

## Safe apply command after login

Replace only the placeholders you filled from Apollo, then run:

\`\`\`bash
python3 /tmp/rootly_wave2_apply_apollo_ids.py --set '1=<hirad_roshandel_apollo_id>'
\`\`\`

## Verify after filling

\`\`\`bash
python3 /tmp/build_rootly_wave2_candidate_packet.py --prep-csv /tmp/rootly_pd_wave2_apollo_send_prep_latest.csv --status-only --status-file /tmp/rootly_pd_wave2_packet_status_latest.md
\`\`\`

## If still logged out

Stop at the login wall. The next human step is: log into Apollo in the ClawX/John browser profile, then rerun the direct links above. No live send should happen from this packet.
`);
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_LATEST.md'), `# Rootly Wave 2 — Next 5-Minute Operator Packet

**Latest:** auto-refresh ready via \`npm run sync:rootly-pipeline\`.
**Current blocker:** 0/8 rows ready. 7/8 LinkedIn URLs filled. 0/8 Apollo Person IDs filled.
**Hard gate:** Do not merge into the live canonical queue until \`BOOKING_LINK\` is armed.

## Fill Command

\`\`\`bash
python3 /tmp/build_rootly_wave2_candidate_packet.py --status-only --status-file /tmp/rootly_pd_wave2_packet_status_latest.md
\`\`\`

## Verify After Fill

\`\`\`bash
python3 /tmp/build_rootly_wave2_candidate_packet.py --merge-preview
\`\`\`

## Exact Next Action

1. Open \`rootly_pd_wave2_apollo_send_prep_latest.csv\`.
2. Fill the 7 Apollo Person IDs.
3. Decide on Row 8: replace or hold.
4. Run fill-verify command above.
5. Run merge-preview command above.
6. Stop. Do not replace live queue until Wave 1 booking link is armed.
`);
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_4_ID_FILL_SESSION_2026-06-25.md'), '# priority fill session');
  fs.writeFileSync(path.join(stateDir, 'ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_2026-06-25.md'), [
    '# Rootly Booking Link Unblock — Operator Note (2026-06-25)',
    '',
    '## Blocker confirmed',
    '- BOOKING_LINK is still placeholder',
    '- Verified from queue snapshot',
    '',
    '## Exact unblock',
    '```bash',
    "cd /tmp/rootly_pd_targets && python3 arm_rootly_apollo_booking_link.py --link 'PASTE_REAL_20MIN_LINK_HERE'",
    '```',
    '',
    '## Verify succeeded',
    '```bash',
    "grep -n 'Booking link armed:' /tmp/rootly_pd_targets/rootly_pd_apollo_remaining_queue_latest.md",
    '```',
    '',
    '## After arming',
    '```bash',
    'cd /tmp/rootly_pd_targets && python3 rootly_next_apollo_send.py --next-one',
    '```',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(stateDir, 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_2026-06-25.md'), [
    '# Wave 2 Apollo ID Fill Session — Ready Packet (2026-06-25)',
    '',
    '## Row status',
    '- Constructor Lead 1: title query ready — Head of Platform',
    '- Faraz Siddiqi: LinkedIn farazmsiddiqi — Apollo ID missing',
    '',
    '## After fill',
    'Re-run the status-only check, then `build_rootly_wave2_candidate_packet.py --merge-preview`.',
    'Do NOT merge into the live canonical queue until `BOOKING_LINK` is armed.',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-next-15min-card-latest.md'), [
    '# Rootly next 15-minute card — 2026-06-30 06:19 PDT',
    '',
    'Status: local approval card only. No LinkedIn reply, email, Apollo send/add, booking-link arm, form submit, or public action was performed.',
    '',
    '## Source checks',
    '',
    'Local gate verified with:',
    '',
    '```bash',
    'python3 /tmp/rootly_apollo_unblock_and_next3.py --verify-only',
    '```',
    '',
    '## Single best move if Destry has 15 minutes',
    '',
    "Send the David Murargi LinkedIn reply from Alex LinkedIn first.",
    '',
    'Why: David already replied and this is warmer than a cold touch while Apollo is blocked.',
    '',
    'Copy/paste:',
    '',
    '```text',
    'Nice — appreciate it.',
    '',
    'When an incident kicks off, where does it usually get messiest for you: owner/escalation, or keeping comms clean across teams?',
    '```',
    '',
    '## If the real booking link is ready instead',
    '',
    '```bash',
    'python3 /tmp/rootly_apollo_unblock_and_next3.py --clipboard',
    '```',
    '',
    '## If David is not available',
    '',
    '1. Dui Toledo / PayNearMe LinkedIn touch.',
    '2. Hussain Abbas / Axelerant email.',
    '',
    '## Boundary',
    '',
    'No live outreach was sent. Next human action is one approval/send decision.',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-live-action-queue-2026-06-30T1245Z.md'), '# queue');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-live-action-queue-latest.md'), '# queue latest');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-apollo-arm-booking-link.command'), '#!/bin/zsh\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-david-murargi-send-now-latest.md'), [
    '# Rootly David Murargi — send-now card',
    '',
    '## Open the exact thread',
    '',
    'https://www.linkedin.com/messaging/thread/2-test-thread/',
    '',
    '## One-command local prep',
    '',
    '```bash',
    '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh',
    '```',
    '',
    'Dry-run proof for the message copy only:',
    '',
    '```bash',
    '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh --dry-run',
    '```',
    '',
    '## Paste exactly this',
    '',
    '```text',
    'Nice — appreciate it.',
    '',
    'When an incident kicks off, where does it usually get messiest for you: owner/escalation, or keeping comms clean across teams?',
    '```',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-david-murargi-prep.command'), '#!/bin/zsh\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-david-murargi-thread.webloc'), '<plist version="1.0"></plist>\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-2026-06-30.md'), [
    '# Rootly Amplemarket — first 3 re-opener drafts',
    '',
    '## Next human action',
    '',
    'Approve/send Sean first from the confirmed channel.',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command'), '#!/bin/zsh\n');

  const view = rootlyOperatorView();
  assert.equal(view.available, true);
  assert.equal(view.generatedAt, '2026-06-22T0423Z');
  assert.equal(view.providerEnvReady, false);
  assert.equal(view.providerBridgeUp, false);
  assert.equal(view.providerBlocker, 'Placeholder provider URLs still need approval.');
  assert.deepEqual(view.artifactWarnings, [
    'Send block is 63.5h old and should be refreshed before an approved live send window.',
    'Manual run sheet is 48.7h old and may not reflect the current send block.',
  ]);
  assert.deepEqual(view.shortWindow, [
    '1. Prakash Shankor — Asana — Apollo or approved provider — ready_not_sent',
    '2. Lance Bradley — Discord — Apollo or approved provider — ready_not_sent',
  ]);
  assert.deepEqual(view.titleCheckWindow, [
    'Kamran Rahmani — Asana — Apollo or approved provider — ready_not_sent',
  ]);
  assert.equal(view.firstSend, 'Prakash Shankor at Asana');
  assert.equal(view.commands[0].command, 'open -a TextEdit /tmp/.env.provider.local');
  assert.equal(view.bookingLinkArmed, false);
  assert.equal(view.bookingLinkStatus, 'still placeholder, Branch D not armed');
  assert.equal(view.armCheckSummary['Pending in queue'], '11');
  assert.equal(view.primaryBlocker, 'still placeholder, Branch D not armed');
  assert.equal(view.primaryAction, 'Send the David Murargi LinkedIn reply from Alex LinkedIn first.');
  assert.equal(view.primaryCommand, '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh');
  assert.deepEqual(view.armCheckSteps, [
    '1. Copy the real 20-min Calendly/cal.com link.',
    "2. Run `python3 arm_rootly_apollo_booking_link.py --link 'REAL_LINK'`.",
    '3. Re-run `python3 rootly_apollo_arm_check.py --write-latest`.',
  ]);
  assert.match(view.unblockPacket.path, /ROOTLY_APOLLO_UNBLOCK_NOW_latest\.md$/);
  assert.equal(view.unblockPacket.blockerText, 'BOOKING_LINK is still blank in the meeting-booking packet.');
  assert.match(view.unblockPacket.armCommand, /cd \/tmp\/rootly_pd_targets && python3 arm_rootly_apollo_booking_link\.py --link 'REAL_LINK'/);
  assert.match(view.unblockPacket.verifyCommand, /python3 rootly_apollo_arm_check\.py --write-latest/);
  assert.match(view.unblockPacket.providerCommand, /cd \/tmp\/rootly && python3 rootly_send_now_readiness\.py --check-provider --write-default/);
  assert.match(view.bookingOperatorNote.path, /ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_2026-06-25\.md$/);
  assert.deepEqual(view.bookingOperatorNote.blockerSummary, [
    'BOOKING_LINK is still placeholder',
    'Verified from queue snapshot',
  ]);
  assert.match(view.bookingOperatorNote.unblockCommand, /arm_rootly_apollo_booking_link\.py --link 'PASTE_REAL_20MIN_LINK_HERE'/);
  assert.match(view.bookingOperatorNote.verifyCommand, /grep -n 'Booking link armed:'/);
  assert.match(view.bookingOperatorNote.afterArmingCommand, /rootly_next_apollo_send\.py --next-one/);
  assert.match(view.handoffPath, /rootly_pd_apollo_canonical_send_handoff_2026-06-22\.md$/);
  assert.equal(view.wave2.status, 'still blocked');
  assert.equal(view.wave2.readyRows, '0');
  assert.equal(view.wave2.totalRows, '8');
  assert.equal(view.wave2.blockedRows, '8');
  assert.equal(view.wave2.fillableBlockedRows, '7');
  assert.equal(view.wave2.apolloIdsComplete, '0 / 8');
  assert.equal(view.wave2.linkedinUrlsComplete, '6 / 8');
  assert.equal(view.wave2.rowsMissingApolloIds, '8');
  assert.equal(view.wave2.fillableRowsMissingApolloIds, '7');
  assert.equal(view.wave2.rowsMissingLinkedinUrls, '2');
  assert.match(view.wave2.lookupCsvPath, /rootly_pd_wave2_apollo_lookup_sheet_latest\.csv$/);
  assert.match(view.wave2.fillSessionPacketPath, /rootly_wave2_fill_session_packet_latest\.md$/);
  assert.match(view.wave2.fillGuidePath, /rootly_pd_wave2_fill_guide_latest\.md$/);
  assert.match(view.wave2.fillSessionOnePagerPath, /rootly_pd_wave2_apollo_fill_session_one_pager_latest\.md$/);
  assert.match(view.wave2.minimumFillPassPath, /ROOTLY_WAVE2_MINIMUM_FILL_PASS_latest\.md$/);
  assert.match(view.wave2.loginUnblockPath, /ROOTLY_WAVE2_APOLLO_LOGIN_UNBLOCK_latest\.md$/);
  assert.match(view.wave2.nextFiveMinutePacketPath, /ROOTLY_WAVE2_NEXT_5_MIN_PACKET_LATEST\.md$/);
  assert.match(view.wave2.priorityFillSessionPath, /ROOTLY_WAVE2_4_ID_FILL_SESSION_2026-06-25\.md$/);
  assert.match(view.wave2.operatorNotePath, /ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_2026-06-25\.md$/);
  assert.equal(view.wave2.authBlocked, true);
  assert.match(view.wave2.loginApplyCommand, /rootly_wave2_apply_apollo_ids\.py/);
  assert.match(view.wave2.loginApplyCommand, /--set '1=<hirad_roshandel_apollo_id>'/);
  assert.match(view.wave2.loginVerifyCommand, /build_rootly_wave2_candidate_packet\.py --prep-csv/);
  assert.match(view.wave2.loginNextStep, /log into Apollo in the ClawX\/John browser profile/i);
  assert.equal(view.wave2.nextFiveMinuteCurrentBlocker, '0/8 rows ready. 6 / 8 LinkedIn URLs filled. 0 / 8 Apollo Person IDs filled.');
  assert.equal(view.wave2.nextFiveMinutePacketCurrentBlocker, '0/8 rows ready. 7/8 LinkedIn URLs filled. 0/8 Apollo Person IDs filled.');
  assert.equal(view.wave2.nextFiveMinutePacketDrifted, true);
  assert.equal(view.wave2.nextFiveMinuteHardGate, 'Do not merge into the live canonical queue until `BOOKING_LINK` is armed.');
  assert.match(view.wave2.nextFiveMinuteFillCommand, /build_rootly_wave2_candidate_packet\.py --status-only/);
  assert.match(view.wave2.nextFiveMinuteVerifyCommand, /build_rootly_wave2_candidate_packet\.py --merge-preview/);
  assert.equal(view.wave2.nextFiveMinuteStepsSource, 'live');
  assert.deepEqual(view.wave2.nextFiveMinuteSteps, [
    '1. Open `rootly_pd_wave2_apollo_send_prep_latest.csv`.',
    '2. Fill the 7 missing Apollo Person IDs and fix the 2 missing LinkedIn URLs.',
    '3. Run fill-verify command above.',
    '4. Run merge-preview command above.',
    '5. Stop. Do not replace live queue until Wave 1 booking link is armed.',
  ]);
  assert.deepEqual(view.wave2.operatorRowStatus, [
    'Constructor Lead 1: title query ready — Head of Platform',
    'Faraz Siddiqi: LinkedIn farazmsiddiqi — Apollo ID missing',
  ]);
  assert.match(view.wave2.operatorAfterFillText, /status-only check/);
  assert.match(view.wave2.operatorAfterFillText, /BOOKING_LINK/);
  assert.match(view.wave2.nextStep, /main blocker is Apollo Person IDs/i);
  assert.match(view.wave2.nextStep, /BOOKING_LINK/);
  assert.equal(view.manualApproval.status, 'local approval card only. No LinkedIn reply, email, Apollo send/add, booking-link arm, form submit, or public action was performed.');
  assert.match(view.manualApproval.updatedAt, /T/);
  assert.equal(view.manualApproval.bestMoveText, 'Send the David Murargi LinkedIn reply from Alex LinkedIn first.');
  assert.equal(view.manualApproval.why, 'David already replied and this is warmer than a cold touch while Apollo is blocked.');
  assert.match(view.manualApproval.pasteText, /When an incident kicks off/);
  assert.doesNotMatch(view.manualApproval.pasteText, /rootly_david_murargi_prep\.sh/);
  assert.match(view.manualApproval.gateCheckCommand, /--verify-only/);
  assert.match(view.manualApproval.bookingLinkCommand, /--clipboard/);
  assert.match(view.manualApproval.bookingLinkLauncherPath, /rootly-apollo-arm-booking-link\.command$/);
  assert.deepEqual(view.manualApproval.fallbackOptions, [
    `1. Sean Park / Brightcove Amplemarket re-opener: use \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-2026-06-30.md')}\` or \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command')}\`.`,
    '2. Dui Toledo / PayNearMe LinkedIn touch.',
    '3. Hussain Abbas / Axelerant email.',
  ]);
  assert.match(view.manualApproval.liveActionQueuePath, /rootly-live-action-queue-latest\.md$/);
  assert.match(view.manualApproval.liveActionQueueUpdatedAt, /T/);
  assert.match(view.manualApproval.davidSendNowPath, /rootly-david-murargi-send-now-latest\.md$/);
  assert.match(view.manualApproval.davidSendNowUpdatedAt, /T/);
  assert.equal(view.manualApproval.davidThreadUrl, 'https://www.linkedin.com/messaging/thread/2-test-thread/');
  assert.equal(view.manualApproval.davidPrepCommand, '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh');
  assert.match(view.manualApproval.davidPrepLauncherPath, /rootly-david-murargi-prep\.command$/);
  assert.equal(view.manualApproval.davidPrepDryRunCommand, '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh --dry-run');
  assert.match(view.manualApproval.davidThreadShortcutPath, /rootly-david-murargi-thread\.webloc$/);
  assert.deepEqual(view.wave2.topLookupRows, [
    {
      order: '1',
      company: 'Bluejay',
      name: 'Faraz Siddiqi',
      titleTarget: 'Head of Engineering or VP Engineering',
      linkedinUrl: 'https://www.linkedin.com/in/farazmsiddiqi/',
      apolloSearchQuery: '"Faraz Siddiqi" Bluejay',
      notes: 'Title verified via public search.',
      needsApolloId: true,
      isHeld: false,
    },
    {
      order: '2',
      company: 'Reltio',
      name: 'James Lok',
      titleTarget: 'VP Engineering or Director of Platform Engineering',
      linkedinUrl: 'https://www.linkedin.com/in/james-lok-72710b217',
      apolloSearchQuery: '"James Lok" Reltio',
      notes: 'Title verified via public search.',
      needsApolloId: true,
      isHeld: false,
    },
  ]);
  assert.deepEqual(view.wave2.topBlockedLeadRows, [
    {
      label: 'Row 1 - Bluejay Lead 1',
      reasons: ['apollo_person_id is still placeholder', 'linkedin_url is blank'],
      company: 'Bluejay',
      titleTarget: 'Head of Engineering or VP Engineering',
      currentLinkedinUrl: '',
      suggestedSearch: 'site:linkedin.com/in "Bluejay" ("Head of Engineering" OR "VP Engineering")',
      googleLink: 'https://www.google.com/search?q=bluejay',
      isHeld: false,
    },
    {
      label: 'Row 2 - Reltio Lead 1',
      reasons: ['apollo_person_id is still placeholder', 'linkedin_url is blank'],
      company: 'Reltio',
      titleTarget: 'VP Engineering or Director of Platform Engineering',
      currentLinkedinUrl: 'https://www.linkedin.com/in/james-lok-72710b217',
      suggestedSearch: 'site:linkedin.com/in "Reltio" ("VP Engineering" OR "Director of Platform Engineering")',
      googleLink: '',
      isHeld: false,
    },
  ]);
  assert.equal(view.wave2.fillableBlockedLeadRows.length, 2);
  assert.equal(view.wave2.heldBlockedLeadRows.length, 1);
});

test('rootlyOperatorView accepts a latest alias for the Amplemarket re-opener packet', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-'));
  const opportunitiesDir = path.join(stateDir, 'opportunities');
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  fs.mkdirSync(opportunitiesDir, { recursive: true });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), `# Rootly send-now readiness

Generated: 2026-06-22T0423Z

## Summary
- Provider env: ready
- Provider probe bridge :8781 up: yes

## Copy/paste next commands
- Run the next approved row:
  \`echo ok\`
`);
  fs.writeFileSync(path.join(dir, 'rootly_apollo_send_window_readiness_latest.md'), `# Rootly Apollo Send Window — Arm Check

## Checks
- [BLOCKED] Booking link: still placeholder, Branch D not armed
`);
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-next-15min-card-latest.md'), [
    '# Rootly next 15',
    '',
    'Status: booking link blocked',
    '',
    '## Single best move if Destry has 15 minutes',
    '',
    'Send the David Murargi LinkedIn reply from Alex LinkedIn first.',
    '',
    'Why: It is warmer than a cold touch while Apollo is blocked.',
    '',
    '```text',
    'paste text',
    '```',
    '',
    '## If David is not available',
    '',
    `1. Sean Park / Brightcove Amplemarket re-opener: use \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-2026-06-30.md')}\`.`,
    '',
    '1. Dui Toledo / PayNearMe LinkedIn touch.',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-2026-06-30.md'), [
    '# Rootly Amplemarket — first 3 re-opener drafts',
    '',
    '## Next human action',
    '',
    'Approve/send Sean first from the confirmed channel.',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-david-murargi-send-now-latest.md'), [
    '# Rootly David Murargi — send-now card',
    '',
    '## Open the exact thread',
    '',
    'https://www.linkedin.com/messaging/thread/2-test-thread/',
    '',
    '## One-command local prep',
    '',
    '```bash',
    '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh',
    '```',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-latest.md'), [
    '# Rootly Amplemarket — first 3 re-opener drafts',
    '',
    '## Next human action',
    '',
    'Approve/send Sean first from the confirmed channel.',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command'), '#!/bin/zsh\n');

  const view = rootlyOperatorView();
  assert.deepEqual(view.manualApproval.fallbackOptions, [
    `1. Sean Park / Brightcove Amplemarket re-opener: use \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-latest.md')}\` or \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command')}\`.`,
    '2. Dui Toledo / PayNearMe LinkedIn touch.',
  ]);
});

test('rootlyOperatorView rehydrates missing Dui and Hussain fallback lanes from local artifacts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-rehydrate-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-rehydrate-'));
  const opportunitiesDir = path.join(stateDir, 'opportunities');
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  fs.mkdirSync(opportunitiesDir, { recursive: true });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), `# Rootly send-now readiness

Generated: 2026-06-22T0423Z

## Summary
- Provider env: ready
- Provider probe bridge :8781 up: yes

## Copy/paste next commands
- Run the next approved row:
  \`echo ok\`
`);
  fs.writeFileSync(path.join(dir, 'rootly_apollo_send_window_readiness_latest.md'), `# Rootly Apollo Send Window — Arm Check

## Checks
- [BLOCKED] Booking link: still placeholder, Branch D not armed
`);
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-next-15min-card-latest.md'), [
    '# Rootly next 15',
    '',
    'Status: booking link blocked',
    '',
    '## Single best move if Destry has 15 minutes',
    '',
    'Send the David Murargi LinkedIn reply from Alex LinkedIn first.',
    '',
    'Why: It is warmer than a cold touch while Apollo is blocked.',
    '',
    '## If David is not available',
    '',
    `1. Sean Park / Brightcove Amplemarket re-opener: use \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-2026-06-30.md')}\`.`,
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-david-murargi-send-now-latest.md'), [
    '# Rootly David Murargi — send-now card',
    '',
    '## Open the exact thread',
    '',
    'https://www.linkedin.com/messaging/thread/2-test-thread/',
    '',
    '## One-command local prep',
    '',
    '```bash',
    '/Users/destrynewiger/hermes-workspace/automation/rootly_david_murargi_prep.sh',
    '```',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-latest.md'), '# latest\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command'), '#!/bin/zsh\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-paynearme-dui-toledo-approval-packet-latest.md'), '# Dui\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-dui-toledo-prep.command'), '#!/bin/zsh\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-hussain-axelerant-presend-check-latest.md'), '# Hussain\n');
  fs.writeFileSync(path.join(opportunitiesDir, 'rootly-hussain-axelerant-prep.command'), '#!/bin/zsh\n');

  const view = rootlyOperatorView();
  assert.deepEqual(view.manualApproval.fallbackOptions, [
    `1. Sean Park / Brightcove Amplemarket re-opener: use \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-drafts-latest.md')}\` or \`${path.join(opportunitiesDir, 'rootly-amplemarket-first3-reopener-prep.command')}\`.`,
    `2. Dui Toledo / PayNearMe LinkedIn touch: use \`${path.join(opportunitiesDir, 'rootly-paynearme-dui-toledo-approval-packet-latest.md')}\` or \`${path.join(opportunitiesDir, 'rootly-dui-toledo-prep.command')}\`.`,
    `3. Hussain Abbas / Axelerant email: use \`${path.join(opportunitiesDir, 'rootly-hussain-axelerant-presend-check-latest.md')}\` or \`${path.join(opportunitiesDir, 'rootly-hussain-axelerant-prep.command')}\`.`,
  ]);
});

test('rootlyOperatorView falls back to legacy pd fill-session alias', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-legacy-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-legacy-'));
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), '# Rootly send-now readiness\n\nGenerated: 2026-06-22T0423Z\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), '# Rootly Wave 2 Packet Status\n\n- Status: still blocked\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_fill_session_packet_latest.md'), '# legacy fill session');
  fs.writeFileSync(path.join(stateDir, 'rootly_wave2_fill_session_packet_latest.md'), '# legacy operator fill session');

  const view = rootlyOperatorView();
  assert.match(view.wave2.fillSessionPacketPath, /rootly_pd_wave2_fill_session_packet_latest\.md$/);
  assert.match(view.wave2.operatorNotePath, /rootly_wave2_fill_session_packet_latest\.md$/);
});

test('rootlyOperatorView accepts lowercase latest aliases used by Hermes state', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-lowercase-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-lowercase-'));
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), '# Rootly send-now readiness\n\nGenerated: 2026-06-25T2304Z\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), '# Rootly Wave 2 Packet Status\n\n- Status: still blocked\n');
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_latest.md'), '# next five');
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_4_ID_FILL_SESSION_latest.md'), '# priority fill');
  fs.writeFileSync(path.join(stateDir, 'ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_latest.md'), [
    '# Booking link',
    '',
    '## Blocker confirmed',
    '- still blocked',
    '',
    '## Exact unblock',
    '```bash',
    "python3 arm_rootly_apollo_booking_link.py --link 'REAL_LINK'",
    '```',
    '',
    '## Verify succeeded',
    '```bash',
    'grep Booking',
    '```',
    '',
    '## After arming',
    '```bash',
    'python3 rootly_next_apollo_send.py --next-one',
    '```',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(stateDir, 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest.md'), [
    '# Wave 2 alias',
    '',
    '## Row status',
    '- Faraz Siddiqi: Apollo ID missing',
    '',
    '## After fill',
    'Re-run the status-only check.',
    '',
  ].join('\n'));

  const view = rootlyOperatorView();
  assert.equal(fs.readFileSync(view.wave2.nextFiveMinutePacketPath, 'utf8'), '# next five');
  assert.equal(fs.readFileSync(view.wave2.priorityFillSessionPath, 'utf8'), '# priority fill');
  assert.match(fs.readFileSync(view.bookingOperatorNote.path, 'utf8'), /python3 arm_rootly_apollo_booking_link\.py --link 'REAL_LINK'/);
  assert.match(fs.readFileSync(view.wave2.operatorNotePath, 'utf8'), /Faraz Siddiqi: Apollo ID missing/);
});

test('rootlyOperatorView prefers the freshest booking-link note across alias formats', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-booking-note-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-booking-note-'));
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), '# Rootly send-now readiness\n\nGenerated: 2026-07-01T1424Z\n');
  fs.writeFileSync(path.join(dir, 'rootly_apollo_send_window_readiness_latest.md'), '# Rootly Apollo Send Window — Arm Check\n\n## Checks\n- [BLOCKED] Booking link: still placeholder, Branch D not armed\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), '# Rootly Wave 2 Packet Status\n\n- Status: still blocked\n');

  const olderPath = path.join(stateDir, 'ROOTLY_BOOKING_LINK_UNBLOCK_OPERATOR_NOTE_2026-06-25.md');
  fs.writeFileSync(olderPath, [
    '# Rootly Booking Link Unblock — Operator Note (2026-06-25)',
    '',
    '## Blocker confirmed',
    '- older note',
    '',
    '## Exact unblock',
    '```bash',
    "python3 arm_rootly_apollo_booking_link.py --link 'OLD_LINK'",
    '```',
    '',
  ].join('\n'));
  const olderTime = new Date('2026-06-25T00:00:00Z');
  fs.utimesSync(olderPath, olderTime, olderTime);

  const newerPath = path.join(stateDir, 'rootly-apollo-unblock-now-operator-note.md');
  fs.writeFileSync(newerPath, [
    '# Rootly Apollo Send — Current Unblock Note',
    '',
    '## Verified state',
    '- newer note',
    '',
    '## The only unblock that matters',
    '```bash',
    "python3 /Users/destrynewiger/hermes-workspace/automation/rootly_apollo_unblock_and_next3.py --link 'NEW_LINK'",
    '```',
    '',
    '## Verify',
    '```bash',
    'python3 /Users/destrynewiger/hermes-workspace/automation/rootly_apollo_gate_status.py',
    '```',
    '',
  ].join('\n'));
  const newerTime = new Date('2026-07-01T14:24:51Z');
  fs.utimesSync(newerPath, newerTime, newerTime);

  const view = rootlyOperatorView();
  assert.equal(view.bookingOperatorNote.path, newerPath);
  assert.deepEqual(view.bookingOperatorNote.blockerSummary, ['newer note']);
  assert.equal(view.bookingOperatorNote.launcherPath, '');
  assert.match(view.bookingOperatorNote.unblockCommand, /rootly_apollo_unblock_and_next3\.py --link 'NEW_LINK'/);
  assert.match(view.bookingOperatorNote.verifyCommand, /rootly_apollo_gate_status\.py/);
});

test('rootlyOperatorView extracts the booking launcher from the current unblock note format', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-launcher-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-launcher-'));
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), '# Rootly send-now readiness\n\nGenerated: 2026-07-01T1424Z\n');
  fs.writeFileSync(path.join(dir, 'rootly_apollo_send_window_readiness_latest.md'), '# Rootly Apollo Send Window — Arm Check\n\n## Checks\n- [BLOCKED] Booking link: still placeholder, Branch D not armed\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), '# Rootly Wave 2 Packet Status\n\n- Status: still blocked\n');

  const notePath = path.join(stateDir, 'rootly-apollo-unblock-now-operator-note.md');
  fs.writeFileSync(notePath, [
    '# Rootly Apollo Send — Current Unblock Note',
    '',
    '## Verified state',
    '- blocked',
    '',
    '## The only unblock that matters',
    'Use the local launcher first:',
    '',
    '`/Users/destrynewiger/hermes-workspace/state/opportunities/rootly-apollo-arm-booking-link.command`',
    '',
    'Terminal fallback:',
    '',
    '```bash',
    "python3 /Users/destrynewiger/hermes-workspace/automation/rootly_apollo_unblock_and_next3.py --link 'NEW_LINK'",
    '```',
    '',
    '## Verify',
    '```bash',
    'python3 /Users/destrynewiger/hermes-workspace/automation/rootly_apollo_gate_status.py',
    '```',
    '',
  ].join('\n'));

  const view = rootlyOperatorView();
  assert.equal(
    view.bookingOperatorNote.launcherPath,
    '/Users/destrynewiger/hermes-workspace/state/opportunities/rootly-apollo-arm-booking-link.command',
  );
  assert.match(view.bookingOperatorNote.unblockCommand, /rootly_apollo_unblock_and_next3\.py --link 'NEW_LINK'/);
});

test('rootlyOperatorView prefers live Wave 2 status when the 5-minute packet drifts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-drift-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-drift-'));
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), '# Rootly send-now readiness\n\nGenerated: 2026-06-28T1800Z\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), [
    '# Rootly Wave 2 Packet Status',
    '',
    '- Total rows: 8',
    '- Ready rows: 1',
    '- Apollo IDs complete: 1 / 8',
    '- LinkedIn URLs complete: 8 / 8',
    '- Rows to hold or replace: 0',
    '- Status: still blocked',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'ROOTLY_WAVE2_NEXT_5_MIN_PACKET_LATEST.md'), [
    '# Rootly Wave 2 — Next 5-Minute Operator Packet',
    '',
    '**Current blocker:** 0/8 rows ready. 7/8 LinkedIn URLs filled. 0/8 Apollo Person IDs filled.',
    '**Hard gate:** Do not merge into the live canonical queue until `BOOKING_LINK` is armed.',
    '',
  ].join('\n'));

  const view = rootlyOperatorView();
  assert.equal(view.wave2.nextFiveMinuteCurrentBlocker, '1/8 rows ready. 8 / 8 LinkedIn URLs filled. 1 / 8 Apollo Person IDs filled.');
  assert.equal(view.wave2.nextFiveMinutePacketCurrentBlocker, '0/8 rows ready. 7/8 LinkedIn URLs filled. 0/8 Apollo Person IDs filled.');
  assert.equal(view.wave2.nextFiveMinutePacketDrifted, true);
  assert.equal(view.wave2.nextFiveMinuteStepsSource, 'live');
  assert.deepEqual(view.wave2.nextFiveMinuteSteps, [
    '1. Open `rootly_pd_wave2_apollo_send_prep_latest.csv`.',
    '2. Fill the 7 missing Apollo Person IDs.',
    '3. Stop. Do not replace live queue until Wave 1 booking link is armed.',
  ]);
});

test('rootlyOperatorView surfaces row status from the current Hermes Wave 2 note format', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-view-current-note-'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-operator-state-current-note-'));
  const previous = process.env.ROOTLY_PD_TARGETS_DIR;
  const previousState = process.env.ROOTLY_OPERATOR_STATE_DIR;
  process.env.ROOTLY_PD_TARGETS_DIR = dir;
  process.env.ROOTLY_OPERATOR_STATE_DIR = stateDir;
  t.after(() => {
    process.env.ROOTLY_PD_TARGETS_DIR = previous;
    process.env.ROOTLY_OPERATOR_STATE_DIR = previousState;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), '# Rootly send-now readiness\n\nGenerated: 2026-06-30T0158Z\n');
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), [
    '# Rootly Wave 2 Packet Status',
    '',
    '- Total rows: 8',
    '- Ready rows: 1',
    '- Blocked rows: 7',
    '- Fillable blocked rows: 7',
    '- Apollo IDs complete: 1 / 8',
    '- LinkedIn URLs complete: 8 / 8',
    '- Status: still blocked',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_apollo_lookup_sheet_latest.md'), [
    '# Rootly Wave 2 — Apollo ID Lookup Sheet (One-Session Fill)',
    '',
    '| Order | Company | Name | Title Target | LinkedIn URL | Apollo Search Query | Notes |',
    '|-------|---------|------|-------------|--------------|-------------------|-------|',
    '| 1 | myAbode | Hirad Roshandel | Senior Vice President of Technology / VP of Engineering | https://www.linkedin.com/in/hiradr/ | `"Hirad Roshandel" myAbode` | needs Apollo ID |',
    '| 2 | myAbode | Dale Inverarity | Staff Product Engineer at myAbode | https://www.linkedin.com/in/daleinverarity/ | `"Dale Inverarity" myAbode` | needs Apollo ID |',
    '| 4 | Axelerant | Nilesh Desai | Staff Software Engineer at Axelerant | https://www.linkedin.com/in/nilesh-desai-66687164/ | `"Nilesh Desai" Axelerant` | already has Apollo ID |',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(stateDir, 'ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_LATEST.md'), [
    '# Wave 2 Apollo ID Fill Session - Ready Packet (2026-06-29)',
    '',
    '## Missing Apollo IDs',
    '- Hirad Roshandel: "Hirad Roshandel" myAbode | LinkedIn `hiradr` | Apollo ID missing',
    '- Dale Inverarity: "Dale Inverarity" myAbode | LinkedIn `daleinverarity` | Apollo ID missing',
    '',
    '## Already ready',
    '- Nilesh Desai: "Nilesh Desai" Axelerant | LinkedIn `nilesh-desai-66687164` | Apollo ID ready',
    '',
    '## After fill',
    'Re-run the status-only check, then merge-preview.',
    '',
  ].join('\n'));

  const view = rootlyOperatorView();
  assert.deepEqual(view.wave2.topLookupRows, [
    {
      order: '1',
      company: 'myAbode',
      name: 'Hirad Roshandel',
      titleTarget: 'Senior Vice President of Technology / VP of Engineering',
      linkedinUrl: 'https://www.linkedin.com/in/hiradr/',
      apolloSearchQuery: '`"Hirad Roshandel" myAbode`',
      notes: 'needs Apollo ID',
      needsApolloId: true,
      isHeld: false,
    },
    {
      order: '2',
      company: 'myAbode',
      name: 'Dale Inverarity',
      titleTarget: 'Staff Product Engineer at myAbode',
      linkedinUrl: 'https://www.linkedin.com/in/daleinverarity/',
      apolloSearchQuery: '`"Dale Inverarity" myAbode`',
      notes: 'needs Apollo ID',
      needsApolloId: true,
      isHeld: false,
    },
  ]);
  assert.deepEqual(view.wave2.operatorRowStatus, [
    'Hirad Roshandel: "Hirad Roshandel" myAbode | LinkedIn `hiradr` | Apollo ID missing',
    'Dale Inverarity: "Dale Inverarity" myAbode | LinkedIn `daleinverarity` | Apollo ID missing',
    'Nilesh Desai: "Nilesh Desai" Axelerant | LinkedIn `nilesh-desai-66687164` | Apollo ID ready',
  ]);
  assert.match(view.wave2.operatorAfterFillText, /merge-preview/);
});
