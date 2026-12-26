# Finding a card

How "Find my card" works, and what it may never do.

**One screen.** The search, its progress and its result stay in the "Connect to
your card" box on Card Home (`v3/useFindCard.js`, `components/card/FindCardPanel.jsx`).
It never opens a window by itself. After 40 seconds without an answer it says
what to check, and keeps looking.

**By id, not by address.** A card's id is made from its chip's own number, so it
stays the same after a wipe, a new Wi-Fi or a new address. The search asks the
known addresses first, then the name made from the id, then every address on the
Wi-Fi (`lib/cardFind.js`, `lib/cardFindById.js`). A different card is never
taken for the right one.

**Every card that answers is offered** by piece name and picture, never by a
number (`components/card/FoundCard.jsx`):

- Open the piece on it.
- Put another saved piece on it. One press names both, and is the only press
  that writes. Studio first makes sure it has a copy of what is on the card.
- Create a new piece. The card keeps its piece until the new one is saved to it.

**A wiped card** is recognised from what the account and this browser remember
(`lib/cardMemory.js`). "Put Tree back" and "Choose another piece" have equal
weight. The memory is a suggestion: any piece can go on any card.

**Opening a design** looks for its card quietly (`v3/DesignCard.jsx`), only when
no card is connected and the browser already has permission. A person's own
press always goes first.

**When a second window is needed.** Safari, iPhones and iPads do not let a
website ask a card on the Wi-Fi anything, and any browser refuses when Local
network access is set to Block. There Studio offers a button for the card's own
page, or for opening the card in this tab. Where the browser can check first,
the window opens only once something answers at that address.

Tests: `tests/find-card-one-screen.spec.ts` (Real-timing practice card). Set
`LW_FIND_SHOTS=<folder>` to save pictures of each screen.

## When a card's own page does open in a window

Some routes still open the card's page after a press: "Open card page" in
Patterns, first Wi-Fi setup, and a saved link. Where the browser lets Studio ask
the card (`canAskCardFirst`), that window first shows Studio's own dark page
(`public/card-wait.html`). `sendCardWindow` moves it once the card answers, and
never before, so a dead address is never loaded and nothing flips back and forth.
Every navigation of a card window goes through `sendCardWindow`.

What this cannot cover: Safari, iPhone and iPad, and a browser where Local
network access is not allowed. There Studio cannot ask, so the window goes
straight to the card, as before.

The strip with the address and "Not secure" is drawn by the browser on every
page outside Studio, also in the installed app. Studio cannot recolor or remove
it; staying in Studio is the only way not to see it.

## The first card found is not the wanted one

"Look for another card" stands under a found card at once. It lists every card
on the Wi-Fi and keeps the ones already found. It connects to nothing by itself.
