# Implementation Roadmap — Prioritized by Booked-Meeting Impact

**Author:** Claude · **Date:** 2026-06-18 · Optimize for **qualified meetings booked**, not data collected.

Prioritization rule: a unit of work ships only if it shortens the path from *open an account* → *send a warm, credible touch that books a meeting*. Each phase ends with a measurable meeting-impact check.

---

## Phase 0 — Foundation (½ day) · *enables everything*

- Add `src/schema.relationship.js` (DDL from doc 01); apply after `SCHEMA` in `db.js`.
- Add the two nullable `contacts` columns.
- Seed the `me` row (emails from `INDEX.md`: snewiger@gmail.com, anewiger@salesforce.com, …).
- **No UI yet.** Pure plumbing.

**Impact gate:** tables exist, app still boots, existing dashboard unaffected.

---

## Phase 1 — The warm-intro join ⭐ (2–3 days) · *highest impact, do first*

This is the whole ballgame. Connect the 1,254-person network to the 3,316 LinkedIn-carrying contacts.

1. **Network importer** — parse `~/AI-Memory-Vault/14_Brain/people.jsonl` → `person` rows (`in_network=1`, `network_weight=weight`) + `person_identity` + `relationship(me → person, kind=knows)`.
2. **Identity resolver** — match `contacts` → `person` by LinkedIn → email → name+company. Write `person_id` + `known` back to contacts. Populate `person_company`.
3. **Intro-path builder** — for each target account, find network people who work there (1-hop direct) or know someone who does (2-hop). Write `intro_path` rows.
4. **Warm-intro score** (doc 03) — rank paths.
5. **Minimal surface** — a "🔥 Warm" badge on accounts that have ≥1 intro path + a sortable list. Ship even before the full card.

**Impact gate:** *"Which of my 571 target accounts can I get a warm intro into, ranked?"* answerable in one click. This alone changes which accounts get worked today. **Measure: # accounts with a warm path; meetings booked from warm vs. cold over 2 weeks.**

---

## Phase 2 — Account summary card (2–3 days) · *makes the intel usable*

- Build the card surface (doc 01 query table): warm intros, mutual connections, known champions, recent activity, signals, suggested next action.
- Wire **Granola** (`get_meetings`/transcripts) + **Gmail** (`search_threads`) → `interaction` rows so "prior conversations" and "recent activity" populate.
- Backfill missing emails via **Apollo** enrich (only 209/3,483 contacts have email — this unblocks actual outreach).

**Impact gate:** open any account → see every existing relationship + conversation without leaving the cockpit. **Measure: time-to-context per account; reply rate on personalized vs. template touches.**

---

## Phase 3 — Signal + champion enrichment (2 days) · *prioritization quality*

- Run **Sumble** to fill the empty `tech_stack` table → tech adjacency + "what stack they use".
- **Common Room** intelligence briefs + champion detection → `relationship kind=sold_to`/champion.
- Job-change detection (Apollo/Amplemarket) → fresh `new_to_role` signals on *known* people = warmest possible trigger.

**Impact gate:** account ranking reflects warmth × signal freshness, not just cold ICP score.

---

## Phase 4 — Files, recordings, adjacency depth (2 days) · *completeness*

- **File ingest pipeline**: `~/Documents/Daily Targets`, `~/.openclaw/workspace/rootly_pd_targets/*`, Obsidian vault, NotebookLM manual exports → `asset` rows (markitdown for binaries).
- **Google Drive** + **Calendar** → assets + upcoming-meeting opportunities.
- Adjacent-company intros (I know someone at a peer company) surfaced on the card.

**Impact gate:** "what files/notes/recordings exist" answered per account.

---

## Phase 5 — Missing connectors (1–3 days each, parallelizable) · *fill the gaps*

- **Salesforce connector** (pending user confirm it's the CRM) — account history, closed-won, "sold to before". OAuth + import. Highest of the three because closed-won is the strongest known-account signal.
- **NotebookLM** — manual export workflow (no API) documented + folder-watch ingest.
- Keep **LinkedIn** fresh via existing `luey` runner (no scraping).

**Impact gate:** "have I sold to them / talked to them before" answered from system-of-record, not inference.

---

## Sequencing rationale

```
Phase 1 (warm-intro join) ────────────▶ biggest meeting lift, smallest dependency
   │
   ├─ Phase 2 (card) ── makes it usable daily
   ├─ Phase 3 (signals) ── sharpens WHO to hit
   └─ Phase 4 (files) ── completeness
                           │
                           └─ Phase 5 (SF/NotebookLM) ── system-of-record truth
```

If forced to ship one thing: **Phase 1**. It converts a dead 3,316-row LinkedIn column into a ranked warm-intro list against your real network — the difference between cold and warm outreach, which is the difference in booked-meeting rate.

## Division of labor

- **Claude (done / ongoing):** this audit, graph design, schema, scoring spec, roadmap, prioritization; review Codex output; answer the 3 open questions with the user.
- **Codex (handoff doc 04):** implement importer, resolver, intro-path builder, scoring, connectors, card UI, dashboard surface.
