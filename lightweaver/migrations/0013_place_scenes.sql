PRAGMA foreign_keys = ON;

-- A scene is a named snapshot of a place: for each piece, the look it plays,
-- its brightness and whether it plays. payload is JSON, checked by the server.
-- Like artwork_access, rows are removed explicitly when their place is removed.
CREATE TABLE IF NOT EXISTS place_scenes (
  id TEXT PRIMARY KEY NOT NULL,
  place_id TEXT NOT NULL REFERENCES places(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  payload TEXT NOT NULL CHECK (length(payload) <= 8192),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS place_scenes_place_idx
  ON place_scenes (place_id);

-- One name per place, whatever the letter case.
CREATE UNIQUE INDEX IF NOT EXISTS place_scenes_name_idx
  ON place_scenes (place_id, lower(name));
