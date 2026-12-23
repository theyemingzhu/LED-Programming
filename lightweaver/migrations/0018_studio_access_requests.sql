-- Only entries with requested_at set have been submitted to the Owner.
-- The one-use cookie digest is discarded in that same update.
CREATE TABLE IF NOT EXISTS studio_access_requests (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  google_subject TEXT UNIQUE,
  mandala_subject TEXT UNIQUE,
  proof_hash TEXT UNIQUE,
  requested_at INTEGER,
  expires_at INTEGER NOT NULL,
  CHECK (google_subject IS NOT NULL OR mandala_subject IS NOT NULL),
  CHECK ((proof_hash IS NULL) <> (requested_at IS NULL))
);

CREATE INDEX IF NOT EXISTS studio_access_requests_expiry_idx
  ON studio_access_requests (expires_at);
