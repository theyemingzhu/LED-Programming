# Timeline

The Timeline is the playlist drawn in time. It replaces the Playlist screen and
the Show steps. Design, mockups and reasons:
https://claude.ai/artifact/FSoLWV8LTjSqgtGZiL8mYk (2026-12-16).

This file is the contract. Studio and the card are both tested against
`lightweaver/src/lib/timeline.golden.json`, the one file of worked cases.

Words on screen: **Timeline**, **Moment** (a look placed in time), **Fade**
(Blend, Wipe, Dissolve, Through dark, Cut), **Speed line**, **Stay**,
**Carry on**, **Next**. The word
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
| `fade` | `{ ms, kind, dir? }` | `ms` integer 0..60000; `kind` `blend`, `wipe`, `dissolve`, `dark` or `cut`; `dir` `back`, `out` or `in`, only for a wipe, absent means forward | `{ ms: controls.playlist.fadeMs, kind: 'blend' }` |
| `changes` | `[{ id, at, layerId, swatchId, fadeMs, kind?, dir? }]` | comp entries only; at most 24 per Moment; `at` in tenths of a second, 0..dwellSeconds; `fadeMs` 0..60000; `kind` `wipe` or `dissolve` (absent is blend); `dir` as for a fade | no changes |
| `brightness` | `[{ at, level }]` | at most 16 per Moment; `at` in tenths of a second, 0..dwellSeconds; `level` integer 5..100 | 100 all through |
| `speed` | `[{ at, rate }]` | at most 16 per Moment; `at` in tenths of a second, 0..dwellSeconds; `rate` integer percent 25..400 | 100 all through |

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
  `speed` points follow the same rule.
- Only a wipe holds a `dir`, and forward is the absence of one. A `kind` of
  `blend` on a change is stored as no `kind`.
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

**Wipe and Dissolve** (`kind: 'wipe'`, `kind: 'dissolve'`, on a Moment's fade or
on a layer change) are exactly Blend, except that the mix amount is per light
instead of one amount for the whole layer or picture. Which picture is held,
when the transition starts, its length, its clamping, the 1000 ms goto fade
(always blend), and the brightness level (which moves by the eased amount `e`
of the whole transition) are all as for Blend.

The line of lights, which gives each light its place `i` of `n`:

- Layer mix (same comp): the layer's own lights in play order, `n` = the
  layer's light count. On the card: the zone's ranges in listed order.
- Held picture (different comp, recording, pattern, saved look): every light of
  the piece in the card's logical order (wiring order), `n` = all lights.
- A mirrored copy shows whatever its source light shows (it is copied after
  mixing).

The amount per light, with `e` the eased amount 0..255, `S = 64` and
`front = floor(e * (255 + S) / 255)`:

- `u = n > 1 ? floor(i * 255 / (n - 1)) : 0`
- wipe forward `k = u`; back `k = 255 - u`; out (from the middle)
  `k = abs(2u - 255)`; in (from the ends) `k = 255 - abs(2u - 255)`
- dissolve `k = (((i + 1) * 2654435761) mod 2^32) >>> 24` (unsigned 32-bit
  multiply, the top byte)
- `w = floor(clamp(front - k, 0, S) * 255 / S)`, 0..255
- channel = `a + trunc((b - a) * w / 255)`, the mix Blend uses with `e`.

At `e = 0` every `w` is 0 and at `e = 255` every `w` is 255. `lightAmount` in
`lib/timeline.js` is the reference; the golden file carries 350 cases (every
wipe direction and dissolve, `n` of 1, 2 and 41, `e` from 0 to 255).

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

**Speed line.** A Moment's `speed` points give the rate (percent) `t` ms into
it: the straight line between the points either side,
`r0 + trunc((r1 - r0) * (t - t0) / (t1 - t0))`; before the first point the
first rate, after the last the last, with no points 100. That rate is for
display; pattern time does not use the truncated value.

Pattern time advanced by the Moment after `t` ms, `warped(t)`, is the sum of
the stretches up to `t`, with the points `(t0, r0), (t1, r1), ...` sorted by
`at`:

- A flat stretch of `d` ms at rate `r` (before the first point at the first
  rate, after the last at the last rate) adds `floor(d * r / 100)`.
- A completed piece `(t0, r0) -> (t1, r1)` adds
  `floor((t1 - t0) * (r0 + r1) / 200)`.
- The partial piece from `t0` to `t`, with `x = t - t0` and `L = t1 - t0`, adds
  `floor(x * (2 * r0 * L + (r1 - r0) * x) / (200 * L))`: the exact integral of
  the straight line, floored. At `x = L` it equals the completed piece, so
  `warped` is continuous and never decreases, and pattern time never goes
  backwards, on a falling line too.

With no points `warped(t) = t`. Two points at one `at` keep the later, so
`L > 0`. The partial piece needs 64-bit intermediates: `x * 2 * r0 * L` reaches
about 1e16 on an hour-long Moment. JavaScript computes it with BigInt, the card
with `int64_t`.

The Moment's patterns run on pattern time: it moves by `warped(now) -
warped(before)` each frame. The Moment's length, fade, changes and brightness
points stay on wall time. The Moment's Tune speed still multiplies on top. A
held picture is still, so speed does not touch it. In a dark fade the outgoing
Moment keeps the rate it ended on until the swap. The evaluator state carries
`rate` and `clockMs` (`warped` of the time in the Moment), `outgoingClockMs`,
and `kind` and `dir` of the fade as played (each layer also carries the `kind`
and `dir` of its active transition).

**Going to a Moment** (phone, card button, Studio): it starts from its
beginning, with the outgoing Moment being whatever was playing and a fade of
1000 ms, kind `blend`, in place of its own.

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

A Wipe or Dissolve mixes `A` and `B` light by light with the amount from
section 2 (layer line in play order, held picture in wiring order, mirrored
copies following their source). Pattern time follows the speed line: at loop
time `T` it is the sum of `warped(length)` of the Moments before the current
one in the loop plus `warped(elapsed)` of the current one, so a layer that does
not change does not jump at a Moment boundary.

## 4. The card (firmware 1.6.0)

Capability `timeline: 1`. Limits reported under `limits`: `timelineCues: 96`,
`timelinePoints: 64`, `timelineSpeedPoints: 64` (Studio assumes 64 when a card
that advertises `timeline` does not report it).

`playlist` on the wire is unchanged (`enabled`, `fadeMs`, `entries[]` of
`{ patternId, dwellSeconds }`), so the phone's order-and-length editing keeps
working. A new root key carries the rest, keyed by the Moment's id (its look
id), so it follows a Moment when the keeper reorders:

```json
"timeline": {
  "v": 1,
  "end": "repeat",
  "fades":  [ { "id": "comp-rings", "ms": 20000, "kind": "wipe", "dir": "out" } ],
  "cues":   [ { "id": "comp-rings", "at": 90000, "zone": "z3", "fadeMs": 4000,
                "kind": "dissolve",
                "look": { "patternId": "ocean", "brightness": 1, "speed": 1 } } ],
  "bright": [ { "id": "comp-rings", "at": 0, "level": 100 },
              { "id": "comp-rings", "at": 60000, "level": 40 } ],
  "speed":  [ { "id": "comp-rings", "at": 0, "rate": 100 },
              { "id": "comp-rings", "at": 60000, "rate": 250 } ]
}
```

- `kind` on a fade is `blend`, `wipe`, `dissolve`, `dark` or `cut`; on a cue
  `wipe` or `dissolve` (absent is blend). `dir` (`back`, `out`, `in`) is present
  only for a wipe that is not forward. Same capability, `timeline: 1`; this is
  still firmware 1.6.0, not yet released.
- `at` is milliseconds from the Moment's start (also in `speed`). `look` has the shape of one
  entry of `looks[].zones[]` without its `id`. `zone` is the zone's id in the
  Moment's zone set.
- A Moment with no `fades` entry uses `playlist.fadeMs`, kind `blend`.
- Strict validation, each refusal a sentence: unknown `kind` or `end`, a cue
  or point naming a Moment that is not in the playlist, a zone that the
  Moment's zone set does not have, `at` past the Moment's length, counts over
  the limits, `level` outside 5..100, `rate` outside 25..400, a `dir` on
  anything but a wipe.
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
- Wipe and Dissolve use the per-light amount of section 2 (a zone's ranges in
  listed order for a layer mix; the logical order for a held picture). Mirror
  zones copy after the mix.
- The speed line sets each zone's pattern clock as section 2 says.
- At power on, an enabled playlist starts playing.
- The card button and the dial's press go to the next Moment and the timeline
  keeps playing. Choosing a look by id still pauses (Stay).
- `/api/control`: `playlist` accepts `play` (Carry on), `pause` (Stay),
  `next`, `previous`, and `{ "playlistGoto": <index> }`. Status adds
  `elapsedMs`, `held` and `momentId`.

## 5. Cards without the capability

Studio sends today's playlist: lengths in whole seconds, one fade for all
(the first Moment's fade, at most 10000 ms), no `timeline` key. Save to card
says, in one sentence each when it applies, that layer changes inside a
Moment, the brightness line, per-Moment fades, or the end choice wait for the
card update. A Wipe or a Dissolve plays as the card's ordinary fade until the
card is updated, and the speed line is not played until then.

## 6. Not built, on purpose

Time of day, a song track, a timeline inside each comp, a line for every
dial, fade curve choices. Reasons are in the design doc.
