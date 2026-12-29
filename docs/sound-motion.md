# Sound that moves across the piece

A ready-made sound reaction (Layout, a swatch's Sound row) makes every light answer
from where it sits in the piece, instead of making the whole piece brighter.

| Reaction | What it does |
| --- | --- |
| Pulse | Bass pushes the light out from the middle |
| Kick | Each beat throws a ring outward |
| Swell | The room fills the piece from the bottom up |
| Bloom | Voices climb the piece and turn its colours |
| Sparkle | High sounds throw white sparks |
| Full | By instrument: drums from the middle, each melody note on one petal, cymbals on the rim |

## Why it was weak before

Measured with a made-up 32 second song at an ordinary room level:

- All three parts of the sound shared one loudness range, set by the bass. High notes
  reached about a fifth of their range and voices barely moved.
- Every reaction was one brightness for the whole piece, so all six looked alike.
- Delay was not the problem: a kick lit up about 50 ms ahead of the beat.

## How it works

- `lib/roomBands.js` gives bass, voice and high notes a range each, so a quiet voice
  counts beside loud drums. An empty room is exactly 0. It also names the strongest
  melody note, 0 to 11.
- `lib/soundMotion.js` turns the levels into waves, notes, sparks and a rising voice.
  `motionPlaces(segments)` says where each light sits, `tick()` advances once a frame,
  `motionAt(style, motion, place)` says what one light does.
- Every input fills the same levels, so a music file, a video, a camera and a headband
  all work. Sound changes how much, never how fast.
- No light goes above the brightest light the look itself shows.

## The flash rule

More than three flashes a second can trigger seizures. `lib/flashGuard.js` lets a level
begin a clear rise at most every 340 ms, and a new wave, or the same petal again, waits
as long. A turned colour is never brighter to the eye than the same light unturned.
`soundMotion.test.js` plays strobes and random noise at every reaction and counts: the
whole piece never passes three flashes a second. Do not add a second pulse on top.

## On a card

- **Studio playing the lights:** the full movement, on every card, because Studio sends
  the finished picture.
- **Saved to today's cards** (`soundReactions: 1`): a simpler whole-zone form, stronger
  than before. The Sound row says so on hover.
- **After the parked card update** (`soundReactions: 2`, `firmware-queue`, `sound-motion`):
  the card does the movement itself. A reaction then has a twelfth byte, the movement
  (1 Pulse, 2 Kick, 3 Swell, 4 Bloom, 5 Sparkle, 6 Full), and the save brings the table
  of where each light sits. Without a table the piece is one line. A card hears no note
  names, so notes step round the petals.
- **How strongly** (the slider in the Sound row): Studio reads the strength of a movement
  from how bright the reaction leaves the piece in silence (its quiet byte), so no new
  field is saved. Today's cards follow it. The parked card update does not read it yet
  and would play every movement at full strength; it has to learn this before release.

`lib/soundMotion.golden.json` holds the numbers both sides must give. After a wanted
change: `UPDATE_GOLDEN=1 node --test src/lib/soundMotion.test.js`, and change the card's
copy too.
