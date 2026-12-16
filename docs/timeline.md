# Timeline

The Timeline is the playlist drawn in time. It replaces the Playlist screen and
the Show steps. Design, mockups and reasons:
https://claude.ai/artifact/FSoLWV8LTjSqgtGZiL8mYk (2026-12-16).

This file is the contract. Studio and the card are both tested against
`lightweaver/src/lib/timeline.golden.json`, the one file of worked cases.

Words on screen: **Timeline**, **Moment** (a look placed in time), **Fade**
(Blend, Through dark, Cut), **Stay**, **Carry on**, **Next**. The word
"Playlist" leaves the screen. Code, routes and wire keys keep `playlist`.

## 1. One store

There is no new store and no migration. A Moment is an entry of
`project.devices.standaloneController.playlist` (see `lib/cardPlaylist.js`).
Entries gain optional fields. A field is absent unless the owner set it, so a
project that never used them serialises byte for byte as before.

| Field | Shape | Limits | Absent means |
| --- | --- | --- | --- |
| `label` | string | existing | the look's own name |
| `dwellSeconds` | integer | 1..3600 (existing) | 30 |
| `fade` | `{ ms, kind }` | `ms` integer 0..60000; `kind` `blend`, `dark` or `cut` | `{ ms: controls.playlist.fadeMs, kind: 'blend' }` |
| `changes` | `[{ id, at, layerId, swatchId, fadeMs }]` | comp entries only; at most 24 per Moment; `at` in tenths of a second, 0..dwellSeconds; `fadeMs` 0..60000 | no changes |
| `brightness` | `[{ at, level }]` | at most 16 per Moment; `at` in tenths of a second, 0..dwellSeconds; `level` integer 5..100 | 100 all through |

`controls.playlist` gains `end`: `repeat` (absent), `shuffle` or `hold`.
`controls.playlist.fadeMs` stays as the fade a new Moment starts with; its
limit rises to 60000 only for cards that advertise `timeline`.

Normalising rules:

- `kind: 'cut'` stores `ms: 0`. A fade longer than its Moment is clamped to
  the Moment's length when it is evaluated, not when it is stored.
- `changes` are sorted by `at`, then by their order in the array. Two changes
  for one layer at the same `at` keep the later one.
- When the arrangements are known, a change whose `layerId` is not a player
  layer of the entry's arrangement, or whose `swatchId` is not a swatch, is
  dropped. When they are not known, changes are kept as they are.
- `brightness` points are sorted by `at`; two points at one `at` keep the later.
- Change ids are unique inside the Moment (`c1`, `c2`, ...).

## 2. What plays at a given time

`lib/timeline.js` is pure and uses integer arithmetic for everything the card
also computes, so the golden cases match exactly.

Only enabled entries are Moments. Moment `i` starts at the sum of the lengths
before it. The loop length is the sum of all lengths.

**Ease.** Progress `p = min(255, floor(elapsedMs * 255 / fadeMs))` (255 when
`fadeMs` is 0). Eased amount `e = floor(p * p * (765 - 2 * p) / 65025)`,
0..255.

**The fade of a Moment** happens inside its own first `fade.ms` milliseconds
(clamped to its length). The outgoing Moment is the one before it in play
order; on the first pass with `end: hold` and for the very first start there
is none and the Moment simply starts.

**Same comp** means: both Moments are `type: 'comp'` with the same
`groupingId`. On the card: both looks are zone-look looks on the same zone
set.

**Layer state.** For each player layer of a comp Moment, build its list of
transitions in time order:

1. The start of the Moment: target = the comp's own swatch for that layer;
   `fadeMs` = the Moment's fade; `from` = that layer's final swatch in the
   outgoing Moment when it is the same comp, else nothing.
2. Each change for that layer: target = its swatch; `fadeMs` = its own;
   `from` = the target of the transition before it.

The active transition is the latest one whose time is at or before now. The
layer shows `from`, held still as it was at the instant the transition began
(the outgoing pattern does not keep moving), mixed into `target` by the eased
amount of the active transition. Older transitions count as finished (rule 7 of the design). When
`from` and `target` are the same swatch, nothing is mixed and the layer is not
restarted.

A change at `at: 0` is part of the start: it replaces the target of
transition 1 instead of adding a second one.

**Different comp, or a recording, a pattern or a saved look on either side.**
The outgoing picture is held still at the instant the Moment began, and the
incoming picture is mixed over it by the Moment's eased amount, pixel by
pixel. Layer transitions for the incoming Moment start with no `from`.

**Through dark** (`kind: 'dark'`). First half: the outgoing look keeps playing
and is scaled by `255 - e(2p)`. At the half the look swaps. Second half: the
incoming look plays scaled by `e(2p - 255)`. **Cut**: swap at once.

**Brightness.** Inside one Moment, the level at time `t` (ms) is the straight
line between the points either side of it: `l0 + trunc((l1 - l0) * (t - t0) /
(t1 - t0))`. Before the first point it is the first point's level; after the
last, the last point's; with no points, 100. During the Moment's fade the
level moves from the outgoing Moment's final level to the incoming level by
the eased amount (`out + trunc((in - out) * e / 255)`); with Cut it steps. The
level multiplies the owner's brightness and never raises it.

**Going to a Moment** (phone, card button, Studio): it starts from its
beginning, with the outgoing Moment being whatever was playing and a fade of
1000 ms, kind `blend`, in place of its own. When the press comes during a
fade, the outgoing level is the level the lights were at (`from.level` in
`gotoStateAt`), not the outgoing Moment's own line, so a second skip never
steps the brightness.

**Stay** stops the Moment's timer and nothing else. **Carry on** restarts the
timer where it stopped. Choosing a single look outside the timeline is a Stay
on that look; Carry on returns to the Moment that was playing, from its
beginning, with the 1000 ms fade.

**End.** `repeat`: after the last Moment comes the first, with the first
Moment's fade. `shuffle`: each pass plays every Moment once in a new order;
the first Moment of a pass is never the last of the pass before. `hold`: the
last Moment stays, its timer stopped at its end.

## 3. Preview in Studio

The preview renders at most two pictures for an instant and mixes them:
`A` (outgoing state) and `B` (incoming state), with one weight per player
layer (same comp) or one weight for the whole picture (held picture). `A` is held
still: for a held picture it is rendered at the Moment's start time, for a layer
mix at the time that layer's active transition began. Pattern time is the
timeline time, so scrubbing is repeatable.

## 4. The card (firmware 1.6.0)

Capability `timeline: 1`. Limits reported under `limits`: `timelineCues: 96`,
`timelinePoints: 64`.

`playlist` on the wire is unchanged (`enabled`, `fadeMs`, `entries[]` of
`{ patternId, dwellSeconds }`), so the phone's order-and-length editing keeps
working. A new root key carries the rest, keyed by the Moment's id (its look
id), so it follows a Moment when the keeper reorders:

```json
"timeline": {
  "v": 1,
  "end": "repeat",
  "fades":  [ { "id": "comp-rings", "ms": 20000, "kind": "blend" } ],
  "cues":   [ { "id": "comp-rings", "at": 90000, "zone": "z3", "fadeMs": 4000,
                "look": { "patternId": "ocean", "brightness": 1, "speed": 1 } } ],
  "bright": [ { "id": "comp-rings", "at": 0, "level": 100 },
              { "id": "comp-rings", "at": 60000, "level": 40 } ]
}
```

- `at` is milliseconds from the Moment's start. `look` has the shape of one
  entry of `looks[].zones[]` without its `id`. `zone` is the zone's id in the
  Moment's zone set.
- A Moment with no `fades` entry uses `playlist.fadeMs`, kind `blend`.
- Strict validation, each refusal a sentence: unknown `kind` or `end`, a cue
  or point naming a Moment that is not in the playlist, a zone that the
  Moment's zone set does not have, `at` past the Moment's length, counts over
  the limits, `level` outside 5..100.
- The key is absent when there is nothing in it. A card without the
  capability is never sent it.

What the card does:

- Fades do not block. Patterns keep rendering and the card keeps answering
  during a fade.
- Same zone set, both looks with zone looks: per zone, when the zone look
  differs, the outgoing zone look is rendered into scratch with its own
  clock and mixed with the incoming one. Zones that do not differ are not
  touched and their clocks are not reset. Mirror zones copy after the mix.
- Otherwise: the last frame is kept and the incoming look is mixed over it.
- If rendering a mix takes the frame rate under 20 for a second, that fade
  finishes as a held-picture mix.
- A brightness factor from the points joins the output brightness product. It
  can only lower.
- At power on, an enabled playlist starts playing.
- The card button and the dial's press go to the next Moment and the timeline
  keeps playing. Choosing a look by id still pauses (Stay).
- `/api/control`: `playlist` accepts `play` (Carry on), `pause` (Stay),
  `next`, `previous`, and `{ "playlistGoto": <index> }`. Status adds
  `elapsedMs`, `held` and `momentId`.

### Where the card departs from this

- A layer mix starts from a copy of the layer's last frame, not from the outgoing zone look rendered live on its own clock. Layers whose look does not change are still left alone.
- A Moment change that comes while a layer is still mixing (two skips within a second, or a layer change whose fade runs past its Moment's end) starts that layer's new mix from what it shows at that instant, the old mix included, over the new Moment's fade. This holds even when the layer's look does not change, so its older mix finishes over the new fade instead of its own. Studio's evaluator counts the older mix as finished (rule 7) and the preview has no second skip to draw.
- The look brightness and a dark fade's scale carry into a change the same way: the new mix starts from the brightness the lights were at.
- A layer change also mixes from a copy of the layer's last frame. Its look's `react` is read and checked but not played; the layer keeps the reaction its Moment gave it.
- Because no second picture is drawn, a layer mix seldom costs frames. If one still runs under 20 frames a second for a second, every layer mix finishes as one held-picture mix over the longest time left.
- A playlist entry whose look the card cannot play when the project is applied is not a Moment at all; it used to be skipped at play time.
- `playlistGoto` counts Moments in the playing order (the shuffled order when the end is shuffle).
- Status also reports `ended`, `position` and `momentCount`.
- `playlist.fadeMs` now goes up to 60000 ms, like the per-Moment fades.
- A layer change at 0 during a held-picture change takes effect under the held picture, with no mix of its own.
- A mix still running when a dark fade begins finishes under the outgoing look as it darkens; the swap at the bottom ends it while nothing shows. The outgoing look keeps playing until the halfway point.
- A blacked-out card stays dark while its timer runs and comes back on whichever Moment is playing by then.
- The blend into a different arrangement, a recording or a compiled pattern is mixed in the strip's colour order, after the output mapping.

## 5. Cards without the capability

Studio sends today's playlist: lengths in whole seconds, one fade for all
(the first Moment's fade, at most 10000 ms), no `timeline` key. Save to card
says, in one sentence each when it applies, that layer changes inside a
Moment, the brightness line, per-Moment fades, or the end choice wait for the
card update.

## 6. Not built, on purpose

Time of day, a song track, a timeline inside each comp, a line for every
dial, fade curve choices. Reasons are in the design doc.

## 7. Bench run for 1.6.0

Run on the physical test card before the release. Poll `/api/status` once a
second through every step and note any reply slower than 0.2 s.

1. A blend of 20 s between two looks on different arrangements: `/api/status`
   keeps answering during the whole fade, the lights never freeze or go black,
   and the picture moves smoothly from one to the other.
2. Two Moments of the same comp where one layer changes look: only that layer
   changes; the others keep moving without a jump or a restart.
3. A layer change at 30 s with a 4 s fade: only that layer mixes, at 30 s.
4. Blend from a comp to a recording and back: the held picture fades out
   evenly with no black frame.
5. Brightness points 100 at 0 and 40 at 20 s: the light dims along the line
   and never rises above the owner's brightness or the power cap. Streamed
   frames are not dimmed by it.
6. A dark fade: down to black, the swap at the bottom, back up.
7. Power-cycle the card with an enabled playlist: it comes up playing the first
   Moment. Repeat with a forced crash loop: it comes up warm white and does
   not play.
8. Press the card button while a Moment plays: the next Moment comes in over
   1 s and the timeline keeps playing. With the playlist stopped the button
   picks the next look as before.
9. Stay (`playlist: "pause"`) halfway through a Moment, wait a minute, Carry on
   (`playlist: "play"`): `elapsedMs` resumes from where it stopped.
10. `{ "playlistGoto": 99 }` answers 400 with its sentence; a valid place plays
    from its beginning.
11. During a change of every layer at once on the largest project the card
    holds, the measured frame rate in `/api/status` stays at or above 20.
12. Read `loopStackMinFree` and free heap (internal and PSRAM) before and after
    an hour of playing; record both. The mix frames cost 6 bytes a pixel,
    allocated once at boot.
13. Save the largest project the card holds, with 96 layer changes and 64
    brightness points: the save succeeds and reads back the same.
14. Skip twice within a second between Moments of the same arrangement (and
    once more during a blend to another arrangement, and once during a dark
    fade): no layer may jump more than 2 levels in one frame beyond the
    fade's own step, and the brightness does not step.
