# Relationship Intelligence Layer

## Goal

Turn existing GTM data, Rootly workflow artifacts, saved research, and local file history into a usable relationship layer inside the GTM Command Center.

The operator outcome is simple:

- Open a target account
- See whether it is already known
- See the best warm path, known champions, prior work, relevant files, and current buying signals
- Decide the next action fast

## Current graph shape

### Core nodes

- `accounts`
- `contacts`
- `signals`
- `tech_stack`

### Relationship nodes persisted in SQLite

- `relationship_edges`
  - warm intro paths
  - known champions
  - prior outreach
  - prior relationship context
- `relationship_activities`
  - daily briefs
  - email drafts
  - run log mentions
  - Sumble brief captures
  - workflow snapshots
- `account_artifacts`
  - local files and dated artifacts tied back to an account

### Derived views

- `relationshipScore`
- `warmIntroLevel`
- `knownAccount`
- `suggestedNextAction`
- `adjacentAccounts`

## Implemented connectors

### Live now

- Rootly Signal Engine v2 `accounts.json`
- Rootly Signal Engine v2 `prospects.json`
- Rootly Signal Engine v2 latest `sumble_briefs_*.json`
- Latest `daily_account_briefs/*.md`
- Latest `alex_email_drafts/*.md`
- Latest `rootly_signal_engine_v2/runs/*.md`
- Local file scan across:
  - `rhona_founder_connects/`
  - `ias_strategy/`
  - `~/.openclaw/workspace/rootly_pd_targets/`

### What these connectors provide today

- Known champions from saved target lists and briefs
- Prior outreach context from unsent drafts
- Sumble fit context as relationship evidence
- Relevant files attached to the account detail page
- Known-account indicators and relationship scoring

## Missing connectors

These are still gaps and should be treated as missing, not inferred:

- LinkedIn first-degree connection graph
- Salesforce account and opportunity history
- NotebookLM projects and source files
- Gmail thread history beyond what is already materialized in local files
- Meeting notes and call recordings from external systems
- Rootly CRM account history outside current exported workflow artifacts

## Why these are highest value

For booked meetings, the biggest leverage is:

1. Real warm paths
2. Prior conversation context
3. Known champions and previous champions
4. Fast proof from saved files
5. Buying signals that justify timing

That is why the first pass prioritizes:

- saved workflow artifacts
- saved drafts
- target-account briefs
- Sumble captures
- local relationship evidence

before building net-new enrichment surfaces.

## Roadmap

### Phase 1

- Done: persist relationship edges, activities, and artifacts
- Done: ingest Rootly workflow outputs and local file references
- Done: surface relationship intel on account detail and summary cards

### Phase 2

- Add direct Gmail connector for account-thread lookup
- Add NotebookLM project/source indexing
- Add LinkedIn connection import or cache
- Add Salesforce account, opportunity, and contact-role sync

### Phase 3

- Add multi-hop intro scoring across adjacent companies
- Add champion decay and freshness logic
- Add relationship-aware queue ranking for booked-meeting likelihood
- Add event and calendar opportunity surfacing

## Ranking policy

The system should optimize for meetings, not raw data volume.

That means:

- warm paths beat cold coverage
- prior history beats generic enrichment
- high-confidence saved evidence beats speculative inference
- stale or missing connectors stay explicit
