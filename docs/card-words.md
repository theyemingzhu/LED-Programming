# Element names for Lightweaver cards

Card names answer “which physical controller?” A project like Tree contains the
drawing, wiring and compositions. Changing the project or composition does not
rename the card. Giving a card a name does not rename any project.

## Automatic names

Studio uses the 118 [chemical element names](https://iupac.qmul.ac.uk/AtWt/).
A new card starts with a preferred name derived from its permanent hardware ID.
The same ID suggests the same element over USB and Wi-Fi. When two cards suggest
the same element, Studio assigns a remaining free name. It uses the entire
first set before moving to **Oxygen 2**, **Neon 2**, **Hydrogen 2** and the
rest of round two. Round three begins with **Oxygen 3** and **Neon 3**.
The first cycle is unsuffixed. There is no “Oxygen 1”.

| ID | Card name | Project example |
| --- | --- | --- |
| `lw-40402bad4f7c` | Oxygen | Tree |
| `lw-283e4e8fee68` | Neon | Mandala Test |

The order is frozen in `lightweaver/src/lib/cardElements.js` and
`lightweaver/data/element-names.js`. Keep the seed, round order and existing
assignments stable across upgrades. The number belongs to the name. It does
not represent a project version, group order, USB port or firmware build.

## Names the owner supplied

Studio uses the first nonempty value below.

1. Name read from the card.
2. Local label saved in the browser.
3. Name saved in the account.
4. Automatic element name.

A manually entered element reserves that name, ignoring case. An explicit
“OXYGEN” stays in capitals. It uses one element slot. If two owner names are
the same, the selection controls need a second distinguishing label. Never
change an owner name silently. Saving an explicit name on the card gives other
computers a name to read.

## What travels between computers

Studio remembers automatic assignments in `lw_card_elements_v1` in this browser.
When a batch arrives together, it sorts permanent IDs before resolving equal
suggestions. Reordering the same batch or reloading does not reorder assignments.
An assignment stays reserved when a card is briefly offline. New browser profiles
and computers with different card histories can resolve a collision differently.
Private browsing and blocked storage can lose local assignments when the
session ends. The name alone cannot identify the target for a write.

The previous 256-word table in `cardWords.js` remains intact for compatibility
with existing card software and setup network names. A display change never
changes an SSID, address or the card protocol. Keep the full hardware ID visible
during erase and installation. Always verify the full ID before switching or
writing and recheck the card's current boot after a restart.

## Checks

- The unit tests in `src/lib/cardElements.test.js` exercise all 118 elements,
  duplicate suggestions, numbered rounds, saved labels and blocked storage.
- The browser check in `tests/cards-bar.spec.ts` opens Oxygen 2 and Neon 2
  from a 120-card list across reloads and checks both IDs and zero project writes.
- The checks in `tests/card-control-stability.spec.ts` verify that a late title
  or a change of controller does not move the control under a pointer.
