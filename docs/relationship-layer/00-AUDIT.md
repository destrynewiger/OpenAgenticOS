# Relationship Intelligence Layer — Data Source Audit

**Author:** Claude · **Date:** 2026-06-18 · **Target app:** `gtm-command-center` (openagenticos, local-first Node + SQLite)

## TL;DR

The single highest-leverage fact in this whole audit:

> **3,316 of 3,483 GTM contacts already carry a LinkedIn URL. ZERO of them are linked to your 1,254-person personal network (`~/AI-Memory-Vault/14_Brain/people.jsonl`).**

The warm-intro engine the goal describes is not a build-from-scratch problem. It is a **join problem** between two datasets that already exist on this machine and never touch. Every other source (Apollo, Amplemarket, Common Room, Granola, Gmail) enriches that join — but the join itself is Phase 1 and produces booked-meeting impact within days.

---

## Current state of the target app

`gtm-command-center` is an account-centric research/calling cockpit. Schema (`src/schema.js`) is solid but has **no person identity, no relationship edges, no files, no email/meeting records.**

| Table | Rows (live `data/gtm.db`) | What it holds |
|---|---|---|
| `accounts` | 571 | Rootly target accounts, domain-deduped, scored/banded |
| `contacts` | 3,483 | Account-scoped people. 3,316 have LinkedIn, only **209 have email** |
| `signals` | 3,339 | Buying signals (new_to_role, pagerduty_detected, outage, eval…) |
| `tech_stack` | **0** | Empty — Sumble provider wired but never run |
| `call_log` | 11 | Call outcomes |
| `call_notes` | 612 | Generated call-prep cards |
| `research_briefs` / `account_briefs` / `research_quotes` | — | LLM/research artifacts |
| `tasks`, `call_queue`, `sequence_exports`, `audit_log` | — | Workflow plumbing |

Existing relationship-ish code:
- `src/graph.js` — force-directed graph, but only **account ↔ contact ↔ shared-hub** (tech/trigger). No *me*, no network, no intro paths.
- `src/knowledge/brain.js` — **misleadingly named.** It is only a markdown talk-track loader, NOT the LinkedIn network. The real network is the `brain` skill data below.
- Providers already coded: `amplemarket.js`, `commonRoom.js`, `sumble.js`, `gemini.js`, `accountBrief.js`, `googleAuth.js`, `keyStore.js`.

**Structural gaps for a relationship layer:** (1) contacts are account-scoped with no global person identity → the same human at two companies is two unrelated rows; (2) no edge table for relationships/intro paths; (3) no `me`/owner node; (4) no past-relationship / "sold to before" history; (5) no files/documents table; (6) no email-thread or meeting records.

---

## Source-by-source audit

Legend — **Access:** ✅ live MCP/local · 🟡 needs auth/config · ❌ no connector.
**Meeting-impact:** how directly it drives the *warm intro → booked meeting* loop.

### Tier 1 — wire first (own the warm-intro join)

| Source | Access | Where | Meeting-impact | Notes |
|---|---|---|---|---|
| **Personal network graph** | ✅ local | `~/AI-Memory-Vault/14_Brain/people.jsonl` (1,254 people, weighted), `INDEX.md`, `companies` map (179), `brain.html` | **Highest** | Merged Gmail (1,181) + LinkedIn (64) + iMessage (10). Per-person: `name, email, sources, sent_to, recv_from, first_seen, last_seen, subjects, weight`. `weight` = relationship strength → directly powers warm-intro scoring. |
| **GTM contacts (in-app)** | ✅ local | `gtm-command-center` `contacts` table | **Highest** | 3,316 LinkedIn URLs = the join key against the network. |
| **Apollo** | ✅ MCP | `apollo_*` tools + `providers/` | High | Contact/account enrich, mutual-context, email/phone backfill (only 209/3,483 contacts have email today). Job-change = buying signal. |
| **Amplemarket** | ✅ MCP | `amplemarket.js` + `cee3d116` tools | High | Prior outreach history, inbox threads, sequences → "what prior conversations exist". |

### Tier 2 — high-value enrichment

| Source | Access | Where | Meeting-impact | Notes |
|---|---|---|---|---|
| **Granola** (meeting notes) | ✅ MCP | `8e867bff` tools | High | Transcripts + summaries → "what conversations exist". Auto-creates relationship edges (I met this person). |
| **Gmail** | ✅ MCP | `9160b687` tools | High | Thread history per contact/domain. Network already ingests Gmail, but live thread fetch = "recent activity". |
| **Common Room** | ✅ MCP | `commonRoom.js` + `c0a6ac68` tools | Medium-High | Community/account signals, champion detection, intelligence briefs. |
| **Sumble** (tech stack) | ✅ MCP | `sumble.js` + `5196b429` tools | Medium | Fills the empty `tech_stack` table → "what technology stack they use" + adjacency. |
| **Fireflies / Zoom** | 🟡 auth | `plugin_sales_fireflies`, `193a90c6` | Medium | Alt meeting-recording sources if used alongside Granola. |
| **Local files / NotebookLM exports** | ✅ local | `~/Documents/Daily Targets`, `~/.openclaw/workspace/rootly_pd_targets/*`, Obsidian vault | Medium | Rootly target CSV/JSON/MD already on disk — past research, send packets, personalized snippets. |
| **Google Drive** | ✅ MCP | `602ab820` tools | Medium | "What files exist" for an account. |
| **Calendar** | ✅ MCP | `fef9fcbe` tools | Medium | Upcoming meetings = "relationship opportunities". |
| **Slack** | ✅ MCP | `f0f83756` + salesforce plugin | Low-Med | Internal mentions of an account. |
| **Notion** | ✅ MCP | `be4bd6af` tools | Low-Med | If account notes live there. |

### Tier 3 — missing connectors (document, don't block on)

| Source | Access | Why it matters | Workaround |
|---|---|---|---|
| ~~Salesforce~~ **RESOLVED: no CRM** | n/a | — | **User confirmed 2026-06-18: the dashboard IS the CRM.** No Salesforce. `accounts.rootly_customer` + imports = known-account truth. SF connector **dropped from scope.** |
| **NotebookLM** | 🟡 via Drive | "NotebookLM projects and source files" | No public API, but **user has already downloaded/converted much to Google Sheets in the `destrynewiger@gmail.com` Drive.** Wire gdrive MCP ingest; pull anything dated **2026**. Supplement by manual export of recently-edited folders. |
| **Amplemarket account summary ("purple text")** ⭐ | ✅ MCP | **User-surfaced high-value source.** Rich per-account summary generated in the Amplemarket UI = "prior conversations / research". | Investigate which Amplemarket MCP call returns the summary text → store as `asset(kind=research_doc)`. Promote to **Tier 1**. |
| **LinkedIn (live)** | ❌ (ToS) | Fresh mutual connections, current titles | Use the `luey/linkedin` runner + brain export monitor already on this machine; do NOT scrape via API. |

---

## Open questions for the user (do not block Phase 1)

1. **"Rootly CRM" = Salesforce?** The goal lists Salesforce separately. Confirm the system of record so the connector targets the right API. *(Assumed: Salesforce, no live connector → Tier 3.)*
2. **NotebookLM** — are sources already exported anywhere on disk, or is manual export acceptable?
3. **"Sold to before"** — is there a closed-won/customer list outside the `accounts.rootly_customer` flag? (That flag is the only current "known account" marker.)

Defaults chosen so Phase 1 ships without these answers: build the network↔contact join + intro scoring on local data, treat SF/NotebookLM as import-file sources until a connector lands.
