# One card update for linked pieces: the contract

Status: written 2026-12-26 and tested on a computer. Nothing here is live and nothing has run on a real card.
The website and Studio side of section 3 is built and tested against the practice card and a
local database. The deploy applies migration `0023_daily_check.sql` before the new code; the
artwork list needs it.
It covers three card features that ship in one card update, so a piece far away needs one
visit. The way back from a bad version is separate and comes first: `docs/firmware-return.md`.

| Card reports in `capabilities` | Means |
|---|---|
| `wallPicture: 1` | the card can draw its own part of a picture that crosses several pieces |
| `resumeState: 1` | the card comes back with the look and brightness a person last chose |
| `dailyCheck: 1` | the card can ask the website once a day |
| `selfInstall: 1` | the card may also install card software by itself. Built only with `LW_SELF_INSTALL=1`, which stays 0 until the way back has been proven on the test card |

Studio never sends a field to a card that does not report the capability.

## 1. One picture

- A piece's own position table does not change. What a card needs is where its box hangs on
  the wall: a shift and a scale. So it is one small message, not a second table:
  `POST /api/control { "wall": { "x", "y", "s", "w", "h" } }`, alone in its request like
  `clockMs`, with the optional `expectedCardId`. `{ "wall": null }` clears it.
- A light at `(u, v)` in the card's own table (0..1) is at `(x + u*s, y + v*s)` on the wall.
  `w` and `h` are the wall's spans in the same 0..1 space (`wallLayout().bounds`). All finite;
  `0 <= x, y`, `0 < s <= 1`, `0 < w, h <= 1`, `x + s*spanX <= w + 0.001` and the same for y.
- Kept in NVS (one small blob, written only when it changed), applied after a restart, reported
  back in `/api/status` as `wall`. It needs the piece's position table. Without the table the
  card answers 409 and plays as before.
- Shape and signature looks use the wall position and the wall's spans in place of their own.
- Looks that run along a line (built-in looks, bank 2 and 3, recipes) are drawn on one virtual
  line across the width of the wall; each light takes the color at its wall x. Every card
  computes the same line from the same clock, so the joins are seamless. Looks made of single
  sparks would then light whole columns together: those keep running along the piece's own
  lights with an index offset, so sparks differ per piece and per light.
- In one picture every piece gets the same clock (no step between pieces). The clock is
  `sharedClock`, already there.
- Zones: while `wall` is set, a look that covers the whole piece is drawn on the wall. A piece
  whose zones play different looks keeps them.
- Recordings, streams, Timeline scenes that use them, and sound reactions are unchanged.

## 2. Resume

In detail, with every case: `docs/resume.md`.

- What is kept: the id of the look a person last chose, the brightness they set, and whether it
  was playing, paused or off. Local and small. Written once, 30 s after the last change, and
  only if it differs. A brightness sent by a glow or a mood that is put back within 30 s is
  never written.
- What is not a person's choice: looks changed by a playlist or the Timeline, day light, sound,
  the wiring test, streams. A running playlist resumes as a running playlist.
- On start: the kept look if the project still has it, otherwise the project's own start look.
  A new project keeps the brightness and drops a look it does not have.
- After a crash loop the warm white safety start still wins (THINKING 2026-11-25).
- "Off" resumes as off after a restart the card made itself. After a power cut it comes back
  **on**, since pulling the plug is how people wake a dark piece (`docs/dark-piece.md`).
- Reported in `/api/status` as `resume: { look, brightness, state }`.
- `POST /api/control { "resume": { "look", "brightness", "state" } }` lets a replaced card take
  over. The website keeps the last reported one per artwork (from the daily check and from the
  app's seen-report) and the app sends it once after a project is put on a replacement card.

## 3. The daily check

A piece asks the website once a day whether its maker changed something. Between checks it is
silent. Adrian allowed this on 2026-12-26 ("It could even be on today", read as once a day),
which eases the 2026-12-12 rule. Never more often, except the few extra asks described below on
a night when something is being installed.

### The link

- Studio makes a token for an artwork (32 random bytes, base64url) and gives it to the card on
  the local network: `POST /api/daily-check { "token": "..." }`, usual origin allowlist and exact
  write guard. `{ "token": null }` turns it off. The card answers `{ "ok": true, "on": true|false }`;
  any other answer and Studio revokes the token again. The website stores only the SHA-256.
  Studio sends it only over a direct connection, never through the card page's bridge, and
  keeps no copy.
- The card never reports the token. `/api/status` says `dailyCheck: { on, lastAt, lastResult,
  nextInS }` with times as seconds ago or ahead, not clock times.
- The website address is fixed in the card software: `https://led.mandalacodes.com`. The
  certificate is checked against a bundle of public roots inside the card. No fallback to an
  unchecked connection, ever.
- The token is exactly 43 characters. The card answers `{ ok, on, message | error, cardId, bootId,
  dailyCheck }`; 400 for anything else in the body, 403 for a foreign page. The same message goes
  over the card page's bridge as `daily-check` `{ token, expectedCardId, expectedBootId }`. A
  factory reset forgets the token; project saves and card updates keep it.
- `lastAt` and `nextInS` are null while the check is off; `lastAt` is also null until the first
  ask after a restart. `lastResult` is a short fixed text (`ok`, `staged`, `refused`, `failed`,
  or what went wrong).
- The card has no calendar, so it cannot tell that a certificate has expired. It does check the
  chain and the name. The roots come from `scripts/generate-root-bundle.mjs` in the firmware.
- Changing the artwork's card, removing it or turning the check off revokes the token.

### When

- First: 3 minutes after start, so a restart or a new power plug is also "ask now". About 20 seconds after
  a new token. After that,
  whenever the last answer said (`nextInS`), about 03:30 at the piece, spread over 40 minutes. The server works out local
  night from the request's time zone. The card keeps no calendar. The card clamps `nextInS` to
  300..90000. With no or a bad answer: again after 6 hours, at most 4 tries a day.
- A crash loop must not become polling: at most 6 checks in 24 hours counted across restarts,
  except while an install is under way (max 24 more that night). The count is kept in NVS and
  uses the `Date` header of the answers. An ask that cannot be counted is not made.
- While something is staged or half fetched, a missing answer is tried again after 10 minutes,
  within those extra asks. A download gets 3 tries for each offer, 10 minutes apart; then it is
  `failed`. A refusal or failure is told after 5 minutes.

### Ask and answer

`POST /api/piece/check` with `Authorization: Bearer <token>`, no cookies, JSON at most 32 KB:

```
{ "v": 1, "cardId", "info": <the card's own /api/firmware-info>, "status": <its /api/status,
  without network names or addresses>, "staged": "<offer id or ''>",
  "last": null | { "offer": "<id>", "result": "installed|refused|failed|returned", "reason": "" } }
```

- `last` is null when there is nothing new. Otherwise it is sent until one good answer came back,
  so the same result can arrive twice. `reason` is one plain line.
- Left out of `info` and `status` at every depth: `wifi`, `ssid`, `bssid`, `password`, `ip`,
  `stationIp`, `gateway`, `dns`, `mac`, `host`, `hostname`, `origin`, `networkIdentity`, `rssi`,
  `token`, `capability`, `ownerSessionId`, `streamWindow`, `streamScreen`,
  `savedPasswordAvailable`. If the body would pass 32 KB, the long tables go too:
  `kaleidoscopeMappings`, `recipeCapabilities`, `crash`, `lastCrash`.
- The card takes a plain `200` with a length or in chunks. Anything else, a redirect or a compressed
  body too, counts as a bad answer. Cookies are ignored and never sent back.

Answer, at most 8 KB: `{ "v": 1, "nextInS": 76000, "offer": null | OFFER, "switchInS": null | N }`

```
OFFER = { "id": "<at most 40 characters, changes when its content changes>",
  "kind": "project" | "software",
  "config": { "url", "bytes", "sha256" },                      (project)
  "files": [ { "url", "file", "bytes", "sha256", "kind" } ],   (project: position table)
  "software": { "build", "version", "manifestUrl" } }          (software)
```

Offer ids are `p<revision>-<20 hex of the content>-<power limit>` and `s<build>-<build id>`.

All urls are paths on the same website and need the same token, except the signed public
firmware files. `GET /api/piece/offer/<offer id>/config` and `/file/<sha256>`.

- `config` is at most 64 KB. `files` holds at most 4, each with `kind: "positions"` and
  `file: "/positions/<sha256>.lwpos"`. Anything else is refused.
- `manifestUrl` is always `/firmware/release-manifest.json`, and that signed manifest must carry
  the offered build number.
- An offer id that was installed or refused, or a project that came back, is not taken again.
  To try once more, give it a new id.

- **Two steps.** The card first *stages*: downloads, checks every size and hash, and keeps the
  files (project: LittleFS; software: the unused slot, never the running one). It then asks
  again with `staged`. When the server answers with `switchInS`, it switches after that many
  seconds. A staged offer that is no longer offered is thrown away.
- A single piece gets `switchInS: 5` as soon as it is staged.
- **All or wait.** For linked pieces the server gives `switchInS` only when every linked piece
  has staged the same round. Until then the answer is `switchInS: null` and `nextInS: 600`,
  for at most 2 hours, then it waits for the next night. It asks again after 600 s only while a
  missing piece is still due within those 2 hours; otherwise it goes straight to the next night. The switch moment is fixed once, 15
  minutes ahead, so each piece hears it at its next ask. A piece that misses it switches when
  it next asks. One piece that stays away holds the others back, and Studio names it.
- **Software before looks.** While any linked piece needs card software, no project is offered.
- Only one offer at a time. A piece never takes software it refused twice
  (`lightweaverFirmwareTrialRefuses`).
- Nobody is interrupted: if a person used the piece on the local network in the last 10
  minutes, the switch waits until they have stopped for 10 minutes (at most 1 hour).

### What the card does with it

- *Project*: the same path a normal save takes (validate, write, restart), keeping resume. A
  config whose wiring differs from what the card holds is refused, never staged for a light
  check. Wiring here means what the card itself holds back in a normal save: number of outputs,
  GPIO, LED type. If the card cannot start the new project, the old one stays or comes back.
- The project before it is kept for the first 2 minutes. If the card falls into a crash loop in
  that time it is put back and `returned` is reported. `installed` is reported after those 2
  minutes. What the people there saved on the card itself (their playlist, pattern controls and
  look tuning, and the look that is on) moves along, minus looks the new project does not have.
  An ordinary save still clears it.
- A card with no project refuses one: the first project is always given by a person. A wiring
  test that is waiting for its light check holds a project back.
- While new card software is on trial the card asks but takes nothing in.
- *Software*: same signed ticket checks as an update started by a person: signature, no
  downgrade, image hash at write and on read-back. Then `armLightweaverFirmwareTrial(build,
  true)` and restart. Only with `LW_SELF_INSTALL=1`; a
  card built without it answers `refused`.
- All network work runs in its own task. It must never hold up the lights or the card's own
  page, and it stops when a person starts an update or a save.

### What the website does

- Offers a project when the artwork's sent version, or the owner's own looks (`owner_set`),
  differ from what the piece reports. The config is built by the same pure functions as "Load
  version" in the phone player (`client/clientProjectLoad.js`, with `applyOwnerSet` on top), so
  the owner's looks stay on top of the maker's version. A version that changes wiring or has
  recordings is not offered; the reason is kept and shown.
- Offers software only when an owner chose it for that artwork: `software_wanted` is a build
  number. A release alone never reaches a piece by itself.
- Records for each artwork: when it last asked, what it runs, its look and brightness, what it
  has staged, and the last result with a plain sentence.
- `POST` limits: body size, one check a minute and 20 an hour for each token, constant answer for
  any bad token. An ask within the minute that brings news (another `staged`, a new `last`) is
  taken. One too many answers 429 with `{ "v": 1, "nextInS": 300, "offer": null, "switchInS": null }`.
- **Prepared in a browser.** Building a config takes 15 ms of processor time for 400 lights and
  21 ms for 2000 (measured, Node 22), more than the 10 ms a request may use on the smallest
  Cloudflare plan. So the maker's Studio, or the owner's page after they save looks, builds it
  and stores it (`lib/nightBuild.js`, `PUT .../daily-check/build`). A check itself takes 2 to 4 ms.
  The server sets only the revision and the power limit, which never goes above what the card
  has. A customer's browser may only store a build that differs in looks from one a maker
  prepared. Nothing prepared yet means nothing is offered, and Studio says so.
- **When it goes wrong.** A refusal, or a project the card had to take back, is final for that
  content. Other failures get a second try after 6 hours, then no more. Software that was given
  up, or that is no longer the published release, does not block looks and stays visible.
- **Who holds others back.** A piece that was sent something and is silent, unprepared, failed or
  has a problem. A linked piece with its check off counts only when it reports another version
  than the one sent.

Routes: `docs/remote-artworks.md`. Pure rules: `functions/api/library/_shared/dailyCheck.js`.

Known gap: a project saved from Studio beside the card
can differ in fingerprint from the prepared one, which costs one extra restart that night.

### What Studio shows

On the artwork (Artworks list, its page and Card Home), in the style already there:
"Checks once a day" with a switch; "Last asked today at 03:41"; what is waiting ("Version 12
goes to all three tonight"); what is in the way ("Left has not asked since Tuesday, so the
others are waiting"). A maker's button "Send card software N" beside "Send this version", with a
plain sentence. A customer sees only "Up to date" or "New looks arrive tonight". Times are shown
in the viewer's own time, so night at the piece may read as an afternoon.

The maker's way, once per piece and then from anywhere:

1. Beside the piece, with its card connected: Card Home, Card settings, turn on "Checks once a
   day". An owner or a worker may do this. It can be turned off from anywhere.
2. Far away: "Send this version" as always. Leave Studio open until the line no longer says it
   is being prepared.
3. The Artworks list says when it goes, or which piece is in the way. The next morning it says
   that it arrived.
4. Card software goes the same way with "Send card software N", one piece at a time, by an owner
   only, and only for cards that report `selfInstall`.

## 4. Live from far away

Not built in this update beyond its plan: `docs/go-live-plan.md`.
