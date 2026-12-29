# From a blank card to a piece playing

2026-12-26. Public Studio 3511 installed a test project on a real card
after USB and Wi-Fi recovery. The first attempts failed. The revised
flow is a local candidate with practice-card coverage.

See [Who has control and what plays](control-and-play-order.md). Verify
the exact new boot, installed software and actual empty state before
choosing what to put back. A historic association cannot prove the
linked project is a complete backup. Do not confirm a light check on
behalf of someone who has not seen the physical installation.

A maker plugs in a card, picks the piece it will play and presses once. Studio does the
rest, and then asks the one thing it cannot see: do the lights look right? The next card
starts at the pictures with the Wi-Fi already filled in.

## Who gets it

- Signed-in owners and workers with at least one saved project, on the install screen
  (`#screen=flash&mode=install`), from a new card or from "Set up a new card".
- "Install without a saved piece" opens the ordinary steps, unchanged. Someone who is not
  signed in, or has no saved project, only sees those.

## Coming from another screen

If Studio has already verified an empty card on Wi-Fi, Layout and Patterns
name it in the setup action, such as "Set up Spirit". This opens the Card
page to review the project. The worker must press Save to send it. If the
layout has no lights, Studio asks the worker to add them first.

During a planned restart after the first save, "Checking the save" means
Studio is still reading the project back on that card. It checks for up
to 45 seconds. Keep the page open. A failed connection or a check that
runs out of time brings the ordinary recovery controls back. Recheck the
installed project before trying another save.

Studio uses the verified reply to name the newly installed project on
the selected card. After a new install it also tries to save a separate
offline copy on that card. It checks the card ID, boot, installed version
and empty project store before writing. A check of a previous installation
is read-only. A failed backup does not repeat the playback installation.

This copy contains the layout, wiring and looks. It leaves out the artwork
and embedded files. Keep the full project in Studio and export an independent
copy before erasing a controller. “Saved online” tells you about the account
copy. It cannot verify that the offline layout is readable.

Finding a card (`docs/finding-a-card.md`) and this setup are one path. The pictures are the
same component (`components/card/PiecePicker.jsx`), and a choice that was already made is
not asked again. It travels in the address, which stays the only record of the screen:
`#screen=flash&mode=install&card=<card id>&piece=<project id>` (`lib/studioRoute.js`,
`pieceSetupHash`).

| The card | What happens |
| --- | --- |
| Runs Lightweaver and answers on Wi-Fi | Stays with the found-card panel: "Put another piece on this card" loads it over Wi-Fi. This setup is not used. |
| Empty, on the cable, and Studio remembers its piece | "Put Tree back" opens the pictures with Tree picked. "Choose another piece" (`piece=another`) opens them with nothing picked. Both buttons weigh the same. |
| Empty, on the cable, and unknown | "Choose a piece" opens the pictures. |

- With only `card=`, the piece that card last held (`lib/cardMemory.js`) is picked. It is a
  suggestion: any piece can go on any card.
- One press is still needed, "Install Tree on this card". Nothing writes before it.
- Putting a piece back on its own card never asks "taking over or a second one". If the
  cable turns out to hold a different card, nothing is written and the question is asked.
- The address drops `card` and `piece` when the setup starts, so the next card starts with
  nothing picked.
- The setup reaches the card from this page and opens no window by itself. Only the button
  for the card's own setup page, shown when USB stops answering, opens one.

## The one press

"Install Tree on this card" is the owner's go-ahead for three things: put the card
software on, write the picked project to the card, and add the card to the pieces. It
counts only for this card, in this setup. Every other way to a blank card still asks
before it writes (THINKING.md, 2026-08-31).

- **Erase tick.** Skipped only when the card was read and its start area is empty
  (`hasErasedBootArea`). Any other card waits for the tick.
- **A card that is another piece** stops before anything is erased, with a sentence.
- **Lightweaver software already on a card with no project** is kept. That card goes
  straight to Wi-Fi.
- **Wiring.** Every strip must be on a pin and the wiring must compile. If not, Studio
  does not load by itself: it says why and opens the ordinary light check.

## If the project is already on another card

One question before the install: "Is this card taking over for Tree, or is it a second Tree?"

- **Taking over**: the piece keeps its name, place and order, and gets the new card. Only
  an owner may answer this. A worker may only add pieces (THINKING.md, 2026-12-16).
- **A second one**: the project is copied as "Tree 2" and the copy is installed. The copy
  is made after the install press, not on the answer.

## The list, and what each line waits for

| Line | Done when |
| --- | --- |
| Card software installed | The card, asked over the cable, names the exact release that was written |
| Joined (network) | The card reports over the cable that it has an address on that network |
| Loaded (name) | The card reports back exactly the project that was sent, over Wi-Fi |
| Lights on | The card reports it is ready and is sending light. It cannot know that a strip is broken |
| Saved in your pieces | The library answered that the piece is saved |

Each row distinguishes waiting, work in progress, a pause and a confirmed result.
After writing the last byte, Studio still needs a reply from the installed software.
After a USB join, Card settings can say **USB checked during setup** for this card.
That describes an earlier check. A new cable check takes precedence.

After registration, Studio can restore the artwork's remembered look and level.
A saved composition may differ from what the artwork is playing. For example, the
Mandala Test project can keep Ripple while the Mandala artwork resumes Fire.
The setup result names the artwork separately when its name differs from the
project. A confirmed restore offers **Start fresh instead**. See [Owner looks](owner-looks.md).

Studio checks the same card, boot, project revision and fingerprint before restoring.
It can repeat discovery while waiting for the card. Once it attempts a playback
command, an uncertain reply stops the sequence. The screen says that Studio could
not confirm the remembered look. Check the card's live look before trying a new
choice. An uncertain playback reply never calls for a second install.

Before loading, Studio checks the card ID, software version, build and Wi-Fi
address. A pending join must match the startup and join number seen during
this USB attempt. Studio sends one confirmation (`/api/wifi/handoff-ack`) and
reads the settled status. A recovery network alone cannot complete this step.

If a line fails, the list stops there with a plain sentence. "Try again" goes on from that
line. If a different project appeared, Studio stops. After the save, the
light check can show test colors without sending the project again. Studio
checks the installed piece before accepting the result. "Finish by hand" opens
the ordinary steps for the same card.

## Wi-Fi for the page

After a card has joined, the network name and password stay in this open page, so the next
card needs no typing. They are never written to browser storage, a cookie, the address,
a log or the website (`src/lib/pieceSetup.js`, proven in `src/lib/pieceSetup.test.js`).

- The tick "Use this for the next card too, until I close this page" is on by default.
  Turning it off forgets both at once.
- Closing or reloading the page forgets them. So does another person signing in.
- A failed join is not kept.

## Where the piece goes

The last place used on this page for the same Wi-Fi. Else a place already named like the
Wi-Fi. Else a new place named after it. Names can be changed later in Artworks and places.

With two or more pieces from this page in one place, "Play them together" opens All
together for that place (`docs/place-set.md`). Pieces are in the order they were added. If
the place already keeps a list of linked pieces, the new ones are added at its end.

## What to walk on real cards

1. Two blank cards, one after the other, on real Wi-Fi. The second needs no typing.
2. The time from the join to "Lights on". Studio waits up to 45 seconds for the card.
3. A wrong password, then the right one.
4. Unplug the strip: "Lights on" still shows, and "Something is off" opens the light check.
5. "Taking over" with a replaced card, then All together with the old order.
