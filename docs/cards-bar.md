# The cards on the bottom bar

How Studio shows which piece is being edited, and how to switch, when several
cards are on.

**A card and a layout are two things.** A card is the hardware on the wall. A
layout is what is drawn in Studio and saved in the account. One layout can move
to another card, so a card keeps its own name whatever it plays: one simple word
from its number ("Sky", docs/card-words.md), or the name the owner gives. The
tabs stand in the order this browser met the cards (`lib/cardNumbers.js`).

**Each card has one tab** (`components/card/CardTabs.jsx`, worked out in
`lib/cardTabs.js`):

- The bright brown tab with the pencil is the card that holds the layout being
  edited.
- The dot is green when the card answers, gray when it does not, red when it
  has a problem. The words are on hover and for screen readers.
- A small arrow mark ("Update ready" on mouse-over) shows only when that card needs one. Its menu has the numbers.
- A press on the connected card's tab opens its menu when its layout is the open one, and goes back to that layout when it is not and Studio has a copy of it.
- The + ("Add new") offers "Connect a new card" and "New layout". Neither touches a card; a new layout stays open although a card with a piece is connected (`keepOpenProjectOnCard`).
- "Following" is amber and shows only while the card follows the screen. The tab only
  reports it; the menu has no switch for it.

**One press on another tab switches to it,** like a tab in a browser. Studio
saves the open layout, opens the card's own layout and connects that card.
Nothing is written to either card. If it cannot, the card's menu opens and says
why. A card that does not answer, or holds nothing, has nothing to switch to, so
its tab opens the menu.

**The menu** (`components/card/CardTabMenu.jsx`) opens from the edited tab, from
the small arrow on the other tabs, or with a right-click:

- "Put Mandala on this card" says what will change and waits for a second
  press. The layout that was there stays saved. When its lights are wired
  differently, the card then asks for its light check, as with any save.
- Rename, update, check the lights, blink, flash and Wi-Fi.

**The save button names its card** when there is more than one ("Save to
Sky"). If that card plays another layout, it asks first in the same menu.

**One link at a time.** Studio still holds one card connection, one write
authority and one live stream. The other tabs are read about every 30 seconds
while the page is visible, and only when the browser already has permission to
reach the Wi-Fi (`v3/CardTabsContext.jsx`). A read never asks for permission.

**Linked pieces** (docs/place-set.md) stand in one frame with a link icon.
**One row, always:** tabs that do not fit wait behind "5 more". On a phone the
tabs are in the line under the top bar and the menu comes up from below.

A signed-in customer has no bar. No card known yet shows "Connect a card".

Tests: `tests/cards-bar.spec.ts` (two practice cards). Set
`LW_CARDS_BAR_SHOTS=<folder>` to save pictures of each state.
