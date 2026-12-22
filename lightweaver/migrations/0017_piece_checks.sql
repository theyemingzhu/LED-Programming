PRAGMA foreign_keys = ON;

-- The checks a maker adds of their own, asked of every piece.
CREATE TABLE IF NOT EXISTS piece_checks (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- One check per wording, whatever the letter case.
CREATE UNIQUE INDEX IF NOT EXISTS piece_checks_label_idx
  ON piece_checks (lower(label));

-- What a person or a test found for one artwork. check_id is a built-in check
-- (strips, overnight, card) or the id of a row in piece_checks. detail is a
-- small flat JSON object, checked by the server. The checks that tick
-- themselves (lights, looks, update, plate, owner) are never stored here.
-- Like artwork_access, rows are removed explicitly when their artwork is removed.
CREATE TABLE IF NOT EXISTS artwork_checks (
  artwork_id TEXT NOT NULL REFERENCES artworks(id),
  check_id TEXT NOT NULL,
  done INTEGER NOT NULL CHECK (done IN (0, 1)),
  detail TEXT NOT NULL CHECK (length(detail) <= 1024),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (artwork_id, check_id)
);
