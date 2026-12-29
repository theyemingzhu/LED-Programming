PRAGMA foreign_keys = ON;

-- A piece may ask the website once a day whether something is new for it.
-- Contract: docs/card-daily-check.md, section 3.

-- One row per artwork that was ever set to ask. Only the SHA-256 of the card's
-- token is stored, no token_hash means the check is off. The token belongs to
-- one card (card_id), so another card never gets this piece's answers.
-- state is JSON: when it asked, what it runs and holds, what it is waiting for
-- and how the last one ended. evidence is JSON: what the card can do and how
-- its lights are wired, for preparing the next version. Neither holds a network
-- name or address. software is the card software an owner chose:
-- { build, version, buildId }.
-- Like artwork_checks, the row is removed explicitly with its artwork.
CREATE TABLE IF NOT EXISTS artwork_daily_checks (
  artwork_id TEXT PRIMARY KEY NOT NULL REFERENCES artworks(id),
  token_hash TEXT UNIQUE CHECK (token_hash IS NULL OR (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*')),
  card_id TEXT,
  turned_on_by TEXT,
  turned_on_at TEXT,
  software TEXT CHECK (software IS NULL OR length(software) <= 512),
  software_by TEXT,
  state TEXT NOT NULL DEFAULT '{}' CHECK (length(state) <= 8192),
  evidence TEXT CHECK (evidence IS NULL OR length(evidence) <= 24576),
  updated_at TEXT NOT NULL
);

-- What goes on the card: the config of the version that was sent, with the
-- owner's looks on top, prepared in a browser. It names what it was made from,
-- so an older one is never sent. config is null when it could not be prepared,
-- problem then says why. files is JSON, the position table when there is one.
CREATE TABLE IF NOT EXISTS artwork_builds (
  artwork_id TEXT PRIMARY KEY NOT NULL REFERENCES artworks(id),
  project_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  owner_set_version INTEGER NOT NULL CHECK (owner_set_version >= 0),
  evidence_key TEXT NOT NULL,
  document_id TEXT,
  fingerprint TEXT,
  wiring TEXT,
  problem TEXT,
  config TEXT CHECK (config IS NULL OR length(config) <= 65536),
  files TEXT CHECK (files IS NULL OR length(files) <= 131072),
  made_by TEXT NOT NULL,
  made_at TEXT NOT NULL
);

-- The moment the linked pieces of a place change together. payload is JSON:
-- { switchAt, members: { artwork id: offer id } }. Removed with its place.
CREATE TABLE IF NOT EXISTS place_rounds (
  place_id TEXT PRIMARY KEY NOT NULL REFERENCES places(id),
  payload TEXT NOT NULL CHECK (length(payload) <= 4096),
  updated_at TEXT NOT NULL
);

-- The look, brightness and state a person last left the piece in, as the card
-- reported it: { look, brightness, state }. A replaced card takes over from it.
ALTER TABLE artworks ADD COLUMN resume TEXT;
