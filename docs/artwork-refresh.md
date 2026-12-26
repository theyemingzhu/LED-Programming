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
- **The player (`light.mandalacodes.com`) with no sign-in.** Built as "The
  private link", below.
- **Never automatic.** The app offers; a person presses. A piece does not
  change in front of its owner because they opened a page.

### The private link

An owner who has no account loads a new version from the phone player with a
private link the maker gives them. Built; the website half ships now, the card
half is parked.

- **The link.** The maker makes it in Studio, on the artwork's editor ("Private
  link for the phone"). Shown once, copied once. Making a new one turns the
  old one off, and so does "Turn off". The token is 32 random bytes in base64url
  (43 characters); only its SHA-256 is stored (`artwork_links`, migration
  `0014`). One live link per artwork.
- **Where the token lives.** In the link's fragment: `https://light.mandalacodes.com/#link=<token>`
  or, with the card's address, `#host=...&cardId=...&name=...&link=<token>`. A
  fragment never reaches a server. A new link that knows the card's address opens
  the piece's own page first (docs/owner-looks.md, "Before signing in"), and its
  "More controls" opens the player with the same link. The player sends the token to the website
  only in an `Authorization: Bearer` header, never in a query string or a path.
- **Routes on the website (public, in `_routes.json`).** `GET /api/piece/version`
  (name, published and installed version), `GET /api/piece/project` (the
  published version's project) and `POST /api/piece/report` (`{revision,
  firmwareVersion, buildNumber}`). An unknown, malformed or turned-off token
  answers the same 404 sentence. Nothing sent yet answers 409 `nothing_published`.
  CORS allows exactly `https://light.mandalacodes.com` (plus local dev origins),
  `Authorization, Content-Type`, no credentials, no-store. The owner routes are
  `GET/POST/DELETE /api/library/artworks/:id/link`.
- **The player.** "Check for a new version" is one request after a press. It
  says "This piece has the newest version." or "Version N is ready." with
  "Update my piece". The update fetches the project, writes it with the same
  pure functions Studio's "Load version N" uses (`src/client/clientProjectLoad.js`,
  loaded only on that press), waits for the card to restart and read back the
  same version, then reports it. Never automatic.
- **The gate.** The player writes only to a card that reports the capability
  `clientProjectLoad`. Any other card gets "A new version is ready. This piece
  needs a card update first. The maker can do that from Studio." and no write is
  attempted.
- **What the player refuses, and says so.** A version that changes the wiring
  (the card would only stage it for a light check, which needs someone at the
  lights), a version with recordings, a version of a different project, and one
  that does not fit the card. The maker loads those from Studio.
- **Parked, not shipped.** Firmware change in `firmware-queue/patches/client-project-load.patch`:
  the client origin may `POST /api/config` (HTTP, with its preflight, and the
  card page's `config` message; the client's own reboot request is ignored, the
  card's `requiresReboot` decides), and the card reports `clientProjectLoad`.
  Test: `firmware/lightweaver-controller/tests/client-project-load.mjs`, in the
  patch. It lands with the next signed card release.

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

- **Where a piece is.** The panel tries, for each piece, the card Studio is
  connected to, then the signed-in account's own known cards, then where the
  library last saw that artwork's card (`cardHostname`, `cardAddress`). The last
  one is what lets a customer, or a new phone, whose account never met the card
  find it. It is filled only by the seen-report that already happens after a
  person connected or pressed (Studio's report, and the player's report after
  "Update my piece"), never by the card and never on a timer. Only a `.local`
  name or a private home-network address is stored, and both are cleared when
  the artwork's card changes. The public `/api/piece/version` never returns them.

### Scenes

A scene is a named snapshot of a place: for each piece, the look it plays, its
brightness, and whether it plays. One press recalls it on every piece.

On screen a scene is called a **mood** ("Save as mood"). "Scene" is a rejected
word for a look in `docs/journeys/GLOSSARY.md`, so the screen never says it;
code, routes and this document keep the name scene for the record.

- **Stored once per place, in the library.** Table `place_scenes` (migration
  0013): `id`, `place_id`, `name`, `payload` (JSON), `created_by`, `created_at`,
  `updated_at`. Up to 24 scenes per place (`too_many_scenes`). The name is 1 to
  60 characters, trimmed, no control characters, unique in the place whatever
  the letter case (`scene_name_in_use`). Rows are removed with their place.
- **Payload**, checked strictly by the server, under 8 KB:
  `{ version: 1, pieces: [{ artworkId, lookId, lookName, brightness }], playing }`.
  1 to 32 pieces, each an artwork of this place, each once. `lookId` and
  `lookName` null mean leave the look alone; `brightness` is 0 to 1 or null to
  leave it alone; `playing` is true, false, or null to leave it alone.
- **Routes**, under `/api/library`: `GET /places/:id/scenes` for anyone who can
  see the place (an invisible place answers 404). A customer receives only the
  pieces they can see, and a scene with none left is not listed.
  `POST /places/:id/scenes`, `PUT /places/:id/scenes/:sceneId` and
  `DELETE /places/:id/scenes/:sceneId` are for owner and worker only; a
  customer gets the same 403 as on the other owner-only artwork routes.
- **Saving** takes what the panel holds now: only the pieces that were reached,
  each with its current look (id and name) and brightness. `playing` is true or
  false only when every reached piece agrees, otherwise null. Saving under a
  name that exists offers Replace.
- **Recall** is a round of ordinary writes, sent because a person pressed the
  scene. Each piece gets its own writes in order: look, then brightness (never
  above that card's own ceiling), then play or pause. The look is matched by
  name first, then by id. Pieces run in parallel; a piece that fails stops only
  its own remaining writes. The panel then says one sentence, for example
  "Evening is on all 3 pieces." or "Evening is on 1 of 3 pieces. Tree was not
  reached. Lotus does not have the look Ocean."
- **No timers.** Scenes are read once when the panel opens and again after a
  save or remove. Nothing on a card or the website runs on a timer, and a card
  never contacts the internet.

## 3. What was considered and not taken

- **A check every 30 seconds** and **one lasting connection from the card**
  (both give control from afar with nobody there). Not taken: a piece in a
  home should not make background traffic. Do not re-propose either unless
  Adrian asks for control with nobody on site and accepts that trade.
- **A hub device on site** that relays presses. Not taken for now; it would
  keep the card offline, so it does not break the rule and can be revisited.

## 4. Ripple

The All together panel has one small "Ripple" button under "More", shown when All is chosen. Off
(the default), changes arrive all at once. On, a second line shows the piece the
ripple starts from and "Send a glow". With a ripple, a look change, play or
pause, and a mood all reach the start piece first, then the pieces next to it,
then the next ring out, in the order of the place. The start piece is the middle
one unless the person picks another. The wait is 600 ms a step (200 to 2000
allowed). It shows only when two or more pieces are reachable. The choice lives
in the open panel and is not saved.

- **Ordinary writes, spaced by the app.** Each piece gets the same write it
  gets "all at once" (`/api/control`, bound to its card, brightness under its
  own ceiling). Only the time they leave this page differs. No card change, no
  new capability, works on today's cards. Code: `lightweaver/src/lib/placeRipple.js`.
- **Nothing on a timer.** The waits belong to one press. When the last ring is
  sent, nothing is left scheduled. A piece that was not found gets no request;
  a card that fails does not stop the rest; the usual sentence reports it.
- **Brightness stays all at once**, because the slider is dragged.
- **Send a glow** (ripple mode only). Each piece, in ripple order, dips to 35
  percent of its own current brightness and returns to exactly the value it had
  about half a second later, always trying to put it back, also if the dip did
  not get through. A piece that is too dim to dip, or whose brightness is
  unknown, is left alone. This is safe on today's cards because a brightness
  sent to `/api/control` changes the running state only and is not written to
  flash (`firmware/lightweaver-controller/src/main.cpp` `runtimeSetBrightnessZ`,
  and `LightweaverWeb.cpp` `handleControlPost`; `persistLiveLookRecord` has no
  caller). A card that restarts mid-glow comes back at its saved brightness.

## 5. Finding pieces again

A home router can give a card a new address, and on many phones the card's
`.local` name does not resolve. The place panel then reads "not found on this
network" and the person is stuck, with nothing they could type. So the panel
has one small button, **Search this Wi-Fi**.

- **On a press only.** It shows when the panel has finished looking and at
  least one piece was not found. It is hidden while looking, sending or
  searching, when every piece is found, and on a browser that cannot reach the
  local network directly (Safari and every browser on an iPhone or iPad, where
  Studio's card search cannot work either). Nothing starts it, and nothing
  repeats.
- **What it does.** One run of Studio's card search with the sweep on
  (`searchPickerCards`, `src/lib/cardPicker.js`). It reads `GET /api/status`
  from the known hosts (the account's, the library's last-seen addresses, this
  browser's, `lightweaver.local`) and then from the other addresses of the same
  home network, up to 254, 16 at a time, 900 ms each, only when the browser has
  allowed local network access. It reads only. It does not pair, connect or
  activate a card link, and it writes nothing to any card.
- **Matched by exact card id.** A card that answers is kept only when its id is
  the id of a piece of this place that was not found. Every other card on the
  Wi-Fi is dropped at once: not shown, not written to. Each kept card is then
  read through the same path as always (`findPiece`: status, looks and zones),
  and a card that reports another id there is refused. Then the sentence:
  "All 3 pieces were found.", or "Found Rings. Lotus was still not found. Check
  that it is switched on and on this Wi-Fi.", or, when nothing at all was found,
  the same sentences as the first look.
- **What is remembered, and where.** In the open panel, the host each piece was
  found at is tried first for Look again, sends, ripple, glow and moods; it goes
  when the panel closes. In the library, the person's browser reports where a
  newly found piece was seen (`POST /api/library/artworks/:id/report`, `hostname`
  or `address`, the same report Studio already makes). Any signed-in person who
  can see the artwork may make it, owner, worker or customer (a customer with
  access, or a keeper). Only a `.local` name or a private home address is sent,
  never `lightweaver.local` or `192.168.4.1`, and a failure is silent. The next
  person on that Wi-Fi then finds the piece at once, with no search.
- **Nothing on the card side.** The card makes no traffic of its own, as in the
  rule at the top. A search is the browser asking, on a press.
