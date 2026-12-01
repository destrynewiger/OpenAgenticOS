import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeRootlyApolloUnblockPacket } from '../src/rootlyApolloUnblockPacket.js';

test('writeRootlyApolloUnblockPacket writes the canonical latest packet with separate wave2 commands', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-unblock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(dir, 'rootly_pd_apollo_remaining_queue_latest.md'), `# Rootly Apollo next send packet

## Queue status
- Pending in canonical queue: 11
- Next pending: 1. Prakash Shankor — Asana

## Provider readiness snapshot
- Booking link armed: \`false\`
- Booking packet: \`/tmp/rootly/rootly_apollo_meeting_booking_packet_2026-06-22.md\`
- Current booking blocker: BOOKING_LINK is still blank in the meeting-booking packet.
- Next step: arm the packet with the real 20-min Rootly booking link
  \`cd /tmp/rootly && python3 arm_rootly_apollo_booking_link.py --link 'REAL_LINK'\`
- Provider env ready: \`false\`
- Placeholder keys still present: \`ROOTLY_PROVIDER_APOLLO_STATUS_URL\`, \`ROOTLY_PROVIDER_LINKEDIN_STATUS_URL\`
- Current provider blocker: Placeholder provider URLs still need approved values.
- Next step: Open provider env and fill the remaining approved ROOTLY_PROVIDER_* URLs
  \`open -a TextEdit /tmp/rootly_gtm/.env.provider.local\`
- Next step: Start the local status-only bridge after the env is filled
  \`cd /tmp/rootly_gtm && ENV_FILE=.env.provider.local ./start_rootly_provider_status_only.sh\`

## Selected rows
### 1) Prakash Shankor — Asana
- Title: \`Head of Data Infrastructure\`
- Apollo ID: \`5c873098f3e5bbe5c83b66b8\`
- Recommended channel: \`Apollo or approved provider\`
- Title check required: \`no\`
- Opener:
  \`Prakash — saw you lead Data Infrastructure at Asana.\`
- Log command:
  \`python3 /tmp/rootly/record_rootly_apollo_send_result.py --apollo-person-id 5c873098f3e5bbe5c83b66b8 --provider-id <provider_id>\`
`);

  fs.writeFileSync(path.join(dir, 'rootly_send_now_readiness_latest.md'), `# Rootly send-now readiness

## Copy/paste next commands
- Refresh the latest Rootly Apollo handoff artifacts before any live send window:
  \`cd /tmp/rootly_gtm && python3 rootly_refresh_apollo_handoff.py --skip-provider-check\`
- Re-run status-only provider check after env is ready:
  \`cd /tmp/rootly_gtm && python3 rootly_send_now_readiness.py --check-provider --write-default\`
`);

  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), `# Rootly Wave 2 Packet Status

- Prep CSV: \`/tmp/rootly/rootly_pd_wave2_apollo_send_prep_latest.csv\`
- Total rows: 8
- Ready rows: 0
- Apollo IDs complete: 0 / 8
- LinkedIn URLs complete: 7 / 8
- Rows to hold or replace: 1

## Next step

The main blocker is Apollo Person IDs for 8 row(s).

## Blocked rows

### Row 1 - Faraz Siddiqi

- Company: Bluejay
- Title target: Head of Engineering or VP Engineering
- apollo_person_id is still placeholder
- Current LinkedIn URL: \`https://www.linkedin.com/in/farazmsiddiqi/\`

### Row 8 - Ergo Lead 2

- Company: Ergo
- Title target: Head of Platform or Head of SRE
- apollo_person_id is still placeholder
- linkedin_url is blank
- row should be held or replaced
- Current LinkedIn URL: missing
`);

  const out = writeRootlyApolloUnblockPacket({
    rootlyTargetsDir: dir,
    generatedAt: '2026-06-24T21:00:00Z',
  });

  assert.equal(out.written, true);
  const packet = fs.readFileSync(out.packetPath, 'utf8');
  assert.match(packet, /Step 1: Arm the booking link/);
  assert.match(packet, /Create or confirm the real public 20-minute Rootly booking link first/);
  assert.match(packet, /ROOTLY_BOOKING_LINK_CREATION_PACKET_latest\.md/);
  assert.match(packet, /Step 2: Provider readiness check/);
  assert.match(packet, /Step 3: Send Prakash Shankor — Asana/);
  assert.match(packet, /Prakash — saw you lead Data Infrastructure at Asana/);
  assert.match(packet, /Copy the real Rootly 20-minute link to the clipboard first\./);
  assert.match(packet, /python3 .*hermes-workspace\/automation\/rootly_apollo_unblock_and_next3\.py --clipboard/);
  assert.match(packet, /python3 .*hermes-workspace\/automation\/rootly_apollo_gate_status\.py/);
  assert.match(packet, /Do not detour here before the real booking link exists/);
  assert.match(packet, /python3 .*build_rootly_wave2_candidate_packet\.py --status-only --status-file .*rootly_pd_wave2_packet_status_latest\.md/);
  assert.match(packet, /python3 .*build_rootly_wave2_candidate_packet\.py --merge-preview/);
  assert.doesNotMatch(packet, /--status-only --merge-preview/);
  assert.match(packet, /\| Faraz Siddiqi \| Bluejay \| Head of Engineering or VP Engineering \| ✓ `farazmsiddiqi` \| \*\*missing\*\* \|/);
  assert.match(packet, /\| Ergo Lead 2 \| Ergo \| Head of Platform or Head of SRE \| \*\*missing\*\* \| \*\*hold\*\* \|/);
  assert.match(packet, /Fastest safe apply path if Apollo is already open:/);
  assert.match(packet, /python3 .*hermes-workspace\/automation\/rootly_wave2_apply_apollo_ids\.py/);
  assert.match(packet, /--set '1=<faraz_siddiqi_apollo_id>'/);
  assert.doesNotMatch(packet, /--set '8=<ergo_lead_2_apollo_id>'/);
  assert.match(packet, /ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest\.md/);
});

test('writeRootlyApolloUnblockPacket falls back to the newest dated booking packet when latest alias is absent', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-unblock-booking-fallback-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-unblock-home-'));
  const hermesStateDir = path.join(home, 'hermes-workspace', 'state');
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  fs.mkdirSync(hermesStateDir, { recursive: true });
  t.after(() => {
    process.env.HOME = previousHome;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(hermesStateDir, 'ROOTLY_BOOKING_LINK_CREATION_PACKET_2026-06-25.md'), '# older');
  fs.writeFileSync(path.join(hermesStateDir, 'ROOTLY_BOOKING_LINK_CREATION_PACKET_2026-06-27.md'), '# newer');

  fs.writeFileSync(path.join(dir, 'rootly_pd_apollo_remaining_queue_latest.md'), `# Rootly Apollo next send packet

## Provider readiness snapshot
- Booking link armed: \`false\`
- Booking packet: \`/tmp/rootly/rootly_apollo_meeting_booking_packet_2026-06-22.md\`
- Current booking blocker: BOOKING_LINK is still blank in the meeting-booking packet.
`);

  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_packet_status_latest.md'), `# Rootly Wave 2 Packet Status

- Total rows: 1
- Ready rows: 0
- Apollo IDs complete: 0 / 1
- LinkedIn URLs complete: 0 / 1
- Rows to hold or replace: 0
`);

  const out = writeRootlyApolloUnblockPacket({
    rootlyTargetsDir: dir,
    generatedAt: '2026-06-29T00:00:00Z',
  });

  assert.equal(out.written, true);
  const packet = fs.readFileSync(out.packetPath, 'utf8');
  assert.match(packet, /ROOTLY_BOOKING_LINK_CREATION_PACKET_2026-06-27\.md/);
});
