-- No raw invitation, OAuth credential, or reusable login is stored here.
CREATE TABLE IF NOT EXISTS studio_access_links (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT UNIQUE,
  issuer_id TEXT NOT NULL REFERENCES accounts(id),
  issuer_generation INTEGER NOT NULL,
  issuer_email TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claim_id TEXT UNIQUE,
  claimed_at INTEGER,
  claimed_email TEXT,
  CHECK ((token_hash IS NOT NULL AND claim_id IS NULL AND claimed_at IS NULL AND claimed_email IS NULL)
    OR (token_hash IS NULL AND claim_id IS NOT NULL AND claimed_at IS NOT NULL AND claimed_email IS NOT NULL))
);

-- One short-lived browser challenge. A provider return binds it to either
-- the exact verified application or the exact existing passwordless session.
CREATE TABLE IF NOT EXISTS studio_access_link_proofs (
  id TEXT PRIMARY KEY NOT NULL,
  proof_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  guest_choice TEXT,
  session_hash TEXT,
  email TEXT,
  google_subject TEXT,
  mandala_subject TEXT,
  account_id TEXT,
  account_generation INTEGER,
  request_id TEXT
);

CREATE INDEX IF NOT EXISTS studio_access_link_proofs_expiry_idx
  ON studio_access_link_proofs (expires_at);
