# Map lights with a camera

Layout, File, **Map lights with a camera…** (`#screen=layout&camera=open`). The card plays a code
in light, a phone films it for about a minute, and Studio puts every light where it really is. It
works with cards as they are: the code is a live frame stream, so nothing is saved on the card.
The film is read in the browser and never sent anywhere. The card's own copy of Studio leaves it out.

## For the person filming

1. Connect the card. The strips and their LED counts must already be in the project.
2. Dim the room, stand straight in front, whole piece in the picture, phone held still.
3. Press **Play the lights**, film until the time shown reaches zero.
4. Drop the film in. Green rings were seen, orange dots were worked out. **Place in Layout**; Undo takes it back.

## How it works (`lightweaver/src/lib/cameraMap/`)

| File | Does |
| --- | --- |
| `cameraCode.js` | The code. Each light has a word in red, green and blue with no colour twice in a row, so every beat is visible and a late card does not matter. A round is dark, then all red, green, blue (teaches the colours, any colour order), then the words. Every 5th light is lit in a round, then every 6th, so neighbours do not blend. |
| `cameraOrder.js` | Light number to strip and LED, along the card's wire order. |
| `cameraSpots.js` | Spots of light in one picture. |
| `cameraRead.js` | Finds the rounds, holds each steady on the lights themselves, reads the words, joins the rounds into one view. |
| `cameraFit.js` | Drops false places, undoes the filming angle, sets true size and fills hidden lights. It rests on one fact: lights on a strip are evenly spaced, by the LEDs per metre in the project. |

`src/components/layout/camera/` holds the window, the film reader and its worker. Colours are taken
with the time a `VideoFrame` carries: a playing video can already show a later picture than the
time it reports, and that mixes up the words.

## Limits

- Up to 2048 lights. 64 lights take about 1 minute, 600 about 1.5.
- The piece is treated as flat. Depth shows up as a small shift.
- A wrong LEDs per metre gives a wrong size, not a wrong shape.
- A strip that was cut and moved on keeps its two parts, as one line with a gap.
- Changing the code makes old films and `tests/fixtures/camera-64.webm` unreadable; run
  `node tests/harness/makeCameraFilm.mjs` to make the test film again.

## Proven and not proven

Proven on made-up films only (`tests/harness/cameraFilm.mjs`): shake, tilt, glare, reflections,
blur, burnt-out cores, lights that only glow behind wood, and a card that stalls. The hardest one
has all of these at once: 343 of the 354 lights in view found, none wrong, half of them within a
quarter of a step. **Not yet tried on a real piece with a real phone.**
