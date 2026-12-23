-- Existing workers gain no new authority. Ownership and account controls stay separate.
ALTER TABLE accounts ADD COLUMN studio_admin INTEGER NOT NULL DEFAULT 0
  CHECK (studio_admin IN (0, 1) AND (studio_admin = 0 OR role = 'worker'));
