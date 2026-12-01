# Unified Relationship Graph — Design + Schema

**Author:** Claude · **Date:** 2026-06-18 · Extends `src/schema.js` (does not replace it).

## Design principle

The existing schema is **account-centric**: every row hangs off `account_id`. A relationship layer needs a **person-centric spine** that crosses accounts, plus an **edge model** for relationships and intro paths. We add this *alongside* the current tables — no migration of existing rows, only new tables + a couple of nullable columns.

```
                          ┌─────────────┐
                          │   me (1)    │  owner node
                          └──────┬──────┘
                                 │ rel (knows, met, emailed, sold_to…)
                          ┌──────▼──────┐
        network ─────────▶│   person    │◀───────── gtm contacts
   (1,254 brain people)   │  (identity) │      (3,483 account-scoped)
                          └──────┬──────┘
              resolved via       │ works_at / worked_at
        linkedin + email + name  │
                          ┌──────▼──────┐
                          │  company    │──── alias of accounts (+ adjacents)
                          └─────────────┘
```

**Identity resolution** is the heart of it: collapse `network people`, `gtm contacts`, Apollo/Amplemarket/Granola people into one `person` row. Match precedence:
1. LinkedIn URL (normalized: strip query, trailing slash, lowercase) — **strongest, 3,316 contacts have it**
2. Email (lowercased)
3. Name + company fuzzy (last resort, flagged low-confidence for human review)

Every merge keeps source provenance so nothing is destructively overwritten.

## New tables (DDL)

> Add as `RELATIONSHIP_SCHEMA` in a new `src/schema.relationship.js`, applied after `SCHEMA`. All timestamps ISO-8601 text to match existing convention.

```sql
-- The owner. Single row; lets edges point at "me" uniformly.
CREATE TABLE IF NOT EXISTS me (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  name       TEXT,
  emails     TEXT,            -- JSON array (snewiger@gmail.com, anewiger@salesforce.com, …)
  linkedin   TEXT,
  created_at TEXT NOT NULL
);

-- Global person identity. Spans accounts + my network. THIS is the new spine.
CREATE TABLE IF NOT EXISTS person (
  id            INTEGER PRIMARY KEY,
  full_name     TEXT,
  primary_email TEXT,
  linkedin      TEXT,                 -- normalized; main resolution key
  current_title TEXT,
  current_company TEXT,
  is_me         INTEGER NOT NULL DEFAULT 0,
  in_network    INTEGER NOT NULL DEFAULT 0,  -- true if present in brain people.jsonl
  network_weight INTEGER,             -- relationship strength from brain (null if not in network)
  resolution_confidence INTEGER NOT NULL DEFAULT 50,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_person_linkedin ON person(linkedin) WHERE linkedin IS NOT NULL AND linkedin <> '';
CREATE INDEX IF NOT EXISTS idx_person_email ON person(primary_email);
CREATE INDEX IF NOT EXISTS idx_person_name ON person(full_name);

-- Every external/local id that resolved INTO a person. Provenance + future re-dedupe.
CREATE TABLE IF NOT EXISTS person_identity (
  id         INTEGER PRIMARY KEY,
  person_id  INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  source     TEXT NOT NULL,    -- brain | gtm_contact | apollo | amplemarket | granola | gmail | salesforce | manual
  source_id  TEXT,             -- the id/email/url in that source
  value_kind TEXT,             -- linkedin | email | name | apollo_id | …
  value      TEXT,
  matched_by TEXT,             -- linkedin | email | name_company | manual
  confidence INTEGER NOT NULL DEFAULT 50,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pident_person ON person_identity(person_id);
CREATE INDEX IF NOT EXISTS idx_pident_lookup ON person_identity(value_kind, value);

-- Person ↔ company affiliation, time-aware (powers "worked there before" / adjacency).
CREATE TABLE IF NOT EXISTS person_company (
  id         INTEGER PRIMARY KEY,
  person_id  INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,  -- null if company not a target account
  company_name TEXT,
  domain     TEXT,
  title      TEXT,
  is_current INTEGER NOT NULL DEFAULT 1,
  start_date TEXT, end_date TEXT,
  source     TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pc_person ON person_company(person_id);
CREATE INDEX IF NOT EXISTS idx_pc_account ON person_company(account_id);
CREATE INDEX IF NOT EXISTS idx_pc_domain ON person_company(domain);

-- THE relationship edge. me→person and person→person.
CREATE TABLE IF NOT EXISTS relationship (
  id          INTEGER PRIMARY KEY,
  from_person INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  to_person   INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,   -- knows | met | emailed | messaged | sold_to | colleague | intro_path
  strength    INTEGER NOT NULL DEFAULT 0,  -- 0-100, derived from network_weight + interaction counts
  direction   TEXT,            -- mutual | outbound | inbound
  last_interaction TEXT,
  evidence    TEXT,            -- JSON: counts, thread ids, meeting ids
  source      TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rel_from ON relationship(from_person);
CREATE INDEX IF NOT EXISTS idx_rel_to ON relationship(to_person);
CREATE INDEX IF NOT EXISTS idx_rel_kind ON relationship(kind);

-- Interactions: emails, meetings, calls, messages. Timeline + relationship fuel.
CREATE TABLE IF NOT EXISTS interaction (
  id          INTEGER PRIMARY KEY,
  person_id   INTEGER REFERENCES person(id) ON DELETE CASCADE,
  account_id  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,   -- email | meeting | call | linkedin_msg | imessage | note
  direction   TEXT,            -- inbound | outbound | internal
  occurred_at TEXT,
  subject     TEXT,
  summary     TEXT,
  source      TEXT NOT NULL,   -- gmail | granola | fireflies | zoom | amplemarket | call_log | imessage
  source_ref  TEXT,            -- thread id / meeting id / recording url
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inter_person ON interaction(person_id);
CREATE INDEX IF NOT EXISTS idx_inter_account ON interaction(account_id);
CREATE INDEX IF NOT EXISTS idx_inter_kind ON interaction(kind);

-- Files / documents / recordings tied to an account or person.
CREATE TABLE IF NOT EXISTS asset (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  person_id   INTEGER REFERENCES person(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,   -- file | notebooklm_source | recording | transcript | research_doc | email_export
  title       TEXT,
  path_or_url TEXT,
  source      TEXT NOT NULL,   -- local | gdrive | notebooklm | granola | obsidian
  excerpt     TEXT,
  occurred_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_account ON asset(account_id);
CREATE INDEX IF NOT EXISTS idx_asset_person ON asset(person_id);

-- Precomputed warm-intro paths (me → connector → target). Materialized for the card UI.
CREATE TABLE IF NOT EXISTS intro_path (
  id             INTEGER PRIMARY KEY,
  target_person  INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  target_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  connector_person INTEGER REFERENCES person(id) ON DELETE SET NULL,  -- null = I know target directly
  hops           INTEGER NOT NULL,        -- 1 = direct, 2 = one connector
  score          INTEGER NOT NULL,        -- warm-intro score, see scoring doc
  rationale      TEXT,                    -- "You know X (weight 46) who works at target"
  computed_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intro_account ON intro_path(target_account);
CREATE INDEX IF NOT EXISTS idx_intro_score ON intro_path(score);
```

### Two nullable columns on the existing `contacts` table (non-breaking)

```sql
ALTER TABLE contacts ADD COLUMN person_id INTEGER REFERENCES person(id);  -- link to global identity
ALTER TABLE contacts ADD COLUMN known INTEGER NOT NULL DEFAULT 0;         -- 1 if resolved into network
```

## Account summary card — the desired output, as one query surface

For any account, the card assembles from:

| Card section | Source query |
|---|---|
| Warm intro opportunities | `intro_path WHERE target_account=? ORDER BY score DESC` |
| Past relationship history | `interaction` + `relationship kind IN (sold_to, met)` joined via `person_company` |
| Mutual connections | `person WHERE in_network=1` ∩ `person_company.account_id=?` |
| Known champions | `relationship kind=sold_to` / high-strength + `signals` |
| Relevant files | `asset WHERE account_id=?` |
| Recent activity | `interaction WHERE account_id=? ORDER BY occurred_at DESC` |
| Buying signals | existing `signals WHERE account_id=?` |
| Suggested next action | scoring engine output (next doc) |

The graph view (`src/graph.js`) gains three node types — `me`, `network_person`, `intro_path` — and edges `knows` / `intro`, so the force-directed map finally shows *your* relationships, not just shared tech hubs.
