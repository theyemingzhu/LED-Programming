# Remote artworks

How Lightweaver looks after pieces that are not in the room: artworks, places,
who may see them, and how a version reaches a card. Decided with Adrian on
2026-12-11 ("Cards check in, in stages"). Design:
https://claude.ai/artifact/7SvSNE5TSQ2HkAAM9zfrFx

- Stage 1 (this document, sections 1 to 4): website and Studio only. No card change.
- Stage 2: refresh on connect and running a place together on the local
  network. The card never contacts the internet. Contract in
  `docs/artwork-refresh.md`. Pieces of a place that hang side by side and play as
  one wall: `docs/place-set.md`.

## 1. Words

- **Artwork**: one card plus the library project it plays, with a name, in one place.
- **Place**: a named group of artworks ("Austin").
- **Published version**: the library revision of the artwork's project that the
  owner chose to send to the card. Autosave never changes it.
- **Installed version**: the library revision a browser last wrote to the card
  and reported. It is a report, not a proof.
- **Keeper**: an account with role `customer` that holds at least one artwork
  grant. There is no new role value: the `accounts.role` CHECK cannot be changed
  without rebuilding the table, and a grant already says everything.

## 2. Data (migration `0010_artworks.sql`)

```
places(id TEXT PK, name TEXT 1..80, created_at, updated_at)

artworks(
  id TEXT PK,
  name TEXT 1..80,
  place_id TEXT NOT NULL REFERENCES places(id),
  position INTEGER NOT NULL DEFAULT 0,                 -- order within the place, left to right (0, 1, 2)
  project_id TEXT NOT NULL REFERENCES projects(id),   -- an official project, never a draft
  card_id TEXT NULL  CHECK (lw-<12 hex>),              -- UNIQUE when set
  published_revision INTEGER NULL, published_at TEXT NULL, published_by TEXT NULL,
  installed_revision INTEGER NULL, installed_at TEXT NULL,
  firmware_version TEXT NULL, build_number INTEGER NULL,
  seen_at TEXT NULL,                                   -- last report from a browser near the card
  created_at, updated_at)

artwork_access(
  id TEXT PK,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  place_id TEXT NULL REFERENCES places(id),
  artwork_id TEXT NULL REFERENCES artworks(id),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  CHECK ((place_id IS NULL) <> (artwork_id IS NULL)),
  UNIQUE (account_id, place_id), UNIQUE (account_id, artwork_id))
```

Migration `0022_place_links.sql` adds which pieces of a place play together:

```
place_links(
  place_id TEXT PK REFERENCES places(id),
  payload TEXT NOT NULL,          -- { "linked": [artwork id, ...] }, left to right, at most 12
  updated_by, updated_at)
```

No row means every piece with a card is linked, in the order of `position`. Removing a place
removes its row. Rules: `docs/place-set.md`.

Migration `0023_daily_check.sql` adds the daily check: `artwork_daily_checks` (one per piece: the
hash of its token, what it last reported, what it staged, the wanted software),
`artwork_builds` (what was prepared for it), `place_rounds` (the shared moment to switch) and
`artworks.resume`. No network name or address is stored. Rules: `docs/card-daily-check.md`.

Deleting a place is refused while it holds artworks. Deleting an artwork removes
its grants. Nothing here deletes a project.

## 3. Who sees and does what

| | owner | worker | customer with a grant | customer without |
| --- | --- | --- | --- | --- |
| List places and artworks | all | all | granted only | none (empty list) |
| Read the published project of an artwork | yes | yes | granted only | no (404) |
| Report what a card holds | yes | yes | granted only | no (404) |
| Publish a version | yes | yes | no (403) | no |
| Add places and artworks | yes | yes | no (403) | no |
| Change, move, rename, remove places and artworks | yes | no (403) | no | no |
| Link pieces of a place | yes | yes | only when they see every piece named and every piece already listed | no (404) |
| Manage grants | native owner only | no | no | no |

A worker may add a place or an artwork, so a helper on site can register fresh
cards. Only an owner changes, moves, re-cards, renames or removes one, or
changes who sees it.

An artwork a caller may not see answers 404, never 403, so ids cannot be probed.
A grant on a place covers every artwork in it, including ones added later.

An artwork may also carry the code of a registry plate. The registered keeper of
that plate is then treated like a customer with a grant on that one artwork, with
no hand-made grant. See `docs/registry-keepers.md`.

## 4. Routes (all under `/api/library`, same origin rule as the rest)

| Route | Body | Answer |
| --- | --- | --- |
| `GET /artworks` | | `{ places: [{ id, name }], artworks: [Artwork] }`, visible ones only, places sorted by name, artworks by place, then `position`, then name |
| `POST /places` | `{ name }` | `201 { place }` |
| `PUT /places/:id` | `{ name }` | `{ place }` |
| `DELETE /places/:id` | | `{ deleted: true }`, `409 place_not_empty` |
| `GET /places/:id/link` | | `{ linked: [artwork id] or null, canChange }`, the pieces the caller can see; null when no list was saved. `playing` too, when something was remembered (`docs/place-set.md`) |
| `PUT /places/:id/link` | `{ linked: [artwork id] }`, 0 to 12, no doubles, or `{ playing }`, never both | the same answer; `400 link_piece_unknown` (owner or worker naming a piece of another place), `409 link_changed` |
| `POST /artworks` | `{ name, placeId, projectId, cardId?, position? }` | `201 { artwork }`, `409 card_in_use` |
| `PUT /artworks/:id` | any of `{ name, placeId, projectId, cardId, position }` (`cardId: null` clears) | `{ artwork }` |
| `DELETE /artworks/:id` | | `{ deleted: true }` |
| `POST /artworks/:id/publish` | `{ revision }` | `{ artwork }`, `409 revision_unavailable` when the project has no such revision |
| `GET /artworks/:id/published` | | `{ artwork, project }` where `project` is the portable project at the published revision; `409 nothing_published` |
| `POST /artworks/:id/report` | `{ installedRevision?, firmwareVersion?, buildNumber?, hostname?, address?, resume? }` | `{ artwork }`; always sets `seenAt` |
| `GET /artworks/:id/daily-check` | | what a browser needs to prepare the version: `{ on, needsBuild, cardId, revision, ownerSetVersion, evidenceKey, evidence }`; anyone who may see the artwork |
| `POST /artworks/:id/daily-check` | `{}` | `201 { artwork, token }`, the token once; owner or worker; `409 no_card` |
| `DELETE /artworks/:id/daily-check` | | `{ artwork }`; owner or worker |
| `PUT /artworks/:id/daily-check/build` | `{ revision, ownerSetVersion, evidenceKey, config, files }` or `{ ..., problem }` | `409 build_stale` when something changed meanwhile |
| `PUT /artworks/:id/daily-check/software` | `{ build }` or `{ build: null }` | `{ artwork }`; owner only; `409 software_changed`, `409 software_by_hand` |
| `GET /accounts/:id/artwork-access` | | `{ grants: [{ id, placeId, artworkId, createdAt }] }` |
| `POST /accounts/:id/artwork-access` | `{ placeId }` or `{ artworkId }` | `201 { grant }` (200 when it already exists) |
| `DELETE /accounts/:id/artwork-access/:grantId` | | `{ deleted: true }` |

`Artwork` is `{ id, name, placeId, position, projectId, projectTitle, cardId,
publishedRevision, publishedAt, installedRevision, installedAt,
firmwareVersion, buildNumber, cardHostname, cardAddress, seenAt, latestRevision }`. `latestRevision` is the
project's current library revision, so Studio can say "version 9 on the card,
version 11 saved". A customer never receives `publishedBy`.

`cardHostname` and `cardAddress` are where the artwork's card was last seen on
its own local network, so every person who may see the artwork can find the
card (the All together panel tries them after the account's own cards). A
report may carry `hostname` (a `.local` name) and `address` (10/8, 172.16/12,
192.168/16 or 169.254/16); anything else is a 400. Omitted fields keep what is
stored, and both are cleared when `cardId` changes or is cleared. The public
player route `/api/piece/version` does not return them.

Changing `projectId` on an artwork clears the published and installed fields.
Unknown body fields are refused, as in `accountCards.js`.

## 5. Studio behaviour (stage 1)

- **Artworks list** at the top of the Projects panel, grouped by place. One line
  per artwork: name, then the most useful fact:
  `version 12` (installed equals published), `version 9 on the card, version 11
  ready` (published is newer than installed), `not sent yet` (nothing published),
  plus `seen 3 hours ago` when there is a report. No live "online" dot until
  stage 2; do not fake one.
- **Picking an artwork** as owner or worker opens its project from the library
  (the existing open path) and remembers the artwork as the current one.
  As a keeper it opens the published project read-only: no online save, no
  Layout or Patterns editing, Card Home only.
- **Save to card** with a current artwork whose card is the connected card:
  after the card confirms, publish the library revision that was written and
  report it as installed. One press, no second step.
- **Send to artwork** when the artwork's card is not the connected card: publish
  only. The row then reads "version N ready".
- **Near the card, a newer version is ready** (published > installed, the
  connected card is the artwork's card): Card Home's status row says
  "New version from <owner display name>" with one button, "Load version N".
  It writes the published project through the normal Save to card path and
  reports it.
- **Managing**: owner sees "New place", "Add artwork" (choose project, choose a
  card from the account's known cards or leave empty) and rename and remove in
  the Artworks list. Grants are edited in the existing Manage accounts fold,
  next to project assignments.
- Wording: say artwork, place, version. Never "keeper", "grant" or "publish" on
  screen. No em dashes.

### Your pieces (the home of someone who lives with a piece)

A signed-in account with role `customer` does not get the maker's Studio. Studio
shows one screen, `#screen=pieces`, headed "Your pieces":

- The artworks the account may open, grouped by place (a place heading only when
  there is more than one place with artworks). Each row: name, then "Version N,
  11 Dec 2026" or "Nothing sent yet", and one "Open" button. One artwork still
  shows the list; nothing auto-opens.
- Nothing linked yet: "Your piece will appear here once it is linked to your
  account." The signed-in email and "Sign out" sit in the heading row.
- Open uses the read-only artwork flow above, unchanged. The rail then offers
  "Pieces" (back to the list) and "Card"; Projects, Preferences, Layout, Looks,
  Play, Workshop and Manage accounts are not shown.
- The gate is one decision, `isCustomerHome` in `src/lib/customerHome.js`, read in
  the shell's `viewOptions`. It narrows which screens the hash may name (strict, so
  aliases such as `#screen=patterns` and `#screen=flash` cannot slip through); the
  hash stays the only store of the current screen. Owners, workers and signed-out
  visitors are untouched.
- Left as they were: a customer who has projects assigned to edit (the older draft
  flow) and a visitor opening a shared link keep the Studio they had. Until the
  project lists have loaded a customer sees the plain home and the URL is not
  rewritten.
- **All together** sits beside a place's name when two or more of its pieces have
  a card, the same condition and the same panel (`PlacePanel`) the Projects
  dialog uses for owners and workers. It finds the pieces once when it opens and
  talks to the cards on the local network; nothing polls. A place with fewer than
  two pieces that have a card shows no such button, and a heading is then shown
  only when there is more than one place.
- On an opened piece a customer can reach Card Home and, from "Check for a new
  version", the card update it can lead to (`#screen=card&section=install&intent=update-card`).
  The screens the address may name stay `pieces` and `card` only. While a piece is
  open read-only, the card's own project is never swapped in over it (Card pickup
  refuses with `read-only-artwork`), so a card that finishes connecting late
  cannot drop the person back to the list.
- No card contact, polling or background check is added by this screen. Nothing
  reads a card until a person opens a piece and presses something in it.

## Setting up a place quickly

For a new place with several pieces, use New place in the Artworks list. Type
the place name, then the pieces, one name per line (up to 12). Pick the project
the pieces start on; it is the open project unless you change it. One press of
Save makes the place and then each piece in the order typed. If a piece is
refused, the ones already made are kept, a sentence names the piece that was
not made, and the list is read again.

A piece's card can be picked from the cards this account has met, or typed by
hand with "Type a card id". Studio lowers the case and trims it. It must be
`lw-` and 12 letters or numbers, the same rule the library enforces. A card the
library refuses (for example a practice card such as `lw-practice-7101`) cannot
be saved on a piece.

When an owner has the Artworks list open while connected to a card that no
piece holds, one line at the top offers to attach it: choose a piece with no
card, press Attach. This writes to the library only, never to the card. Workers
do not see the Attach line, because only an owner may change an artwork; they
can still add a new piece for the card.

### From fresh cards

Nobody types a card id. For a new home with several pieces: flash each card,
join them all to the home's Wi-Fi, then open Studio on a computer on that Wi-Fi
(Chrome or Edge; Safari and phones cannot look for cards by themselves). In the
Artworks list, press Edit (an owner) then "Find cards on this Wi-Fi". A worker
account on site can do the finding and adding too: it has no Edit button, and
"New place" and "Find cards on this Wi-Fi" are always shown. The press runs the
existing card search once, with its network sweep. It never runs by itself or
on a timer. One line shows progress, then each card that answered and is on no
piece is listed with a checkbox (on by default), its own name if it has one
(else "Card" and the last characters of its id), and a piece name to edit ("Piece
1", "Piece 2" when the card has no name). Choose a place (an existing one, or New
place and its name) and a project, then press "Make these pieces". Cards that
are already pieces are not listed; one quiet line says how many were recognised.

The pieces are made in the listed order, continuing after the pieces the place
already has. Each remembers where its card was seen (a private address, and a
`.local` name when the card gave one), so "All together" can find it from any
browser. The library only accepts those two kinds of place; the owner's create
and update of a piece take `cardHostname` and `cardAddress` with the same checks
as a report, and changing the card clears them, as before. Nothing is written to
a card. The search needs one card it already knows to learn the network: connect
to one card first, or have one on the account. Cards that cannot be reached are
simply not listed.

On Card Home, an owner or a worker connected to a card that is on no piece sees one row: "This
card is not one of your pieces yet." with "Add it to a place" and "Not now".
"Add it to a place" opens the Projects panel on a small form: place (existing or
new), piece name (the card's own name if it has one), project, Add. "Not now"
hides the row for that card in this browser only. Customers and signed
out people never see it.

## 6. Running a place together (design, built in stage 2)

Adrian, 2026-12-11: "The real question is how to manage all 3 at the same
time.. if I want all to switch to a pattern at the same time.. or even to link
3 at once", and later "the middle could glow and ripple into others.. it's not
in the mvp but build in a way that's possible".

A place is also the group. Four things make it work:

1. **Order.** `artworks.position` says where each piece sits in the place. A
   ripple needs to know which one is the middle and how far the others are.
2. **One screen.** The place row is a control too: look, brightness, play and
   pause for every artwork in it.
3. **Sent together.** One app session on the same Wi-Fi holds every card of
   the place and sends to all of them at once.
4. **Scenes.** A scene is a named choice of one look per artwork in a place
   ("Evening": Lotus plays Ember, Tree plays Drift, Rings plays Ember). Pressing
   a scene sends each card its look together.

**Linked (later)** means the cards share a playlist anchor and a start time
given by the app, so each card works out by itself which entry is playing.
The card has no internet, so the app is the clock: see
`docs/artwork-refresh.md`, section 2.

**Ripple (later).** An effect instruction names an origin artwork and a travel
time per step. Each card starts at `startAt + |position - origin| * stepMs`.
`position` is stored now so the effect needs no data change later.

There is no cloud path to a card. Place controls work from an app session on
the cards' own network.
