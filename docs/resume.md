# A piece carries on where a person left it

Status: built, not released, not run on a real card (2026-12-26). Section 2 of
`docs/card-daily-check.md` in detail. The card says `capabilities.resumeState: 1`.

A piece that restarts, or gets a new card, comes back with the look, the brightness and the
playing state a person last chose.

## What is kept

One small record on the card (storage key `resume`): the look, the brightness, and whether the
piece was playing, paused or off.

- **playing**: the playlist runs, or there is none. The piece starts its playlist again from
  the beginning.
- **paused**: the piece stays on one look and its playlist waits.
- **off**: a person turned it off.

Only a person's own action changes it: a look, brightness, play, pause, next, previous, off or
on, from Studio, the player, the card's page, a WLED app, the button or the dial. A change of
look by the playlist, the time of day, sound, a stream, a recording and the wiring test never
do. Two things are not kept: a look given to only one section, and a pattern that is not one of
the project's looks. The look underneath is what comes back.

Brightness is put back where it was set, below the project's own limit and the power limit.
Those two always win. When sections differ, each keeps its share.

## When it is written

Once, 30 seconds after the last change, and only if it differs. Turning the dial for a minute is
one write. A glow or a mood that is put back within 30 seconds is none.

When the card restarts itself (a save, an update) it does not wait: what is pending is written
first. A brightness younger than 5 seconds may be the low half of a glow, so then the one before
it is kept. When the power is cut within the 30 seconds, that last change is lost.

## What a start does

| What happened | What plays |
|---|---|
| Restart by the card itself, or one crash | everything as it was, also off |
| Power back after a cut | the look and brightness as they were, and **on** |
| Two crashes within a minute | plain warm white, as before (THINKING.md 2026-11-25) |
| Wiring test, bench setup, or a project the card cannot read | as before; the record is left alone |
| "Recover lights" before the restart | on, at the look's own brightness |
| Nobody ever chose anything | the project's own start |

Pulling the plug is how people wake a dark piece (`docs/dark-piece.md`), so power always means
light. After 30 seconds the record says so too.

## A new project on the card

- **The start stayed the same** (same start look and playlist): the piece carries on, if the
  project still has the look and can play it. Otherwise the project's start plays.
- **The start changed**: whoever saved it chose something newer, so the new start plays, lit.
- The brightness stays either way.
- When the card installs a project by itself at night, nobody chose anything. The daily check
  calls `lightweaverResumeKeepThroughSave(true)` just before it writes the project, and the kept
  look stays although the playlist changed. It calls it with `false` when the install failed.

Clearing the project or a factory reset forgets the record. A card update keeps it.

## Reading and taking over

`/api/status` and `/api/firmware-info` say what the next restart brings back, so a change shows
up after its 30 seconds. `null` means nobody has chosen anything on this card yet.

```
"resume": { "look": "aurora", "brightness": 0.4, "state": "playing" | "paused" | "off" }
```

`look` is empty when no single look was chosen. `brightness` is above 0 and at most 1.

`POST /api/control` with the same shape, alone in its request, plus the optional
`expectedCardId`. It applies and is stored at once. A look the project does not have is dropped
and the rest holds. 400 when it does not fit, 409 for another card, for a card without a project
of its own, and while a new card version is still on trial. The phone player's page may not send
it.

## A replaced card

- The app's report that it saw a piece carries `resume` when the card has one, never `null`. So
  a new card cannot wipe what the website kept. The website must keep `artwork.resume` when the
  artwork gets another card.
- After a project is saved to a card, Studio reads the card. When it says `resumeState` and
  `null`, and the artwork has a `resume`, Studio sends it once. **off** goes out as **playing**:
  a card that was just plugged in is lit. When it fails nothing is shown, and the project's own
  start plays.
- Code: `lightweaver/src/lib/cardResume.js`, `lightweaver/src/state/useArtworkSend.js`. An older
  card gets nothing.

## Not proven

Not compiled for the ESP32 and not on a card. To see on one: a power cut, a save, an update and
a crash each bring back the right thing, and what the card reports as its reset reason after a
short dip in the mains.
