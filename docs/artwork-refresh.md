# Refresh on connect (stage 2 contract)

How a new version reaches an artwork that is far from its author. Decided by
Adrian on 2026-12-12. This replaces the card check-in draft, which is withdrawn.
Companion to `docs/remote-artworks.md`. Nothing in this document is built yet
except where it says "exists".

## The rule

**The card never contacts the internet.** Not on a timer, not on one lasting
connection, not at start-up. A piece in someone's home makes no traffic of its
own on their network. Adrian: "I want to be respectful to the customers. This
is why I don't want to set something up where my art piece is polling the house
again and again. I think the manual refresh through the app when they connect
to the art piece makes sense."

Everything that crosses the internet is done by the app (Studio or the player),
in a browser a person opened, while it is connected to the piece.

What follows from the rule, stated plainly:

- A change made far away arrives the next time someone opens the app on the
  piece's Wi-Fi. Until then the piece plays what it has.
- With nobody there, nothing changes. A computer left on site that the owner
  remotes into is the only way to act alone from afar, and it is optional.

## 1. Refresh

1. The app connects to the piece on the local network (exists).
2. The app asks the website whether the artwork for this card has a version
   newer than the one recorded as installed (exists for a signed-in account:
   `GET /api/library/artworks`, the "New version" row on Card Home).
3. The person presses **Load version N**. The app reads the version from the
   website and writes it through the normal Save to card path, then reports it
   installed (exists).

To build:

- **A manual "Check for a new version"** on Card Home and in the player, so the
  answer never depends on when the list was last read. It asks the website
  once, on the press.
- **The same for card software.** The existing "Card update ready" box already
  works this way: the app compares the card's build with the signed release and
  the person presses Update. Keep it; add it to the same check so one press
  answers both "is there a new version" and "is there a card update".
- **The player (`light.mandalacodes.com`) with no sign-in.** Owners of a piece
  use the player, not Studio, and have no account. The artwork's installation
  link carries a read-only artwork token (hash stored on the website, revocable,
  one artwork only). With it the player may read `published` and post `report`
  for that artwork and nothing else. One button: "Update my piece". Needs the
  player's origin to be allowed to write a project to the card, which today
  only Studio's origin is; that is a card software change and a signed release.
- **Never automatic.** The app offers; a person presses. A piece does not
  change in front of its owner because they opened a page.

## 2. All three together, on the local network

A place is a group (see `docs/remote-artworks.md`, section 6). With no cloud
path, group control runs from one app session on the same Wi-Fi as the cards.

- **One page, several cards.** The app holds a connection to every card of the
  place at once. Today it holds one; this is the main piece of work.
- **Place controls.** Look, brightness, play and pause for the whole place, and
  scenes (one look per artwork). The app sends each card its instruction
  together.
- **Same moment.** First version: the app sends to all cards in parallel and
  they switch within the spread of three local requests (to be measured;
  expected well under a quarter of a second). No card change.
- **In step afterwards (linked) and the ripple.** These need the cards to agree
  on time. With no internet on the card, the time comes from the app: each
  instruction may carry `nowMs` (the app's clock) and `startAtMs`; the card
  keeps the offset from its own uptime clock and starts at the right instant.
  A linked playlist is an anchor (`anchorMs` plus entries) that each card
  follows by itself until told otherwise. This is a card software change and is
  not in the first version. `artworks.position` is already stored so a ripple
  can use it.
- Cards drift apart slowly without a time source (crystal accuracy, seconds per
  day). Linked playback is re-aligned whenever the app connects. Cards keeping
  each other in step over the local network only is a later option and still
  makes no internet traffic.

## 3. What was considered and not taken

- **A check every 30 seconds** and **one lasting connection from the card**
  (both give control from afar with nobody there). Not taken: a piece in a
  home should not make background traffic. Do not re-propose either unless
  Adrian asks for control with nobody on site and accepts that trade.
- **A hub device on site** that relays presses. Not taken for now; it would
  keep the card offline, so it does not break the rule and can be revisited.
