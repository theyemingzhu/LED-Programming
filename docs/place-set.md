# Pieces as one wall

Three square pieces hang side by side, each traced by 400 lights and each on its own
card. Together they are one wall. This is the contract for how Studio shows and plays
such a set. Built 2026-12-26. Not yet tried on real cards.

## What a set is

- A set is a place (`docs/remote-artworks.md`) with two or more pieces that have a card.
  There is no new record: the wall is a view of the place.
- The order from left to right is the artworks' own `position`. Three pieces read Left,
  Middle, Right. Any other number reads 1, 2, 3.
- Only an owner can change the order. A worker sees it. Dragging a piece, or the arrow
  keys on it, saves each changed `position` through the normal artwork update. If one
  save is refused, the ones already saved are put back and the old order stays.

## The lock

One switch, "Together" or "On their own", in All together and in the wall view.

- **On their own** is All together as it always was: a look for each piece, or one on all.
- **Together** gives one look list (the looks every found piece has), one brightness and
  one play button. The rows say what each piece plays. Ripple is hidden.
- Pressing the lock sends nothing. Only a look, a brightness or play does.
- The lock and the way of playing are kept in this browser (`lightweaver.placeSet.v1:`
  and the place id). Another phone starts unlocked.

## Two ways to play

| | What is sent after a look |
|---|---|
| One picture | the same look to each card, then each card's clock, 600 ms later for each step to the right |
| Same look on each | the same look to each card, then the same clock to all |

If a mood gives the pieces different looks, they start together in both cases.

## What the cards can do

- A seamless picture is **not possible on today's cards**. Each card draws its look over its
  own lights only. "One picture" is a look that passes from left to right, and the screen
  says so after a press.
- The clock needs the `sharedClock` capability (`docs/place-shared-clock.md`), which is
  parked for the next card update. Without it the look still reaches every card, and the
  screen says "Not playing left to right yet."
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

- `lib/placeSet.js`: order, wall layout, lock, clock plan, sentences. Plain functions.
- `lib/wallPicture.js`: a piece's lights and the colors on them.
- `components/projects/usePlaceSession.js`: finding and sending, one copy for both screens.
- `components/projects/WallView.jsx`, `WallBoard.jsx`, `WallStrip.jsx`, `WallLooks.jsx`.
- Tests: `lib/placeSet.test.js`, `tests/place-wall.spec.ts`.
