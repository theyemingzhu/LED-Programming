# Where things live

One page so a newcomer can guess where anything is, and where a new thing goes.
Rules about who may edit what are in `CLAUDE.md` ("Agent ownership boundaries");
this page only says what each place is for.

## Top level

| Path | What it is |
| --- | --- |
| `lightweaver/` | Studio: the React app at `led.mandalacodes.com`, its Cloudflare functions, migrations, tests and build scripts. The live product. |
| `firmware/lightweaver-controller/` | The card firmware (ESP32-S3, PlatformIO). `VERSION` here drives a signed card release. |
| `firmware/lightweaver-usb-led-test/` | A tiny bench sketch for checking a strip over USB. |
| `firmware-queue/` | The waiting list of finished firmware-sensitive changes (`queue.json`, `notes/`; patches are added by the queue script). See `docs/firmware-queue.md`. |
| `packages/` | Code shared by Studio and the tools: `installer-core` (flashing, release checks) and `lightweaver-contract` (card hardware facts). |
| `release/` | Signed-release machinery: JSON schemas, the public key, test vectors, production job sources. |
| `lightweaver-bridge/` | The desktop USB bridge app (Electron). |
| `led-art-mapper/` | The standalone geometry tool, its controller, mandala sim and the deferred Pi server. |
| `visitor-ui/` | Future Pi-hosted visitor page. Kept for the Pi lane, not the live runtime. |
| `e2e/` + `playwright.config.ts` | Browser tests for `led-art-mapper/app` only. Studio tests are in `lightweaver/tests/`. |
| `scripts/` | Repo-wide scripts: CI lanes and preflight, release signing, bench rig, test station, firmware queue, secrets sync. `scripts/debug/` keeps old diagnostics. |
| `docs/` | Everything written for people (see below). |
| `todo/` | `todo/plans/<slug>.md` for big `TODO.md` items, `todo/plans/archive/` for finished plans, `todo/archive.md` for finished items. |
| `WLED 0.15.4 ESP32-S3 16MB.bin` | Vendored WLED image for the deferred WLED lane (`docs/deferred-wled-hardware-setup.md`). |

Root files: `CLAUDE.md` (instructions; `AGENTS.md` points to it), `PRODUCT.md`
(direction), `DESIGN.md` (visual rules, with `.impeccable/`), `THINKING.md`
(decision log, append only), `TODO.md` (open work), `LIGHTWEAVER_WORKBOARD.md`
(older task log), `research.md` and `branded-installation-ui.md` (early research).

Tool folders, kept on purpose: `.claude/` (launch config, UX screens),
`.conductor/` (Conductor app run/setup), `.impeccable/` (design rules),
`.vscode/`, `led.code-workspace`, `.infisical.json` (secrets project id, no secrets).

## Inside Studio (`lightweaver/`)

| Path | What it is |
| --- | --- |
| `src/v3/` | The app shell and screens, one `lw-<screen>.jsx` per screen (`lw-card`, `lw-layout`, `lw-pattern`, `lw-playlist`, `lw-show`, ...). |
| `src/components/<area>/` | Screen parts grouped by area (`card`, `layout`, `projects`, ...). |
| `src/lib/` | Pure logic, camelCase `.js`, unit tests beside it as `<name>.test.js`. |
| `src/state/`, `src/hooks/` | Stores and React hooks. |
| `src/client/`, `src/visitor/`, `src/mapper/`, `src/pattern-lab/` | The phone player, the card's visitor page source, the mapper screen and Pattern Lab. |
| `functions/api/<area>/` | Cloudflare Pages functions (`library`, `account`, `piece`, `firmware`, `handoff`, `owner`). Shared code in `_shared/`. |
| `migrations/` | D1 migrations, numbered. Never edit one that has shipped. |
| `tests/` | Playwright specs (`*.spec.ts`), node tests (`*.test.mjs`) and `harness/`. A new spec joins a `package.json` lane in the same PR. |
| `scripts/` | Build, deploy and release checks for Studio. |
| `public/` | Static files served as is, including `/firmware/` and `/v3-mock/`. |
| `prototypes/` | Throwaway prototypes, not shipped. |

Studio screens are hash routes (`#screen=card`, `layout`, `pattern`, `playlist`,
`show`, ...), grouped into four rail rooms in `src/lib/studioRoute.js`: Card,
Layout, Looks, Play. Old screen names (`flash`, `settings`, `installer`,
`production`, `setup`) still open their new home inside Card.

## Inside `docs/`

- Topic docs at the top: `kebab-case.md`, named for the subject
  (`practice-card.md`, `firmware-queue.md`, `deployment-checklist.md`).
- Dated records end in `-YYYY-MM-DD` or start with it inside a folder:
  `bench-sessions/`, `prove-sessions/` (each has a `TEMPLATE.md`), `journeys/`,
  `plans/`, `research/`, `ux/`.
- `superpowers/plans/` and `superpowers/specs/`: older dated plans and specs,
  kept for history; new plans go in `docs/plans/` or `todo/plans/`.
- `design/`, `mockups/`, `screenshots/`, `fixtures/`, `mandala-kit-reference/`:
  pictures and data the docs point to.
- `playbook/`: the walked journeys, their pictures and the page that shows them
  (`docs/playbook.md`). The pictures are taken by a test, never by hand.
- `source-recovery/`: the 2026-09-28 recovery manifest. Historical, do not edit.

## Naming rules

- Folders and docs: `kebab-case`. Root instruction files: `UPPERCASE.md`.
  (`docs/CAPABILITIES.md` and `docs/PROVISIONING_SUMMARY.md` are older exceptions.)
- Studio logic: `camelCase.js`; screens: `lw-<screen>.jsx`; React parts: `PascalCase.jsx`.
- Scripts: `kebab-case.mjs` with the test beside it as `<name>.test.mjs`.
- Firmware: `Lightweaver<Thing>.cpp/.h`.
- Dates are always `YYYY-MM-DD`.

## Where a new thing goes

- A Studio feature: `lightweaver/src/` (screen in `v3/`, logic in `lib/`), spec in `lightweaver/tests/`.
- A server route: `lightweaver/functions/api/<area>/`.
- A firmware change not worth a release on its own: `node scripts/firmware-queue.mjs add`.
- A big piece of work: one line in `TODO.md` plus `todo/plans/<slug>.md`.
- A decision with rejected options: a dated entry at the end of `THINKING.md`.
- A bench or proof run: copy the `TEMPLATE.md` in `docs/bench-sessions/` or `docs/prove-sessions/`.
- A hand-over note for the next session: `TODO.md` (resume entry) or project memory, not a new root file.
