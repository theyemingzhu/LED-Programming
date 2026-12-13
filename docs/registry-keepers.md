# Registry keepers

The art registry records who keeps each piece, on its plate. Lightweaver reads that
record so the registered keeper of a plate can open the Lightweaver artwork that
carries it, with no hand-made grant. Lightweaver never copies the keeper list.

## Words

- **Plate code**: the code on a piece's registry plate, like `AR-7K2M9QXP`. Exactly
  `AR-` and eight characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- **Keeper**: the person the registry says keeps a plate. In Lightweaver they are a
  customer who sees the artworks carrying the plates they keep.
- **Person id**: the shared id the registry stores as `keeper_user_id`. Lightweaver
  accounts already hold the same id as `account_sign_in_emails.mandala_subject`.

## Data

- `artworks.registry_code` (migration `0011_artwork_registry_code.sql`): optional,
  eleven characters starting `AR-`, and unique among artworks.
- The registry's own table `keeper_pieces` lives in another D1 database and is only
  read: `public_code`, `keeper_user_id`, `claimed_at`, `released_at`, `plate_status`.
  A plate counts as kept when it is claimed, not released, and not `void` or
  `superseded`.

## Who sees what

A keeper gets exactly what a hand grant on that one artwork gives: it appears in
their list (with its place), they can read its published project and report what
a card holds. Nothing more. Owners and workers already see everything, so no
lookup is done for them. Hand grants keep working unchanged.

The lookup runs only for customers on `/api/library/artworks` routes: the account's
person ids are read, then the registry is asked once for the plates they keep. The
answer is used for that request only and is never stored. When the registry stops
listing a plate, access ends on the next request.

## Routes changed

- `POST /api/library/artworks` accepts optional `registryCode`.
- `PUT /api/library/artworks/:id` accepts `registryCode`, and `null` clears it.
- Every artwork answer carries `registryCode` (a string or `null`), for every role.
- A bad shape is `400 invalid_request`. A code already on another artwork is
  `409 plate_in_use`: "That plate already belongs to another artwork."
- Only owners can create or change artworks, so only owners can set a code.

## Sign-in

A person who signs in through mandalacodes.com with a Google-verified identity, and
who has no Lightweaver account, is normally refused as not approved. If the registry
says they keep a plate that some artwork here carries, a `customer` account is
created for them (the same way a share link creates one) and they are signed in.
If the registry is missing, silent or broken, the refusal is unchanged.

## The `REGISTRY_DB` binding

`REGISTRY_DB` is an optional D1 binding on the Lightweaver Pages project, pointing
at the shared art registry database. It is read only by convention: the code in
`functions/api/library/_shared/registryKeepers.js` performs SELECT only, and a test
checks the source for any write statement. Without the binding everything behaves
as before. With it, any failure of the query (missing table, outage, bad data)
answers "no plates", so it can only ever mean less access, never an error page.

Production bindings are not set in the Cloudflare dashboard (it shows them
locked). `lightweaver/scripts/deploy-pages-production.mjs` writes them at each
deploy, and that is where `REGISTRY_DB` is bound. Setting
`REGISTRY_DB_DATABASE_ID=off` for the deploy leaves it out.

For tests, `handleLibraryRequest` takes a `registryKeepers` function that stands in
for the binding.
