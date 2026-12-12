PRAGMA foreign_keys = ON;

-- The code on a piece's registry plate, for example AR-7K2M9QXP. The art registry
-- is the one record of who keeps a piece. This column only says which artwork
-- carries which plate. Whoever the registry says keeps the plate can open the artwork.
-- Optional, and when set no other artwork may use it.
ALTER TABLE artworks ADD COLUMN registry_code TEXT
  CHECK (registry_code IS NULL OR (length(registry_code) = 11 AND registry_code GLOB 'AR-*'));

CREATE UNIQUE INDEX IF NOT EXISTS artworks_registry_code_idx
  ON artworks (registry_code)
  WHERE registry_code IS NOT NULL;
