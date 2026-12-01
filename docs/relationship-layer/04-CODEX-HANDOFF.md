# Codex Handoff — Build Spec

**From:** Claude (design) · **To:** Codex (implementation) · **Date:** 2026-06-18

Read docs 00–03 first. App is `~/gtm-command-center` — local-first Node ≥22, **zero npm deps**, Node built-in `node:sqlite` (`--experimental-sqlite`), ES modules. Follow existing conventions in `src/models.js`, `src/db.js`, `src/scoring.js`. Live DB: `data/gtm.db`. **Back up `data/gtm.db` before any migration.**

## Build order (matches roadmap phases)

### P0 — Schema
- [ ] `src/schema.relationship.js` exporting `RELATIONSHIP_SCHEMA` (DDL from doc 01).
- [ ] Apply it after `SCHEMA` in `db.js` init. Idempotent (`IF NOT EXISTS`). Guard the two `ALTER TABLE contacts` with a column-exists check (SQLite has no `IF NOT EXISTS` on add-column).
- [ ] Seed `me` (id=1) row.
- [ ] Extend `src/models.js` with CRUD for `person`, `person_identity`, `person_company`, `relationship`, `interaction`, `asset`, `intro_path`.

### P1 — Warm-intro join ⭐ (ship this first, highest meeting impact)
- [ ] `scripts/import-network.mjs` — parse `~/AI-Memory-Vault/14_Brain/people.jsonl` (env `BRAIN_DIR` override) → `person`/`person_identity`/`relationship(me→person, knows)`. Idempotent (re-run = upsert by linkedin/email).
- [ ] `src/resolve.js` — `resolvePerson({linkedin,email,name,company})`. Normalize LinkedIn (lowercase, strip query/trailing slash). Match precedence LinkedIn → email → name+company. Returns `{person_id, matched_by, confidence}`. Low-confidence name matches flagged, not auto-merged.
- [ ] `scripts/resolve-contacts.mjs` — run resolver over all `contacts`, set `contacts.person_id` + `contacts.known`, populate `person_company`.
- [ ] `src/introPaths.js` — `buildIntroPaths()`: for each account, find network people affiliated (1-hop) or connectors (2-hop) → write `intro_path` with warm score (doc 03 §1).
- [ ] Extend `src/scoring.js` with `warmIntroScore()`, `knownAccountTier()`, `rankedScore()` (doc 03).
- [ ] **Minimal UI:** `🔥/🟢/🟡/⚪` badge per account + sortable "Warm accounts" list in `src/dashboard/`.

### P2 — Card + interactions
- [ ] `src/providers/granola.js` + `gmail.js` (MCP-backed) → `interaction` rows keyed to `person_id`/`account_id`.
- [ ] Apollo email backfill for the 3,274 contacts missing email.
- [ ] Account summary card component (doc 01 query table) in dashboard.

### P3–P5 — see roadmap
- Sumble tech_stack fill · Common Room champions · file-ingest (`src/providers/files.js`, markitdown for binaries) · Drive/Calendar · **Salesforce connector** (after user confirms CRM) · NotebookLM export-watch.

## Hard rules
- **Non-destructive:** never overwrite existing rows; resolution only *adds* `person_id`/`known`. Keep `icp_score` intact; store `ranked_score` separately.
- **Idempotent** importers/resolvers — safe to re-run on a cron.
- **Provenance always** — every resolved identity gets a `person_identity` row with `source`+`matched_by`.
- **Privacy:** all data stays local in `data/gtm.db`. No network person data leaves the machine. Do not push the brain/network data to any external API except to enrich a *target contact you already have*.
- **Test** with the existing `node --test` harness; add tests for resolver precedence + intro-path scoring against fixtures.
- Verify on real data: after P1, `SELECT count(*) FROM intro_path` > 0 and spot-check 5 paths by hand against `brain/INDEX.md`.

## Definition of done (P1)
Open the dashboard → target accounts show a relationship tier badge → "Warm accounts" view lists accounts with a ranked intro path → each path names the connector + why ("You know Kristina Gehringer @ Anysphere, weight 46"). Measured against booked meetings over the following 2 weeks (warm vs. cold).

## Open questions — RESOLVED 2026-06-18 (by user)
1. ~~Is Rootly's CRM Salesforce?~~ **No. The dashboard IS the CRM.** → **Drop the Salesforce connector entirely** (was Phase 5). Use `accounts.rootly_customer` + imports as the known-account source of truth.
2. ~~NotebookLM?~~ **Some already downloaded / converted to Google Sheets in the `destrynewiger@gmail.com` Drive.** → Wire ingest to that Drive (gdrive MCP). Supplement by manually exporting recently-edited folders; **anything dated 2026 is new enough** to pull.
3. Closed-won list → none beyond `rootly_customer`.

## NEW high-value source (user-surfaced, 2026-06-18) ⭐
**Amplemarket per-account summaries ("purple text").** When you click an account in Amplemarket it generates a rich account summary — a wealth of prior-research/conversation knowledge. **Add a Phase-2 task:** pull these via the Amplemarket MCP (`get_account` / `enrich_company` / inbox-thread tools — investigate which returns the summary text) → `asset(kind=research_doc, source=amplemarket)` + feed into the account card. This likely covers much of "what prior conversations / research exist" cheaply. Prioritize alongside Granola/Gmail in P2.

## Codex status - 2026-06-19

Implemented a first local relationship-intel pass without adding a new DB migration.

Shipped:
- `src/relationship.js` now combines stored relationship data with local Brain people, local file matches, account signals, call logs, tasks, tech stack, and artifacts.
- `/api/accounts/:id` includes `relationshipIntel` for the account detail page.
- `/api/relationships` returns ranked relationship summaries.
- `src/dashboard/app.js` renders a Relationship Intel panel with warm intro paths, past history, files, buying signals, and suggested next action.
- `rootly_signal_engine_v2/tools/build_relationship_intel.mjs` writes `rootly_signal_engine_v2/data/relationship_intel.json` for the static Rootly dashboard.
- `rootly_signal_engine_v2/dashboard/` now shows Known / Intro Paths metrics, a Relationship column, and account-level relationship detail.
- Tests added in `test/relationship.test.js`; UI coverage extended in `test/dashboardAccountResearchUi.test.js`.

Current connector scope:
- Local Brain: `~/AI-Memory-Vault/14_Brain/people.jsonl`
- Local Rootly artifacts: Daily Targets Rootly folders, Rootly PD workspace, Rootly GTM workflow workspace
- Command Center exports: `~/gtm-command-center/data/exports`
- Existing in-app data: contacts, signals, call logs, tasks, tech, relationship edges, relationship activities, artifacts

Known limits:
- Salesforce, NotebookLM, live Gmail thread reads, Google Drive, Calendar, Apollo live refresh, and Amplemarket live refresh are not connected in this pass.
- Adjacent-company paths are intentionally scored low unless there is a direct known person, stored warm edge, or prior account history.
- File matching is local text/CSV/JSON/Markdown only. Office/PDF ingestion should use the document-ingest/markitdown rule before landing assets.

## Claude status - 2026-06-18 (night build)

Took the parallel work past design into a verified, persisted **warm-intro engine** on the live DB.

Reconciled the two converged implementations: kept Codex's `src/network.js` as the canonical
person-spine engine (it integrates with the dashboard edges + server/cli), deleted my duplicate
`src/relationshipGraph.js`, and added my contributions as **non-conflicting additive modules**:

- `src/reconcile.js` — identity reconciliation. Fixes the core bug: the same human split across
  two person rows under near-but-not-equal company labels (brain "Rohan Vasishth @ Getbluejay"
  w39 vs CRM "Rohan Vasishth @ Bluejay"). Merges by exact name + *related* company key
  (one token contains the other, len ≥ 4). Also `linkAffiliationsByCompanyKey()` (EXACT key
  equality only — substring without a name anchor produced garbage like "Mail" ⊂ "Mailgun").
- `src/warmAccounts.js` — `listWarmAccounts()` ranks EVERY account by its best intro path and
  names the connector (the daily worklist Codex's per-account reads didn't cover);
  `pruneNoisyIntroPaths()` drops paths whose connector is a brand/automated sender;
  `isRealConnector()` precision gate.
- `src/schema.person.js` + `src/db.js` — person spine schema wired into migration (now full
  doc-01 shape: person, person_identity, person_company, relationship, interaction, asset, intro_path;
  contacts gain person_id + known).
- `scripts/build-relationship-graph.mjs` — full pipeline (import → resolve → reconcile → link →
  build → prune) with `--reset`, verified-number output, and a worklist artifact writer.
- `GET /api/warm-accounts` in `src/server.js` — serves the ranked worklist.
- Tests `test/warmIntro.test.js` (5) — reconcile/merge, end-to-end ranking, prune, precision gate.

**Verified on live data (571 accounts, 1,254 brain people):** 1,244 network people imported,
3,497 contacts resolved into the spine, 2 split identities merged, 12 accounts with high-precision
warm paths, top = **Bluejay → Rohan Vasishth (w39, score 83, tier warm)**, then Ergo (65). Idempotent
(re-run adds 0 rows). Full suite **84/84 green**. Worklist artifact at
`data/exports/warm-accounts.{json,md}`. DB backed up to `data/backups/gtm.db.pre-relgraph.*`.

Next (unblocked, per roadmap P2+): wire Granola/Gmail → `interaction`, Amplemarket "purple text"
→ `asset`, Apollo email backfill, surface `listWarmAccounts` in the dashboard worklist, and add
2-hop adjacency once direct paths are trusted.
