PRAGMA foreign_keys = ON;

-- Where the piece is plugged in, in the maker's own words ("Low on the right").
-- Shown to the owner when a piece goes dark. Optional.
ALTER TABLE artworks ADD COLUMN plug_note TEXT
  CHECK (plug_note IS NULL OR length(plug_note) BETWEEN 1 AND 120);

-- A person said a piece is dark (or partly dark, or losing power). Written only
-- when a person presses Send. A card never writes here.
-- artwork_id is empty for a plate that has no artwork here yet. account_id is
-- empty when the person came from the plate and has no account.
-- answered: 1 the card answered their phone, 0 it did not, NULL not asked.
-- A photo lives in the file storage under photo_key, never in this table.
CREATE TABLE IF NOT EXISTS artwork_reports (
  id TEXT PRIMARY KEY NOT NULL,
  artwork_id TEXT REFERENCES artworks(id),
  registry_code TEXT,
  account_id TEXT,
  reply_email TEXT NOT NULL CHECK (length(reply_email) BETWEEN 3 AND 254),
  saw TEXT NOT NULL CHECK (saw IN ('dark', 'part', 'weak')),
  answered INTEGER CHECK (answered IS NULL OR answered IN (0, 1)),
  restarted INTEGER NOT NULL DEFAULT 0 CHECK (restarted IN (0, 1)),
  brownouts INTEGER NOT NULL DEFAULT 0 CHECK (brownouts >= 0),
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 1000),
  photo_key TEXT,
  created_at TEXT NOT NULL,
  seen_at TEXT,
  resolved_at TEXT,
  CHECK (artwork_id IS NOT NULL OR registry_code IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS artwork_reports_artwork_idx
  ON artwork_reports (artwork_id, created_at DESC);

CREATE INDEX IF NOT EXISTS artwork_reports_open_idx
  ON artwork_reports (created_at DESC)
  WHERE resolved_at IS NULL;
