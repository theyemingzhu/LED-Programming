# The light of a day

A piece can follow the day by itself: soft in the daytime, bright from dusk, a low
ember late at night. An owner sets it on the Day tab of their piece
(`#screen=piece&tab=day`). The card keeps it and follows it with no phone near.

The website side is here. The card side waits in the firmware queue
(`firmware-queue/`, `day-light`). Until a card says `capabilities.dayLight: 1`, the
Day tab does not show.

## What an owner sets

Three parts of the day, each with a start and a light:

| Part | Starts | Light |
|---|---|---|
| Morning | 7:00 AM | Soft |
| Evening | 6:00 PM, or at sunset | Bright |
| Night | 10:30 PM | Ember |

The lights are Off, Ember (15 percent, and the colors turn to ember), Soft (45
percent) and Bright (all of it). They are shares of the brightness the owner has
set, so the day only ever lowers. A change takes 30 minutes from its start. Parts
stay at least an hour apart.

Sunset uses the browser's location rounded to whole degrees, kept on the card only.
Where the sun does not set that day, the time set is used.

## Who wins

- A person who changes the light by hand (a look, brightness, on or off, a button,
  the dial) keeps what they set until the next part of the day starts, or until
  they press Follow the day now.
- Light streamed to the card (Studio, playing live, Art-Net) is shown as it is sent.
- Anything else that dims by itself works inside the day's light, never above it.

## How a card knows the time

The phone or computer in control supplies the time and the clock changes for the
next three years. The card can do this offline. A clock within 20 seconds of the
device needs no adjustment.

- A restart, a crash or a card update keeps the time.
- After a power cut the piece can lose the time. It plays the look last
  chosen at its usual brightness. An existing controller can restore the clock automatically.
  A visitor who sees **Lost the time** can press **Set time from this device**.
  Studio checks the piece and asks for control if the card is free. Opening the
  page alone leaves control with the current operator.
- With the optional clock part it comes back by itself: a DS3231 board with a coin
  cell, on four wires: 3V3, G, GPIO 1 (SDA), GPIO 14 (SCL). The card looks for it at
  start, and leaves those pins alone when an LED output or a control uses them.

## The card's side of it

`GET /api/day` and `POST /api/day` answer
`{ ok, cardId, day, report }`. `day` is null on a card that was never given one.

```json
{ "on": true,
  "morning": { "at": 420, "level": "soft" },
  "evening": { "at": 1080, "level": "bright", "sun": false },
  "night": { "at": 1350, "level": "ember" },
  "place": null }
```

A write names `expectedCardId` and any of:

- `time`: `{ epoch, offsets }`, offsets as `[[from, minutes from UTC], ...]`, at most 7;
- `day`: the whole day;
- `on`: only the switch, for the card's own page;
- `previewAt`: a minute of the day to show for 20 seconds;
- `follow: true`: end a change made by hand.

A day or time that does not fit is a 400 and changes nothing. Another card is a 409.
There is no restart, and the flash is written only when something changed.

`/api/status` carries the report as `day`:
`{ on, known, held, chip, epoch, offset, part, light, nextAt, level, ember }`. While
the time is not known, only the first four.

## Where it lives

`lib/dayLight.js` is the sum, and `LightweaverDayLight.h` is the same sum on the
card; `tests/day-light.mjs` compares the two. `lib/pieceDay.js` reads and writes a
card. `components/pieces/OwnerDay.jsx` is the tab. `LightweaverDay.cpp` holds the
clock, the day and the clock part.

Not run yet: a real card, a real strip, a real clock part, and the ESP32 build.
