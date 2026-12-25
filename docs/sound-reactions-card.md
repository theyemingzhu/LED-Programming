# Sound reactions on the card

> **Movement (2026-12-25).** The ready-made reactions no longer pump the whole
> piece: sound travels across it. How that works, what each reaction does, the
> flash rule and the twelfth byte (`soundReactions: 2`) are in
> [sound-motion.md](sound-motion.md). This page is the plain, whole-zone kind,
> which custom reactions and today's cards play.

Capability `soundReactions: 1` (firmware 1.5.0, parked in the firmware queue until
the bench run below is done). A zone's finished pixels can follow the room's
sound. Contract shared with Studio: sound changes HOW MUCH (brightness, a colour
turn, a glint toward white), never HOW FAST. The pattern clock and speed are
never read or written, and with no sound source the reaction rests and the
pattern plays exactly as it would without one.

Code: `firmware/lightweaver-controller/src/LightweaverSoundReaction.h`
(Arduino-free). Wiring: `LightweaverStorage.cpp` (parse), `main.cpp`
(per-frame tick, per-zone effect), `LightweaverPatterns.cpp`
(`applyGlobalColorModifiers`, the post-pass beside Breathe and Drift).
Test: `tests/sound-reaction.mjs` with `tests/sound-reaction.cpp`.

## Format

Root `reactions`: an array of at most 8 recipes. A recipe is exactly 11 whole
numbers 0..255:

`[quiet, slow, glowB, glowM, glowH, colourB, colourM, colourH, whiteB, whiteM, whiteH]`

`slow` is 0 or 1. Zone `react`: a whole number, 1-based index into `reactions`;
0 or absent means none. The same key is read on each zone of a look
(`looks[].zones[]`). Studio writes both only for a card that reports
`soundReactions >= 1`.

Bad input is dropped, not fatal: a recipe that is not 11 whole numbers in range
(or whose `slow` is not 0 or 1) becomes the "none" recipe (all zeros) and keeps
its slot, so later indexes still line up. Elements past the eighth are ignored,
a `reactions` that is not an array is ignored, and a `react` that is not a whole
number inside the table is none. This is lenient like `zoneSets`; saving such a
project is never refused for it.

## What the card does

- One shared state for the whole card. The quick levels are `SoundLevels::tick`'s
  output (60 ms up, 200 ms down); they are not smoothed again. `slow` follows
  them (400 ms up, 2000 ms down). `presence` ramps to 1 while a source exists
  (Studio tab or card mic) and to 0 otherwise, 1/1500 per ms. dt is capped at
  250 ms and the first tick has dt 0.
- It ticks once per rendered frame, right after the single `soundLevels().tick`.
- Per zone, brightness is `B = quiet + (1 - quiet) * glow` (only when the recipe
  has a glow), scaled toward 1 by presence, and applied as `nscale8` after
  Breathe. Colour turns the hue by up to 42 wheel steps, added to the existing
  hue shift. White lowers saturation by up to 60 percent, after customSaturation.
- Presence 0 is an exact no-op: the post-pass early-outs as before.
- Mirror zones copy their source after it has reacted, so a mirror shows the
  reaction without its own.
- Which zones react: the project's `zones[].react` while its own zones play; a
  look that names zones sets the reaction of each zone it lands on (including to
  none). A zone-set arrangement has no reactions of its own, only its looks do.

### Storage without growing pinned structs

`ZoneConfig` and `LookZoneConfig` are not changed. `RuntimeConfig` gains the
`reactions` table, `reactionCount` and a `zoneReact[LW_MAX_ZONES]` side array
(parallel to `zones[]`); `LookConfig` gains `zoneReact[LW_MAX_ZONES]` (parallel
to its `zones[]`). `main.cpp` resolves them into `activeZoneReact[]` whenever a
look starts, next to the mirrors.

### Reporting

- `capabilities.soundReactions` = 1 on `/api/firmware-info` and `/api/status`.
- Status adds `soundReactionPresence` (0..100) and `soundReactionCount` (recipes
  loaded). `soundSource` is the existing field.
- `GET /api/zones` reports what was saved, so a save then a read-back
  round-trips exactly: the root `reactions` table (arrays of 11 numbers, only
  when it has entries) and each zone's `react` (1-based index, only when
  non-zero). Zones of an active zone set carry no `react`. `GET /api/patterns`
  reports a look zone's own `react` the same way. A project without reactions
  reads back byte-identical to before.
- The active reaction indexes are re-resolved at config load and on every look
  start, right after the zone set swaps in or out, so they never go stale.
  Live per-zone controls change appearance only and need no resolve. Recovery
  patterns clear the reactions.

## Sound from the phone page

The phone player page (`https://light.mandalacodes.com`) may send room sound
levels to the card, so a phone's microphone can drive reactions. Capability
`clientSoundLevels: 1` on `/api/firmware-info` and `/api/status`.

- `POST /api/sound/levels` (and its OPTIONS preflight) is allowed for that origin,
  with the same bounded body as for Studio. The card-page bridge also accepts a
  `levels` message from it, relayed exactly as Studio's is.
- Nothing else opens for that origin. The levels are three bytes kept for 300 ms
  and never stored, which is why this is safe.
- Pinned by `tests/client-route-policy.mjs` (the full allowed list) and
  `tests/client-playlist-contract.mjs` (bridge messages).

## Not proven on hardware

This change was written and host-tested only. It was NOT compiled for the
ESP32-S3 here (no PlatformIO registry in the build container); `main.cpp`,
`LightweaverPatterns.cpp` and `LightweaverStorage.cpp` edits are checked by
reading and by source-pinning tests.

Bench steps for 1.5.0 (`bash scripts/firmware-dev.sh`):

1. Build and flash; confirm `soundReactions: 1` on `/api/firmware-info`.
2. Save a project with the five ready-made recipes on five zones; read it back
   and confirm `soundReactionCount` is 5. Try a malformed recipe and a `react`
   of 9: those zones must play unreacting, the save must succeed.
3. Real INMP441 in a room (speech, music, a clap, silence): confirm presence
   rises over about 1.5 s of sound and returns to 0 about 1.5 s after it stops,
   and that a silent room is indistinguishable from no reaction.
4. Cost: run Full on every zone next to a 1500 LED shape look and read
   frame time / `shapeRenderMicros`. The per-pixel HSV path now also runs for
   hue and saturation reactions; check it holds the frame rate.
5. A look swap and a zone-set swap mid-reaction: no flash, reactions follow the
   new look's zones.
6. Pattern speed is unchanged by any reaction (watch a slow pattern while
   clapping).
