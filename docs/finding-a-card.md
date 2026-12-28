# Finding a card

How "Find my card" works, and what it may never do.

Discovery is read-only. A USB port grant and permission to reach the local
network in Chrome are separate. If a verified USB hello gave a station
address, a delayed Wi-Fi reply can offer **Try Wi-Fi again**. The same
tab can remember that address and the boot for five minutes without any
password. The shortcut cannot reopen the cable or silently accept another
chip or a new boot. See [Who has control and what plays](control-and-play-order.md)
for the handoff to an editor or a group.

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

An artwork assigned to an empty replacement can open its saved project in
Studio. Opening the project is read-only. Check that the current card ID,
boot and empty state still match before applying that document. A missing
address in an old record must not invalidate a live, verified connection.
The first save still needs its own press and checks.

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

In Connect Lightweaver, a worker who knows the local address can use
"Check address" straight away. The reply names the card and shows its
full ID. A failed check or a different card at the same address removes
that route from the earlier card. Other confirmed addresses remain
available in this panel. "Connect" checks the chosen card again before
moving the controls. If an automatic search fails, "Enter a known card IP"
also offers an explicit check. Neither check pairs a card on its own.

## A card on a USB cable

A cable gives a card power and lets it say who it is. Studio controls a card over
Wi-Fi. Every found card says its word and where it was met: "Sky · On Wi-Fi" or "Sky · On USB cable". One
line under the list says what was looked at, for example "1 card on Wi-Fi. USB
cable not checked yet.", so an unchecked cable never reads as an empty one. A
card on a cable stands in the same list,
with one button: "Put it on the Wi-Fi" (`UsbCard.jsx`, `lib/usbCards.js`).

- "Find my card" reads every USB card this browser was already allowed to use.
  "It is on a USB cable" opens the browser's list once. With a cable result
  on screen, "Choose another USB cable" can add a grant for the next device.
  A new search checks both grants.
- The card says which networks it hears. The person picks one and types the
  password. It goes to that card over the cable and is not saved in Studio.
- The selected row keeps the cable until Back or the end of the Wi-Fi
  check. Other searches and devices cannot interrupt a join. After a reload,
  a card that is still joining stays out of the Wi-Fi total. A passive search
  cannot confirm an outstanding join from another window.
- Nothing is installed or erased, and no project is written. Card software before
  1.2.21 that holds a piece cannot do this; the row then shows the phone steps.
- A new USB check replaces the earlier cable result. Seeing the same controller
  over Wi-Fi and USB counts once. Canceling the chooser or getting no answer
  keeps the Wi-Fi result separate.
- Studio checks the address, card ID, running software and current startup
  before confirming a pending Wi-Fi join. The join number must match the
  attempt seen over USB. Only a settled network connection offers "Open".
  A conflict calls for a fresh check without resending the Wi-Fi details.
- Only a port that opened can give a silent-card result. A failed port
  list, denied permission, a busy port or a stalled open gets separate help.
  If reading stops or a matching reply cannot verify the card, keep the
  existing pairing and offer a fresh check. Do not suggest inspecting a
  silent card. Wait within the same deadline for a complete reply before
  rejecting an incomplete one. Never show the worker raw serial data.
  A USB problem leaves the Wi-Fi results and other working cables available.
- A card that has joined a network does not show its own `Lightweaver-XXXX` one.
  An older card in that state is not given the phone steps, which need it.
- It does not matter which card Studio is set to, or that one is connected: "Find
  another card" is on the short home and in Card settings.

The USB handoff changes still need a full test on hardware.

### When the cable does not work at once

- **Check the port first.** A background check reads only granted ports.
  The worker can ask to choose a cable explicitly. When Windows is still
  opening one, Studio waits for a late handle to close before using it again.
  An unopened port gives no evidence about the firmware or project on a card.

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
- Before erasing, Studio shows the card ID. A chip reply can identify the
  hardware even when the running software did not answer. A manual artwork
  link or matching name alone cannot establish a backup. The project ID
  reported on USB takes precedence over history. A partial copy needs an
  explicit warning about the missing artwork.
- The erase choice expires when the selected card changes. Recheck the live
  target after preparing the recovery record and reading the firmware file.
- The setup record is an inspection, so the design that is open is never sent to
  the new card, also after a reload.
- Once the card is on the Wi-Fi, Studio asks what goes on it: the piece it had,
  another saved piece, or a new one. Nothing is written before that press.
