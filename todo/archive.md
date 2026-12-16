# Archive

- [x] Delete the 56 `archive/` branches moved there on 2026-11-24 _(band: agent-runnable)_ _(effort: quick)_
  Deleted 2026-11-24 on Adrian's word. Backup: `~/builds/backups/led-archive-branches-2026-11-24.bundle` (56 heads, verified); restore one with `git fetch <bundle> refs/remotes/origin/archive/<name>:refs/heads/<name>`.

- [x] Build the 9 simpler-journeys cuts proposed in PR #450 (52 → 41 phone presses) _(band: agent-runnable)_ _(effort: deep)_ → Plan: [simpler-journeys.md](plans/simpler-journeys.md)
  Shipped 2026-11-22 as #458 (live from Studio build 2623); re-measured on main 2026-11-24; #450 closed as superseded.
- [x] Fix and merge the Find my strips stack (#502 D11 + #497 D9 + #503 FS1 + FS3 v2) _(band: agent-runnable)_ _(effort: medium)_
  Done 2026-11-24 in one integration PR. Cause of the steady-13s red: the 15 s allowance covered only the staging write; every read before and inside the save was still capped at 6 s, so the save stopped at 20 s ("did not return independent firmware and project evidence"). While the card holds the temporary setup every save read now waits 15 s (`CARD_SLOW_READ_MS`). Both interruption-slow-stage profiles green.

- [x] Run every pull request's tests on GitHub (`Branch tests`, PR #465), rebuilt on main with the two smoke halves _(band: agent-runnable)_ _(effort: medium)_
  Shipped 2026-11-24.

- [x] Stop the bridge resending `/api/config` after a timeout and give Show, Recover lights and the wiring-test end the same restart wait the saves have _(band: agent-runnable)_ _(effort: medium)_ → Plan: [false-failures.md](plans/false-failures.md)
- [x] Rebuild Card Home as status, not steps: status row, always-editable facts grid, "still to do" list, one primary _(band: agent-runnable)_ _(effort: deep)_ → Plan: [card-home-status-not-steps.md](plans/archive/card-home-status-not-steps.md)
  Shipped 2026-09-11 in four PRs: #272 the cut, #274 status module + still-to-do + facts, #276 card-name heading + power editor in the Hardware fold. Live at Studio build 1830.

- [x] Card Home leftovers: the Project row opens the Projects panel directly (today it routes to Preferences); the ready banner's firmware sentence duplicates the Card release row; Checks & recovery as a quiet fold row; `card-state-matrix.md` gains the `not-ready` and `real-card-as-found` rows _(band: agent-runnable)_ _(effort: moderate)_
  Shipped 2026-09-11 (PR #278).

- [x] Shipping queue of 2026-11-24 morning: smoke split, card update 1.2.6 (#508, closing #490/#491/#505; #506 closed), Back to Layout (#510), lost-looks fix L1 (#512), Studio no-touch prompts (#509), docs PRs #513 and #460.
  All merged by 2026-11-24 (checked by the ship coordinator against GitHub).

- [x] Real-card check of `relative-look-tuning-default-boot`: PASS on every step, run 2026-11-24 with Adrian's "Yes, run it" (Save to card 200, read-back keeps sections, phone brightness keeps sections, boots into the saved default after a USB hard reset). Card left on signed 1.2.6. Setup-phone spec fix merged as #519.

- [x] Merge the crash-recorder queue and patch refresh (PR #518): queue/docs plus the Studio crash reader; no card change by itself _(band: agent-runnable)_ _(effort: quick)_ Done 2026-11-24: shipped as Studio 2896, firmware 1.2.7 build 2895.
- [x] Merge the phone top-bar fix (PR #520), then the card save body that leaves out card-default fields (PR #524, 3,895 to 3,084 bytes on the real project; do one real-card Save to card first), one per main run, after the 1.2.7 signer _(band: agent-runnable)_ _(effort: quick)_ Done 2026-11-24: shipped as Studio 2896, firmware 1.2.7 build 2895.
- [x] Send card update 1.2.7 with `npm run firmware:release` (crash recorder #522 + look-tuning + query-GET fix; rehearsed and compiled 2026-11-24, 38.3% of flash), bench-check the exact release commit, merge, prove live, then close #522 _(band: agent-runnable)_ _(effort: medium)_ Done 2026-11-24: shipped as Studio 2896, firmware 1.2.7 build 2895.

## Done 2026-11-24 (branch and card cleanup)
- [x] Recovered or archived every leftover worktree: clean ones removed, three unsaved pieces pushed as archive/claude/day-batch-5-timeout-spec, archive/codex/pre-sync-main-20261117 and archive/diag/d11-with-d9, the rest discarded on Adrian's word ("Yes, discard them"). Only main and archive/ remain on GitHub.
- [x] Real-card Save to card on Studio 2896 (PR #524): accepted on lw-b0fe81f61b44 with one strip changed to Ocean, 3,624 of 3,968 bytes; dial and button pins read back unchanged and a real next press registered. Original project restored byte-identical.
- [x] Card project limit: PR #524 shrank the six-look project from 3,895 to 3,084 bytes, so a one-strip change saves again.
- [x] FS2: Save after Find my strips on a card still settling after its restart now reaches the light test. Fixed by the D11 save commits (89d02801, 338f0c2d, 3cc0ae21); both Real-timing walks in lightweaver/tests/find-strips-combined.spec.ts passed 8 of 8 on 2026-11-24 and now run in ci:browser-smoke.
- [x] The `combo-combo-combo-1780274480570-1` look id on the real card is not growing any more: it was created around 2026-05-31 and re-wrapped by builds before the 2026-09-28 prefix fix (`importedLookId`), and it was identical in the 2026-11-23 and 2026-11-24 card snapshots. A unit test now runs that exact id through three open-and-save round trips. Left as is on purpose: renaming it would save about 12 bytes but would have to rewrite every playlist, startup and dial reference to it (2026-11-24).
- [x] A blank card's first save no longer waits 45 s for a restart that never comes, then flashes "Not connected": BlankCardFirstInstall.jsx now waits only when the card's reply says it is restarting, as CardPushControl does. 'not connected' is back in WORDING_WAY1; way in 1 and the blank-card save specs passed 23 of 24 (the one miss was finding a strip in Real-timing, before any save).
- [x] FS1: Card Home no longer flashes "Needs attention" during the protected light test after Save: the lifecycle reads the card's `wiringProbation` flag (src/lib/cardLifecycle.js). The allowance in lightweaver/tests/find-strips-combined.spec.ts is gone; way in 2 passed 12 of 12 with no failure wording on 2026-11-24.
- [x] Card Home's Health row shows the card's last crash in one plain sentence, only when one is recorded, with Copy crash details (card, firmware build, reset reason, task, memory, trace addresses). Reads `lastCrash` from /api/status; tests in lightweaver/tests/card-home-crash.spec.ts (PR lane) and src/lib/cardCrashReport.test.js.

- [x] 2026-11-27: Stopping a live preview now re-selects the look the card was playing (read from `/api/patterns` before the preview) instead of restoring each section, which left `currentLookId` empty. The practice card now clears its current look on a one-section write, as firmware does; `layout-placed-look.spec.ts` went red on the old code and passes with the fix.
- [x] 2026-11-27: Real card (lw-b0fe81f61b44, firmware 1.2.8, 5 unlinked sections): a 4-second live preview stopped back on Fire (`/api/patterns` currentId and index the same before and after), no error on the first try. `lightweaver/tests/live-preview-restore.spec.ts`.

## Moved from lightweaver/todo/archive.md (2026-12-16)

- [x] **Unify the zone-id vocabulary between section targets and runtime zones.** `deriveSectionTargets` was being called without `wiring`/`compiledWiring` in two places, so section targets carried patch-board ids (`patch-strip-1`) while `cardRuntimeProject.js` builds runtime zones from compiled wiring (`strip-1`); any project with compiled wiring made a section-scoped live preview ask for a zone the card cannot have, forcing `ensureCardSectionsForPreview` to push a full `/api/config`. Found during the 2026-08-12 setup-loop/pattern-click fix. `lw-pattern.jsx`'s call site was fixed in `5568e76b` (2026-08-31), which also fixed per-look pattern taps on the Patterns screen. The remaining call site, `buildSavedLookPlaylistPreviewTargets` in `playlistLivePreview.js` (used by the Playlist screen's per-look preview), was fixed in the PR that added this archive entry: it now forwards `wiring`/`compiledWiring` the same way `lw-pattern.jsx` does, so a per-look playlist preview tap on a wired project asks for the compiled zone ids the card actually has instead of rebooting it on every tap.

- [x] Playlist screen shows two filled primaries at once, "Install playlist on card" and "Pause"; make the transport state read as state, not a second primary _(band: agent-runnable)_ _(effort: quick)_
  Seen in the 390px screenshot from PR #256. One status, one primary action is the locked rule; Play/Pause should look like a toggle with word labels, not compete with Install.
  Done 2026-09-11 (sections-effortless change 7): Play/Pause is a pressed toggle with word labels, Install playlist on card is the one filled action; asserted in tests/playlist-timed.spec.ts, now in ci:browser-smoke.
