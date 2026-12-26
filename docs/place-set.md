# Pieces as one wall

Any two or more pieces, of any shape and size, each on its own card, can hang side by
side and play together. A tree and a mandala are a set. So are three square pieces
traced by 400 lights each, which is the first wall this was built for. This is the
contract for how Studio shows and plays such a set. Built 2026-12-26. Not yet tried on
real cards: the list to walk is `docs/place-set-rehearsal.md`.

## What a set is

- A set is a place (`docs/remote-artworks.md`) with two or more pieces that have a card.
  There is no new record: the wall is a view of the place.
- The order from left to right is the artworks' own `position`. Two pieces read Left and
  Right. Three read Left, Middle, Right. Four or more have only their numbers.
- Pieces are drawn at their true sizes beside each other, from the size each project gives.
- Only an owner can change the order. A worker sees it. Dragging a piece, or the arrow
  keys on it, saves each changed `position` through the normal artwork update. If one
  save is refused, the ones already saved are put back and the old order stays.

## Who a press is for

One row of buttons, All, 1, 2, 3, in All together and in the wall view. It is there
whenever a place has two or more pieces.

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
| One picture | the same look to each card, then each card's clock, 600 ms later for each step to the right |
| Same look on each | the same look to each card, then the same clock to all |

These are chosen in the wall view and count only under All. If a mood gives the pieces
different looks, they start together in both cases.

## What the cards can do

- A seamless picture is **not possible on today's cards**. Each card draws its look over its
  own lights only. "One picture" is a look that passes from left to right, and the screen
  says so after a press.
- The clock needs the `sharedClock` capability (`docs/place-shared-clock.md`). Cards have
  it from card software 1.5.0 (firmware build 3356, 2026-12-15). An older card still gets
  the look, without the clock, and the screen names it: "needs a card update first."
- Nothing corrects the clocks by itself. Cards drift apart slowly, and a card that lost
  power starts its own clock. The next look or mood sent to All puts them in step again.
  Brightness, off and play do not.
- The preview in Studio does show the real one picture: one pattern over all the lights in
  the wall's own space. It shows what is meant, not what today's cards show.
- `wallShapeMaps` in `lib/placeSet.js` makes a position table for each piece measured in
  the space of the whole wall. With it, a card can draw its own part of one picture.
  Nothing sends these tables yet.

## The wall view

`wall=<place id>` in the address, over `home=artworks`. "Open the wall" is in All together
on screens 900 px and wider, for owners and workers. A customer who opens the address gets
their own list. The view draws each piece's real lights from the version sent to it. A look
Studio cannot draw is shown as softly lit lights. The drawing stands still for someone who
asked for less motion, and stops when the view closes.

## Where it lives

- `lib/placeSet.js`: order, wall layout, the choice, clock plan, sentences. Plain functions.
- `lib/wallPicture.js`: a piece's lights and the colors on them.
- `components/projects/usePlaceSession.js`: finding and sending, one copy for both screens.
- `components/projects/WallView.jsx`, `WallBoard.jsx`, `WallStrip.jsx`, `WallLooks.jsx`,
  `WallControls.jsx` (the row of buttons and the play button).
- Tests: `lib/placeSet.test.js`, `tests/place-wall.spec.ts`.
