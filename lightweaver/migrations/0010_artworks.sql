PRAGMA foreign_keys = ON;

-- A place is a named group of artworks, for example a city or a building.
CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- An artwork is one card plus the library project it plays, with a name, in one place.
-- project_id is always an official project, never a customer draft.
-- published_revision is the library revision the owner chose to send to the card.
-- installed_revision is what a browser near the card last reported. It is a report, not a proof.
-- position orders artworks within a place, left to right.
-- card_id is optional, and when set no other artwork may use it.
CREATE TABLE IF NOT EXISTS artworks (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  place_id TEXT NOT NULL REFERENCES places(id),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0 AND position <= 999),
  project_id TEXT NOT NULL REFERENCES projects(id),
  card_id TEXT CHECK (card_id IS NULL OR (length(card_id) = 15 AND card_id GLOB 'lw-*')),
  published_revision INTEGER CHECK (published_revision IS NULL OR published_revision >= 1),
  published_at TEXT,
  published_by TEXT,
  installed_revision INTEGER CHECK (installed_revision IS NULL OR installed_revision >= 1),
  installed_at TEXT,
  firmware_version TEXT CHECK (firmware_version IS NULL OR length(firmware_version) BETWEEN 1 AND 32),
  build_number INTEGER CHECK (build_number IS NULL OR build_number > 0),
  seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Two artworks can never claim the same card.
CREATE UNIQUE INDEX IF NOT EXISTS artworks_card_idx
  ON artworks (card_id)
  WHERE card_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS artworks_place_idx
  ON artworks (place_id);

CREATE INDEX IF NOT EXISTS artworks_project_idx
  ON artworks (project_id);

-- Which customer accounts may see which artworks. A grant is either for a whole
-- place, which covers artworks added to it later, or for one artwork.
CREATE TABLE IF NOT EXISTS artwork_access (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  place_id TEXT REFERENCES places(id),
  artwork_id TEXT REFERENCES artworks(id),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK ((place_id IS NULL) <> (artwork_id IS NULL)),
  UNIQUE (account_id, place_id),
  UNIQUE (account_id, artwork_id)
);

CREATE INDEX IF NOT EXISTS artwork_access_place_idx
  ON artwork_access (place_id);

CREATE INDEX IF NOT EXISTS artwork_access_artwork_idx
  ON artwork_access (artwork_id);
