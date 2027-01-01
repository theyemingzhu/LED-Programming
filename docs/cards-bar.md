# The cards on the bottom bar

See [Who has control and what plays](control-and-play-order.md) for the
two decisions after choosing a tab. The pencil identifies the intended
editing target. It does not establish ownership or a successful save.
While a verified empty board is selected the header says "for Spirit".
It can say "on Spirit" after the installed project is verified.

The label beside the tabs opens the control list. This is the place to
name the window, work on a draft, take control or release control. A
small screen shows the sliders icon. A different computer can still send
commands on firmware without the controller capability.

How Studio shows which piece is being edited, and how to switch, when several
cards are on.

**A card and a layout are two things.** A card is the hardware on the wall. A
layout is what is drawn in Studio and saved in the account. One layout can move
to another card, so a card keeps its own name whatever it plays: one simple word
from its number ("Sky", docs/card-words.md), or the name the owner gives. The
tabs stand in the order this browser met the cards (`lib/cardNumbers.js`).

**On the first visit**, a signed-in worker or owner can choose a piece under
"Available on Wi-Fi". For example, "Open Mandala on Spirit" appears when
Spirit has answered and its installed project matches the saved account copy.
A card still joining the network stays out of this list. No card is chosen
until someone presses a button. That press checks the card again, just like
its tab. "Find another card" keeps cable setup within reach. Cancelling
USB returns to the available pieces. Individual settings and the reset
review stay out of this choice. "Not now" returns to the ordinary start
screen and leaves the cards alone.

**Each card has one tab** (`components/card/CardTabs.jsx`, worked out in
`lib/cardTabs.js`):

- The bright brown tab with the pencil is the card that holds the layout being
  edited.
- The dot is green when the card answers, gray when it does not, red when it
  has a problem. The words are on hover and for screen readers.
- A small arrow mark ("Update ready" on mouse-over) shows only when that card needs one. Its menu has the numbers.
- A press on the connected card's tab opens its menu when its layout is the open one, and goes back to that layout when it is not and Studio has a copy of it.
- The + ("Add new") offers "Connect a new card" and "New layout". Neither touches a card; a new layout stays open although a card with a piece is connected (`keepOpenProjectOnCard`).
- "Following" is amber after the active preview delivers a frame to this
  card. Opening a comp or starting a stream cannot turn it on. The label
  clears while delivery is interrupted, another tool owns the output or
  a different card is opening. A green dot can remain while preview
  delivery reconnects.

**One press on another tab switches to it,** like a tab in a browser. Studio
saves the open layout, opens the card's own layout and connects that card.
While the design opens, Studio pauses live commands. It checks the card ID,
boot, project ID, Wi-Fi state and available revision evidence again before
the new design can take over. A card still joining Wi-Fi cannot take over.
"Check again" verifies it without selecting it or confirming the join on
another window's behalf. The online project read has a 20-second limit. A late reply
cannot change the open design. If the switch fails, the old controls resume
only after a fresh check of the original card and installed project. Otherwise
Studio disconnects and keeps the open work. A card that does not answer or
holds nothing opens its menu.

A search started when a design opens may still be waiting for permission
or for a reply five seconds later. A manual switch, hardware operation,
save check or restart cancels it. This includes a change made in another
window. Studio checks the selected identity again before connecting.
The temporary loss of a connection during a restart leaves the selected
card in charge.

**Opening an artwork** checks its card again after reading its saved file.
An older place may show "Uses Tree" under Mandala because both pieces
were assigned the same project. If Spirit holds something else or is
blank, Studio explains the conflict. This check also applies to a worker
opening the checklist and to a published version opened in Card settings.
An owner can correct the assignment or use the card menu to share a
project deliberately. When both cards hold that project, each tab keeps
its own target. An earlier installation cannot take the controls from a
connected blank replacement during a background search.

While a remembered card is offline, opening an independent drawing for
editing keeps that drawing open if the same card reconnects during the
read. Studio checks the full document for a card binding and checks whether
another piece uses that file. An unassigned copy of a project that belongs
to another card still needs a deliberate card choice. Cancelling releases
the temporary hold on opening the remembered card's project.

**When replacing a card**, assigning it to the piece and putting a design
on it are separate actions. Studio uses the new assignment returned by
the library. If the next list fails, or an older list arrives late, the
replacement keeps its place. "Version 1 ready" means the library can send
that version. The row only shows it as installed once the version has been
confirmed on the new card.

**The menu** (`components/card/CardTabMenu.jsx`) opens from the edited tab, from
the small arrow on the other tabs, or with a right-click:

- "Put Mandala on this card" says what will change and waits for a second
  press. The layout that was there stays saved. When its lights are wired
  differently, the card then asks for its light check, as with any save.
- Rename, update, check the lights, blink, flash and Wi-Fi.

After a successful install, Studio can finish saving the layout to the
card while the worker is choosing another piece. The second confirmation
waits for a pending copy. A change to the stored version is accepted only
when this window read back its own new copy for that same connection,
boot and installed design. A different version or an unconfirmed copy
stops the replacement. The worker can check the card again before deciding.

The installation keeps both the fingerprint of the project as edited and
the fingerprint of the configuration sent to the controller. For example,
a saved timeline can list Fire first but start on Aurora. Moving Aurora
to the front for playback leaves the original Studio timeline intact.

**Playing an installed pattern** pauses the matching editor preview and its
pending automatic save. The open draft stays available. A new edit can start
following again. If the preview must stop, Studio waits for the stop and
checks the same card, boot and project before sending the pattern. A Wiring
test keeps control until the worker ends it. A lost reply calls for a read
of the result before another change. Refreshing the controls is read-only.

**The save button names its card** when there is more than one ("Save to
Sky"). Layout on a phone, tablet or desktop and Patterns use the same
target check. This includes the tablet icon's accessible name and tooltip.
If the controls are elsewhere, Studio reconnects the edited card first.
Changing the drawing during that wait cancels the save. If the destination
plays another layout, Studio asks first in the same menu.

**One link at a time.** Studio still holds one card connection, one write
authority and one live stream. The other tabs are read about every 30 seconds
while the page is visible, and only when the browser already has permission to
reach the Wi-Fi (`v3/CardTabsContext.jsx`). A read never asks for permission.

On startup, Wi-Fi can return on one piece before the other. If a known card
with a saved project gives no response at any of its addresses both before
and just after the selected card reconnects, Studio checks that card once
more after four seconds. The check updates the tab only. It cannot replay
an earlier press, take control or save a project. The usual schedule continues.

During the planned restart of a save, the active check stays on the verified
address while the save holds it. Another piece at an old address cannot
answer on its behalf. A different card at the selected address still stops
the operation.

**Linked pieces** (docs/place-set.md) stand in one frame with a link icon.
**One row, always:** tabs that do not fit wait behind "5 more". On a phone the
tabs are in the line under the top bar and the menu comes up from below.
When only one tab fits, the connected card keeps its controls in sight.
If two cards have the same nickname, each tab and the More list put its
distinctive word first. The header and save button use that short word.
The replacement warning names both the word and the nickname. Rename
edits only the nickname.

A signed-in customer has no bar. No card known yet shows "Connect a card".

Tests: `tests/cards-bar.spec.ts` (two practice cards). Set
`LW_CARDS_BAR_SHOTS=<folder>` to save pictures of each state.
