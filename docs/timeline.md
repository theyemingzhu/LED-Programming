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
- Strict validation, each refusal a sentence: unknown `end`, a `kind` that is
  not a word, a cue or point naming a Moment that is not in the playlist, a
  zone that the Moment's zone set does not have, `at` past the Moment's
  length, counts over the limits, `level` outside 5..100, `rate` outside
  25..400.

### Wipe, Dissolve and the speed line (round 2)

The wire, still `timeline: 1` (a card that predates these plays a Wipe or a
Dissolve as its ordinary fade and ignores `speed`; Studio says so):

```json
"timeline": {
  "fades": [ { "id": "comp-rings", "ms": 3000, "kind": "wipe", "dir": "out" },
             { "id": "ocean", "ms": 2000, "kind": "dissolve" } ],
  "cues":  [ { "id": "comp-rings", "at": 90000, "zone": "z3", "fadeMs": 4000,
               "kind": "wipe", "dir": "back", "look": { "patternId": "ocean" } } ],
  "speed": [ { "id": "comp-rings", "at": 0, "rate": 100 },
             { "id": "comp-rings", "at": 60000, "rate": 250 } ]
}
```

- `fades[].kind`: `blend`, `wipe`, `dissolve`, `dark`, `cut`. `dir` is read
  only for a wipe: `forward` (absent), `back`, `out` (from the middle), `in`
  (from the ends). A kind word the card does not know plays as `blend`
  (absent is `blend` too); a `kind` that is not text is refused, or dropped at
  boot. An unknown `dir` is `forward`.
- `cues[].kind`: `blend` (absent), `wipe`, `dissolve`, with `dir` as above.
  `dark`, `cut` or an unknown word on a cue is `blend`.
- `speed[]`: `{ id, at, rate }`, `at` in whole milliseconds 0..the Moment's
  length, `rate` a whole percent 25..400, at most 64 in all
  (`limits.timelineSpeedPoints`). Two points of one Moment at one `at` keep
  the later one. Kept in the timeline table in PSRAM like the brightness
  points.
- The card keeps the posted project text and reads it again at boot, so
  everything above reads back as it was sent.
- The `playlist` object in status adds `rate`: the percent the playing
  Moment's patterns move at now (100 when nothing plays).

What the card does:

- Per-light amount exactly as the contract's integer rule (`front`, `u`, `k`,
  `w`, then `a + trunc((b - a) * w / 255)`), in `lwTimelineLightAmount` and
  the stepped `lwTimelineSweepMixRun` (`LightweaverTimeline.h`). A blend keeps
  its one-amount path. No division per light: a wipe's `u` is stepped, a
  dissolve's `k` is one multiply, `* 255 / 64` is a shift.
- The line for a layer mix is the zone's ranges in listed order, lights
  counted across them. Mirror copies are drawn before the mix (the render's
  second pass), so for a wipe or dissolve the card mixes only the zone's own
  line and then copies each of its mirror zones again from the mixed source:
  a copy shows what its source light shows. A blend still mixes the copies
  with their source by the same amount, as before.
- The line for a held picture is every light of the piece in logical (wiring)
  order, `n` = the lights in use. The held picture is mixed on the physical
  frame, so the card walks each output's strip segments the way it lays them
  out: a reversed segment holds its lights last first.
- Pattern time: every zone animation clock reads one pattern clock. Once a
  loop pass it moves by `warped(now) - warped(before)` of the Moment playing,
  so over a Moment it adds exactly `warped(length)`; a new Moment, or a goto,
  starts its own warped time at 0, and the frame it begins in adds the rest
  of the outgoing Moment up to where it was left. `warped()` is the exact integral of
  the line, floored, so `warped(now) - warped(before)` is never negative and
  pattern time equals the contract's `warped()` at every step. With nothing playing, or no
  speed line, it is `millis()` exactly. Zone Speed and Tune speed still
  multiply on top. `POST /api/control { clockMs }` is stamped in pattern
  time, so it lands as of the request at any rate.

### Where the card departs from round 2

- Stay: the Moment's timer stops but its patterns keep moving, at the rate
  the timer stopped on (wall time × rate / 100, the hundredths carried). The
  contract does not say; freezing the patterns would make Stay look like a
  pause of the art. The same holds after a hold reaches its end.
- In a dark fade the outgoing look plays on at the rate it ended on until the
  swap at the bottom; from then the incoming Moment's warped time is counted
  from where its timer is.
- Recordings (`mode: "sequence"`) keep their own frame clock on wall time;
  the speed line does not change how fast a recording plays. Colour journeys
  and the Breathe overlay also stay on wall time (as for `clockMs`).
- A layer change at 0 is part of the Moment's start, so it spreads as the
  Moment's fade does (its own `kind` is not read), as in Studio's evaluator.
- If a wipe or dissolve on layers runs under 20 frames a second for a second,
  it finishes as a held-picture blend, like any layer mix.
- A wipe or dissolve mirror copy whose own look changed (for example its own
  blackout) shows its source's mix rather than mixing its own change.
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
- At power on, an enabled playlist starts playing. With `resumeState`, a piece a
  person left on one look (Stay, or a look chosen by hand) stays on it instead
  (`docs/resume.md`).
- The card button and the dial's press go to the next Moment and the timeline
  keeps playing. Choosing a look by id still pauses (Stay).
- `/api/control`: `playlist` accepts `play` (Carry on), `pause` (Stay),
  `next`, `previous`, and `{ "playlistGoto": <index> }`. Status adds
  `elapsedMs`, `held` and `momentId`.
- Status `remainingSeconds` is the whole seconds left of the Moment while its
  timer runs, and `null` when nothing counts down: a Stay, a `hold` end that
  has reached its end, or a stopped playlist. 1.5.x reported 0 in those cases.

### Where the card departs from this

- A layer mix starts from a copy of the layer's last frame, not from the outgoing zone look rendered live on its own clock. Layers whose look does not change are still left alone.
- A Moment change that comes while a layer is still mixing (two skips within a second, or a layer change whose fade runs past its Moment's end) starts that layer's new mix from what it shows at that instant, the old mix included, over the new Moment's fade. This holds even when the layer's look does not change, so its older mix finishes over the new fade instead of its own. Studio's evaluator counts the older mix as finished (rule 7) and the preview has no second skip to draw.
- The look brightness and a dark fade's scale carry into a change the same way: the new mix starts from the brightness the lights were at.
- A Moment change draws its new look on the canvas at once, and the card sends a frame only about every 36 ms. A second change, a layer change or the timer's change that lands before that frame first puts the running layer mixes back on the canvas as the lights last showed them (a mix that has not shown a frame yet shows its kept picture), so every picture the card keeps is the one on the lights (`lwTimelineSettleLayers`). The held picture is always the last frame sent, so it needs no such step.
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
card update. A Wipe or a Dissolve plays as the card's ordinary fade until the
card is updated, and the speed line is not played until then.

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
    fade's own step, and the brightness does not step. Then 60 double skips
    10 to 60 ms apart (the second often lands before the first Moment has
    sent a frame): no jump. Also a skip within a frame of a timed Moment
    change and of a layer change: no jump.

Round 2 (Wipe, Dissolve, speed line), on the physical test card:

15. A 4 s Wipe between two Moments of the same arrangement, once each way
    (Forward, Backward, From the middle, From the ends): the edge travels the
    way named along each layer's lights, layers whose look does not change
    keep moving, no frame goes black, and `/api/status` keeps answering. Note
    the frame rate status reports during the wipe.
16. The same four Wipes and a 4 s Dissolve between Moments on different
    arrangements (and from a comp to a recording): the edge follows the
    wiring order across every strip, reversed strips included, with no black
    frame. Note the frame rate.
17. A Dissolve between Moments of the same arrangement: lights change one by
    one in a scattered order, no light flickers back, the last light lands
    when the fade ends.
18. A layer change with Wipe at 30 s: only that layer wipes, along its own
    strips in listed order; its mirror copies follow their source light by
    light.
19. A speed line 25% then 400% (two points) on a Moment with a moving
    pattern: the pattern visibly slows, then speeds; the Moment still lasts
    its length (`elapsedMs` and `remainingSeconds` keep wall time); status
    `rate` follows the line; no jump in the pattern at the Moment boundary
    or when Stay and Carry on are pressed mid-line.
20. Save the largest project with 96 layer changes, 64 brightness points and
    64 speed points: the save succeeds and reads back the same, and a power
    cycle plays the same line.
