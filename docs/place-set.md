# Pieces as one wall

Any two or more pieces, of any shape and size, each on its own card, can hang side by
side and play together. A tree and a mandala are a set. So are three square pieces
traced by 400 lights each, which is the first wall this was built for. This is the
contract for how Studio shows and plays such a set. On 2026-12-26 the
initial test reached one of two. Later both real cards confirmed Fire
in Studio 3511 after Spirit was restored with a small test design.
No observer saw the lights. The full installation still needs a separate
rehearsal using `docs/place-set-rehearsal.md`.

See [Who has control and what plays](control-and-play-order.md) for
per-card ownership, draft edits and pattern precedence in the candidate.

## What a set is

- A set is two or more pieces of a place (`docs/remote-artworks.md`) that have a card and
  are linked. The wall is a view of the place, not a second drawing.
- Which pieces are linked, and their order from left to right, is the place's own list
  (next section). A place without a list has every piece linked, in the order of the
  artworks' `position`. Two pieces read Left and Right. Three read Left, Middle, Right. Four or more have only their numbers.
- Pieces are drawn at their true sizes beside each other, from the size each project gives.
- In the wall view only an owner can change the order. A worker sees it. Dragging a piece,
  or the arrow keys on it, saves each changed `position` through the normal artwork update,
  and the place's list too when there is one, so the two never disagree. If one save is
  refused, the ones already saved are put back and the old order stays.

## Which pieces are linked

- One list per place, in the library, so a phone and a laptop agree (table `place_links`,
  `GET` and `PUT /places/:id/link`, in `docs/remote-artworks.md`). It names pieces from
  left to right.
- **Who may read it:** anyone who can see the place or one of its pieces. They receive only
  the pieces they can see.
- **Who may save it:** an owner, a worker, or a customer who can see every piece in the new
  list and every piece in the saved one, by grant or by plate. So nobody reorders or unlinks
  a listed piece they cannot see. Anything else answers 404. A piece that has left the place
  does not count.
- While a place has no list yet, there is nothing saved to protect: a customer who sees only
  some of its pieces may make the first list, with those pieces. The rest are then on their
  own until an owner, a worker or someone who sees them all links them again.
- A piece that is not in the list is **on its own**. It is left out of All, the picture, the
  row of buttons, the moods and the wall view. It has its own look, brightness, play and off at the end
  of All together.
- One piece alone is not linked to anything. With fewer than two linked pieces, every piece
  is on its own and the screen says "Link pieces to play them together."
- A piece added to a place that already has a list starts on its own.
  Except when it was just set up from a blank card and the maker pressed "Play them
  together": then it joins the end of the list (`docs/blank-card-path.md`).
- **Linked pieces**, a button in All together, opens the step where this is set: a card for
  each piece with Blink and "Plays with the others". The linked cards are dragged into order
  (by the handle on a touch screen, or with the arrow keys). Nothing is saved until Done, and
  then once. A customer's order never changes `position`.
- The button is not there for someone who may not save, or when the list could not be read.
- Your pieces says "3 pieces play together" under the name of the place.

## Carrying on where it left off

The same row in `place_links` can also hold what the linked pieces were last told to play:
`playing: { all: { look, brightness } | null, own: { [artwork id]: { look, brightness } } }`.
Looks are kept by name, because each card has its own ids. `own` holds only pieces that
play something else than the group.

- It is saved about a second after a press, by whoever may save the list. `PUT
  /places/:id/link` takes either `{ linked }` or `{ playing }`, never both, so remembering
  what plays can never change which pieces are linked. Each piece also keeps its own record
  (`docs/owner-looks.md`).
- The row holds 2048 characters. Twelve pieces that each play their own look fit with look
  names up to 51 letters. Beyond that, pieces that are not linked go first, then the last
  of `own`.
- When a piece that was found plays something else, All together and the wall view show
  **Put the wall back as it was**. One press sends every linked piece its look and
  brightness and then the shared time. Opening the screen sends nothing.
- The button goes away after any press. On, off and a playlist are not part of the group's
  record; starting a playlist on all of them clears it.

Code: `lib/placePlaying.js`, `components/projects/usePlaceResume.js`.

## Who a press is for

Finding a card establishes that it answered. A press under All then checks
the exact members, available looks and controllers. If a member is missing,
busy or held elsewhere, wait for a deliberate **Play on available pieces**
before sending to a subset. Opening the control list requests no grant.
An individual selection can only control its own card.

An artwork and its current card are one assignment. If an account refresh
changes that pairing while the group stays open, retire its old address,
controller, queued partial offer and remembered result. A reply about the
former card cannot describe its replacement. Show the affected artwork and
ask for **Look again**. Find the new pairing before a fresh play command.
Do not resend an earlier command to either board. A change already sent
to the former card may have taken effect there and cannot be recalled.

An owner or worker can see saved moods that refer to former members.
Count those entries in the intended total. Explain unavailable looks by
name and wait for a deliberate partial press. A customer sees only the
pieces the library makes visible to that account.

A current exact-write card must identify the card and the applied pattern.
Show discovery, availability, acknowledgement and verification separately.
A lost or incomplete reply remains a first-try failure even when an exact
read confirms the requested look afterward. Do not resend the change or a
clock command to settle a lost reply. Look again only reads the cards.

The quick choices under All use look names installed on both pieces.
For example, to offer Fire on both cards, include Fire in both saved
timelines. The two cards can use different internal IDs for that name.
Adding a look only to the Studio library does not install it.

If one piece is following the editor, an installed look on that piece
waits for the preview to stop. The other pieces can still take their own
commands. A refused stop leaves that row unavailable. Check its preview
and use Look again. A slow connection check for an earlier pattern
cannot override a later group choice.

A card still joining Wi-Fi is named separately and stays out of the
ready count. It receives no group commands. Check again once setup has
finished, then choose a look to send a fresh command.

Returning from the group to Patterns must keep any local draft. If the
active card accepted a different look in the group, show the card's
selection separately. A successful change on another card cannot update
this card's status. Closing the group sends no pattern commands.

One choice, in All together and in the wall view. It is there whenever a place has two or
more linked pieces.

- **Two or three pieces**: one row of buttons, All, 1, 2, 3, with Left, Middle and Right.
- **Four or more**: "All 6" over numbered tiles in wall order, six in a row, so twelve make two
  rows. A line under them says who the next press is for: "Playing on all 6" or "Playing on 3 ·
  Mandala". Under All every tile has an edge; with one piece chosen only that one stands out. A
  piece that was not found has a dim, dashed tile, and can still be chosen. In the wall view the
  tiles head the side panel, so the bar stays one row. A link holds at most 12 pieces.
- The arrow keys, Home and End move the choice in both, in wall order.

- **All**: one look list (the looks every found piece has), one brightness, one play
  button, the moods, and a row for each piece that says what it plays.
- **A number**: the same controls, for that piece alone. Nothing is sent to the others.
- Pressing a piece in the picture chooses it too. In the wall view an owner can also drag
  it: a press that does not move chooses, a drag says where it hangs.
- Choosing sends nothing. Only a look, a brightness, off, play or a mood does.
- A chosen piece that was not found says so. The others stay as they are.
- "More", under All, holds the rest: a look for each piece in one list, Play all, Pause
  all, Ripple and Send a glow. If Ripple is on, the closed fold says so.
- The choice and the way of playing are kept in this browser (`lightweaver.placeSet.v1:`
  and the place id, `target` is `all` or an artwork id). A new phone starts on All, and so
  does a browser whose chosen piece is no longer in the place.

## Two ways to play

| | What is sent after a look |
|---|---|
| One picture, when every found piece can join it | the same look to each card, where each piece hangs (only if the card does not say so already), then the same clock to all |
| One picture, when one cannot | the same look to each card, then each card's clock, 600 ms later for each step to the right |
| Same look on each | the same look to each card, then the same clock to all |

These are chosen in the wall view and count only under All. If a mood gives the pieces
different looks, they start together in both cases.

A piece keeps its part of one picture until something says otherwise. It is taken off the wall
(`{ "wall": null }`, only to a card that reports a place) when "Same look on each" is chosen,
when a mood gives the pieces different looks, when a ripple is sent, when that piece alone is
given a look or play, when it is unlinked, and when another piece cannot join. Linking or
reordering while one picture plays fits the pieces again. Opening the screen, looking again
and choosing a piece send nothing.

## What the cards can do

- **One picture** needs the `wallPicture` capability, which comes with the next card update
  (`docs/card-daily-check.md`, section 1). Each card is told where its piece hangs and draws only
  its own part, so nothing is sent while it plays. Not yet tried on a real card.
- Until every piece that was found can do it, a look passes from left to right instead. The
  screen says so and names the piece that needs a card update.
- The card must know where the lights of its piece are. Every save to a card that reports
  `wallPicture` brings that table. A piece saved before its card update has to be saved once more,
  and the screen says so. If the table does not go through, the save itself still does.
- How a look crosses the wall (`wallDrawingFor` in `LightweaverPatterns.cpp`):

  | Look | On the wall |
  |---|---|
  | Most looks | drawn once on a line of 256 steps as wide as the wall; each light takes the color at its own place across |
  | Shapes and the signature collection | drawn from where each light is on the wall, centered on the wall |
  | Looks with single sparks | each light by itself, so sparks stay single and differ from piece to piece. The list of built-in ones is `kWallSparkLooks` in `LightweaverWallPicture.h`; a bank look or recipe counts when it has a layer of sparks |
  | Color journeys, recordings, live pictures, a look whose parts play different patterns | the piece's own, as without a wall |

- On a wall Breathe and Evolve follow the shared clock. Bedtime and Fire to embers count from when
  the look began on that card, so a card that restarted later is behind until the look is sent again.
- Mirrored parts of a piece show what belongs at their own place on the wall.
- The clock needs the `sharedClock` capability (`docs/place-shared-clock.md`). Cards have
  it from card software 1.5.0 (firmware build 3356, 2026-12-15). An older card still gets
  the look, without the clock, and the screen names it: "needs a card update first."
- Nothing corrects the clocks by itself. Cards drift apart slowly, and a card that lost
  power starts its own clock. The next look or mood sent to All puts them in step again.
  Brightness, off and play do not.
- The preview draws one picture the way the cards do. It shows what is meant also when the
  cards still pass the look from left to right.
- `wallPlaces` in `lib/placeSet.js` works out where each piece hangs. `wallShapeMaps` makes the
  same positions the long way round, and a test holds the two within two steps of the table.

## The wall view

`wall=<place id>` in the address, over `home=artworks`. "Open the wall" is in All together
on screens 900 px and wider, for owners and workers. A customer who opens the address gets
their own list. The view draws each piece's real lights from the version sent to it. A look
Studio cannot draw is shown as softly lit lights. The drawing stands still for someone who
asked for less motion, and stops when the view closes.

## Where it lives

- `lib/placeSet.js`: order, wall layout, the choice, clock plan, sentences. Plain functions.
- `lib/wallPicture.js`: a piece's lights and the colors on them.
- `functions/api/library/_shared/artworks.js`: `placeLinkRefusal`, the rule for saving the list.
- `components/projects/usePlaceLinks.js` and `LinkPieces.jsx`: the list, and the step that sets it.
  `OwnPiece.jsx`: the controls of a piece on its own.
- `components/projects/usePlaceSession.js`: finding and sending, one copy for both screens.
- `components/projects/WallView.jsx`, `WallBoard.jsx`, `WallStrip.jsx`, `WallLooks.jsx`,
  `WallControls.jsx` (`PieceChooser`, the row or the tiles, and the play button).
- Card: `LightweaverWallPicture.h` (the sums), `LightweaverWallPicture.cpp` (what is kept),
  `renderWallZone` in `main.cpp`.
- Tests: `lib/placeSet.test.js`, `tests/place-wall.spec.ts`, and
  `firmware/lightweaver-controller/tests/wall-picture.mjs`, which draws three cards side by side
  and compares them with one card that holds every light.
