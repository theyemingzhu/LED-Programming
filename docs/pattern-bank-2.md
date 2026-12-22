# Pattern bank 2: names that are their own pattern

Status: built and host tested on branch `claude/sx0vyp-fw-patterns`, parked in
`firmware-queue/`. Not compiled for the ESP32 and not on a card yet.

Bank 3 (the warm patterns, below) is built and host tested on branch
`claude/sx0vyp-warm-patterns`, on top of card update 1.7.0, and waits in
`firmware-queue/` for the update after it. Not compiled for the ESP32 and not
on a card.

## What changes for the owner

48 names in the card bank (Jellyfish, Deep Sea, Watercolor Wash, Northern
Lights...) used to be other names for one of the first thirty patterns, and each
of those is a loop of a few seconds. On a card with bank 2 each of the 48 is its
own pattern, slow at 1x, and it never comes round again.

## Contract

- Capability `patternBank: 2` in `/api/firmware-info` and `/api/status`
  (`LW_PATTERN_BANK_CAPABILITY`).
- A bank 2 card accepts each bank 2 id (`jellyfish`, `deep-sea`...) as a
  built-in procedural pattern: as a look `preset`, a zone `patternId`, and in
  `/api/control`. Speed, hue shift, Breathe, Drift, flows, continuous zones and
  mirrors work as for any built-in pattern.
- Ids do not change. A project saved before bank 2 holds a look
  `{ id: "jellyfish", preset: "ocean" }` and keeps playing Ocean until it is
  saved again from Studio.
- Studio (`lib/cardPatternBank.js`): each bank 2 entry keeps `preset` (the older
  pattern) and carries `nativeBank: 2`. `buildCardRuntimePackageFromProject`
  sends the name as itself only when `cardCapabilities.patternBank >= 2`; any
  other card gets byte for byte the config it got before.
- Previews, live controls and the pace sentence follow the connected card
  (`noteConnectedCardPatternBank`, called from `v3/app.jsx`). With no card, or
  an older card, Studio behaves as before.

## Bank 3: 22 warm patterns

Capability `patternBank: 3`. New ids, not older names made real:

| Group | Ids |
|---|---|
| Candlelight | `candle-cluster`, `tea-lights`, `candle-draught`, `paper-lantern`, `oil-lamp`, `votive-wall` |
| Fireside | `hearth`, `campfire`, `breathing-coals`, `fire-to-embers`, `firelight`, `embers-drifting` |
| Golden light | `golden-hour`, `afterglow`, `liquid-amber`, `fairy-lights`, `edison-bulbs`, `moroccan-lantern`, `autumn-leaves`, `copper-shimmer` |
| Night | `night-light`, `bedtime` |

- Each pattern in `cardPatternBank2.js` carries `bank` (2 or 3), the lowest
  card bank that plays it. Studio sends a bank 3 id as itself only when the
  card reports `patternBank >= 3` (`cardPatternBankLevel`). A bank 2 card, an
  older card and an unknown card get the `fallback`: Candle, Ember, Fire, Warm
  Fade, Sunset or Lava. No card receives an id it cannot play. A bank 2 card
  still gets every bank 2 name as itself.
- In the Patterns list they are filed under Warm, and show "Needs card update"
  when the connected card reports less than 3.
- With no card connected Studio previews a warm pattern as itself. Connected to
  an older card it previews the fallback, which is what that card plays.
- They are chosen by name. They are not in the default set a new project gets
  (`DEFAULT_CARD_PATTERN_BANK`), so an existing project's config is unchanged.
- Colour rule, tested: in every light of every frame blue is at most half of
  red and green at most 0.82 of red. Night light peaks near 34 of 255, Tea
  lights near 130.

Two things the engine gained for them:

- Layer kind `flames`: `scale` flames along the line, each in its own space.
  A flame's level is three octaves of hash noise over time with its own
  phase, so no two flicker together and none repeats; it sits bright and dips.
  As it dims it narrows a little and slides toward the deep end of the
  palette. `drift` is how deep the flicker goes, `evolve` how fast, `aux` how
  wide. Flag `gust` (128): now and then a draught bends and dims every flame
  of the layer together (Candle in a draught).
- Layer field `fade`: whole minutes over which the layer dims to nothing, then
  stays dark. Bedtime fades every layer over 30 minutes; Fire to embers fades
  its fire layers and keeps its ember layer.

### Time since the look started

The pattern clock cannot say how long a look has played: it starts at the
card's uptime, speed scales it, and it wraps. So `fade` reads a second number,
`PatternModifiers::patternElapsedMs`: real milliseconds since the zone began
the pattern it is playing (`ZonePatternElapsed` in `LightweaverSharedClock.h`,
counted in `renderZone`). Speed does not stretch it and it stops at the top
and does not wrap, so a pattern that has settled stays settled.

It starts again when the zone's pattern changes, when a person chooses a look
(even the one already playing), and when the card restarts. The timeline
coming round to the same look does not start it again. A caller with no
elapsed time (the card's one-shot renders) draws the pattern as at its start.

Honest costs: after a power cut Bedtime comes back on and fades again. Studio
has no look start, so its preview runs a fade again 10 minutes after it ends
(every 40 minutes for these two); the parity test gives the card the same
elapsed time. The last few minutes of Bedtime are steps of one level out of
255, which may show on a dark night.

## One engine, data per pattern

`lightweaver/src/lib/cardPatternBank2.js` is the source: a palette (up to 6
colours) and up to 3 layers per pattern, 264 bytes each on the card (272 on a
64-bit host). Layer kinds: field (hash noise clouds), waves, sparks, comets,
cells (panes), gradient, flames (bank 3). `node lightweaver/scripts/generate-pattern-bank-table.mjs` writes
`firmware/lightweaver-controller/src/LightweaverPatternBankTable.h`; the engine
is `LightweaverPatternBank.h` (header only, no Arduino).

Studio plays the same maths as a Studio pattern source string
(`bank2PatternCode`, registry id `lw2-<id>`).

To add or tune a pattern: edit the table in `cardPatternBank2.js`, run the
generator, run the two tests.

## Tests

- `node firmware/lightweaver-controller/tests/pattern-bank-parity.mjs`: the
  generated table is current, the card's render entry point plays every id, and
  card and Studio agree (max channel difference 8, 99.9% of lights within 2;
  measured difference is 0 or 1). Also: a fading pattern
  with no elapsed time is as at its start, a faded one is dark and stays dark
  at the largest elapsed time, and the elapsed counter survives the millis()
  wrap and starts again on a new pattern.
- `node --test lightweaver/src/lib/cardPatternBank2.test.js`: fallbacks, the
  capability gate, and for every pattern: lit, no jump over 36 levels between
  frames at 30 frames a second, and a different picture after 1 minute up to 1
  week. For bank 3: the gate at 2 and at 3, warm stays warm, Bedtime reaches
  off and stays off, Fire to embers keeps its embers.

## Not done

- Bank 3 is not compiled for the ESP32 (the PlatformIO registry is blocked
  from the build container) and has not been seen on LEDs. The change in
  `main.cpp` that counts the elapsed time is covered by no host test, only the
  counter it calls is. Flash cost is an estimate: about 8 kB (22 x 264 bytes
  of table, 276 bytes of ids, under 2 kB of engine).
- The numbers of the 22 were tuned from measurements and strip printouts, not
  by eye on a piece. Expect a tuning pass on the bench card.
- Flames are placed by share of the line, not by light count: on 40 lights a
  14-flame Votive wall is one or two lights a flame.

- The first thirty patterns (Aurora, Plasma, Ocean...) are unchanged loops.
  Evolve (`claude/evolve-fw`) bends their pace and colour.
- 54 names are still aliases, mostly sound, strobe and glitch names.
- The card's own visitor page does not list bank 2 names unless a project
  holds them as looks.

## Recolouring a look (`lookPalette: 1`)

An owner can play a bank 2 or bank 3 pattern in other colours. The card config
carries a root `palettes` table (at most 8 entries of 2 to 6 `[r,g,b]` stops)
and a 1-based `palette` index on a zone or look zone (0 or absent means the
pattern's own colours). The chosen stops are sampled exactly as the pattern's
own stops are. Studio writes these keys only when the card advertises
`lookPalette`. The card half is parked in the firmware queue as `look-palette`.

Built patterns do not need it: the stops are written into the recipe.

The warm rule of bank 3 describes the shipped colours only. An owner's chosen
palette may be applied to a warm pattern and replaces its warm colours.
