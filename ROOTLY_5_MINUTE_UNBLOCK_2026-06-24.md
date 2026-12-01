# Rootly 5-Minute Unblock Packet
Date: 2026-06-24
Source: Work HUD + canonical latest aliases from gtm-command-center

## What is blocked now
- Wave 1 send: `BOOKING_LINK` is still a placeholder in the arm/readiness chain.
- Provider bridge: `ROOTLY_PROVIDER_*` env vars are still placeholders, so provider-assisted sends are offline.

## Step 1 (2 min) — Arm booking link
Canonical packet to edit:
- `/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_apollo_meeting_booking_packet_2026-06-22.md`

Arm and verify:
- `python3 /Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/arm_rootly_apollo_booking_link.py --link <REAL_20_MIN_LINK>`
- `python3 /Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_apollo_arm_check.py --write-latest`

## Step 2 (3 min) — Start provider bridge
Local env helper path:
- `/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/.env.provider.local`

Refresh probe/readiness:
- `python3 /Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_provider_local_probe.py --write-env --suggestion-index 0`
- `python3 /Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_send_now_readiness.py --check-provider --write-default`

## Step 3 (ready state only) — Execute Wave 1 send
- `python3 /Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_next_apollo_send.py --all --write-latest`

Wave 1 start order:
- Prakash Shankor — Asana first

Wave 2 status:
- Bluejay, Harness, Reltio, Ergo staged
- 7 / 8 LinkedIn URLs filled
- 0 / 8 Apollo Person IDs filled
- 1 held row: Ergo Lead 2 (no matching role)
- Packets for next fill pass:
  - `/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_pd_wave2_fill_guide_latest.md`
  - `/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_pd_wave2_apollo_lookup_sheet_latest.md`
  - `/Users/destrynewiger/.openclaw/workspace/rootly_pd_targets/rootly_wave2_execution_packet_latest.md`

## Gate
Nothing sends until Step 1 is complete and the booking link is armed.
No MCP tool outside this lineage changes the queue or contacts any external service.
