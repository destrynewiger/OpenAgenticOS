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

