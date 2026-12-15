PRAGMA foreign_keys = ON;

-- A private link lets the owner of a piece load new versions from the phone
-- player without an account. Only the SHA-256 of the token is stored, as hex.
-- The token itself is shown once, when the link is made.
-- A link covers one artwork. An artwork has at most one live link: making a new
-- one turns the old one off (revoked_at is set, the row is kept).
-- Like artwork_access, rows are removed explicitly when their artwork is removed.
CREATE TABLE IF NOT EXISTS artwork_links (
  id TEXT PRIMARY KEY NOT NULL,
  artwork_id TEXT NOT NULL REFERENCES artworks(id),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS artwork_links_artwork_idx
  ON artwork_links (artwork_id);

-- At most one live link per artwork.
CREATE UNIQUE INDEX IF NOT EXISTS artwork_links_live_idx
  ON artwork_links (artwork_id)
  WHERE revoked_at IS NULL;
