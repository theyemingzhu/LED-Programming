# Pattern bank 2: names that are their own pattern

Status: built and host tested on branch `claude/sx0vyp-fw-patterns`, parked in
`firmware-queue/`. Not compiled for the ESP32 and not on a card yet.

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

## One engine, data per pattern

`lightweaver/src/lib/cardPatternBank2.js` is the source: a palette (up to 6
colours) and up to 3 layers per pattern, 272 bytes each on the card. Layer
kinds: field (hash noise clouds), waves, sparks, comets, cells (panes),
gradient. `node lightweaver/scripts/generate-pattern-bank-table.mjs` writes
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
  measured difference is 0 or 1).
- `node --test lightweaver/src/lib/cardPatternBank2.test.js`: fallbacks, the
  capability gate, and for every pattern: lit, no jump over 36 levels between
  frames at 30 frames a second, and a different picture after 1 minute up to 1
  week.

## Not done

- The first thirty patterns (Aurora, Plasma, Ocean...) are unchanged loops.
  Evolve (`claude/evolve-fw`) bends their pace and colour.
- 54 names are still aliases, mostly sound, strobe and glitch names.
- The card's own visitor page does not list bank 2 names unless a project
  holds them as looks.
