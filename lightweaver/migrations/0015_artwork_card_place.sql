PRAGMA foreign_keys = ON;

-- Where an artwork's card was last seen on its own local network, so another
-- person's browser in the same house can find it. Both are optional and are
-- written only by a seen-report from a browser near the card. They are cleared
-- when the artwork's card changes. Same shape as account_cards.hostname/address.
ALTER TABLE artworks ADD COLUMN card_hostname TEXT
  CHECK (card_hostname IS NULL OR length(card_hostname) BETWEEN 1 AND 69);
ALTER TABLE artworks ADD COLUMN card_address TEXT
  CHECK (card_address IS NULL OR length(card_address) BETWEEN 7 AND 15);
