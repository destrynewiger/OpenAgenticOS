---
ontology: true
type: reference
domain: gtm-command-center
summary: Every launchd agent and Hermes cron job on the three Macs, with category, target-architecture replacement, rollback path and disposition; nothing is retired before a verified replacement
tags: [schedulers, launchd, hermes-cron, inventory, rollback]
status: active
discovered: 2026-09-14
verified: true
---

# Scheduler inventory

Read-only inventory taken 2026-09-14 18:45 PDT over Tailscale. Apple and Google agents omitted. Dispositions: KEEP (part of the target design), REPLACE (retire only after the named replacement is verified and a safe cutover is approved), REVIEW (owner decision needed), OUT (not Byteport GTM; never touched by this project).

Rollback rule for any retirement: the plist is moved, never deleted, to `~/Library/LaunchAgents/retired/<date>/` with a manifest line; re-enable with `launchctl bootstrap gui/$(id -u) <plist path>`. Hermes cron jobs are disabled by flipping `enabled` in the profile's `cron/jobs.json` after copying it to `jobs.json.bak-<date>`; re-enable by restoring the flag. Cutover requires: replacement running, one verified receipt from it, owner approval, then retirement.

## Alex-Agent-Mini (control plane, 29 agents)

| Scheduler | Cadence | What it does | Category | Replacement in target design | Disposition |
|---|---|---|---|---|---|
| com.byteport.gtm-command-center | keepalive | the GTM engine on 4100: research, routing, dashboard | control plane | itself, consolidated | KEEP |
| com.alex.inference.ollama | keepalive | managed Ollama engine on 11536 for PAIR | inference fabric | backup-mini daemon primary (phase 1); this stays as local fallback | KEEP |
| com.byteport.local-model | manual | second `ollama serve` (duplicate; a third instance on 11434 is Raycast-spawned) | inference fabric | one Ollama per machine | REVIEW (PC-8) |
| com.alex.pair.desktop | 60 s | PAIR desktop launcher, engine port 11536 | inference fabric | keep while PAIR stays in the path | KEEP |
| com.alex.pair.discovery.{backup,hp,macbook,oakland,victus} | keepalive | dns-sd advertisements of peers | inference fabric | Tailscale addressing in phase 1 | REPLACE after phase 1 |
| com.alex.switchyard.local | keepalive | inference-router switchyard on 4000 | inference fabric | control-plane router | REPLACE after phase 2 |
| com.byteport.buzz-schedule-bridge | 300 s | supplies schedule ticks to Buzz workflows | duplicate scheduler | control-plane job queue | REPLACE after phase 2 |
| com.byteport.human-job-dispatcher | 30 s | human-job router dispatcher (global dispatch disabled) | duplicate scheduler | control-plane queue plus executors | REPLACE after phase 2 |
| com.byteport.telegram-job-intake | 30 s | Telegram job intake into the human-job router | intake | control-plane intake adapter | REPLACE after phase 2 |
| com.byteport.control-plane-visibility | 60 s | sanitized visibility sync | reporting | dashboard | REPLACE after phase 4 |
| ai.hermes.gateway | keepalive | Hermes fleet-control gateway (Nous cloud model) | agent runtime | agents become builders, not runtime | REVIEW (phase 2) |
| Hermes root cron: Guarded Local Model Drain (7bb2a5ab655c) | 15 min | hermes_cron drain job feeding execution results | duplicate scheduler | control-plane queue | REPLACE after phase 2 |
| Hermes root cron: Attio signal task closer (3f3f831c1ae6) | weekdays 09:00 | CRM task closer; skipped since 2026-09-02 on config drift | CRM | CRM writes only through the approval inbox | REVIEW |
| ai.openclaw.gateway | keepalive | OpenClaw gateway | agent runtime | none | OUT |
| com.byteport.agentic-os, com.byteport.openviking-byteport-ops, com.byteport.hermes-agent-screens.local, com.byteport.hermes-active-work-guard | keepalive | agent desktop, OpenViking ops, screen driver, work guard | agent tooling | phase 2 decides | REVIEW |
| com.byteport.workstation-health | 6 h | health script | monitoring | dashboard health | KEEP |
| com.byteport.obsidian-memory, com.destrynewiger.memory-sync, Handy, com.jcode.hotkey, com.alexnewiger.paperclip, org.byteport.deskflow, org.byteport.deskflow-tunnel (not loaded, crash-looped toward an offline spare) | various | personal tooling | personal | none | OUT (deskflow-tunnel: REVIEW for removal) |

## Byteport backup mini (16 agents)

| Scheduler | Cadence | What it does | Category | Replacement | Disposition |
|---|---|---|---|---|---|
| ai.hermes.gateway-katherine | keepalive | Katherine's Hermes gateway, listener 100.108.229.31:8378 | principal automation | canonical Katherine home (phase 2); the MacBook duplicate retires later | KEEP |
| ai.hermes.gateway | keepalive | fleet-control gateway | agent runtime | phase 2 decides | REVIEW |
| Hermes root cron: 12 Katherine jobs (LinkedIn events and strategic network 4x daily; X events and buyer network 5x daily; daily brief; content studio; buyer-community pipeline) | daily crons | live LinkedIn and X automation for Katherine | principal automation | phase 2 executor jobs, replaced one at a time with Katherine's approval | REPLACE after phase 2 |
| Hermes katherine profile cron: Wellfound applicant operator, Byteport event operator, X hiring and events publisher, executive outreach planner, speaker-opportunity brief | daily crons | Katherine's operational jobs | principal automation | same as above | REPLACE after phase 2 |
| com.alex.inference.ollama | keepalive | Ollama.app engine | inference fabric | becomes the primary daemon (PC-2) | KEEP |
| com.alex.pair.desktop, com.alex.pair.discovery.{alexagent,hp,macbook,oakland,victus}, com.alex.switchyard.local | 60 s / keepalive | PAIR launcher, peer advertisements, switchyard | inference fabric | as on the control plane | REPLACE after phase 1 |
| com.byteport.keep-awake | keepalive | caffeinate | infrastructure | required by phase 1 | KEEP |
| com.byteport.opencli-daemon | keepalive | OpenCLI browser automation daemon | executor candidate | phase 2 LinkedIn executor | KEEP |
| com.byteport.hermes-agent-screens.cua | keepalive | screen driver | agent tooling | phase 2 decides | REVIEW |
| backups-keepalive-20260908, backups-opencli-20260908 | unknown | backup copies of two plists | leftover | none | REVIEW (remove) |
| org.byteport.deskflow | runatload | Deskflow | personal | none | OUT |

## MacBook Pro (45 agents; Rippling-managed employer device)

| Scheduler | Cadence | What it does | Category | Replacement | Disposition |
|---|---|---|---|---|---|
| com.byteport.messages-worker | 60 s | fail-closed iMessage executor for approved jobs | executor | the model for phase 2 executors; moves to a Byteport-owned device | KEEP until replaced |
| ai.hermes.gateway-katherine | keepalive | duplicate Katherine gateway | principal automation | backup mini is canonical | REPLACE after phase 2 |
| ai.hermes.gateway-byteport-events plus profile cron (Notion parser, daily action brief, monthly goal review, sourced discovery, draft queue) | keepalive / weekly and daily crons | events profile jobs | principal automation | phase 2 queue | REPLACE after phase 2 |
| Hermes john-bacchi profile cron (Reddit watcher, Reddit post ideas) and root cron John LI jobs (invite, acceptances, health, replies) | disabled | John's LinkedIn and Reddit automations | principal automation | phase 2 executor on a Byteport-owned device | REPLACE (already disabled) |
| Hermes katherine profile cron (daily brief enabled; LI discovery and acceptances disabled) and root cron: Katherine speaker submissions handoff (60 min) | crons | Katherine's jobs, duplicated here | principal automation | backup mini | REPLACE after phase 2 |
| Hermes root cron: Victus setup bridges, Victus SSH gate | disabled | Victus onboarding | fleet | Kenna's device decision | REVIEW |
| com.byteport.gtm-sync | 900 s | assembly-line sync script | duplicate scheduler | control-plane queue | REPLACE after phase 2 |
| com.byteport-bdr-agent | hourly at :35 | BDR agent script | principal automation | phase 2 queue | REPLACE after phase 2 |
| com.byteport.monitor | 900 s | alerting script | monitoring | dashboard | REPLACE after phase 4 |
| com.byteport.n8n | keepalive | n8n workflow engine (flows not yet inventoried) | duplicate scheduler | control-plane queue | REVIEW then REPLACE |
| com.cloudflare.cloudflared (tunnel linki-gradient) | keepalive | public tunnel for Linki | network exposure | none in target design | REVIEW (PC-7, owner decision) |
| com.hermes.mcp-http, com.agentic-os.desktop, ai.openclaw.gateway, ai.openclaw.memory-mirror, ai.raindrop.workshop | keepalive / 300 s | agent tooling | agent tooling | phase 2 decides | REVIEW |
| com.alex.inference.ollama, com.alex.pair.desktop, com.alex.pair.discovery.{alexagent,backup,hp,oakland,victus}, com.alex.switchyard.{local,hybrid} | keepalive / 60 s | inference fabric | inference fabric | second inference node until Kenna's device exists | KEEP through phase 1 |
| com.byteport.keep-awake, com.byteport.opencli-daemon, com.byteport.hermes-agent-screens.local, com.byteport.hermes-active-work-guard | keepalive | infrastructure and executor tooling | executor tooling | phase 2 decides | KEEP |
| com.rootly.gtm-auto, com.rootly.gtm-memory-sync, com.rootly.gtm-server | daily / 600 s / keepalive | Rootly lane | other employer | none | OUT, never touched |
| com.agent-stack.snapshot, com.agent-stack.vault-sync, com.agent-stack.obsidian-mcp-env, com.alexnewiger.paperclip, com.deskflow.tailnet, com.jcode.hotkey, com.polar.browser.update-helper, com.user.brewupdate (malformed plist, not loaded), sh.brew.colima | various | personal and dev tooling | personal | none | OUT |

## Counts

| Host | Agents | KEEP | REPLACE later | REVIEW | OUT |
|---|---|---|---|---|---|
| Alex-Agent-Mini | 29 | 5 | 11 | 6 | 7 |
| Byteport backup | 16 | 4 | 7 | 3 | 1 |
| MacBook Pro | 45 | 7 | 13 | 10 | 12 |

Counts group the dns-sd entries individually; Hermes cron jobs are listed but not counted as agents. No scheduler was changed in phase 0.
