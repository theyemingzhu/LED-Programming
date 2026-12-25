# The signature collection (pattern bank 4)

43 looks made for light behind carved, laser-cut wood: embers, twinkles,
honeycomb, slow fireworks, growth rings, a rose window. In Studio they are the
**Signature** group on Patterns and the first section of the Swatches panel.

Status: Studio plays them since build 3481. The card plays them itself from card
software 1.9.0. A test build ran nine of them on the bench card (41 lights, no
position table) at its normal 28 frames a second, 37 to 61 microseconds a light,
so a piece of more than about 600 lights may slow down. That is an estimate.

## What is new against banks 2 and 3

Banks 2 and 3 know a light only by its place along the strip. These know where
it sits in the piece, so rings are rings, fire rises from the bottom edge and a
honeycomb has cells. The card reads the places from the position table it
already has for shape patterns (`lightweaver/src/lib/cardShapeMap.js`).

- x and y share one scale, so rings stay round. The engine is told how much of
  the box the piece fills, centers the picture on the piece, and measures "from
  the bottom" from the piece's own edge. Wide and tall pieces both work.
- Without places (an older project on the card, or one straight strip) a light's
  place along the run stands in. The look is simpler and never dark.
- Nothing loops, one thing moves at a time, and the dark end is almost black so
  the cuts keep their edges. Light that adds up past full is scaled back as one
  color, so gold never clips to yellow-green.

## Where things live

- `lightweaver/src/lib/signaturePatterns.js`: the 43 looks, as numbers.
- `lightweaver/src/lib/signatureEngine.js`: the one engine, and what each layer
  kind and number means.
- `lightweaver/src/lib/cardBankPatterns.js`: banks 2, 3 and 4 as one list.

To add or tune a look, edit the table and run
`node --test lightweaver/src/lib/signaturePatterns.test.js`. It checks that each
look is lit, never jumps more than 36 levels in a frame, does not come round
again within a day, and is unlike the others. Once the card side is in:
`node lightweaver/scripts/generate-signature-bank-table.mjs` writes the card's
copy, and `node firmware/lightweaver-controller/tests/signature-bank-parity.mjs`
compares the two light by light.

## Which card gets what

| Card reports `patternBank` | What it is sent |
| --- | --- |
| 4 | the look itself, with the position table |
| 3 | `near`, the closest bank 2 or 3 pattern |
| 2 | `near` if that is a bank 2 pattern, else `fallback` |
| none | `fallback`, one of the first thirty patterns |

While a card is connected, Studio previews what that card will really play. The
position table goes with a project only when the card reports 4 and the project
uses one of these looks (`shapePatternNative.js`). The phone player cannot send
the table, so it loads the looks without it.
