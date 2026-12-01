// Person-spine schema for the relationship intelligence layer.
// Added ALONGSIDE the account-centric SCHEMA (src/schema.js) — non-breaking.
// This is the durable warm-intro engine: a global person identity that crosses
// accounts, resolved from the personal network (brain) + account contacts, plus
// precomputed, ranked intro paths. See docs/relationship-layer/01,03.
export const PERSON_SCHEMA = `
-- Single owner row so edges can point at "me" uniformly.
CREATE TABLE IF NOT EXISTS me (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  name       TEXT,
  emails     TEXT,            -- JSON array
  linkedin   TEXT,
  created_at TEXT NOT NULL
);

-- Global person identity. Spans target-account contacts AND my network.
CREATE TABLE IF NOT EXISTS person (
  id              INTEGER PRIMARY KEY,
  full_name       TEXT,
  primary_email   TEXT,
  linkedin        TEXT,                 -- normalized slug, main resolution key
  current_title   TEXT,
  current_company TEXT,
  is_me           INTEGER NOT NULL DEFAULT 0,
  in_network      INTEGER NOT NULL DEFAULT 0,  -- present in brain people.jsonl
  network_weight  INTEGER,              -- relationship strength from brain (null if cold)
  network_sources TEXT,                 -- JSON array: gmail | linkedin | imessage
  last_seen       TEXT,                 -- last interaction date from brain
  resolution_confidence INTEGER NOT NULL DEFAULT 50,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_person_linkedin ON person(linkedin) WHERE linkedin IS NOT NULL AND linkedin <> '';
CREATE INDEX IF NOT EXISTS idx_person_email ON person(primary_email);
CREATE INDEX IF NOT EXISTS idx_person_name ON person(full_name);

-- Every external id that resolved INTO a person (provenance + future re-dedupe).
CREATE TABLE IF NOT EXISTS person_identity (
  id         INTEGER PRIMARY KEY,
  person_id  INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  source     TEXT NOT NULL,    -- brain | gtm_contact | manual
  source_id  TEXT,
  value_kind TEXT,             -- linkedin | email | name
  value      TEXT,
  matched_by TEXT,             -- linkedin | email | name | seed
  confidence INTEGER NOT NULL DEFAULT 50,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pident_person ON person_identity(person_id);
CREATE INDEX IF NOT EXISTS idx_pident_lookup ON person_identity(value_kind, value);

CREATE TABLE IF NOT EXISTS person_company (
  id         INTEGER PRIMARY KEY,
  person_id  INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  company_name TEXT,
  domain     TEXT,
  title      TEXT,
  is_current INTEGER NOT NULL DEFAULT 1,
  start_date TEXT,
  end_date   TEXT,
  source     TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pc_person ON person_company(person_id);
CREATE INDEX IF NOT EXISTS idx_pc_account ON person_company(account_id);
CREATE INDEX IF NOT EXISTS idx_pc_domain ON person_company(domain);

CREATE TABLE IF NOT EXISTS relationship (
  id          INTEGER PRIMARY KEY,
  from_person INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  to_person   INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  strength    INTEGER NOT NULL DEFAULT 0,
  direction   TEXT,
  last_interaction TEXT,
  evidence    TEXT,
  source      TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rel_from ON relationship(from_person);
CREATE INDEX IF NOT EXISTS idx_rel_to ON relationship(to_person);
CREATE INDEX IF NOT EXISTS idx_rel_kind ON relationship(kind);

CREATE TABLE IF NOT EXISTS interaction (
  id          INTEGER PRIMARY KEY,
  person_id   INTEGER REFERENCES person(id) ON DELETE CASCADE,
  account_id  INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,
  direction   TEXT,
  occurred_at TEXT,
  subject     TEXT,
  summary     TEXT,
  source      TEXT NOT NULL,
  source_ref  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inter_person ON interaction(person_id);
CREATE INDEX IF NOT EXISTS idx_inter_account ON interaction(account_id);
CREATE INDEX IF NOT EXISTS idx_inter_kind ON interaction(kind);

CREATE TABLE IF NOT EXISTS asset (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  person_id   INTEGER REFERENCES person(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,
  title       TEXT,
  path_or_url TEXT,
  source      TEXT NOT NULL,
  excerpt     TEXT,
  occurred_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_account ON asset(account_id);
CREATE INDEX IF NOT EXISTS idx_asset_person ON asset(person_id);

-- Precomputed warm-intro paths. Materialized for the card UI and account rank.
CREATE TABLE IF NOT EXISTS intro_path (
  id             INTEGER PRIMARY KEY,
  target_person  INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  target_account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  connector_person INTEGER REFERENCES person(id) ON DELETE SET NULL,
  hops           INTEGER NOT NULL,
  score          INTEGER NOT NULL,
  rationale      TEXT,
  computed_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intro_account ON intro_path(target_account);
CREATE INDEX IF NOT EXISTS idx_intro_score ON intro_path(score);
`;
