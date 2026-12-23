PRAGMA foreign_keys = ON;

-- What the people who live with a piece chose: looks added, taken off, renamed
-- or reordered, looks they made, and their playlists. One row per artwork, kept
-- apart from the maker's project, which is never changed by it. owner_set is
-- JSON in the shape of src/lib/ownerSetShape.js. version goes up by one with
-- each save, so a save made from an older copy is refused.
-- Like artwork_checks, the row is removed explicitly with its artwork.
CREATE TABLE IF NOT EXISTS artwork_owner_sets (
  artwork_id TEXT PRIMARY KEY NOT NULL REFERENCES artworks(id),
  owner_set TEXT NOT NULL CHECK (length(owner_set) <= 65536),
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_at TEXT NOT NULL
);
