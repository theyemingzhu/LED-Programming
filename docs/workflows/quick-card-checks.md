# Checking a card repair

Use the [two-artwork release plan](card-reliability.md) to match an engineering
check to the original worker action and its required real-card evidence.

Start with the action that went wrong. Record the first result, make the
smallest change that addresses its cause, and repeat the same action. Keep
a failed first attempt on the record even after the repair succeeds.

From the repository root, run `node scripts/lightweaver-dev.mjs quick next`.
Use one test preview, the normal network guard and the installed Playwright
browser. These checks run with practice cards and no automatic retries.
They cannot verify which LEDs lit up, the real USB port, or the live release.

## Diagnose long waits before repeating the whole workflow

From `lightweaver/`, this command isolates a lost permission reply or a
window taking back a live pattern. It advances a controlled clock across
the expiry boundary and checks the holder, the stream and the save.
Follow the result with the implicated browser route below.

```sh
node --test --test-concurrency=1 --test-name-pattern="lost 40 s renewal|missed renewal|different profile taking|only the old named stream|rival frame report|delayed owner read" src/lib/lightsDirector.test.js src/lib/cardController.stream.test.js src/lib/cardController.test.js src/lib/lightsDirectorSession.test.js
```

| Failure | First browser reproduction in `lightweaver/tests/` |
| --- | --- |
| No card offered on either route | `cards-bar.spec.ts` Guest opens the offline piece, and `find-card-one-screen.spec.ts` a protected card explains why USB cannot interrupt controller-held |
| New Guest waits on the generic name | `cards-bar.spec.ts` a new worker can verify an ID from Wi-Fi or firmware before starting a search. Check the full ID before connecting. |
| A stored look reports a refused tap | Use `quick library` to hold the reboot reply during a foreground status check. Check the whole interval, including the time before the final save badge. |
| Another source covers the selected look | Run `node --test src/lib/placeSession.test.js` in `lightweaver/`. Check the fresh output after the reply, including an installed look and a late solo reply. |
| Preview shown, backup missing | `journey-direct-preview.spec.ts` delivered without zone reads |
| Preview restarts before saving | `comp-follow-recovery.spec.ts` one lost permission reply |
| A background editor sends again | `card-controller.spec.ts` a named stream in another browser |

For a batch, group failures by the first missing event. Check the same
cause against each failed route. Record the build, project, browser and
timing profile for each result. Deduplicate only identical cases in the
same mode. Retain the first failure, retry and outcome separately.
Compare elapsed time from the first failure to a verified release and
a fresh device check. Timing the unit check alone cannot measure that.

## Pick the smallest useful check

Use `node scripts/lightweaver-dev.mjs quick` followed by one name below.

| Name | Fault to reproduce | What must hold |
| --- | --- | --- |
| `pair` | A page reload interrupts its control renewal | A change saves once on the intended card. After reloading, the two installations still match. A solo choice leaves the other piece alone. All reaches both exactly once. |
| `library` | The previous look returns on the second visit to a project | Save Ocean, leave, return and save Plasma. The online default, playlist and five sections agree with the verified installation even if both visits use edit number 1. Reopen the saved project. |
| `usb` | A slow Wi-Fi reply arrives after the cable closes | The selected card and its new boot are verified without writing again. |
| `cable` | A slow Wi-Fi return opens another remembered card’s USB port | Delay the selected practice card’s reply. Confirm its ID, zero USB opens on the other card and zero frames on either card. |
| `reload` | Studio refreshes while an unlisted card is on an authorized cable | Restore the selected card on slow Wi-Fi without opening the cable during the automatic update. |
| `boot` | Recent check confuses the current boot with a past crash | Simulate a new boot of the same card. Check the current reset reason and uptime separately from the older crash. Expect no control requests, writes or frames. |
| `revision` | Another writer changes the installed revision while the design still looks identical | Returning to the draft must not cause an automatic save or restart. The release suite also checks a verified return and a missing fingerprint. |
| `latest` | I changed comps during a save and the earlier pattern came back | Hold the wiring reply while changing Aurora to Ocean. Require one Ocean write after a new quiet interval and verify the stored startup pattern. |
| `native` | A native USB port closes after one delayed status check | Studio releases RTS before DTR and acknowledges only the same boot. The release suite also checks a real restart in the simulator. |
| `install` | The reply to the initial Wi-Fi setup is lost | A reload resumes the same card attempt without sending the network details again. |
| `switch` | Five successive changes in Patterns | Each choice reaches just the selected card without a manual save or reconnect. |
| `swap` | Preparing a different project fails | Studio shows the reason, returns to the previous card and writes neither project. |
| `save` | The editor opens and later makes a change | Opening sends nothing. The changed design receives one storage confirmation after the quiet period. |
| `handoff` | A second tab takes and releases one group member | The owner is respected. A new choice is needed to play again. |
| `popup` | A separate card window asks Studio to edit | The tracked window opens the correct project. The same suite checks unrelated windows and mismatched copies. |
| `guest` | A Guest opens the other piece’s offline copy and switches back | Patterns, both autosaves and both local library entries keep their own names, light counts and card identity after reload. |
| `lookup` | The default name is slow to answer | Entering an ID works immediately. A late reply cannot select another card. |
| `misses` | A card appears to have answered on the first try after a failed lookup | Check an inactive card. After its first verified reading, Control shows the earlier failure separately. Nobody takes control. |
| `refresh` | An update interrupts an automatic save | Offer an update while Patterns counts down. Hold the editable copy after the save. Expect one write and one refresh after verification. The full suite also covers Layout. |
| `memory` | The group remembers a choice without confirming both pieces | Lose one reply after both accept Ocean. Keep the earlier group choice and let the verified partner remember Ocean. The full suite also changes one boot or look. |
| `mood` | A temporary pattern is saved as a mood | Keep an installed look with a built-in ID. After Look again, reject a temporary look missing from the installed list. |
| `preview` | A paused project takes time to draw | Opening it and reloading it keep the picture visible without starting playback. |
| `panes` | The picture goes blank after returning to Patterns | Shrink the desktop window once. The panels settle and the wood picture stays visible without a click. |
| `opening` | Layout loads in a hidden tab and asks for Retry | Keep the tab hidden past the startup deadline. The renderer starts once when the tab becomes visible and draws all 553 lights without Retry. |
| `replies` | A second preview reply times out after one gets through | Drop two replies with one confirmation between them. Recent check and its copied text must say a frame was confirmed between the timeouts. Expect one early timeout, one full wait and one Aurora save. |
| `intervals` | The final preview claims zero misses after a countdown restart | Finish the first layout backup while Aurora is playing. Check for two earlier unconfirmed frames and zero in the final interval. Verify both saved copies on the expected card. |
| `history` | Ctrl+Z stops working after Check colors and closing Control | Leave focus on the Control button for two seconds. Expect no frames or saves. Undo should resume Ocean and save once on the same card without changing wiring. |
| `mixed` | Forge and Ocean stop during playback | Withhold two replies from the attached renderer. A fresh picture must resume. A third immediate stall must stop with the cause shown. |
| `restore` | The offline copy fails to open on the way back | Keep both copies intact. A second deliberate press must restore the original branch positions without writing to a card. |
| `viewer` | Another window opens Layout while a change is pending | Changing screens in the editor still saves exactly once. The viewing window writes nothing. |
| `reinstall` | A factory write finishes before USB disappears | On reload show the completed write. Verify the same blank card on Wi-Fi, then restore once. No repeated erase or Wi-Fi submission. |
| `addresses` | A worker has a stale address and an ID-only record | Find the first card via its artwork and the other via its default name. Check both full IDs before playing separately and together. |
| `startup` | Guest returns to a stale draft after switching | Reopen the installed pattern and wiring. Keep the other draft. |
| `copies` | A card tab opens a same-name draft after a verified read | With three browser copies and a conflicting online drawing, switch away and back. Match playback, wiring, installation and both local saves. Preserve the other copies. Expect no frames or writes. |
| `restart` | A delayed restart collides with the editor connection | Recover once on the verified new boot. Stop if another editor has taken control. |
| `elements` | A label or a numbered element opens the wrong card | Fill the first 118 names. Select Oxygen 2 and Neon 2 by ID after reopening. |
| `press` | A second window cannot play a pattern on the same card | Click a pattern while the previous editor is idle. Check the selected look on the same installation and verify the old window stops sending. |
| `shared` | Returning to a saved card plays another card’s edit without a press | Save Ocean, select the other card with the same project, choose Ripple, then return. The editor keeps Ripple. The first card receives no new frames or writes. |
| `parallel` | Several of these paths changed | Run each named check once in up to three workers. The normal guard blocks local card traffic. |
| `next` | Resume work after an interruption | Check the last unresolved failure first. Check a recovery again, then use changed paths to choose a check. |
| `report` | Review evidence | List first misses, recovery state, elapsed check times and the next suggested check without launching a browser. |

In Studio, **Card → Support → Connection log** shows **Recent check** for
the current tab. Follow the action number from the press to the last
verified step. The last failure keeps up to 30 seconds from the most
recent 80 events. **Copy recent check** copies that record. **Clear recent
check** only clears that tab’s record. Recent check uses aliases for projects and cards. The record excludes passwords,
network addresses and raw replies. Opening a
project, finding a card and confirming storage have different meanings.

## Keep each distinct release check

The desktop release commands in `test:release-ui` have the same project and
worker count. Keep each unfiltered file in one of them. Filtered cases and
the separate device matrix still run. The first comparison found 2,427
desktop entries with 1,519 distinct tests. The two lists after removing
repeats contained those same 1,519 tests once. These counts describe the
comparison on 28 December 2026. They change as tests are added.

Use `node --test scripts/development-workflow.test.mjs` after changing the
lists. For changes in coverage, compare Playwright `--list` results for
each configuration, project, file and test name before and after. Count
the time saved only after equivalent runs finish on the same system.

## Work from a failure

1. Save the first screenshot and exact words before reloading. Keep the
   intended and actual recipient, action, last successful step and observed
   storage receipt together. Write down whether the card was real or simulated.
2. For a practice failure inspect the first failed assertion and screenshot
   under `lightweaver/test-results/quick-<name>/`. Parallel checks keep failure
   screenshots and skip tracing to reduce the load on slower computers.
   Run the failing action alone to capture a trace if it fails again. Keep
   the first outcome even when the isolated check passes. Save the evidence
   before a run reuses its directory. Never publish raw traces or real
   network details.
3. Reproduce the missing event deliberately. Hold one renewal, delay one read,
   or change one simulated boot. Keep the other variables fixed. A failure
   that disappears under normal timing still needs this check. Split failures
   in the test setup from failures in Studio.
4. Check that the old code fails for the original reason. Verify the repair
   against the same case, a wrong-card or stale-reply case, and ordinary use.
   Count writes at the recipient. Never skip identity checks, lengthen a
   timeout to mask a bug, or repeat an erase to make a result look clean.
5. If it fails again, change what the test observes or controls. A transient
   Start button during an automatic restart is insufficient. Wait for an
   enabled confirmation and evidence of the new boot. A card marked connected
   still has to prove which project it is running.
6. Keep the smallest useful reproduction in the repository. Add a shortcut
   in `scripts/lightweaver-feedback.mjs` when the path recurs, check the
   exact selection, and update this table. Run
   `node --test scripts/development-workflow.test.mjs scripts/lightweaver-feedback.test.mjs`.
   Use the existing checkpoint and release gates for the batch.

## How to judge progress

The first line of results counts only paths with a recorded problem.
Two consecutive clean attempts in the same mode and environment move
a path into the confirmed count. A later miss removes it immediately.
The reopened count is a subset of the checks that still need attention.
An untested path and a path that never failed earn no repair credit.

The local file `~/.lightweaver/LED-Programming/quick-checks.jsonl` records
an allowlisted check name, run type, time, duration, result and retry
or duplicate flags. An unrelated, skipped, retried or duplicate action fails the
quick command even if the browser runner reports an overall success.
It contains no trace text, project content or credentials. Each failure
stays in the count. **Open** means the most recent attempt failed, was
skipped, was interrupted or needed a retry. **Recovered** means one clean
repeat. The report measures time from the first miss to two consecutive
clean runs, including time away from the computer. This is a debugging
aid. The original first-try result stays separate.

Compare the same scenario in the same mode and test environment. Single
and parallel runs have separate histories. A 90% reduction in check time
requires the median of three new clean checks to be at most one tenth
of the first three. Failed attempts cannot improve that result. The
timing is Playwright test time and excludes packaging. If the action or
proof changes substantially, give it a fresh key before comparing speed.

The delivery goal is a correct first attempt on the original public route.
Keep local reproduction, release verification, real card acknowledgments
and visible light output separate on the workboard. Confirm the public
revision and files before checking the real cards through the normal
Studio interface. Do not infer a hardware pass from this command.
