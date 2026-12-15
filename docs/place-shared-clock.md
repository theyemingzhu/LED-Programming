# One clock for a place (shared clock contract)

How the pieces of one place can show the same look in step, or pass a look from
the middle outward like a ripple. Companion to `docs/artwork-refresh.md` and
`docs/remote-artworks.md`. The card part is parked in the waiting list as
`place-shared-clock` (`firmware-queue/patches/place-shared-clock.patch`) and is
not on `main`. The Studio part exists and is used only when a card says it can.

## The rule

**The card never contacts the internet, and it never asks anyone for the time.**
The shared clock comes from the app. A person presses something in "All
together"; the app, in a browser on the pieces' own Wi-Fi, sends each piece one
number. Nothing is sent on a timer, at start-up or in the background, and
nothing is sent unless a person pressed.

## The field

`POST /api/control` (the same route, the same origin allowlist, the same exact
write binding as every other control) accepts one more field:

```json
{ "clockMs": 123456 }
```

- A whole number from 0 to 4294967295 (a 32-bit unsigned value). Anything else
  (a fraction, a negative, a string, a larger number) is refused with the
  control route's usual 400 shape and nothing changes.
- It is sent on its own. With any other control field except `expectedCardId`
  the request is refused with 400.
- The answer is `{ ok, cardId, bootId, stateRevision, clockMs }`. The state
  revision is read, not advanced: no saved or reported setting changed.
- A card without the capability treats it as a control that changes nothing and
  refuses it (422 "command affects zero outputs"). Studio never sends it there.
- The phone player's origin (`light.mandalacodes.com`) has its own short list of
  allowed control fields. `clockMs` is not on it and is not added.

## The capability

`capabilities.sharedClock: 1` in `/api/status` and `/api/firmware-info`.
Studio records `sharedClock: true` on a piece only when the card reports it
(`pieceFromReads` in `lightweaver/src/lib/placeSession.js`). A piece without it
is never sent the field, and the sentence after the press names it ("Rings needs
a card update first.").

## What it does on the card

Each zone keeps its own animation clock. It advances at the zone's speed, so a
change of speed never makes a look jump. That clock, not the card's uptime, is
what drives the look. A `clockMs` request:

- puts every zone's clock at that value, counted from the moment the request
  arrived on the card (the card remembers its uptime at that moment, and the
  next frame adds the time that has passed since, at the zone's speed);
- keeps the clock running from there at the normal speed;
- restarts nothing, blanks nothing, changes no look, brightness, speed or zone;
- writes nothing: no NVS, no file, no project. A power cut forgets it, and the
  card then starts its clock from its own uptime as it always did.

The arithmetic is in `LightweaverSharedClock.h` and is run on a host by
`tests/shared-clock.cpp`.

## What it guarantees

- Two cards given the same `clockMs` at the same instant, playing the same look
  at the same speed, show the same phase of it, to within the difference in
  when the two requests arrived (see below), and keep it as long as nothing
  below intervenes.
- A request that is refused changes nothing.

## What it does not guarantee

- **Network timing.** The requests leave the browser in the same tick, but each
  takes its own path over Wi-Fi. Expect a spread of tens of milliseconds, more
  on a busy network. Studio reports the spread of the sends it measured. A
  look that moves slowly hides this; a fast chase shows it.
- **Looks that do not read this clock.** From the firmware source
  (`LightweaverPatterns.cpp`):
  - Follow it: every built-in look drawn by `renderProceduralPattern` (ember,
    plasma, fire, ocean, ripple, lava, rainbow, sparkle, breathe, meteor, chase,
    scanner, candle, lightning, neon, matrix, heartbeat, stained, confetti,
    warp, pulse-ring, blocks, bloom, calm, drift, sunset, twinkle, wave,
    aurora, warm-fade), recipe looks with layers and modulators, shape looks,
    and the drift colour post-pass (`resolveDriftHue16(patternClock(...))`).
  - Do not follow it: colour journeys (they count their own elapsed time from
    when they started, `advanceColorJourneyElapsedMs`); the optional custom
    Breathe overlay (it reads the card's own uptime, "wall-clock custom
    Breathe"); recorded sequences from the card's storage (their own
    `LightweaverSequenceClock`); streamed frames (Art-Net, WLED, HTTP stream),
    which are drawn by whoever sends them; solid colours and test looks, which
    have nothing that moves.
  - Looks that use noise or per-pixel offsets are still the same on two cards,
    because they are computed from the clock and the pixel position, not from
    random numbers. Two pieces of different length show the same function over
    different lengths, so they are in step in time, not identical in picture.
- **Speed.** The phase is the same only while the speeds are the same. If a
  zone's speed differs, or is changed after the request, the clocks part
  company from then on. Speed 0 holds the clock still.
- **A look change resets the clocks.** Choosing a look, changing the arrangement
  of zones or swapping a zone set restarts every zone clock from the card's
  uptime. Send the clock after the look change, not before. The panel that uses
  `placeClock.js` must send it as a separate step after a look press; nothing
  here does that on its own.
- **Playlists.** When a playlist moves to the next entry the clocks restart as
  for any look change, so cards whose entries change at slightly different
  moments leave step. Press again to bring them back.
- **Power.** After a restart a card is on its own uptime again.
- **The ripple.** A ripple is the same look arriving later at each further
  piece, made by giving farther pieces a smaller `clockMs`
  (`baseMs - N * stepMs`). It is a one-time offset between the pieces, not a
  wave that travels; it lasts as long as the clocks keep running at equal
  speed.

## What the app does

`lightweaver/src/lib/placeClock.js`:

- `clockPlan(pieces, { startArtworkId, stepMs, baseMs })` chooses the number for
  each piece that can take one. With `stepMs` 0 every piece gets `baseMs`.
  With a start piece, a piece N places away (in the order given) gets
  `baseMs - N * stepMs`, never below 0.
- `sendClock(pieces, plan)` starts every send in the same tick and answers one
  result per piece with the time the sends were spread over.
- `clockSentence(results, total)` gives one plain sentence, for example "3
  pieces are in step." or "In step on 2 of 3. Rings needs a card update first."

The module holds no timer and sends nothing by itself.

## Bench checks before release

Do these on a card running the build with the patch applied. Two cards if
available; the first check needs two, the rest need one.

1. Two cards, same look and speed. Send each `{ "clockMs": 5000 }` from one
   page. Both show the same phase of the look to the eye; send again after a
   minute and see them return to it. Repeat with a slow look (Ocean) and a fast
   one (Chase) and note the visible spread.
2. One card. Read `/api/status` and `/api/firmware-info`: `capabilities.sharedClock`
   is 1.
3. One card. Send `{ "clockMs": 0 }` and then `{ "clockMs": 4294967295 }`: the
   pattern phase jumps, nothing blanks, the look and brightness stay, the card
   does not restart (`bootId` unchanged), and `stateRevision` is unchanged.
4. One card. Send `-1`, `1.5`, `"5"`, `4294967296`, and `{ "clockMs": 5,
   "brightness": 0.2 }`: every one is refused with 400 and the lights do not
   change.
5. One card. No flash write: send 200 values in a minute, then watch the
   card's storage counters and the crash/flash-write evidence used in the bench
   rig; nothing should move. Pull power and see the card start normally on its
   own clock.
6. One card. Origin rules unchanged: from an allowed Studio origin the request
   works; from an origin not on the allowlist it is refused as before; from
   `light.mandalacodes.com` it is refused as before (the player's list does not
   include `clockMs`).
7. One card with exact writes: a request naming a different card id or boot id
   is refused by the exact route as before.
8. One card, a colour journey and a recorded sequence: send the clock and
   confirm they do not jump (they do not read it).
9. One card playing a look with speed 0.5 and one at 1.0: they part company
   after the request, as the section above says.

## Not built, on purpose

- No periodic resend and no "keep in step" mode. A person presses; the piece
  plays on. Drift between presses is expected and is why the press exists.
- No time of day, no internet time, no card-to-card traffic.
