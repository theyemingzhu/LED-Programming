# Lightweaver — Thinking Log

Append-only log of direction / design / strategy conversations for Lightweaver
that produced rejected-with-reasoning calls or left open tensions worth
preserving across chats.

Future Claude: read these entries before re-proposing accounts, Stripe, cloud
catalogs, or other scaling infrastructure for Lightweaver. The rejections are
*reasoned*, not accidental.

---

## 2026-06-16 — Security hardening pass; three deliberate non-fixes

**Topic:** End-to-end security audit of the Lightweaver codebase (firmware,
Studio, Pi/Node server, mapper) followed by a full remediation pass in PR #8.
Fifteen findings, all addressed except three that require owner decisions or
are architectural rewrites.

**What shipped (commit 441650b):**
- C1: WiFi password stripped from `/api/firmware-info` (was readable by any
  device on the open AP in fallback mode)
- H1: `maxMilliamps` clamped at `LW_MAX_MILLIAMPS=20000` before FastLED
- H2: CORS allowlist tightened to exact origins; dropped the `*.mandalacodes.com`
  and `*.pages.dev` suffix wildcards
- M1: WebSocket (:81) handshake Origin validated
- M4: NVS size gate moved before parse/alloc
- C2: `new Function()` pattern eval hardened — globals shadowed as `undefined`
  params + compile-time denylist; covers AI drafts
- H3: CSP + X-Frame-Options added to `public/_headers`
- M3: `cardHost` URL param validated; bridge requires verified-local origin
  before privileged sends
- M5: `npm ci` in CI/go-live
- M6: dead unsanitized-SVG `dangerouslySetInnerHTML` path deleted
- H4 (Pi): `isAllowedWledHost` guards every `/api/wled/*` handler; WS Origin
  check; `wsPort` clamped to {80, 81}; RFC1918-only subnet scan
- M2 (Pi): rate-limit map bounded; startup warning when AI endpoint is
  unauthenticated beyond loopback
- Low: mapper innerHTML escaping; mapper pattern compiler global-shadowing

**Three deliberate non-fixes (reasoned, not missed):**

**1. Pattern execution is NOT sandboxed in a Web Worker (C2).** The
`new Function()` path keeps running synchronously in the page. The hardening
(global-shadowing + denylist + CSP `connect-src 'self'`) blocks the realistic
exfil vectors (token theft, outbound fetch). A true Worker sandbox was
evaluated and rejected because the per-pixel `evalPixel` API is synchronous —
moving to a Worker requires a full async rewrite of the preview engine and a
messaging protocol for frame-by-frame results. That's a multi-day architectural
change. Future Claude: do not re-propose the Worker sandbox without first
reworking the preview contract. The trigger for revisiting is either (a) a
report of actual exploit in the wild or (b) a decision to rewrite the pattern
preview pipeline anyway for another reason.

**2. AI endpoint auth remains default-open (M2).** `hasValidAuthToken` returns
`true` when `AI_PATTERN_AUTH_TOKEN` is unset. The fix adds a startup warning
but does not flip the default. Forcing it to default-required would break the
documented local single-user flow (Adrian runs the Pi server locally; there's
no deploy-time secret management) and would break all existing tests. The
correct unlock is: set the env var when/if the Pi server is ever exposed beyond
localhost (e.g., a public-facing Pi). Future Claude: don't re-flip the
default without knowing how the server is deployed.

**3. Firmware postMessage bridge still trusts `*.lightweaver-edw.pages.dev`
(H2 follow-up).** The HTTP CORS allowlist (H2) was tightened to exact origins,
but `lwBridgeAllowed` in `LightweaverWeb.cpp` — the card-side postMessage
receiver — still uses a regex matching any `lightweaver-edw.pages.dev`
subdomain. This was deliberately left to stay surgical (separate trust surface,
different code path, its own test coverage). It means any Pages preview branch
can send postMessage commands to a connected card. Low real-world risk today
because the attacker would need to (a) push a Pages branch on the
`lightweaver-edw` project and (b) socially engineer the owner to open it while
on the card's WiFi. Future Claude: the fix is to replace the subdomain regex in
`lwBridgeAllowed` with the same exact-origin list used by `corsOriginAllowed`.

**Open tensions:**
- The "trust model is whoever is on the WiFi" is a deliberate product decision
  for a gallery art piece, not an oversight. Authentication on the firmware HTTP
  API would require session tokens or a PIN, which breaks the captive-portal
  zero-friction UX. That tradeoff stands.
- The audit could not probe live deployed endpoints (`led.mandalacodes.com` or
  real cards) — all findings are from source. Production header values (H3 CSP)
  and C1/H2 card behavior should be confirmed on hardware.

**Full report:** `docs/security-audit-2026-06-16.md`
**Follow-up TODOs:** "Security hardening" block in `TODO.md` (under ## Soon)

---

## 2026-05-28 — Defer accounts, Stripe, and cloud catalog while sales are one-on-one

**Topic:** Mid-session, after shipping zones + drift palette + push-to-card + a
designer bundle at /design, the conversation turned to "what unlocks the launch."
Adrian asked about owner accounts ("they sign up like Amazon"), and what would
help close in-person sales. The pull was strong toward building auth + a
customer DB + a cloud pattern catalog. The question was whether that's the
right next investment.

**Convergent answer:** Build for the actual sale shape, which is one-on-one
in-person handoffs with cash/Venmo. The right work right now is anything that
helps a customer take a piece home and *love it after the first night*: a
printable handoff card, a support page at led.mandalacodes.com, an on-card
recovery story for when they lose WiFi. Accounts, Stripe, and cloud catalogs
are scaling infrastructure for "the website is the sale" and "I push patterns
to customers I've never met." Adrian has neither problem today. The deeper
realization: building auth + catalog now is the technically interesting work,
but it's the wrong work — it costs days and unlocks nothing until there's
both a checkout flow AND ≥5 customers asking for new patterns. Until then,
manual push from the designer (already shipped, push-to-card with host input)
plus a paper card handed to the buyer plus a support URL is enough.

**Rejected paths, with reasons:**

- **Build Tier 1 accounts (Clerk signup, profile page, order history) now.** Rejected because Adrian has no checkout flow yet; an account that does nothing transactional is a sign-up flow customers will skip and a maintenance burden Claude will add to without value returning.
- **Build the cloud catalog (Sprint 3) — server-side pattern publishing with per-customer targeting.** Rejected because (a) requires card-identity + claim protocol + check-in protocol — multiple days of architectural lift, (b) unlocks nothing until there are enough pieces in customers' homes that you actually want to push to them without being on their WiFi. Threshold is ~5 pieces shipped + customers asking for new patterns.
- **Wire Stripe to led.mandalacodes.com as a "buy a piece" path.** Rejected as premature — the page doesn't have hero photography of an actual piece, doesn't have a price, doesn't have a real product description. Stripe is the last 10%, not the first 10%.
- **Build pattern authoring as a tier-3 "customers create their own patterns" feature.** Rejected because the homeowner market wants new patterns *delivered to them*, not authored. The designer at /design is the artist's tool, not the customer's. Customer pattern authoring is a totally different product (an art platform) and conflating the two muddies both.
- **Add Tier 2 (cards bound to accounts) at the same time as Tier 1.** Rejected because card-claim protocols, card-side check-in, secure phone-home are all real engineering. Tier 1 alone (account + profile + order history) is ~1 day if Clerk is wired; Tier 2 adds ~2-3 days on top of that.

**The honest tensions left unresolved:**

- Adrian likes the *idea* of accounts ("owners becoming registered for many reasons"), so deferring them is a judgment call about timing, not a permanent no. The trigger for revisiting was named: ≥5 pieces sold or a website-driven sale request.
- The "Why sign up?" copy on the landing currently says "you don't need an account to use your piece" — which is honest now but flips meaning when accounts ship. Future copy work will have to revise this section without making it feel like a bait-and-switch.
- The designer at /design and the customer surface at / share infrastructure (same mandalacodes Pages project, same hostname split via led.*) but serve completely different audiences. Long-term, the designer probably needs auth (so other artists can't push to your customers' cards) before the catalog ships. That's connected work.
- Codex landed Madrix/Art-Net + WLED-realtime frame sources in parallel during this session. Capable but invisible until pushed to. Worth surfacing in a future demo when the in-person flow can show "and Madrix users can stream into this too" as a power-user pitch — but that's not a homeowner pitch.

**Concrete next moves, in order:**

1. ~~Ship 9-pattern grid, drift palette, push-to-card, designer bundled at /design, support content on the landing, printable handoff card draft.~~ Done this session.
2. **Print 25 handoff cards** at a local print shop or VistaPrint from led/docs/handoff-card.md. Then use them for the next 25 sales.
3. **Do the next in-person handoff** with the card. Watch the customer's face during steps 2-3 (join AP, captive portal). The friction you see is the next thing to fix.
4. **Take a real photo of a Lightweaver piece running** (strip lit, wood-and-LEDs surface visible, in a room) and replace the placeholder Lightweaver wordmark on led.mandalacodes.com with hero photography. This is what turns the landing from "support page" into "I want one." No code change, just an asset and a copy pass.
5. **Defer everything else** — accounts, Stripe, cloud catalog, multi-card UI, schedules — until either ≥5 pieces are sold OR a customer asks for a feature whose absence is blocking a sale.

**What this entry exists to prevent:** Future Claude reading this file: don't re-propose accounts, Stripe checkout, or a cloud pattern catalog for Lightweaver without first checking whether the in-person sales shape has changed. If Adrian still hands pieces to people he meets, the answer to "let's add auth" is still no. The unlock is a website-driven sale or ≥5 pieces in the wild, not a feeling that "we should have accounts by now."

---

## 2026-07-26 — "Live" means at the address Adrian uses; OTA deliberately deferred

**Topic:** During the wiring/sizing UI redesign sessions (PRs #32–#35 and the
strips-first follow-ons), repeated confusion about whether shipped work was
visible: merged-to-main ≠ deployed ≠ what Adrian's phone showed (mobile Chrome
cache), and Adrian set a standard: **a thing is "live" only when it fully works
at the address he uses.** Anything else must be named precisely: "deployed to
the web app" (led.mandalacodes.com serves it) or "published, needs a flash"
(signed firmware on the site awaiting a USB flash).

**Architecture facts pinned while resolving this (verified in source):**
- The card serves ONLY the C++-embedded visitor scene-selector and advanced
  setup pages. Every Studio screen (Wire/Size/Draw, commissioning) runs from
  led.mandalacodes.com in a browser and reaches the card through the bridge
  tab. "The card's wiring UI" does not exist — it always was the website.
- There is NO OTA path. Cards never poll for updates and cannot be updated
  over the LAN. The only firmware path: CI compiles/signs/publishes the
  factory bin on merge to main, then a human flashes over USB Web Serial from
  the Studio flash screen.

**Rejected for now: building card OTA without an explicit owner decision.**
The signing/manifest/verification infrastructure already exists and would
support it, but a gallery wall piece that updates itself mid-show — or bricks
on a failed write — is a product decision, not a technical one. USB bench
flashing stands until Adrian explicitly opts in. The unlock trigger: Adrian
asks for it, or ≥ several pieces live in customers' homes where bench
reflashing stops scaling (which intersects the 2026-05-28 cloud-catalog
thresholds — read that entry too before proposing).

**Also learned, cheap to fix later:** mobile Chrome has no hard refresh
(clear site data is the only reliable path), which twice made Adrian believe
deployed work wasn't deployed. The build-stamp TODO exists so version
questions become observable instead of argued.

---

## 2026-08-05 — Build numbers replace commit hashes; two things that look like bugs but aren't

**Topic:** Adrian: "The number where it says studio current is unrelatable. How
about you actually have a number and I can compare each build each push." The
Studio footer showed `Studio current fe1948d0aea2`. Answering "am I on the
latest?" from a phone meant comparing two opaque hashes — the concrete cost
named in the 2026-07-26 entry. Both Studio and firmware now publish a
first-parent Git depth build number (411 → 412 → 413, one per merge to main).

**Two deliberate choices that a future reader will mistake for defects:**

**1. `buildNumber` is optional when READING a firmware manifest, required when
BUILDING one.** `MANIFEST_KEYS` does not contain it; `OPTIONAL_MANIFEST_KEYS`
does. This is not laziness. The signing key lives only in the protected CI
secret, so the manifest committed at the time of this change could not be
re-signed locally. Making the field required would have made the already-signed
release fail validation the moment the change merged — and the signer only runs
*after* a green Tests gate, so Tests would have gone red and blocked the very
job that fixes it. Deadlock. The builder emits it unconditionally and
`assertFirmwareManifestBuildNumber` refuses to produce a manifest without one,
so every release from here forward has it. Future Claude: the TODO item
"Require `buildNumber` in the firmware manifest" is the unlock — do it only
after confirming the live signed manifest actually carries the field.

**2. The Studio number and the firmware number can differ by one. That is
correct.** On a firmware-sensitive merge, the signer compiles the binary from
revision N, then commits the signed artifacts *on top* of N and deploys the
site from N+1. Both numbers honestly describe the source each artifact was
built from. Do not "fix" this by forcing them equal — that would mean one of
them lying about its provenance. The comparison that actually matters to the
owner is card-number vs signed-manifest-number, and those two are built in the
same job from the same revision, so they always agree exactly.

**Rejected: deriving the number from a date (`2026.08.05-1`).** Readable, but
it breaks determinism — the release marker has to be byte-identical across
rebuilds of the same revision or the live freshness proof (which SHA-256s the
marker against the deployed build graph) fails. First-parent depth is a pure
function of the revision. Commit-count without `--first-parent` was also
rejected: merging a 10-commit PR would jump the number by 11 instead of 1.

**Also pinned:** CI checkouts that build or test a numbered artifact now use
`fetch-depth: 0`. A shallow clone makes `git rev-list --count` return 1, which
would have silently published "build 1" — a wrong number is worse than no
number, because it reads as authoritative.

---

## 2026-08-07 — The URL is the only place the current screen lives

**Topic:** The Studio navigation race that broke twice in one day and was
patched twice. The second patch (in `694f250`) added a one-shot "claim" ref so
the hash-sync effect could tell a real in-app navigation from a screen that had
already moved the URL. Adrian's read — "I patched it but don't fully trust it"
— was correct, and the diagnosis found two holes in it before any code moved.

**Root cause, which is not timing.** `view` (React state) and
`window.location.hash` were two stores of one fact, reconciled by an effect.
Three kinds of code moved them: `navigateStudio`/`openCardSection` moved state
and let the effect move the URL; twenty-odd screens navigate by assigning
`window.location.hash` directly, which moves the URL immediately but delivers
`hashchange` a task later; and three `setView` calls in the bridge-callback
path moved state and wrote no URL at all. Between a direct hash assignment and
its `hashchange`, the state is stale — and an effect reconciling from stale
state stamps the old screen back over the destination. That is how the card's
"continue to Patterns" handoff died.

**Why the claim ref was not the fix:**

1. *It leaked.* `navigateStudio` armed the ref and then called `setView(next)`.
   Navigating to the screen you are already on is a React bail-out, so the
   effect never ran and never consumed the claim. It stayed armed, and an armed
   stale claim authorizes exactly the overwrite it was added to prevent.
2. *It made three navigations silently lie.* The guard's other half —
   "canonicalize only a hash that still names the screen we are on" — means any
   `setView` that is not a claimed navigation now leaves the URL naming a
   different screen. A Bridge result accepted in another tab does exactly that:
   Layout renders under `#screen=card&section=setup`, and a reload, a bookmark
   or the recovery support code all read the wrong screen. This was reproduced
   in a browser before the fix and is now `tests/studio-route.spec.ts`.

**What shipped instead.** `view` and `cardRoute` are derived from the hash via
`useSyncExternalStore`; the hash is the only store. `src/lib/studioRoute.js`
holds the route vocabulary and the canonicalization as pure functions of a hash
string, so reconciliation is idempotent. There is one reconciler effect and it
reads the *live* URL for both the route and the screen — never the rendered
`view`, which is a snapshot of the route as it was when that render began. The
first attempt at the refactor passed `view` in and reintroduced the same class
of bug one layer down; the new test caught it. Net −51 lines in `app.jsx`.

**Deliberately not done: converting the twenty-odd `window.location.hash = …`
call sites to a navigate() helper.** Under the derived model they are already
correct — they move the single source of truth, and the screen follows. Routing
them through a helper would be tidier to read but would change no behaviour, so
it stays a cleanup, not a fix. Future Claude: if you do it, it is a rename, not
a race fix, and it must not reintroduce a second store of the current screen.

**Open tension:** `history.replaceState` fires no `hashchange`, so the route
store dispatches its own event. Anything that writes the hash *without* going
through the store or a direct assignment (there is nothing today) would move
the URL invisibly. The store is the place to enforce that if it ever comes up.

---

## 2026-08-07 — The handoff loop: a guard is only as durable as the thing that holds it

**Topic:** Verifying the routing fix above turned up a second defect on the same
journey — the one that actually looked like "the pattern link is broken" to an
owner. It was not a hang. The card→Patterns handoff was a ping-pong running at
~45 resolutions per second, six HTTP requests each, aimed at the ESP32 on the
customer's shelf, while the screen sat on a disabled "Verifying project…".

**Root cause, in two halves.** The card screen issued the pattern authorization
with the installed project id read from `/api/firmware-info` (which carries
`piece.id`); the Patterns screen re-derived that binding from the card-link
readiness envelope, which is `/api/status`. Those are different payloads.
Firmware only began sending `projectId` on `/api/status` in `f1ad74e`
(2026-08-04) and has never sent `piece.id` there — so against any card flashed
before that build, the card issued an authorization Patterns could not claim,
every time, forever. That is the spark.

The amplifier is what made it a flood. Patterns returns the owner to the card
when it cannot claim, and the card auto-opens Patterns for as long as it can
read an intent in the URL. Every hop unmounts and remounts both screens, and
both screens' "only do this once" guards are component-scoped `useRef`s —
`cardProjectProbeRef` on the card, `cardReturnConsumed` on Patterns. A remount
resets them, so the guards defended nothing across exactly the transition that
needed guarding.

**Two things that look like the fix and are not.**

*Stripping the intent from the URL on a failed claim.* This was written and
then withdrawn: `patterns-v3.spec.ts` asserts the intent survives an
unauthorized landing, and it is right to. `?editPattern=ocean` is still what
the owner came for, and an explicit "Load this project" should honour it. The
breaker belongs on the automatic hand-over, not on the owner's request — so a
failed claim is now remembered at module scope in `src/lib/cardEditIntent.js`,
where a remount cannot forget it, and the card offers the project instead of
opening it.

*Fixing the fixture.* `readyStatus()` in `card-workspace.spec.ts` omitted
`projectId`, which is why `…auto-opens only with preserved edit intent` drove
the loop on every run and then passed or failed on whether its URL poll
happened to sample `#screen=pattern` mid-flip — a coin toss gating Deploy site
and the signed firmware release. Correcting the fixture alone would have turned
the gate green and left the loop shipping. It was corrected last, deliberately.

**Deliberately not done: making `cardProjectProbeRef` module-scoped.** It is
the other half of the amplifier and the change is two lines, but the guard's
signature includes the project generation and the card boot id, and a
module-scoped copy would outlive a genuine remount-to-retry that some other
screen depends on. The intent breaker already makes the loop unreachable.
Future Claude: if you do lift it, the question to answer first is which
legitimate flows expect a remount to re-probe.

**Left open:** the same omission is in most card-status fixtures across the
suite — `card-link-state.mjs` (~39 sites), `cardReadiness.test.js` (~31),
`playlist-storage`, `connection-center-quality`, `screen-smoke`. They model a
ready card that reports no installed project, which no real card does. Harmless
until someone writes an authorization test against one. Logged in `TODO.md`.

---

## 2026-08-19 — The card that could never match: legacy fingerprints, and the Access wall around the update grant

**Topic:** Adrian's real gallery card (lw-b0fe81f61b44, firmware build 1306)
was "inaccessible": Setup phase 1 offered "Use this card's project" which
appeared to do nothing however many times it was pressed, and "Start secure
Wi-Fi update" died at a bare "Failed to fetch". Both were reproduced against
the physical card on the LAN and root-caused. Two different defects, one
session.

**Bug 1 — adoption worked, recognition was impossible.** The card reports
`projectRevision: 0` and an EMPTY `projectFingerprint` for the project it
genuinely holds — it was installed before fingerprint reporting existed.
Clicking "Use this card's project" adopted the project correctly (verified in
localStorage: same id, same 41-pixel strip on pin 18), but every recognition
path — `resolveCardProject` (regex-rejects empty fp as 'invalid'),
`markInstalled` (`exactIdentity` required a well-formed fp, so `verified:
false`), `installationMatch`, `deriveCardLifecycle.exactProject` — demanded a
well-formed fingerprint equality. So Setup stayed on phase 1 with the same
buttons and the identity row said "differs from open project" about a project
with an identical id. The button looked dead because success was invisible.

**The fix is a structural stand-in, not a relaxation.** An empty card
fingerprint verifies ONLY through the `studioFingerprint` the adoption
recorded — the structural hash of the project rebuilt from the card's own
readback — plus exact card id, revision, and project id agreement
(`markInstalled`, `reverifyInstallation`, `installationMatch`,
`legacyFingerprintBinding` in `deriveCardLifecycle`). A card that reports a
real fingerprint must still match it exactly; an empty fingerprint with no
recorded stand-in still binds nothing. Future Claude: do not "simplify" this
into accepting id-equality alone, and do not require fingerprints universally
again — either direction re-strands one class of card. The legacy state heals
permanently the first time a project is saved to the card (the new install
writes a real fingerprint).

**Bug 2 — the update grant lives behind Cloudflare Access, and the error was
a lie.** `/api/library/*` on led.mandalacodes.com is deliberately behind
Cloudflare Access until the native-account cutover
(docs/deployment-checklist.md runbook; LIGHTWEAVER_NATIVE_AUTH_READY is still
unset — verified live: /api/library/session 302s to
soft-band-fe5b.cloudflareaccess.com). PR #122 later put
`/api/library/firmware-update-grant` INSIDE that wall. A browser without an
Access session gets a cross-origin login redirect on the grant POST, which
fetch reports as bare "Failed to fetch" — a dead end. The card side was
healthy the whole time (challenge endpoint + CORS + private-network preflight
all verified against the real card).

**What shipped:** the grant client detects the redirect (`redirect: 'manual'`)
and names the owner sign-in; the update panel probes `/api/library/session`
before offering software authorization and defaults to the physical
card-button path (which needs no server at all — firmware requires a recent
physical BOOT press via `runtimeOwnerPairingAuthorized`) with "Open owner
sign-in" and "Check again" affordances.

**Not done, deliberately:** the native-auth cutover itself (owner bootstrap,
password ceremony, removing the Access rule) is Adrian's runbook, not a code
fix — and until it runs, ALL /api/library features (cloud project library,
accounts) still require an Access session in the browser. The grant was NOT
moved outside the wall: it must stay owner-authenticated, and pre-cutover the
Access wall IS the owner authentication.

---

## 2026-08-20 — Correction: the build number is the TOTAL commit count, not first-parent

**Topic:** The 2026-08-05 entry above says the build number is a "first-parent
Git depth" and records that plain commit-count was *rejected* because "merging a
10-commit PR would jump the number by 11 instead of 1." That is not what ships,
and has not been since the same day it was written. This entry corrects the
record; per the append-only convention the original entry stays as written.

**What is actually true.** `lightweaver/scripts/studio-release-identity.mjs:20`
runs `git rev-list --count <revision>` with **no** `--first-parent`, and its own
comment says so explicitly and forbids changing it. The correction landed in
`4be600c0` — "Make the build number the one GitHub shows" (#73), 2026-08-05 —
after the THINKING entry was appended. Neither `CLAUDE.md` nor the entry was
updated to follow, so the documentation described a design that had already been
replaced.

**Why the code is right and the doc was wrong.** The number exists to answer one
question: is the screen running what GitHub shows? GitHub's "N Commits" is the
total reachable commit count, not first-parent depth. Verified 2026-08-20 against
the live site and the API on the same revision:

- `/studio-release.json` at `led.mandalacodes.com` → `buildNumber 1367`,
  `sourceRevision a94f0fa4`
- `GET /repos/.../commits?sha=main&per_page=1` → `rel="last"` page **1367**
- `git rev-list --count HEAD` → **1367**; `--first-parent` → **536**

So first-parent would have put 536 on screen against GitHub's 1367 — the exact
failure the number was introduced to eliminate. The 2026-08-05 rejection reasoning
optimized for a pretty +1 increment, which `CLAUDE.md` itself already warns against
in the sentence immediately following: "neat increments are worthless if they match
nothing he can see."

**What changed here:** `CLAUDE.md:59` and the 2026-08-11 card-lifecycle plan doc
now say "total commit count". No code moved. Future Claude: if you find these two
disagreeing again, GitHub's number is the arbiter — check
`gh api "repos/<owner>/<repo>/commits?sha=main&per_page=1" -i` and read the
`rel="last"` page number. Do not "fix" the generator to first-parent; the
increment is supposed to be lumpy, because GitHub's is.

---

## 2026-08-31 — Compressing a screen found six defects; the CI blind spot is why they lived

**Topic:** A bounded UI pass — compress Card Home so "connected" and the
project name are not repeated across four surfaces — turned into six real
defects and two multi-week outages. The compression itself was an hour. The
rest of the session was what the compression uncovered, and the reason it had
gone uncovered is the finding worth keeping.

**What the pass actually was.** Card Home said "connected" in three places and
named the project in four, and rendered three buttons styled as the primary
action. It now has one status (the identity row) and one primary action (the
ladder's active task, with everything below it yielding). Detected state stands
down for any verdict the row and ladder already carry; the ready banner keeps
its doors and loses its prose; the four-way choice at the first decision point
is one recommendation plus a fold. `lifecycle.connectionLabel` splits the
identity row's vocabulary from the footer chip's, because "Save to card" is an
errand and Connection is a state — printing the errand in both put the same
sentence twice inside the row that had just been made the single authority.

**The six defects, and what they have in common.** Five of them were invisible
before this pass, and four were created by an earlier, structurally correct
decision — collapsing Card's tabs into one page:

1. Card Home crashed to the recovery boundary for any project with drifted
   wiring. `prepareCardDeployment` throws on an inconsistent project and ran
   bare in a render memo. Survivable while Settings was its own tab; fatal once
   Card Home mounts it inside a `<details>`, which renders children whether or
   not it is open.
2. Declining the light check stranded the owner on the step they had refused.
   `selectedStage` was a second store of the commissioning flow's stage, read
   once at mount. This is the SAME class as the 2026-08-07 routing entry, in a
   different file, twelve days later.
3. Opening Card Home silently revoked card-edit authority — a background probe
   cleared the grant and returned before re-issuing.
4. The Connect dialog offered a second connect over a live one, and (a
   generalisation found later) replaced every specific diagnosis with a generic
   "Connect this card", hiding the route to safe recovery from exactly the
   cards that needed it.
5. A Studio page with no opener claimed an adopted card bridge, firing a
   duplicate probe at a card mid-WiFi-handoff.
6. The `install-project` task rendered `null` — an active task with an empty
   box and nothing to press.

**The systemic finding.** Two of these had been live for weeks and nothing
caught them, because the specs that covered them are in `test:release-ui`,
which runs in `launch:check` and NOT on any pull request. Nineteen spec files
sit in that lane. The per-section pattern defect (`8b1fe864`, 2026-07-13) broke
the screen an owner touches most — per-section looks did not save, and Install
discarded them silently — and lived seven weeks while `test:unit` reported 2204
green, because only the fallback branch of `deriveSectionTargets` had unit
coverage. `patterns-v3`, `connection-center-quality` and `patch-board` are now
in `ci:browser-smoke`. Cost about three minutes per PR.

**The rule this session earns:** a green unit suite says nothing about a branch
no unit test enters. When a defect is found in a lane that PRs do not run, the
fix is not only the defect — it is moving that lane's spec into the gate, or
the next one takes another seven weeks to surface.

**Two things deliberately NOT done:**

- **Public Studio no longer writes a project to a blank card by itself.**
  `67ebba23` made Wi-Fi recovery clickless and, as a side effect, spent the
  one-shot blank-card authority unattended. Adrian's call: better to confirm.
  The split that survived is exact — a restoration ATTEMPT is recorded before
  any config is posted, so with no prior attempt the write waits for the owner,
  and with one the read-back reconciliation still runs on its own (it posts
  nothing, and leaving it to a button would strand an owner whose card already
  holds the project). Future Claude: do not "simplify" this back into one
  branch; the two cases differ by whether the card has already been written to.
- **No firmware release.** Studio source is embedded in the card bundle, so
  every visual change is technically firmware-sensitive; this shipped through
  the `firmwareBundleOnly` path with no VERSION bump, as the bundle-drift rule
  in CLAUDE.md intends.

**Method note worth keeping.** Three parallel agents worked disjoint file sets
and all three found real defects rather than retargeting specs — because the
brief in each case forbade making a red spec green by deleting what it
protected, and required a machine-readable pass count rather than a summary.
Two agents' claims did not survive checking and were corrected; one agent's
"this is pre-existing" was right and worth trusting only because it had
baselined it. Host contention invented failures twice, exactly as the
2026-08-20 entry warns; both times an isolated re-run was green.

---

## 2026-09-11 — Card Home is a status, not a staircase

**Topic:** Adrian opened Card Home cold and could not tell where he was, what was
clickable, or why "Open Patterns" appeared twice under a heading the size of a
billboard. Four visual options, then three more, were rejected before the real
question surfaced: what does the card journey actually require, in what order,
and what on the screen is only there because a ladder once needed it? Four survey
agents read the journey, lifecycle, install and pattern code; Fable synthesised.

**Convergent answer:** The screen is a status readout with doors, not a sequence
of steps. Only three things gate anything: the card must answer, the lights must
be counted on a known output, and the project must be written to the card. Placing
lights in the artwork gates nothing (install reads wiring, count, pin and colour
order only; pattern preview needs only a connected card), so Layout left the chain
and became an optional door. Every fact the owner might need to change (count,
colour order, supply amps, brightness, project name, release) is edited in its own
row at any time, with the same write the setup path uses. "Still to do" lists only
the unmet gates; a finished card shows none. One primary per page. The deeper
point: the old screen taught an order the product never enforced, and every
duplicate button and banner was that imaginary order leaking.

**Rejected paths, with reasons:**

- **Reordering the existing blocks (the first seven mockups).** Rearrangement kept
  every ambiguity: the owner still could not tell a readout from a button. Adrian's
  words: "the clarity is what's needed." Layout changes without a model change are
  not design.
- **A wizard that hides later steps until earlier ones pass.** Owners arrive mid-way
  (bench cards, legacy cards, cards blacked out by a bad colour order). Hiding the
  count editor from a card on step 1 is exactly the trap he named: "if I need more
  LEDs I need to do that immediately even if I'm on a different step."
- **Keeping artwork placement as setup phase 3.** The code proved it is not a
  dependency of anything. A required step that requires nothing is theatre.
- **Two facts modules (This card / Checks & recovery) stacked.** Health is a fact
  about the card like the count is; it became a row in the one module, and it
  remembers its last result so it is never a dead button.
- **A fixed doors bar on phones.** Built, then reverted: it covered the app's own
  status chip. A full-width row scrolls with the page instead.
- **Reading the power limit from the field the UI wrote to.** The screen showed
  "not set" while the card enforced 2000 mA, because two names existed for one
  value. The row now reads the one the card reads.

**The honest tensions left unresolved:**

- The Hardware fold still carries the colour-order picker beside the new colour
  keys in the facts row. A spec guards "one owner per question" on that picker, so
  removing it is a test-and-model change, not a delete. Two owners for one question
  is exactly what this session removed elsewhere.
- Setup on an installed card reconciles the count back to what the card holds, so
  the stepper only appears on bench, provisional or mismatched cards. Correct, but
  "Change count" on an installed card sends the owner to Wire, which reads as a
  detour.
- The design canvas rounds were judged on mockups that had no real data; two
  changes that looked right on the board (fixed doors bar, a kicker on the heading)
  were wrong on the phone. Mockups settle arrangement, not fit.
- `connect-simple.spec.ts:119` is red on main and was before this work. Untouched,
  unowned.

**Concrete next moves, in order:**

1. ~~Cut the journey to three gates; Layout optional.~~ Shipped (#272, #274).
2. ~~Status row with rename-in-place, three doors, facts module with in-row editors,
   health memory, folds side by side, phone layout.~~ Shipped through #283; live
   at Studio build 1862.
3. Adrian opens Card Home on the real gallery card and names what reads wrong.
   That is the only review that counts; the harness's twelve card states are
   models of cards, not cards.
4. Decide whether the Hardware fold's colour picker goes (and retarget the
   one-owner spec) or stays as the "check colours on the strip" tool.
5. Move `patterns-v3`, `connection-center-quality` and `patch-board` into the PR
   lane (owed since 2026-08-31, still owed).

**What this entry exists to prevent:** Future Claude reading this file: do not
reintroduce a numbered setup ladder on Card Home, and do not gate any editor on a
phase. If a screen shows "step N of M", the M must be the number of things the
code actually requires (three today), and every fact must stay editable from every
step. Before adding a phase, prove in code that something reads it.


## 2026-09-26 — Flashing has no account or physical-button gate

Adrian rejected owner sign-in for flashing after the no-button release. This
supersedes the August 19 decision to require owner authentication for the online
update grant. Flashing and reboot must not require an account or a physical
BOOT/RESET press. Private project-library access remains a separate feature.

The public `/api/firmware/update-grant` endpoint retains the existing card wire
format so cards already running grant-capable firmware can update without a
bootstrap flash. It signs the exact ephemeral card challenge without cookies or
an account; firmware/ticket integrity, card/project binding, and preserving
writes remain enforced. Readiness proves the configured signing key matches the
card's pin. The production gate verifies anonymous GET and a synthetic POST
signature, without contacting a real card. A missing signing configuration is
an incomplete rollout, not an owner-sign-in task.

## 2026-09-29 — Mirror sets play as one zone, not a copy step on the card

**Topic:** Adrian asked to mirror two strips, or two groups of strips, so a symmetrical piece plays the same thing on each side, 2-way or 4-way, whatever pins they use. Four surveys, one Fable synthesis, five builders.

**Convergent answer:** A mirror set is a named group of strips stored once at piece level (`layout.mirrorSets`). It compiles to ONE card zone with one range per member. The card already renders every range of a zone from LED 1 on one shared clock (`renderZone` → `renderZoneSlice`, main.cpp:1732, re-read before dispatch), so every card in the field plays a mirror set today. No firmware change, no capability flag, no signed release. The Studio preview copies the lead's colours onto the other members (`lib/mirrorFrame.js`), and baked recordings carry that copy, because they play on the card 1:1.

**Rejected paths, with reasons:**
- **A copy step at the card's logical-to-physical choke point.** It would re-implement what zones already do. It would silently overwrite Art-Net, WLED and HTTP-stream pixels on the twins. And it needs a config key, a capability flag and a signed release.
- **Stretching per-strip reflection points across strips.** Already rejected in `docs/music-reactive-plan.md:144`.
- **Putting a strip in wiring twice.** Breaks the duplicate-source checks in scene expression.
- **A flip switch on the set.** Direction comes from each strip's own LED 1, and the inspector offers "Flip to match" when a partner runs backwards. A per-range reverse in firmware stays a v2 option only if owners ask for it.

**Also decided:** The Patterns geometry chip "Mirror" is renamed "Fold" (Adrian: "keep Fold"), so "Mirror" means one thing in the product.

**Open tensions:**
- Colour-journey recipes read `globalStart`, so a twin can drift in phase on the card. Measure on the bench card.
- Strips with reflection points, or split across runs, cannot join a set in v1.

## 2026-09-29 (later) — Symmetry sides replace mirror sets; mirroring is chosen per look

**Topic:** Hours after mirror sets shipped, Adrian asked what 2-way and 4-way mirroring should feel like for someone who does not know the system, and added two requirements: some strips mirror while others play their own, and a mirror may apply to some patterns and not others. He also chose that a pattern should flow across all of a side's strips.

**Convergent answer:** Two layers. Layout says once which strips belong to which side, in flow order, with the rest "on their own" (this only describes the artwork). Each look on Patterns chooses "Mirror each other" or "Play their own". On the card each side is one continuous zone, and a mirrored look marks sides 2..n as copies of side 1 (`mirrorOf`, `mirrorFlip`), rendered after the source. Firmware 1.2.0, capability `symmetrySides`, gated in Studio.

**Why the morning's decision was reversed:** mirror sets compiled a set to one multi-range zone, which needs no firmware but fixes the mirror into the layout for every pattern and restarts the pattern on every strip. Per-look mirroring and flow across strips both need the card to know which zone copies which. The copy step rejected this morning (it would overwrite streams) is now safe because it runs only during internal rendering and never touches Art-Net, WLED or HTTP frames.

**Rejected:** a separate symmetry panel (the owner: "fit into the context of what's already there, not the island"); sides living only on the canvas (most of the work belongs in the sidebar); a per-strip "Mirror with…" checklist (v1, retired).

**Open:** recordings do not yet record which choice they were baked with; Pattern Lab's decimated preview does not map side flow.

## 2026-11-23 — Nothing on the card requires a touch

**Decision, Adrian's words:** "Nothing requires a touch on the card. When the artwork is installed, you're not going to be able to touch the card." Earlier the same day, about loading a recording: "It sounds like touching the card is a false limitation ... I won't always be able to touch the card."

**What this supersedes.** Since the owner-permission work, a card that holds a real project issued its owner permission (`/api/owner/capability`) only in the 30 seconds after a press on a card control, answering 403 "touch a card control to pair" otherwise. That one permission is what recordings (`/api/media/*`), the project store (`/api/projects/*`, save and delete), live frame streaming (`/api/stream/*`) and the owner path of the firmware update all present. The firmware update checked the touch a second time and wanted a confirmation nonce. Both checks are removed. This extends the 2026-09-26 entry (flashing has no account or physical-button gate) from flashing to every owner action, and it is consistent with 2026-06-16: the trust model is whoever is on the Wi-Fi.

**What still holds, unchanged.** Allowed page origin; exact card id, boot id, network identity, owner session and generation; the project head the caller believes the card runs; the 60-second lifetime; size and shape checks; the recording store limits. For a firmware update: the signed ticket is verified in preflight before anything is written, a downgrade is refused, the image must match the ticket's SHA-256 at commit and again on read-back, and the request must name this card, this boot and this project head. None of that ever depended on the touch.

**The controls stay controls.** BOOT and the dial still switch looks and are still reported in status. They authorise nothing.

**Honest cost.** Anyone who can load an allowed page while on the card's network can now save or delete a project, load a recording, stream frames or start a signed update without being in the room. That was already true of the ordinary look save (`/api/config`), which never used the owner permission. Future Claude: do not re-add a touch, a button press or a "confirm on the card" step to any owner action. If stronger protection is ever wanted, it has to be something a person standing away from a wall-mounted piece can do.

**Open:** Studio still shows "touch a physical control" prompts and sends a confirmation step; those lines belong to the Studio writer and are listed in the pull request. A card on older firmware still needs the touch, so Studio must keep working against both until the card update is out.

## 2026-11-25 — After a crash the card comes back to its saved look

**Topic:** Since the 2026-06 hardening, any panic, watchdog or brownout reset
started the card in warm white at 0.65 brightness, and raised the brightness
limit to 0.65 if the owner's was lower, until someone restarted it or chose a
look. The real card crashed once after 7.57 hours idle (2026-11-24) and would
have sat white all night.

**Decision (Adrian, 2026-11-25):** after an abnormal reset the card boots its
saved look at its saved brightness. Only a crash loop keeps warm white: the
start-up that just crashed had itself begun right after a crash, and crashed
again within 60 s (`lwCrashLoopDetected`, LightweaverCrashRecord.h). Firmware
1.2.8.

**Also settled, no change needed:** "a freeze should record where it froze" was
already true since 1.2.7. The loop task is on the task watchdog with
`trigger_panic`, so a stall goes through the wrapped panic handler, which
writes task, fault and backtrace into the crash record. The 7.57 h reset left
nothing only because it ran on 1.2.5, before the recorder.

**Left alone:** `runtimeRecoverLights` still lifts the limit to 0.65. It is also
the owner's own Recover lights button, where a visible light is the point; it
now only runs on a crash loop at boot.

## 2026-11-30 — Layout arrangements play on the card through zones, plus one "source-only" zone

**Topic:** Adrian asked for the card to play the Layers arrangements made in Layout, so the wall matches the preview, with no interaction from him.

**Convergent answer:** Most of it needed no new firmware. A layer is a continuous zone whose ranges are its strips in listed order; the card's pixel space already runs through every GPIO, so a line crosses GPIOs, and the symmetry-sides mirror already stretches between lengths with exactly the preview's rounding. The one gap: a mirror whose source layer is drawn by several zones (a sublayer or a strip with its own look). Firmware 1.2.16 adds `zones[].sourceOnly`: a zone that draws nothing and only names the source line's pixels, so `mirrorOf` can point at it. Capability `layerArrangements`, gated in Studio. Code: `lightweaver/src/lib/cardArrangement.js`; contract in `docs/layout-layers-design.md`, "How it plays on the card".

**Rejected, with reasons:**
- **Explicit source ranges on each mirror zone.** Cleaner to read, but `ZoneConfig` is pinned at 96 bytes because it is copied per RuntimeConfig; a flag bit in the existing `symmetryFlags` byte costs nothing.
- **Splitting a composite-source mirror into one mirror per source zone.** The stretch rounding of the parts does not equal the stretch of the whole, so the wall would drift from the preview by a pixel at the joins.
- **Raising the 6-ranges-per-zone limit.** Same struct pin. Neighbouring ranges are joined, so a layer wired in order is one range; a layer that still needs more stops the save with a sentence.

**Open:** the card holds one set of zones, so it plays one arrangement for every look: the first enabled playlist entry's when entries name one, else the one open in Layout. A playlist that mixes arrangements needs looks that carry their own zones, which is a firmware change. A nested mirror inside a mirror's source is copied first on the card (it shows), where the preview leaves it dark.

## 2026-12-01 — Each playlist entry plays its own arrangement; the wall can be checked

**Topic:** Adrian picked three of ten improvements: each playlist entry plays its own Layout arrangement on the card, a "does the wall match?" check, and a parts meter that counts exactly what a save sends.

**Convergent answer:** Firmware 1.2.18 adds up to 3 `zoneSets` (compact zones, ranges as flat start,count pairs) and `looks[].zoneSet`. Set 0 stays `zones[]`, chosen as the first enabled entry's arrangement, so a one-arrangement project posts byte-identical config. The swap happens when a look starts, before mirrors resolve; it blanks the LEDs and restarts the clocks, and the full base zones are kept to restore on return. Capability `lookZoneSets`, gated in Studio. `GET /api/frame` (capability `frameReadback`) returns the logical pixels with a 20-byte header; "Check the wall" compares `/api/zones` with the project exactly, mirror copies pixel for pixel with flip, and answers in one sentence. It writes nothing.

**Rejected, with reasons:**
- **Full zones per look.** `LookZoneConfig` is pinned at 68 bytes and the config must fit 3968 bytes of NVS; lean set looks carry appearance only.
- **More than 3 sets.** The byte budget, not the struct, is the limit; Raising it later is a firmware change. The save names the limit in a sentence.
- **A camera-based wall check.** The card already knows what it draws; reading its own frame is exact and needs no setup.

**Open:** other `prepareCardDeployment` callers (app.jsx, lw-pattern.jsx, cardSectionSync.js) don't pass capabilities, so a card saved with sets may read back as "differs" from those paths. Colour comparison covers static looks only, and the UI passes no expected colours yet.

## 2026-12-02 — Wi-Fi can be changed over USB on a card that holds a project; the card has its own name

**Topic:** Adrian asked why a card on the wrong Wi-Fi, with a project on it, could only be fixed by joining the card's own network and touching it. Two related gaps came out: USB Wi-Fi setup refused any card that was not fresh, and a card had no name apart from its project's. Firmware 1.2.21.

**Convergent answer, Wi-Fi:** A cable is physical possession, and the 2026-11-23 rule says nothing on the card may need a touch. So `scan` and `provision` now work over USB on a configured card, advertised by hello `usbWifiChange: true`. The change writes only the `wifi` key and a `wifiPrev` slot. A host test runs the real storage code against a keyed NVS adapter and shows no project, look, playlist or output key is touched. `freshInstallEligible` keeps its meaning (a blank card), and the identity match, busy guards, duplicate-delivery handling and secret scrubbing are unchanged.

**The fallback, which did not exist before:** Before the new credentials are written the old ones are stashed in `wifiPrev`. If the first join fails (the 15 s join timeout, or the station restart failing) the card restores the stash as proven, removes the slot, and rejoins the old network. Association with the new network, or the credentials being marked proven, discards the slot. A power cut is safe: the stash is written first, the restore rewrites `wifi` before removing the slot, and a kept slot is restored at boot. A damaged slot is removed. The web setup page and a Wi-Fi reset discard it. Studio then says "The card went back to its previous Wi-Fi, and your project is unchanged." and never says so for an older card.

**Card name:** NVS key `cardName`, at most 32 bytes of printable UTF-8, empty by default, kept through project saves, clears and firmware updates, cleared only by a factory reset. Set by `POST /api/card-name` under the usual origin allowlist and exact-write guard, with no touch. Reported in status, firmware-info and the USB hello, capability `cardName`. Display rule, one function: the card's own name, then this browser's label, then the account name, then the project name or fallback.

**Rejected, with reasons:**
- **A touch or confirm step for the change.** Contradicts 2026-11-23; the cable already proves presence.
- **Reusing the project name as the card name.** A project save or clear would rename the card. The legacy `cardName` that older sources used for the project is ignored unless the card advertises the capability.
- **A longer retry window before rolling back.** The card would sit off the owner's network for longer; one failed join is the signal.
- **A bridge relay for the name.** Direct writes cover the owner at the card; a relay is its own trust surface.

**Open:** the rollback and the fenced rejoin after it are proven in host tests only; they need one bench run on the physical card (a deliberately wrong password, then watch it return). A slow join over 15 s rolls back, which is the intended trade. The quiet "Change Wi-Fi over USB" entry sits only on the flash screen, not Connection Center.

## 2026-12-03 — A comp is a reference to an arrangement, not a saved copy

**Topic:** Adrian: "the two sections need to reflect each other, the pattern and
the pattern in the playout. When one is tuned, can it be saved in Layout as a
comp and show in Patterns?" Layout's arrangements (layers with swatches) and the
Patterns/Playlist side (looks, sections) were two descriptions of one wall that
drifted apart.

**Decision (live model):** a comp IS the arrangement record, referenced. The
playlist entry holds `{ type: 'comp', groupingId }` and nothing else; the card
look is compiled from the arrangement at save time as an ordinary combo look.
Tuning in Layout or in Patterns writes the same record (`setLayerLook`,
`updateSwatch`), so the two screens cannot disagree. No firmware change.

**Rejected, with reasons:**
- **A snapshot copy saved as a look.** It is what already existed (saved looks)
  and it is exactly how the two sections drifted. The code keeps "Save a copy
  as..." (`addGrouping`) so a frozen copy is one menu item if Adrian wants it.
- **A second store for comp tuning on the playlist entry.** Per-entry `tuning`
  already exists for speed, hue and brightness, and still applies to a comp. A
  comp's patterns are the arrangement's; copying them onto the entry would be a
  second source of truth.

**Also recorded:** an older Studio build drops `type: 'comp'` entries when it
normalises a playlist (unknown type), so a project saved with comps and opened
in an old build loses those entries there. Studio is a web app that updates on
load, so this is accepted. Open: copies made by "Save a copy as..." each take a
card zone set (limit three beyond the live one) because zone ids follow layer
ids; merging structurally equal copies needs an id remap.

## 2026-12-12 - A registered keeper is a Lightweaver keeper

**Topic:** Adrian wants the pieces, their lights and their owners to be one
system, not islands. The art registry already records who keeps each plate, and
Lightweaver already has artworks with customer access. The question was how a
keeper gets access to the lights of their own piece without anyone typing in a
grant.

**Decision:** The registry plate is the one record of who keeps a piece.
Lightweaver reads it and never copies it. An artwork carries an optional
`registryCode`. On each request from a customer, Studio's server asks the registry
which plates that person keeps (through the person id their account already
stores) and shows them the artworks carrying those plates. A first sign-in by a
registered keeper creates their customer account. The reader only SELECTs, and
any failure means no extra access.

**Rejected, with reasons:**
- **Copying keepers into Lightweaver's own tables at sign-in.** It goes stale the
  moment a piece passes to someone else: the old keeper would keep the lights
  until someone remembered to remove them.
- **A signed HTTP call between the two sites.** More moving parts (keys,
  rotation, a second failure mode) than one read-only D1 binding in the same
  Cloudflare account.

**Open:** The `REGISTRY_DB` binding has to be added in the Cloudflare dashboard on
the Lightweaver Pages project. Until it is, nothing changes. Access follows the
registry on the next request, so a transfer of a plate moves access with it
without any Lightweaver step. Hand grants stay for people the registry does not
know.

## 2026-12-15 - The light on a piece, and finding the person on a direct Google sign-in

**Topic:** Adrian wants the pieces, their lights and their owners to be one system.
Two server pieces followed from the registry work: the art site should be able to
show what light a piece plays, and a registered keeper who signs in with
Lightweaver's own Google button should be recognised, not only one who comes
through mandalacodes.com.

**Decision, the light:** Saving a version for an artwork that carries a plate also
writes one small public record into the registry's `piece_lights` table: a name
(at most 80 characters) and up to six colours. The client sends it with the
version (`light` on the publish route), because the client already resolves look
names and colours; the server validates strictly and writes after the version is
recorded. The writer is its own file and can never fail the request.

**Decision, the person:** A direct Google sign-in looks the Google subject up in
the registry's Better Auth `account` table (SELECT only). That person id is stored
on the sign-in row when it is empty and never replaces a stored one, and it lets
the existing keeper-account rule run. The mandala flow is untouched.

**Rejected, with reasons:**
- **The server derives the light from the stored project.** The client already
  resolves names (playlist labels, saved looks) and colours (the pattern palettes);
  repeating that on the server would be a second copy of code that drifts.
- **A pairwise id for the Google person.** Not needed: Google's `sub` is the same
  across OAuth apps of one person, so Lightweaver's subject matches the one the
  registry stored.
- **Letting the light write fail the version.** The light is a courtesy to another
  site; the version is the record of what the card plays.

**Open:** An arrangement or a recording has no pattern colours of its own, so it
goes out with its name and no colours (an invented colour would be a guess shown
as fact); real colours for those need a sampled frame.
The art site's table and readers are built by another team; until the binding and
table exist nothing is written.

## 2026-12-15 - Customers get a list, not a hidden Studio

**Topic:** A signed-in customer saw the whole maker's Studio. Adrian wanted a
simple home for them.

**Decision:** A customer sees one screen, "Your pieces", and the opened piece's
Card Home. The gate is a strict route (`isCustomerHome`, `viewOptions` in
`v3/app.jsx`): the URL hash may name only the screens listed for a customer, so
there is still one store of the current screen and no second "customer mode"
flag to drift.

**Rejected, with reasons:**
- **Hiding maker buttons one by one.** Twenty-odd screens navigate by assigning
  the hash directly, so every one would need its own check. Narrowing what the
  hash may name covers them all at once.
- **Gating every customer.** Customers with projects assigned to edit (the older
  draft flow) and people opening a shared link have no artworks and need the
  Studio. They keep it. Revisit when the draft flow is retired.

**Open:** the footer chip (card status, Studio build) still shows on the list
screen. The older customer specs that used Projects now go through the list.


## 2026-12-12 — A piece in someone's home never contacts the internet

**Topic:** Three artworks in Austin, Adrian in Bali. The first plan had each
card check in with the website so versions, looks and card updates could be
sent with nobody on site. Over two days Adrian narrowed it: first no 30-second
check, then one lasting connection with pushes, then neither.

**Decision, Adrian's words:** "I want to be respectful to the customers. This
is why I don't want to set something up where my art piece is polling the house
again and again. I think the manual refresh through the app when they connect
to the art piece makes sense."

**What it means.** The card makes no internet traffic of its own. The app, in a
browser a person opened on the piece's Wi-Fi, asks the website whether a newer
version or a card update exists, and the person presses to load it. Running
several pieces together is done by one app session on their local network.
Contracts: `docs/remote-artworks.md`, `docs/artwork-refresh.md`.

**Honest cost.** A change made far away waits until someone opens the app near
the piece. With nobody there, nothing changes.

**Rejected, with reasons:**
- **A timed check from the card.** Background traffic on a customer's network.
- **One lasting connection with pushes.** Less chatter, but still a piece that
  talks to its maker from inside a home. Chosen on 2026-12-11, withdrawn the
  next day.
- **Card self-update.** Same reason; the 2026-07-26 entry stands. Updates stay
  app-initiated.

**What this supersedes:** nothing shipped. Stage 1 (artworks, places, access,
"Load version N", Studio build 3326) already works this way. This extends the
2026-05-28 rule of thumb: accounts and the library are fine because a person
uses them; the card stays a local device.

**Open:** the player has no sign-in, so an owner without an account cannot yet
load a new version; the plan is a read-only artwork token in the installation
link. Linked playback and a ripple across pieces need a shared time that the
app would hand to the cards, which is a card software change.

Future Claude: do not re-propose a card that polls, holds a connection, or
phones home for updates, including "only a tiny keep-alive". The trigger to
revisit is Adrian asking for control with nobody on site and accepting traffic
from the piece. A relay device on site that keeps the card itself offline was
not taken but does not break this rule.

## 2026-12-15 - The art site's staff list opens Lightweaver; plates are picked, not typed

**Topic:** Two small follow-ons to the registry work. Setting an artwork's plate
meant typing an eleven character code from memory. And the people who work for
Adrian are already listed on the art site, so a second list of who may open
Lightweaver would drift from the first.

**Decision, plates:** The Edit form searches the registry's plates by code or title
and lists up to 50. Picking fills the code; a hand-typed code still works and an
empty list is an ordinary answer. The route is owners and workers, SELECT only,
and answers an empty list for any failure.

**Decision, staff:** The art site's `staff_members` table is the one record of who
is staff. A Google-verified email on it, with no account here, gets a `worker`
account at sign-in (list roles `admin` and `worker` both map to worker; an owner is
only ever made by hand). The account is marked with the listed email, and every
request asks the list again: not listed, or unreadable, means signed out. Hand-made
accounts carry no mark and are never touched. This is the 2026-12-12 rule again:
read it, never copy it.

**Rejected, with reasons:**
- **Copying the list into Lightweaver at sign-in.** A person removed on the art site
  would keep access here until someone remembered to remove them.
- **Mapping the list's `admin` to owner.** Owners can change places, artworks and
  who sees what. That stays a hand decision.
- **Checking the list only at sign-in.** A session lasts weeks, so removal would not
  bite until it ended.
- **Creating accounts from the email-code flow.** That flow has never created an
  account, and a code to an unproven mailbox is a different trust question.

**Open:** A marked account is gated whatever role it later holds, so promoting one by
hand does not free it from the list. The staff table is built by the art site and
the migration `0012` must be applied before a first listed sign-in. A per-request
read costs one D1 query for marked accounts only. Catalog works have no title in the
registry's own table, so the picker shows their piece id until the art site says
more.

## 2026-12-15 - A private link lets the phone player load a new version

**Topic:** Owners of a piece use the phone player and have no account. Under the
2026-12-12 rule the card never asks for anything, so an owner needs a way to
bring a new version to their own piece.

**Decision (Adrian asked Claude to decide his open list, 2026-12-15):** each
artwork can have one private link. It is the normal player link with one more
field in the part after `#`. The website stores only a hash, the maker can turn
it off, and it opens one artwork: read the sent version, report what was
loaded. The player asks once on a press and writes only on a second press.

**The card part is parked, not shipped.** Today's cards refuse a project write
from the player's origin. The patch `client-project-load` in `firmware-queue/`
opens exactly `POST /api/config` and the `config` bridge message for that
origin, and advertises `clientProjectLoad`. It rides in the 1.5.0 release after
a bench run. Until a card says it has this, the player says the piece needs a
card update first and never tries the write.

**Rejected, with reasons:**
- **A sign-in for owners.** They hold the piece; an account to press one button
  is friction, and the 2026-05-28 entry still argues against it.
- **The token in the query string or a path.** It would reach server logs. It
  travels only in an Authorization header.
- **The player writing wiring changes.** The card would stage them for a light
  check the player cannot run. Such a version is left to Studio, with a plain
  sentence.

**Also:** on screen a saved setting of a whole place is a "mood". "Scene" stays a
rejected word (GLOSSARY.md); code and routes keep the name scene.

**Open:** the player's entry file grew by about 87 kB when it gained the lazy
load of Studio's save code; not traced. No real card and no deployed site has
run this path yet.

## 2026-12-15 - Pieces play in step because the app hands them a time

**Topic:** Three pieces in one home should be able to play one look together, and
a change should be able to ripple from the middle piece outward. Under the
2026-12-12 rule the cards may not talk to anything by themselves.

**Decision:** The time comes from the app, on a press. Two layers:
- Today's cards: a ripple is ordinary writes spaced by the open panel (the start
  piece first, each ring one step later). "Send a glow" dips each piece to 35
  percent of its own brightness and puts it back; it never raises a brightness.
  A brightness sent to `/api/control` is not stored on the card, so this wears
  nothing.
- Cards from the next release: `POST /api/control { clockMs }` sets every zone's
  animation clock (capability `sharedClock`, parked as
  `firmware-queue/patches/place-shared-clock.patch`, contract in
  `docs/place-shared-clock.md`). The panel sends it after a look or a mood,
  because a new look starts the card's clock again. In a ripple the outer pieces
  get an earlier time, so the same look arrives later the further out it is.

**Rejected, with reasons:**
- **Cards finding each other and agreeing a time.** Traffic of their own on a
  customer's network, which the 2026-12-12 entry rules out.
- **A time server.** Same reason, and the cards have no clock that needs to be
  right; they only need to agree.
- **Storing the time or the ripple on the card.** Nothing is written; a restart
  simply runs each card on its own clock until someone presses again.

**Open:** not compiled for the card and not on a card. Cards drift apart again
over time (separate crystals), and nothing corrects that until the next press.
Colour journeys, the Breathe overlay, recordings and streamed frames do not read
this clock. Earlier the same day the plan was to wait for real-card proof of
"All together" first; Adrian asked for the whole thing built tonight, so it is
built and unproven.

## 2026-12-15 - Why the phone player's first file grew when it learned to load a version

**Traced (closes the open point in the private link entry above):** the player's
first file went from about 390 kB to about 478 kB although the load step is a
separate file fetched only on a press. Every large module in the first file
(`patterns-library`, `cardRuntimeContract`, `wiringCompiler`, `cardStoragePayload`,
`patchBoard`) was already reached from `clientTransport.js` before the change.
The bundler keeps one copy of a module, in the file that needs it first, so the
parts of those modules that only the load step uses now ride in the first file.
This reading is from the import graph; the old build was not opened module by
module.

**Left as it is.** It is not dead code. Cutting it means splitting those shared
modules so the player's everyday path imports only what it uses, which touches
files every Studio screen depends on. Worth doing only together with a wider
trim of what `cardRuntimeContract.js` pulls in.

## 2026-12-16 - A worker on site may add pieces; only an owner changes or removes them

**Topic:** The three Austin cards have no ids yet and Adrian is not there. The
person who flashes them has a worker account, and until now only an owner could
create a place or a piece, so that person could not register what they flashed.

**Decision:** A worker may add (create a place, create a piece, with the card id
and where it was seen). Only an owner changes, moves, re-cards, renames or
removes a place or piece, or changes who sees it. Server: the two create routes
and both stores accept a worker through a separate helper, so update and delete
still refuse one with 403. Studio: the Artworks list and the Card Home row
"This card is not one of your pieces yet" show for a worker, with no Edit
control. Nothing else about roles moves; customers are unchanged.

**Rejected, with reasons:**
- **Lending the owner sign-in to the helper.** It hands over everything,
  including who sees what and the ability to remove pieces.
- **A one-time setup link with no account.** A new unauthenticated write
  surface for something an existing role already covers.

**Open:** A worker can add a wrong card as a piece, and only the owner can remove
it. Nothing here has run against a real card.

## 2026-12-16 - A registered holder may sign in with an email code

**Topic:** A holder of a piece gets the lights of that piece without anyone
typing a grant (2026-12-12). Until now that needed Google, because only a
Google sign-in could create the customer account. The art site lets a person
make an account with an email and a password, so a holder may have no Google
account at all, and Lightweaver then had no way in for them.

**Decision:** Asking for an email code creates the customer account when three
things hold: the registry's own sign-in has verified that mailbox, that person
holds a plate now, and an artwork here carries that plate. The account is made
before the code is proven. Nothing opens it but the code sent to that mailbox,
at most one can exist per registered holder, and what it shows still follows
the registry on every request. The answer to the browser is the same as for an
unknown email.

**This narrows the 2026-12-15 rejection** ("Creating accounts from the
email-code flow"). That entry was about the staff list, where an email on a
list proves nothing about the mailbox. Here the registry has already verified
the mailbox, and a code to it proves the same thing the art site's own email
sign-in proves. Staff accounts still need Google.

**Rejected, with reasons:**
- **Creating the account only when the code is entered.** Cleaner, but the
  challenge row needs an account id, so it means a table change applied by hand.
- **Telling holders to use Google.** A person who claimed their piece with an
  email and a password would be asked for a second kind of account.

**Open:** nothing has run against the live registry. A holder whose registry
email differs from an email already on a Lightweaver account gets no second
account (one person, one account); they sign in the way they did before.

## 2026-12-18 - Bank 2: 48 pattern names become their own pattern, as data

**Topic:** Adrian finds the card patterns too fast and too alike. Measured: the
first thirty are loops of 2 to 8 s at 1x, and 102 bank names were aliases of them.

**Decision:** One new engine on the card and in Studio, with each pattern as a
row of numbers (`docs/pattern-bank-2.md`). Time enters through hash noise, so
nothing loops. Capability `patternBank: 2`; a card without it gets the old alias.

**Rejected, with reasons:**
- **Building them as the existing layered recipes.** That engine uses FastLED's
  8-bit noise, which Studio does not have, so the preview could not match; it
  wraps every hour; its sparkle is a hard on or off every 50 ms; and recipes
  take registry slots and project bytes.
- **One C++ function per pattern.** Code per name, and a second copy to keep in
  step in Studio. The table is generated from Studio's file instead.
- **Making Studio treat the names as real for every card.** Studio deploys in
  minutes and the card update waits in the queue, so for weeks every card would
  be an older card. Everything defaults to the old behaviour and follows the
  card's capability.

**Open:** not compiled for the ESP32 (the build tools could not be downloaded
here) and not timed on a card. Callers of the config builder that pass no
capabilities resolve the names the old way, so a bank 2 card may read back as
"differs" from those paths (the same gap the 2026-12-01 entry names).

## 2026-12-22 - What a stranger sees first

**Topic:** The bare address showed a sign-in card. A stranger could not tell what
Lightweaver is. Adrian saw three drafts and asked for the first one to be built.

**Decision:** The first page is one lit piece, drawn live, that is taken apart as
the reader scrolls: the cut lines, each light in its place, the patterns, then the
wall. It is for two people: makers by invitation, and people who own a piece. It
ends in those two doors. It is always dark, whatever the Studio theme, because it
shows light. Only a first visit gets it, and it is not in the card's own bundle.

**Rejected, with reasons:**
- **The Studio screenshot as the lead.** It speaks to any maker, and the Studio is
  not open to any maker yet.
- **Only a quieter sign-in card.** It still does not say what this is.
- **A name or a link to Adrian's other sites.** His 2026-12-12 rule: the sites are
  joined behind the scenes, not in front of the public.

**Open:** the piece is a drawing. A photo or film of a real one should replace it.
The marketing look stops at this page; the Studio keeps its own rules.

## 2026-12-22 - One page takes a piece from the bench to its owner

**Topic:** Adrian wanted a short, repeatable way to build, test and hand over each
new piece. He saw four mockups and chose "Build all of it".

**Decision:** Each artwork has a page (Home, Artworks and places) with eight checks
in three groups: Build, Test, Hand over. Whatever can be known ticks itself from
the artwork (lights, looks, card build, plate, claimed). Only what a person or a
test found is stored (`artwork_checks`, migration 0017). It keeps the 2026-09-11
rule: a status, not a staircase. Nothing gates anything.

**The overnight test needs no card update.** Pull the plug, plug it back in,
leave it on. `/api/status` already says the start-up id, how long it has run, why
it started and the last crash, so Studio compares before and after. One night
proves both that the piece comes back by itself and that it stays on. Studio reads
the card while a person has the page open; the card contacts nobody (2026-12-12).

**The printed card put Wi-Fi in the wrong place.** It was under "If the Wi-Fi
changes", but a delivered piece always meets a new Wi-Fi. Joining is now step 2,
before the code.

**Rejected, with reasons:**
- **Storing every check as a tick.** A stored tick goes stale the moment the
  strips, the plate or the card change. Stored results carry what they were true
  for (light count, plate, card id) and stop counting when that changes.
- **A separate soak test and restart test.** Two visits for what one pulled plug
  and one night already show.
- **Letting a software restart start the test.** Only a real power-on proves the
  plug was pulled.

**Open:** not run on a real card yet. "Invite the owner" opens the art site's
registry and ticks when the plate is claimed; claiming is still off
(livingLegacy).

## 2026-12-22 - A dark piece: a person tells the maker, the card never does

**Topic:** A piece goes dark in someone's home. What do they see, and how does
Adrian find out? He approved the drawn design and asked for all of it.

**Decision:** Two facts find the cause: is it lit (only eyes know) and does the
card answer (only the phone knows). The player asks the first when the second
is no, walks through a restart, and offers "Tell the maker". A report is saved
first and emailed second, so a lost email is not a lost report; every open one
sits at the top of Artworks. Contract: `docs/dark-piece.md`.

**Rejected, with reasons:**
- **The card reporting by itself.** The 2026-12-12 rule: no traffic of its own.
  The honest cost is that if nobody looks, Adrian does not know.
- **An account for the plate's way in.** A guest standing at a dark piece should
  not sign up for anything. The email they type is the only thing asked, and
  the route is limited per address and per plate.
- **Watching every piece's last-seen time and warning when it is old.** An owner
  who has not opened the app for a month would look like a broken piece.

**Open:** not tried on a real card. That a restart brings the saved look back is
read from the firmware source, not seen. The early warning needs two power
losses among the card's last three crash records.

## 2026-12-23 - An owner's looks are laid over the piece, never written into it

**Topic:** Adrian wants the person who lives with a piece to choose from looks he
likes, add and remove them, make their own and build playlists, "without messing
the whole thing up or knowing all about the software". He settled where: "the
internet is the top and the fallback is directly from the card."

**Decision:** What an owner does is a separate record per artwork (looks added,
removed, renamed, ordered; made looks; playlists) with no field for strips,
wiring, power or layout. The card gets the maker's version with that record laid
over it. So an owner cannot break a piece, "as it arrived" is always one press
away, and a new version from the maker keeps the owner's changes.
Contract: `docs/owner-looks.md`.

**Rejected, with reasons:**
- **Giving owners a draft copy of the project.** They could then reach wiring, and
  the maker's next version and their copy would drift apart.
- **Showing the whole pattern library.** Too many, many too fast. Owners get a
  short collection (`lib/ownerCollection.js`), 24 for now, picked by Claude and
  open to Adrian's swaps.
- **A cut-down Studio for making looks.** Four choices (colors, movement, pace,
  size), slow and soft by construction. The choices are stored, not the recipe, so
  a look can be opened and changed again.
- **These screens on the card's own page first.** It needs a card update, and an
  owner's changes would live only on the card.

**Later the same day, two screens for one playlist:** Adrian wants the website and
the card's own page to feel like one. The card's list is the shared one; the
website remembers what it sent and takes over a change made at the card. Rejected:
the last writer wins (an edit made at the wall would vanish on the next visit) and
storing every website playlist on the card (it holds one).

**Open:** not run on a real card. An iPhone cannot use these screens yet, only the
card's page. A maker's save from Studio replaces the owner's looks on the card
until the owner presses once to put them back.

## 2026-12-24 - The signature collection: patterns that know where a light sits

**Topic:** Adrian chose "a signature pattern collection: about 40 new looks made
for light on carved wood". Banks 2 and 3 already hold 70 slow patterns, and all
of them see the piece as one line.

**Decision:** 43 looks on one new engine that finds a light by its place in the
piece, from the position table shape patterns already send. Rings are rings and
fire rises. Still data, one engine on both sides, compared light by light.
Contract: `docs/signature-patterns.md`.

**Rejected, with reasons:**
- **Forty more rows in the bank 2 engine.** On a line they would be recolored
  cousins of the 70. The missing thing was the shape of the piece, not colors.
- **Recorded films of each look.** They fit one piece, cost storage on the card,
  and lose speed, color and hue.
- **Simulated particles for fireworks and embers.** They carry state, so the
  preview and the card would drift apart. Every spark here is worked out from the
  time alone.

**Open:** not seen on LEDs, and not timed on the card (about twice the work of
bank 2 for each light, measured on a computer). The colors were judged on a
screen, where deep amber looks different from a real strip.

## 2026-12-25 - Finding the lights in a phone film

**Topic:** Adrian picked "Map lights with a phone camera: film a piece and Studio finds every
light" as number 8 of ten ideas.

**Decision:** The lights play a colour code and the phone's own camera films it. Every light says
its own number, so nothing has to be guessed from shape. It needs no card update, because it is an
ordinary live stream. Contract: `docs/camera-map.md`.

**Rejected, with reasons:**
- **Lighting one LED at a time.** Simple, but ten minutes for 600 lights, and a card that hiccups once shifts every light after it.
- **A code of on and off.** Dark lights cannot be followed, so a shaking hand loses them. With
  colours that never repeat, every lit light stays lit and marks its own beat.
- **Filming inside Studio on the phone.** An iPhone cannot reach the card from the website, and the
  phone's own camera app films better. A file works from every phone.
- **Asking the person to mark corners.** The strip already is a ruler: its lights are evenly
  spaced, and that gives the angle and the true size.

**Open:** proven on made-up films, not yet on a real piece.

## 2026-12-25 - Lost work can be brought back, and it was practised

**Topic:** A drill on throwaway copies asked whether a lost project, card or
account comes back. The old "master backup" brought back projects and nothing
else, stopped working at 8 MB, and failed whole when one document was unreadable.
Deleting a project erased its documents at once, so turning the database back
could not bring it back. An empty library had no way to get a first owner. A
broken card could not be replaced from the Artworks list, and the new card was
said to hold the version the old one held.

**Decision:** One full backup file with everything a person would miss, read and
restored in small steps. A restore only adds. Deleted projects wait 30 days,
matching Cloudflare's own window. Guide: `docs/recovery.md`.

**Rejected, with reasons:**
- **A restore that makes the library equal to the file.** It would erase work
  newer than the backup, on the worst day to make a mistake.
- **A `deleted_at` flag for deleted projects.** Every query would have to
  remember it, and it needed a live database change. A note in the document store
  needs neither.
- **An emergency owner page or key on the website.** A second way in for anyone.
  The Cloudflare account already is that key, so a script prints the lines for it.

**Open:** the backup is still a button press; nothing makes one by itself. Not
tried on the live library or a real card. The art site's registry was not part
of this drill.

## 2026-12-25 - A piece that knows the time of day

**Topic:** Adrian picked "It knows the time of day": bright at dusk, a low ember late
at night. He expected it to need a small clock part.

**Decision:** The part is optional. A card keeps time from its own crystal while it is
plugged in, also through a restart, so the phone that opens the piece is enough to
set it. Only a power cut loses the time, and then the piece plays as it always did
until someone opens its page. With a DS3231 clock part it comes back by itself. The
day is kept on the card. Contract: `docs/day-light.md`.

**Rejected, with reasons:**
- **Asking the internet for the time.** The 2026-12-12 rule: the card makes no traffic.
- **Guessing the time after a power cut** (the last known hour, or a dim middle). A
  piece that sits dim at noon looks broken, and a guess shown as fact is worse than
  playing as usual.
- **A light sensor instead of a clock.** The piece's own light and a lamp in the room
  would fool it.
- **Keeping the day in the owner's set on the website.** Changing it would then need a
  project write and a restart, and the card and website could disagree.
- **A free curve or a list of times.** Three parts and four lights is a day anyone can
  set in a minute.

**Open:** not compiled for the ESP32 and not on a card or a strip. How low 15 percent
looks in a dark room needs eyes.

## 2026-12-25 - Finding a dead light by asking, and a sheet for feeding power

**Topic:** A dark strip on a finished piece was found by poking at it, and where to
add power was worked out by hand. Guide: `docs/repair-and-power.md`.

**Decision:** Two windows in Layout's File menu. "Find a dead light" shows half of a
strip in white and asks if all of it is on; each answer halves what is left. "Power
sheet" is one printed page with numbered feed points, worked out from the wiring.
Feeds that most looks need are solid; the ones only an often all-white piece needs
are open circles. It is advice (2026-12-02): nothing blocks, dims or saves.

**Rejected, with reasons:**
- **Reading the fault from the card.** The data line runs one way. A card cannot know
  that a light is dead, so a person has to look.
- **One spacing rule ("every 5 m").** It is wrong for 5 V strip and for dense strip.
- **Sizing only for all white.** Adrian hardly ever runs that, and it asks for wires
  most pieces never need.

**Open:** worked out, not measured. Not tried on a real strip. The app's usual 12 mA a
light is a 12 V figure; the sheet uses 50 mA for 5 V strip, but Card Home and Wiring
still show the 12 mA range for it.

## 2026-12-25 - Brainwaves choose the colour, the breath moves the light

**Topic:** Adrian wants a Muse headset to change a piece's colours, joined with guided breathing.
"Listens to" could already feed brainwaves into the sound reactions, but the change was subtle.

**Decision:** Brightness belongs to the breath alone and colour to the state of mind alone. That is
what makes a large, clear colour change safe. It also gives a full session with no headset.
Contract: `docs/breathe.md`.

**Rejected, with reasons:**
- **Turning up the brain input of the sound reactions.** They move brightness, so stronger means
  closer to flicker.
- **Fixed thresholds for calm or focus.** Heads and headbands differ. The first 12 seconds of each
  session are the measure.
- **Making the headset required.** Adrian has none, and most owners never will.

**Open:** never run on a real headset, card or strip.

## 2026-12-25 - Sound moves across the piece instead of pumping it

**Topic:** Adrian: "sound responsivity can be much, much higher." Measured first: the
delay was fine. Voices and high notes hardly counted beside the bass, and all six
reactions were one brightness for the whole piece.

**Decision:** Each part of the sound gets its own range, and every light answers from
where it sits: drums from the middle, a melody note on one petal, voices climbing as
colour, high notes as sparks. One guard keeps every rise to three a second. Contract:
`docs/sound-motion.md`.

**Rejected, with reasons:**
- **Turning the old reactions up.** They would still all look alike, and stronger
  whole-piece pumping is exactly the flashing that can harm people.
- **Letting music change the speed.** Speed jumps look like faults, and the pattern
  clock is shared.
- **Making custom reactions move too.** They are a table of links a person set by
  hand; changing what they mean would change saved work.

**Open:** not tried with a real microphone, real music or real lights. The card's own
version is written and parked, its numbers match Studio's, but it has not been compiled
for the card or timed on one.

## 2026-12-25 - Stage is a view of Layout, and it adds no second sound engine

**Topic:** Adrian asked for standout features: play the piece live from an iPad,
music by instrument, a look made from a voice, a piece that follows the room.
He then asked for all of them, joined well, in the look Studio already has.

**Decision:** One full-screen view of Layout called Stage (`#screen=layout&stage=open`,
View menu and the tool strip). Its five sources are Hands, Music, Voice, Room and
Breath. Hands is Paint live. The pads are the comps of the open arrangement. Music
makes every look answer through the sound engine for as long as Stage is open
(`lib/stageReact.js`) and stores nothing on a look. Contract: `docs/stage.md`.

**Rejected, with reasons:**
- **A separate Stage screen with its own canvas.** A second copy of the piece
  would drift from Layout, and the live stream to the card already reads Layout's frame.
- **Stage drawing its own beat pulse.** Built first, then removed: two pulses on
  one piece double the brightness changes and step around the one guard that keeps
  rises to three a second.
- **Night dimming inside Room.** The clock belongs to the Day tab.

**Open:** never run on a real iPad, card, microphone or song. Following the room
with no screen near needs the card's microphone, which is not wired. The
three-rises guard is per source, not over the joined frame.

## 2026-12-25 - One way in for an owner, and the light comes first

**Topic:** An owner met two different first evenings: the printed card opened the
phone player with no sign-in, and the maker's link asked for an email before
anyone could touch the light. Adrian chose one path, glow first, with an email
asked for only when someone keeps a look they made. He saw a clickable draft and
said "Yeah, ship this."

**Decision:** The printed card and new private links open one page on the Studio
site. It finds the piece on the home Wi-Fi, turns it on and plays its looks with no
account. Keeping a made look asks for the email. Contract: `docs/owner-looks.md`,
"Before signing in".

**Rejected, with reasons:**
- **A new public route that says what a piece looks like.** It would let the real
  shape be drawn before sign-in, but anyone could then ask the website about any
  plate. A plain ring is drawn instead.
- **Changing where old cards and links go.** They are printed and sent already; they
  keep opening the phone player.
- **Playing an unkept look on the wall.** It would need the piece to restart twice.

**Open:** not walked with a real piece or a real iPhone. The art site's "Open the
lights" link carries only the plate, so it still asks for the email first.

## 2026-12-26 - Three squares are one wall, and the wall is a view of a place

**Topic:** Three square pieces of 400 lights each hang side by side on their own cards.
Adrian wants to say which is left, middle and right, lock them together and play one
pattern over all three. He approved a drawing of it.

**Decision:** The wall is a view of a place, not a second Layout. The order is the
artworks' own position. One lock switches All together between one wall and pieces on
their own, and a full screen wall view (`wall=<place id>`) shows the real lights. The
lock is kept per browser for now. Contract: `docs/place-set.md`.

**Later the same day, a chooser replaces the lock:** Adrian asked for one screen with
"one, two, three, or all three together", and for any two pieces, not only squares. So
All together has one row, All, 1, 2, 3, and the same controls act on whatever is chosen.

**Rejected, with reasons:**
- **Saying the wall plays one seamless picture today.** Each card draws only its own
  lights. Today's best is the same look, a step later for each piece, and the screen
  says so. The preview shows the real one picture.
- **A second copy of the place logic for the wall.** Finding and sending moved into one
  hook that both screens use.
- **Keeping the lock on the website.** It needs a database change. Worth it when two
  people in one home get different answers.
- **A separate screen for each piece.** Leaving the wall to change one piece is what he
  wanted to be rid of.

**Open:** not on a real card; the list to walk is `docs/place-set-rehearsal.md`. Passing
from left to right works from card software 1.5.0. A seamless picture needs cards that
take a position table in the wall's space.

**Later the same day, the owner links the pieces:** Adrian asked for the linking to be easy
in the client's own screens, for any two pieces. The list of linked pieces, in order, is one
row per place on the website, so every screen agrees. A customer may save it only when they
can see every piece it names and every piece already in it.

**Rejected, with reasons:**
- **Keeping the list per browser.** A phone and a laptop in one home would play different
  sets. What stays per browser is only who the next press is for.
- **Letting customers change `position`.** It is the maker's record of where a piece hangs,
  and changing an artwork is an owner's act. The list wins on screen when there is one.

## 2026-12-26 - One press on a blank card, and Wi-Fi typed once

**Topic:** Adrian wants to go from an empty card to a saved piece playing with no extra
steps, and to do the next card just as easily. A card may be reused for many things: what
is in the library matters more than what is on the card. He saw a drawing and chose "Build
it, remember Wi-Fi for the page".

**Decision:** Pick the piece by its picture, then one press, "Install Tree on this card".
That press is also the go-ahead to write the project and add the piece. The Wi-Fi name and
password stay in the open page's memory for the next card, with a visible tick that
forgets them. Contract: `docs/blank-card-path.md`.

**This narrows two earlier rules, and only here.** 2026-08-31: Studio does not write to a
blank card by itself. It still does not: the person named the piece and the card first.
And "Studio never saves" the Wi-Fi: still true for storage, but the page now remembers it.

**Rejected, with reasons:**
- **Keeping the Wi-Fi in the browser or the library.** A password that outlives the page
  sits on every computer that ever set up a card. Typing it once per session is cheap.
- **Writing to any blank card that shows up.** It would bring back what 2026-08-31 removed.
- **Skipping the erase tick for every card.** Only a card read as empty has nothing to lose.
- **Skipping the light check when the wiring is unfinished.** The card would play on guesses.
- **Marking "Lights on" when the save lands.** A card can hold the piece and be dark. The
  line waits for the card to say it is sending light, and the person is still asked.

**Open:** practice card only. The times on a real card, and Chrome's question about devices
on the network, need one walk with two real cards.

## 2026-12-26 - A piece carries on where it left off

**Topic:** Adrian: the card is just hardware. Any saved piece goes on any card and should
play what it was playing, also when a card is swapped or emptied.

**Decision:** What a piece was last told to play is kept with the piece online, inside its
owner set. After a project lands on a card, Studio sends the last look and brightness and
says so in one line, with "Start fresh instead" beside it. Linked pieces keep the same in
the row that says which ones are linked, and one press puts them back. Contract:
`docs/owner-looks.md` and `docs/place-set.md`, "Carrying on where it left off".

**Rejected, with reasons:**
- **Keeping it on the card only.** The card already comes back to its saved look after a
  power cut. A new or emptied card has nothing to come back to, and that is this case.
- **A new table.** The owner set and the list of linked pieces already belong to the right
  people, are already checked and are already in the backup.
- **Putting a group back by itself when the screen opens.** Opening a screen would change
  several pieces in a room where someone may have chosen another look since. One press.
- **A confirm press for one piece ("Looks right").** The person asked for their piece. One
  quiet line and a way out is enough.
- **Sending the remembered brightness as it is.** The card may have a lower limit. It is
  never sent above either.

**Open:** practice cards only. On a real card a look starts at its own stored brightness, so
it may show that for a moment before the remembered brightness arrives.

## 2026-12-26 - Finding a card always leads somewhere

**Topic:** Adrian pressed "Find my card" and met a browser error page twice, then red text
with two card ids. "I'm looking to make sure this never happens again in the beginning."

**Decision:** The search stays on one screen and opens no window. A card is known by its
permanent id and looked for across the Wi-Fi when its address changed. Any card that answers
is offered by name and picture with Adrian's three choices: open its piece, put another piece
on it, or create a new one. "If it's not the right one, we make it the right one." Contract:
`docs/finding-a-card.md`.

**Rejected, with reasons:**
- **Opening a window as a second route while searching.** It walked guessed addresses, so each
  wrong guess was an error page. A window now needs its own press.
- **Tying a card to one piece.** What a card last held is a suggestion. Any piece goes on any card.
- **Writing by itself when a wiped card is recognised.** Nothing is written without a press.

**Open:** not tried on a real card. The search across the Wi-Fi never ran on the live site
before, because it was limited to http pages, so its time on a real network is unknown.

## 2026-12-26 - The piece follows the screen, and stores itself

**Topic:** Adrian's tree did not show what the preview showed. Live, Save to card and
"Saved online" were three different things to know. "I shouldn't have to hit save for it to
work."

**Decision:** No Live button and no Save to card button in everyday work. The piece follows
Layout and Patterns whenever its card is connected, and two quiet minutes after an edit
Studio stores the design on it. Contract: `docs/piece-follows.md`.

**Rejected, with reasons:**
- **Storing after every edit.** Each store restarts the card and the lights go out for about
  15 seconds.
- **Keeping a Save to card button beside it.** Offered; Adrian chose without. It still
  appears where Studio may not store by itself: a first save, a card changed from another
  window, wiring that needs its light test, or two failed tries.
- **Lighting whatever card is connected.** A card that holds another project is another piece.

**Open:** proven on a simulated card, not on a real one.

## 2026-12-26 - One list of comps, and plus keeps the one you like

**Topic:** Adrian could not tell how Layout and Patterns work together: "patterns coming from the
layout and patterns come in from the pattern section". Comps, arrangements and saved looks were three
names for one thing, and a click on Patterns filled only the first layer. Adrian approved a drawing of it.

**Decision:** The Comps bar is the one list on both pages, for every arrangement. A Whole piece row is
selected first on Patterns, so one click covers everything. Plus locks the comp that plays, asks for its
name, and goes on in a copy. A change to a locked comp from any screen goes into a new copy, at the one
write path (`lib/compLock.js` in `useGroupings`). A saved look from before opens as a locked comp once.

**Rejected, with reasons:**
- **A page that wins.** Both pages show the same open comp, so the latest change plays and nothing has
  to override.
- **Turning all saved looks into comps by itself.** Each costs a set of zones on the card, and an owner
  may never open most of them.
- **Refusing a change to a locked comp.** A message in the way of a try is worse than a copy.

**Open:** Layout's Arrangements panel still names the older idea, and a project with no layers keeps the
Saved looks tab. Not walked with a real card.

## 2026-12-26 - Several cards: a tab for each, and one of them is being edited

**Topic:** With the Tree and the Mandala both on, Adrian could not tell which one Studio
was editing or how to move to the other. "The layouts are separate from the cards." He
chose a drawing with a tab for each card on the bottom bar.

**Decision:** The bright tab with a pencil is the one being edited. One press on another tab
switches to it, like a browser tab: it saves first and writes to no card. Swapping what a card
plays does write, so it has a button that names both pieces and asks once.
Contract: `docs/cards-bar.md`.

**Rejected, with reasons:**
- **A press that only opens a menu, with "Edit Tree" inside.** This was the drawing he chose.
  Changed the same day when he asked for "5 times less fiddly than even Apple products":
  switching is the most common act and can be undone with one press on the other tab.
- **One firmware number on the right of the bar.** With two cards it cannot be true for
  both. Each tab carries a small "Update ready" mark only when its card needs it.
- **Naming a card after its layout.** A swap would rename the card.
- **Dragging a layout onto a tab.** Not built; the button does it, also on a phone.

**Open:** not tried with real cards. Numbers are kept per browser, so two computers can
number the same cards differently until the cards are named.

## 2026-12-29 - One Adjust panel, and one selection for Layout and Patterns

**Topic:** Adrian could drop a pattern on a strip but could not find where to slow it down
or recolor it, and the selection died between the two pages. He picked "Yes, build it" on a
drawing of one Adjust panel.

**Decision:** `AdjustRows` is the only place that edits what a selection plays, drawn by both
pages on the same record (`lib/adjust.js`). What is selected is one store
(`rowSelectionStore`). A change goes to "only these" by default, which makes a private copy
when another row plays the same pattern; "every Ocean" is one press away. One click on a
pattern fills everything selected. A project with no comp yet shows the same rows on both
pages, and a pattern tried on Patterns becomes its first comp on the way to Layout.

**Rejected, with reasons:**
- **Changing the pattern everywhere by default.** It is what Patterns did before, silently:
  slowing one strip slowed others the person was not looking at.
- **A second sliders panel for strips.** Two places for one speed is what he could not follow.
- **Keeping the panel's height by shrinking the swatches on a short screen.** Below that no
  swatch can be clicked. Layers gives way instead.

**Open:** sliding a pattern along its lights ("shift") does not exist anywhere yet. It looks
like it needs card software, so it waits for a question to Adrian.

## 2026-12-29 (later) - Choose on the left, change on the right

**Topic:** Adrian on the Patterns page: "Right now we have library design lab and sound.
None of these are fully functional and I don't understand how they all work together."
Four tabs on the left panel were agreed first. An hour later Adrian said yes to a better
drawing, which this follows.

**Decision:** The left panel only chooses: Library, with what you made on top ("Yours"),
and Ideas, six relatives of what plays now. The right panel only changes: the Colors, Sound
and On top rows of Adjust open beside the panel, as Flow and Feel do, and what plays is
kept under a name. All of it is
the one list of swatches, so what is kept here is in Layout too. The full Lab, the look
designer and the live show are still whole screens, opened from the row they belong to.
Code: `lib/ideas.js`, `lib/rework.js`, `AdjustTrays.jsx`, `v3/patterns-tabs.jsx`.

**Rejected, with reasons:**
- **Design, Lab and Sound as tabs of the left panel.** Each changed what plays, so the
  page had two places to change one thing.
- **A "made by you" mark on a swatch.** A swatch with its own name or its own design is
  already one you made.
- **Adding a layer to a library pattern itself.** Its design is fixed. The first change
  makes a new version in its colors and the row says so before.

**Open:** an idea you try and leave without keeping stays in Yours until you delete it.
The strength of a sound reaction is not known to the parked card part.

## 2026-12-29 - Flow, Feel and Sound open into picture cards

**Topic:** Adrian did not know what the icons in the Flow, Feel and Sound rows mean. "Great
for advanced, easy for beginner."

**Decision:** The icons stay in the row. A click on the row's name opens one card for each
choice: a small piece that plays what the choice does, the icon, the name and one line. One
row is open at a time. On a phone the closed row shows only the chosen icon and its name, the
whole row opens the cards, and they come up from the bottom. The pictures are worked out from
the time alone (`lib/choicePicture.js`), in the colors the selection shows.

**Rejected, with reasons:**
- **New names for the rows (Travels, Slow change, Music).** He chose to keep the icons and
  names for people who know them.
- **A "Show me" button on each row.** His words: it "is not going to display well on a cell phone".
- **The cards inside the Adjust panel.** Built first. The panel is short and scrolls, so the
  cards opened out of sight. They float beside it.
- **Playing the real pattern engine in each card.** The cards teach one thing each; a made-up
  piece and a made-up beat show it more clearly, with slow changes shown faster and said so.

**Open:** pointing at a card does not yet play it on the real piece; a click does.

## 2026-12-29 - A selected strip wears one rounded frame

**Topic:** Adrian did not want lines beside the lights of a selected strip. He saw five looks on
the real Layout page and chose one frame for the whole strip.

**Decision:** One gold frame around each selected strip, drawn under its lights, the same whether the
pointer is over the canvas or in a panel (`canvas/SelectedSleeves.jsx`). It replaces the line, the
band, the halo and the white spine.

**Rejected, with reasons:**
- **A frame around every light.** Each light already has an edge, so it looked busy.
- **A warm glow behind the strip.** It can be mistaken for light the piece really throws.
- **Dimming everything else.** The whole piece can then not be judged while a strip is selected.

**Open:** the frame covers a little of the glow right beside the strip.

## 2026-12-29 - Pointing at a Library pattern plays it on the piece

**Topic:** From the approved Patterns drawing: a pattern plays on the selected lights before it
is chosen. Until now a pointed-at tile played only inside its own tile.

**Decision:** Resting the mouse on a Library tile for a moment plays it on whatever is selected,
on the screen and, through the same live frames, on a connected piece. Moving away puts back what
was there; a click keeps it. Nothing is written: the try is a view laid over the open comp
(`tryTileId` in `v3/lw-pattern.jsx`), never an edit.

**Rejected, with reasons:**
- **Making the try a real edit that is undone on leave.** It would save, lock-copy a locked comp
  and send card commands for something nobody chose.
- **Starting on pointer enter.** Tiles slide under a resting mouse when the search or the list
  changes, and the piece would change by itself. Only a mouse that really moved starts a try.
- **A try on touch.** A phone has no pointing without pressing; a tap chooses, as before.

**Open:** not seen on a real card.

## 2026-12-29 - The piece itself is the control, and it stays lit

**Topic:** Adrian asked for ten ways to make Studio much better, saw them drawn on his mandala and
said to do all of them. These are the first two: one lit piece on every page, and touching it.

**Decision:** A click on a strip, on Layout or on Patterns, selects it and opens its pattern, speed
and brightness beside it (`PartPopover.jsx`). It starts at "Just this one"; "All 8" is one press
away. The Adjust panel stays and edits the same record. Coming from Patterns, Layout is lit and in
Arrange; the choice of mode a person made in Layout itself is not rewritten. The older Patterns page
no longer opens for a piece with strips. In lit Arrange the IN and OUT labels are left out; Wiring
shows them.

**Rejected, with reasons:**
- **Starting at "all of them".** A click that changes seven petals nobody touched is a surprise.
- **Hiding "18 zones" when no card is connected.** The warning was often wrong instead: strips that
  play the same look need no zone each. They are now joined layer by layer (`projectWiring.js`), and
  the sentence shows only when the piece truly does not fit.
- **Editing `PatternPreview.jsx` for the touch.** The layer lies over it (`PieceTouch.jsx`), so the
  drawing of the lights is untouched.

**Open:** the two pages do not yet draw the piece at exactly the same size and place.

## 2026-12-29 - The other eight: a finished start, one box, and one drawer on the phone

**Topic:** Adrian said to do all ten. These are ideas 3 to 10.

**Decision:** A dropped drawing lands lit in a show, named after its file, and the person steps through
the six moods or says "No show". Repeated shapes are one closed row ("Petals × 8"). A problem is one
quiet line whose button does the fix and says what changed, with Undo; it is silent when no card is
connected. Comps are shown as small living pieces, and press and hold shows the piece before the last
change. One box finds patterns, comps, parts and tools. "20 s" plays the whole Timeline in 20 seconds.
On a phone the piece has the top half and one drawer (Comps, Timeline, Layers) has the rest.

**Rejected, with reasons:**
- **A keyboard shortcut for the find box.** He does not want many, and the good ones are the browser's.
- **"Fix it" that rewires.** It only gives one layer one pattern again, the smallest change that fits.
- **All panels stacked on the phone, only smaller.** The piece was 170 px tall under four of them.
- **Answering what arrived on top of the piece on a phone.** It covered half of what it asks about.

**Open:** the find box must not wait for idle time (`useDeferredValue`): the pictures never leave any on a
slow machine. Not seen on a real phone or card.

## 2026-12-30 - Panels that can sit anywhere, starting with Patterns

**Topic:** Adrian wants to size the panels of the Patterns page, and to put What plays all the
way across the bottom with the others above it, with snapping as good as other programs have.

**Decision:** The panels are a tree of rows and columns, as in After Effects and VS Code
(`lib/paneDock.js`, `v3/PaneDock.jsx`). An outer edge of the page means all the way across, a side
of a panel means beside it, its middle means they change places. While a panel is carried, a lit
area shows its real box after the drop, in words too. A line between two panels sizes both and
clicks into its usual place or level with another line. The piece takes the room that is left. A
button with four small pictures sets a ready arrangement or puts everything back.

**Rejected, with reasons:**
- **Tabs when a panel is dropped on another's middle.** All four panels are used together; a tab
  would hide one. They change places.
- **Moving the panels in the page.** It would restart the piece's picture. Only their boxes change.
- **Layout's dock on this page.** It stacks panels in one column at the side and cannot put one
  across the bottom.
- **Panels on a phone or a narrow window.** The page keeps its own order there.

**Later the same day, the other pages:** Adrian asked for "this resize on all the pages like that".
Look designer, Full Lab and Live show use the same tree with two panels (the piece and Controls);
Home's menu can only be sized. Which panels a page has is one list, `lib/panePages.js`. Layout keeps
its own dock and gets two moves on top of it (`LayoutSides.jsx`): the side panels to the left or the
right, the Timeline under the piece or all the way across.

**Rejected, with reasons:**
- **Layout on the same tree.** Its dock already has folding, tabs, floating and saved workspaces, and
  people have arrangements saved in it. Two moves cover what was missing.
- **Panels on the Card page.** It is one column of facts; there is nothing beside it to size.

**Open:** not tried on Adrian's own screen.

## 2026-12-30 (later) - One frame for every page

**Topic:** Adrian asked for fifteen small layout changes so that the pages "flow together better", saw
them as before and after pictures and said to do all of them.

**Decision:** What the pages share keeps its place: the search box, the second row, the Card and
Workshop tabs, the title bars and the right panel. Only the middle changes, with a short fade. A thing
is said once: Layout's zoom, selection and counts moved to the bottom bar, the pattern count is in the
search box, a show's name is the heading over its patterns. Panels with nothing to show rest as their
bar (`withRests` in `dock/panelDock.js`) and that is never stored.

**Rejected, with reasons:**
- **Centering the search box in the window.** Layout's own buttons would sit under it. Its usual place
  there is the one that fits every page.
- **Resting panels by writing the saved fold.** A person's own arrangement would change by clicking
  on empty canvas.
- **The same frame on a phone.** The phone has its own order and keeps it.

**Open:** on a window narrower than 1240 px Layout still puts Play and Light on a row of their own,
so its second row starts lower there.

## 2027-01-01 - Layout on a phone: one drawer, also before there is a strip

**Topic:** Adrian opened Layout on his phone and asked what was wrong, then asked for a very mobile
friendly page with smaller shape buttons. The drawing had a fifth of the screen.

**Decision:** The phone's drawer (Comps, Timeline, Layers) also holds what comes before it: starting a
layout, drawing a strip by finger, naming it, and Specs, one at a time under its own name
(`la--start` in `phone-drawer.css`). Seven shapes stand in one row. The line with "Connect a card" and
the build number is left out of Layout on a phone while no card is in use; it returns for a card, a
card switch or an update, and it is always on Card and Patterns.

**Rejected, with reasons:**
- **Shape buttons under 44 px tall.** Smaller than a thumb. They got narrower and lost a row instead.
- **The Timeline bar on an empty piece.** There is nothing to play yet.
- **Key names while drawing by finger.** A phone has no Enter or Esc, so there are three buttons.

**Open:** not seen on a real iPhone.
