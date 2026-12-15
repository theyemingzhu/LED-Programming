-- Snapshot of the art site's registry tables, for tests. Do not edit by hand.
-- Generated 2026-12-15 by scripts/snapshot-registry-schema.mjs from the art site's
-- migrations 002, 006, 008, 009, 010, 014, 015, 017, 018, 021, 024, 025, 053, 054 (all 61 applied in order).
-- Tables: user, account, keeper_pieces, registry_artworks, piece_lights, staff_members. Triggers are not included.
-- keeper_pieces.last_transfer_id lost its REFERENCES clause (its parent table is
-- not in this snapshot).
-- Statements end with a semicolon and a blank line.

CREATE TABLE user (
  id            TEXT PRIMARY KEY,
  name          TEXT,
  email         TEXT NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL DEFAULT 0,  -- boolean
  image         TEXT,
  createdAt     INTEGER NOT NULL,            -- ms epoch
  updatedAt     INTEGER NOT NULL
);

CREATE TABLE account (
  id                    TEXT PRIMARY KEY,
  userId                TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  accountId             TEXT NOT NULL,        -- provider's user id (or user.id for credential)
  providerId            TEXT NOT NULL,        -- "credential" | "google" | ...
  accessToken           TEXT,
  refreshToken          TEXT,
  accessTokenExpiresAt  INTEGER,
  refreshTokenExpiresAt INTEGER,
  scope                 TEXT,
  idToken               TEXT,
  password              TEXT,                 -- credential password hash (email+password sign-in)
  createdAt             INTEGER NOT NULL,
  updatedAt             INTEGER NOT NULL
);

CREATE INDEX idx_account_userId ON account(userId);

CREATE TABLE "keeper_pieces" (
  id TEXT PRIMARY KEY,
  piece_id TEXT NOT NULL,
  edition_number INTEGER NOT NULL DEFAULT 0,
  keeper_user_id TEXT,
  recovery_code_hash TEXT NOT NULL UNIQUE,
  current_display_location TEXT,
  registered_at TEXT,
  claimed_at TEXT,
  released_at TEXT,
  public_code TEXT,
  issuance_key TEXT,
  plate_status TEXT NOT NULL DEFAULT 'legacy'
    CHECK (plate_status IN ('legacy', 'generated', 'active', 'void', 'superseded')),
  plate_generated_at TEXT,
  plate_activated_at TEXT,
  front_svg_sha256 TEXT,
  back_svg_sha256 TEXT,
  ownership_code_ciphertext TEXT,
  ownership_code_nonce TEXT,
  ownership_code_key_version INTEGER,
  backup_status TEXT,
  backup_reference TEXT,
  backup_at TEXT,
  lineage_head_hash TEXT,
  lineage_event_count INTEGER NOT NULL DEFAULT 0 CHECK (lineage_event_count >= 0),
  record_version INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(record_version) = 'integer' AND record_version >= 0),
  steward_version INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(steward_version) = 'integer' AND steward_version >= 0),
  supersedes_keeper_piece_id TEXT
    REFERENCES "keeper_pieces"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  superseded_by_keeper_piece_id TEXT
    REFERENCES "keeper_pieces"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  physical_disposition TEXT CHECK (
    physical_disposition IS NULL
    OR (typeof(physical_disposition) = 'text'
      AND length(trim(physical_disposition)) BETWEEN 1 AND 1000)
  ),
  replaced_at TEXT CHECK (
    replaced_at IS NULL
    OR (typeof(replaced_at) = 'text' AND length(trim(replaced_at)) BETWEEN 1 AND 40)
  ), backup_sha256 TEXT CHECK (
  backup_sha256 IS NULL
  OR (
    typeof(backup_sha256) = 'text'
    AND length(backup_sha256) = 64
    AND backup_sha256 NOT GLOB '*[^0-9a-f]*'
  )
), last_transfer_id TEXT, registration_status TEXT CHECK (
  registration_status IS NULL OR registration_status = 'registered'
), registered_by_user_id TEXT CHECK (
  registered_by_user_id IS NULL
  OR length(trim(registered_by_user_id)) BETWEEN 1 AND 128
), identity_backup_status TEXT CHECK (
  identity_backup_status IS NULL OR identity_backup_status = 'verified'
), identity_backup_reference TEXT CHECK (
  identity_backup_reference IS NULL
  OR length(trim(identity_backup_reference)) BETWEEN 1 AND 1000
), identity_backup_sha256 TEXT CHECK (
  identity_backup_sha256 IS NULL
  OR (
    length(identity_backup_sha256) = 64
    AND identity_backup_sha256 NOT GLOB '*[^0-9a-f]*'
  )
), identity_backup_at TEXT CHECK (
  identity_backup_at IS NULL
  OR (
    length(trim(identity_backup_at)) BETWEEN 20 AND 40
    AND identity_backup_at GLOB '????-??-??T??:??:??*Z'
    AND julianday(identity_backup_at) IS NOT NULL
  )
),
  CHECK (supersedes_keeper_piece_id IS NULL OR supersedes_keeper_piece_id <> id),
  CHECK (superseded_by_keeper_piece_id IS NULL OR superseded_by_keeper_piece_id <> id),
  CHECK (
    (plate_status = 'void' AND physical_disposition IS NOT NULL)
    OR plate_status <> 'void'
  ),
  CHECK (
    (plate_status = 'superseded'
      AND superseded_by_keeper_piece_id IS NOT NULL
      AND physical_disposition IS NOT NULL
      AND replaced_at IS NOT NULL)
    OR plate_status <> 'superseded'
  ),
  CHECK (
    supersedes_keeper_piece_id IS NULL
    OR plate_status <> 'legacy'
  )
);

CREATE INDEX idx_keeper_pieces_keeper ON keeper_pieces(keeper_user_id);

CREATE INDEX idx_keeper_pieces_piece ON keeper_pieces(piece_id, edition_number);

CREATE INDEX idx_keeper_pieces_plate_status ON keeper_pieces(plate_status);

CREATE INDEX idx_keeper_pieces_superseded_by ON keeper_pieces(superseded_by_keeper_piece_id);

CREATE INDEX idx_keeper_pieces_supersedes ON keeper_pieces(supersedes_keeper_piece_id);

CREATE UNIQUE INDEX uniq_keeper_pieces_current_identity
  ON keeper_pieces(piece_id, edition_number)
  WHERE plate_status NOT IN ('void', 'superseded');

CREATE UNIQUE INDEX uniq_keeper_pieces_issuance_key
  ON keeper_pieces(issuance_key) WHERE issuance_key IS NOT NULL;

CREATE UNIQUE INDEX uniq_keeper_pieces_public_code
  ON keeper_pieces(public_code) WHERE public_code IS NOT NULL;

CREATE UNIQUE INDEX uniq_keeper_pieces_superseded_by
  ON keeper_pieces(superseded_by_keeper_piece_id)
  WHERE superseded_by_keeper_piece_id IS NOT NULL;

CREATE UNIQUE INDEX uniq_keeper_pieces_supersedes
  ON keeper_pieces(supersedes_keeper_piece_id)
  WHERE supersedes_keeper_piece_id IS NOT NULL;

CREATE TABLE registry_artworks (
  id TEXT PRIMARY KEY,          -- artwork id, ^[A-Z]{2,3}-[0-9]{3}$ (enforced at the app layer)
  title TEXT NOT NULL,
  series TEXT,
  edition_size INTEGER,         -- NULL for a unique / non-numbered piece
  created_at TEXT NOT NULL
);

CREATE TABLE piece_lights (
  public_code TEXT PRIMARY KEY,
  look_name   TEXT NOT NULL,
  colors      TEXT NOT NULL DEFAULT '[]',   -- JSON array of 1 to 6 '#rrggbb'
  updated_at  INTEGER NOT NULL,             -- unix milliseconds, written by the light's software
  hidden_at   INTEGER                        -- unix milliseconds; set when the keeper hides it
);

CREATE TABLE staff_members (email TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('admin','worker')), added_by TEXT, added_at INTEGER NOT NULL, removed_at INTEGER);
