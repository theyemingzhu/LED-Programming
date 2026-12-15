# Flow and Explore patterns played natively on the card

Status: contract for firmware 1.5.0 (parked in `firmware-queue/`) and the Studio
writer. Until a card advertises the capabilities below, Studio keeps saving a
comp with a flow or an Explore pattern as a 20 s recording (PR 685 behaviour).

## What changes for the owner

A comp whose layers use Flow (Straight, From the centre, Around) or an Explore
pattern plays live on the card: no 20 s loop, Speed and tuning keep working, and
it costs a few hundred bytes of project instead of a recording file.

## Capabilities (in `/api/firmware-info` `capabilities` and USB hello)

- `layerFlow`: the card reads root `flows[]` and zone `flow`.
- `layerRecipes`: the card reads root `recipes[]` and lets a zone or look zone
  name a recipe by id as its `patternId`.

Studio sends either part only to a card that says it has it. A card without it
gets exactly the config it gets today (recording fallback).

## Wire format (project config JSON)

### Flows

```json
"flows": [
  { "samples": 128, "map": "<base64>" }
],
"zones": [ { "id": "z1", "ranges": [...], "flow": 0, ... } ]
```

- `flows[]`: at most `LW_MAX_FLOWS = 16` entries.
- `samples`: the length of the virtual line the zone's pattern is drawn on,
  2..256 (Studio's `MAX_FLOW_SAMPLES`).
- `map`: standard base64 (with padding) of one **u8 per light**: the sample
  index 0..samples-1 of each light of the zone, in the zone's light order (its
  ranges in listed order, each range start to end in LOGICAL order, the order
  the renderer writes). Decoded length must equal the pixel count of every zone
  that names it. Studio's `flowIndexes()` (lib/layerFlow.js) is the producer.
  u8 because samples never exceed 256; a later format can add `"bits": 16`.
- Total decoded bytes across all flows at most `LW_MAX_FLOW_POINTS = 4096`.
- `flow` on a zone in `zones[]` or a zone in `zoneSets[].zones[]`: index into
  `flows[]`. Absent = no flow (today's behaviour). Stored on the card as one
  byte (`LW_ZONE_NO_FLOW = 0xFF`) in the existing tail padding of `ZoneConfig`
  and `ZoneSetZone`, so neither struct grows. When a look plays a zone set the
  flow byte travels with the zone's geometry.

Validation (strict, the save is refused with a sentence): index out of range,
samples out of 2..256, any map byte >= samples, decoded length != zone pixel
count, pool over 4096, a flow on a zone that also has a kaleidoscope mapping,
a flow on a source-only zone.

Rendering: a zone with a flow draws its pattern ONCE onto a scratch line of
`samples` pixels (same pattern dispatch, modifiers and per-zone clock as
today, coordinate context logicalStart 0, logicalCount samples), then each
light i of the zone takes `scratch[map[i]]`, then zone brightness. Mirror
zones still copy their source afterwards (flow first, then mirror). The
scratch is a static `CRGB[256]`.

### Recipes

```json
"recipes": [
  { "id": "built:9f3a1c2b", "recipe": { "version": 1, "id": "...", "seed": 7,
      "palette": ["#..", ...], "layers": [ ... ] } }
]
```

- At most `LW_MAX_PROJECT_RECIPES = 16`. `id` 1..64 bytes, unique, not equal to
  any look id or built-in pattern id. `recipe` is the existing layered recipe v1
  (`parseNativeRecipeV1`, the same shape `lib/builtPattern.js` writes).
- Registered in the native recipe registry (32 slots, shared with look recipes)
  at apply time, so `renderZone` → `renderProceduralPattern` → `findNativeRecipe`
  plays it with no new render code. A config whose recipes + recipe looks
  exceed 32 is refused.
- A zone or look zone with `patternId` equal to a recipe id is valid in combo
  looks and in `zones[]` (strict validation must accept ids declared in
  `recipes[]`, not only ids already registered).
- Recipes are not looks: they do not appear in `/api/patterns`, the visitor
  page or the dial.

## Memory

Static additions: `FlowConfig flows[16]` (6 B each) + `uint8_t flowPool[4096]`
in `RuntimeConfig` (about 4.2 KB per copy, the same as the kaleidoscope pool),
one `CRGB[256]` scratch (768 B). Recipes reuse the existing registry. Read
real free heap on the bench card before release.

## Studio writer

- `layer.flow` (kind straight|centre|around) on a layer that compiles to a card
  zone → a `flows[]` entry from `flowIndexes(flow, lightPositions, samples)`
  reordered into the zone's logical light order, and `flow: k` on that zone.
- A swatch `built:<hash>` on a layer → `recipes[]` entry with that id and the
  normalized recipe; the zone/look zone's `patternId` is the id (no `aurora`
  stand-in).
- `compNeedsRecording` stays true only for what the card cannot play natively
  (no capability, a drawn path, or anything else it already records for).
