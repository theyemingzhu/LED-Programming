# Card check-in (stage 2 contract)

How an enrolled card hears from the Lightweaver website when nobody is on its
network. Draft for firmware 1.5.0. Nothing here is built yet. Companion to
`docs/remote-artworks.md`.

Rules that do not change: nothing on the card needs a touch; a card that was
never enrolled never contacts the internet; signed firmware stays signed; the
card plays on when the internet is down.

## 1. Enrol

Studio, while it can reach the card directly (local Wi-Fi or USB) and is signed
in as an owner:

1. `POST /api/library/artworks/:id/enrol` on the website. Answer:
   `{ cardKey, keyId, endpoint }`. `cardKey` is 32 random bytes, base64url, shown
   once and stored on the website only as a hash-derived verifier.
2. `POST /api/cloud/enrol` on the card (usual origin allowlist and exact-write
   guard): `{ keyId, cardKey, endpoint, artworkId }`. The card stores it in NVS
   key `cloud` and reports capability `cloudCheckIn` with `cloud.enrolled: true`.
3. `POST /api/cloud/forget` on the card, or "Remove from afar" on the website,
   ends it. The website refuses a revoked `keyId` from then on.

Survives project saves and firmware updates. Cleared by factory reset.

## 2. Talking to the website

Every card request is HTTPS to `endpoint` (`https://led.mandalacodes.com/api/card`)
with headers `X-LW-Card: <card id>`, `X-LW-Key: <keyId>`, `X-LW-Time: <unix ms>`,
`X-LW-Sign: HMAC-SHA256(cardKey, method + path + time + sha256(body))`. The
website refuses a time more than 5 minutes off its own (and returns its time so
the card can correct), an unknown or revoked key, and a card id that is not the
artwork's.

### `POST /api/card/wait`

The one call the card makes. Body is the card's state:

```
{ firmwareVersion, buildNumber, capabilities: [..],
  projectId, projectRevision, projectFingerprint, artworkRevision,
  look, brightness, playing, uptimeS, lastCrash, freeHeap, rssi,
  results: [{ id, state: "applied" | "failed", reason? }] }
```

Answer: `{ serverTimeMs, waitMs, instruction? }`.

- With an instruction: do it, then call again with its result.
- Without: call again after `waitMs`.

The website may hold the request open for up to 25 s and answer the moment
something arrives ("open line"), or answer at once with a longer `waitMs`
("timed check"). The card code is the same either way, so the choice between an
open line and a timed check is a website setting, not a firmware release. See
"How fast" below.

Failure: back off 2 s, 4 s, 8 s up to 5 minutes, with jitter. Never restart the
card or change Wi-Fi because the website is unreachable.

### Instructions

Every instruction: `{ id, kind, cardId, startAt?, ... }`. The card refuses one
whose `cardId` is not its own. `startAt` (unix ms) means "do this at that
instant"; missing means now. A `startAt` more than 60 s ahead or behind is
refused as `bad_time`.

| kind | Fields | What the card does |
| --- | --- | --- |
| `look` | `look`, `startAt?` | Switch to that look. With `startAt`, the look's own clock starts at `startAt`, so two cards given the same look are in phase. |
| `brightness` | `value` 0..1 | Set brightness, never above the ceiling the card holds. |
| `play` | `playing`, `startAt?` | Start or pause the playlist. |
| `anchor` | `anchorMs`, `entries: [{ look, seconds }]` or `null` | Linked playback: play entry `((now - anchorMs) mod total)`. `null` unlinks. Kept in memory and in NVS so it survives a restart. |
| `project` | `artworkRevision`, `expectProjectId`, `package: { url, bytes, sha256 }`, `media?: [{ name, url, bytes, sha256 }]` | Download, check size and hash, write through the existing staged file store, keep the old one as "previous", report. Refuse if the card's project id is not `expectProjectId` (unless the card is blank). |
| `back` | | Reload the previous project. |
| `restart` | | Restart after answering. |
| `firmware` | `ticket`, `image: { url, bytes, sha256 }` | Stage 3. The existing signed ticket checks, then the must-check-in rule in section 4. |
| `effect` | reserved | For the ripple. Unknown kinds answer `failed: unsupported`, so a later website can ask an older card safely. |

`artworkRevision` is the library revision the package was compiled from. The
card stores it and reports it, so the website knows exactly which version is on
the wall without anyone standing there.

### Card package

Studio compiles the project for the card with the capabilities the card last
reported (the same `prepareCardDeployment` output it posts to `/api/config`
today) and uploads it: `PUT /api/library/artworks/:id/package/:revision`
(owner or worker). The website stores bytes and SHA-256 and builds the `project`
instruction. The website never compiles a project.

## 3. Clock

Linked playback and same-moment switching need every card to agree on the time.

- The card runs SNTP once enrolled and also reads `serverTimeMs` from every
  answer. It reports capability `sharedClock` only while it has a time fix.
- Pattern time for a look started with `startAt` is `now - startAt`, not "since
  I switched". That is the whole of "in phase".
- Expected agreement between cards on one Wi-Fi: within about 50 ms. To be
  measured on the bench with two cards before anything is promised.
- A card without a time fix does instructions at once and says so in its result
  (`applied`, `reason: "no_clock"`), so Studio can show "not in step".

## 4. Safety

- A remote `project` load that is followed by two crashes within 60 s goes back
  to the previous project by itself and reports `failed: crashed_rolled_back`.
- After a remote `firmware` install the new image must complete one
  `/api/card/wait` within 10 minutes or the card restarts into the old slot.
- Downloads are bounded by the sizes in the instruction and the existing store
  limits. Nothing is written until the hash matches.
- TLS: the card pins the public roots it needs for `led.mandalacodes.com`. The
  check-in task runs apart from the LED loop and never blocks a frame.
- No instruction changes Wi-Fi, the power ceiling or the enrolment.

## 5. How fast: an open line (decided 2026-12-11)

Adrian: "It can scan for new with a button rather than every 30 seconds."
Asked which kind of button, he chose "Open line, button in Studio".

- The card keeps one `/api/card/wait` request open. The website holds it for up
  to 25 s and answers the moment an instruction arrives, so a press in Studio
  reaches the card in about a second. An idle card makes about three small
  requests a minute and nothing else.
- Studio's button is "Send now" on an artwork or a place. There is no timer the
  owner has to think about.
- Waking a held request needs one always-on piece per place on the website (a
  Cloudflare Durable Object bound to the Pages project). The place is the right
  unit: an instruction for three cards is handed to all three waits at once.
- Not chosen: a button pressed by someone on site only (that is stage 1's
  "Load version N", and it stays), and a check every few minutes.
