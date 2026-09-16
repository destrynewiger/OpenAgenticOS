---
ontology: true
type: workflow-spec
domain: gtm-command-center
summary: Exact changes prepared for Alex's action-time approval; none executed; each with gate category, steps, evidence and rollback
tags: [approval, prepared-changes, consolidation]
status: active
discovered: 2026-09-14
verified: true
---

# Prepared changes awaiting approval

Nothing in this file has been executed. Each item names the gate it touches so Alex can approve at action time. Codex may verify the steps; only Alex approves.

## PC-1: lighten the backup mini without losing Katherine (phase 1)

- Gate: none of the protected boundaries; changes which apps run on a device.
- Steps: quit and remove from login items ChatGPT, Codex and LM Studio on `byteport@Byteports-Mac-mini`; keep Chrome installed, quit it when idle so the executor launches Katherine's profile per job; keep `ai.hermes.gateway-katherine`, Messages, keep-awake and opencli-daemon. Do not uninstall Chrome: Katherine's signed-in profile lives there.
- Evidence after: `memory_pressure` free percentage and `/api/routing/status` showing the backup above the 4.89 GB reserve.
- Rollback: reopen the apps; nothing is deleted.

## PC-2: Ollama daemon on the backup mini bound to its Tailscale address (phase 1)

- Gate: network exposure (port 11434 becomes reachable on the tailnet instead of loopback).
- Steps: replace the `com.alex.inference.ollama` plist on the backup with one setting `OLLAMA_HOST=100.108.229.31:11434`, `OLLAMA_KEEP_ALIVE=-1`, `OLLAMA_NUM_PARALLEL=2`, `OLLAMA_MAX_LOADED_MODELS=2`; keep the existing plist as the rollback copy; pre-pull `qwen3.5:2b` and `qwen3.5:9b`; confirm residency with `/api/ps`. Restrict reachability with a Tailscale ACL that allows 11434 only from Alex-Agent-Mini and the MacBook Pro. A worker draft of the plist and memory table is being produced by the Gemini route into `WORKER_OUTPUTS/gemini-ollama-daemon.md` and must be reviewed before use.
- Evidence after: `curl http://100.108.229.31:11434/api/ps` from Alex-Agent-Mini lists both models; `POST /api/routing/decision` ranks the backup first.
- Rollback: restore the original plist and `launchctl kickstart -k` the service; loopback-only binding returns.

## PC-3: routing policy prefers the backup mini (phase 1)

- Gate: none; a config edit in `prospecting-assembly-line/config/pair-routing-policy.json` (currently ranked by resource headroom, which will favor the backup once PC-1 and PC-2 land). May need no change.
- Evidence after: decision readback as in PC-2.
- Rollback: git revert in that repository.

## PC-4: John's channel home on the Oakland mini (phase 2 and 5)

- Gate: credentials and principal authority. A macOS user on the Oakland mini signed into John's Apple ID, with Messages enabled for the 415 line. John enters his own credentials and approves two-factor; no agent handles them.
- Steps: at the apartment, log into the mini, create the user, John signs in, enable auto-login for that user, keep-awake, Remote Login stays as it is today.
- Evidence after: Messages on that user shows the 415 line under "You can be reached at"; an identity receipt from the executor.
- Rollback: sign the Apple ID out of that user.

## PC-5: executor workers per device (phase 2)

- Gate: new scheduled services on each device.
- Steps: one launchd agent per device running the pull-only executor with read access to its own Chrome profile or Messages and no database write access; the MacBook messages worker is the pattern.
- Rollback: unload the agent; plist retained.

## PC-6: scheduler retirements (after phase 2, one at a time)

- Gate: scheduler retirement. Each retirement requires the replacement running, one verified receipt from it, and approval. Candidates and rollback paths are listed in `SCHEDULER_INVENTORY.md`.

## PC-7: the Linki public tunnel on the MacBook (owner decision)

- Gate: network exposure. `com.cloudflare.cloudflared` runs tunnel `linki-gradient`. The target design has no hosted gateway. Decide keep or close; closing means unloading the agent and revoking the tunnel in Cloudflare, which Alex does.

## PC-8: duplicate Ollama instances on Alex-Agent-Mini (phase 1)

- Gate: inference fabric only. Three `ollama serve` processes exist: launchd `com.alex.inference.ollama` on 11536 (used by PAIR), a Raycast-spawned one on 11434, and `com.byteport.local-model`. Proposal: keep the launchd engine, unload `com.byteport.local-model`, stop the Raycast extension from spawning Ollama.
- Rollback: reload the plist.

## PC-9: Katherine's canonical home (phase 2)

- Gate: principal authority. Katherine's gateway and profile exist on both the backup mini and the Rippling-managed MacBook. Proposal: the backup mini is canonical; the MacBook duplicate retires under PC-6 rules after the executor is verified.

## PC-10: OpenCLI Browser Bridge as the phase 2 LinkedIn executor mechanism

- Gate: none for the read-only readback; every write action (connect, message) stays behind the acting principal's action-time approval and disabled global dispatch.
- Verified 2026-09-15: OpenCLI 1.8.6 to 1.8.7 is installed on all three Macs with the daemon running on port 19825 and the Chrome extension connected. Connected profiles: Alex-Agent-Mini alias `byteport` (bhz3ym3k); backup mini alias `katherine` (sk4c7m4r) plus unnamed `2yt2zjvk`; MacBook Pro three unnamed contexts. The bridge drives the real logged-in Chrome profile through the extension; there is no profile folder to mount and no cookie leaves the device.
- Real syntax (the Telegram checklist's `--url` and `--evaluate` flags and `~/.opencli/<alias>/` folders do not exist): `opencli --profile <alias> browser <session> open <url> --window background`, then `state`, `eval "<js>"`, `screenshot`, and `close`. `OPENCLI_WINDOW=background` is honored. Aliases are assigned with `opencli profile rename <contextId> <alias>`.
- Identity readback, the receipt the executor records before any action: open `https://www.linkedin.com/in/me/`, read `state`, confirm the resolved `/in/<slug>` equals the principal's registered profile URL and that no login form is present, then `close`. Proven for Alex on 2026-09-15.
- Not to be done by hand: the connection-request and message snippets in the Telegram checklist. They are the executor's job, gated by approval, with caps and pacing, using the principal's Byteport voice sources under `principals/sources/`; Rootly voice material is never used for Byteport outreach.
- Before John or Scott can be executed: enable the extension in their Chrome profiles and assign aliases; do not probe the unnamed MacBook contexts, since that machine also holds Rootly profiles.
- Rollback: `opencli daemon stop`; nothing else changes.

## PC-11: Kenna operates her own LinkedIn through her own Muse on the Victus (updated 2026-09-15: Victus, not an iPhone)

- Gate: principal authority and the phase 5 device decision; Alex confirms.
- Proposal (Alex's decision 2026-09-15): the Victus HP is Kenna's device. Her Google and LinkedIn sessions are already signed in there and OpenCLI verified her profile as `mckennashade` on 2026-09-13. Alex creates a Muse account for her on that machine and pastes the operator prompt; Muse operates only her session, drafts reviewed before anything sends. One operator per identity: the existing Hermes `mckenna-linkedin-sdr` skill on Victus stays dormant while Muse is the operator, so no double outreach. Alex's own Chrome and LinkedIn session on Victus is removed so only Kenna's identity lives on that box. The Victus SSH repair (`~/.buzz/VICTUS_SSH_REPAIR_20260914/`, MacBook controller key VlGA...) becomes optional maintenance, not a prerequisite.
- Rejected: Muse's option of mounting a Kenna OpenCLI profile into a cloud container. The bridge has no mountable profile, and moving a LinkedIn session to a cloud host is the cookie-export pattern that gets accounts restricted.
- Integration: until phase 3, dedup runs through the shared prospect sheet; phase 3 adds an approval-inbox export so her queue comes from the control plane rather than a spreadsheet.

## PC-12: let the control plane reach the Oakland mini directly over Tailscale (transport path only)

- Gate: routing transport for one node; pinned-certificate authentication is unchanged, no new exposure. Prepared, not applied.
- Evidence 2026-09-15: this mini holds Oakland's pin and its `member` entry in the same cluster; Oakland pins every peer; from this mini Oakland answers on 14318 (node info), 14322 (control) and 11434 (Ollama) over Tailscale. The router still reports Oakland offline and untrusted with `Verified MacBook LAN relay is unavailable`, because `pair-cluster-client.js` forces Oakland through a nested MacBook LAN relay written when Oakland sat at its login window.
- Change: allow the direct Tailscale overlay for Oakland when the relay is unavailable, keeping `pinnedAgent` verification; add a transport test. Low priority: Oakland is not an inference node in the target design and executors do not use PAIR.
- Rollback: git revert in prospecting-assembly-line.

### PC-11 amendment, 2026-09-15 15:10 PDT: Muse drafts, the Victus executes

Alex's decision: Muse is Kenna's research and drafting assistant on its own credits; it never opens LinkedIn, never logs into any account, never sends. The only thing that touches LinkedIn is Kenna's own session on the Victus, driven locally by Hermes with the OpenCLI Browser Bridge, after Kenna approves each row. The handoff between the two is the shared prospect sheet, which is the phase 2 queue for this lane until the control plane export exists.

Sheet contract (one row per person): `person_ref, name, title, company, linkedin_url, sector, sector_evidence_url, owner, status, draft_note, draft_message, approved_by, approved_at, sent_at, receipt, notes`. Status values: `new`, `qualified`, `draft_ready`, `approved`, `sent`, `accepted`, `messaged`, `skipped`. Muse writes only `sector`, `sector_evidence_url`, `draft_note`, `draft_message`, `notes` and moves `new` to `qualified` or `draft_ready`. Kenna alone sets `approved`. The Victus executor acts only on `approved` rows, writes `sent_at` and `receipt`, and moves to `sent`, later `accepted` when observed; Muse then drafts `draft_message` for `accepted` rows. Nobody edits a row past `approved` except the executor. Rows with `owner` other than `kenna` are read-only to Muse.

## PC-14: Hermes uses free models first (applied where safe, prepared elsewhere)

- Gate: none of the protected boundaries; it changes which model each Hermes profile calls first. Alex asked for it on 2026-09-15.
- Policy: primary `nvidia/nemotron-3-super-120b-a12b:free` through Hermes's built-in `openrouter` provider (each profile's `.env` already holds `OPENROUTER_API_KEY`), then a chain of free models (`nvidia/nemotron-3-ultra-550b-a55b:free`, `poolside/laguna-s-2.1:free`, `nvidia/nemotron-3.5-lightning:free`, plus whatever free entries the profile already had on Nous), then the previous paid primary as the last resort. Verified against OpenRouter's public catalog: 18 free models with tool calling on 2026-09-15.
- Applied and tested with a one-shot "OK" reply after a gateway restart: Alex-Agent-Mini root (backup `~/.hermes/config.yaml.bak-freefirst-20260915T143046`), Byteport backup mini root and katherine (backups `*.bak-freefirst-20260915T143511`). The backup mini's root had been spending Codex credits (`openai-codex` gpt-5.6-sol) on every turn; it no longer does. Cosmetic: the backup chains now list nemotron-3-super:free twice.
- Not applied, on purpose: the MacBook Pro, where every profile routes through a local router on `localhost:20128` that owns model policy; the Oakland mini, where root goes through the switchyard router on 4001 and the other profiles belong to the Gradient lane; every `john-bacchi` profile (dual lane). The Victus, unreachable from here, gets the same YAML by hand. The fleet-control profiles were already free.
- Privacy note for Alex: free OpenRouter routes may use providers that retain or train on prompts; set the OpenRouter account privacy option to exclude such providers, or keep prospect-bearing profiles on Nous. The routing policy for the research engine is unchanged and still bars confidential inputs from free cloud routes.
- Rollback per profile: copy the `.bak-freefirst-<stamp>` file back over `config.yaml` and `launchctl kickstart -k gui/$(id -u)/<gateway label>`.

### PC-14 update, Victus, 2026-09-15 15:05 PDT

The Victus Hermes (home `C:\Users\Destry\AppData\Local\hermes`) already ran a free primary, `meituan/longcat-2.0:free` on Nous, with an empty fallback chain. Over the new SSH link the free chain (four OpenRouter free models, then Nous GLM-5.2) was written into its config with a `config.yaml.bak-freefirst-<stamp>` backup; the primary was left as is. Hermes launchers on that box refuse non-interactive SSH sessions, so the gateway restart and the `hermes fallback list` confirmation happen in the desktop app. Its `.env` holds the OpenRouter key.

### PC-12 applied, 2026-09-15 15:35 PDT

Alex asked for every machine to be able to talk. `prospecting-assembly-line/pair-cluster-client.js` now lets Oakland fall back to the pinned Tailscale netstack transport when no MacBook LAN relay hint exists; a malformed relay hint still fails closed inside the nested builder, and destination pins are unchanged. `tests/pair-nested-transport.test.js` asserts the new fallback and the preserved fail-closed path (4 of 4 pass). Backups: `pair-cluster-client.js.bak-pc12-<stamp>` and the test's `.bak-pc12-<stamp>`. The engine was restarted while idle; the router now reports Alex-Agent-Mini, Oakland, MacBook Pro, Byteport backup and Victus online and trusted. Destry HP remains offline to the router (node-info timeout) and has no role.


## PC-15 applied, 2026-09-15 15:08 PDT: Kenna's Victus in Agent Screens on both controllers

- What: the Hermes desktop plugin `~/.hermes/desktop-plugins/agent-screens` (fixed device table `devices.py`, service on 127.0.0.1:8766) on the MacBook Pro and on Alex-Agent-Mini now lists the Victus as source `mckenna` (agent McKenna, device "HP Victus", capture `ssh_windows` over the `victus` SSH alias, takeover `preview_only`).
- Evidence: the MacBook already carried exactly that entry since 2026-09-13 22:40 (not written by this session). The duplicate `kenna` entry this session had added there was removed again and the MacBook file is byte-identical to its pre-edit backup; the Alex-Agent-Mini entry was renamed to the same definition so both controllers agree. Backups: mini `devices.py.bak-kenna-20260915T14513` (pre-edit) and `devices.py.bak-mckenna-20260915T150835`; MacBook `devices.py.bak-kenna-20260915T145145` (pre-edit) and `devices.py.bak-dedup-20260915T150840`. Both services restarted with `launchctl kickstart -k gui/$(id -u)/com.byteport.hermes-agent-screens.local`; `/status?source=mckenna` answers ok on both.
- Known limit: `/frame?source=mckenna` returns 503 `frame_unavailable` on both controllers. The plugin's Windows capture runs `Get-Command cua-driver` and `cua-driver call get_desktop_state` on the target, and the Victus has no driver daemon in Kenna's logon session (PC-15b). Take-control for any Windows device other than Scott's HP is not implemented in `launcher.py` (`route_unavailable`), so `preview_only` is the honest label.
- Rollback: copy the pre-edit backup over `devices.py` on the controller and kickstart the same label.

## PC-15b: start the screen-capture driver in Kenna's logon session on the Victus (prepared; Alex approves, Kenna should be told)

- Gate: this makes Kenna's desktop viewable by the two controllers whenever she is logged in, over the SSH keys installed on 2026-09-15. That is an exposure decision for Alex, and a courtesy notice for Kenna; nothing here was applied.
- Evidence: the Victus already holds cua-driver 0.28.1 at `C:\Users\Destry\.cua-driver\packages\releases\0.28.1-x86_64-pc-windows-msvc\cua-driver.exe` (installed 2026-09-12; `AppData\Local\Programs\Cua\cua-driver\bin` is an empty leftover and nothing is on PATH). From the SSH session (Windows session 0) `cua-driver call get_desktop_state` answers "Cua Driver daemon is not running on \\.\pipe\cua-driver". Destry's HP, whose preview works, runs the daemon from the logon task `\cua-driver-serve` (principal destr, interactive, hidden `Start-Process cua-driver.exe serve`, MultipleInstances IgnoreNew, no time limit) and has the release directory on the user PATH.
- Change, in a PowerShell window on the Victus as Destry (Hermes there can run it under Alex's direction):

```powershell
$exe = "C:\Users\Destry\.cua-driver\packages\releases\0.28.1-x86_64-pc-windows-msvc\cua-driver.exe"
$cmd = "Start-Process -FilePath '$exe' -ArgumentList 'serve' -WindowStyle Hidden -WorkingDirectory 'C:\Users\Destry'"
$action   = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -NonInteractive -Command `"$cmd`""
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User "Destry"
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "cua-driver-serve" -Action $action -Trigger $trigger -Settings $settings -User "Destry" -RunLevel Limited
Start-ScheduledTask -TaskName "cua-driver-serve"
[Environment]::SetEnvironmentVariable("PATH", ([Environment]::GetEnvironmentVariable("PATH","User") + ";" + (Split-Path $exe)), "User")
```

- Note: the HP task runs at `RunLevel Highest`; screen preview does not need it, so this proposal uses `Limited`.
- Verify from either controller: `ssh victus powershell -NoProfile -Command "cua-driver status"` reports running, then `curl -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:8766/frame?source=mckenna'` returns 200 on the MacBook and on this mini.
- Rollback: `Unregister-ScheduledTask -TaskName cua-driver-serve -Confirm:$false`, `& $exe stop`, and remove the PATH segment again.

## PC-16: one supervisor for the OpenCLI daemon on the Oakland mini (prepared; cutover on John's lane)

- Gate: supervisor swap on a live executor host; a few seconds of bridge outage while the Chrome extension reconnects. Do it when John's lane is idle. Nothing applied.
- Evidence 2026-09-15: launchd job `com.byteport.opencli-daemon` (KeepAlive, RunAtLoad) runs `~/.hermes/node/bin/node ~/.local/lib/node_modules/@jackwener/opencli/dist/src/daemon.js`, but 127.0.0.1:19825 is held by an orphaned daemon (pid 1537, started 2026-09-09 21:55, re-parented to launchd after whatever spawned it exited) running the second copy under `~/.npm-global/lib/node_modules/@jackwener/opencli`. Both copies are v1.8.7. The job retries about every 10 s and dies with EADDRINUSE: 96,338 failures so far, `~/Library/Logs/opencli-daemon.err.log` at 32 MB. The bridge itself works (John's identity readback verified 2026-09-15). `com.agent-stack.opencli-env` only sets `OPENCLI_WINDOW=background`; `com.hermes.clawx-browser` is a separate service.
- Change: `kill 1537`; within 10 s the launchd job takes the port. Verify with `opencli profile list` (john-linkedin and rootly-ops connected) and the john-linkedin identity readback; then `: > ~/Library/Logs/opencli-daemon.err.log`. Later, remove whichever copy the job does not reference.
- Rollback: `launchctl bootout gui/$(id -u)/com.byteport.opencli-daemon` and start the npm-global copy by hand with the same node binary.

## PC-17: Oakland mini disk pressure (report; deletions are Alex's call)

- Evidence 2026-09-15 15:30 PDT: the Data volume has 2.3 GB free of 228 GB. Largest consumers: `~/hermes-workspace` 16 G (projects 10 G, .git 2.3 G), `~/.hermes` 13 G (`state.db` 5.5 GB, hermes-agent 3.8 G, profiles 1.7 G, fleet-repair-backups 936 M), `~/Library` 15 G (Application Support 11 G: Google 4.0 G, Claude 1.7 G, Buzz 1.0 G; Caches 2.9 G, of which two ShipIt update caches hold 1.2 G), `~/.colima` 11 G with colima not running, `~/Developer` 10 G, `~/.openclaw` 7.4 G, `~/Documents` 7 G, `/Applications` 15 G, `/opt` 8.3 G, `/private/var/folders` 5.1 G, three local Time Machine snapshots.
- Why it matters: below a few GB macOS and SQLite writers (Hermes state, receipts) start failing in ways that look like application bugs.
- Reversible candidates, nothing done: `rm -rf ~/Library/Caches/com.anthropic.claudefordesktop.ShipIt ~/Library/Caches/com.anysphere.sand.ShipIt` (1.2 G, update staging), `hermes sessions optimize` and `hermes sessions prune` for `state.db`, `tmutil thinlocalsnapshots / 20000000000 4`, and `colima delete` if Docker on Oakland is unused (11 G).

## PC-18: route the two 1B-token grants into Hermes and the engine (prepared; needs the provider's name)

- Gate: none of the protected boundaries; it changes which model runs first. Blocked only on one fact from Alex: which service issued the grant and whether it exposes an API key. No key exists on any machine yet (checked every Hermes `.env` on 2026-09-15: OpenRouter, Anthropic and Slack only).
- Evidence: the only well-known "1 billion tokens" grant is Mistral's free plan (1B tokens per month per account, 1 request per second, 500k tokens per minute). Hermes resolves a custom provider's key as `<VENDOR>_API_KEY` from `$HERMES_HOME/.env`, derived from the endpoint host (api.mistral.ai gives `MISTRAL_API_KEY`); `custom:<name>` plus `model.base_url` is the config shape Hermes's own tests use.
- Change, per machine, once the key is in `.env`: `~/.hermes/hermes-agent/venv/bin/python scripts/wire-credit-provider.py --name <vendor> --base-url <url> --model <model> --apply --kickstart <gateway label> --test` on Alex-Agent-Mini (root and fleet-control) and the backup mini (root and katherine). The Victus gets Kenna's own key in `C:\Users\Destry\AppData\Local\hermes\.env` and the same four `model:` keys by hand, then a restart from the desktop app. The old primary becomes the first fallback; the free chain stays behind it. Alex's key never leaves Alex's machines; Kenna's never leaves the Victus.
- Engine: `src/llm.js` gains an OpenAI-compatible entry (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`) so briefs and call prep are written by the credited model; and a cloud research route in `executionRouting.js` (same idempotency keys, same receipts, paced at one request per second) lets the night window research every account with a real model instead of `qwen3.5:2b`. Both are code changes with tests; not started until the provider is named.
- Scaffolding already in place: five paused Hermes cron jobs on Alex-Agent-Mini (`attio-gap-proposals`, `inbox-triage-proposals`, `invite-drafts`, `seo-draft-batch`, and the executor `attio-apply-approved`), the `byteport-proposal-queue` skill, `scripts/proposal-queue.mjs`, `scripts/attio-gap-report.mjs`, and `docs/consolidation/CREDIT_WORKFLOWS.md`.
- Rollback: copy `config.yaml.bak-credit-<stamp>` back and kickstart; `hermes cron pause` the jobs.

## PC-19: the MacBook Pro's Hermes primary points at a dead router (report; Alex's device)

- Evidence 2026-09-15: root `model.provider: openai-codex` with `base_url: http://localhost:20128/v1`; nothing listens on 20128 (OmniRoute's default port; `~/.omniroute` on the MacBook dates from 2026-09-10 and no launchd agent exists for it). The gateway log shows connection refused at 16:30 today and the chain falling through to the fallbacks, which still answer.
- Options for Alex: start OmniRoute again on 20128 as the MacBook's router, or set the primary to the same credited provider (PC-18) with the current chain behind it. Nothing changed on the Rippling-managed device.

## PC-20: John has no LinkedIn route in the routing engine (prepared; principal authority, Alex decides)

- Gate: principal authority and action surface. Nothing changed.
- Evidence 2026-09-16: `principals/channel-matrix.json` marks John's `linkedin_connections_message` **verified** (identity readback 2026-09-15), and OpenCLI on the Oakland mini shows `john-linkedin` (context c63yt8fb) as the only connected Browser Bridge profile, extension v1.0.24, daemon up 6.5 days. But `prospecting-assembly-line/config/outbound-routing-engine.json` gives `john-bacchi` only `channel_routes: ["john-outlook-email"]` and `assignment_state: "blocked_identity_authorization_and_action_surface"`. Kenna has a full `kenna-healthcare-linkedin` route; John has no LinkedIn route at all.
- Consequence: the assignment compiler cannot route a LinkedIn action to John, so his lane cannot produce assignments even though his executor surface works.
- Change when Alex authorizes it: add a `john-bacchi-linkedin` route mirroring Kenna's shape (principal_id john-bacchi, channel linkedin, provider hermes-fleet, device_label "Oakland mini", exact_profile_url `https://www.linkedin.com/in/john-bacchi-42a15172/`, execution_mode `exact_action_approval_required`, execution_readiness `preparation_only`, `requires_byteport_icp: true`, scope note "founder introductions only"), and move `assignment_state` to the prepared state once the route exists. Tests in `tests/` cover the compiler's hold behaviour.
- Rollback: git revert in prospecting-assembly-line.

## PC-21: John's approved job never reached him; the notifier cannot read Contacts (prepared; Alex runs the send)

- Evidence 2026-09-16: assignment `human-job-50100f847a81abc7` ("Post Toronto SpaceX AI x Byteport Executive Dinner on LinkedIn") was approved by the owner (`hermes://2026-09-15/owner-approved-toronto-package-to-john`), attempted at 2026-09-15T20:58:42Z and recorded `delivered: false`, `provider_receipt: null`, `error_class: "Error"`, status `held_delivery_uncertain`. It expires 2026-09-22T20:54Z and the event itself is still ahead (Thursday 22 October 2026, Don Alfonso 1890, Toronto).
- What is not the cause: the adapter. `imsg` 0.13.4 is installed and `imsg status` reports send, receive and history available; `runtime.json` has `external_delivery_enabled: true` with `delivery_adapter: imsg`. An earlier job to John delivered over the same channel on 2026-08-26.
- Most likely cause: the router resolves `contacts://person/<id>/phones/1` by driving Contacts through osascript. The same lookup for that exact person id, run from this non-interactive shell with a 15-second cap, returned nothing at all, which is what a macOS privacy gate looks like. `resolveContactReference` turns that into a plain `Error`, matching the recorded `error_class`. Not proven: the probe never returned, so a removed contact record cannot be excluded.
- Change, for Alex at the keyboard on Alex-Agent-Mini (a GUI Terminal window, so the Contacts prompt can appear and be granted): re-run `byteport-ping notify --assignment-id human-job-50100f847a81abc7 --message "<the Toronto packet>" --approval-reference "hermes://2026-09-16/owner-approved-toronto-package-to-john"`, then `byteport-ping verify-delivery --assignment-id human-job-50100f847a81abc7`, which looks for a matching delivered receipt and records it. The send stays Alex's action.
- Also noticed, not touched: `human-job-router.json` still lists john-bacchi as `verified_person_destination_unconfigured` while `destinations.json` holds a verified entry (`verified_at` 2026-08-26T20:34:12Z); the staged fleet dispatcher logs `Fleet dispatch is staged but not activated` (expected, operator hold) and its Hermes invocations fail on a malformed command line, printing Hermes usage; the Telegram intake loop fails with `composio ETIMEDOUT`. Two older assignments sit in `held_notification_destination_missing`.
