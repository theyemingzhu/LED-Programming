# Breathe with the piece

The piece guides a slow breath: light opens from the middle as you breathe in and draws back as you
breathe out. The colours take their own road from gold through green to violet, or follow the
brainwaves of someone wearing a Muse headband. It works with cards as they are: it is a live frame
stream, nothing is saved on the card, and the project is not changed.

## Ways in

- **Owner:** the piece's own screen, tab **Breathe** (`#screen=piece&tab=breathe`).
- **Maker:** Layout, File, **Breathe with the piece…** (`#screen=layout&breathe=open`). This window
  also has **Pretend headband**, which makes up brainwaves so the colours can be tried without one.

## What the colours mean

| State | Rhythms | Colours |
| --- | --- | --- |
| Focus | beta and gamma | gold and ember |
| Calm | alpha | green water |
| Deep | delta and theta | violet |

The first 12 seconds learn the wearer's ordinary state. After that each rhythm is judged against
that person, not against a fixed number. A change starts in the middle of the piece and takes about
5 seconds to reach the edge.

## Never a flash

Light must never flash more than 3 times a second, and never at the speed of a brainwave.

- Brightness comes from the breath only. The fastest breath is several seconds long.
- Brainwaves choose colour only, through a slow follower.
- `breathe.test.js` counts flashes while the readings jump about, and first proves the counter can
  see a flicker.

Nothing that adds light to a session (touch, sound) may break these two rules.

## Files (`lightweaver/src/lib/breathe/`)

| File | Does |
| --- | --- |
| `breath.js` | The breaths and their timing. |
| `mind.js` | Rhythms to Focus, Calm and Deep. |
| `breatheLight.js` | Colour and brightness of every light at any moment. |
| `breatheSession.js` | One session: the clock, the reading, the light, the ending. |
| `practiceBrain.js` | The pretend headband. It sends the headband's own packets, so the real decoder runs. |
| `pieceLights.js` | Where each light sits, in the card's wire order. |

`src/components/breathe/` holds the screen parts. An owner's stream never goes above the brightness
the piece is set to; from Layout the card applies its own ceiling.

## Which headband

By design: **Muse 2** and the original Muse S, in Chrome or Edge on a computer or Android phone. An
iPhone browser has no Bluetooth for this. The newer **Muse S Athena speaks a different protocol and
will not work**.

## Not proven

Never tried on a real headband, a real card or a real strip. Tested with made-up brainwaves, a
stand-in Bluetooth headband and a practice card. This is light and breathing, not a medical reading.
