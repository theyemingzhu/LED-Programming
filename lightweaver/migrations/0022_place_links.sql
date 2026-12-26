PRAGMA foreign_keys = ON;

-- Which pieces of a place play together, and their order from left to right.
-- One row per place. payload is JSON, checked by the server:
-- { "linked": [artwork id, ...] }. No row means every piece of the place that
-- has a card is linked, in the order of artworks.position. Like place_scenes,
-- the row is removed explicitly when its place is removed.
CREATE TABLE IF NOT EXISTS place_links (
  place_id TEXT PRIMARY KEY NOT NULL REFERENCES places(id),
  payload TEXT NOT NULL CHECK (length(payload) <= 2048),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
