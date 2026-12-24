---
title: "Registry keepers: how Lightweaver reads the art registry"
kg:
  id: led:registry-keepers
  type: document
  status: active
  audience: private
  relations:
    depends_on: ["art:part:piece", "art:part:plate", "art:part:keeper", "art:part:account"]
---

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

## The piece light

When a version is sent for an artwork that carries a plate, Studio also sends a
short summary of the light the card plays first, and Lightweaver writes it into
the registry so the art site can show what light the piece plays.

- Table (built and read by the art site, contract fixed): `piece_lights(public_code
  PRIMARY KEY, look_name, colors, updated_at, hidden_at)`. Lightweaver writes only
  the first four columns, with one statement (`INSERT ... ON CONFLICT(public_code)
  DO UPDATE`), and never reads or writes `hidden_at`.
- `POST /api/library/artworks/:id/publish` accepts an optional
  `light: { name, colors }` beside `revision`. The name is trimmed, 1 to 80
  characters, no control characters. Colours are 0 to 6 strings, each `#rrggbb`
  (upper case is lowered). Anything else is `400 invalid_request` with a plain
  sentence and nothing is recorded. No `light` writes nothing.
- The write happens after the version is recorded, only when the artwork carries a
  plate. It never throws and never changes the answer: no binding, a missing table
  or any error leaves the version recorded and the response unchanged. Only owners
  and workers record versions, so only they can write a light.
- Code: `functions/api/library/_shared/registryLight.js` (the writer, injectable as
  `registryLight` like `registryKeepers`). `registryKeepers.js` stays SELECT only.
- The client works the light out because it has the project
  (`src/lib/artworkLight.js`, called from `useArtworkSend`). The name is the
  playlist label of the first enabled entry, else the active pattern's label. The
  colours are that pattern's palette (`getCardPatternFingerprint`), up to six. A
  saved look uses its default pattern's palette. An arrangement or a recording has
  no pattern colours of its own, so its name goes with no colours. An invented
  colour would be a guess shown to the public as fact.

## Finding the person on a direct Google sign-in

Signing in through mandalacodes.com hands Lightweaver the shared person id. Signing
in with Lightweaver's own Google button (`STUDIO_GOOGLE_CLIENT_ID`) does not, so
the person was unknown and a plate keeper got no automatic access.

After Google verifies the identity, Lightweaver asks the registry database, read
only: `SELECT userId FROM account WHERE providerId = 'google' AND accountId = ?
LIMIT 1`, with the Google subject. Google's subject is the same across every OAuth
app of one person, so no pairwise id is needed. Any error or a missing binding
answers "not found".

- An existing account whose sign-in row has no person id gets it stored
  (`mandala_subject`). A stored value is never replaced, and is not looked up again.
- A verified Google identity with no account, whose person keeps a plate an artwork
  carries, gets a `customer` account exactly as in the mandala flow
  (`createKeeperCustomer`). Otherwise it is refused as before.
- The mandala flow is unchanged and no flag moved. Code: `registryKeepers.js`
  (`createRegistryPersonReader`, injectable as `registryPeople` in tests) and
  `passwordlessAuth.js` (`finishGoogle`).

## One person, one account on an email code

A holder who asks for an email code may already have an account here under a
different email, made through Google before any person id was stored on it.
Before an email code creates a customer account (`createKeeperCustomerByEmail`),
Lightweaver asks the registry, read only, which Google subjects belong to the
person: `SELECT accountId FROM account WHERE userId = ? AND providerId = 'google'
LIMIT 20`. If a sign-in row here carries one of them, no account is made. When
exactly one account matches and none of its rows names a person yet, the person
id is stored on that row; a stored value is never replaced. When the registry
cannot answer, nothing is made. The answer to the browser is the same 202 in every
case, so the holder simply signs in with Google as before. Code:
`registryKeepers.js` (`createRegistryGoogleSubjectsReader`, injectable as
`registryGoogleSubjects` in tests).

## Picking a plate

Setting a plate code no longer means typing it blind. In Studio, Projects, Artworks,
Edit, the "Plate code" field searches the registry as the person types and lists
matches (code, title, edition). Picking one fills the code. A code typed by hand
still works, and so does saving with the list empty or unavailable.

- `GET /api/library/registry/plates?q=...`, owners and workers only (`403` for
  customers). Returns `{ plates: [{ code, title, edition }] }`, at most 50, with an
  empty list for no binding, a missing table or any error. Never an error page.
- The reader is `functions/api/library/_shared/registryPlates.js`, injectable as
  `registryPlates` like the others. SELECT only, parameterised. It matches the query
  (trimmed, 40 characters at most, `%` and `_` escaped) against the plate code and the
  title, skips plates whose status is `void` or `superseded`, and joins
  `keeper_pieces` to `registry_artworks` on `piece_id = id`.
- Title: `registry_artworks.title` when the piece was registered there, else the
  piece id the plate carries (works from the art site's catalog have no row in that
  table). Edition: `Unique` for edition 0, else `Edition N`.

## The staff list

The art site owns a shared table, `staff_members(email PRIMARY KEY, role IN
('admin','worker'), added_by, added_at, removed_at)`. Email is stored lowercase and a
row counts only while `removed_at IS NULL`. Lightweaver reads it and never copies it.

- At sign-in, a Google-verified email with no Lightweaver account that is on the list
  gets a `worker` account. Both list roles map to `worker`. An owner is only ever
  made by hand. This runs in the mandalacodes.com flow and the direct Google flow,
  after a share link and before the plate keeper rule. Email-code sign-in never
  creates accounts and still does not.
- The account is marked (`accounts.staff_list_email`, migration
  `0012_account_staff_list.sql`, nullable, lowercase email). On every authenticated
  request (`authenticateSession`, so the library, account and owner routes alike) a
  marked account is honoured only while its email is still listed. Removed, or the
  read failed, or no binding: the request is signed out. Putting the email back
  restores the same session. Accounts made by hand carry no mark and are never
  affected.
- Code: `registryStaff.js` (reader, SELECT only, answers null on any failure),
  injectable as `staffList` on the account store and on sign-in options.
- Without `REGISTRY_DB` nothing is created, and any marked account is signed out.
  The migration must be applied before a first listed sign-in can create an account.

## The `REGISTRY_DB` binding

`REGISTRY_DB` is an optional D1 binding on the Lightweaver Pages project, pointing
at the shared art registry database. Reading is by convention SELECT only: the code in
`functions/api/library/_shared/registryKeepers.js` performs SELECT only, and a test
checks the source for any write statement. The one write is the piece light, in its
own file, `registryLight.js`. Without the binding everything behaves
as before. With it, any failure of the query (missing table, outage, bad data)
answers "no plates", so it can only ever mean less access, never an error page.

Production bindings are not set in the Cloudflare dashboard (it shows them
locked). `lightweaver/scripts/deploy-pages-production.mjs` writes them at each
deploy, and that is where `REGISTRY_DB` is bound. Setting
`REGISTRY_DB_DATABASE_ID=off` for the deploy leaves it out.

For tests, `handleLibraryRequest` takes a `registryKeepers` function that stands in
for the binding.

## Checked against the art site's real tables

The SQL in `registryKeepers.js`, `registryPlates.js`, `registryStaff.js` and
`registryLight.js` is run, unmodified, against the art site's table shapes by
`functions/api/library/registry-contract.test.js` (Miniflare's D1). It covers who keeps
a plate now (a released, transferred, void or superseded plate gives the old person no
access), finding a person by Google subject, the plate list and its search (case, `%`
and `_` taken literally), the staff list, and the light writer (a second write
replaces the first, `hidden_at` is left alone, colours are stored as a JSON array of
lowercase `#rrggbb`).

- The tables come from `functions/api/library/_shared/registry-schema.snapshot.sql`.
  It holds only `user`, `account`, `keeper_pieces`, `registry_artworks`, `piece_lights`
  and `staff_members`, with no triggers, and `keeper_pieces.last_transfer_id` has no
  foreign key (its parent table is not in the snapshot). Its header names the art
  site migrations it came from and the date.
- The Better Auth tables (`user`, `session`, `account`, `verification`) are created by
  art site migrations `002_better_auth.sql` and `006_better_auth.sql`, not only by
  Better Auth itself.
- `plate_status` is one of `legacy`, `generated`, `active`, `void`, `superseded`
  (migration 018 widened it). A release sets `released_at`; a transfer replaces
  `keeper_user_id` with the new person and clears `released_at`.
- To refresh after the art site changes its schema: check out the art site's `main`, then
  from `lightweaver/` run
  `node scripts/snapshot-registry-schema.mjs /path/to/adrian-website/migrations YYYY-MM-DD`,
  and run `node --test functions/api/library/registry-contract.test.js`. A failing test
  there means a registry change broke Lightweaver's SQL.
- The test builds its own rows and needs neither the art site checkout nor a network.

## Accounts from the staff list in Studio

Manage accounts (owners) shows "From the staff list" under an account made by the staff
list rule, and a note beside Disable that removing the person is done on the staff list.
`GET /api/library/accounts` adds `fromStaffList: true` for those accounts, and only when
the viewer is an owner or a worker. The email behind the mark is never sent.
