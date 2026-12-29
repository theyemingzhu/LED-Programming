# An owner's looks, own patterns and playlists

The person who lives with a piece can play its looks, add more, make their own,
and put them in playlists, without being able to change the piece itself.

## Where it runs

- **The website** (`#screen=piece`, `components/pieces/PieceRemote.jsx`) is the
  main surface. Tabs: Looks, Make, Playlists. The tab is part of the address
  (`tab=add|make|playlists`, `item=` for the open look or playlist).
- **The card's own page** is the fallback, with no internet: choose a look,
  brightness, on and off. The next card update (`firmware-queue/`, id
  `card-page-playlist`) adds the playlist: play, pause, next, the order, seconds
  each, crossfade. It shows whatever was put on the piece from the website. On an iPhone the
  website sends through this page, see "On an iPhone".

## The owner set

What an owner does is a small record laid over the maker's version, never an
edit of it (`lib/ownerSetShape.js`, `lib/ownerSet.js`):

| Field | Meaning |
| --- | --- |
| `added` | Looks from the collection (`patternId`) or made (`make`: colors, movement, size, pace) |
| `removed` | The maker's looks that were taken off; they can be put back |
| `names`, `order` | New names and the order |
| `playlists`, `playing` | Looks in an order, seconds each, blend time; the one last started |
| `sent` | The playlist last put on the card, as it was then, and the card's `revision` of it |
| `resume` | What the piece was last told to play. Only there once someone pressed something |

It has no field for strips, wiring, power or layout. An empty set is the piece as
it arrived. A new version from the maker keeps the set.

It is kept per artwork at `GET/PUT /api/library/artworks/:id/owner-set`
(table `artwork_owner_sets`, migration `0021`). A save names the version it was
made from; a save on an older one gets `409 set_changed`, and the screen makes
its edits again on top of the newer set. This browser keeps a copy, so a change
made with no internet is sent later.

## One playlist, two screens

The card holds one playlist (`/api/client-playlist`). Both screens write that one,
so the website has to notice a change made at the card. The card says how many
times a person saved it since the last project write (`generation`, from the next
card update). When the website opens the piece, and before it writes to it, it
reads the list and compares the card's `revision` with `sent.revision`:

- the same: nothing happened at the card;
- different, and the website's copy is as it was when sent: that playlist changes;
- different, and the website's copy changed too: the card's is added as
  "From the piece". Neither is lost.

A card without `generation` has no playlist screen of its own, so nothing is
taken over. A project write empties the card's list; the website sends the
owner's again right after it, playing or not.

## On an iPhone

iPhone, iPad and Safari refuse every request from the website to a card
(`directProbingBlocked`). Looks, Make and Playlists work there all the same,
because they live in the account. One press, **Play on** or **Put on**, carries
them to the piece (`lib/pieceWindow.js`):

1. the press opens the card's own page in a new tab;
2. the website sends through that page's message bridge, which cards already
   have, so no card update is needed;
3. the page closes and the person is back where they were.

Every press reads the piece first. When it already holds the looks, the save and
its 15 second restart are left out. Brightness and off are on the card's own page.
"See it on the piece" is not offered: a stream needs the tab to stay open. From
the Home Screen app the two pages may not be able to talk; the screen then says
to use Safari. Tested in Chromium against the page in the firmware source, not
yet on a real iPhone.

## Before signing in

A printed home card and a private link both open one address, the piece's own page
(`#screen=pieces&host=...&cardId=...&name=...&plate=...&link=...`,
`lib/guestPiece.js`, `components/pieces/GuestPiece.jsx`). It asks for nothing:

1. join the Wi-Fi (or say it is done), find the piece, turn on the lights;
2. choose a look, brightness, on and off, from what the card itself reports;
3. make a look. **Keep this look** is the only place that asks for an email
   (`SaveCard.jsx`). The look waits on this device for 7 days, also through a
   Google sign-in, and then opens in the owner's looks with "Put on".

What it does not do:

- It asks the website nothing about the piece before sign-in, so it cannot say
  whether a plate is real or who keeps it.
- A card holds no positions of its lights, so the piece is drawn as a plain ring
  until someone signs in.
- A made look is not on the wall until it is kept: a card plays only what is saved.

A signed-in owner of the piece goes straight to their looks. The maker sees the
owner's view with "Back to Studio". Another account keeps playing the lights and
is told the piece is not in it only when it keeps a look. An address with only a
plate still asks for the sign-in first. Old printed cards and old links open the
phone player, as before. Walked by `tests/one-way-in.spec.ts`.

## The collection

`lib/ownerCollection.js` is the whole list of looks an owner can add, by feeling.
To change what owners are offered, change that list. A card that would play an
older stand-in for a look is not offered it.

## Onto the piece

Every write is a press, over the local network (`lib/ownerPiece.js`):

- **Put on the piece**: the maker's project with the set laid over it, by the same
  write and read back as loading a version (`client/clientProjectLoad.js`). The
  card restarts, about 15 seconds. A version that changes wiring or carries
  recordings is refused here; the maker loads those from Studio.
- **Play a playlist**: `POST /api/client-playlist`, then play. No restart. The card
  keeps it and plays on with no phone near.
- **See it on the piece**: the look being made is streamed at the piece's own
  brightness. Nothing is stored.

A made look needs a card with `layerRecipes` (1.5.0 or newer).

When the maker loads a version from Studio, the card gets the maker's looks. The
Looks screen then says what is missing, and one press puts the owner's back.

## Carrying on where it left off

The card is hardware. What a piece was playing belongs to the piece, so it is kept
online, in the set's `resume`:
`{ look, brightness 0 to 1, on, mode: 'look' | 'playlist', updatedAt }`. The server
refuses a record that is not exactly that.

- **Kept** only after a press in the app: a look, brightness (a second after the last
  change), on or off, a playlist, here or in All together. It is the piece's own answer
  after the press. The piece sends nothing by itself. A save that fails is not said and
  never holds up the lights; the next press saves again.
- **Put back** after a project was written to the card and the card answers: the first
  install on a new or replaced card, "Load version N", restoring a card, and "Put on the
  piece". Also when an owner opens the piece and its card started again after the last
  press and sits on its first look. A maker's ordinary save to a card does not do it.
- **Order:** look, then brightness, then the playlist or off, with the ordinary control
  calls. Brightness is never above what was remembered, nor above the card's own limit.
- **A look that is gone:** the start look stays and one sentence says so.
- **A light check comes next** (new card, restore): a piece that was off stays on for it,
  and the sentence says so.
- One quiet line, "Tree picked up where it left off: Moss, 40%", and "Start fresh
  instead". That forgets the record and plays the start look. Looks and layout stay.
  "As it arrived" forgets it too.
- During guided setup, a project with a composition can show a different live look.
  For example, **Live look for Mandala · Fire, 100%. Your saved composition stays
  the same.** The card can report Fire in All together while Patterns still shows
  Ripple in the saved composition. The control reply must come from the verified
  installation. If it is uncertain, setup stops sending and says which result is
  unconfirmed. It withholds **Start fresh instead** until there is a confirmed look.

Not covered: a setup that waits for a wiring check on the card, a new version loaded in
the phone player, and brightness on an iPhone, where it is set on the piece's own page.

Code: `lib/pieceResume.js`, `state/pieceResume.js`. Tests: `lib/pieceResume.test.js`,
`tests/carry-on.spec.ts`.

## The day

On a card that can (`capabilities.dayLight`), a fourth tab lets the piece follow the
day. It is kept on the card and not in the owner's set. docs/day-light.md

## The guide

The Guide button on Your pieces, and Guide or Show me how on the piece, open one
guide in three parts: Enjoy it, Set it up, Fix it (`lib/ownerGuide.js`
`GUIDE_TILES`). Adding looks, making one, a playlist, and putting the piece back
are picture steps (`GUIDE_WALKS`): a picture lit with real looks, a few words, and
Show me, which goes to the real control. From there the pointer
(`lib/guidePointer.js` `GUIDE_PATHS`) carries on, step by step, as each control is
used. A problem leads into the path in `docs/dark-piece.md`. With several pieces, the
guide asks which one first, so a report never names the wrong piece.

An open guide is part of the address (`#screen=piece&guide=playlists`), so Back
closes it. Guide values: `add`, `make`, `playlists`, `original`, `dark`, `part`.
