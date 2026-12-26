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

## A card on a USB cable

A cable gives a card power and lets it say who it is. Studio controls a card over
Wi-Fi. Every found card says its word and where it was met: "Sky · On Wi-Fi" or "Sky · On USB cable". One
line under the list says what was looked at, for example "1 card on Wi-Fi. USB
cable not checked yet.", so an unchecked cable never reads as an empty one. A
card on a cable stands in the same list,
with one button: "Put it on the Wi-Fi" (`UsbCard.jsx`, `lib/usbCards.js`).

- "Find my card" reads every USB card this browser was already allowed to use. It
  asks nothing. A new one takes one press, "It is on a USB cable", and the
  browser's own list, once.
- The card says which networks it hears. The person picks one and types the
  password. It goes to that card over the cable and is not saved in Studio.
- Nothing is installed or erased, and no project is written. Card software before
  1.2.21 that holds a piece cannot do this; the row then shows the phone steps.
- Once the card answers at its new address with the same card id and card software,
  it becomes an ordinary found card with "Open".
- A card that is plugged in and silent is said to be so, never read as no card.
- A card that has joined a network does not show its own `Lightweaver-XXXX` one.
  An older card in that state is not given the phone steps, which need it.
- It does not matter which card Studio is set to, or that one is connected: "Find
  another card" is on the short home and in Card settings.

Not tried on a real card.

### When the cable does not work at once

- **Studio's own hold gives way** (`lib/usbPortHold.js`). A press ends a quiet
  check, waits for anything else to finish, and closes a port left open with
  nobody on it. A running install is never interrupted. If the page still cannot
  let go, it says so and offers a reload; it never blames another program for that.
- **Another Studio window** is asked over a browser channel. It lets go of a quiet
  check, or keeps an install and is then named. Only when no window answers does
  Studio say that another program may have the cable.
- **A silent card** gets 8 seconds after a press, because opening the cable can
  restart it. On a COM socket (a CH340 bridge) Studio first lets go of the two
  control lines, which are wired to reset and BOOT. Cards answer on that socket
  since card software 1.8.1; an older one plays and stays silent there. A card in
  BOOT mode never answers either. "Set up a new card" reads both.

## Set up a new card

"Set up a new card" stands on the Card page, also while another card is connected
(`components/card/NewCard.jsx`, address `intent=new-card`). It is for a card on the
USB cable that should start empty.

- The connected card stays connected and is never the target. If it is the one on
  the cable, Studio says so before anything restarts.
- Before the erase, Studio shows the card's number and whose card it was.
- The setup record is an inspection, so the design that is open is never sent to
  the new card, also after a reload.
- Once the card is on the Wi-Fi, Studio asks what goes on it: the piece it had,
  another saved piece, or a new one. Nothing is written before that press.
