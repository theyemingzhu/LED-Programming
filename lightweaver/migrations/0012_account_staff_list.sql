PRAGMA foreign_keys = ON;

-- An account Lightweaver made because the art site's staff list names the
-- person. The column holds the lowercase email that was listed. While it is set,
-- the account works only as long as that email is still on the list. The list is
-- read again on each request and never copied. NULL for every account made by
-- hand, which the list never affects.
ALTER TABLE accounts ADD COLUMN staff_list_email TEXT
  CHECK (staff_list_email IS NULL OR (length(staff_list_email) BETWEEN 3 AND 254 AND staff_list_email = lower(staff_list_email)));
