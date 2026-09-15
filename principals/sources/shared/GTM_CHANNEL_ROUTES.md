# GTM channel routing

John's direct email route is `john-outlook-email`, using `john@slopevc.xyz` through the Codex Outlook Email plugin. Kenna's route is `kenna-healthcare-linkedin`, through Victus HP, restricted to Byteport ICP healthcare and medical accounts.

These routes are registered in `config/outbound-routing-engine.json` and recorded as channel capabilities in `config/principal-authorization-registry.json`. The LinkedIn authorization state for John remains independent of his verified email connection.

## Connection evidence

On 2026-09-14, the Outlook Email plugin's `get_profile` returned name `John Bacchi`, email `john@slopevc.xyz`, and provider profile ID `7ad281712de9792a`. This verifies mailbox identity. It does not prove message delivery or unattended scheduler access. The local Composio CLI reported no connected Outlook toolkit, so the verified route is specifically the Codex plugin, not a local Composio sender.

Alex reported that Kenna's LinkedIn account is connected via Victus HP and restricted its use to healthcare/medical accounts. The configured Victus node is `e810af08-8f3d-4a2d-8fea-4f78fae5f80f`, IP `100.118.58.35`, in `pair-cluster-client.js`. Alex subsequently supplied `https://www.linkedin.com/in/mckennashade/`, and the visible profile confirmed McKenna Shade. The subsequently supplied controller handoff records historical authenticated browser verification on Victus. Fresh executor and GTM admission remain HELD. Model-server connectivity alone cannot verify a LinkedIn account.

## Preparation interface

Run `node scripts/compile-channel-assignments.js input.json` to load the registered channel routes into the assignment compiler. Select a route using a prospect's `channel_route_id`. Generic non-Linki commercial routing also prefers Kenna for healthcare/medical accounts when her route is registered; missing identity evidence holds that recommendation. Explicit Kenna routes never fall back to another account. John's email readiness is channel-specific and does not unblock his LinkedIn identity. Existing signal scoring, Byteport ICP, suppression, predecessor receipts and cross-principal deduplication remain applicable.

For John, supply `channel_route_id: "john-outlook-email"`, a resolved `person_ref`, `email`, and `email_verified: true`. Email preparation does not require a LinkedIn URL.

For Kenna, supply `channel_route_id: "kenna-healthcare-linkedin"` plus the resolved recipient LinkedIn URL, `account.sector` equal to `healthcare` or `medical`, and `account.sector_evidence_reference`. Missing or other sectors are held. Her configured route must also have verified sender identity, exact profile URL, and a device-session evidence reference before a preparation assignment can be released.

Assignments from these channels are preparation packets awaiting exact action approval, never send receipts. Before provider execution, re-read the sender identity, verify current eligibility and suppression, obtain approval for the exact recipient/content batch, then reconcile the native provider outcome. No scheduler, external message, or remote device configuration was changed by this update.

## Verification on 2026-09-14

The configured CLI was exercised with synthetic recipient data: John produced `awaiting_action_approval` with sender and account alias `john@slopevc.xyz`; Kenna held for missing sender identity/profile/device evidence; a software-sector account was rejected for Kenna. No provider was invoked by these smoke checks.

Channel routing, capacity routing, Linki routing, Will outreach, bootstrap control-plane and autonomous OS configuration checks passed. The full suite reported 174 passed and 1 failed. The failure was `tests/human-job-fleet-bridge.test.js:166`, where an August-dated fixture was dispatched against the current clock and failed with `Assignment expired before dispatch.` That unrelated fleet code and fixture were not changed.


## Victus readback

On 2026-09-14 at 16:55 UTC, Tailscale reported `DestryPC` / `destry-victus-pc.tail1b1137.ts.net` at `100.118.58.35` online. Native PAIR membership matched node `e810af08-8f3d-4a2d-8fea-4f78fae5f80f`. An authenticated `/api/tags` read on port `11434` returned `qwen2.5:7b` and `phi3:latest`; port `11435` failed. This verifies the PAIR model transport, not a remote shell or LinkedIn session.

The supplied LinkedIn URL resolved to McKenna Shade. The Codex-visible Chrome session was Alex Newiger. Local OpenCLI `profile list` returned contexts `bhz3ym3k` and `f23wvy86`; `linkedin whoami -f json` on each returned Alex Newiger / `alexandernewiger`. Neither is evidence of Kenna's Victus session. The installed OpenCLI daemon binds to `127.0.0.1`, so this Mac's CLI does not automatically control Victus Chrome through Tailscale.

Alex reports Claude, Hermes, Hermes Telegram access, and OpenCLI with its Chrome extension installed on Victus. These components are recorded as user-reported, not independently verified installations. No Victus SSH identity or remote executor is registered in the checked fleet configuration. No daemon was exposed, permission changed, Telegram message sent, or remote service installed.

Remaining read-only verification, run in a Victus terminal or by Claude on that machine:

```text
hostname
opencli profile list
opencli --profile mckenna linkedin whoami -f json
```

The identity result must be `logged_in: true` and `public_id: mckennashade` from the Victus session. Record the actual device/session receipt before setting connection identity or preparation readiness to verified. Healthcare/medical-only routing remains enforced regardless of transport.


## September 13 Setup handoff

The supplied handoff records a successful McKenna self-profile read on Victus at approximately September 13, 2026, 20:16 PDT (`2026-09-14T03:16:00Z`). It names OpenCLI `1.8.7`, daemon `127.0.0.1:19825`, extension `1.0.24`, context `c6b6sypp`, alias `mckenna`, and self-profile `https://www.linkedin.com/in/mckennashade/` with exit 0. This is **BROWSER_VERIFIED_HISTORICAL**, sourced to the user-supplied controller handoff, not a fresh native read in this task. Preserve the working installation/session and select `mckenna` explicitly, with no fallback account. Do not repeat the counts-only inbox check absent a new failure.

Source attachment: `/Users/alex-byteport/.codex/attachments/a0d725f9-9e4b-4e70-aa93-d4e366f90010/pasted-text.txt`.

The handoff reports Windows Hermes and playbook `mckenna-linkedin-sdr`, but native executor admission, Docker/WSL registration and live GTM admission remain unverified. The current Byteport healthcare/medical-only scope supersedes the older handoff's unresolved receiving-business note. No Attio credentials or other-profile access are granted by this registration.

The existing Claude `Setup` session was found at `https://claude.ai/code/session_01DDBEaWXU6cmuritS2KHqZR`; the sidebar listed it as running, but opening it required fresh device sign-in. Therefore current remote output could not be read. The referenced older Codex controller task was not readable on this host.

The controller public-key fingerprint in the handoff is `SHA256:VlGAPkeeF/9S0p5SJ7tH871/I6ZVg8nf9s+7SMyWrr4`, belonging to the MacBook controller. It does not match this Agent Mini's checked public keys. Do not substitute a local key or alter Windows key files based on that mismatch. Diagnose the exact remote account/key-file mapping read-only first; any access change requires review of the concrete target and action.


Controller readback in this task succeeded over existing pinned SSH: `Alexs-MacBook-Pro-3.local`, user `alexnewiger`, with the exact handoff controller public-key fingerprint. The MacBook already pins both Victus DNS and IP to ED25519 fingerprint `SHA256:rw1KinO24Nu3W5+xc5t3CD6r1tjzIBdAwDQALTB6zHA`. Its SSH config has no Victus account mapping. Its `HERMES_HANDOFF.md` records prior rejected attempts for `destr` and `Destry`; these are not verified authorized usernames and were not retried. No host trust or access was changed.

The next remote step is read-only diagnosis through the existing Claude Setup session after device sign-in: verify hostname/whoami, explicitly run `opencli --profile mckenna linkedin whoami -f json`, and inspect the actual Windows SSH account mapping and Hermes admission interface without editing keys, permissions, services or ports. If a security change is necessary, return the exact proposed file/account/permission change for action-time approval before execution. Reuse existing sessions and preserve the working browser; do not start outreach or duplicate setup jobs.


## Browser recovery

Fresh native output inspected through the existing connected Claude Remote Control Setup session on 2026-09-14 verified `hostname: DestryPC`, `whoami: destrypc\destry`, Windows 11 Home build 26200, with a non-elevated token. The administrator SSH key file and user key file are missing. The controller key and pinned Victus ED25519 fingerprints match the records above.

OpenCLI doctor passed, but its stale LinkedIn automation lease initially produced `Navigation rejected`. The scoped recovery released only the tool-owned LinkedIn automation lease for context `c6b6sypp`; user Chrome login and the other context were preserved. The subsequent command `opencli --profile c6b6sypp linkedin whoami --window foreground -f json` returned at `2026-09-14T11:58:20.8256396-07:00`: `logged_in=true`, `site=linkedin`, `public_id=mckennashade`, `name=McKenna Shade`, exit `0`. This supersedes the prior historical-only browser status.

The existing `mckenna-linkedin-sdr` skill was backed up and updated on Victus. Native `hermes skills list` shows it enabled. The readback confirms Byteport healthcare/medical-only scope, sole Victus browser ownership, no fallback account, per-action write approval and continued live-dispatch HOLD. A bounded stale-lease recovery instruction was added to the same skill.

The controller route is now ready for **preparation only** with fresh identity/device evidence. The fleet executor is still HELD: the prior Hermes gateway process is gone, no listener exists on 8642, and its running state file is stale. SSH key installation and fleet admission have not occurred. Preparation does not depend on new SSH authorization and produces `awaiting_action_approval`, never a send receipt.

A conservative missing-file-only, source-restricted SSH repair and guarded rollback are prepared at `/Users/alex-byteport/.buzz/VICTUS_SSH_REPAIR_20260914/`. This proposal authorizes the controller through the existing Windows administrator SSH rule; it requires explicit action-time approval and elevation. No key, ACL, firewall, credential or service change has been executed. The local proposal still needs native Windows syntax/runtime validation; the separately generated generic Claude proposal passed its parser but is not the source-restricted proposal.


## Gateway recovery

Native Windows readback at 2026-09-14 12:04:08 PDT verifies Hermes gateway PID 24548 listening on the existing `0.0.0.0:8642` binding after starting the existing `Hermes_Gateway` task. Telegram and API are connected; Slack is retrying with invalid authentication. Existing cron, kanban, delivery and Telegram pending-update queues were inspected before restart and reported empty; no outreach was dispatched. The scheduled task configuration was preserved. This supersedes the stopped-gateway observation above.

Native local and Victus Tailscale-address health requests returned HTTP 200. Missing/wrong API credentials returned HTTP 401. Authenticated `/v1/models` returned HTTP 200 with `hermes-agent`; `/v1/skills` returned HTTP 500 from an installed-code signature mismatch, with a bounded repair in progress. No credentials were exported. Independent health requests from this Mac and the pinned MacBook controller each timed out after 10 seconds, so cross-device API reachability and fleet execution remain unverified.


### Skills API repair verified

The installed `gateway/platforms/api_server.py` was backed up, then its unsupported `include_editorial=True` argument to `_find_all_skills` was removed. Native compile and focused offline regression passed: signature matched, missing/wrong credentials returned 401, authenticated read returned 200 with McKenna present.

After another queue/pending-update check and restart through the same existing task, native readback at 2026-09-14 12:09:25 PDT shows PID **4568**, listener `0.0.0.0:8642`, Telegram/API connected and zero active agents. Live authenticated `/v1/models` and `/v1/skills` both returned **200**; skills contained **103 entries**, including `mckenna-linkedin-sdr`. Missing and incorrect credentials still returned **401**. This supersedes the HTTP 500 observation above.

Remaining status: **preparation ready; fleet execution HELD**. The controller-to-Victus API health request timed out; no fleet adapter admission or SSH key installation has occurred. Slack authentication remains invalid. Neither a local API read nor browser identity verification proves delivery. The source-restricted Windows SSH repair and rollback proposals parsed with zero errors but were not executed; actual elevated key-file creation remains pending action-time approval.
