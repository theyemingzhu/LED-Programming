# Lightweaver workboard

This is the compact cross-session source of truth. Only the primary agent edits
this file. Sub-agents return results, tests, commits, and blockers to the primary
agent, which integrates the evidence here. Keep entries short; detailed Bench and
Prove records belong in their session folders.

Status values: `queued`, `active`, `needs-eyes`, `blocked`, `done`.

## Sprint · Right panel clarity · 2 Jan 2027

- **done locally** · 15 refinements. Persistent Arrange selection, separate arrangement and comp actions, visible editing scope, grouped toolbars, strip dimensions, division and facing, Build material selection and side view, optional slider help, gallery speed suggestions and left disclosure arrows.
- All 7,984 unit checks passed. Chromium verified both division paths with Undo, exact direction and reload, selection, group dragging, Build, keyboard help and gallery pace. Blood Browser captured 12 isolated states under Engineering only/Blood Browser 0.1.14/Studio-29/panels-clarity. Impeccable flagged existing grip, swatch mark and motion styling. No physical checks or release.

## Sprint · Connected Studio panels · 2 Jan 2027

- **done locally** · Wiring, Arrange, Build, Patterns, Look, Show and Pattern Lab share a continuous column for controls. Long lists and deliberately sized frames retain independent scrolling. Wiring notices stay below the rows.
- 7,981 unit checks passed before the final library sizing change, then 88 focused checks passed. Chromium covered folds, keyboard, dragging, saved groups, floating frames, two columns and mobile. Blood Browser captured 15 isolated views. Its phone Lab preview timed out. Chromium rendered the same scene and passed playback and phone editing checks.
- Local UI build only. No hardware access or release. Evidence in Blood Browser 0.1.14/Studio-29 under Engineering only.

## Sprint · Studio action clarity · 1 Jan 2027

Done locally from 5989140b. Clarified setup, Projects, creative controls and
support. Fixed All comps covering Preview in Lab. Added design guidance.
Blood Browser evidence in Studio-29/clarity-now, clarity-static, clarity-extra
and clarity-final. Impeccable flagged two existing Lab sheet size animations.
Kept sheet behaviour. Chromium verified the phone controls and lit Lab preview.
Unit checkpoint 7,933 passed, 106 focused checks after refinements, final build
and 49 browser checks plus 17 workflow checks passed. Simulation only.
No physical card, live account or deployment.

## Sprint · Five Studio design passes · 1 Jan 2027

Done locally from 812f48c0. Five passes on simplicity, first use, interaction
feedback, recovery and shared design rules. DESIGN.md and CLAUDE.md carry
Oxygen and Neon guidance. Impeccable flagged the timeline width animation,
now replaced by an opacity transition. Blood Browser evidence in Studio-29/
five-now. Checkpoint passed 7,930 unit checks. Final build, 43 browser checks
and nine workflow checks passed. Guard blocked ten local device reads.
Simulated devices only. No deployment.

## Sprint · Studio interaction review · 1 Jan 2027

Done locally from b2bb7656. Impeccable review reached 40/40 for the reviewed
Live show, Patterns, Projects and setup states. Visual evidence in Studio-29/
Studio-polish.html. Checkpoint passed 7,927 unit checks. Final build and 34
isolated browser checks passed. Guarded Show tests covered audio recovery,
strip routing and Stop visibility on 320/390 px phones with simulated output.
No real device, account, public deployment or hardware verification.

## Sprint · Studio next actions · 1 Jan 2027

Done locally on codex/studio-edit-20 from 2c719dd6. Twenty approved changes
across Live show, Patterns, Projects, hardware settings and strip discovery.
Impeccable scan and Blood Browser review at 1280, 390 and 320 px. Visual
feedback in Studio-29/Studio-before-and-now.html. Checkpoint passed 7,921
unit tests and build. After final focus and spacing corrections, 15 focused
checks, build and 27 isolated browser checks passed. Simulated card only.
No live sign-in, hardware check or deployment.

## Sprint · Studio wording and grouping · 1 Jan 2027

Done locally on codex/studio-edit-20 from Studio 3574. Twenty refinements
across cards, projects, settings and creative tools. Impeccable review and
Blood Browser screenshots cover desktop and mobile. Visual feedback available
in Studio-29/edit20 and edit20tiny, including the 320 px welcome actions.
Checkpoint passed 7,918 unit checks and build. After the narrow-screen spacing
fix the final build and 25 isolated browser checks passed. No physical card,
live sign-in or deployment in this Sprint.

## Sprint · Studio polish · 1 Jan 2027

Done locally on codex/studio-polish-15 from shipped 3568. Fifteen UI refinements.
7,771 unit checks and production build passed. Low disk space required linking
existing binary assets during build. 16 production UI regressions passed, plus
focused development tests including simulated card save/readback. Impeccable
clean on 26 edited UI files. Blood Browser 38 comparisons and six 320px views.
Review Studio-15.html in private bench evidence. No physical tests or release.

## Sprint · 29 Studio design treatments · 31 Dec 2026 Pacific

Done locally on codex/studio-29 from d118d12e. Extended the Oxygen and Neon
grouping across Studio. Checkpoint passed 7,768 tests and build. After two
320px fixes, rebuilt and passed 10 browser regressions and 8 daylight checks.
Impeccable found two existing Pattern Lab animation warnings. Blood Browser
captured 50 paired views offline with preview workers blocked. Visual feedback remains open.
Studio release requested for db184f50 and the controller tiles. Primary tracks
publication under the common Git directory via background-release after merge.
No physical checks, account access or firmware changes.

## Studio and card control — active, 2026-12-29

### First failures hidden by retries · 29 Dec, 00:09 PST · active

Shipped — Studio build 3528, firmware build 3500 (#905, phone layout).
The last real pair check used Studio 3526. On #904 revision 7e6df13b
the practice pair stored all five looks, reopened both projects and
played All in 12.4 minutes. All 24 GitHub jobs finished green, but
three tests needed retries. Do not use a green total as first-try proof.

On the same boot, a new build reported just before Save caused both
configuration and control writes in three of three practice cases.
85fb7c74 remembers the first live build for that boot. All six browser
rechecks blocked the unsafe save. A fresh verified boot can still save.
The new regression also checks the visible recovery message.

The Arrange timeout came from editing the two-strip starter before Rings
had saved. Check all three strips and the end of starter mode first.
The Card summary test also reported a match once. The old test did not
record the two counts. Require 44 vs 41, the actual wording and no write.
Keep failed traces for both browser passes even when the retry works.

After publication, start regular Chrome on the public site. Inspect
Neon over COM4, switch to Oxygen and check that only Tree is offered.
Then try Guest, five quiet saves and linked control. No further erase.

### Interrupted linked playback · 28 Dec, 23:13 PST · active

The first linked receipt appeared while clock requests were still in
flight. Waiting for both fixed the five-minute idle check four times.
Sleeping during the requests also left two unclaimed rows with no
Take control. Restoring the buttons exposed a second refusal on the
same cards when the scan returned a local name instead of the numeric
address. “Control of Tree changed. Look again.” appeared twice.

The local repair holds the original binding, checks the newly seen route
and requires a deliberate rejoin after an interrupted group clock. No
replay or takeover. On 26a63069 the three fresh interrupt cases and
all 15 adjacent group cases passed. These were private practice cards.
Real pair still needs the published USB switch and linked recovery tests.
No power cycle, Windows restart or room observation is claimed.

### Wi-Fi, then USB, then switch · 28 Dec, 22:58 PST · active

After Chrome quit, the first regular start of Studio 3526 found both cards.
Oxygen (Tree, 4f7c) and Neon (Mandala Test, ee68) each reported firmware
1.9.1 build 3500. Two COM4 inspections of connected Neon succeeded. Both
times switching to Oxygen and opening Card settings offered “Put Mandala
Test on the Wi-Fi”. No setup pressed. Private captures R1248 and R1261.

The permanent two-card regression showed the wrong offer on 1f17cc0a
and none on ec9cca1f. The new branch also labels local files of the same
title in the project switcher. Recheck after release from a regular
Chrome start. The separate Guest USB to Wi-Fi check starts with no pairing.

In the local group check, both attempts to send Aurora after a five-minute
clock jump returned “2 discovered · 0 available · 0 accepted · 0 verified”.
Both rows said “No one has control”. Investigate when the first group
command reports completion. Do not retry this case until repaired.

### Returning from solo control · 28 Dec, 22:49 PST · active

On Studio 3526 the group view showed “0 accepted · 0 verified” on
returning to All after a successful solo command. No command had gone
to the group. The browser test reproduced this after the first refresh
fix. The new check covers the solo change, switching back without sending
anything, and the next command to both. All 15 focused browser cases
and 140 source checks passed locally. Real refusal counts still show.

On both physical cards Blink returned a separate confirmation. Releasing
Mandala left Tree in the same window. Take control restored Mandala.
After a full Chrome quit and normal launch both IDs were verified on
firmware 1.9.1 build 3500. No one witnessed LED output or power return.
Windows remained running. A separate defect repeated twice when
switching back to Tree after a successful Mandala cable read. Tree
settings offered Wi-Fi setup for the already connected Mandala.
Preserve both cards and resolve this offer without reprovisioning.

### Returning to a linked pair · 28 Dec, 22:30 PST · active

On Studio 3526, firmware 1.9.1 build 3500, regular Chrome found both
controllers on the first open. Tree on Oxygen reported Plasma. Mandala
Test on Neon reported Aurora. All Fire, Tree Ocean, Mandala Aurora and
All Fire returned the right results on all four first presses. After
310 seconds a new Wi-Fi check still read Fire on both. After closing
the tab for about two minutes, both reported Fire and neither displayed
the old window as controller. The scope shown was “This browser only”.
The full wall showed both pieces. The small panel made Mandala very hard
to see. These are card replies, without an observer in the room.

Refresh cleared an earlier successful command and displayed a misleading
zero count. The new panel and wall checks catch it. Use “Status only”
for a check with no command. Preserve actual refusals and incomplete
replies. Both checks confirm a refresh sends no second pattern. Fourteen
focused browser checks passed with the change. This is separate from
the real USB, Guest and automatic save retests after #904.

### Switching and linked playback · 28 Dec, 22:03 PST · active

Shipped — Studio build 3526, firmware build 3500. In the integrated browser
checks a row selected in one project caused the next project to gain a new
composition. In #904 the row stays inside the open document. The short
rehearsal again saved all five looks, reopened both projects and changed
both practice cards. Studio now distinguishes repeated saved names by
position and keeps earlier USB inspection separate from current access.

Check All immediately after reload as well as after a quiet save. The two
paths differ. In the failing practice run All met a live HTTP stream 4.5 s
after the last frame. A socket idles out after 2 s, an HTTP lease after 6 s.
A separate test caught a write after another computer had taken control
during Stop. Rechecking the source prevented the write. Keep the editor
paused if a different writer is active. No new firmware required.

For a reload with one just-released editor, the first linked search
waits for the remaining HTTP lease and reads the same card again.
The next press still checks the complete group before sending. A
separate signed-out USB practice test reached Card settings on the same
Wi-Fi address with one read-only hello. Retest on public Chrome before
crediting those results to hardware. No new erase or power changes.

### USB to Wi-Fi · 28 Dec, 21:34 PST · active

Studio 3525 in Guest, firmware 1.9.1 build 3500. Inspect card over USB
identified the configured card and its installed project twice, including
after a reload. Both times the summary said “Not checked yet” and the
Wi-Fi check failed. Entering the address reported by the cable in the
separate Card screen worked immediately. Studio verified the same card
and opened the installed project. No reset, install or Wi-Fi change.

In #904 the standalone inspection keeps the valid USB firmware reading
separate from Wi-Fi authority. The first status request can time out
before a second, slower reply. Test a lost request plus a three-second
reply as well as HTTP and malformed replies. All three reproduced the
generic error before the repair. The exact hardware cause remains open.
Retest an unpaired Guest through the manual installer and a second
independent launch, then confirm the five real saves and linked patterns.

### First use and save receipts · 28 Dec, 21:02 PST · active

Studio 3524, firmware 1.9.1 build 3500. On the first returning Chrome open
both Wi-Fi cards connected. Tree accepted Plasma in 239 ms and Mandala Test
accepted Aurora in 530 ms. Both verified playback and the offline layout
after saving. Both incorrectly showed “That tap was not sent to the card.”
while restarting. No recovery press was needed. Guest search failed twice
after Allow. A new visitor may know only the last four characters of the
card ID. Show how to use them before waiting for the generic names.

In #904 the short library check now holds the reboot reply, polls while
the old boot reports the accepted save and watches for a transient refusal.
It caught the warning in 29 seconds. The repair completed two saves and
reopened the correct look. The earlier 12-minute rehearsal verified five
saves and group play but missed this warning. Check for a competing stream
after a group command as well as before it. Next, repeat with a fresh Guest
and five changes on the real pair after public release. Keep the original
Tree file separate from its playback copy. No visual result is available.

### Group after separate saves · 28 Dec, 20:33 PST · active

PR #898 merged at `2d7fe651`. Hardware retest is still open.
On the next branch, `codex/verified-playback-on-return`, five practice
changes with the normal quiet interval saved once each. Their offline
copies and both reopens matched. All together found two cards, but their
saved looks had no name in common. The follow-up now offers live patterns
only when both report compatible built-ins and complete, matching details.
A short five-save repeat reached Warm Fade on both with no extra save.
A separate incomplete-list check sent nothing. Confirm this on the
published client before relying on it. The signed firmware is unchanged.

### Same edit number on two visits · 28 Dec, 20:25 PST · active

After Ocean, leave Tree and return to save Plasma. On two practice runs
the card and backup held Plasma. Studio said “Saved online” but reopened
Ocean. The second visit reused edit number 1. Use
`node scripts/lightweaver-dev.mjs quick library` for the focused case.
The correction on `codex/verified-playback-on-return` passed with both
normal and delayed library replies. All five short practice saves, their
readbacks and both reopens passed. All found both controllers but offered
no common look when the two saved lists were disjoint. Keep group testing
separate from installation. A genuine wiring change also blocked a save
silently. The correction explains the light test without sending or
opening setup. No new physical or optical result is implied by these checks.

### Pattern changed during a pending save · 28 Dec, 19:23 PST · active

PR #898. Hold the wiring reply for Aurora, then choose Ocean in another
comp. Twice the practice card received Aurora. At 1e43517b it received
only Ocean after the new quiet interval and reported Ocean on the next boot.
The focused replay and all six related checks passed. Use
`node scripts/lightweaver-dev.mjs quick latest` to repeat just that case.
Verify the public build, five quiet saves, two reopens and linked playback
on the real pair. The earlier physical run on 3520 saved cleanly only
twice in five switches. The connected Tree copy lacks its original drawing.
Keep the separate artwork file. No optical proof or Windows restart claim.

### Save and restart under load · 28 Dec, 18:39 PST · active

PR #898, codex/card-elements-and-active-controls. The first integrated
checks at db90acff completed 22 jobs. GitHub spent 1,403 seconds fetching
the repository on cloud shard 1. That job hit its 30 minute limit. No
release claim. The full local record keeps first misses even after a retry.

In the separate recovery branch a practice Guest search found the card
after a delayed Allow. An interrupted color check required another look
before accepting answers. Both failed on the earlier build and passed with
the changes. A stale project version on a renewal was reproduced in a
controller unit test. Confirm the linked swap and the separate layout copy.
Use the checked-in browser test settings, including VITE_LW_TEST_SERVER,
when sharing the isolated preview. Production omits the test LED markers.

R969–989 in Guest on Studio 3521. The disconnected TEST preview stopped
again after reload. Forge started it. GPIO 16 showed Ocean in front. Hide,
show, clear and undo worked in the copy. No card writes. Next real route
is still five quiet saves on both cards, then reopen and compare. The last
confirmed playback was Ocean on Oxygen and Fire on Neon. Steel was offline.
Do not erase, update or reset Oxygen. Never infer visible output from a reply.

### Two independent discovery routes and continued saves · 28 Dec, 17:56 PST · active

The old Find another card screen could throw before either USB or Wi-Fi
started. Both browser reproductions failed, then passed with the same
selectors in 9.5 s and 3 s. An interrupted preview saved its first offline
layout after two matching reads and an empty project list. A separate
lost renewal kept its stream and produced one automatic configuration
save. Returning to an old window left a named rival in control until an
explicit takeover. All are guarded engineering results, pending release.

Tree in Guest R966–968 reopened TEST after a stopped preview and one
reload. Preserve the original. Next required real check is five changes,
five stored looks, matching backup and clean reopen. Do not infer the
cause of an existing offline copy failure from a first-install repair.
The two cards last reported Ocean on Oxygen and Fire on Neon.

### First attempts on two real cards · 28 Dec, 17:23 PST · active

Studio 3520, firmware 1.9.1 build 3500. R814–952. All five switches reached
the chosen card. Oxygen stored Ocean and Plasma. Neon accepted Aurora and
Ocean but stayed pending for 448 and 300 seconds. Neither had a recorded save.
A deliberate manual save stored Fire. The fifth choice on Oxygen stored Fire
but failed to confirm the offline layout. Ocean saved on retry. Keep both
failures open until a fresh real switch, two minutes idle and a clean reopen
all work on the first attempt.

Studio 3521 Guest R953–965. The exported Tree opened without an account.
Card showed a partial recorded count and the full 708-position drawing.
The TEST preview stopped while editing its name. No card was connected.

Release includes the setup and save changes with element names. Isolated
browser checks covered a first install, edits during the save, four delayed
or refused replies, comp hover and picture comparisons. Recheck in regular
Chrome with no heavy tests running. A physical power cycle, two controlled
Windows starts and LED observation remain unverified. Never erase Oxygen.

### Group results and narrow recovery · 28 Dec, 16:14 PST · active

R774–801, Studio 3520. Four first presses and four fresh reads matched.
All chose Current sections. Tree on Oxygen held Ocean and Mandala on
Neon held Aurora for 309 seconds. Both reported Fire 257 seconds after
the final All press. These are device replies. No optical observation.

R802–813. Oxygen opened playback as 12 straight strips twice. Card said
“Studio and the card match.” The library drawing has 708 positions
including 155 mirrored positions, with 553 addresses on four outputs.
Keep the original intact and label partial playback clearly.

The longer Tantalum label put Stop below the phone viewport twice.
The compact result passed both discovery checks. The stronger 390 by
844 test verifies the lower edge remains clickable above the footer.
Check the integrated version before release.

### First direct reinstall · 28 Dec, 15:51 PST · active

Shipped — Studio build 3520, firmware build 3500 (#897, 9b756c07).
Checked the public release record and staged files. In one regular Chrome
tab, the approved Neon install verified the same ID and release over USB
in 44 seconds. One Wi-Fi submission restored Mandala Test. No port
reselection, retry or physical button. R736–772. Two earlier stops stay
in the journal. Do not carry erase permission to another run.

The artwork resumed Fire and the saved composition showed Ripple.
All together read Fire on both before a press. Current sections returned
two acceptances and two verifications. R774–779. Clarify the separate
roles of the playing look and the saved composition, the USB result
after setup and the completion labels. The physical lights are unseen.

For #898, the hosted first run caught a 305 px tab and a Close button
that moved when Release expired. The compiled checks on the repairs
passed. A first read during recovery could revoke the retiring link.
The two restart checks now pass, including a fast boot during a slow
probe. The two trial checks passed without extending the deadline.
Record the next hosted results and local first attempts separately.

### Check the return after saving · 28 Dec, 15:08 PST · active

With one shared project, even a completed save or manual Take control
could leave a preview active on a return to the first card. The practice
case sent five extra frames, then 22 on the repeat. The manual case sent
19. Keep the display permission for this document separate from a pending
save. Three browser tests now pass for a pending save, a completed save and
control without an edit. Returning to the first card sent no extra
frames or writes. The physical test still needs the public revision.

### Element names and deliberate changes · 28 Dec, 15:00 PST · active

Hardware is Oxygen (Tree) and Neon (Mandala Test). The last public
observation was Studio 3519 and firmware 1.9.1 build 3500 on both.
An exported Mandala Test reopened signed out. USB recovery is in #897.
Only the confirmed Neon ID is in scope for the current install test.
Read the live software and joined network again after the restart.
Earlier destructive permission never applies to a later run.

The next Studio change gives 118 different automatic names before
Oxygen 2 and Neon 2. A deliberate pattern press can move the same
installation between idle windows of one browser. Group actions block
automatic transfer. Independent computers still need card support.

Practice checks reproduced a cached name after a blank restart, two
group interruptions and a silent save on a quick round trip between
cards sharing one project. The repaired browser kept Ripple in the
shared composition, sent nothing on return, previewed on a deliberate
repeat and saved Plasma only on a new choice. One project stayed open.
Run the integrated checks and verify on the public build. Physical
light output remains unobserved.

### Restoring Neon · 28 Dec, 14:16 PST · active

Studio 3519 opened Tree on Oxygen and Mandala Test on Neon. Both reported
firmware 1.9.1 build 3500. The first paused Layout picture timed out on
open and reload (R720, R722). The online copy was current. A fresh Chrome
window opened the exported file and showed 12 lights on GPIO 16 with
Ripple (R726–735). This is Adrian's test project. No lamp observations.

Before the next reinstall, verify the published fix and the full Neon ID
on COM4. Keep Oxygen, all originals and electrical limits intact. Check
the returning project, startup copy and controller after automatic restart.
The practice tests caught a stale grant after setup and a marker stop that
could go unconfirmed. Require a matching restore and an acknowledged stop.

### Customer opening and USB return · 28 Dec, 13:46 PST · active

Studio 3519 on Chrome Guest found Neon on COM4 and opened Mandala Test.
Settings said Neon, the tab said Spirit, and a second cable check confirmed
the same ID. Settings reported 1.9.1 build 3500 (R695–713). No hardware
write. A guarded slow download also exposed a customer opening race on
reconnect. The published project now keeps priority over automatic pickup.
Verify the restart and return via COM4 on the published repair, with the
full Neon ID and a recovery file. Preserve Oxygen and the saved originals.

### First opening and offline save · 28 Dec, 13:15 PST · active

Studio 3518 and firmware 1.9.1 build 3500 on Oxygen and Neon. Both were
reachable on the returning profile. Studio acknowledged all five pattern
previews. The last Fire save warned “The lights are updated. The offline
layout copy was not refreshed.” Guest later saw Plasma in the editor for
Tree. Evidence R568–636 and R660–666. The lamps are unobserved.

Guest failed automatic Wi-Fi discovery twice. The 4f7c and ee68 checks
worked. Find another card located Neon but opening Mandala Test disconnected.
The offline copy then opened as Ripple. Play patterns displayed an old
Fire message after the switch (R639–694). No save in Guest. Next, verify
the USB return on COM4 and repeat that exact fresh-browser switch after
release. Only the full Neon ID is eligible for a reinstall. Keep the saved
projects and Oxygen protected. The numbered element names are a separate
browser change.

### Hardware names and recovery · 28 Dec, 12:14 PST · active

Studio 3517. Sky is now Oxygen (…4f7c, Tree, 553 LEDs) and Spirit is
Neon (…ee68, Mandala Test, 12 LEDs). Both remained on 1.9.1 build 3500
and kept the names across a real Wi-Fi reload (R567). The original
Mandala was never built. Rhodium is an offline account entry. No person
is watching the LEDs. Only the controller with the full confirmed Neon
ID is an installation target. Never erase, reboot or update Oxygen.

The next clear check is Guest → Find my card on Windows, with a fresh
USB choice, then compare Settings and the active project. Check the
saved revision and layout separately. A warning after a matching save
and an early group availability count still need hardware follow-up.
Keep automatic name allocation, shared project switching and deliberate
two-tab takeover separate from these USB checks. Opening the same online
project on a second card must retain all its compositions. A tab switch
alone cannot authorize a write.

### Connect, return and keep the right project · 28 Dec, 10:05 PST · active

Shipped — Studio build 3517, firmware build 3500 (#892). Ordinary Chrome
reached both pieces on the first visit. Two fresh Guest cable permissions
opened Spirit’s project. Both then said USB was unchecked. A new layout
from either piece stayed empty and left both installed projects intact.
All five solo changes reached the selected card, only two stored cleanly.
All six group actions received the intended replies. A takeover left the
old “2 available” count in place (R486). Guest found neither card without
an address on two visits. Connect could keep the other project open
(R427, R445) or return to an older draft. No Guest write. No visual proof.

Current batch checks discovery by ID, two offline copies, saved settings,
group ownership and quiet saves. Separately reproduced a stale route
after discovery, a late recovery rejected after reboot, and the offer to
install again after losing the USB reply. Keep those follow-up regressions
separate from the first-attempt record. Compare the worker’s actual
project, startup look, wiring and saved revision on reopening, including
the other card after every switch. Preserve signed firmware, full identity,
no account or button requirement, no repeat erase and no automatic replay.

### First return, restart and storage · 28 Dec, 07:07 PST · active

Shipped — Studio build 3516, firmware build 3500 (#891). Both installed
projects opened on the first returning Chrome visit. Six group and solo
commands verified, including both handoffs (R209). The group still showed
two available while another tab held one card. That tab’s preview stopped
twice. Guest missed both searches (R224, R230). Each local name worked.
After Sky’s offline Tree, Spirit’s player said Mandala Test and the
Patterns editor said Tree, even after reload (R251, R254). No Guest save.

Separate engineering checks reproduced the wrong editor name in both
autosaves. The repaired build preserved the two records through reload.
A native USB close after the station reply could change the boot. Both
positive cases now acknowledge the original boot once, even after one
missed read. A changed boot still blocks the handoff. First Find and
install require separate hardware proof. No visual, power or reset claim.

The local release command repeated 79 desktop specs. Comparing both
lists removed 908 duplicates and kept all 1,519 distinct cases in those
two commands, with the separate filters and matrix unchanged. The quick
suite now selects 13 actions. Record the first miss and require the same
scenario to work again before reporting recovery. The 90% timing goal
is measured separately from the repair.

### Card receipts and recovery · 28 Dec, 06:14 PST · active

Shipped — Studio build 3516, firmware build 3500 (#891). Returning Chrome
found both installed projects without a retry. One press of All → Current
sections returned 2 accepted and 2 verified. Left → Ocean reported a change
on Tree alone. The original 3515 Guest and USB failures remain on record.
The work below needs a first attempt through the public site after release.

Run `node scripts/lightweaver-dev.mjs quick next` first for a known fault.
See [Checking a card repair](docs/workflows/quick-card-checks.md). The eight
practice cases passed together without a retry in about 90 s. A missing
manual save receipt failed first and passed with both ordinary reload
and reload during control renewal. A save needs a verified readback.
A faster reproduction alone cannot close a fault. Compare identical
checks and track real card outcomes separately. No LED observation,
physical power cycle, new erase or cross-computer lock is claimed.

### Faster feedback · 28 Dec, 04:44 PST · active

The primary integrates a short isolated two-card journey, the release
checks, the test clock and a worker handoff. Player owns the local
30-second diagnostic history and display. Comps connects switch, play,
storage and group acknowledgments. The app owner covers USB stages and
the delayed second read. No card, credential, firmware or upload changes.
Keep the actual Chrome journey separate from the software checks.
Studio 3515 remains the verified live release. The selected connection
label and actual project title passed 183 focused checks and four isolated
browser cases. Both still need a live first attempt.

### Two different cards and two recovery copies · 28 Dec, 04:17 PST

Shipped — Studio build 3515, firmware build 3500 (#890). Clean Guest
found neither board in two searches. Checking each full Wi-Fi name
verified the two IDs. Spirit opened Mandala Test (12 lights) and Sky
opened the offline Tree (553 lights). Both reported a match and warned
that original artwork was missing. Returning to Spirit showed Tree in
Patterns and Mandala Test on the card. Reload kept the mismatch. Recent
projects listed two copies of Mandala Test and no Tree. Stopped before
sending any look or save.

Local changes. Check one ID or its last four characters on the first
screen. Keep the current project during lookup. On a verified change,
start a strip recovery from a clean document and keep each recovery
record separate from saved originals. Show the card’s own title. Keep
the switch open through the selected read. The former early Connected
message allowed Escape to cancel a switch while it was still opening.

Browser checks reproduced the old failures and passed after repair,
including different layouts with a shared project ID, interrupted reads,
two independent returns, fresh controls at 320 px, Back and an empty
Wi-Fi search. Retest on a published build in a new Guest. Compare Control,
Card settings, Patterns and recent copies on both selections and reload.
No erase, firmware change, brightness or power adjustment. LED output,
a physical power cycle and two Windows restarts remain unverified.

### Same-piece revision guard · 28 Dec, 07:22 PST · active

Shipped — Studio build 3516, firmware build 3500 (#891). The first returning
Chrome visit found both cards. Six group and solo choices verified including
both handoffs. The earlier USB and separate-draft failures remain open.
Guest still needs a correction for the name after returning from Tree.

A guarded browser reproduced an extra quiet configuration and restart when
another installation advanced the same project's revision. Require the
verified receipt, matching boot and revision at each existing read, including
the last read before sending. Explicit saves still follow the review route.
First a deliberate Ripple install and then a quiet Plasma save survived
reload. Changed or incomplete evidence kept the draft separate. The
five repeated checks included a fresh tab and an active Wi-Fi gap. No claim
of cross-computer locking, physical USB verification or light output.

### Return after a save · 28 Dec, 05:58 PST · active

#891 merged at a0abca69. Publication proof pending when recorded.
GitHub saw frames in 9.9 seconds after strip counting restarted. The
hotspot check also passed. One setup entry and one slow activation needed
a retry. The first attempts remain failures.

The next batch covers a local ownership renewal during reload. The
previous window blocked All for ten seconds. Suspending its next renewal
reproduced it. The repair passed two forced runs, both ordinary and
interrupted reloads on this batch, and 155 focused checks. Different
owners and work in progress stay protected.

The practice wiring restart lost confirmation on two attempts. A brief
Start button could fool the test. On older firmware the first repair
never ran. The final version reached a usable confirmation twice each
with a lost read and with 3.5-second replies. Each recorded one candidate,
one activation and no automatic confirmation. Another nine checks covered
recovery and refused outputs. Repeat the original journeys in Chrome after
publication. Keep the original projects, card identities and physical
observations separate from these engineering results.

### Reliable return to playback · 28 Dec, 03:36 PST

Shipped — Studio build 3515, firmware build 3500 (#890, e2e51ce0).
In regular Chrome all five presses reached their intended target. Zero
of five ran cleanly through storage. Sky saved twice despite preview
errors. Spirit's separate draft stayed live without a confirmed save.
Replaying an installed pattern also triggered a second storage cycle.
On fresh Windows Guest, the USB restart check failed twice. Wi-Fi search
missed both cards twice. Checking by local name restored both installed
projects on first try. Neither card copy contains the original drawing.

Local batch after group return. First Find releases the two native USB
signals in order after a verified reply and names the failed verification
step. Focused checks passed 171 cases and two runs of three browser cases.
Other fixes cover an empty layout, delayed frames, repeat play, visibility
of preview-only drafts and keeping the chosen address while counting.
Repeat fresh Find, switching, automatic storage and opening a new project
after publication. No firmware changes. No observed physical light output.

### Initial setup and group playback · 28 Dec, 04:37 PST

Regular Chrome 3515 found both physical cards on first launch. All → Fire
verified both. After five minutes Look again still read Fire from both.
Spirit's settings hid its project name despite Control reporting it.
Actual LED output, USB recovery and five clean saves remain unverified.

Isolated checks for this batch. The guarded restart and readback passed
252 tests. Two forced 409 card-restarted replies each led to one config,
one attempted reboot and new-boot frames. The earlier build sent zero
frames. The count retained its selected address through Wi-Fi refresh in
three browser checks with 15 unit cases for safe recovery. No real card
was programmed in these engineering checks.

Next sprint. App owns typed card ID recovery in the picker. Primary owns
integration, checks and public Chrome observations. Keep live device reads,
first failures, recoveries and software-only evidence separate.

### Empty layout in Patterns · 28 Dec, 02:31 PST

3514. Regular Chrome showed 0 strips in New layout and 44 sample LEDs
in Patterns twice. Add lights first stayed disabled. Both installed
projects and revisions stayed intact. The separate Sky draft preview
also stopped on two visits. Check it again after #890.

Local correction. Explicit new projects begin empty. The practice
project still has circles. Patterns waits for the first strip. Model
and browser regressions failed before and passed after, with 67 Node
checks and six browser cases in isolation. No card commands in the new
test. Repeat + → New layout → Patterns in regular Chrome after release
and recheck both installed projects before closing the Bench item.

### Address checks and stable connections · 28 Dec, 01:33 PST

3514, regular Chrome. After 48 minutes and reopening the website, Art
Studio found 2 of 2, both reporting Fire. Guest Chrome, 01:12. Check
address for Spirit’s local name said “No card replied at this address.
Check local network access and the address.” as soon as Allow was
pressed after about 5 s. One reload recovered it. The previous result
remained while typing Sky’s name. Sky answered first time. Both IDs
matched. Both Connect actions worked but each re-sorted the next card
under the pointer. A brief “Keep Mandala Test and save to card” while
opening Sky was left alone. Open the offline copy showed the installed
Tree with 553 lights on 12 strips. No writes.

Local fix. Start the normal card deadline after Chrome answers. Clear
stale notices when an address changes. Keep existing Connect targets
in position as results arrive and a row becomes active. Five browser
regressions failed before and passed after at desktop and phone sizes.
One wider regression then waited on an absent prompt after a failed
read. Bound that race to 500 ms after rejection while a pending browser
decision keeps 45 s. All 114 focused tests and 11 browser checks passed. Repeat in
a new Guest on the public build before counting this route as reliable.
USB and power limits unchanged.

### Guest Wi-Fi connection and delayed labels · 28 Dec, 01:02 PST

3514, Guest on Windows. Twice, Spirit appeared reachable in Find cards
but Connect waited for the full sweep, then said “Could not verify this
card. Find cards again or check its current address.” The two bottom
tabs did switch to the right cards. On both reloads Spirit briefly showed
Tree before Mandala Test. No project change. Keep the first-try failures.

A fresh result can end the sweep. Only a missing reply to a fresh,
explicitly selected identity at that address gets one more read. Refuse
conflicting identities, expired results, rejections and superseded requests.
No repeated writes. Delay the title until the first check and hold Control
and + in place as names arrive. The isolated case with a shared project ID
reproduced the wrong title. The real cause still needs a live retest.

Focused checks passed, including a missing backup and a 78 px movement
before the fix. Of 27 wider packaged checks, 24 ran clean. Three required
a development module, so exercise the same saves through the menus. All
three widths passed with isolated cards. Repeat against the source and
retest both Windows profiles on the public revision before counting a pass.

### A second card in Guest Chrome · 28 Dec, 00:42 PST

Studio 3514 lost Spirit after first pairing by address and opening
Sky. While searching, Open Tree shifted up 28 px and another action
occupied the same spot. In the isolated reproduction the shift was
27.94 px. Keep search notices below results. A fresh approved direct
pairing now keeps a per-card tab without restoring deleted entries.
The regression passed twice, including nine related browser checks
and 137 units. Old missing records still need explicit pairing.

Separately the plus menu listed both as soon as the network was known.
It blocked Connect during the rest of the search. Both attempts to
connect to Spirit just afterwards failed verification. Sky stayed
selected. No install or pattern change on this path. Repeat after
release from a fresh Guest and a returning session.

### Returning to a two-card group · 28 Dec, 00:22 PST

Public Studio 3514 opened both real Wi-Fi cards on the first try.
Both still run 1.9.1 build 3500. Ten ordinary group choices across
3513 and 3514 worked. A second editor releasing a member left no
way to reclaim it. A longer idle period also left zero available
with no owner. Reloading once recovered both. First presses in 3514
are four of six including these faults. Neither LED output nor a
second computer is verified.

Both failures reproduced in isolated browsers. A fresh claim can now
rejoin a released idle member after another tab gives it back. A late
timer reproduced both unavailable rows. Only an exact unchanged local
expiry can return to free for the next deliberate play. Observing a
room and rejoining alone send no pattern. The 188 focused units and
eight browser checks passed locally. Repeat the second-tab handoff and
long idle with the public build before counting either as passed.

### Rejoin a released piece · 23:23 PST

First tries in Studio 3513 now total seven of eight group commands.
Both cards still reported Fire after 31 minutes. Releasing Mandala
left just Tree held. All then asked the operator to take Mandala
back without offering that action. Reloading once recovered both
receipts. The controller list also reversed the left and right order.

The app owner repaired the two group views. The primary reproduced
both faults, checked the screens and integrated the browser tests.
The group offers a fresh claim on an explicitly released member.
It cannot take another operator's card or replay an old pattern.
The next choice is deliberate. The list follows the artwork order.
All 183 focused Node checks and two sets of six isolated browser
checks passed. The second set includes a competing owner and a
refresh before reclaiming. Recheck the handoff on the public site.
The actual cards still say “This browser only”.

### First-use recovery and switching · 23:06 PST

Studio 3513 found both on a second normal open. One window took and
released control twice. A late practice report shifted All together
under the pointer. Once open, the group reported different choices
after the earlier cable and Guest checks. One All command restored
the common choice. Both answered again after two and five minutes.
Seven first presses in the group have confirmed receipts. Reopening
a tab does not establish a cold boot or prove the physical LEDs.

The following browser batch protects the project during a second
connection, remembers a first tab press, checks both transports after
one native USB restart and keeps the verified Wi-Fi address through
a wiring restart. It also handles a stalled built-in preview and a
fresh replay after reload. In isolation the delayed report moved a
button 267 pixels. The repair held both group controls still on a
wide and a narrow screen. These fixes still require public checks.

Next, test initial discovery without history and the recovery path
separately. Recheck the installed identity, five first choices and
quiet saves before grouping. Keep a real failure even after recovery.
Keep the protected card on its current software. A second computer
and an attended power cycle remain separate checks.

### Switching and saving · 22:36 PST

On public Studio 3513, Windows Chrome reopened both cards. Five first
pattern presses reached the intended card. One preview ran uninterrupted.
Only the larger card stored its two changes. All six group and solo
actions reported the correct receipts. Both reported the group choice
five minutes later. Those receipts do not verify the LEDs.

Guest missed automatic Wi-Fi discovery twice. Cable discovery also
stopped twice when the USB and Wi-Fi startup IDs differed. An explicit
address check and Connect worked first time on each card. Opening the
second one briefly offered to save the first project. A reload repeated
the offer. Opening the offline copy recovered the correct project. Both
bottom tabs then switched correctly but ended up with the same label
even though Control listed the two different installed projects.

This batch fixes the label, group status and delegation between windows
in one browser. A newly reproduced handoff during a save now requires
the viewer to read the current card before taking over. Repeating ten
browser cases twice against the compiled repair passed 20 of 20. Keep
the first failure and all browser retries in the release evidence.

The next batch addresses recovery across one verified restart, first-use
address entry, picker safety, interrupted previews, replay and save
confirmation. Repeat Guest first discovery, the second connection,
five saves, reload and group play on the relevant public builds. Do not
attribute changes to a card until Studio shows its new state. The small
test layout remains a substitute for missing original artwork. No
physical restart or visual playback was observed.

### Release and two follow-ups · 21:06 PST

Shipped — Studio build 3513, firmware build 3500. PR #887 merged at
c0bde7af on main. The tree matches 8d977ad5. Main Tests 52227177118
and deploy 52227839259 passed. The primary started the release observer
for c0bde7af846e5cc68adc70474b457581a621c145, PID 9684. The result in
the common Git directory at `lightweaver-releases/active.json` confirms
independent live proof. Main remained on the same commit at the check.

GitHub 52223569197 passed the second-output setup check with no retry.
Two other checks needed retries. A restarted counting setup migrated
to an unapproved hotspot and paused with no frames for 15 seconds.
The Windows diagnostic reproduced it. On an unchanged Patterns save
after a five-second Wi-Fi interruption, the test returned to the installed
state with no config write. Changing to Aurora and resaving Fire each
produced one write and the correct startup look in follow-up tests.
Keep both misses and their direct regressions in the next repair record.

The display follow-up owns the verified tab name, keeping control after
two matching save receipts, and current versus remembered group looks.
A separate follow-up isolates counting after a restart (comps owner)
and save confirmation after Wi-Fi loss (card owner). Primary owns
integration and checks the real cards in Chrome after live proof.

Keep releases to two or three related fixes. Use a separate release for a
wrong destination or a risk of losing a design. Complete the release gate
and verify the public build before counting a fix as shipped. Record first
attempts apart from recovery and from simulated checks.

The returning profile found both controllers on Wi-Fi after an unexpected
Windows interruption. The restored test layout matched its controller.
The tree reported a different revision. Both reported the installed
sections after the interruption instead of the previously selected shared
look. No evidence identifies when playback changed. No controller reset
or additional installation was requested in that check. A later shared
Fire choice had no visible acknowledgement on its first press. After
reload the next press and an independent read both returned Fire on two
cards. Physical output remains unobserved.

The isolated release tests passed for direct single-window search, explicit
page fallback, first pattern presses on a dark or older controller, USB
inspection ownership, and a CH340 handshake during a wall-clock jump.

Of 87 first-cable checks, 82 passed initially. The five failed cases passed
after fixes for a dropped reply, a starter saved as the recovery copy and
lost pattern choices at startup or in an open window. Seven focused cases
passed on both the compiled browser build and development preview at
4f825cbb. All 42 targeted desktop and mobile checks passed. Keep the 87
in both the local release and hosted checks.

A separate mid-restart tap reached a practice controller exactly once.
Twice Studio still said “Previewing in Studio”. A new boot invalidates the
old controller permission. Use read-only confirmation on the verified
card, boot, project and zones. Never repeat a write to confirm it.

Report progress per repair. Give the previous count, current count, what
the worker can do, which build is public and the remaining physical check.
Show first tries separately from recovery and practice results.

After release, compare the returning and clean first starts, five target
changes, installed project readback, then both, left, right and both.
Preserve the first failure and the response from each piece. Treat a live
choice separately from the project a card plays at startup. Keep controller
firmware and cross-computer tests on their own release path.

Browser branch codex/studio-3510-card-reliability from 2feb818b.
Public testing on 3510 and 3511 with two physical controllers running
1.9.1 build 3500 exposed false USB and Wi-Fi timeouts, a missing project,
wrong-target offers, stale preview reports and partial group results.
Both reported the shared look after recovery. Automatic discovery failed
from a clean profile. No physical light, power cycle or Windows restart
proof. Keep original designs and the first controller's firmware intact.
Do not carry erase approval beyond that session.

Primary integrates tests, docs and the release. App owns controller rights,
project identity and switching. Comps owns the source shown by Patterns and
Layout, wiring and preview recovery. Player owns USB, groups and the
separate firmware change. See docs/control-and-play-order.md.

Practice checks covered old pairings, simultaneous claims, lost network,
reassigned artwork, interrupted storage, offline test lights, scoped color
checks and exact-card recovery. After a second project appeared under the
same content fingerprint, the old Timeline could advance it. Recheck before
dispatch. A two-controller rehearsal covered first install, restore, swap,
new boot, separate looks and one shared choice. The tests cannot establish
the condition of a physical artwork.

Release requested at 21:21 PST. Publish the Studio changes first with the
same-browser fallback. The controller protocol needs separate card-side
support for cross-computer enforcement. Keep signed releases and proof
separate from the existing hardware. No additional factory reset.

21:55 PST · Active Studio release, PR #887. Initial checkpoint passed
6,202 checks and a build. Hosted tests caught additional reconnect, wiring,
first-click and owner-phone issues. No publication yet. Verify the fixes,
then check the exact published files and repeat both independent and grouped
play in regular and fresh Chrome sessions. For the 33-item status and next
steps see Documents / Lightweaver Bench / 2026-12-26 / Reliability checklist.
Recovered steps are still first-attempt failures. The second piece is running
a 12-light test design pending the original wiring.

23:06 PST · PR #888 merged as 212f4628, register only. Control across
computers is still parked. Card firmware and published site are unchanged.
PR #887 reached 74ed69ed with 6,250 checks and a production build. The
release remains blocked. Engineering checks reproduced a stale tab owner
after Save, a starter illustration offered for install, an immediate click
on a returning artwork and a lost verdict after a wiring restart. Verify the
corrected branch under delay, especially replacing one controller with
another and reopening a saved project without replaying it. Retain public
build and physical-card results separately from the practice-card runs.

23:22 PST · PR #887 remains open. Hosted run 52070842505 finished
with 15 passing and eight failing jobs. The local checkpoint at dc1c2808
passed 6,276 checks and built Studio. A held save blocked a second window,
then allowed it to claim the free card after one verified install. The
interrupted wiring rehearsal rolled back the temporary outputs. An opening
race asked to replace a just-recovered project with itself. Recheck that
repair and keep the warning for genuine edits. No new physical writes.

23:50 PST · Hosted run 52074660317 at bf36db36 passed 18 jobs and
failed five. The next batch covers both phone tabs, a late return to an idle
card, the restart after counting, two windows installing, Live sound Stop
and representative card IDs in practice. Recheck the intermittent Keep
saved looks failure. Public 3511 at 23:39 still showed Fire beside both
pieces after Look again. Both previews were blank. No evidence of continuous
physical output. The worker still needs the saved browser profile.

00:01 PST, Dec 27 · 0f6878d8 passed 6,295 local checks. Both names
fit at 320 and 390px. Simultaneous installs led to one write. Five direct
switches took 1.51–1.81 s each on Windows. Saving both, returning to the
first and choosing Ocean still left Draft. The protected read made the card
look busy and local expiry differed by 13 ms. The exact timing now passes
in native checks at db5e460a. A separate route change paused Live sound.
Verify the same card, boot, project and owner before continuing on the new
address. Repeat both browser cases before publishing.

00:28 PST · 32aedf72 passed 6,309 checks. In the hosted browser, an
edit less than a second before local control expired was refused. A late
receipt also marked a different project saved. Recheck both cards near
expiry, wrong and matching receipts across reload, release on leaving
Pattern Lab and recovery during Live sound. Keep the visible card order
across discovery. The linked restore and swap test received a 409 on
renewal. Inspect both owners across the project change. No hardware changes.

00:38 PST · 10a803de built with 6,333 checks. All nine targeted browser
rechecks, nine Lab recovery cases and the first tap 935 ms before expiry
passed. A 75 s late save was recognized. Later drafts, revisions and
projects were not marked saved. Reload took 8.7 s under load, then 2.1 s
on retry. Both writes verified once. After reopening All, Fire reached
both cards but the idle timer expired on the first. Retest the two
controller grants after swap, activation, restart and group re-entry.
The GitHub run on 32aedf72 failed five browser groups and their summary.

01:07 PST · 28e3df22 passed 6,343 checks. Hosted run 52082902441
passed 22 jobs including swap, reboot and return to All. One browser
group and the summary failed. Layout hid the deliberate save after a
rename on an idle, verified card. Windows also offered board setup after
pairing an already playing card. Recheck both, including no implicit
write. Ten previously skipped build-change cases passed across desktop
and phone. The phone run passed 38 of 44. Reset was hidden after enabling
strip match. Recheck it with the preview still running. Public Studio
remains 3511. Neither physical card has been changed by these checks.

01:26 PST · ad766474 passed 6,346 checks and all 44 phone cases.
The idle Layout save after a rename wrote exactly once. The desktop and
phone strip controls both passed. A different case, renaming after Ocean
already saved on GPIO 18, left the new name only in Studio. A save after
counting with 13 s replies lost its link twice. A background status check
stopped at six seconds while the foreground reads all succeeded. Recheck
the identity on a slow save, keyboard focus after pairing, Escape during
rename and one automatic save per edit in both editors. A first invitation
load timed out at five seconds and passed in 3.9 s on retry. Two blank-card
checks passed, including a second card with no inherited install message.
Only practice controllers were involved. Continue in PR #887.

**Dec 27 17:55 PST · Sprint release continuation.** The 01:38 local session ended before the desktop checks finished. Candidate 30fd73c4 passed 6,357 checks and a build. GitHub run 52088526749 reported a save-progress gap over 600 ms in two Patterns journeys, with one failing all attempts. The 13.1 s practice save separately dropped a correct target after three 12 s background reads. Share the scoped read allowance during the verified save only. Compare the phone pointer and its target in one settled frame. Recheck these on the isolated preview before updating PR #887. No physical test, install or publication is inferred from these engineering results.

## Connected project playback — 2026-12-22

Primary integrating codex/tree-playback. Play patterns opens installed controls
without saving the draft. Settings holds project choices, setup and recovery.
Exact browser matches survive a second online match. A return destination alone
cannot start installation. Chromium practice card covered Tree on phone and
desktop, pattern selection, blackout, retry after a failed read, saved matches
and explicit replacement. No hardware writes. Physical Tree playback needs eyes.

## Card project choice — 2026-12-22

Studio release candidate on codex/ship-card-chooser from build 3433. Continue
the current draft, start new, or load saved work. Sign-in opens online projects.
Card settings follow the project choices. Flash opens a separate reset review.
Practice card only. No physical writes or firmware changes. Focused Chromium
tests covered desktop and phone layout, draft preservation, browser saves,
account sign-in and sign-out, blank and installed cards, blackout recovery,
and reaching the factory reset screen without a login or USB prompt.
The Linux checkpoint passed 5,342 tests and the Studio build.

## Current Sprint — Studio sign-in and artwork bundles — 2026-11-17
Owner: primary. State: verified locally on `codex/project-backup-restore`,
based on `a73e56e1`. Google and email-code sign-in share an approved Studio
account. Owners add buyers by email and assign artwork. Local save and load
remain signed out. An assigned buyer opened artwork, exact wiring and verified
recordings with no prior cache; unassigned access was denied. Legacy projects
with missing recordings open with a recovery notice and installation is blocked.
Checkpoint: 3106/3106, production build and staged Pages graph passed. Project
API checks: 166/166. Browser gate: 76/80 initially; three harness cases and the
unchanged history/delete focus case passed on focused rerun after fixing the
test-only Vite harness. Actual 390px screen inspected.
Next: configure the Google client and verified email sender, enroll a reviewed
owner, and prove the protected preview before production cutover. No publication.

## Current Sprint — project backup and restore — 2026-11-17
Owner: primary. State: verified locally on `codex/project-backup-restore`, based
on `a73e56e1`. Projects puts file open and backup together above the libraries.
Bad files support retry, cancel preserves the draft, delayed backup preserves
newer unsaved edits, and partial card exports identify the missing artwork.
Chromium 10/10, including actual download, fresh-profile import, and matching
layout and device settings on re-export. Desktop and 390px inspected. Integrated
checkpoint 3103/3103 and production build passed. Local Studio preview on 4173.
Card `lw-b0fe81f61b44` on firmware 2407 retained the same boot, project and ready
playback. Its editable repository head is empty. Next: reopen an exact editable
copy of the development project and verify recovery before considering a factory
erase. Publication is outside this Sprint.

## Current Sprint — remembered-card reconnect — 2026-11-06
Owner: primary. State: implementation and verification active on
`codex/reconnect-all-paths-20261106`. Prior PR416 is shipped: independent
production proof verified Studio build 2389 and firmware build 2320 for merged
`b8bc1e874b3f083f117a87e178fb4db7a3b10ee1`.
Current failure: Windows cannot resolve `lightweaver.local` although the same
card answers at `192.168.18.50`; Studio used the hostname ahead of its verified
IP and did not bind a successful bridge IP to the paired identity. Current
candidate saves a verified same-card bridge IP, prefers paired station IP for
reconnect, and offers read-only exact-card USB address discovery when DHCP moves
the card. Focused connection unit tests 116/116 and production Vite build pass.
Checkpoint Windows unit run has 3 unrelated/environment failures (CSP bootstrap
byte hash under Windows line endings; temporary job artifact rename EPERM); focused
browser regression and release gate are in progress. No firmware change or card
write. Next: finish browser/checkpoint and release verification, then PR/merge,
background publishing, and strict live proof before claiming shipped.

## Previous Bench — USB/Wi-Fi reconnect — 2026-11-05
Owner: primary. State: Bench connection passed; PR416 shipped, Studio build 2389, firmware build 2320. Correct runtime ID is
`lw-40402bad4f7c` (ROM MAC bytes reversed in ID); the earlier derived ID was
wrong. CH340 UART COM5 and native USB COM6 were correlated to the same chip.
The pre-recovery active image was non-Lightweaver Arduino with an 8 MB layout;
the signed Lightweaver 1.2.2 needs the 16 MB layout. NVS, boot, table, OTA,
app and old SPIFFS were privately backed up; NVS was read twice with matching
hash. Signed boot/table/app were restored through COM6 without factory-image
erase, NVS or OTA write, or physical button. Independent readback exactly
matches signed boot/table/app and backed-up OTA. NVS changed after boot but
saved Wi-Fi/project are confirmed by USB and LAN. Card is station-connected at
192.168.18.50, so setup AP is inactive. Three read-only USB reconnects succeeded
with bounded hello retries (~2.1 s each); the last boot matches LAN status.
Card reports build 2320, project `lightweaver-bench-discovery-v1`, GPIO38/41
256 pixels each, command/playback ready. Adrian observed Studio Connected after
replacing `lightweaver.local` in its failing tab with `192.168.18.50`. Windows
DNS could not resolve `.local` while the card page at the IP returned HTTP 200.
The connection test passed; physical LEDs were not observed.
PR416: https://github.com/theyemingzhu/LED-Programming/pull/416. Focused
optional-scan deadline regression was red then green; reader 24/24 and USB
baseline 76/76 passed. Known-IP browser regression 1/1 passed with rendered
form inspected. Release gate constituents passed on 784b3110: core/projects,
Mapper, production jobs, deploy/build graph, Studio release, browser regression,
production 68/68, unit 3089/3089, release UI 528 passed + 1 flaky, client,
Studio/Pages builds and staged graph, firmware binary freshness. Browser
regression had two flaky cases under CI retry; projects browser had one.
Monolithic Windows gate lacked `c++`; isolated WSL initially lacked locked
Mapper dependencies and `/private/tmp`; an obsolete Flow test selector was
repaired in 784b3110. Passed stages were retained while failed suites reran
focused or standalone. Last observed public Studio was build 2385 at 7e338a06.
PR416 merged as `b8bc1e874b3f083f117a87e178fb4db7a3b10ee1`; independent
live proof passed through the non-LLM observer. Remembered card ID before
recovery remains unknown. The newer reconnect Sprint above addresses the
remaining stale-host path.
Evidence and one next step: docs/bench-sessions/2026-11-05-lw-40402bad4f7c-usb-wifi-reconnect.md.

## Current delivery — card-first Studio resume — 2026-09-29
Owner: primary manager. State: authorized release; repaired failed gate, resuming.
PR379: https://github.com/theyemingzhu/LED-Programming/pull/379.
Branch codex/card-first-resume; checkout /Users/adrianrasmussen/.codex/worktrees/card-first-resume/led.
Installed controls now use card state independently of draft; explicit adoption,
exact/last-seen facts, per-card navigation, patch-only brightness and uncertain-write
readback preserve draft and installed playback. Checkpoint3019unit,21browser cases,
production build and phone/desktop screen inspection passed before publication.
Candidate11769445 passed release stages0–7, then blocked on obsolete immediate-save
footer expectation. Repair exposed and fixed real scene-source omission: visible
Review and save draft now calls complete source+playback save with existing guards.
Nine focused browser cases pass, including zero writes on review, edited source and
playlist/look preservation, delayed replies and explicit adoption. Existing passing
prefix evidence retained with its original revision; affected browser gates rerun.
Prior deployment index.html308→/ live-proof blocker also fixed with strict same-origin
root canonicalisation and unchanged hash/length checks;12 affected tests pass.
Durable runner: common Git lightweaver-releases/candidates/pr379/publish.py, state.json
pins revision/base/tree and persists gate progress before exact merge/observer handoff.
Production publication remains blocked until required checks pass. Not shipped.
Physical card read-only baseline: lw-b0fe81f61b44, firmware2160,41GPIO18,
provisionalSetup:false. No card writes, flash or physical playback proof.
Next: resume immutable repaired candidate; report shipped only after exact deployed
artifacts are independently proven live with Studio and firmware build numbers.

## Current Sprint — GPIO output choices — 2026-10-24
Owner: primary. State: done locally on codex/add-safe-gpio39. N16R8 card uses
octal PSRAM, so GPIO36/37 cannot be outputs; GPIO38 was already approved.
GPIO39 is in the shared contract and firmware FastLED registration. Studio
offers it only when the card reports it; older cards retain their menu. Complete
legacy project port lists retain their saved identity/hash. The screen was
inspected at desktop and 390px; focused new/old-card browser checks passed.
Integrated checkpoint unit 2997/2997 and native Rollup check passed. Default
Vite config bundling hit a Windows sandbox access denial; the equivalent
production build passed with Vite's runner config loader and service worker
generation passed. Firmware PlatformIO N16R8 compile passed. No card flash,
release, deployment, or physical LED observation. GPIO39 needs a future card
update and Bench observation before claiming real-strip proof.

## Current delivery — client player — 2026-09-29
Owner: this manager. State: limited-save follow-up verified; commit/push to PR375 next.
Confirmed scope: Save on the lights; Studio reads it back. Only the player Owner
tools link is password-gated; direct Studio remains accessible by owner choice.
New Update pattern saves edited brightness/speed/hue for exact installed ID and
revision, confirms fresh readback, and preserves original project/recipes/wiring.
Switching patterns clears hidden unsaved edits. Saved settings do not leak to a
plain next pattern; startup saved controls beat a different-pattern resume record.
Studio drawer has Refresh saved settings; two independent browser contexts prove
phone save40%, reselect/reload40%, Studio readback40%, original project unchanged.
Follow-up evidence: unit2996/2996, client8/8, player/owner11/11, drawer2/2 (second
passed unchanged after clean same-port preview restart), workflow5/5, native
pattern/playlist10/10 and live-look7/7, bridge contracts, final firmware compile,
both production builds and client graph PASS. Phone390px screenshot inspected.
Logs: /private/tmp/lightweaver-pattern-checkpoint.log,
/private/tmp/lightweaver-pattern-browser.log; /tmp/lw-client-pattern-compile.log.
Screenshot: /private/tmp/lightweaver-client-pattern-saved-phone.png.
Publication remains unauthorized: prior automatic review rejected main merge;
user then requested verification/limited saves, not publication. Do not merge
until explicit authorization. PR375 baseline94b77f13 (build2303); follow-up head
will be recorded after push. No card flash or physical persistence proof.
Working: automatic Studio-link pairing, no address field, installed patterns,
repeat/stay, brightness/speed/hue, persistent playlist add/remove/reorder/duration.
Owner tools uses existing password/session and server-checked owner role at
/api/owner/studio. User confirmed this phone-entry scope; public Studio unchanged.
Runtime remains same-Wi-Fi card control, with exact card identity and revision checks.
Firmware1.2.1 compiled; native playlist/live-look14/14 PASS; narrow client bridge9/API.
Focused evidence: corrected client browser7/7, pairing/model6/6, drawer2/2 PASS;
release support57/57; client graph2/2. Phone/desktop test-card screenshots inspected.
Domain: Cloudflare Pages lightweaver-client and light.mandalacodes.com CNAME/TLS
active. No app deployment or hardware update yet. Original checkout edits intact.
Integrated release gate PASS: 2,996 unit tests, mobile42/42, production68/68,
final UI521/521 plus regression groups and client/owner9/9; both production builds,
Studio63-file graph, client graph and staged artifact/freshness checks PASS.
Evidence: /private/tmp/lightweaver-client-release-resume.log and
/private/tmp/lightweaver-client-gate-state.json. Source prefix retained from initial
run; no passed suite rerun for the owner correction. Actual no-address connection
view inspected in the in-app browser; no card reached or modified.
Physical gates: actual card reboot/power-cut persistence and LED appearance
unperformed. No flash or destructive recovery. Stable preview is port4173/client.html.
Observer runtime installed (90e71127…), but no candidate publication started.
Next on explicit authorization: merge PR375 exact head, fetch merged SHA, start
background-release.mjs with that revision and verify persisted state/live PID.

## Continuous repair and publish loop — active
Owner: primary manager. Adrian authorized repeated problem-finding, bounded repairs and background shipping until stopped. Durable chat heartbeat `lightweaver-repair-and-publish-loop` resumes actionable work every 30 minutes and must not merely poll CI. No hardware flash for browser-only changes; physical visual proof is not inferred.

### Previous release: control refresh and completed Wi-Fi recovery — shipped
Owner primary. PR #370 merged at c1344f4089fd0e474442294a385511106f3a33dc, Studio build2274; firmware2160 unchanged. Tests36522802545 and production deploy36524083814 succeeded. Independent live proof passed; persisted shipped record read once at this integration boundary. Studio2274 / firmware2160 proven live. Drawer now refreshes on same-card boot or installed-project changes, rejects old replies/retries, and holds controls disabled until matching readback. Ordinary unchanged polling does not refetch. Wi-Fi completion now requires a durable recovery save: unavailable/quota storage keeps verified station evidence on the current setup context, offers save-only retry, and does not resend credentials or flash. A throwing retry exits the saving spinner with actionable recovery.
Evidence: both defects witnessed red, focused drawer green and installer3/3; integrated2940/2940 unit tests, all32 affected browser scenarios, production build and staged63-file graph pass. Primary inspected phone drawer/desktop storage screenshots and real card drawer loading/close-focus behavior. No hardware writes or firmware changes. Private evidence /tmp/lightweaver-control-recovery-*; screenshots /tmp/lightweaver-extra-hour/card-controls-refresh.png and /tmp/lightweaver-poststation-save-blocker.png. Publication runs independently; continue the bounded investigation below, not model polling.

### Current batch: recovery-save boundaries — verified; release handoff next
Owner primary. Branch `codex/commissioning-save-boundaries`, base main c1344f40 / Studio2274. Native Bridge install/recovery now refuses launch when the project saved but its recovery record did not; specific error permits retry. Panel exact installed/staged restoration must save progress before success/installed marking; save failure retains prior-attempt recovery and retry reads evidence without another project push. Existing bridge adoption order preserved so pairing failures remain retryable. No stage-navigation, storage schema, firmware or hardware change.
Evidence: Bridge baseline navigated once with false commissioning save. Strengthened panel baseline recorded exact readback and blocked-save hit, then incorrectly advanced to Check lights. Earlier panel RED only showed generic error and was insufficient; corrected before integration. Focused fixed installed/staged unavailable and quota cases passed; final integrated checkpoint2940/2940, production build, all116 affected browser scenarios and staged63-file graph passed. Primary reviewed both recovery screens; no duplicate project push and one Bridge launch on recovered retry verified. Primary owns review and delivery; workers frozen. Private evidence /tmp/lightweaver-readback-causal-red, /tmp/lightweaver-readback-quota-final, /tmp/lightweaver-extra-hour/bridge-commissioning-save-red.md.
Next: normal PR/merge and durable background handoff. Final evidence /tmp/lightweaver-commissioning-boundaries-{checkpoint,browser,staging}.log. Remaining panel acknowledgement/handoff/rollback false returns are source findings only; don't blanket-fix without recovery semantics reproduction. Earlier screenshot suggested low contrast on Restore saved project, but integrated enabled-button screenshot is legible. Read-only CSS trace suggests disabled opacity/color interaction; reproduce disabled computed/rendered state before proposing any fix.

### Previous release: delayed project loading and USB recovery storage — shipped
PR #369, exact main a828783321519e00a36661021297328d8056e955, Studio build2272; firmware2160 unchanged. Independent live proof passed; hosted Tests36521009227 and production deploy36521941071 succeeded. Persisted shipped record read at this batch's integration boundary. Fixed delayed project loading overwriting newer work and prevented clean USB erase without a saved recovery record. Evidence retained in prior commit/workboard history and /tmp/lightweaver-stale-guard-*.

### Previous batch: identity badges and release checks — shipped
PR #368, exact main d607b582aa89802b8a2b2ae7502c763f241fd2fe, Studio build2270; firmware build2160. Independently proven live by durable observer: Tests36519234619 and real deploy36520248596 succeeded, exact live-byte proof passed. Persisted revision/proof/event records under common Git lightweaver-releases, read at the next batch's handoff. Shipped2270; newer2272 above is also proven live.
Fixed invalid returning-owner fixture that blocked2268 without weakening real identity checks; corrected false Installed-on-card header for live project mismatch and authoritative wrong physical card while preserving offline history. Added14 missing critical-smoke spec files to the local release suite with a red/green coverage guard. Evidence: continuity15/15; returning-owner/blackout three repetitions each; header direct/bridge/offline/wrong-card red/green repetitions; complete critical smoke138/138; final unit2935/2935, production build and staged63-file graph verification. Actual matching-card software screen and mismatch screenshot reviewed. Private evidence /tmp/lightweaver-extra-hour and /tmp/lightweaver-wrong-card-badge-green. No hardware writes.

## Additional pre-work stability hour — merged; publication blocked
Owner: primary manager. Authorized extension started 2026-09-29 02:19 UTC; local checks complete 03:09 UTC, within the 03:19 target. Base main78b1d7f3 (build2266, mirror PR #366). Repaired unresolved same-ID project copies incorrectly claiming Setup complete and duplicate interrupted USB resume attempts. Existing editable draft and Save paths preserved; cancellation permits retry. Also repaired an inherited test selector from Mirror to Fold, preserving its geometry assertion.
Evidence: focused project/import/section matrix18/18 across three repetitions; setup UI3/3, USB recovery9/9, geometry selector3/3; integrated unit2934/2934, mobile42/42, production68/68, final release UI418/418; earlier release contract/browser stages passed. Production build, staged graph63 files and signed firmware freshness passed. Actual integrated configured-card screen inspected; phone readiness screenshot reviewed. Read-only card sample61/61 over15 minutes: no error or reboot, unchanged project fingerprint, all readiness true, heap stable. Card firmware2160 unchanged; no hardware writes this hour.
Artifact/evidence: branch codex/prework-stability-pass; docs/prove-sessions/2026-09-29-prework-stability.md and private /tmp/lightweaver-extra-hour. Merged PR #367 at revision29cb7cbdd9d65bf665c54e8b3de36ae754669977, Studio build2268; firmware build2160 unchanged. Hosted Tests run36516042957 later failed J02: the fixture asserted an installed fingerprint its saved skeleton could not produce. The observer recorded terminal blocked, so build2268 is NOT SHIPPED. The continuous repair batch above corrects the fixture and closes the local release coverage gap; no blind retry of this revision. Previous Studio2254/firmware2160 release is proven live.

## Pre-work release repair — shipped
Owner: primary manager. PR #365 merged as Studio build 2254, exact revision 23131c64f3e3c6b283202242940b55c6e6651f20; firmware build 2160. Durable observer independently proved live deployment and exact build graph (Tests run36509356446, deploy36510655016). Status read once at the start of the additional hour; public no-store release marker confirmed 2254. This repaired stale preserving USB test expectations after build2252's blocked release, with unchanged product source and all78 affected scenarios covered. Existing three real preserving USB passes retained. Evidence /tmp/lightweaver-preserving-ci-repair-proof.txt and common Git lightweaver-releases state/history. No hardware flash for this test-only repair.

## Three-pass unattended verification — completed available gates; fixes shipped in2254
Owner: primary manager of three-pass-card-proof chat. Three real signed preserving USB reflashes passed; three independent-pattern/reboot/preservation passes passed; representative browser lifecycle cases repeated three times passed after recorded fixes. Source repairs merged in PR #364/build2252; a stale test blocked publication, repaired by PR #365. Studio2254 with firmware2160 independently proven live. Original browser draft and saved card mix restored. Evidence: docs/prove-sessions/2026-09-28-three-pass-card.md and private /tmp/lightweaver-three-pass, including failed attempts and exact readbacks. Not fully PROVEN: no newer signed Wi-Fi target and no physical visual observation. Those remain unperformed gates, not passes.

## Manager delivery view — 2026-09-28

### Background publishing — implemented, installed, release handoff next
Owner: this manager. State: active until candidate merged and observer verified.
Artifact: codex/stack-release-checks; installed per-user LaunchAgent
com.mandalacodes.lightweaver.release.94a4c1e2c02e and pinned runtime under Git common
lightweaver-releases/runtime. Global coding policy and ship skill updated.
Working: model-free detached observer; exact revision/signing child, skipped-run
rejection, staged deployment receipt, independent live Studio/firmware byte proof,
bounded retry, one terminal event/desktop notification, interrupted-login resume.
Evidence: 88 integrated Node tests pass; detached startup and interrupted resume
pass with isolated fake CI; workflow YAML and diff check pass. Installed service
loaded. Existing product release evidence and actual stack screen review retained;
no duplicate launch run for this CI-only batch. No firmware/code/card mutation.
Next: merge this coherent batch, start observer on exact main, verify live process
and persisted checking state, then return the build conversation. Production proof
runs in background; until it passes the stack release remains NOT SHIPPED.

### Stack chip width and packing — verified local build
Owner: this manager; Sprint glitch loop. State: done at local-build boundary.
Artifact: codex/project-pattern-stacks, refinement on local d8c3f0df.
Working: chips reduced from 220x134px to 148x104px on the actual desktop.
Five fit across instead of three; ten fit in two rows. Phone retains two columns,
unclipped single-row actions and square palettes. No selection behavior change.
Evidence: density regression RED before CSS and GREEN after; 2/2 affected browser
checks passed. Actual 1280x800 and 390x844 reviewed; production build PASS
(/tmp/stacks-tight-build.log). Screenshots: stack-tight-desktop.png and
stack-tight-phone.png in this chat's visualizations directory.
Next: owner review in existing 9220 preview. Local only; no deployment/firmware.

### Compact stack action row — verified local build
Owner: this manager; Sprint glitch loop. State: done at local-build boundary.
Artifact: codex/project-pattern-stacks, refinement on local 62ac29d7.
Working: Preview, Edit and Playlist share one 30px row, including used status.
Evidence: focused desktop/390px layout and action regression PASS; actual desktop
and phone inspected; production build PASS (/tmp/stacks-compact-actions-build.log).
Screenshots: stack-actions-compact-desktop.png and stack-actions-compact-phone.png
in this chat's visualizations directory. No behavior, firmware or release change.
Next: owner review in existing 9220 preview.

### Stack selection, explicit actions and gradient tiles — verified local build
Owner: this manager; Sprint. State: done at the authorized local-build boundary.
Artifact: codex/project-pattern-stacks, refinement on local cebfa3d0.
Working: selecting a stack switches locally without opening its editor, scrolling,
or sending a card command. Explicit Preview shows the whole stack in Studio;
Edit opens controls; Add to playlist adds once and then shows In playlist.
Smooth square palette thumbnails identify each section; Off remains dark.
Phone controls and four-thumbnail rows fit at 390px. Draft/save guards preserved.
Evidence: 17/17 focused Patterns browser tests; integrated checkpoint 2869/2869
unit tests and build PASS; final spacing build PASS. Actual desktop and phone
reviewed. Logs: /tmp/stacks-actions-checkpoint.log and
/tmp/stacks-actions-build-final.log. Screenshots: stack-actions-desktop.png and
stack-actions-phone.png in this chat's visualizations directory.
No deployment, firmware, storage schema or card changes.
Next: owner review in existing 9220 preview; release requires authorization.

### Stack chips and explicit creation — verified local build
Owner: this manager; Sprint. State: done at the authorized local-build boundary.
Artifact: codex/project-pattern-stacks, refinement on local 74067ccf.
Working: compact side-by-side chips with one expanded editor; visible New stack,
Stack name, Save stack and Save changes. Creation/expansion scrolls to the editor
and focuses its name. Full section assignments are visible; Patterns has a clear
Return to save action. Existing unfinished new stacks can be resumed.
Persistence: New captures current default and every displayed section without
changing the source record. Draft writes are verified before switching; unfinished
new drafts preserve untouched sections across chip changes/reload. Errors remain
visible. Existing layout-review and Lab guards remain enforced.
Evidence: focused New/save/Resume/lifecycle/browser checks passed; integrated
checkpoint 2869/2869 unit tests; final production build PASS. Actual 1280x800 and
390x844 reviewed. /tmp/stacks-chips-checkpoint.log and
/tmp/stacks-chips-build-final.log; screenshots stack-chips-desktop.png and
stack-chips-phone.png in this chat's visualizations directory.
No deployment, firmware changes, card mutation, or storage schema change.
Next: owner review in existing 9220 preview; release requires authorization.


### Compact stack workflow — verified local refinement
Owner: this manager; Sprint. State: done at the authorized local-build boundary.
Artifact: codex/project-pattern-stacks, refinement on local 0d492d27.
Working: compact single-row stack library, clickable names, color segments, direct
Add for unused stacks, section assignments and lifecycle actions under More.
Save uses one name/action row; secondary playlist/details actions remain accessible.
Errors/review warnings stay visible; linked-update notice appears when dirty.
Actual 1280x800: saved row 222→61px; save panel 249→150px. Phone rows 73px;
44px controls retained, metadata wraps, no decorative grid behind stack library.
Evidence: 24 relevant browser checks passed, final swatch sizing regression passed,
production build PASS; actual desktop/phone checked. Screenshots: stack-minimal-
desktop.png and stack-minimal-phone.png in this chat's visualizations directory.
No deployment, firmware, persistence schema or card mutation. Capacity unchanged.
Next: owner review in existing 9220 preview; release requires authorization.


### Stack finesse and functional ordering — verified local refinement
Owner: this manager; Sprint. State: done at approved local-build boundary.
Artifact: codex/project-pattern-stacks, refinement on91de724b in samecheckout.
Working: compact savepanel keeps Tune visible; More/details disclosure; separate
Save-as-new versus Repeat; usedstack offers Arrange playlist; picker previews
append order and playlistpositions; phone Add stacks/Back to order navigation.
Evidence:56distinct relevantbrowser checks passing;2869/2869units; production
build PASS. Actual1280x800/390x844 inspected. Final evidence:
/tmp/stacks-finesse-arrange-final.log, /tmp/stacks-finesse-checkpoint.log,
/tmp/stacks-finesse-build-final.log, /tmp/lightweaver-stack-finesse-desktop.png.
Plan:docs/plans/2026-09-28-project-pattern-stacks-refinement.md.
No deployment/firmware change/cardmutation. Cardcapacitylimitunchanged.
Next: ownerreview in existing9220 preview, then authorized integration/release.

### Project pattern stacks — verified local build (chat 01a0e6bf)
Owner: this manager; Sprint. State: done at the approved local-build boundary.
Artifact: branch `codex/project-pattern-stacks`, managed checkout
`/Users/adrianrasmussen/.codex/worktrees/project-pattern-stacks/led`, base6dbffe67.
Working: full-section snapshots, separate project shelf and playlist picker,
Save & add, multi-add, Update/Duplicate/Rename/Revert/Delete/Undo, selective copy,
per-stack draft recovery, truthful storage errors/retry and section-change review.
Evidence: 2869/2869 unit tests; 97 distinct relevant browser checks covered and
passing after focused repairs; final production build PASS. Final8check log:
`/tmp/lightweaver-stacks-last-checks.log`; checkpoint:
`/tmp/lightweaver-stacks-checkpoint-final.log`. Desktop/phone inspected; image
`/tmp/lightweaver-project-stacks-review.png`; isolated preview127.0.0.1:9220.
Limit: ten4-section stacks save/reopen/export correctly; representative card
payload7243bytes exceeds existing3968. No silent loss; oversized install refused.
Dependency: firmware capacity expansion remains a separate pending scope decision.
No release, firmware/card writes or physical appearance proof. Owner4173 preserved.
Next: authorized integration/release; expanded card capacity needs its own approval.
Plan/evidence: `docs/plans/2026-09-28-project-pattern-stacks-build.md`.

RELEASE CANDIDATE VERIFIED: branch codex/browser-gate-latency throughb3f09b72.
Source9ceec06f fixes exact probation confirm/rollback, pre-send causechain and
same-component duplicate install; source review constraints passed,2857 integrated
unit tests pass. Browser90smoke allcovered (53journey/discovery +37UI/playlist),
preserving51 allcovered, windowless2 earlierpass; focused duplicate red2→green1.
Workflow55contracts pass. b2162e2b aligns current UI tests and candidate status;
b3f09b72 timedplaylist8/8 matching true physicalfixture. No hardware changes.
Source productionartifact2218 built successfully and fresh browser +serviceworker
reload independently renderStudio2218 without pageerror. ExistingIAB4173 turned
blank afteratomicartifactswap, persisted afterrestoring2213; investigateorigin/
session withoutclearinguserdata. Preserve45LEDownerbrowserdraft. Currentserved
preview reverted2213; candidate preserved/tmp/lightweaver-launch-2218. Root owns
normalPR/merge next, exactmainCI thenrealpublish andstrictgraphproof. Notshipped.
Sourceappstable; onlydocs/tests since9ceec06f. Allworkersdone; no duplicateaudits.


CURRENT HANDOFF: release_classifier_fix finished exact active-candidate HTTPS
confirm/rollback proof, not-sent cause-chain classification and synchronous
same-component duplicate install guard. Focused60 +cause-chain9 pass; preserving
browser51 allcovered(first32 +hardenedcase33 +remaining18); duplicate red2→green1.
Worker reviewing/committing app source now; parent running one integratedunit
checkpoint /tmp/lightweaver-launch-final-unit.log. Worker then exclusively owns
playlist-timed.spec.ts remaining8 (firstawaitconfigtimeout; no app edits without
actualruntimeproof). playlist_release_fixture owns finaldragcase in
layout-section-order and parenttestcorrections layout-divide/patterns-section-row;
37UI total includes24passed andpatternsremaining4passed, drag+playlist8pending.
53 journey/discovery cases allgreen, af2b0627; activecandidate status wiringdigest
harness addition pendingcommit. Native dragtrace revealed wrongrow hit, no source
reordering restriction found; instrumentgeometry beforeanynewgesturechange.
Parent failednoticecase passedinexistingisolatedclone; concurrentHMRaffected
primarytestserver, no noticecodechange. Keep testsisolated during sourceedits.
Main2213 stillnotshipped; newbatchcodex/browser-gate-latency notpushed. Both
publishersACTIVE. Full launch remainsauthorized. Usage91%weeklyordinaryallowed.


CORRECTED ROOT CAUSE supersedes preliminary staging diagnosis: firmware canonical
saved bench reports knownGoodProject=true while provisionalSetup=true. Simulator
incorrectly forced knownGood=false, an impossible command-ready envelope. Do NOT
expand bench staging authority to satisfy that fixture. Playlist worker owns
simulator canonical/probation truth and full candidate identity persistence;
release worker owns only real exact-candidate confirm/rollback defect if honest
probation fixture reproduces it, plus independently valid pre-send error handling.
Strong agent resolving contract read-only. Usage89%weekly, ordinary use allowed;
continue focused critical-path work, no duplicate broad suites.


PRELIMINARY SETUP DIAGNOSIS (corrected above): strong read-only setup_contract_diagnosis found
HTTPS bridge denies wiring-candidate after temporary bench discovery because
bench knownGoodProject=false. Exact bench replacement permits config only, but
real project structural IDs require candidate. CardPushControl mistakes rejected
runtime-not-ready for post-write reconnect/readback. release_classifier_fix now
owns bounded app bridge/push fix + focused library safety tests + preserving
spec under strong plan. playlist_release_fixture owns journey specs and simulator
fidelity as needed after coordinated file boundary. Do not bypass signed firmware,
exact identity, candidate authorization or visible confirmation to green tests.
Strong model justified by consequential authority ambiguity, implementation Sol.
Parent integrates and verifies actual screen after source change, then launch.


CURRENT RELEASE REPAIR04:40UTC: main2213 Tests36376291673 confirmed CANCELLED,
not deployed. Logs show first35 browser cases passed, 90-case smoke group then
ran20min without progress. Browser jobs now parallel1e468c8c with per-case
progressa6d8c58c, same coverage/retries and whole-workflow deployment authority.
Root playlist_release_fixture owns journey-continuity (804d4435 exact valid
installed-project fixtures; J16/J30 green, intentional drift J22/J22b unchanged),
journey-count-save scoped selector, journey-j01 staged setup diagnosis, and
remaining failed/unrun smoke cases on9385. Root release_classifier_fix owns
preserving-firmware-update case33 (temporary discovery project remains after
old test clicks); first32 passed, remaining18 pending on9253. Workers coordinate
same setup symptom, no overlapping source edits. Parent windowless2/2 passed on
exact main2213. No app source change since50d1da18. Primary integrates branch
codex/browser-gate-latency, then normal PR/merge, all-main Tests, real deployment
and exact staged/live graph proof. Full launch explicitly authorized; both
publishers ACTIVE. Preserve preview2213, owner45LEDdraft, physicalcard2160.


RELEASE GATE REPAIR04:30UTC: owner explicitly demands fix recurringdelay and
finishlaunch. Currentmain2213 browserrun36376291673 cancellationrequested after
local fifthsmokegroup reproduced journey-continuity J16 blackout expectedConnected
butactualSave-to-card/project-mismatch. Root playlist_release_fixture owns that
fixture diagnosis and failed/unrun90cases on9385. Never weakenblackout/recovery or
driftprecedence. Fresh-install23allpass across focusedruns, one transientVite reset.
Newbranch codex/browser-gate-latency frommain2213 contains1e468c8c: threebrowser
suites nowparallel, allrequired, same2retries, failfastafterexhaustedfailure and
traceartifactretention.55workflow/classifier/releasecontracts pass; patchreviewed.
No push/mergeyet, no productionpublish; source/runtimeappunchanged. Primary gets
cancelledCIlogs toidentifyadditionalcauses andintegratesnextPR. Proof2213ready,
localpreview2213/current45LEDdraft/card2160preserved. No obsoleteworkerrestarts.

LAUNCH GATE LATENCY04:22UTC: main2213 Tests36376291673 source/cloud/production/
firmware PASS; browser still in its single shell step since04:07:28. Diagnosis:
178 serial scenarios (125smoke+2windowless+51firmware-update), CI2retries,
60s test/15s assertion timeouts. Live joblogsAPI404; public UI requires sign-in,
not bypassed. No proof yet of stuck specific test. Primary retains currentrun.
Root playlist_release_fixture now runs ONLY previously-uncovered fresh-install-
usb-wifi23 cases locally9385 with maxfail1/retries0 to expose hidden timeout;
stop redundant remainder if exact-main browser passes. No source edits authorized
for this diagnostic yet. Release remains not shipped. Main proof artifact2213
built/staged/verified; local4173 upgraded to exact2213, owner45LEDdraft preserved.
After this shipment, improve named CI stage visibility/profile before parallelism;
never drop scenarios or bypass safeguards simply to make gate green.

MERGED LAUNCH2213: PR354 merged8fee1a0568d2dad48f916716b6e9aa607e39e9df.
Both publisher workflows restoredACTIVE under explicit full-launch authorization.
Exact main Tests36376291673 running; primary follows result then automatic deploy.
Clean managed launch-live-proof at exactmain2213 builds/stages for independent
strict PROD_CHECK_REQUIRED live proof after publication. All workers finished,
no duplicate audits/tests. Local4173 still tested2209 app-equivalent candidate,
45LED draft/current four patterns preserved, card2160 untouched. Not yet shipped.

LAUNCH READY04:05UTC: remaining Layout release cases all green:49/49 count/
kaleidoscope/selection/card-send (207d383b, sourcefix50d1da18),24/24 Wiring
(eeeeee89). Full release UI remainder now covered with retained prior passed
cases; no unresolved test failure. Final2855unit/build/stage/verify and real
screen2209 count/Undo proof passed; only test/docs commits followed. Both isolated
runtime source trees byte-matched primary after countfix. Proof checkout9253
released, tracked copies preserved as stash7ce95529 and
/tmp/lightweaver-proof-9253-verified-layout.patch; clean for terminal-main proof.
Primary owns PR354 ready/push/normal merge, restore publisher workflows, successful
main CI/deploy and independent live proof. Not shipped yet. No hardware writes.

LAUNCH REMAINDER SPLIT04:00UTC: after root40/73 passed, release_classifier_fix
relinquished Wiring and keeps only final card-send cases/three owned test files
on9253. Reused playlist_release_fixture Sol/medium now owns wiring-workspace
24cases and existing two selector edits on9385. No overlapping files/tests.
Primary reviewed staged-install test corrections: explicit start/confirmation,
retry candidates and matching-card topology remain guarded. No new source edit.

LAUNCH CANDIDATE2209/50d1da18: narrow direct-count regression fixed, focused
red→green proves256→41, wiring verification invalidation, reconciled run and Undo.
Primary final checkpoint2855unit tests and production build pass. Actual4173
screen verified Strip1 13→14/project45→46 then singleUndo restored13/45; saved
original draft and four original current patterns. Screenshot
/tmp/lightweaver-2209-release-count-verified.png. Card unchanged; no writes.
Workflow fixturecb33921a all9 green, exact output topology/readback plus missing
section no-write refusal. Root release_classifier_fix finishing73 Layout cases,
sole remaining release work before PR354 ready/merge/publish/strict live proof.
Publisher workflows still held pending verified candidate; launch authorized.
Usage03:50UTC85%weekly, ordinary use allowed. Do not restart stopped old chats.

LAUNCH FINAL OWNERSHIP03:45UTC: cross-chat app/consolidator workers told STOP
and hand back; no further edits/tests. Root release_classifier_fix Sol/medium now
owns narrow direct-count regression (DrawModePanel compact control disabled on
locked discovery strip), necessary setters only if needed, and remaining73 Layout
specs in managed launch-live-proof9253: primitives/kaleidoscope/selection-visibility/
send-to-card/wiring-workspace. Existing count setter/history must preserve safe
verification invalidation; never disable card guards. Root playlist_release_fixture
Sol/medium owns final4 workflow.spec cases in tempclone9385, after its20/20 Playlist
fixture fix547f7d3e. Root screen_release_selector Luna/low fixed obsolete section
selector, focused green6fa11ba9. Studio-hardening31/31 green8466aec4. Parent
release remainder91passed then Playlistfailure resolved20/20; next36 screen cases
passed plus fixedfinalselector; navigation14passed then workflowplaylist fixture
failure handedoff,3unrun. Wirebuildsheet4 and studio-route6 green. First appbatch61
installation/recovery tests green. No livepreview/cardwrites/deployment yet.

LAUNCH PARALLEL CHECKPOINT03:32UTC: app-owner01a0e50f initial four releaseUI
specs61/61 GREEN without edits. Now owns second disjoint73cases:layout-primitives,
layout-kaleidoscope,layout-selection-visibility,layout-send-to-card,wiring-workspace,
using managed launch-live-proof checkout. Root release_classifier_fix Sol/medium
now exclusively owns studio-hardening.spec.ts pagination/show-more race diagnosis
(expected48 cards actual72); primary9423 testport. Consolidator01a0e503 retains
compiled-zone fixture commit in patterns-v3 plus wire-build-sheet and deduplicated
card-edit-handoff/card-workspace/playlist-storage/screen-smoke/studio-route/workflow.
Parent directly resumed45group4 after worker execution stalled; final10Patterns
cases passed, leaving Studio hardening+wire-build-sheet. Log
/tmp/lightweaver-primary-group4-remaining.log. Do not duplicate assigned files.
Current PR354 pushed through61c6b91c; no app/firmware changes for launch repairs.

LAUNCH REMAINDER OWNERSHIP03:25UTC: consolidator01a0e503 owns Patterns/group4
and deduplicated releaseUI except FOUR independent specs now app-owner01a0e50f:
universal-install, project-recovery-fixtures, connection-center-quality,
layout-hardening. App owner temporarily uses managed launch-live-proof checkout
for isolated browser checks; parent waits for release before terminal-main proof.
Do not duplicate these tests/edits. Current test-only fixes:733c0afb LED count
accessible name, cda9a453 preview/edit scope,61c6b91c status/always-on preview.
Compiler-derived zone-range fixture under focused repair; targeted slider and
seven impacted safety checks passed; no application source change. Mobile42,
factory freshness and previous exact-main CI source/cloud/production remain valid.
PR354 draft; publisher holds not restored yet. Current source guards are working,
obsolete tests must be corrected without weakening exact identity/range checks.
Progress/usage03:22UTC84%weekly, ordinary usage allowed. Parent owns merge/deploy.

LAUNCH PR354 ACTIVE: classifier correction7ebf95c9 now proves exact repair diff
validation=true/signing=false;32 classifier and30 release/installer tests pass.
Primary reviewed minimal fixture3b32dbf7 and drag-order435bce73 changes; focused
install/readback and drag/export checks green. Mobile42 passed. Consolidator
finishes only unperformed release cases with exact app source unchanged from
mergedmain2195. PR https://github.com/theyemingzhu/LED-Programming/pull/354
is draft until remainder verified. No deployment yet, publisher holds stay until
ready. Current user instruction authorizes launch through independent live proof.

LAUNCH REPAIRS 02:55UTC: playlist safety refusal reproduced as test electrical
profile mismatch (WS2815/1500mA vs simulated WS2812B/2000mA); 3b32dbf7 aligns
fixture, focused install+readback green without app safety changes. Classifier
cd35203a retains validation for exact browser USB helpers without demanding signed
firmware; 31 classifier,11 release,19 installer tests passed. Primary found own
CI-only repair diff still classifies as signer-required; same Sol worker owns
focused correction before merge. Consolidator found obsolete numeric drag-handle
assertions in patch-board.spec.ts, owns bounded test repair then unperformed
release remainder. Preview2190/user45LED draft/card2160 preserved. Publishers
remain held until verified candidate ready; current full-launch authorization
permits restoration and deployment. Usage83% weekly, ordinary use allowed; reuse
passed exact-main CI and focused evidence, no redundant agents or broad reruns.

ACTIVE FULL LAUNCH AUTHORIZED: owner says Continue until fully launched.
Supersedes merge-only hold; parent will restore publisher workflows once verified
candidate ready. Repair branch codex/launch-integration-fixes from main b8ffc751.
App owner01a0e50f Sol/medium repairs playlist smoke, bounded src/test ownership.
Read-only release_policy_diagnosis Astra/medium assesses validation versus signing
classification; stronger reasoning justified by cross-workflow release authority,
then bounded implementation returns to Sol. Consolidator01a0e503 Sol/medium runs
only unperformed launch stages on mergedmain, reusing proven CI stages and stopping
at first real failure. Primary integrates/merges/deploys/strict live proof; no
physical card or future pattern-details pass until current shipment verified.

POST-SHIP PATTERN DETAILS brief ready, implementation still queued: manager
01a0e5dd identified pitch in LayoutCanvas.jsx canvas callout and fixed148x32
stripLabels.js geometry. Proposed single-line name, compact collision bounds;
retain measurement surfaces in wiring/build sheet. Explicit Pattern details action
can reuse LayoutScreen exact-target/project/generation/returnStrip deep link.
Existing Patterns controls cover speed0.05–3x, hue/saturation/brightness, breathing,
drift and hue shift. Respect shared section targets and disclose affected strips;
no invented per-strip schema. Acceptance: preview, target isolation, Undo/save/reload,
return focus, desktop/mobile labels. One app-owned workstream after verified shipped
revision handoff. Manager made no edits/worktrees or preview changes.

NEXT PASS queued AFTER verified current shipment: manager chat
01a0e5dd-3ede-7f20-8de2-dbef3cc061bc, Manage strip pattern details after shipment.
Owner requests one-line displayed Strip/Part labels without millimetres-of-pitch
and a Pattern details edit button for per-part speed and other supported controls.
Sol/medium manager prepares read-only scope now; no implementation/worktree or
workers until primary sends exact verified shipment evidence. Preserve per-part
assignment, immediate preview, Undo/save/reload, compact UI and current45LED draft.
Parent owns release blockers/integration/live4173/card and must notify this manager
after shipment; no new deployment authorization inferred from this future request.

FINAL MERGE RESULT: origin/main b8ffc751 / build2195 contains all requested
changes (PR353). Main Tests36369930041 concluded FAILURE: source/build, cloud,
production passed; browser smoke three-gpio-playlist-workflow.spec.ts:210 timed
out awaiting POST /api/config after Install playlist on card; firmware lane passed
sensitive checks then rejected VERSION1.1.47 because signed1.1.47 already exists.
Do not call integration fully green or shipped. No firmware bump/bypass/retry
performed. Next bounded diagnosis: playlist install contract vs mock, and whether
installer-core changed-path classification incorrectly mandates signed firmware.
User boundary remains main-first, shipping later; both publisher workflows held.
No new worker active. Local finalUI2190 and physicalcard2160 unchanged.

MERGED (not shipped): PR353 merged all25 branch commits into origin/main
b8ffc751405b21b02ad7b24704e20e2db7c7e70a, Git build2195; ancestry verified.
Main Tests run36369930041 in progress. Local visible app2190 remains latest UI,
firmware2160 unchanged. BOTH Deploy site289066915 and Build firmware binary
289045102 remain disabled_manually per merge-first authorization. No deployment
until new owner shipping go-ahead; retain unperformed launch remainder for then.

MERGE READY:332ba91a corrects four stale browser assertions; all five focused
cases pass, including preserved mix save/reopen and namespaced playlist references.
Primary reviewed, no application defect or weakened behavior check. User asks main
first, shipment later: finish merge and main-only Tests now; remaining launch steps
4–13 are UNPERFORMED and required before later shipment, not a full launch pass.
Consolidator idle. Both automatic publication workflows remain held.

MERGE VALIDATION BLOCKERS under repair: broader frozen4719ec9c check passed
core/cloud73/mapper/scene39/show11/recovery3 and two resumed browser groups.
Next group117 passed, four failed: color-journey button text, Layout Target sections
locator, Lab whole-look add-layer action, reconstructed look IDs. One wire-capacity
test interrupted and one unrun. Consolidator01a0e503 Sol/medium owns diagnosis and
these four test files only; preserve behavioral assertions, no source change without
app-owner handoff. No merge or publication until failures resolved. Earlier isolated
archive issues (deps/Git metadata) repaired; continuing clone
/tmp/lightweaver-release-gate-4719ec9c, log continue-release.log. Do not rerun
passed broad suites; retain evidence and resume affected/unperformed stages.

FINAL LAYOUT CORRECTION VERIFIED locally: Studio2190/2966b0cf. Counts now
beside Layout; row names use strip colors, no leading miniature. Five focused
browser tests and exact frozen build pass. Primary verified actual screen, saved
and reloaded latest45LED draft13/10/12/10 with Fire/Lava Lamp/Snowfield/Stained Glass.
Screenshot /tmp/lightweaver-2190-layout-count-position.png. Artifact
/tmp/lightweaver-source-2966b0cf/lightweaver/dist. PR353 pushed, mergeable with no
conflicts. Main-only CI runs after merge; local broader gate remains in progress.
Deploy workflow289066915 and Build firmware binary289045102 verified
disabled_manually (both previously active); no publication authorized. Restore
both only when owner authorizes shipping again.

LATEST OWNER BOUNDARY: integrate and merge all current work into main FIRST;
production shipping is a later step, requiring new go-ahead. Automatic Deploy site
workflow (289066915) temporarily disabled to enforce that boundary; restore only
when shipping is authorized again. No deployment is authorized now.
Final Layout correction committed 2966b0cf, five focused browser cases passed.
Primary verifies final preview and owns PR353 integration. Consolidator01a0e503
continues frozen4719ec9c validation; no hardware changes.

LAST OWNER UI CHANGE BEFORE SHIP active: moveLEDcountfromstriprow intoexpanded
Layoutheader/controlrow; keepdrag/name/hide/pattern inrow, removeleadingcolorline
and tintnamewithstripcolor. Appowner01a0e50f Sol/low boundedUI+focusedproof; retain
no redundantPartheading. Releaseconsolidator continues4719ec9cbaselinegate; parent
integratesfinalpatch andexactremoteCI/deploy. Do notpublisholdercandidatefirst.

ACTIVE AUTHORIZED SHIPMENT — owner requests all current integrated Studio published
to main site. Frozenapp4719ec9c (Studio2188) plus current intended workflow/Bench/
research records. PR353 reused;19sourcecommits aheadorigin/main, nofirmwarefiles
changed. Primary owns commit/push/merge/deploy/strict liveproof; consolidator
01a0e503 Sol/medium runsreleasegate inisolated frozenarchive, compactowneridle.
Preserve conflictedrecoverycopies/distbackups and currentbrowserdraft, nohardware
writes. Nevercallpushed/mergedgreenCI shipped. Signedfw2160 remainscurrent unless
actualreleasecontract provesnecessarychange; no gratuitousbumpforbrowserfixes.

THIN PERSISTENT PICKER VERIFIED — Studio2188/4719ec9c63ac6a8689fc5d3b657aa7797c5d6d30.
Preview stage22px (~20px requested) horizontal color-motion sample, actualgeometry
unchanged. Patternclick commits and keepsgalleryopen; Close/Escape/sidebarstrip or
canvasstrip dismiss, chosenpattern retained. Focusedpickerbrowser regression and
exactbuild pass; prior2187checkpoint2855unitchangesnotinvalidated. Artifact
/tmp/lightweaver-thin-preview-4719ec9c/source/lightweaver/dist; manifest there;
previous .dist-2188-previous. Parent actual2188 verified Plasma click leavesdialog
open, striptriggercloses; screenshot /tmp/lightweaver-2188-thin-pattern-picker.png.
Pre-refresh latestowner45LEDdraft saved13/10/12/10 Fire/Plasma/ColorOrgan/StainedGlass.
Owner actively comparedpatterns during check; lastobservedStrip2LavaLamp (do not
restorePlasmaorolderchoices). Do not overwriteactiveediting; readfreshbeforeactions.
No cardcommands/deployment. Latest request complete; no repeatacceptedtests.

ACTIVE latest owner preview refinement supersedes oneclickclose: auditionstage~20px
horizontal color-motion strip; clicking pattern commits to selectedstrip+canvas and
keeps gallery open for comparison. Close/Escape/stripclick dismiss; dismissal keeps
committedchoices, hovering alone doesnotchangeassignment. Compact owner01a0e50f
Sol/medium owns coupled followup/focused regression; primary integrates live4173.
Samepattern doesnotaddUndo; actual strip geometry/counts preserved. Current2187
accepted until verifiedcandidate. No cardcommands/deployment.

LAYOUT LIVE PATTERN PREVIEW VERIFIED — Studio2187/f4e2e9707ab0cead0fceb96d1d3470f7ab99cd5e.
Pattern gallery has larger animated preview on hover/focus, using selected segment
renderer. One click applies onlytarget, closes and enables local canvas animation,
including reselecting same pattern. Geometry/compiled-preview data memoized outside
tick, mapping byid. Fixed transient duplicate crash from null unrepresented LEDs;
DuplicateUndo regression green. 4 focused browsercases +2855unitcheckpoint + exact
build pass. Artifact /tmp/lightweaver-pattern-preview-f4e2e970/source/lightweaver/dist,
manifest there. Previous .dist-2187-previous preserved. Parent verified live2187,
Light active, Strip2Plasma RGB colors advancing betweenreadbacks, larger popup shown.
Screenshot /tmp/lightweaver-2187-layout-playback.png shows Strip3popup during owner
active interaction. Owner changed draft before update: now4independent strips45LEDs
13/10/12/10, Fire/Ripple/Lightning/StainedGlass was saved then reloadretained. Owner
subsequently chosePlasma forStrip2 and moved/zoomed canvas while primary verified;
latest changes may be unsaved. Do not overwrite or restore prior connectedfamily.
Primary card untouched; animation localonly. No deployment. This request complete;
new userfeedback only; no repeated acceptedtests. Quota74percent weeklyused, allowed.

ACTIVE immediate Layout pattern preview: owner wants selection Fire/Plasma to play
on targeted part of canvas immediately plus larger animated preview window, without
leaving Layout. Existing compact owner01a0e50f Sol/medium owns gallery+local preview
integration/focused checks. Preserve quick click-choose-return, part-only assignment,
Undo/cancel/focus/saveddata. Reuse existing renderers; no physicalcard sends. Parent
integrates and verifies live4173; current2186 stable until candidate verified.

CANVAS GRAB TARGETS VERIFIED LOCALLY — Studio2186/f2b17d7453e95b5fee7a72733185acf22e781724.
Larger dots (5px resting/5.8px selected radius in schematic) and >=22px screen-space
strip hit corridor; selected path on top when corridors overlap. Geometry/counts
unchanged; wider corridor disabled for drawing, first-light, reflection picker/chop.
Near-dot8px offset click+drag at16%zoom witnessed red then green; artboard gestures,
selected identity/custom labels and exact first-light picking passed (6 initial
and5 final focused cases with overlap). Extra Kaleidoscope spec stopped at stale
More strip actions selector before picker; not claimed verified for this revision.
Exact frozen build passed: /tmp/lightweaver-led-targets-f2b17d74/source/lightweaver/dist,
manifest there. Primary switched4173; previous .dist-2186-previous preserved.
Owner latest geometry edits saved before refresh; live2186 retains45LED13/10/12/10,
owner latest patterns Fire/Plasma/Lightning/StainedGlass (Part1changed by owner).
Screenshot /tmp/lightweaver-2186-larger-led-targets.png. Local only,
card untouched, no deployment. This correction complete; no repeat accepted suites.

ACTIVE canvas usability correction: owner asks larger LEDs and easier click/select/
drag. Compact app owner01a0e50f Sol/medium owns bounded canvas rendering/hit-target
fix and focused pointer regression at lowzoom. Preserve physical geometry/counts,
first-light/reflection modes and other controls; no spatial/schema redesign.
Primary integrates exact candidate and real screen. Current accepted2185; browser
latest45LEDdraft distinct from unchanged41LEDcard. No hardware writes.

MIDDLE ROW VERIFIED LOCALLY — Studio2185/c9f45a65f3154d24ba2d6d98b8a92277e703062e.
Selected connected part has length+GPIO side by side above icons, no separate Name
input or visible Part N settings heading; accessible region/inline rename remain.
4 focused browser tests and exact frozen build pass, shared logic unchanged.
Artifact /tmp/lightweaver-middle-row-c9f45a65/source/lightweaver/dist, manifest there;
previous .dist-2185-previous. Actual screen screenshot /tmp/lightweaver-2185-compact-middle-row.png.
Owner edited draft during work: added then removed60LEDcircle; latest saved and
reload-verified state45LEDs, Parts13/10/12/10, original four patterns. Preserve45,
NOT old41/105. Card unchanged. No deployment. Latest UI correction complete;
no repeated accepted tests/hardware trials, await new actionable owner feedback.
Quota73percent weekly used at01:18UTC; ordinaryusageallowed, not dollarcost.

ACTIVE owner compact middle-row correction: remove selected connected-part Name
input and visible Part N settings heading; length and GPIO side by side above
existing icons. Keep region accessibility and inline row rename, all counts/patterns
and parent controls. Compact owner01a0e50f Sol/low implementing bounded UI patch;
primary exact frozen build and actual-screen integration. No shared-state changes,
no repeat broad checkpoint, no card writes. Accepted2184 remains until verified.

COMPACT ACTIONS VERIFIED LOCALLY — Studio2184 /49c1c369b19e289d6301f46d7f73e89eaa97ca8f.
Eight established action icons replace the tall text grid; Move up/down removed,
drag ordering preserved. Desktop one row, narrow phone two rows with44px targets;
accessible labels/tooltips and disabled reasons retained. Automatic run repair no
longer creates independent Undo history; genuine wiring edits still record history.
4 focused browser cases incl Duplicate Undo/Redo +2855 library tests + exact frozen
production build pass. Artifact /tmp/lightweaver-toolbar-49c1c369/source/lightweaver/dist;
manifest /tmp/lightweaver-toolbar-49c1c369/manifest.json. Primary switched4173,
previous preserved .dist-2184-previous, actual Part2 Duplicate41→51 then one Undo→41
passed with original Aurora/Plasma/Lightning/StainedGlass restored. Saved original
four-part draft; screenshot /tmp/lightweaver-2184-compact-actions.png. No card writes,
no deployment. This bounded correction complete; do not repeat tests or trial on
unchanged heartbeat. Larger spatial/display-order work remains separately unapproved.

ACTIVE compact action followup: owner01a0e50f (Sol/medium) owns latest approved
icon toolbar correction plus reproduced Duplicate-Part Undo defect. Remove
Move up/down; drag handles remain ordering. Reuse established action icons,
tooltips/accessible labels and disabled reasons, one compact wrapping toolbar
instead of five-by-two text grid. Preserve Parts hierarchy, all other actions,
counts/gallery/saved mix. Undo cause: automatic wiring reconciliation recorded
another history step and re-created it after Undo. Worker focused regression now
passes; icon work underway. Primary integrates one frozen candidate, checks actual
screen and original41/4 saved mix; no card writes, no deploy, no overlapping worker.

HIERARCHY FOLLOWUP VERIFIED LOCALLY — Studio2183/app815cb9d213b9e87d0d39ae7da64424e109b87c6d.
6 affected browser cases +4 label tests + exact frozen production build pass.
Artifact /tmp/lightweaver-hierarchy-815cb9d2/source/lightweaver/dist, manifest there;
previous preview preserved at lightweaver/.dist-2183-previous. Actual saved41/4
draft shows one Strip1 parent, Parts1–4 matching canvas, shared GPIO/density once,
flat selected part with visible actions, preserved11/10/10/10 and four patterns.
Original mix saved/reloaded; Part2 selected through keyboard gallery/close;
screenshot /tmp/lightweaver-2183-parts-hierarchy.png. Card unchanged, no deploy.
NEW bounded diagnostic: pointer automation on IAB mis-targeted Part2 clicks onto
Duplicate Part1 twice. Each test copy removed explicitly; original41/4 restored
and saved/reloaded. Verified Undo button keyboard activation appeared ineffective
after duplication; compact owner01a0e50f reproducing independently to distinguish
app history failure from input tool issue. No more pointer actions on real draft.
Only this focused diagnostic remains from current check; no broad audit/rebuild.

ACTIVE owner hierarchy refinement after2181: compact owner01a0e50f (Sol/medium)
owns parent-strip/Parts1–4 naming, one parent shared GPIO+density location, removal
of repeated parent subtitles/inner nested boxes, subtle row tint replacing leading
line, selected PART heading and compact preserved actions. One list remains the
navigation. Preserve custom names/IDs/counts/patterns/Undo/saved data; no GPIO-family
conflation or drag/address schema redesign. Existing41/4draft must show coherent
hierarchy; focused regression and actual screen required. Primary owns integration
and4173, card untouched. Current accepted2181 remains until verified followup.

FIRST LAYOUT PASS VERIFIED IN PREVIEW — Studio2181, app28a34380b4af50219a3fc67d733a0b84b19eb83c.
Exact frozen artifact /tmp/lightweaver-checkpoint-28a34380/source/lightweaver/dist,
index SHA256 b47954978bfbb422ec5846b9f6f47d6a91f5bd3e71d6ab59bc782fbde28edf0e.
2,854 library tests + production build +16 unique relevant browser cases pass.
One stale explicit-type rename selector corrected in test-only46137a44; focused
rerun passed, unchanged production artifact correctly remains2181.
Primary switched4173 atomically, previous saved in lightweaver/.dist-2181-previous.
Actual owner draft:11/10/10/10 onGPIO18; row numbers removed, count10→12 produced
43total, single Undo restored41. Gallery Fire applied onlyStrip2, Undo restored
Plasma. Original Aurora/Plasma/Lightning/StainedGlass mix saved and reload verified.
Selected editor has length/shared density/GPIO/reverse/first-light/split/merge;
no duplicate section selectors/manual boundary. Pending SW refresh applied through
normal Reload action. Screens /tmp/lightweaver-2181-layout-{controls,pattern-picker}.png.
Automatic review initially rejected bundled Undo/Save/reload due ambiguous button1;
DOM title established Undo, separate steps verified restored state, no blocker remains.
Card untouched; local preview only, not deployed. First-pass delivery complete;
owner feedback/future visual-order/spatial plans remain separate. Do not rerun this
accepted batch merely on heartbeat; continue only genuinely pending authorized work.

First Layout pass frozen28a34380 (on toolbar followup4c2240a9),00:28UTC.
Compact owner done: focused direct count/Undo/Escape, shared density/section length,
GPIO merge, gallery target/cancel/focus/reload and saved named-look cross-screen
checks pass. The41→40 discrepancy was a test clicking new minus control; no
runtime divide defect. Existing consolidator01a0e503 owns library/build+relevant
combined browser checkpoint. Primary next: verify candidate and actual saved
41LED/four-section screen on4173. Preview remains2179; card unchanged.
Weekly quota69%used/31%remaining; ordinary usage allowed, not dollar budget.
No additional workers or audits; complete bounded integration and show result.


OWNER GO-AHEAD — first Layout pass (2026-09-28): explicit "Do your first pass now"
revokes prior hold. Also remove left ordinal numbers01/02/03; use drag handle/bar.
Approved scope: restore useful count/length/density/GPIO/reverse/first-light/divide/
split/merge/flip/reflection actions for selected strips as supported; one list and
one selected editor, no repeated sibling selectors; direct LED counts with-/+,
project sums and physical boundaries calculated automatically perGPIO; no Boundary
slider. Pattern button opens in-Layout gallery with small previews, selection
applies only that section and returns to same Layout. Consistent compact controls.
Keep visual drag vs physical order behavior unchanged for this first pass; future
spatial mapping/unresolved larger grouping redesign excluded. Preserve existing
working behavior and capability gates; no card writes or deployment. Compact
Layout chat01a0e50f owns bounded source/tests, Sol/medium; consolidator01a0e503
owns integrated candidate; primary verifies actual screen and switches4173.
Must finish reviewable implementation and show restored controls, not stop at plan.


HISTORICAL HOLD — superseded by explicit first-pass go-ahead above. Before implementation Adrian requested
scope readback because prior edits removed working functions. Latest instruction
supersedes the earlier active/approved label below. Layout owner notified to stop
new edits/build/tests and preserve any work already made. Primary must describe
what stays/changes; no control removal or relocation approved until owner reviews.
Existing accepted2179 remains unchanged. Await explicit go-ahead for revised scope.


Approved Layout interaction refinement (active Sprint,2026-09-28): reuse compact
Layout chat01a0e50f-312c-7991-bbcb-8dfc6a9e071f, Sol/medium. One coupled UI outcome:
one strip list and selected editor; no repeated strip/section selector buttons.
Pattern control is a button opening an in-Layout modal/popover with visual pattern
bank and small preview; choosing returns immediately to Layout, targeted only to
that section. No native pattern dropdown or forced Patterns-screen navigation.
Remove redundant proportions/section-selector controls and technical Boundary after
wording from basic editor; retain necessary operations with clear advanced wording.
Consistent heights/spacing/button treatments; accessible direct LED count, name,
GPIO assignment and pattern basics; previous useful actions remain available.
Implementation bounded to Layout UI/new picker/scoped styles+focused tests; preserve
counts, exact target ranges, saved looks, Undo, wiring/firmware/card semantics.
Do not fold in future spatial mapping or unresolved global drag-order redesign.
Acceptance: actual41LED/four-section UI, one selected editor with no repeated sibling
selectors, quick pattern choose/cancel/focus/preview, only target changes, count total,
Undo/save/reload, phone/desktop visual proof. Consolidator receives frozen commit;
primary owns4173. Explicit Sol/medium fits bounded interacting UI/state work;
return cross-contract uncertainty to primary, no frontier/extra worker by default.


Latest preview2179: exact7637ec4f artifact/checksum verified and active4173;
2178 retained in.dist-2179-previous. Parent actual reload→Patterns confirms
Bench four-section mix in Tune,Color,whole-piece preview; raw combo ID absent.
Saved41LED/four-section draft retained. Screenshot /tmp/lightweaver-2179-saved-mix.png.
Label followup DONE locally; focused worker proof + production build + actual
screen passed. Prior2178 broader evidence reused for unchanged behavior. Card
unchanged from restored known-good41GPIO18; physical acceptance still pending.


Saved-mix label followup7637ec4f is ready (Patterns JSX + focused browser regression,
15 insertions/6 deletions). Consolidator assigned exact frozen candidate build;
reuse2178 broad evidence and focused label proof, no broad retest. Primary actual
saved-mix name verification follows.4173 remains2178 and card known-good unchanged.
Usage checkpoint: ordinary usage allowed; weekly quota66%used,34%remaining. This
is account quota, not dollar spend or per-worker cost. No new workers required.


Latest2178 acceptance: exact2824786a artifact verified and switched on4173, previous
saved preview retained in lightweaver/.dist-2178-previous. Actual Layout/Patterns
handoff accepted. Saved owner draft as Bench four-section mix (Aurora/Plasma/
Lightning/Stained Glass); Layout assignments match and reload retained41LEDs.
Screens /tmp/lightweaver-2178-{layout,patterns}.png. Cosmetic raw combo identifier
in Tune/Color headings assigned to Patterns owner; no broad gate repeat needed.

Real card trial: identitylw-b0fe81f61b44, firmware2160, precheckknown-good/no candidate.
Normal Install→Start light test staged/booted4sections; ranges0/11,11/10,21/10,31/10,
syncZonesfalse, matching patterns, nativeRenderingtrue/error0. commandReadyfalse
while probation is expected; do not bypass it to claim post-confirm control proof.
No visual confirmation supplied; primary used No,restore working setup. Verified
known-good/candidate absent, old8571...fingerprint restored, GPIO18/41Aurora,
boot4e8b06f1,commandReadytrue/nativeRenderingtrue/error0. Exact snapshots:
/tmp/lightweaver-2178-{preinstall,trial,restored}.json. Four-section draft remains
saved; firmware/Wi-Fi untouched. Physical acceptance and permanent4zone operation
remain pending. Do not repeat this trial without new actionable evidence.

Spatial research completed independently: docs/research/2026-09-28-spatial-led-mapping.md.
Recommends later dedicated workspace within Studio sharing compiled address→XY
projection. No implementation authorized. Visual/wire/spatial order distinction
is proposed; final Layout drag semantics still require design agreement.


Layout design clarification: drag/drop must allow strips/sections to be freely
ordered, including interleaving sections on the same GPIO with other strips.
Do not enforce GPIO-grouped visual order. Proposed design distinguishes visual
stacking, per-GPIO physical LED addressing, and spatial coordinates; exact drag
semantics remain under discussion, not an approved schema migration.
Future spatial mapping research: independent research-only agent, Sol/medium,
small source-backed comparison of existing Lightweaver geometry/pattern contracts,
MadMapper official LED mapping approach, and integrated vs separate mapping workspace.
Why sufficient: bounded architecture reconnaissance with verifiable sources, no
implementation or consequential migration decision yet. Own only
`docs/research/2026-09-28-spatial-led-mapping.md`; no app/card/preview/workboard edits.
Acceptance: citations, reusable existing pieces, clear order/coordinate distinctions,
options/tradeoffs, recommendation and unresolved decisions. Return consequential
uncertainty to primary; do not spawn stronger workers or expand scope.


New Layout counting/grouping task — design discussion, primary owner (2026-09-28).
Owner wants project-wide LED total plus understandable strips/sections, with
multiple pattern sections optionally sharing one GPIO. Section entry must sum
upward automatically:150 +75+75 +100+100 =500. Support starting without a total
and optionally planning a total first. Preserve existing functionality. Primary
must give interaction feedback/edge cases and agree behavior before implementation;
do not dispatch a rebuild yet. Proposed invariant: actual total=sum(section counts),
physical strip/run=sum(its sections); splitting conserves total, adding LEDs changes
it. Top-down planned total/allocation behavior remains a design decision. This new
scope does not invalidate frozen cleanup d4c4c592 or block its existing batch.


Operating contract: [Manager responsibility](docs/workflows/manager.md).
Primary owns intake, dependencies, real-preview acceptance, exact-card operation,
and authorized release completion. Workers report to primary and the designated
batch consolidator; Adrian does not need to relay their results.

| Outcome | Owner | Current evidence/state | Dependency and next action |
| --- | --- | --- | --- |
| Compact Layout and section division | Compact Layout / Divide chats below | Verified locally on Studio2176; save/reload, selection and menu checked | Preserve baseline6df82bd1 |
| Remove duplicate Layout inspector and clarify actions | Compact Layout chat01a0e50f-312c-7991-bbcb-8dfc6a9e071f | Integrated and actual-screen verified in2178 | New counting/order design remains discussion-only |
| Patterns workspace and consistent section assignments | Patterns manager01a0e293-6336-7323-b191-4faf5ed6256d | Integrated2178; actual saved4assignments match Layout and survive reload | Small raw saved-mix label followup assigned to Patterns owner |
| One combined tested candidate | Section chat01a0e503-9606-7231-8b0e-6e84267464db | Verified and active on4173:2824786a/Studio2178 | 2854units +13browser +3cross-screen; exact artifact preserved |
| Four-section real-card control | Primary | Real reversible4zone trial readback passed; previous41pixel setup restored | Physical appearance/permanent4zone confirmation and post-confirm controls remain unverified |
| Production release | Primary | Not deployed; this batch is local only | Release workflow only under applicable shipping authorization |

Combined checkpoint source is git archive2824786a45c7af1cf352e4542a4fa19796184d28
at /tmp/lightweaver-checkpoint-2824786a/source. Includes d4c4c592 and6df82bd1;
excludes working changes/research/conflict siblings. Consolidator owns one full
unit/build checkpoint and relevant Layout/Patterns browser checks. Prior green
core remains applicable to unchanged transport; no release matrix repetition.
Preview4173 remains2176 and card untouched until validated handoff.

Current delivery chain: Layout cleanup + Patterns/assignment fixes → one combined
candidate/checkpoint → primary real-screen acceptance → exact-card section trial.
New independent reports join this register with one owner; shared-file work queues
behind that owner. Completion means evidence at the requested delivery boundary.

## Patterns workspace design — 2026-09-28 (combined checkpoint passed, Sprint)

Owner-requested preview-toolbar finesse is ready to integrate as local commit
`4c2240a9ce443efd1c57810c69a145be76e114ee` (Patterns JSX/scoped CSS only).
Replaced chunky filled mode button and separate controls with slim shared rail,
subtle amber selected underline, aligned selector/SVG arrows and44px hit areas.
Three focused checks passed: desktop toolbar, phone toolbar, workspace density;
bank remains304px@1366×900 and300px@1440×800.730px middle-width alignment also
verified. Root accepted desktop/tablet/phone captures and refreshed actual user
preview9735. Existing isolated artifact rebuilt there; no4173/card/deployment.
Before/after screenshots are `toolbar-{before,after}-{desktop-1440x800,phone-390x844}.png`
and `toolbar-after-tablet-730x900.png` under this chat's durable lightweaver-patterns
visualizations folder. Consolidator/primary retain main candidate integration.

Saved-mix label followup is ready for integration in local commit
`7637ec4f0dafc4412b573b7a8e17727366ead86c` (only Patterns JSX and existing
Patterns browser test). Tune, Color and preview metadata now resolve the saved
look's display name rather than the internal combo ID. Focused named-mix
save/reload/select regression witnessed red then green; manager reviewed exact
two-file commit. No build,4173 switch or card operation for this followup.
Accepted2178 core evidence remains valid; consolidator/primary own candidate
integration and visible acceptance of this small display correction.
Focused command (from `lightweaver/`): `npx playwright test tests/patterns-v3.spec.ts --project=chromium --workers=1 --grep 'saving a named mix keeps its name in Tune and Color after reload and selection'`.
Worker recorded red at test line2397 (expected `Named section mix`, got
`combo-1790551974008-1`) and green1passed/3.5s. No persistent log file remains:
successful Playwright rerun cleared test-results; command output is in the
Patterns UI worker conversation. Do not treat this as a saved log artifact.

Combined verification received and logs independently read: exact2824786a,
Studio2178, includes Patterns and Layout cleanup.2854unit +16browser checks and
production build passed. Frozen artifact:
`/tmp/lightweaver-checkpoint-2824786a/source/lightweaver/dist`; manifest/logs in
its checkpoint parent. Primary still owns actual-preview/card acceptance; no
deployment or real-device proof is implied by mocked browser checks.

Integration ownership update: Divide/section chat
`01a0e503-9606-7231-8b0e-6e84267464db` owns the next coherent combined test
checkpoint and candidate build. Patterns manager sends frozen commits and focused
evidence there and to primary. Accepted baseline is6df82bd1/Studio2176. Avoid
parallel broad gates or duplicate builds. Primary retains preview4173 switching,
live browser drafts, exact-card hardware actions and owner acceptance. Consolidator
must report exact integrated source/build/artifact and any remaining limitations.


UI manager chat `01a0e293-6336-7323-b191-4faf5ed6256d` completed the bounded
design pass in local commit `2824786a45c7af1cf352e4542a4fa19796184d28`, based
on `d4c4c5921547bf5526166c479a3fe9ccf5740401`. Exactly six files: Patterns JSX,
new scoped workspace CSS, preview helper/unit test, existing Patterns browser test,
new density browser test. Compact bounded section selector, visual drag/keyboard
ordering, all-section preview by default including Layout handoff, integrated
status and Save look row, and larger scrolling bank are implemented. Ordering
is a display preference and leaves wiring/physical ranges unchanged; preserve
section-target safety56517347.

Focused evidence: 19 Node checks and18 browser checks pass, including four/twelve
sections,44px preview controls, phone reachability/no horizontal overflow,
independent section previews, Layout handoff, six section-target cases, and
two-GPIO Save→reload→install-payload smoke. Draft assignments intentionally differ
from Layout until Save look; saved Fire/Ocean assignments survived reload. No
actual card operation occurred. Bank visible height304px at1366×900 and300px
at1440×800; section list bounded128px. UI manager inspected desktop/phone images
and actual1280×720 isolated browser. Final production-mode isolated build passed
at `/tmp/lw-patterns-density-candidate` (index SHA256
`d28e703797c430c2c317ccafed24b6b969bb8acdfadcfdf4dfc0a9fc31095f66`).

Review fixtures remain at `http://127.0.0.1:9735/fixture-4.html` and
`http://127.0.0.1:9735/fixture-12.html`; synthetic browser data only. Screenshots:
`/Users/adrianrasmussen/.codex/visualizations/2026/09/27/01a0e293-6336-7323-b191-4faf5ed6256d/lightweaver-patterns/`.
Bench4173 and its frozen artifact/browser data remain untouched. Temporary9423
source test server exited. No deployment or full combined checkpoint here;
designated consolidator owns integrating this commit and the next single combined
candidate, then primary owns real-preview acceptance and hardware proof.

## Morning fresh-state correction — 2026-09-28

New owner-requested Layout cleanup (active): compact Layout chat
01a0e50f-312c-7991-bbcb-8dfc6a9e071f owns removing redundant Color tag/Brightness
controls and clarifying selected-layer/strip action grouping in DrawModePanel,
scoped CSS and focused tests. Preserve counts/wiring/section semantics. Its final
commit joins pending Patterns fixes in section manager’s one combined build;
primary retains4173/card operations. Earlier compact Layout acceptance remains
valid for its completed scope; this is a new bounded refinement.


Compact Layout DONE locally: final bounded GPIO-label fix6df82bd1 is on4173,
Studio2176 (firmware unchanged2160). Parent verified full GPIO18 readable at
actual1069px viewport, all4section rows preserved and only selected child expanded.
Screenshot /tmp/lightweaver-compact-layout-live-20260928.png. Source design contract
.impeccable/surfaces/layout-inspector.md linked from DESIGN.md. Frozen build excludes
ongoing Patterns worker changes. No deployment or hardware write. Remaining separate
Patterns assignment mismatch handed to Patterns manager before4section hardware trial.


Compact Layout integration: commits3785959f (density),56517347 (section-target
safety),8dd34350 (installer contract tests). Combined frozen candidate now on4173,
local marker2172/base94f30916; not release proof. Parent saved current draft and
reloaded:4sections/41 LEDs retained. All4 selected successfully; More actions
keyboard open/Escape passed. Live screenshot
/tmp/lightweaver-compact-layout-live-20260928.png. Final narrow parent-GPIO text
clipping correction assigned back to density owner; keep it isolated from ongoing
Patterns changes.2852unit tests,6Patterns browser tests and full core passed.
No card writes for this batch. Previous preview preserved in.dist-density-previous.


Controlled restart follow-up: exact-card before/after captured under
/tmp/lightweaver-restart-{before,after}-20260928.json. Parent POST/api/reboot once;
boot0cf24239→80f262e4; automatic LAN reconnection ready/rendering byuptime6273ms.
Revision0/fingerprint8571... repeated, saved pattern list, startupAurora andGPIO18/41
outputs unchanged; known-good/no candidate. Current stained live pattern returned
to saved Aurora as expected. No config/firmware writes. This restart did not
reproduce package loss; earlier replacement source remains unknown. Do not repeat
restart without new evidence. Runtime diagnostic manager received result.

Separate owner report in Divide chat: changing one section's pattern changes
whole physical strip. Chat01a0e503-9606-7231-8b0e-6e84267464db now owns targeting
safety (old fallbackMissingZoneToAll and id-only match against old41-pixel zone).
Coordinate DrawModePanel boundary with density chat. Parent draft4sections exists
only in browser until installed; card still has one41-pixel zone. Preserve that
 distinction when explaining or verifying per-section control.

New owner design issue: compact Layout strip controls, manager chat
01a0e50f-312c-7991-bbcb-8dfc6a9e071f owns DrawModePanel/related inspector CSS,
focused tests and persistent surface brief. Single strip must not consume half
screen: Add strip+LED total side-by-side, compact name/count/pattern row, grouped
GPIO/settings, one primary Divide flow, secondary Flip/Reflection/specialized
split actions in compact accessible menu. Keep many strips/layers visible; avoid
shrinking readability or removing functionality. Preserve recent Divide fix.
Parent verifies real screen and switches preview only after bounded visual/test proof.

Latest integration: recovery manager committed source recovery + Divide fix locally
as94f309168c5beb725c5e4cf5cc6499933b031261.2851units,9recovery browser,
11division plus390px regression,84root focused checks passed; backups and conflict
siblings retained. Underlying external writer not established. Preview4173 now
serves validated candidate (baseStudio2171 metadata, includes recovered fixes),
previous dist preserved at lightweaver/.dist-divide-previous and
/tmp/lightweaver-preview-before-divide-20260928. Corrected redirects copied too.

Divide issue DONE in actual screen: locked installed41LED project -> four sections
11/10/10/10, one Undo restored41, Redo restored4, Saved in browser, reload retained4.
Browser project remains named Bench multi-output — GPIO21 unconnected; this is a
browser-only draft name, all4sections remainGPIO18. No hardware install performed.
Screenshot /tmp/lightweaver-divide-four-sections-20260928.png.

New independent diagnostic chat01a0e50d-55bf-7342-9936-57c24e58f3c2 owns
"Investigate card revision after restart". Fresh card runtime now boot0cf24239,
revision0/fingerprint8571df60f89580823cf16efc4bf68b6a repeated, same projectId,
known-good/no candidate,GPIO18/41, Aurora,ready/rendering true,errorCode0.
Uptime775187ms/resetReason3 places restart before current browser Divide test;
parent performed no card writes. Cause unestablished; do not claim physical card
identity metadata unchanged or attribute restart to division. Worker must use
source/history; parent alone supplies fresh hardware reads. Current runtime remains
usable by software reports; visible appearance is still unverified.

Heartbeat restored15-minute cadence with current manager intake/ownership guidance.
Old only-visual-remains passages below are historical and superseded by this state.

Issue intake workflow: Adrian wants to keep reporting problems to this manager chat.
Create a separate fixing chat for each independent issue, coordinate dependencies,
receive results, and verify/integrate fixes here. Do not require him to supervise workers.
Active Divide fix: `01a0e503-9606-7231-8b0e-6e84267464db`
("Fix Layout Divide into sections") owns DrawModePanel/useLayoutStrips and focused
regression tests, coordinated with conflict recovery manager below. Actual UI shows
locked installed41LED GPIO18 project, four-section draft11/10/10/10, disabled controls
with lock explanation only in tooltip. Fix must make local editing actionable while
preserving physical install verification, save/reload and coherent Undo. Parent keeps
live screen/hardware verification; no source edits or hardware changes made here.

Conflict recovery ownership: separate user-requested manager chat
`01a0e501-4d13-7961-a489-40c282186a9f` (Lightweaver conflict recovery manager)
now owns provenance, source reconciliation, agents, and local integration.
This Bench chat retains hardware, browser projects, preview4173 and workboard.
Do not duplicate that manager's source edits. Cross-chat coordination is owner-authorized.
Initial read-only finding: canonical cardPushClient.js matches the legacy src-v3 copy
and lacks exports still imported by current UI; its conflicted sibling preserves the
recent recovery implementation. Manager received findings and focused acceptance checks.
Current working saved dist must remain untouched during recovery.

Fresh inspection supersedes the earlier statement that only visual evidence remains.
The preview process was absent; primary restarted the existing saved dist without
rebuilding (port4173, exec session55910). Actual browser now shows Setup complete,
Connected, Installed project matches, GPIO18/41, color order not confirmed,
Studio2171; firmware2160 signature revision matches. Fresh LAN status still has
boot7333ccda, original revision1/fingerprint, Aurora, commandReady/nativeRendering
true, known-good and no candidate. No card mutation was performed.

Source reconciliation is now an independent blocker: current Git status contains
368 entries (200 tracked changes,168 untracked), including143 filenames containing
`(conflicted)`. Cause and timing are not established. The earlier2851-unit/nine-browser
checkpoint does NOT certify this changed source tree. Preserve all variants and the
saved dist; reconcile source against the tested work before rebuilding or committing.
Owner is present and requested a current assessment. Do not resume passive monitoring
under the older only-visual-remains instruction while this concrete blocker exists.

## Consolidated goal — installation through reliable playback (active, Bench)

Owner says physical wiring is known-good from repeated prior use. Investigate
software regressions first; do not keep retesting wiring or asking questions.
Working aspects may date back weeks or months and different Git branches;
compare historical implementations per subsystem rather than assuming one old
revision was entirely correct. Historical comparisons are complete: June direct
reboot predates July staged safety; August reconstruction renamed physical IDs
that the later length-only exemption correctly preserves. Those targeted fixes
are integrated; no wholesale replacement is needed. Existing Layout Divide and
Patterns saved looks support the later three-section workflow.

Current status: machine checks are complete for the tested journeys. Physical
playback and color observation remain pending. No workers are active and no
reproduced software blocker remains in those journeys. Do not start new audits
or repeat hardware trials while the only missing evidence is visual. Keep the
single preview on4173 (session83242). The existing heartbeat is now hourly;
unchanged checks stay compact and quiet, with no workers or repeated tests.

Final exact card: lw-b0fe81f61b44, firmware1.1.47/build2160,
boot-7333ccda-b0fe81f61b44, known-good/no candidate, GPIO18/41, revision1,
fingerprint f2f955192b08ce67e1eef2ed9482bedff2f955192b08ce67e1eef2ed9482bedf.
It remains on the intended Wi-Fi with commandReady/nativeRendering true and
Aurora current. Normal Card overview shows Setup complete / Connected / Installed
project matches. Explicit “Use this card’s project” preserved the test copy's
browser-only name, as designed; the card title, identity, output and configuration
are the original GPIO18/41. No card write occurred during that adoption. The saved
three-section draft, single-strip backup, and labeled unconnected-GPIO21 test copy
are retained in Projects.

Final software proof: 2,851 unit tests, build, and nine combined intercepted
browser journeys passed. An additional saved-look update/export regression passed
without a production change. Real-card machine checks passed for three sections,
two GPIOs, explicit rollback, timed rollback after browser interruption, exact
candidate resume, Wi-Fi reconnection, named-look/control persistence, and two
read-only import/export cycles using actual card data. No unseen physical
confirmation was clicked. The native goal is not marked complete; there are zero
fully owner-observed physical passes. Once observation is available, resume the
saved three-section candidate normally and check its appearance before confirming.

Credit assessment: ordinary usage is allowed. The most recent account reading
was53% weekly quota used (47% remaining), not a dollar or per-agent estimate. Sol
workers were reused for concrete fixes. A stronger persistence diagnosis could
not start because of the agent-thread limit; an existing Sol worker subsequently
pinpointed and fixed the cause. No parent model change is claimed.

Latest communication instruction: Adrian is unavailable and explicitly says
NEVER ASK QUESTIONS. Do not send further input/permission/observation questions
for this overnight work. Continue authorized machine-verifiable actions; record
unobserved physical gates as pending without guessing or clicking false visual
confirmations. A real unavoidable permission restriction must be reported honestly,
not bypassed. Owner's actual observation: "the first four lights are flashing
white" during the GPIO18 beacon test. This proves a physical response on that
strip, not color calibration, all41 pixels, multiple outputs or saved playback.

Latest owner clarification (2026-09-27 overnight): the only physically connected
strip is GPIO18, 41 lights. Prioritize working functionality on that strip first:
save, run, edit controls, persistence and recovery. Multiple configured GPIOs
should work without attached strips and can be verified by software/readback;
do not require or claim observed light output on nonexistent strips. This
supersedes the earlier requirement for multiple physically connected strips.
After the primary repair loop works, attempt the later overnight loop: split the
41-light strip into three sections (14/14/13 unless a layout requires otherwise),
apply different patterns to each section, save/load collections through the
layout/pattern workflow, and exercise three distinct pattern arrangements.
Keep the primary journey first; report later-loop results separately.

Manage Lightweaver through the entire real-card journey: identify the exact
card, verify/install firmware as needed, join the intended Wi-Fi, continue
setup on the same page, discover and configure multiple real GPIO outputs,
save the project and patterns onto the card, observe playback, and successfully
change patterns and controls. Prioritize one complete real-card pass before
broadening the matrix. Verify wiring, saved patterns and settings survive a
browser reload and a controlled software restart, including automatic return
to the intended Wi-Fi. A brief restart/reconnection is expected; never change
the Mac's network or discard saved card credentials. Fix every reproduced error or blocking red
message at its cause, retain honest safety/recovery messages, and retest the
failed step plus its downstream journey. Do not claim completion from simulated
tests alone or promise that all possible future errors are eliminated.

After the first complete pass, achieve at least three successful journey passes
in total across relevant states: initial blank/current-firmware setup, configured
card with saved project/patterns, and reload/reconnect or interrupted-session
recovery. Preserve each state's intended contents. Use simulation for destructive
or unavailable states (old firmware, failed transfers, wrong card); label that
evidence separately. A failed pass returns to diagnosis, focused fix, regression,
and another full pass for that state. Record each pass, card/build, starting state,
actions, persistence/readback, real light observations, and unresolved limits.

Primary owns integration and real-card operation. Delegate independent bounded
fixes to workhorse agents; use deeper analysis for firmware, persistence,
cross-boundary authority and unresolved failures. Continue overnight through the
existing heartbeat. Do not ask questions while the owner is unavailable; record unobserved physical
gates and continue independent work. Preserve signed firmware,
exact-card targeting, Wi-Fi and project contents. Never change Mac Wi-Fi, require
login or physical BOOT/RESET, or reflash for browser-only changes. Do not store
credentials. This scoped Bench journey is not an exhaustive Prove or release.

Completion requires no unresolved reproduced journey blockers, real GPIO18/41
playback/control proof, multi-output software/readback proof, persistence proof, three successful state
passes, and the coherent software checkpoint. Current completed physical passes:
0. Native goal retains an older blocked objective/status; its available tool can
neither edit the objective nor resume it. This section and the existing heartbeat
are the authoritative expanded working goal; do not falsely complete the native
goal to replace it.

### Persistent model and credit policy for this goal

Adrian explicitly requested cost-aware model selection. Apply this on every
continuation and include it in worker handoffs. Use the least expensive sufficient
model and effort; model capability must cover its tools and evidence requirements.
Adrian also explicitly authorizes varying effort by need. Choose effort separately
from model: low for clear bounded tasks, medium for interacting changes, high for
specific difficult reasoning. Use x-high or above only if a recorded technical
reason shows high is insufficient; never use maximum effort by default. Reassess
after new evidence, not merely because a stronger option is available.

- GPT-6 Luna, low effort: bounded read-only checks, extracting evidence, simple
  mechanical edits and focused tests with directly verifiable results.
- GPT-6 Sol, medium effort: default for fixes, debugging, integration and ordinary
  management. Use low effort for narrow work; high only with a concrete reason.
- GPT-6 Astra: a short diagnostic/adjudication task only when conflicting
  cross-system evidence or consequential firmware/persistence/authority reasoning
  is likely to defeat Sol, or after two evidence-based unsuccessful Sol fixes.
  State the specific judgment risk before escalation. Medium is the normal
  ceiling; high needs a recorded reason. Hand the resulting bounded fix back to
  Sol. Do not use Astra for routine testing, polling or status reports.

These are routing instructions, not a claim that the current chat's model has
changed. Set model/effort explicitly on supported worker calls; do not replace
this thread or create another automation merely to change its model. Do not
restart productive workers solely to lower their model. No numeric credit/token
budget has been supplied and this policy cannot enforce an account spending cap.

Use up to three independent workers whenever useful work can proceed safely in
parallel; there is no preference for serial work when concurrency materially
improves completion time or quality. Dispatch only for a concrete
non-overlapping deliverable whose value exceeds the added context cost. Reuse an
appropriate worker with a compact evidence handoff. Parent is the sole hardware
operator and integrator. No duplicate diagnosis, idle agent polling, speculative
extensions or repeated broad audits. Each attempt records hypothesis, changed
evidence and result. After two failed fixes for the same cause, stop repeating
that approach and commission one deeper diagnosis. If that still cannot progress,
record the exact external blocker and continue independent useful work; no
unbounded retry cycle.

Adrian explicitly authorizes stronger models, suitable effort levels and parallel
managed worktrees for better overnight results. Cost awareness must not force an
underpowered model or create avoidable serial delays. Choose a stronger model
up front when its specific judgment advantage justifies the cost; two failed
attempts are an escalation trigger, not a prerequisite for warranted expertise.
Owner clarification: reserve stronger models for intelligence work—diagnosis,
reasoning, planning and difficult decisions. Their deliverable is a compact
evidence-backed plan with root cause, file boundaries, constraints and acceptance
checks. Hand implementation and routine testing to the least expensive capable
worker (Luna for mechanical changes, Sol for substantive fixes). Do not keep the
strong model doing implementation or routine supervision after the handoff.
Return to it only for a new consequential ambiguity or evidence-based failed
approach. A high-effort implementation model is justified by the implementation's
specific difficulty, not simply by having received a plan from a stronger model.

Use isolated worktrees when independent changes need separate branches or stable
source snapshots. First inspect attached worktrees and reuse a suitable free one;
create another through the managed worktree tool only for a concrete independent
deliverable. Assign one owner, explicit file boundaries, base revision, dependencies
and verification criteria. A new worktree does not include uncommitted fixes:
account for required dependencies before dispatch and never test a stale base as
the integrated result. Primary integrates finished changes and runs the combined
checkpoint. Separate workspace panels are allowed; do not create new user-owned
chats merely for subtasks. Keep one stable hardware preview on4173 and one hardware
operator. Parallel worktrees may run isolated non-hardware checks; additional
preview servers must not compete with the canonical browser or real-card session.
Do not create worktrees or workers simply to fill capacity. Preserve active work;
retire eligible finished worktrees through the managed archive tool when appropriate.

Run focused regressions while fixing. Run one full relevant checkpoint for the
coherent batch, then repeat only checks invalidated by new changes. Reuse prior
valid evidence. Every 20 minutes compare verified progress with elapsed work and
available usage information; narrow/reorganize low-yield work. Do not interpret
account quota as a dollar balance or invent per-agent costs. An unchanged blocked
heartbeat does only a compact state check, starts no workers and reruns no tests.
When a persisted gate lacks indispensable user input, use a slower hourly heartbeat
while preserving the open goal; restore the normal interval when work can resume.

### Morning deliverable

Latest exact card state is recorded below (boot-a6132e04, fingerprint f2f955…);
earlier restart/control checkpoints remain historical evidence. Firmware2160,
local Studio base2171 plus uncommitted fixes. No flash or deployment. Visible
illumination remains unobserved beyond the owner's earlier four-white beacon.

Count fixes passed actual wire-shape tests and real GPIO18/41 save/readback after
reboot. Prior candidates40e3e20e2a31ef15 and6bfcf16a0ba95239 were rolled back once;
recovery evidence remains below/in Bench record. Old browser Untitled Project
remains in Projects. Export attempt was not verified. A new project was created
and adopted card wiring; manual-count form disappeared before submission.

Post-install false error recovered automatically to Patterns/Installed on card
before any Retry or reload. Exact triggering exception remains unknown; generic
catch was demonstrably misleading. Integrated focused correction separates exact
readback from local publication errors and makes inconclusive Retry read-only.
29 focused unit +2 simulated browser checks pass, checkpoint2838 units/buildpass.
Logs /tmp/lightweaver-final-checkpoint.log and /tmp/lightweaver-card-push-browser.log.

Real controls: clicked Aurora in Patterns, UI Applied by Lightweaver runtime;
brightness0.06 and0.30 accepted with independent zones readback. Project saved in
browser library and reloaded retaining41 and0.30 working-copy value. Controlled
software restart (fresh exact identity + no-candidate preflight) returned new boot
d7ed8e2b automatically, same revision/fingerprint/41/Aurora/readiness/rendering.
Transient brightness returned to installed1.0 as expected because edited look had
not yet been installed. Browser library preserves Aurora — steady30% for install.

Current card: lw-b0fe81f61b44, firmware 1.1.47/build 2160, LAN 192.168.18.70.
Last verified boot: boot-7333ccda-b0fe81f61b44. Revision 1, fingerprint
f2f955192b08ce67e1eef2ed9482bedff2f955192b08ce67e1eef2ed9482bedf.
Known-good, no candidate, output GPIO18/41, rendering and readiness true. Saved
patterns include Aurora and Aurora — steady 30%, with the latter's zone at 0.30.

Completed real checks: initial regular project install, live Aurora/brightness
controls, browser project save/reload, controlled software restart and automatic
Wi-Fi return, edited named-look installation through the repaired Patterns button.
The correct project and named look now survive reload. Card Home reports Setup
complete / Installed project matches / Connected. No visual playback proof was
invented; the owner's only positive observation remains the four-white beacon.

Three-section later loop: Layout was unlocked and divided into 14/14/13 on GPIO18.
Saved three named arrangements and added them to the playlist: Three colors
(Fire/Ocean/Plasma), Aurora opening (Aurora/Ocean/Plasma), Warm middle
(Aurora/Fire/Plasma). Copy setup confirms their three zones and unchanged total 41.
Current library record holds this draft; GPIO 18 — 41 lights copy preserves the
prior saved single-strip project. The old Untitled Project is also retained.

Final later-loop and recovery evidence:
- Corrected three-section candidate6bcc4f32d2569bc9, boot-ece19b81, ran14/14/13
  Fire/Ocean/Plasma onGPIO18. Three colors, Aurora opening, and Warm middle all
  read back correctly. Explicit rollback restored the original configuration.
- Two-GPIO candidate020b363a106aa928, boot93555ff9, initializedGPIO18/28 and
  unconnectedGPIO21/13 with native rendering,83FPS and three armed zones. Its
  90-second expiry restored the original41. Reload exposed missing candidate
  identity in Studio, which was then fixed.
- The corrected repeat candidate1744ccbfdf7a08a5 used fingerprint
  ea5275d247fe7610e17e3c26dd9d3098 repeated and wiringRevision1/digest
  35009cc3c2fc1090824e2ddeb718ec474966f7729adfad2ab3a8e706d1bf9505.
  A real browser reload resumed that exact test without resending. Expiry returned
  the original known-good state, boot7333ccda, with no candidate. Studio correctly
  reported that the test expired and the working setup was restored.
- Two read-only import/export cycles using actual card data preserved the original
  Aurora30 zone brightness0.3 and exact pattern IDs. The older orphaned look in
  the saved three-section draft was updated through visible controls to30%, saved,
  reloaded and reselected. Clipboard copy was blocked; stale clipboard contents
  were discarded as evidence. A download regression confirmed the saved value and
  preservation of other mixes, so no unnecessary product change was made.
- Explicit different-project installation now requires its visible replacement
  choice, stages once, preserves known-good, and leaves activation manual. The
  real two-GPIO test used this path. Passive Card Home cannot replace a saved design.

Final checkpoint logs: /tmp/lightweaver-probation-final-checkpoint.log and
/tmp/lightweaver-probation-final-browser.log (2851 units/build and9 browser cases).
Focused evidence: /tmp/lw-card-adoption-push-focused.log,
/tmp/lw-probation-node-green.log, /tmp/lw-probation-browser.log. Firmware contracts
passed earlier and remain unchanged. No firmware compile, flash, release or
production deployment was performed. Local Studio is base2171 with uncommitted
fixes; firmware is2160. This is neither shipped nor fully visually proved.

Recent integrated fixes: explicit same-project install after edit/reload, read-only
post-install Retry, same-ID edited Card Home save access, per-project repository
head tracking, safe active-library fallback over an older recovery copy, and
revision-one counted projects no longer misclassified as temporary discovery.
The actual cause of the earlier unreadable autosave primary remains unproven;
raw failures are quarantined, invalid new snapshots refused, and fallback copies
preserved until intentional edit/save. Actual reload now keeps the correct project;
no newer repository conflict warning appeared after the fixes.

Latest coherent checkpoint: 2,845 units and build, plus four simulated browser
journeys (edited install, Card Home save, blank J01, three-section reload) passed.
Logs: /tmp/lightweaver-edit-recovery-checkpoint.log and
/tmp/lightweaver-edit-recovery-browser.log. Subsequent bench-classifier fix passed
30 units and one browser case; installation/save/reload exact-match regression
also passed without a second POST. One final combined checkpoint remains after
the structural-install handoff fix. Latest usage check: 50% of weekly account
window used, ordinary usage allowed; this is not a dollar or per-agent cost.

Latest count checkpoint:2837/2837 units, build and2/2 focused setup-count browser
checks passed (/tmp/setup-flow-gaps-count-final-*). Color truth fix subsequently
integrated: configured GRB no longer implies observed color confirmation;
2/2 focused browser tests passed, including genuine simulated two-color proof.
One combined checkpoint remains after post-install confirmation fix.
Three-section browser-local regression passed: GPIO18/41 divided14/14/13 and
three independent pattern arrangements survive reload. Log
/tmp/one-strip-three-section-integrated. This is simulated/local evidence only;
real card collections and multi-output readback remain outstanding.

Latest verified overnight checkpoint: 7/7 changed commissioning browser cases,
2,827/2,827 units and build passed. Logs: `/tmp/setup-flow-gaps-final-focused`,
`/tmp/setup-flow-gaps-final-unit.log`, `/tmp/setup-flow-gaps-final-build.log`.
Physical recovery: exact activation40e3e20e2a31ef15 rolled back once, API ok;
same card/build2160 automatically rejoined192.168.18.70 with new boot
boot-0c4f263d-b0fe81f61b44. Wiring state factory, candidate none/hasCandidatefalse.
No activation or reflash. Saved browser project remains present. Current next
blocker was the activation-bearing inspect journal surviving exact rollback.
Fixed with fresh exact status AND wiring factory/no-candidate proof before clearing
the inspect journal, retaining staged/wrong-card guards. Real reload now opens
strip discovery. Ladder wording is Finish checking this card. GPIO18 beacon
command accepted through the real UI; owner reported first four lights flashing
white. Continued Yes, count this strip on that evidence; temporary setup is now
being prepared. No color/count/probation confirmation has been invented. Final
checkpoint after the rollback fix:2,827 units, build and simulated two-output
journey pass. Logs `/tmp/setup-flow-gaps-rollback-final-unit.log`,
`/tmp/setup-flow-gaps-rollback-final-build.log`,
`/tmp/setup-flow-gaps-multi-output-final`. Do not repeat them without invalidation.

Leave one stable preview and the card in the last verified usable configuration.
Preserve recovery data for any incomplete operation. Provide one concise handoff:
what works, exact Studio/firmware builds, the three pass results, real versus
simulated proof, remaining physical observations/blockers and one resumption step.
Success means no unresolved errors in the tested journeys and verified recovery
from the tested interruptions; it does not mean every possible future error is
impossible. If human observation remains unavailable overnight, finish all safe
independent checks and label the goal incomplete rather than inventing light proof.
Notify only for meaningful progress, completion, new failure or required input.

## Installation repair loop — 2026-09-27 (active Bench continuation)

Adrian requested a managed repair-and-retest goal until the installation journey
works from start to finish. Active goal tracks this outcome; software simulation
and physical card/light evidence remain distinct. Primary integrates and owns
the real-card session. App work owns the continuous installer-to-playback test
and stale Installed status; transport work owns bounded ROM connection recovery.
Persistence work investigates the actual recovered-project content-hash save
error without modifying or deleting browser data.
Existing local fixes and the single preview on 4173 remain in place.
No firmware release, repeat flash, Mac Wi-Fi change or exhaustive Prove run.
Owner clarified completion: exercise multiple real GPIO outputs; save a pattern
on the card and observe it running; change the pattern/controls successfully;
resolve every reproduced error across that journey. Simulated passes alone
cannot complete this goal. Primary handles deeper diagnosis/integration;
bounded fixes go to workhorse agents with non-overlapping file ownership.

Reproduced and locally repaired in this loop: the verified Installed label
retained an old checking state; project-envelope verification hashed migrated
contents instead of authenticated saved contents. The latter rejected a fresh
empty-layout envelope and older intact saves. Focused repository checks pass
(34); altered content still fails verification. Actual browser storage is
untouched. ROM connection, reset and release now have deadlines with one shared
port guard across ROM and Wi-Fi; late cleanup cannot interrupt another owner.
Focused core (19), USB Wi-Fi (30), and flash connection checks pass.
The continuous test reproduced and fixed two further dead ends. The installer
now exposes explicit pairing for the USB-selected card at its verified station
address. Fresh status and every retry must still match the target card/build.
After strip discovery, the bridge now permits one final config replacement of
the exact paired temporary bench project. Safe mode, recovery, unsupported or
incomplete evidence, other cards and duplicate writes remain blocked. General
commands are not widened; bridge refusals retain their real cause in the UI.

The full simulated HTTPS journey passes in one browser/card session: preserving
USB update, Wi-Fi join, local-page pairing, light discovery, final project
installation and Aurora playback with UI acknowledgement. Primary inspected
the pairing and final playback screens. Focused authority/pairing/push checks
pass (70); final checkpoint units pass (2,822), production build passes. All 89
combined installer/setup/playback browser checks pass. These are local,
uncommitted changes, not deployed; no physical light proof is claimed.

Integrated rerun exposed a manual-USB/passive-reconnect error race (88/89 pass):
a wrong-card result stayed blocked but its specific explanation was replaced by
the background timeout. Manual checks now invalidate older recovery callbacks
and successful checks trigger a fresh recovery attempt. Final focused checks
pass (3), followed by the complete 89-case integrated run. A stale Vite singleton mismatch in an
earlier run cleared after restarting the same preview; affected checks passed
unchanged. Native Codex app control is unavailable; exact USB chooser selection
remains the next required owner step on the current local page.

Final verification logs: `/tmp/install-repair-loop-verified-browser.log`,
`/tmp/install-repair-loop-verified-units.log`, and
`/tmp/install-repair-loop-verified-build.log`. Software batch is verified;
the goal remains unfinished pending real USB selection, Wi-Fi/LAN
continuation and the owner's observed light output. Three consecutive goal
turns encountered the same native-chooser blocker; current browser inspection
still shows Not connected and Find connected card. Goal marked blocked until
Adrian selects the exact USB card. No additional independent software work or
running verification remained for that batch.

Owner explicitly requested autonomous continuation. The USB-selection blocker
was overcome: Studio now reuses exactly one already-authorized USB port, and
keyboard activation through the supported browser tool physically identified
lw-b0fe81f61b44 (ESP32-S3, 16 MB) without a chooser. Pointer actions in the
current in-app browser had no effect even on ordinary details controls;
keyboard activation works. No permission was bypassed or firmware written.
The real firmware read then stopped after 640 KB/10% with a read-error notice.
The repaired runtime handoff physically verified signed build2160 and opened
same-page Wi-Fi setup without flashing. Owner supplied network details directly
for setup; password is not saved in repository, logs or memory. The card joined
the intended network. USB address and both live LAN APIs agree on
192.168.18.70, lw-b0fe81f61b44, source8c45aa2a2bf97acdfd73cc318d86d71fc51bb6ac,
boot-b848da07-b0fe81f61b44. Latest checkpoint: 2,826 units/build passed; three
current-firmware/reload browser cases and 111 related unit checks passed.

Next reproduced blocker: the inspect-card flow wrongly offered Restore saved
project on this factory-empty card. One restore action returned an inconclusive
notice. Active status remains factory/default, same boot, no active project or
outputs, but this DOES NOT prove no write: wiring-status shows a STAGED candidate,
activationId40e3e20e2a31ef15, no known-good, not booted/activated. Its recovered
browser layout is GPIO16/3000 pixels/WS2815; wiringRevision0 and empty wiringDigest
fail candidate evidence validation. Do not activate it, clear its recovery claim,
or assume discovery is safe. Primary is establishing exact staged rollback
semantics; app worker guards handoff using fresh wiring status and exposes recovery.
The separate simulated multiple-output journey passed, including two GPIOs,
pattern save/play, brightness, named look/playlist install and readback. Read-only live
beacon API confirms available:true, eight pixels per port, and supported pins
15/16/17/18/21/38/40/41/42/47/48. Physical lights remain unverified. Owner confirms
a powered visible strip and blank-card setup; number of wired outputs is asked.
Overnight thread heartbeat `finish-lightweaver-installation` is active every
15 minutes and reads this board. Mac AC settings already disable sleep.

## Install-through-setup gap check — 2026-09-27 (done locally; hardware continuation pending, Sprint)

Three additional gaps reproduced and fixed:
- A never-settling native USB open bypassed its timeout. Setup now returns a
  recoverable error on deadline and releases the port if it opens late.
- A preserving USB Wi-Fi join attempted a card-page popup outside a user click.
  Studio now shows an explicit, retryable action at the USB-verified station
  address; new inspection/recovery clears a stale address. Exact network
  revalidation still gates completion and controls.
- An updated factory blank card continued to Patterns. Exact blank readiness
  now routes “Set up lights” to Setup; configured-card return routes remain.

Final proof: 62 integrated fresh/preserving installer browser cases, 23 setup,
LED-count and journey-continuity cases, and the continuous J01 blank-card-to-
saved-playback case passed (86 distinct browser cases). All 2,805 units and
final production build passed. Focused regressions witnessed red/green; mobile
card-page retry and desktop setup destination visually inspected. The new
card-page button uses the existing legible primary styling.

Actual card build2160 completed a same-boot USB scan in7.1 seconds (two networks);
no credentials sent. Browser-only local/uncommitted changes, not deployed.
One stable preview on4173; no firmware rebuild/flash or Mac network change.
Real browser USB selection, Wi-Fi join and physical lights remain unproven.
The fresh-install card-page fallback retains its existing USB form/recovery.
Nonblocking visual follow-up: Installed can still say “Checking restarted card”
beside a Reconnected result; the verified setup action is available.

Next physical action remains in the existing Bench record: select the exact
card through Studio's USB chooser, then continue its normal Wi-Fi form.

## Installer status design — 2026-09-27 (done locally, Sprint)

Installer messages now belong to the relevant UI: signed update verification
sits in the New firmware row; uncertain USB results and the exact-card check
button share the Installed row. Removed the redundant installer eyebrow and
duplicate USB warning. Release errors/retries remain with release information
or USB discovery; the remembered-card check is one contained state.

Focused regression witnessed red then green. Six focused update/recovery tests
passed, followed by three final checks covering recovery, normal Wi-Fi update,
and the USB-first path. Desktop/mobile fixture screens and live local checking
state inspected; no overflow. Checkpoint: all 2,803 units passed; final production
build passed. Design detector and diff whitespace checks clean. Browser-only;
no flash, signing, merge, or deployment. Existing preview remains on port 4173.
Visual feedback: owner can review the integrated recovery layout; hardware
connection proof remains with the separate Bench session below.

## Physical card connection manager — 2026-09-27 (local fix verified; browser USB confirmation pending, Bench)

This manager chat owns the local Mac connection follow-up. Started from clean
main `d2d98264`; recognition fix is on `codex/usb-build-1939-recognition`.
Existing preview PID 5310 uses root `lightweaver/` on port 4173. No second
preview, flash, erase, or Mac network change. Public HTTPS response confirms
internet.

Fresh USB descriptor and ROM inspection agree on MAC `44:1b:f6:81:fe:b0`,
card `lw-b0fe81f61b44`, ESP32-S3 with 8 MB PSRAM. Partition table matches the
signed preserving layout; OTA selector now proves stable app0, sequence 1.
Boot reports compiled defaults, no saved Wi-Fi/project and zero pixels.
Stored image 1939 predates USB Wi-Fi provisioning; signed target remains 2160.
Current signed manifest, update ticket and application verify successfully.

Normal in-app browser Find connected card click shows no chooser or screen
change. Native Chrome control remains outside the previously allowed boundary;
no workaround permission grant was attempted. User chooser observation is
pending. Full physical app0 SHA now matches signed1939 exactly. Studio lacked
recognition for that signed image; a focused regression witnessed red, and the
fix plus all 20 reader tests pass, including corrupted-image and app1 refusal.
Updated reader correctly identifies the actual card dump as1939/app0. Checkpoint
passes all2,803 units and the production build. Source commit `813092cf` is
pushed in draft [PR353](https://github.com/theyemingzhu/LED-Programming/pull/353).
Not shipped: manual Tests run36314178855 has passed source/cloud/production,
but its conservative missing-base classification selects a firmware-release
version gate and fails because1.1.47 is already signed. Actual base-to-head
classification says `firmwareBundleOnly:true`; no firmware bump is warranted.
Browser smoke and software launch run36314177126 are still running at handoff.
No merge/deploy. This does not prove browser USB or LAN operation.
See [the Bench record](docs/bench-sessions/2026-09-27-lw-b0fe81f61b44-usb-connection.md).

Post-install follow-up: Adrian completed the preserving update. Fresh USB runtime
hello independently verifies exact card `lw-b0fe81f61b44`, firmware 1.1.47/build
2160, boot `boot-5deda35f-b0fe81f61b44`, USB Wi-Fi capability and fresh-install
eligibility. Earlier 1939/no-write observations above are historical. Studio
still reports an unknown transfer result and omits same-page Wi-Fi setup.
Fixed locally: an uncertain USB result now reuses the selected device, checks
its MAC, restarts through software, and verifies the exact target/new boot before
opening same-page Wi-Fi setup. Configured cards instead get the card-page next
step. Mismatch/timeout remains blocked with the underlying failure detail. No
repeat write. Preserved the separate installer design changes.

Regression witnessed red on the missing Wi-Fi form, then green. All 45 existing
preserving-update browser cases plus the configured-card automatic recovery
case pass; all 2,803 units, production build and flash-connection checks pass.
Actual local screen inspected; its USB-check clicks still show no chooser or
state change through automation. Browser USB confirmation is not claimed.
No repeat flash, Mac network change, login or physical-button workaround.
Changes are local/uncommitted; not deployed.

Next: Adrian completes the visible “Check running firmware over USB” chooser
for this exact card, then verify Studio opens Wi-Fi setup. LAN/light proof
remains open.

## Session consolidation — 2026-09-27 (done; Bench follow-up open)

The current **Fix Find my card detection** chat owns remaining LED/Lightweaver
closeout and Bench follow-up. See [the session inventory](docs/session-closeout-2026-09-27.md).
Main `66135132` is independently verified live: Studio **2165**, signed firmware
**2160**; Tests and launch check passed. Older "pending release" entries below
are historical and do not override this exact-revision evidence. The current
owner requirement remains no login and no physical-button flashing approval.

Twelve completed/superseded chats are archived. Historical setup,
interface-manager, layout/GPIO, and UI refinement chats are consolidated here; their
unperformed physical acceptance stays `needs-eyes`, not passed. All five dirty
checkout snapshots are committed and pushed to explicit preservation branches.
Four missing September 27 UI refinements are restored selectively on current
main; five focused browser checks passed. [PR352](https://github.com/theyemingzhu/LED-Programming/pull/352)
tracks the integrated release gate and deployment. The librarian pass is complete.
Branch cleanup removed 68 old local branch names and 11 remote branches. Exact
history for 31 archived tips is verified on GitHub under
`archive/led-closeout-20260927/`; see the
[recovery map](docs/branch-closeout-2026-09-27.json). Main, the five recovery
branches, and the current integration branch remain; cross-repository draft
PR312 is retained. No historical source was silently discarded.

**Bench: blocked.** Local Mac card `lw-b0fe81f61b44` has app0 image evidence for
1939, not proof of its active slot or successful connection. Resolve browser USB
selection and use the signed exact-card preserving route; never change the Mac's
Wi-Fi or substitute factory erase/login/BOOT/RESET. The historical gallery card
`lw-301bd5a172e0` is different; its prior 2088 connection does not prove this card.
Real light output, mapping, power-cycle, and novice acceptance remain unobserved.
No exhaustive Prove run was requested during this closeout.

## No-button flashing release — 2026-09-26

Adrian authorized shipment. Studio Wi-Fi flashing now requires software update
authorization and never falls back to physical BOOT/control confirmation.
Unavailable authorization offers owner sign-in/retry or preserving USB; USB
connection and restart remain automatic. Technician BOOT/RESET instructions are
removed. Existing signature, exact-card and configuration-preservation checks
remain. This is a Studio-only release; signed firmware stays 1.1.46/build 2147.

Focused evidence: three regressions witnessed red; final eight Chromium cases
and seven grant-client unit tests pass; eight server grant checks, flash-connect,
firmware update web contract and production build pass. Blocked-service screen
inspected. The original Windows full unit runner stalled; the exact release
candidate is being verified in Linux and GitHub before merge. No hardware flash.
Release candidate, merged gate, credentialed deploy and terminal live proof are
pending. Previous main 69e1fb5f final launch run 36231211449 passed.

## Current expression integration status — 2026-09-23

**Implementation and release: done. Shipped — Studio build 2048, firmware build
1939.** [PR313](https://github.com/theyemingzhu/LED-Programming/pull/313) merged
as `f039ff8eb9014df19bb7287d2e2ca85d4f2bcbb4`. Credentialed deployment and
independent live verification passed; details are in the release completion entry
below. Lab and Show share editable scenes, ordered steps, named Layout targets,
temporary rehearsal, and verified native-card installation.

**Acceptance: needs-eyes.** Physical mapping, rehearsal restoration, offline
power-cycle playback, edit/reinstall, and unassisted novice use remain unobserved.
On a configured card, create two native cut steps for three named sections, try
and stop rehearsal, install, close Studio and power-cycle, then reopen and edit
one color and reinstall. Repeat with the mandala layout. Do not factory-flash
the card for this check. Watch a first-time user complete the same workflow
without coaching before marking novice acceptance done.

Native delivery supports exact built-in card controls and timed cuts. Richer
transitions, continuous motion across multiple strips, and recorded 4096-pixel
SD playback are outside this delivered slice. The legacy preview preference
fixture remains nonblocking test maintenance, documented in PR313.

Cleanup: no remaining sub-agents or preview/test processes belonging to this
release were found. Removed the disposable local test-run marker. Release logs
and build evidence remain available. Completion notes are committed locally;
no production deployment is needed for this documentation cleanup. Branches,
worktrees, and task history remain available for the pending acceptance checks.

## Sprint queue

### 2026-09-26 Compact, minimizable Bench discovery (active)

Adrian requested a more compact discovery panel with minimize. Sprint mode;
continue the authorized shipment after focused proof. The content-sized panel
retains its mounted session in a Restore/Stop lights dock. Idle docking permits
Studio navigation; active probes, counting and pattern auditions retain modal
command ownership. Explicit completion exits the dock. Sol implemented the UI
and regressions; Astra reviewed lifecycle guards; primary integrated and inspected
the actual desktop and phone screens (about 700x355 and 374x497 respectively).
Checkpoint: 2,801 unit tests and production build pass. All three new focused
regressions pass (47.8s), alongside four existing discovery compatibility cases.
Regressions cover
retained counts/patterns, active probe ownership, phone sizing and no extra
configuration writes/reboots. Their shared pattern helper now waits for natural
post-reboot exact-card validation before audition. Final release evidence is
pending; no firmware or physical-card change is required.

The earlier three-GPIO acceptance release is merged as PR350/source6d3e8f33,
Studio build 2163 / signed firmware build 2160. Tests run 36255579213 and actual
credentialed deployment 36256264192 passed. Independent strict no-store release
identity and all 63 Studio / 8 firmware graph files matched the staged revision;
full launch run 36255596379 is still pending. Physical output remains unobserved.

### 2026-09-26 Manager: three-GPIO playlist software acceptance (done)

Adrian is remote and explicitly requested machine-verifiable connection, Layout,
three distinct GPIO patterns, Keep and Playlist persistence. On released Studio
2161/source e934c65d, the exact new acceptance regression passes three consecutive
runs: GPIO16/7/Fire, GPIO17/11/Ocean, GPIO18/19/Plasma; explicit save, reload,
simulated installation and independent output/zone/look/playlist readback.
Checkpoint: 2,801 unit tests and build pass. Seven connection/playlist browser
checks pass; six simulator compatibility cases pass across documented runs.
Initial browser actionability timeouts remain recorded; no product defect found.
Live Studio retains the separately saved acceptance project. Real card72e0
communication was verified, temporary previews restored to Candle/brightness166,
and existing GPIO15/512-pixel configuration preserved. No flash/config install.
Physical output observation is outside this software step. New test is registered
in browser smoke and release UI gates. Details:
`docs/plans/2026-09-26-three-gpio-playlist-acceptance.md`.

### 2026-09-25 Multi-GPIO release (active)

Adrian explicitly requested shipment. Clean release branch
`codex/ship-multi-gpio` starts at `1c4ee1f7`; unrelated thumbnail edits stay in
the original checkout. Prepare one firmware version bump, verify source gates,
merge through the integration PR, then wait for the protected signer and real
production deployment. Final evidence must cover terminal main, strict no-store
Studio marker and exact staged Studio/firmware graphs. Full launch checks run
against the signed release; feature-source factory freshness remains deferred
until protected signing. Physical Bench observations remain unperformed and
must be reported separately; no destructive factory flash is planned.

Release candidate build 2136 is pushed in PR340. The first exact-candidate
Actions run found stale source-order/color-copy assertions and older mock-card
capabilities in commissioning and strip counting. The corrected firmware
contract suite passes in a clean Linux checkout; browser fixture repairs retain
the new physical-frame and bridge compatibility guards. Candidate remains
unmerged until the corrected release checks pass.

### 2026-09-25 Multi-GPIO completion and push (pushed; Bench pending)

Adrian requested completing the remaining multi-GPIO work and pushing it. Three
Sol workers own firmware playback/media, runtime package/persistence, and
UI/Bench integration respectively. Manager owns final integration, one browser
slot, checkpoint and branch push. Fix concrete remaining contacts in the existing
same/different/recorded workflow; physical output evidence remains a separate
Bench gate. Preserve unrelated thumbnail edits and release fixtures.
Fixed firmware double reversal for recordings and marked Studio preview frames.
LWOP recording headers bind ordered GPIO/counts; firmware validates them before
playback. Legacy multi-output media retains portable recovery but requires
re-recording for playback. New capabilities: sequenceMedia2, physicalFrameOrder1,
bridge8; old firmware fails clearly before marked output/media mutation.
Checkpoint2798/2798 + production build; nine distinct browser cases; executable
WSL mapping/owner/color/output tests and ESP32-S3 compilation pass. Scene/Show
rehearsal fixtures were corrected for HMR module identity, with guards preserved.
Implementation commit `55c607de` pushed to
`origin/codex/multi-output-pattern-workflow`; no merge,
deployment, signing or flash. Physical output and offline SD restart remain
unobserved. See [completion evidence](docs/plans/2026-09-25-multi-gpio-completion-evidence.md)
and [recorded output contract](docs/recorded-output-contract.md).

### 2026-09-25 Remaining composition delivery (done locally; Bench pending)

Adrian requested immediate parallel implementation after `7fea7a1b`. Three Sol
high workers completed separate boundaries: Scene Expression recording/delivery;
mixed section base composition in Lab/direct/worker rendering; and recorded
media installation plus Playlist/runtime integration. Shared media/recipe
contracts are coordinated before dependent edits. Manager owns integration,
browser slot 4173, evidence and one checkpoint. Existing firmware thumbnail
changes and release fixtures remain separate. No deployment/signing/flash or
exhaustive Prove run; physical acceptance stays unobserved until Bench proof.
Flow now records the actual ordered renderer with editable scene persistence;
Lab overlays retain distinct section patterns and settings. Verified recording
bytes survive reload and portable export, enter Playlist explicitly, and upload
with independent readback before Card/Bench configuration activation. Native
package compatibility is preserved. Checkpoint: 2791/2791 units + production
build; 29 distinct browser cases pass; eight firmware/bridge contracts and final
ESP32-S3 compilation pass. Phone and section-mix screens inspected. Host C++
behavior harness unavailable. Physical multi-GPIO playback, offline restart,
missing-SD and interrupted-transfer recovery remain unobserved. See
[delivery evidence](docs/plans/2026-09-25-recorded-composition-delivery-evidence.md).

### 2026-09-25 Flow and layer composition build (done locally; remaining delivery scope)

Continuing U5–U8 after local commit `cdb69fbf`. Sol high owns the ordered
Scene Expression flow domain, preview and existing editor controls. Sol high
owns Lab layer authoring, renderer semantics and persistent references. The
existing Sol delivery worker owns complete recipe preservation and validated
sequence handoff; no firmware changes. File boundaries exclude each other;
manager integrates contracts, serializes browser checks on port 4173 and runs
one checkpoint. Luna performed a bounded acceptance audit and styling correction.
Physical wiring remains authoritative and separate from effect ordering.
Ordered Flow preview, inherited routes and safe reset/conflict rules now work.
Lab supports three targeted overlays with blend/opacity/mute/order/Undo and full
source persistence; direct and worker frames agree. Recordings reopen/update/save
as new, and stale geometry/target/source fingerprints block replacement.
Checkpoint 2774/2774 units + production build; 20 distinct browser cases pass,
including actual UI recording of 7200 frames across two GPIOs and inspecting the
downloaded package. Desktop/phone screens inspected. See
[evidence and remaining scope](docs/plans/2026-09-25-composition-integration-evidence.md).
At this earlier checkpoint, standalone Flow delivery, recorded Playlist assets,
and overlays over a distinct section mix remained unsupported; the delivery
batch above now implements those boundaries. Hardware/novice
acceptance unobserved. No deployment, signing, flash or Prove run. Concurrent
firmware thumbnail edits and release fixtures are untouched.

### 2026-09-25 Native section workflow integration (done locally; needs-eyes)

Adrian authorized implementation of the refined plan, including a tiny actual
Layout preview and current Studio styling. Three Sol workers own non-overlapping
boundaries: Patterns/projection/shared navigation (high), Layout/local controls
(medium), Bench discovery/local controls (medium). Manager owns integration,
browser coordination and one checkpoint; Luna inventoried integration contacts.
U0–U4 now integrates compact actual-geometry previews, section rows and saved-mix
summaries, exact Layout/Patterns round trips and focus, compiled output inventory
and spans, shared grouped targets, and measured Bench rows in existing styles.
Checkpoint: 2748/2748 units and production build. Integrated browser evidence:
39 distinct cases passed after correcting two stale duplicate-row assertions and
the real phone-toolbar regression; final build and screen inspection passed.
[Evidence](docs/plans/2026-09-25-section-workflow-integration-evidence.md).
Flow renderer/layer-authoring/delivery U5–U8 remain planned, not implemented by
this UI batch. Physical appearance, restore/offline restart and novice acceptance
remain unobserved. Concurrent firmware edits untouched; no release, signing,
hardware flash or Prove run.

### 2026-09-25 Historical UX integration design (done; proposed build)

Two Sol audits compared historical Patterns/mix affordances and current
Layout/Bench/Card ownership. Manager produced the
[refined integration plan](docs/plans/2026-09-25-refined-section-workflow-plan.md):
compact section overview, exact-target pattern action, one wiring disclosure,
recognizable saved mixes and shared Bench presentation. Existing controls are
reused; one primary action, one expanded editor and optional Keep before direct
Install. Interactive conversation sketch passes local checks at 736/390/320px,
including scoped edits, copy-all, Undo and simulated install; phone screen viewed.
Adrian's accepted refinements are incorporated: arbitrary artwork and section
names, existing Layout/Patterns/Lab placement and style tokens, and separate
artwork, physical wiring, flow, effect-layer and temporal ordering. Two additional
Sol audits verified current screen/style ownership and renderer contracts.
Continuous flow is currently rejected by both Studio preview and native compilation;
Lab has compositor support but no visible layer editor or general native compiler.
The plan explicitly assigns U5–U8 for those gaps, full recipe persistence and
cross-screen delivery, following the U0–U4 compact UI foundation in four batches.
The generic-path sketch was rechecked at 736/390/320px and its phone screen inspected.
Design only, no product changes, firmware action or release. Concurrent
Bench Warm/firmware work untouched. Physical and novice acceptance remain pending.

### 2026-09-25 Bench Warm card thumbnail (done locally; card needs update)

Adrian reports no thumbnail for Bench Warm. The card API provides look ID
`bench-warm` and runtime pattern `warm-white`; both card-served pages previously
chose the swatch using the look ID. Customer and advanced pages now choose the
swatch from the runtime pattern while retaining the look ID for commands.
Focused embedded-JS regression witnessed red then green; `web-pattern-thumbnails`
passes. The running card still needs a future firmware build/update and visual
Bench check. No card flash, release, or deployment was performed.

### 2026-09-25 Historical split/GPIO forensics (done)

Two Sol investigators traced Layout/mapper and runtime history; Luna inventoried
recorded evidence. Manager verified chronology, source ancestry and reproduction.
Independent zone patterns existed in May; explicit multi-GPIO controls in July.
The same historical fixture proves `8b1fe864` (Jul13) replaced patch identity with
zone identity and lost pattern writes; `5568e76b` (Aug31) repaired that path.
Separate package/startup flattening was fixed Sep25. The June18 split-render TODO
was stale: its tree already contains the June11 multi-range rendering fix.
[Report, candidate revisions and UX lessons](docs/plans/2026-09-25-gpio-history-forensics.md).
Repeatable `node scripts/forensics-section-identity.mjs` passes all three expected
historical outcomes. No production source edits, checkout changes, flash or
deployment; unrelated concurrent firmware edits untouched. Useful next pass:
visible output inventory/address summary and direct per-section pattern action.
Physical multi-output proof remains unobserved.

### 2026-09-25 GPIO integration implementation (done locally; acceptance needs-eyes)

Committed `b53df14d` integrates guided Layout sections, exact geometry and saved
reference migration, measured-only Bench patterns/restore/install, native arming
and installation-bound remembered playback. Tooling foundation: `7084e8b2`.
Three Sol workers owned App, Bench and firmware; Luna inventoried acceptance;
manager integrated and verified. Checkpoint: 2746/2746 units, production build,
18/18 integrated Chromium cases and 24/24 Bench cases (38 distinct). Firmware
compiled; native arm 3/3, live persistence 7/7 and eight consumer contracts passed.
[Evidence and remaining matrix](docs/plans/2026-09-25-gpio-integration-evidence.md).
No push, signing, flash, deployment or Prove run. Physical outputs, live bridge,
offline restart and novice use remain unobserved. Next: preserving firmware
release/Bench acceptance under their authorizations; do not factory-flash a
configured card. Existing workspace preview on 4173 retained; test server closed.

### 2026-09-25 Complete GPIO integration plan (implementation recorded above)

Adrian requested a comprehensive plan for all affected integrations and agent
ownership. Plan: [Complete GPIO pattern integration](docs/plans/2026-09-25-gpio-pattern-integration-plan.md).
Baseline `5deb1535`; manager source review, returned Bench and Layout Sol audits,
and Luna verification inventory. The Layout audit also confirms grouped-zone
conflicts and patch/scene identity migration requirements, included in GP-03/05.
No implementation, suite execution, deployment or hardware action in this
planning turn. At most three workers; manager remains sole integrator.

**Release-blocking findings supersede any inference of complete readiness from
the prior narrow tests:** Bench restore sends a redundant false-sync command
that native firmware rejects with 422; provisional zero fade/blackout/stream
ownership can leave matching pattern readback physically dark; measured chooser
and Whole piece use provisioned rather than confirmed ports. Prior mock/browser
passes did not model these native behaviors. Physical reproduction remains
unperformed; this is source/runtime-contract evidence, not a visual hardware pass.

Next build: GP-00 fixtures → GP-01 Bench corrections with Firmware C's early
arming diagnosis; App A builds GP-03 guided independent sections in parallel.
Then complete chooser/persistence/shared install, restart and other consumer
contracts, portability and full acceptance matrix. GP-11 handles separately
authorized hardware/release/Prove gates. Current local branch is not release-ready.

### 2026-09-25 Same/different GPIO patterns and Bench Discovery (implemented locally)

Adrian requests deeper end-to-end product work: easily assign the same or
different patterns to GPIO strips and load patterns from Bench Discovery.
Sprint continuation, not an exhaustive Prove run or a physical-card setup.
Base is `2eb3af47`, including the compiled-zone/startup corrections above.

Reused two Sol tasks at medium reasoning: Studio worker
`01a0d750-d4a2-71c0-94ee-69bdd43ab44a` owns normal-project Patterns, shared look
model/runtime helpers and targeted tests; Bench worker
`01a0d750-c4fc-7ee2-82ce-fe716e1c17d6` now owns StripDiscoveryPanel, Bench
config/install/commit helpers and targeted tests. No overlapping source edits.
Studio has first browser slot; Bench must wait for handoff. Manager integrates
and owns docs/workboard/checkpoint. Known unrelated Windows checkpoint failures
remain documented; no release, hardware writes, or firmware flash authorized.

Acceptance: actual same/all and different/per-section interaction; independent
edit retention; save/reload/install payload/readback; Bench counted-port handoff
to patterns; clear temporary versus installed status; exact-card authority and
uncounted discovery limits retained. Physical appearance is a separate gate.

Confirmed Bench gaps: multi-output discovery config has one zone; the final
measured setup installer passes outputs without measured strips/patches/wiring,
again producing one full-piece zone. Approved bounded correction: per-output
provisional zones with dim combined startup; explicit temporary pattern audition
after counting; carry chosen looks into measured source and final install.
Legacy single-zone setups need an explicit update path, not target fallback.
Existing artwork is preserved; persistence needs exact mapping or Layout handoff.
Normal Patterns same/different/reload/install journey already passes; remaining
usability work makes scope visible and links a section spanning multiple GPIOs
directly to the existing Layout separation flow without changing zone semantics.

Normal Patterns continuation integrated as `1b88c7f6` (worker `6e51f688`):
Design target precedes Pattern bank in DOM order; adjacent scope text explains
same/all versus selected-section changes. Multi-GPIO sections link to their
selected strip in Layout. At 390px the preview no longer covers controls and
two-column pattern cards retain readable names. Three focused browser tests
passed, including same/different/Keep/reload/installed GPIO payload. Manager
inspected desktop and phone screenshots. A wiring run split is not itself a
new pattern section; advanced run restructuring can still be required in Layout.
Physical appearance remains unobserved.

Bench implementation integrated as `8cc77e8b` (worker `b06b03a6`): separate
provisional GPIO zones, temporary pattern audition, explicit legacy setup update,
snapshot/restore, Keep and combined Keep/install, measured geometry in final
package, preserved authored-layout handoff, exact outputs/zones/startup and
known-good wiring readback. Worker focused Node 52/52 passed. Initial browser
proof checked rendering only; manager required a follow-up interaction test.
Integrated `e1410fd6` (worker `a2563c5b`) adds two-GPIO whole-piece → individual
pattern → Keep → actual saved counts/patches → measured runtime-package proof,
plus failed readback refusing Keep. It fixes explicit transport forwarding and
guards asynchronous results against a changed Studio project. The no-write-after-
unmount preflight check passes.

Final integrated Chromium journeys **5/5 pass**, including normal Patterns,
multi-GPIO scope handoff, Bench same/different/Keep/package, failed readback, and
counting controls at desktop/390px. Node22 checkpoint: **2709/2715 pass**, with
only the same six unrelated Windows baseline failures already reproduced on
unchanged main (CRLF fixtures and POSIX signing-key permissions). No new unit
failures. Four relevant firmware contracts pass; no firmware source/release
artifacts changed. Final production build passed (5.56s). Logs use
`%TEMP%/lw-gpio-bench-checkpoint-*`. Both worker tasks are idle and browser test
servers stopped. Physical multi-output/offline restart and novice-use observation
remain needs-eyes; software verification does not pass those gates.
Committed locally; not pushed, deployed, or physically verified.

### 2026-09-24/25 General multi-output pattern workflow (implemented locally)

Adrian requests a product-wide fix: separate GPIO strips need independent
patterns and a clear way to load them; configuring one physical card is not the
requested outcome. Sprint mode supersedes initial Bench intake. No card changes
or flash performed. Base: main `9f053a02` (build 2118), includes PR339.
Integrated worker `30766195` as `20a6298e` on
`codex/multi-output-pattern-workflow`. Committed locally; not pushed or deployed.

Manager delegates two isolated tasks using GPT-6 Sol: firmware routing/runtime
diagnosis (high reasoning) and Studio assignment/loading workflow (medium).
Firmware owns its source/contracts; Studio owns browser source/focused tests.
Manager owns integration, documentation, workboard and one integrated checkpoint.
Acceptance: distinct patterns on distinct mapped outputs, correct compiled pixel
ranges, persistence/reload and standalone-install semantics, discoverable UI,
and truthful unsupported-state handling. Physical LED proof remains separate.
No release, version bump, signing, or hardware flash is part of this Sprint.

Firmware task `01a0d750-c4fc-7ee2-82ce-fe716e1c17d6`; Studio task
`01a0d750-d4a2-71c0-94ee-69bdd43ab44a` owned the single browser slot. Luna QA
returned `docs/plans/2026-09-24-multi-output-acceptance.md`. Studio found the
initial concrete defect: runtime zones retain independent looks but implicit
startup selects a single pattern that firmware applies across all zones.
Both defects are corrected. Explicit playlist intent is retained.
Three unequal compiled GPIO regression exposed a second confirmed cause:
compiled zone IDs do not match patch IDs used to recover section playback, so
all compiled sections fell back to the global pattern. The correction uses
the canonical zone/patch relation for current settings and saved combined looks.
Firmware worker confirmed existing combo-zone playback and five focused
contracts pass. No firmware change needed for the startup defect. Direct config
save clears remembered live looks even for the same revision; a pre-existing
same-revision wiring-candidate restoration trap is tracked separately and must
not be confused with proof of this browser fix. User guide now explains the
per-section Patterns workflow and explicit timed-playlist behavior.

Evidence: 12 focused Node tests, existing card-runtime contract, five firmware
contracts, and 3/3 section-row Chromium cases pass. Real Patterns screen inspected
by the worker; GPIO labels and instructions render correctly. Three unequal GPIO
outputs retain distinct patterns through compiled config, compact storage, and
JSON project reload into a saved combo. All preview/test processes are stopped.

Integrated checkpoint: production build passed. Node 22 unit suite: 2,699/2,705
pass, six failures reproduced unchanged on base `9f053a02` (92 targeted baseline
tests: 86 pass, same six fail). Failures are the aesthetic-law source scan,
three firmware-release fixture/key checks, deployment header line endings, and
the signing fixture's POSIX permission check on Windows. This is not a green
full checkpoint. Logs: `%TEMP%/lw-multi-output-node22-unit.log`,
`%TEMP%/lw-multi-output-baseline-windows.log`, `%TEMP%/lw-multi-output-build.log`.
System Node 24 hung existing bridge tests; stopped those processes and used CI's
Node 22. Windows newline conversion changed a tracked signed ticket signature;
restored its exact 87 Git bytes to build. No release artifact was regenerated.
The optional Rollup helper requests a nonexistent Windows package; the direct
Vite build succeeds using the correctly installed native dependency.

Follow-ups: fix baseline Windows verification portability before claiming a
green checkpoint; assess same-revision wiring-candidate NVS restoration as a
separate firmware issue. Physical/offline LED playback remains unobserved.

### 2026-09-25 Layout, GPIO, and card pattern fixes (done locally)

Reproduced the screenshot's unverified-bridge install failure: HTTPS Studio's
verified direct connection was lost during wiring checks. Installation now keeps
its transport through preflight, test, confirmation, and rollback. Section
patterns, zone synchronization, and test-strip operations also retain transport;
exact-card identity safeguards remain intact.

Three divided sections expose independent GPIO selectors; physical cut runs
have a GPIO selector in Specs. Moving a family frees its previous empty output.
Verified three-output compilation, browser assignment/reload, and physical-cut
routing. Artboard labels and selected closed-shape interiors now support drag;
return-to-origin restores geometry and simple selection does not consume undo.
Install hover help uses the existing portal tooltip above the artboard.

Final integrated checkpoint: 2,700 unit tests and production build passed
(`/tmp/lw-sprint-checkpoint.log`). Focused browser regressions passed for HTTPS
install/rollback and direct/bridge patterns (4), GPIO routing (3), and new
artboard interactions (4); existing first-LED, kaleidoscope drag, and zoom-selection
checks pass. Real screens inspected: `/tmp/lw-sprint-gpio.png`,
`/tmp/lw-sprint-layout-hover.png`, and `/tmp/lw-sprint-layout-drag.png`. Source reviewed and
`git diff --check` clean. Release authorized by Adrian's “push main” request;
integration, release gate, deployment, and independent live proof are in progress.

Release PR339: first full launch run 36090781248 passed earlier source, browser,
cloud, production and unit stages, then release-UI ended with 392 passing and two
failed stale assertions. Corrected the second zoom-limit label hit-target
expectation and the current “Continue after setup” handoff copy/action. Complete
zoom spec (3) and blocked-popup regression (1) pass; product source is unchanged.
Full launch gate is being rerun before merge.

**Needs-eyes:** On the user's actual card, confirm patterns on each of the three
wired GPIOs and offline playback after installation. Connection type and exact
pins were requested but not supplied. No firmware change, card write, or flash
was performed. Resume by checking the configured card and observing one output
at a time; preserve its installed project and Wi-Fi configuration.

### 2026-09-23 Fresh-install USB Wi-Fi (pushed, draft PR315)

Branch `codex/usb-wifi-setup` from main `f039ff8e`; installer summary `e711fd1d`
was not in main and is integrated as `94d74e33`. Exact-card USB setup now has
ephemeral credentials, honest join errors, retry and AP fallback. USB association
leads into the existing station-origin bridge acknowledgement; ordinary reconnect
can no longer replace an active exact-card handoff with a fallback hostname.
Final checkpoint: 2,653 unit tests and production build pass. Full source core
contracts pass; firmware compiles; native production parser/dispatcher and
existing Wi-Fi/persistence contracts pass. Browser: 10/10 new USB flows and
33/33 existing installer/preserving scenarios pass. Desktop, failure, verified
station and 390px screens inspected. Evidence `/tmp/lw-usb-wifi-*.log` and
`/tmp/lightweaver-usb-wifi-*.png`. Feature commit `1845ec97`; original task's
preserving-update refinement `3ec27b8b` integrated cleanly as `3efe0af8`.
Final combined branch: all 43 browser cases and 2,653 unit/build checkpoint pass.
[Draft PR315](https://github.com/theyemingzhu/LED-Programming/pull/315) is reviewable;
not merged, deployed or shipped. Published firmware does not yet include USB
provisioning. Version bump/signing remain release-boundary work.
No merge, signing, deployment or physical flash authorized. Bench observations
remain unperformed; see [USB Wi-Fi setup](docs/usb-wifi-setup.md).
Port 4173 belongs to another active checkout; this task uses its existing
workspace-derived Playwright port 9253 to avoid testing another task's source;
the test server is stopped.

Production-readiness follow-up: initial frozen audit `d6e79db7` closed
INCOMPLETE after finding lost-reply/reload recovery could strand a joined card.
Recovery and firmware version 1.1.40 preparation are committed as `88967d1b`.
Focused proof: 71 Studio units, 11 USB browser cases, a subsequent timeout/reopen
case, firmware compile, 18 native firmware tests, and the production USB
dispatcher recovery contract pass. Main's visible card Wi-Fi guidance is
integrated; final candidate gate pending. The separate shipping task owns
merge, protected signing, deployment, and live proof; this task owns readiness.
The connected card is a configured fixture, not an authorized blank/spare.
Fresh-install physical proof remains unperformed. Current scope is the canonical
`led.mandalacodes.com` origin; custom client domains need separate trust design.

### 2026-09-23 Card Wi-Fi handoff clarity (done locally)
After joining the Lightweaver hotspot, Studio now gives three short setup steps
and opens the card's visible Wi-Fi form in its tracked tab. The local IP and
browser “Not secure” label are explained below the action. Eight focused browser
cases passed; the revised step was inspected at desktop width. This is a local
Sprint fix, with no firmware or deployment change.

2026-09-20: **FIRST-ACTION-MANAGER on current main** — auto-detect arrivals,
one first action, Lights stay a door. Pattern Lab already on origin/main;
this stream does not rewind it. Ledger:
[docs/journeys/first-action-manager.md](docs/journeys/first-action-manager.md).
Walk 7/7 + J01 proved on this branch against current Card Home.

### 2026-09-18 Task-tree management (active)
Primary task `01a0b4e5-e6cd-7392-abab-2a844e015792` owns the LED task tree.
Completed leaves are archived only after integration or explicit supersession.
The prior paused release heartbeat is now the active, quiet task-tree heartbeat.
Current live baseline: origin/main `9b6975c1`, Studio build 1940, firmware build
1939 (v1.1.39). Only open release leaf: playlist refinement task
`01a0b385-561a-7813-8110-de275dd26dd6`, Sol/medium, integrating verified local
commit `6a6777ff` onto current main and returning a PR-ready branch. Primary owns
merge, deployment, live proof, workboard state, and final task closure.

### 2026-09-18 Compact strip inspector (shipped)
Approved compact inspector implemented on codex/compact-strip-inspector:
inline values/units, counts-only division fields, and selected-strip facts in
Specs. Integrated de885d4d, preserving connected families, calibrated SVG counts,
and sticky headers. Real Studio inspected; evidence docs/ux/compact-inspector/.
Verification: 2,548 unit tests; production build; 61/63 focused browser checks,
then both failures corrected and green (2/2): relocated first-light active style
and updated connected-child GPIO selector. Final production rebuild passed.
No firmware or card changes. Integrated through PR297 and shipped; subsequently
superseded by the fully proven Studio build 1940 release. Task archived.

### 2026-09-18 Public worker readiness (shipped)
User explicitly requested another managed task: workers must complete the workflow
from led.mandalacodes.com without developer/local project files. Audit as fresh
worker, fix concrete self-contained-site gaps, test onboarding/assets/project
access/SVG layout/counts/splits/patterns/save-reopen/card handoff, and distinguish
public proof from local/hardware proof. Current root remains sole director.
Routing: public worker readiness implementation | gpt-5.6-sol / high | end-to-end
browser/assets/persistence diagnosis, bounded to worker URL workflow | fresh
browser evidence + focused regression per fix | return cross-boundary decisions.
Create tool must use configured default per tool rule; initial task is standby,
then send_message selects Sol/high with the actual assignment before work starts.
Active task01a0b25c-cef7-79f0-adff-d84049fc8092, Sol/high assignment sent and
active progress verified. Initial placeholder01a0b24f-a920-7350-955c-1aecd93cfa24
archived unused (task-list summary cache hid it; session index resolved id).
Worker must isolate from exact013bc63e, covering count-first and connected editor.
Director remains here. Release candidate returns to director before merge/deploy.
Completed through PR298. Novice setup is USB-first; captive-portal hostnames are
rejected and the card/Studio Wi-Fi handoff is explicit. Tests, signed firmware,
credentialed deployment and strict live graph/binary proof passed. Shipped:
Studio build 1940, firmware build 1939 (v1.1.39). The photographed build-1912
card still requires one physical USB update; no card was flashed here. Task
archived after live proof. Cost unknown.


### 2026-09-18 Connected section editor (shipped)
Manager playbook v6; approved direction 1. Parent strip remains visible with a
segmented bar and child sections. Add/move/remove splits, select/rename/edit
pattern, explicit count correction, parent GPIO plus section override. Boundary
edits conserve the parent total; actual count correction changes total/scale.
Keep current flat strips as runtime/pattern targets; additive browser-only family
metadata preserves original path and sibling identities through save/undo. Never
infer old split families from names. Stable IDs/look assignments survive boundary
edits; merge retains chosen section look with visible explanation. Re-slice original
geometry to avoid cumulative approximation. Reject locked/multi-run/stale geometry
operations rather than silently overwriting unrelated edits. No firmware/deploy.
Dispatch: connected editor implementation | gpt-5.6-sol / high | bounded but
interacting geometry, history and identity invariants need sustained reasoning |
focused pure regressions + working UI | return unresolved identity/geometry risk.
Dispatch: connected editor browser acceptance | gpt-5.6-terra / medium | independent
black-box test/screen ownership | boundaries, count correction, merge, undo/reload,
GPIO and section selection on desktop/phone | return behavior or usability gap.
Primary owns decisions/integration/board. Workers own src and tests respectively.
Cost unknown. Completed: parent/compact children editor first; exact or dragged
boundaries conserve total; count correction changes total/scale; canonical pattern
and parent/child GPIO; merge; persistent family/undo. Original path retained;
unrelated advanced wiring runs/seams remain unchanged. Both split entry points
create connected sections. Keyboard boundary commit supported.
Evidence: integrated 2,546/2,546 units + production build; focused helpers9/9;
final browser7/7 (new3 + legacy split4). Desktop/phone inspected, parent header
clears sticky installation bar. Screens /tmp/lightweaver-connected-editor/.
Integrated through PR297 and shipped. Later Studio build 1940 live proof includes
the change. No card writes were performed. Task archived.


### 2026-09-18 SVG count-first layout (shipped)
Manager skill + playbook v6 loaded; this board is the job record. Scope: imported
layers selectable as LED paths, existing output assignment and splitting usable,
exact per-layer or whole-layout counts drive physical scale without distorting
artwork proportions. Browser only; no release or card writes authorized.
Director contract: retain SVG coordinates; resize physical interpretation via
pxPerMm. Whole total distributes integer counts proportionally with exact sum;
per-path edits preserve other counts and recompute total/scale. Reject invalid or
unrepresentable totals. Preserve source attribution after split, count overrides,
undo and project round-trip. Reuse existing wiring and pattern-section contracts.
Dispatch: Studio implementation | gpt-5.6-sol / medium | bounded feature across
existing Layout components; worker owns lightweaver/src only | focused unit red/
green and UI integration | return ambiguous persistence/geometry contract.
Dispatch: browser acceptance | gpt-5.6-terra / medium | independent black-box
SVG workflow tests in lightweaver/tests only | import/count/split/output/reload
regressions, actual screen after integration | return missing affordance/contract.
Primary owns integration and board. Cost unknown.
Done locally: named imported strips; exact total allocation and individual count
calibration; SVG coordinates unchanged; GPIO/split/undo/reload preserved. Legacy
imports supported; explicit unchanged counts pinned; rejected edits keep state.
Final evidence: 2,537/2,537 unit tests, production build, three new SVG browser
cases plus three existing count/split checks pass. Desktop and phone inspected.
Browser coverage commit f49b3ec2; implementation integrated in following commit.
Integrated through PR297 and shipped. Later Studio build 1940 live proof includes
the change. No hardware writes were performed. Task archived.


### 2026-09-16 Managed completion (shipped)
PR296 merged and shipped as Studio build 1913 / firmware build 1912 (v1.1.38),
then superseded by later proven releases. Exhaustive run 35043560719 and strict
production graph/firmware proof passed. Completed workers were archived. Physical
4,096-pixel throughput/playback/restart/hue proof remains a Bench observation;
no card was flashed.
Mobile fixture repair cd48fb59 integrated: wait for project autosave identity
before reload; reopen controls after phone resize. Exact recovery assertions kept.
Worker: focused mobile10/10, desktop6/6, mobile6/6. Resume remaining mobile,
production, unit, release UI and build/stage/verify with HEAD fixed.
Log:/tmp/lightweaver-managed-release-final.log; exit in corresponding .exit.

Release resume166aa167 passed desktop regression groups then failed1/41mobile
checks: pattern-lab-creative-flow.spec73 unkept color edit reload, line80.
Same pixel task Sol/medium assigned focused recovery diagnosis/repair.
Live remains Studio1888/published firmware1819; PR296 draft, unmerged.

Compatibility regression repaired08520baa→9dfbb3cb: authoring guard blocked
validated simplification recovery. Only simplify now enabled; mutations stay
disabled. Focused red→green,6browser+46unit,actual screen verified by worker.
Resume release from ci:browser-regression through production/unit/releaseUI/
build/stage/verify; prior source/cloud/mapper/packaging gates passed unchanged.
Logs:/tmp/lightweaver-managed-release-resume.log and.exit. Keep HEAD fixed.

Combined launch:source at dbb3b000 stopped on pattern-lab-compatibility.spec45
(Create simplified variant missing),114 adjacent passes. Same pixel task
Sol/medium owns bounded diagnosis/repair; source immutability/target authority
must stay enforced. Full gate will resume after focused red/green; no shipment.

V3 complete:bbad9841+6d0c58ab integrated; native recipe readback omission fixed.
4096 real cubic18spans/1519B/173ticks, mixed24spans/1609B/187ticks.
Worker proof:2532unit+build,70focused units,9browser,18native incl all65536
elapsed phases,shared fixtures,ESP32 RAM68.3%/flash33.7%; actual screens seen.
Authored geometry unchanged;<=1RGB bound is pre-output-calibration only.
Final combined launch:source starts here; signed-artifact freshness proof follows
protected signer at terminal main. No physical card was flashed or observed.

Director decision: approve explicitly versioned bounded-affine runtime derivative
under original<=1 RGB renderer parity; authored geometry stays unchanged.
194Q0.16 circular phase ticks bound max-depth0.42/channel255 error to0.99599.
Measured4096 cubic18spans/1512B, mixed23spans/1585B. Preserve exactv1/v2;
new format requires explicit capability. No persistence migration. Same allotted
Sol/medium implements/validates; retain legacy configs and readback without
repeated approximation. New question only returns to director if numerical
proof, geometry, storage or rollback boundary fails. Real FPS remains unproven.

4096 implementation7fc8974a integrated for combined validation; source proof:
2528unit+build,10browser,15native,shared fixtures,ESP32 RAM68.3%/flash33.7%.
Important limitation: real4096 cubic SVG rejects (>64 exact affine spans).
Do not treat straight-only result as unconditional artwork acceptance. Same
allotted task Sol/high now performs bounded read-only assessment: exact codec
versus existing-repository phase artifact, and bounded rendered-channel error
within original1RGB tolerance. Stop at measured recommendation; director decides
contract, then medium implementation. No storage migration authorized by inference.

Required installation count confirmed by Adrian:4,096 physical pixels.
Acceptance includes full save/install/readback, exact physical phase, and
honest geometry limits; real hardware throughput remains an observed gate.
Manager Playbook v6 / Build a scoped feature recipe v5; Adrian authorizes
continuing allotted tasks through completion and shipment. One director here.
Pixel expansion: task01a0a737-fa0f-76f1-ba52-29673578f64a exists in83d2;
interrupted, not absent. Resume preserved work with gpt-5.6-sol / medium:
finish existing bounded lossless-span contract, verify1024/4096 real-browser
paths, units/shared native fixtures/compile; return specific architecture gaps.
Release gate repair: existing UI task01a09d6c-3b60-7f41-87b7-ee32822acc2c,
gpt-5.6-sol / medium; diagnose three exact browser failures from35031272027,
preserve actual readback/latest-preview/no-config-write behavior. Distinct tree
and test-only ownership independent of pixel firmware/compiler.
Release-gate repair complete:0d8f868e integrated as4f748858. Main run had380
passes/3 failures; all three were stale owner/fixture/selector assumptions.
Worker red→3green +9 repeated +4 adjacent passed. Primary integrated3/3 pass
(8.8s), preserving same-card readback/latest-preview/no-config-write checks.
No product-source changes; UI repair task safe to archive. No extra frontier
workers. Primary owns integration, release, workboard. Cost unknown.

### 2026-09-16 Release cleanup (shipped; blocker resolved)
User authorized reviewing LED tasks and pushing/merging completed work, closing
completed tasks, and reporting remaining blockers. Source base origin/main
18479a01, live Studio1888 / published firmware1819 (1.1.37).
Integrated division count40e96624, artwork Lab69eed773, native journeysd9fcc031
and29374eaa on codex/september-release-cleanup. Selected-section authority is
retained; native journeys stay whole-piece/capability gated. Firmware1.1.38
prepared for the protected signer. Combined checkpoint2511 units+build passed.
Pushed as draft PR296. Combined42 browser tests, firmware-sensitive contracts,
native13 tests/shared samples and ESP32 compile passed (68.3% RAM,33.6% flash).
Adrian requires more than256 physical pixels; capped Color Journeys must not
merge. Separate capacity-expansion task queued from this integrated branch.
Local broad release UI diagnosis stopped when capacity became a prerequisite;
partial passes are not a full gate. Release remains pending: latest exhaustive
main check was cancelled; fresh
exact-main run35031272027 started. No hardware commands or flashes authorized
by this cleanup; physical journey continuity/restart/hue remain needs-eyes.
Four completed tasks archived: Improve pattern lab workflow, LED control
architecture redesign, LED strip multi-pattern management, Verify Checks-panel
transport forwarding on live HTTPS card. Their physical follow-ups remain here.
Original root checkout's dirty product files match recovered4896c040 already
contained in main; three other tracked differences are generated/review dates.
Recovery checkout, stashes and archive refs preserved. Old round2 F41 branches
are explicitly superseded/decision-pending in TODO.md, not ready-to-merge work.

### 2026-09-15 Layout release (shipped)
User authorizes going live. Primary owns exact revision release and live proof.
Sol medium owns bounded diagnosis of existing exhaustive Patterns regression
at1509: stale test exercised direct transport instead of pending bridge.
Existing bridge helper now establishes intended transport; focused and adjacent
checks pass, plus5 repeat passes. No production transport change. Prior main
exhaustive run34799265254 failed. PR295 holds the release. Core/project checks
and71 cloud browser checks passed; continuing remaining launch stages after
installing missing pinned mapper dependencies. Studio-only bundle exception
permits direct site deploy and keeps firmware unchanged.

### 2026-09-14 Layout specifications (done locally)
Move wire plan/build information out of the default layout inspector into an
on-demand Specs surface with reduced inset and full available width. Keep
functional hardware/build controls reachable and meaningful errors available.
Owner: Sol medium, bounded UI relocation and focused regressions; routine UI
work requires no frontier worker. Primary verified desktop/390px phone and
Escape focus return; production build passed. Resumed after interrupted
verification with Sol medium assigned only the remaining stale test repairs.
Four Specs/build-summary tests passed on resumption. No deployment or hardware
actions. All three isolated wiring/checklist repairs passed (8.3s); reserved
address behavior remains explicitly checked. Seven focused checks passed on
resumption. Prior related suites supplied the remaining regression evidence.
Ready locally; deployment remains a separate release step.

### 2026-09-14 LED visibility (done locally)
Larger outlined LED dots remain screen-sized at Fit and 17% zoom; selected
strip ribbon uses muted paint blue-gray. Divided-section colors and geometry
are preserved. Sol medium handled the bounded canvas fix; primary integrated.
Focused regression witnessed red (1.291px radius) then green. Six existing
selection/identity browser tests passed. Primary inspected the actual 17%
preview and confirmed clear dots across all four sections. No deployment or
hardware changes.


### 2026-09-14 Layout interface typography (done locally)

User wants Illustrator-like editor chrome: compact interface labels/buttons,
consistent sans-serif typography, no always-visible explanatory paragraphs.
Sol medium owns bounded Layout presentation changes; reason: routine UI/CSS
implementation, no card protocol or state-machine changes. Primary owns combined
screen review and checkpoint. Scope: Layout idle install action/help, strip
caption presentation, inspector typography; active warnings/confirmations stay
reachable and legible. No release or hardware commands authorized.
Implemented compact Install on card +on-demand info for both change types;
removed permanent strip captions; UI sans labels/normal casing/tracking, tabular
numeric values, matching canvas label typography. Card handlers/state unchanged.
Regression red witnessed on old install copy. Combined browser:53/53 pass;
unit2484/2484 +production build pass. Desktop and390px phone screens inspected.
One Sol-medium worker, primary integrated review. Resumption: review local4173;
not pushed/deployed.


### 2026-09-14 Layout clarity — managed Sprint (done locally)

Manager recipe: Build a scoped feature v1; Manager Playbook v2. Baseline
`1b7ce23a` (origin/main at start). Scope: on-demand Divide, distinct canvas
section colors, compact Strip-number labels, cleaner inspector, consolidated
wiring/reference disclosures. Preserve geometry, LED totals, custom names,
persistence and card contracts. User asked for separate tasks; three isolated
implementation tasks running:
- Compact editor: `01a09d6d-d6d8-7641-a1da-5b8d559264cb`.
- Canvas identity: `01a09d6d-d6d5-7c91-81f5-2557a75801df`.
- Wiring panels: `01a09d6d-d6d5-7c91-81f5-253cce521f7d`.
Each owns distinct files; canvas owner additionally handles generated names in
useLayoutState/discoveryCommit and selection-visibility compatibility.
Initial dispatch incorrectly used host default: Astra medium for all three tasks.
User corrected routing: manager must select appropriate economical workers.
Remaining canvas task explicitly switched to Sol medium; further bounded fixes
use Sol medium. Astra remains manager/integrator. Measured cost unavailable.
Primary integrates, reviews and runs one checkpoint and real-screen inspection.
Pending user preferences: wiring consolidation vs hiding; local preview vs release.
Default endpoint is verified local preview; no release/hardware authorization yet.
Acceptance: 41→11/10/10/10, four visible colors/names, collapsed Divide after action,
no overlapping labels at17%/fit, useful wiring functions reachable, desktop/mobile
no overflow, relevant focused browser tests and unit/build checkpoint pass.
Integrated commits: 5ecbb14d +265b3a59 (wiring), b802d013 (inspector),
f27fd2d2 +c94f6628 (canvas/identity +single selection). Generated project-title
names divide to Strip1..N; custom names retained. Division preserves41 LEDs,
validates proposed wiring before mutation, and one Undo restores the source.
Numeric color normalization prevents duplicate amber after restoration.
Actual combined desktop17% and390px phone screens inspected. Divider closes,
first strip remains editable, no automatic Group/Combine panel, compact colored
labels have no leader lines/duplicate badge. Build summary retains order/power.
Checkpoint:2484/2484 unit tests +production build passed; final hook-only
selection follow-up built successfully. Integrated browser evidence:66 passing cases before final selection follow-up;
52/52 final batch passed, including9 repeated division cases (109 unique total).
The interrupted first batch was resumed by remaining suites plus affected tests;
no browser failures remain. Final production build passed.
Manager routing repair persisted in job-manager SKILL.md, Playbookv3, build
recipev2 and guidev2; skill validator passed. Follow-up actual model verified:
Sol medium. Initial three Astra-medium dispatches were a manager mistake.
No deployment, signing, card commands or flashing. User shipping preference
unanswered; verified local preview remains the endpoint.
Resumption: review http://localhost:4173/#screen=layout; release only on explicit
shipping instruction. UI batch is committed locally, not pushed/deployed.



2026-09-09 color-picker follow-up: Adrian reports choosing pure red while strip
looks fuchsia/behind. Reproduced journey-phase cause: editing a stop retained the
current fade time (red→violet at90s yielded RGB147,56,147). Picker edits now seek
the edited stop's start, preserving playing/paused state and saved hold/fade timing.
Actual emitted-frame browser regression confirms pure-red bytes after editing a
noncurrent stop;11 focused browser scenarios + production build passed. User's
physical recheck remains unobserved; no channel-order/firmware changes.

2026-09-09 follow-up: compact desktop Lab actions, preserved mobile44px targets;
actual screen inspected. Fixed imported-look color pipeline: Lab now applies
Patterns hue/saturation/Drift/Breathe exactly once and preserves the source palette.
Checkpoint2,466/2,466 units + build;13 focused browser checks passed. Native and
streamed output share RGB decode/calibration in installed firmware f25430dc.
Adrian's physical Rosewater journey hue mismatch is NOT yet resolved/proven:
project gamma is off, no channel-order mutation found, card direct read timed out.
Pending observation: physical strip hue when Lab preview is pink/red. Do not
claim that imported-look modifier repair proves this separate journey symptom.

2026-09-09: **PATTERN-EDIT-MANAGER implemented locally** — Slow color drift has
visual colors/reordering, locks, Pace, Character, three variations, Undo, rehearsal,
Keep/reopen and unsaved recovery. Patterns updates/renames retain identity; deletion
has Undo; full collections refuse new saves; Lab preserves native colors/sections.
Live preview follows native and streamed patterns; Piece/Strip keeps render geometry.
Checkpoint: 2,465 unit tests and production build passed. Recovered checkout: 19/19 integrated desktop browser scenarios and 5/5 Mobile Chrome
creative scenarios passed; desktop and 390px phone screens inspected directly.
Physical color/playback remains unverified. Journeys require Studio open; recording
and standalone minute fades are explicitly unsupported. No release or flash.
Recovery: another session stashed tracked work during release preparation. Recovered
exact snapshot 4896c040 plus all new files into isolated sibling led-pattern-creative,
branch codex/pattern-creative-reviewed, base51a7af3b. Preserve original stashes.
[Implementation and evidence](docs/plans/2026-09-09-pattern-editing-manager.md).

2026-09-10: **PATTERN-COLOR-LIVE-001 implemented locally** — Patterns now sends
the persistent Studio strip profile with every native live preview through a new
nonpersistent firmware `outputCalibration` contract. Slider updates no longer wait
80ms, and the hue marker shows the selected design color while calibration remains
physical-output-only. The card validates gains, preserves saved gamma/FastLED
correction, and rolls calibration back if pattern activation fails. Studio unit
19/19 + focused Chromium1/1 + build; firmware parser7/7 + ESP32-S3 build. Current
card firmware1548 lacks the new field, so physical proof awaits a signed preserving
firmware build; no flash or release occurred.

2026-09-05: **FLOW-BLUEPRINT handoff ready** — planning-only integration blueprint
with E01–E14 existing-code ledger, B0–B6 ownership/dependencies and J01–J14
acceptance scenarios. [Plan](docs/plans/2026-09-05-unified-card-journey.md) and
[root handoff](HANDOFF-FRESH-CHAT.md). Source inventory at `0af4b750`; reconcile
with current main before implementation. No product changes or hardware proof
from this planning task. Cheapest capable agents remain the default.

2026-09-05: **JOURNEY-01–09 locally verified; JOURNEY-10 machine setup verified, lights pending** — implemented the approved
[update-to-playback repair](docs/plans/2026-09-05-update-to-playback-repair.md)
on `codex/update-to-playback`, based on production build 1525. Exact card remains
on firmware 1524; no hardware mutation or release is part of this checkpoint.

| ID | Outcome | Area / likely ownership | Status | Focused proof |
| --- | --- | --- | --- | --- |
| FIRST-ACTION-001 | Every arrival auto-detects; one first action; Lights stay a secondary door | Studio Card Home / setup journey | active | Walk 7/7 + J01 on current main. Unplugged is Plug in and find card; post-update is Continue Wi-Fi; Lights is a secondary identity door |
| PATTERN-EDIT-VIS-001 | Exact native look entering Lab; Live preview native→Mandelbrot→Lotus→Stop; six-minute drift | Same physical hues/order and intended animation/restoration on the configured strip | on origin/main; physical strip still needs-eyes | Do not replay the stale `codex/pattern-creative-workflow` tree — it is 151 commits behind |
| WINDOWLESS-001 | Public Studio direct-LNA/local-origin transport, offline repository/PWA, and explicit project continuity | Studio source | done | 1,364 unit assertions + focused Chromium cold-offline pass |
| WINDOWLESS-002 | Card HTTP streaming, owner capability, atomic project storage, and embedded local Studio server | Firmware source | done | 4 focused contracts + generated-bundle PlatformIO pass |
| WINDOWLESS-003 | Card/PWA build targets, encrypted staging, release lanes, and integrated browser/artifact contracts | CI / release / browser tests | done | 8 tooling contracts + Pages staging + production/card builds |
| CONNECTION-001 | Show exact discovered-card identity and installed-versus-current firmware; turn direct-connect failures into evidence-based recovery | Studio source and focused browser contracts | done | 1,371 unit assertions + 29 Chromium connection/install scenarios + production build |
| CONNECTION-002 | Read the installed Lightweaver firmware identity directly and read-only from the USB card application partition | Studio USB installer and focused contracts | done | 19 focused assertions + 7 Chromium installer scenarios + production build |
| CONNECTION-003 | Replace the silent-card dead end with evidence-based network/firmware explanation and a same-tab USB check/update route | Studio connection center and installer plan | done | 15 focused assertions + 30 Chromium connection/install scenarios + production build |
| UPDATE-001 | Preserve Wi-Fi, projects, patterns, wiring, and settings through one USB bootstrap and subsequent signed A/B Wi-Fi updates | Studio, firmware, release tooling | done | Unit 1,392/1,392; Chromium 48/48; firmware 4/4; signed-release 29/29; Vite and PlatformIO builds |
| UPDATE-002 | Acknowledge the verification/restart phase immediately after a preserving USB write reaches the full signed byte count | Studio preserving updater and browser contract | done | 5 USB bootstrap assertions + 8 Chromium preserving-update scenarios + production build |
| UPDATE-003 | Start the first preserving Wi-Fi update with a valid exact-card authority, surface card refusal details, and place the compact update action under the build facts | Studio transport, preserving updater, and focused browser contract | done | Unit 23/23; Chromium 34/34; production build; desktop visual inspection |
| FOOTER-001 | Footer names the same USB-found / bench (`dev`) firmware the Install panel already printed | Studio footer + install screen | done | Unit 12/12; Chromium footer+install 18/18 |
| WIZARD-001 | After factory Wi-Fi save, Studio finds the card on home Wi-Fi and continues without a click | Studio commissioning + card bridge | done | Unit 74/74 flow+bridge; Chromium 8/8 commissioning auto-continue |
| WIRE-001 | Size, reel density, and LED count stay one loop; density is the fixed reel | Studio Layout strip editor | done | Unit 9/9; Chromium 6/6 density-loop; browser 60→1.00 m, 0.50 m→30, 144/m→72 |
| WIRE-002 | LED check lights immediately; Place lights uses counted length at reel density, not 256/0.13 m | Studio Test & Install + discovery layout | done | Unit 12/12 discoveryCommit; Chromium LED-check lights on open; 41 LEDs → countedStripLengthPx(41) |
| INSTALL-001 | Install screen names official firmware once and lets every setup step be opened | Studio installer + commissioning stepper | done | Unit firmware-plan + stage-nav; Chromium 9/9 install-update-plan including free 1–4 navigation |
| SETUP-COUNT-001 | Setup has an LED count field; 256 headroom is not treated as a counted strip | Studio Setup | done | Unit setupJourney 22/22; Chromium setup-led-count + setup-ladder 7/7; live Setup shows empty LED count on phase 2 |
| SETUP-COUNT-002 | Entering the count lights the strip and leaves Finding lights | Studio Setup + card lifecycle | done | Adrian: whole strip white after count+recover; Chromium setup-led-count 2/2 |
| CARD-IA-001 | One Card page owns check + project install; Layout is Wire only; footer is status | Studio Card + Layout + routing | done | Unit 2201/2201 + Vite build; focused Playwright through Tasks 3–7; live preview Card + Layout |
| CI-COST-001 | Stop duplicate advisory PR fan-outs, restore the browser gate to a true smoke check, retain broad coverage weekly/manual, and cap stalled jobs | CI / release policy | done | Policy 18/18; targeted browser gate green; YAML/JSON parse; 30-day audit projects ~65% fewer Test minutes |

## Active ownership

Repair batch integrated; no agents retain active ownership. Final ownership boundaries were:

- Studio agent (balanced model): `lightweaver/src/`, JOURNEY-01–04 and 10.
- Firmware agent: `firmware/lightweaver-controller/src/` and firmware tests, JOURNEY-05–08.
- Primary: `scripts/bench-check*`, `lightweaver/tests/`, integration and this board.

| Owner | IDs | Exact files / boundary | Started | Latest evidence |
| --- | --- | --- | --- | --- |
| None | — | — | — | CI-COST-001 release evidence is tracked in the completed-work table and Git history |

The primary assigns at most three sub-agents. Two active owners must never name
the same file or an inseparable behavior boundary.

## Visual-feedback queue

PATTERN-EDIT-VIS-001: needs-eyes — verify exact native hues entering Lab,
Mandelbrot/Lotus streaming and Stop, then six-minute drift on the configured strip.
Automated transport mocks do not satisfy physical proof.

| ID | Screen or hardware state | What Adrian must observe | Build / fixture | Status |
| --- | --- | --- | --- | --- |
| WINDOWLESS-VIS-001 | Direct Chrome/Edge local-network permission and exact-card control | Permission allow/deny/revoke, no auxiliary tab, correct lights and Stop | Real router + configured card | needs-eyes |
| WINDOWLESS-VIS-002 | Safari/iOS same-tab card-local Studio | Full routine flow on AP without internet, no auxiliary tab | iPhone/iPad + configured card | needs-eyes |
| WINDOWLESS-VIS-003 | Card serves embedded Studio while animating | First/repeated asset loads do not visibly stall animation; recovery page survives incompatibility | Real configured card | needs-eyes |
| UPDATE-VIS-001 | Preserving update in real Chrome/Edge | One USB bootstrap and later Wi-Fi update retain the exact card, project, Wi-Fi, settings, patterns, and visible light behavior | Configured card + real router | needs-eyes |
| UPDATE-VIS-002 | USB update after the full application byte count | Status changes to “Upload complete · checking the saved update,” then advances to restart/reconnect | Card `lw-b0fe81f61b44` + live Studio containing UPDATE-002 | needs-eyes |
| UPDATE-VIS-003 | First preserving Wi-Fi update action and refusal recovery | Compact action appears below build values; first start advances past owner pairing without HTTP 400 | Card `lw-b0fe81f61b44` + Studio containing UPDATE-003 | needs-eyes |
| FOOTER-VIS-001 | Install or update, after Find Connected Card on a bench USB card | Footer reads `Card firmware dev → 1446`, not `Card firmware unknown` | Branch `cursor/footer-knows-usb-firmware`; card `lw-b0fe8f1f61b44` | needs-eyes |
| CARD-IA-VIS-001 | Card Home on `main`, and per-section patterns on a real piece | Card Home: one status, one primary action, reads short enough. AND set the outer ring and inner ring to different patterns, press Install, confirm BOTH stick — that path silently discarded per-section looks from 2026-07-13 until 2026-08-31 | Shipped to `main` 2026-08-31 | needs-eyes |

Visual feedback does not pause independent automated work. The primary returns to
this queue when Adrian is available.

## Bench queue

2026-09-09 held-primary test complete: Adrian confirmed red, green, and blue.
Channel permutation is not supported by these observations. Now holding #ffff00
at 0s; outgoing first pixel747400, WebSocket buffer0, picker→send14.7ms.
Same card lw-b0fe81f61b44 / firmware1548 / boot-deccfe4b-b0fe81f61b44.
Adrian confirms held yellow is a little greenish; settled mixed-color match fails.
Calibration authorized; no card change applied: firmware1548 only supports full
config replacement, and installed legacy project has no repository head to back up.
Green90% was much closer but still slightly green by Adrian's observation.
Reversible Studio preview now active at green85%, red/blue100%; recipe remains
#ffff00 and outgoing frame is746300 with WebSocket buffer0. Initial load is
neutral and Reset returns neutral. Next: Adrian judges this single comparison.
Green90% was closer; green85% remained green. Now auditioning green75%, outgoing
first pixel745700. Awaiting one visual judgment before moving it again.
At green75% the strip approximately matches the UI, but Adrian calls both too
green. Testing warmer source #ffd000 with same calibration; outgoing744700.
Warm #ffd000 was still slightly green at75%; Adrian requested green72%. Now
auditioning72%, outgoing744400, awaiting one visual judgment.
Green72% remained green; now auditioning69%, outgoing744100.
Green62% makes the physical strip a good yellow. Hardware gain no longer tints
the canvas. Now validating global balance with white; outgoing744874.
White was slightly blue at green62% / blue100%. Added preview-only blue balance;
now auditioning blue90%, outgoing white744868.
White remained slightly blue at90%; now auditioning blue85%, outgoing744863.
On2026-09-10 resume, Lab recovery had reset temporary calibration and resumed
the journey, invalidating attribution of the latest “still too blue” report.
Re-established held white at green62% / blue75%, outgoing744857; awaiting eyes.
Research found no universal WS2812B white: D65 is about6500K and often looks
blue in a warm room, while FastLED's TypicalLEDStrip is an empirical starting
ratio rather than measured color accuracy. Targeting a neutral gallery white
around4500-5000K; now auditioning green62% / blue65%, outgoing74484B.
Adrian reports that profile looks pretty good. Studio now persists red100% /
green62% / blue65% in browser storage and applies it once to Pattern Lab card
frames and shared creative WLED/USB frames while leaving canvases, recipes, and
diagnostic streams unchanged. Unit6/6, focused Chromium1/1, production build
pass. Native Patterns commands rendered by firmware1548 still use the card's saved
neutral calibration. A source fix now carries the profile as a temporary native
preview field without altering the legacy project, but it needs a signed preserving
firmware build before physical proof.
Session: docs/bench-sessions/2026-09-09-lab-mixed-colors.md.

2026-09-09 primary-color observation: Adrian confirms held #00ff00 is physically
GREEN (red previously confirmed). Now holding #0000ff for blue observation.
No channel-order changes warranted; mixed-color brightness/temporal behavior
remains unresolved. Original owner color #ff6600 to restore after diagnostics.

2026-09-09 primary-color observation: Adrian confirms held #ff0000 is physically
RED. Simple red/green swap now unlikely. Changed diagnostic swatch to #00ff00,
held at0s, Live remains on. Next single observation: does strip show green?
Restore original #ff6600 after diagnostic sequence. No calibration change.

2026-09-09 active timing trace Bench: previous tint/fade fixes did not satisfy
Adrian. Temporary DEV-only picker/worker/preview/WebSocket logs enabled in source.
Measured active orange edit picker2590700.5→worker2590705.7→preview2590709.4→
WS2590762ms, bufferedAmount0. One TCP WS connection; no proven long browser queue.
Now HOLDING PURE RED #ff0000 for decisive physical channel test; previous owner
color #ff6600 (orange) should restore after diagnosis. Trace publishes116,0,0 /
hex740000. No output-calibration changes. Ask which actual color pure red produces;
orange→yellow-green and violet→blue may be red/green exchange, not proven yet.
Do not claim tint changes solve physical mapping. Keep temporary trace until this
observation, then remove tracing or gate explicitly before final code commit.

2026-09-09 purple Bench continuation: user says held bright purple looks mostly
blue and flickers purple/blue. Browser holds color1 #4400ff at0s, Live on. Card
lw-b0fe81f61b44 reports neutral RGB/gammaoff/calibration1 and brightness15/255,
ditheringtrue. No changing journey phase; temporal dithering is a hypothesis for
flicker, not yet experimentally confirmed. Changed only current color1 via visible
picker to #8000ff (more red, same blue), held for comparison. No Keep/save/card
calibration or firmware mutation. Next observation: is this purple closer?

2026-09-09 color hold Bench: card lw-b0fe81f61b44 at192.168.18.70,
firmware1548; user yellow #fff700 looked green. DOM clock53.9s revealed fade
past30s hold toward teal. Color audition now pauses at stop start and existing
transport says Resume journey. Opening unchanged swatch also holds; transient only.
Primary clicked current yellow swatch, dismissed picker, resumed Live preview after
HMR; browser clock0 and card wled-realtime active. Read-only card evidence: RGB,
gammaoff, calibration1/1/1, external brightness15/255. No calibration/firmware edits.
11 focused browser checks + build pass. Pending one observation: does held yellow
still look greenish? Resume there; do not claim physical match without Adrian.

| ID | Goal | Machine state | Human input still required | Session | Status |
| --- | --- | --- | --- | --- | --- |
| BENCH-001 | Restore and re-verify the GPIO 18 bench card after the destructive factory flash | Firmware 1.1.1 build 1198, boot `boot-0bb7a7d8-b0fe81f61b44`, reachable at `192.168.18.70` and USB; Wi-Fi recovered but card is blank with no project/output | Resolve prior 41-pixel RGB evidence versus frozen 44-pixel GRB job, then observe the lights | Prove session `2026-08-10-windowless-offline-studio` | blocked |
| BENCH-UPDATE-001 | Prove preserving USB bootstrap, signed A/B Wi-Fi update, rollback, and interruption recovery on a configured exact card | Automated implementation and simulated browser contracts are green; no firmware was signed, flashed, or power-cut in this Sprint | Configure a known fixture, preserve before/after hashes and project evidence, then observe USB, OTA, reboot, rollback, power-loss, Stop, and lights | Not started | needs-eyes |
| BENCH-UPDATE-002 | Prove visible phase acknowledgement after the preserving USB application write completes | Card `lw-b0fe81f61b44` successfully restarted on 1.1.5 Build 1239 with station Wi-Fi preserved; local fix changes the silent readback interval to an explicit verification status | After the code fix ships, repeat once and report the first label shown after the byte count completes | `docs/bench-sessions/2026-08-10-lw-b0fe81f61b44-usb-update-feedback.md` | needs-eyes |
| BENCH-UPDATE-003 | Prove the first preserving Wi-Fi update can acquire exact-card authority and begin | Card `lw-b0fe81f61b44` remains healthy on 1.1.5 Build 1239; first Studio authority used forbidden generation 0 and hid the returned error | After UPDATE-003 is live, press one card control, start the compact Wi-Fi update once, and report the first phase or exact visible refusal | `docs/bench-sessions/2026-08-10-lw-b0fe81f61b44-wifi-update-400.md` | needs-eyes |

## Prove readiness

| Scope | Requested explicitly? | Development frozen? | Automated readiness | Hardware readiness | Status |
| --- | --- | --- | --- | --- | --- |
| Full Lightweaver | Yes — `Prove Lightweaver` | Frozen through closed run — `ce1b9b3` / Studio 1224 / firmware 1223 | Incomplete: unchanged exhaustive gate 347/348; two deterministic Pattern Lab checks red | Card `lw-b0fe81f61b44` is blank on build 1198; 41-pixel RGB versus 44-pixel GRB fixture conflict | blocked |

“Ship” does not change this table to authorized. Only the explicit Prove gate in
`docs/workflows/prove.md` does.

## Completed evidence

| ID | Outcome | Evidence | Revision / build | Completed |
| --- | --- | --- | --- | --- |
| CI-COST-001 | Advisory PR fan-outs removed; main/manual browser gate limited to release-critical workflows and strip discovery; former broad suite retained in weekly/manual exhaustive; every Tests job capped at 30 minutes | Policy 18/18; targeted browser gate, offline fallback, preserving update, and workflow/package parse green | Release history and live marker provide final shipment evidence | 2026-09-05 |
| WORKFLOW-001 | Proportional glitch/checkpoint/release workflow shipped | PR #96; live no-store marker | Studio build 1201; firmware release build 1198 | 2026-08-09 |
| WORKFLOW-002 | Inferred Sprint, guided Bench, and explicit Prove system implemented | Seven mode contracts plus resumable Bench/Prove templates | Branch `codex/three-mode-workflow` | 2026-08-09 |
| WINDOWLESS-001–003 | Windowless/offline Studio implemented across public PWA, card-local Studio, firmware, project storage, encrypted handoff, and release tooling | Unit 1,364/1,364; tooling 8/8; firmware 4/4; Chromium offline 1/1; Pages staging; Vite/card/PlatformIO builds | Local commit on `codex/windowless-offline-studio` | 2026-08-10 |
| PROVE-2026-08-10 | Full proof run closed `INCOMPLETE`; live bytes/signature/build graph pass, mandatory exhaustive and physical gates do not | `docs/prove-sessions/2026-08-10-windowless-offline-studio.md` | Studio 1224; firmware 1223; card actual 1198 | 2026-08-10 |
| CONNECTION-001 | Exact USB card identity and installed/current firmware comparison; evidence-based LAN, incompatible-firmware, and USB-loader recovery | Unit 1,371/1,371; Chromium connection 23/23; install/update 6/6; production build | Local Sprint checkpoint | 2026-08-10 |
| CONNECTION-002 | Direct USB application-partition firmware identity read, with strict Lightweaver envelope validation and no settings reads | Real signed v1.1.1/v1.1.3 image contracts; focused 19/19; Chromium 7/7; production build | Local Sprint checkpoint; real-card read remains Bench evidence | 2026-08-10 |
| CONNECTION-003 | No-response state explains that cause is unknown, offers USB firmware check/update, and recommends update when direct semver evidence proves it | Focused 15/15; Chromium connection/install 30/30; production build | Local Sprint checkpoint | 2026-08-10 |
| UPDATE-001 | Preserving firmware updates implemented: old cards get one app-only USB bootstrap; capable cards get signed inactive-slot Wi-Fi updates with exact-card/project correlation, rollback, bounded resume, and separated factory recovery | Unit 1,392/1,392; Chromium 48/48; firmware contracts 4/4; release contracts 29/29; Vite and ESP32-S3 PlatformIO builds | Local Sprint checkpoint; physical preservation and power-loss behavior remain Bench evidence | 2026-08-10 |
| UPDATE-003 | First preserving Wi-Fi update now uses a positive exact-card authority, accepts the exact blank-project head, surfaces the card's structured refusal, and places a quiet right-aligned action beneath the build values | Focused unit 23/23; Chromium preserving/connection 34/34; production build; desktop visual inspection | Local Sprint checkpoint; exact-card update retry remains Bench evidence | 2026-08-10 |

## Update rules

1. The primary adds or changes an entry when work is assigned, integrated,
   blocked, visually observed, or proven.
2. Keep exactly one active owner per file boundary.
3. Move detailed logs into a dated session file and link it; do not grow this
   board into a transcript.
4. Every interrupted Bench or Prove session records one and only one next step.
5. Completed entries name behavior and evidence, not agent activity.


## 2026-09-05 update-to-playback checkpoint

- Branch `codex/update-to-playback`; source based on production Studio 1525.
- Integrated checkpoint: **2258/2258 unit tests and production build passed**.
- Browser: **104/104** across card workspace, install/update plan and preserving update; includes normal AP handoff, blank station setup, retained project/readback, interrupted flow, stale identity and wrong-card cases.
- Firmware: 26 relevant scripts plus actual Wi-Fi storage/parser native test passed; ESP32-S3 build passed. New native test also runs after PlatformIO in CI.
- Diagnostics: six CLI fixtures pass; actual card correctly diagnosed as needing project setup rather than reflashing.
- Actual local preview: paired card `lw-b0fe81f61b44`, footer **1524 ✓**, phase 2 Find and verify lights. No project/firmware/credential mutation.
- **Needs eyes / release Bench:** signed preserving update, saved-network continuity through power cycle, card-page visual check, project restore and two patterns/Stop on the physical lights. No release or flash in this Sprint.
- See [repair evidence](docs/plans/2026-09-05-update-to-playback-repair.md) and [Bench resumption](docs/bench-sessions/2026-09-05-lw-b0fe81f61b44-update-to-playback.md).

## 2026-09-05 visual counting Sprint

COUNT-RULER-001 done locally — compact port confirmation, two color checks,
then direct count entry with orange every 5, red every 10, white every 50.
The ruler repeats through extended ranges; correction, add-strip, resume and
restart pause remain available. Technical text is collapsed into Details.

Evidence: regression red witnessed; 2,260 unit tests, 20 Chromium discovery
cases, production build passed. Browser tests inspect actual outgoing marker
frames. Complete 2,048-pixel-per-port marker test covers output offsets and
255/260/500/1000/2000 boundaries. Desktop and phone screenshots inspected;
count, continue and Stop visible without scrolling. No release or hardware
flash performed. Local preview remains http://127.0.0.1:9212/#screen=discovery.

COUNT-RULER-VIS-001 needs-eyes — observe actual orange/red/white markers and
brightness on the physical strip; automated frame proof cannot verify the
physical hues. Resume: open Count your lights and choose the connected port.

COUNT-RULER-002 done locally — user corrected palette: dim yellow between
markers, orange every 5, red every 10, pink every 50. Supersedes white/50
in COUNT-RULER-001. Focused 25 unit tests and browser outgoing-frame +
desktop/phone flow passed. Physical hues remain needs-eyes; not deployed.

COUNT-RULER-003 done locally — intervening yellow now uses the same channel
intensity as the orange/red markers (3C3C00); removed dim wording. Existing
current limits unchanged. Focused 25 unit tests and outgoing-frame/browser
check pass; phone screen inspected. Not deployed.


SETUP-CONSOLIDATE-001 — local repair, 2026-09-05. Direction stays editable
in Layout; placement advances to phase 4 without a duplicate direction gate.
Open Patterns starts the guarded project install. Removed the separate repeated
LED-check wizard and duplicate count entry; retained final card confirmation.
Added explicit recovery for an unrelated unfinished card candidate.

Bench evidence: lw-b0fe81f61b44 at 192.168.18.70 accepted and booted the
41-LED candidate on GPIO18, GRB, Aurora at brightness115 and approximately
74FPS. No physical observation received within the90-second test; confirmed
automatic restoration of prior known-good discovery setup. Permanent install
and visual playback remain unproven. No firmware flash or deployment.
Resume: Open Patterns in local9212 preview, start the final light test, then
confirm only after Adrian observes the physical strip.
Verification: 2,261 unit tests and production build passed; three focused
browser cases passed (automatic install, unfinished-test recovery, unverified
valid wiring). Actual phase4 screen has one Open Patterns action.
Remaining presentation issue: during card wiring probation, Setup temporarily
shows phase1/Needs attention while the final confirmation controls remain
available. Physical confirmation and permanent installation remain pending.

SETUP-REVISIT-001 — local follow-up, 2026-09-05. All four phase headings
are selectable, including completed setup; viewing an earlier phase retains
evidence-derived progress and never resets the card. Actual preview clicks
1→2→3→4 verified connection options, recount/review, Layout, and final install.
Known exact-card wiring probation now stays on the final confirmation phase.
Expired tests reconcile card state and clear stale confirmation controls.
Physical confirmation remains pending: owner readiness question unanswered;
no new hardware activation, confirmation, flash or deployment in this batch.
Final browser proof: setup phase navigation suite7/7 passed; staged
confirmation→Patterns, expired-test retry, and exact revision acknowledgement
3/3 passed. Existing hardware-operation completion now triggers an exact-card
wiring status reread; test identity says Testing lights and suppresses false
Recover guidance. This resolves the prior probation presentation limitation.
Final integrated checkpoint: 2,262 unit tests and production build passed.

STEP4-HANDOFF-001 — follow-up to the actual blocked card route. Root causes:
Open Patterns stopped at a staged installation behind a second Start light
test action; repeated same-hash clicks did nothing. Final controls were below
the phase rather than inside it. Confirmed readiness also was not published
to the shared link before Patterns could issue its first command.
Repair keeps a stable installation control in phase4 across phase review,
auto-activates each exact staged candidate once for explicit Patterns intent,
and publishes verified readiness before navigation. Bench record:
docs/bench-sessions/2026-09-05-step-four-to-patterns.md.
Verification: final2,262unit tests, production build,8install-flow browser
cases and7setup-ladder cases passed. Immediate pattern command and actual
expired-test Retry through new activation are covered. Local only.
Live repaired OpenPatterns automatically activated41LEDs and put final
confirmation inphase4. Timeout returned an actionableRetry. A real overlapping
operation refresh race was then corrected; overlap+expiry regressions2/2pass.
Visual confirmation is still pending; no permanent install or live pattern
change is claimed. Browser now offersRetry when the owner is ready.


STEP4-PLAYBACK-002 — 2026-09-05, supersedes the pending confirmation above.
Actual final confirmation failed because two background adoption paths could
replace the project while its candidate was testing; one also checked a
nonexistent live lifecycle dirty field. Guarded both paths and use live
lifecycle validation around async installation writes/readbacks.
User already reported the41-LED light test looked correct; carried that exact
confirmation through activation c199aa70f2ad0308. Card now known-good,41LEDs
onGPIO18, playback-ready with no probation. No new visual observation invented.
Patterns polling had silently canceled pending clicks. Same-card evidence
refreshes now preserve the send; real authority changes still invalidate it.
Removed redundant local-card toggle and made playback status acknowledgement-
based. Actual browser Rainbow→Ocean clicks matched independent card status
readbacks (brightness115,26FPS); actual screen inspected.
Resume: click patterns on local9212. No install repeat is required for playback.
Bench detail: docs/bench-sessions/2026-09-05-step-four-to-patterns.md.
Verification:9/9 install-flow browser tests,4/4 focused Patterns tests,
22 focused adoption/resume Node tests, final2,262 unit tests and production
build passed. Local repair only; not deployed.

SHIP-SETUP-003 — release integration2026-09-05. Fixed persistent count feedback,
normalized restored-project binding, interrupted USB-install recovery, coarse
touch targets, and exact old-bridge update guidance. Reconciled retired wizard
regressions with consolidated setup; physical command, rollback and lock
coverage remains in dedicated suites. Initial full release browser run had331
passes before obsolete wizard failures were stopped. Frozen affected/remaining
run passed268/269; last quiet-preview fixture corrected and focused green.
Final2,262 unit tests, production build, Pages staging and artifact verification
passed. Binary freshness awaits protected main signer (expected firmware-source
changes; no local signed artifacts or card flash). PR216 release gates pending.

## 2026-09-06 unified card journey — B0–B1 checkpoint

FLOW-B0 done — baseline `aba1e6f5` (main `2747224f` + handoff docs) in the
isolated worktree branch `claude/lightweaver-audit-refinement-9a5034`. Delta
since the audit snapshot `0af4b750` touched no Studio or firmware source;
`codex/update-to-playback` is already in main (#216). Live Studio is build 1551
against local main count 1560. Full record and the blueprint's H1–H8 holes:
[plan](docs/plans/2026-09-05-unified-card-journey.md) §B0.

FLOW-B1 done locally, commit `f3b760ae` — one shared journey decision. New
`cardJourneyEvidence` store (card id + boot id keyed, single-flight, stale on
hardware-operation end), `setupJourneyInputs.assembleSetupJourney` as the only
evidence→journey mapping, `useSetupJourney` hook. Card Home, the Patterns/
Playlist chip and the shell's task router now decide from the same inputs;
Setup publishes its read so the card is read once. `resumeDestination` is
consumed through `cardReturnIntent` (Setup's completion button returns the
owner to the screen they left, one-use, never automatic). Simulator gained the
firmware's wiring-test lifecycle. Evidence: unit 2282/2282 (20 new, red
witnessed on the active-light-test agreement case); Chromium focused 244/0
unexpected/5 skipped; production build. Screens not yet inspected; no
hardware, flash or deploy.

FLOW-B5 done locally — `tests/journey-continuity.spec.ts` (J02, J02-negative,
J05, J08 ×2, J13) on one simulated card per test, now in `ci:browser-smoke`;
`docs/journeys/acceptance-ledger.md` maps J01–J14 to actual test titles with
per-row status. The suite surfaced three real defects, fixed in `f28d4999`
and scoped in `d4c404a8`: duplicate `/api/control` after a lost reply (read
the card back before any resend; transport failures only), silent replacement
of open work on first card read, and a double tap sending twice.
Checkpoint at `d4c404a8`: unit 2285/2285; Chromium batches 244/0, 259/0,
115+27/0 after the fix, windowless 1/1; production build. Real-card screens
(desktop + phone, read-only, card 1524) agree. Not deployed; no flash.

FLOW-PLAN done — `docs/plans/2026-09-06-unified-card-journey-execution.md`:
ticketed sequel for low-cost models (phases A–E, rules, brief template, B6
separate). Remaining tickets: J01 continuous test, playlist stub → simulator,
full-field read-back, update return-intent, optional-update copy, persistence
and version-skew cases, diagnostic trail, callback cleanup, doc reconciliation,
and the four Bench observations.

## 2026-09-06 autonomous fix run (director: Fable; fixers: Sonnet, Opus only for F2)

Executing docs/plans/2026-09-06-unified-card-journey-execution.md without
Adrian present. Merges land on this branch only; no push, deploy, flash.

Merged so far (all verified by the director's own runs, unit 2289/2289):
- B2 `a2d985b7` — optional-update banner copy is truthful (new pure
  `readyBannerFirmwareCopy`), regression in setup-adopt-card-project.
- B1 `f49c5ffe` — a finished preserving update returns the owner to the
  screen it interrupted (`preserving-update-continue`), regression in
  preserving-firmware-update.
- A3 `c364d777` — `tests/journey-edits.spec.ts` J06/J07 green 6/6 (repeat 3);
  simulator gained `/api/wiring/candidate`.
- A1 `4683cd55` — `tests/journey-j01.spec.ts` `[J01-partial]` 3/3; simulator
  gained beacon port + frame stream. **Found a real defect:** discovery
  passes `{ map }` while `discoveryCommit.js:142` reads `channelMap`, so a
  real discovery never records colour order and Setup can never leave
  "find lights" → ticket F1 (in progress).
- A4 `31355f49` — `tests/journey-ownership.spec.ts`: card swap green 3/3;
  **two-tabs red 3/3 deterministically**: same-wiring pushes from two tabs
  both write `/api/config` with no owner → ticket F2 (in progress, Opus).

In progress: F1 (fix-f1), F2 (fix-f2), C3 diagnostic trail (fix-c3).
Queued: C1 storage limits, A5 playlist stub → simulator, A6 full-field
read-back, C2 version skew, D1 callback cleanup, D2 doc reconciliation.
Physical rows (Phase E) stay pending until Adrian is at the bench.

Progress (same run, later): merged C3 `dc9dc0b3` diagnostic trail; F2
`263a6db0` cross-tab write lease (`cardWriteLease.js`, conflict id
`card-write-owner-conflict`, wiring-test button ids); C1 `661dc08b` quota-
limited saves surfaced + `projectCopyLabel`; C1b `80969642` + C1c `94328f22`
reconstructed card copies labelled "Card copy (partial — no artwork)" end to
end; C2 `82c277f6` freshness prompt deferred during hardware operations,
skew classifier confirmed correct, offline saved-project entry covered; D1
`7ba6599c` two prop callbacks retired (`onLoadOfferChange` kept, justified);
D2 `2a967491` docs reconciled; A5 `914e5337` playlist suite now runs on the
simulator and **found a real defect**: after a recovery reboot the live-
preview transport keeps a stale boot authority and reports "did not answer
in time" → ticket F3 (Opus, in progress). A6 full-field read-back in
progress. Journey specs (continuity, edits, ownership, J01) now run in
`ci:browser-smoke`. Unit 2348/2348 at `ba158c0b`.

Closing: F3 `46e4774f` (card-restarted named, one bounded transport
re-acquire) and A6 `084fd4b3` (full-field read-back, `journey-readback` in
the smoke lane) merged; all fifteen tickets plus five follow-up fixes landed
at `faf55185`. Unit 2361/2361; production build. Six follow-ups recorded
in the execution plan Phase F. Nothing pushed, deployed or flashed; Phase E
physical rows stay pending for Adrian.

Phase F (2026-09-07): F4 `e1ce1d15` J01 end to end (13 clicks); F5+F6
`5bb7b341` redundant-install gate + leased wiring confirm; F7 `6a92e8ff`;
F8 `8e17126a` bare URL routes a returning owner to the overview; F9
`89f1eacb` one transport vocabulary. Checkpoint: 30 suites 458/5/3 with the
three re-seeded fixtures green 126/0 afterwards; unit 2369/2369; build.
Remaining: Phase E bench observations; B6 shipment on instruction.
Final checkpoint at `faf55185`: 30 browser suites 451 expected / 5 skipped /
6 unexpected, all six green in isolation (five were the build number moving
under a mid-run docs commit, one the known contention case); windowless 2/0;
unit 2361/2361; build. Fixer worktrees `fix-*` under `.claude/worktrees` are
merged and safe to remove.

## 2026-09-07 ship status — MERGED, NOT DEPLOYED

PR #224 merged as `7126e7e1` (main commit count 1620 = the Studio build
number once it deploys). The post-merge Tests run (34068720822) failed in
`classify` with GitHub's annotation "The job was not started because recent
account payments have failed or your spending limit needs to be increased",
the same wall the previous three main pushes hit, so Deploy site is skipped
and led.mandalacodes.com still serves build 1551. Unblock: fix Billing &
plans on the GitHub account, then rerun the Tests workflow for `7126e7e1`;
the real deploy follows automatically. Superseded PR #223 closed; branches
swept (restore file `.claude/worktrees/restore-branches-2026-09-07.txt`).
Phase E bench observations remain pending.

## 2026-09-07 Phase E bench run (real card lw-b0fe81f61b44)

E1 patterns A/B/Stop passed. E2 power-cycle reconnect passed. E3 preserving
update 1524 → 1548 passed on the card (slot app1, everything kept) but Studio
stayed "Not connected" until the owner re-paired → F13 in progress; F11
(install screen waits for the link) and F12 (grant probe truthful) fixed and
merged (#227, main `7bcfec2a`, count 1626). E4 could not be run as written:
a LED-count change is a plain save-and-reboot on the firmware, and Studio
called that write "Push failed" with a Retry → F14 open (Studio read-back
after a config restart + simulator mirrors the firmware rule). Card now holds
42 px on a 41-LED strip (harmless; set 41 once F14 lands). Deploy still
blocked by GitHub Actions billing; live is build 1551. Plan Phase G has the
tickets and the corrected E4 script (rewire, not a count).

Closed the same night: F13 merged (#229, an updated card reconnects without
re-pairing) and F14 merged (#230, a count save that restarts the card is
verified by read-back, never "Push failed"). main `fb366c2f`, count 1634;
unit 2384/2384. Open: F15 (pre-existing playlist-footer chip label, fails on
main, outside the PR lane) and the E4 re-run with a rewire. Deploy still
blocked by GitHub Actions billing; live is build 1551.

Connected editor final local commits:52718052 +013bc63e; latter fixes sticky
parent summary on desktop/phone. Final browser7/7, header clearance asserted.

Public-worker candidate2fe3dbae integrated locally as5854cc34. Fresh start paths,
count/split guidance, card-page recovery and JSON browser-save readback fixed.
Worker proof:9browser,42storage,2,547unit+build. Public still Studio1913/firmware1912.
Not worker-ready yet: actual online artwork/project access unresolved; user asked
for project/artwork list and worker sign-in emails. Same task Sol/medium tracing
existing library tenant/sharing semantics read-only before any new access design.
No deployment. Resume: integrate access findings + user project/identity inputs,
then prepare exact release candidate; do not call local fixes self-contained live.

Public access followup: native worker role sees/edits all official projects;
scoped assignments use customer accounts/drafts. Native login followed by library
fetch can hit Cloudflare Access redirect with no visible handoff despite existing
signIn action. Same task Sol/medium authorized bounded UI handoff fix + targeted
regression; preserve both auth gates/no role/policy/account changes. User project
and identity inputs still pending for actual file-free assigned-work proof.

Secure-library handoff60ec9b07 integrated as664c1c28. Explicit Access-required
action preserves native identity, flushes recovery autosave, uses existing safe
return navigation; no automatic redirect loop, ordinary503 stays retry. Worker
proof:36cloud-client units,5focused browser, final2,548unit+build. No account,
policy/private-asset or hardware mutations; still not deployed. Actual projects/
worker identities pending user input. Root branch preserves integrated candidate.

## 2026-09-22 Pattern Lab / Show integration research

Manager playbook v6; Sprint discovery requested, no implementation/release/card
mutation authorized by this research brief. Outcome: source-grounded operator
workflow, current delivery/editing gaps, and recommended integrated product slice.
Primary owns synthesis and board. Independent dispatches (available catalog
checked against collaboration tool):
- Lab authoring/handoff audit | gpt-5.6-sol / medium | bounded source tracing across
  existing UI/helpers | cited current paths and editing/persistence gaps | return
  uncertain cross-runtime semantics to primary.
- Show/card playback audit | gpt-5.6-sol / high | interacting export/runtime and
  persistence contracts | cited actual standalone capabilities and limits | return
  architecture decisions to primary.
Cost unknown. Resumption: integrate research into one operator-focused brief.

Primary evidence:50/50 focused Node tests;12/12 Chromium native-journey and
look-roundtrip cases, including4096 pixels, passed. Actual Show Modes/Voices UI
and rendered Lab fixture inspected. Found separate Show browser persistence with
ambiguous global Save to card; native journeys supported despite stale docs;
LWSEQ bake hard limit1024 source pixels prevents universal4096-pixel fallback.
Recommendation recorded in docs/plans/2026-09-22-pattern-lab-show-integration.md:
finish one named native scene's create/install/reboot/edit/update lifecycle;
portable Show authoring next; shared renderer contract and recorded delivery
separately scoped. No product source edits, deployment, flash or physical output
commands. Physical playback/parity/SD proof remains unperformed. Resumption:
select first scene lifecycle implementation from the brief; default assumption
is standalone installation pending owner's workflow preference. Cost unknown.
Worker source audits complete in sibling2026-09-22 Lab and Show/card research
files. Accepted after primary source checks:Show has no Lab picker/handoff;
normal installer ignores baked sequenceAssets; native looks need Playlist
inclusion; SD package is one-look and takes boot precedence over flash. Source
fidelity gap:Lab Movement changes preview geometry but ordinary native handoff
omits it; reproduce/repair or capability-gate before claiming exact preview.
Worker also reports34 focused tests and two firmware contracts passed; these
are supplemental, separate from primary50+12 counts. No physical proof inferred.

2026-09-22 owner design correction:novice usability must be communicated by
button hierarchy,title bars,location and continuous transitions,not long copy.
Added authoritative design requirements to the integration brief. Next design
artifact is one connected first-use scene journey,including phone and failure
states; no mandatory Playlist detour for installing one scene. Acceptance
requires unprompted novice task completion,not merely automated click success.

Owner scope clarification:creative object includes multi-step pattern/color
expression AND Layout-linked multi-strip/section/group targeting. Added where/
when/what interaction contract and three-section/mandala examples to brief.
Stable Layout identities; simultaneous per-area behavior distinct from time
steps; continuous-across-selection versus repeated-per-section explicit.
Runtime support remains to be scoped/proven; this records design requirements.

## 2026-09-22 managed implementation launch

Owner requests separate tasks with appropriate model/effort. One manager remains
in this task (01a0c8ad-20b4-76f2-a866-b218f5ff7e46). Stage1 delivers a clickable
novice journey plus integration contracts before shared production edits.
Authoritative direction:docs/plans/2026-09-22-pattern-lab-show-integration.md.
Dispatch choices (host catalog inspected):
- Connected expression editor prototype | gpt-5.6-sol / high | interacting
  spatial/temporal controls and novice UX | working desktop/phone prototype,
  actual screen evidence | return unresolved shared interaction decisions.
- Layout targeting adapter | gpt-5.6-terra / medium | bounded existing identity
  mapping, pure module and fixtures | split-strip/mandala/change tests | return
  ambiguous identity semantics; no speculative migrations.
- Playback delivery contract | gpt-5.6-sol / high | firmware/persistence boundary
  needs careful feasibility decisions | concrete supported matrix and exact
  smallest implementation contract from existing research | return protocol or
  backend expansion decisions; no firmware edits in this stage.
Separate task worktrees; no overlapping file ownership. App prototype owns only
prototype directory, adapter only new pure targeting module/tests, contract only
its plan file. Only primary edits this board, settles contracts and integrates.
New tasks bootstrap without substantive work, then receive explicit model/effort
via follow-up before assignment; creation API uses default model by contract.
Next stage:manager reconciles evidence, then dispatches production integration;
no deploy, firmware flash, exhaustive Prove or new backend architecture implied.
Cost unknown. Workers report completion back to manager task for continuation.

Dispatch state:Layout targeting bridge01a0c8c1-29d6-7e63-ace7-92cced55d8e6
runs Terra/medium in a59c; scene playback contract
01a0c8c1-29d5-7861-8f89-972ba2eb2b94 runs Sol/high in bcf5. Model/effort
verified from local runtime state after explicit follow-up. Both active by
wait_threads snapshot; instructed to report completion to manager task.
Prototype creation remains client-new-thread:9260027e-9fcf-497c-8dc5-bb36a6803836,
worktree6e8d exists but no runnable task ID yet. Do not duplicate. Intended
Sol/high assignment saved with other exact briefs in
 docs/plans/2026-09-22-expression-worker-briefs.json.
Resumption:resolve prototype task setup, send saved assignment with explicit
Sol/high, then inspect returned adapter/runtime evidence for integration.

Adapter review found a real missing-coverage defect:compileWiring can succeed
for source range0..1 of a3-pixel strip; continuous selection returned ok:true
with source3/physical2. Return bounded regression/fix to Terra before integration.
Prototype setup recovery:original pending task never obtained a runnable ID or
substantive brief. Reuse its6e8d checkout via projectless task
01a0c8c8-d081-7463-8ec7-582e36b29b30; Sol/high per existing selection. Do not
start work in original placeholder if it later materializes. No duplicate
worktree or product implementation was started.

Targeting adapter accepted/integrated as7c7af17c+4bbf92bd after partial-route
regression correction. Primary rerun25/25 focused tests green. Prototype task
instructed to consume same adapter via54f8c452+ffcf2da, not duplicate semantics.
Continuous requires exact selected-source coverage; repeated groups remain one
explicit domain. No production editor consumer or hardware change yet.

Playback contract6d9e45c2 reviewed but not yet integrated. Returned bounded
reconciliation:reuse accepted target IDs/adapter; separate current child-strip
sectionFamilies from legacy PatchBoard subranges; missing references preserve
editable source and block compile only; verify dwell/transition clock semantics;
prefer existing identity/readback before proposing new firmware hash fields.
P0 remains pure compiler/resolution,not shared schema/wiring/firmware rewrite.
Prototype informed of real transition limitation; creative prototype remains
rich and explicitly simulated. Sol/high contract correction bounded10min.

Playback contract62b9530f accepted after reconciliation; integrated locally.
P0 execution dispatch:scene source resolver/native compiler | gpt-5.6-sol /
medium | settled contract, bounded pure modules and deterministic fixture tests |
independent field inheritance + honest eligibility +4096 native fixture |
return semantic ambiguity or existing-packager incompatibility to manager.
Reuse playback task; own only new sceneExpression{,Native}.js and their tests,
plus compiler result doc. Existing targeting adapter stays unchanged. No shared
schema, UI, wiring, firmware, deployment or card mutation. Prototype remains
independent; manager integrates once both deliverables are ready. Cost unknown.

Prototypeb82543f reviewed:desktop+phone screenshots and source. Not accepted
for integration yet. Concrete issues:applyToSelection collapses mixed pattern/
palette state from first member on unrelated field edits; playbackAt counts
transition duration but renderColors never blends/implements transition; phone
steps are below entire long inspector; selectTarget only single area so explicit
multiple-member repeat selection cannot be exercised. Return bounded fixes to
same worker Sol/medium with behavior tests and one desktop/phone correction pass.
No generic polish loop. Prototype remains isolated and hardware simulated.

Prototype correction1bf6c15 accepted and integrated with originalb82543f0 as
19e5d96b+6616ca1a. Primary inspected corrected desktop/phone screens and reran
31/31 prototype+targeting+wiring tests. Independent field edits preserve mixed
patterns/palettes; real preview blending; touch multi-selection; phone timeline
immediately below canvas. This is an isolated prototype, not production/card
integration; hardware remains explicitly simulated.

Compiler4d4a8047 primary review reproduced two blockers:3-source/2-physical
partial route returns compile ok; JSON __proto__ assignment mutates Object
prototype through dotted-path setter. Same Sol/medium worker owns bounded
correction with exact-once wiring coverage and safe segmented field paths;
regressions must include duplicate coverage, dangerous/dotted extension keys,
normal nested inheritance and no prototype mutation. Also tighten native
movement field fidelity. No escalation/model change or architecture expansion.
Resumption:accept compiler correction, integrate only its new modules/tests,
then dispatch production source/editor/card handoff using shared contract.
No push, deployment, flash, or physical playback proof. Cost unknown.

Compiler correction6e664940 accepted/integrated with4d4a8047 as09766494+
1e77abcd. Manager checked safe own-property segment writes and exact coverage
validation. Integrated checkpoint passed2,589/2,589 unit tests and production
build (log /tmp/lightweaver-expression-checkpoint.log). Prototype regressions31/31
passed separately. Prior focused card/firmware contracts passed at worker; no
firmware changes. Native cut-only support remains distinct from rich preview.

P1 connected authoring dispatch decisions:save editable scenes additively in
project.expressionScenes={version:1,activeSceneId:null,scenes:[]}; no project
major-version change, firmware or backend migration. Canonical entries use
normalizeSceneExpression. Missing Layout refs remain source; invalid/future
scene data must be preserved or explicitly rejected,never silently dropped.
- Project scene persistence | Sol/medium | established envelope/context patterns
  with bounded new collection contract | save/reopen/hash/old-project regression
  and source authority tests | return any existing-repository incompatibility.
  Own projectModel.js,ProjectContext.jsx,new sceneExpressionProject helpers/tests.
- Production scene editor | Sol/medium | accepted prototype and canonical source
  fix the interaction contract | real Layout create/edit/reorder/save/reopen on
  desktop/phone, independent pattern/color tests | return unsupported preview
  semantics rather than approximate silently. Own scene-expression components,
  PatternLabScreen,v3 app/entry surfaces and focused browser spec; no overlap
  with persistence worker. Existing tasks reused; no extra director.
Both start clean branches from integrated1e77abcd in their existing worktrees.
Common context API expressionScenes,setExpressionScenes. UI consumes defaults
when unavailable; finish integration after persistence lands. Save uses existing
guarded project-save action,with truthful outcome; autosave is recovery only.
Card installation is next bounded integration after connected source works;
no pretend On card state, no real card networking, no deployment. Cost unknown.

P1 source persistencecacdc032 accepted/integrated as9752a2bb. Primary reviewed
projectModel and Provider apply/serialize/dirty paths and reran98/98 focused
source/model/repository/storage/lifecycle tests. Future/malformed JSON-safe
collections remain opaque and hashed; inspector explicitly marks noneditable;
updates reject instead of discarding data. Missing Layout refs remain editable.
UI worker received exact commit plus Provider functional-update/project-switch
browser cases (still required; helper tests are not Provider browser proof).
Worker dependency build block is local to its empty dependency target; manager
node_modules is populated and earlier checkpoint passed. No package changes.
Resumption:integrate UI worker's real-project scene journey, verify provider
switch/save/reload on actual screen, then bind selected playback through exact
source+runtime installation authority without making UI selection an install.

Production editore2c7dd96 not yet accepted. Primary source/screens review found
native preview huePalette invents HSL colors and omits modifiers; Play never
advances steps; canonical assignments:[] crashes; unsupported status claims
Saved prematurely; palette inputs misrepresent HSL values and truncate >3;
fixtures duplicate identical circle geometry without valid wiring; no saved
scene picker/New action. Returned same worker Sol/medium for one bounded
correction using existing patternPiecePreview/previewColorModifiers and real
step clock. Require valid wiring/native success, distinct3-section/mandala
geometry, sparse-source reopen and desktop timeline visible at1280x720.
No integration of this UI commit until behavior evidence meets original scope.

UIe2c7dd96+679cac0c integrated as07e1dcf6+85141717 after source and actual
screen review; primary39/39 focused tests pass. Screens now distinct3-section
and mandala, native compile success, desktop timeline visible. Worker8/8
browser cases+build pass. Remaining bounded source-edge corrections:once-mode
clock currently repeats; unavailable transition/continuous/movement source must
not silently animate as native cuts/repeats; inherited controls must resolve the
selected area's state rather than always first strip. Same UI owner completes
these before final integrated checkpoint. No hardware proof claimed.

Next independent delivery helper:Sol/medium, same playback/source task. Own
new sceneExpressionDelivery.js+tests only. Manager contract:editing selection
activeSceneId never implies playback. Optional expressionScenes.playbackSceneId
records explicit intended card program; absent/null retains ordinary controller
behavior. Existing normalizer preserves this additive field, no schema major or
firmware changes. Prepare immutable source snapshot+envelope+native program from
one selected scene; legacy saved looks remain in editable source, card program
is explicitly the selected scene's steps (replacement preview required in UI).
Use existing source hash,project revision/fingerprint and exact-card runtime+
look/zone readiness evidence. Require owner pairing/known-good wiring/current
install gate; source failure must prevent runtime mutation. Source-success/runtime
failure stays saved-not-installed; lost reply must reconcile actual readback.
Callbacks/injected operations for bounded tests; no new network client or live
card action. UI consumes helper only after manager integration; same UI worker
retains sole app.jsx ownership. Return identity/gate gap before architecture
expansion. Cost unknown.

Source-edge232dee76 integrated asc5d31af1;primary35units pass. Root browser
suite8/9 pass; final mandala fixture missing Petal ring after live-localStorage
seed/reload. Same UI worker diagnoses fixture/autosave race without weakening
real target assertions (root log /tmp/lightweaver-expression-lifecycle.log).

Final pre-delivery semantic check found repeat-instance gap:adapter explicitly
makes group/all/family one domain, but native/preview flattened pattern to each
member strip. Playback worker owns bounded compiler rejection+paired tests;UI
worker owns matching preview gate and explicit Repeat per section action to
expand stable leaf IDs only by user intent. Color-only grouped field patches
remain allowed; new native scene uses per-strip defaults. No adapter/schema or
firmware reinterpretation. Avoid claiming group-wide motion when rendering
independent copies. Also tighten preview movement params object check.

Group repeat compiler gatebf3e99d2 accepted/integrated;primary8/8 native tests
pass. Explicit leaf repeat accepts, multi-strip group pattern rejects, grouped
color-only patch accepts. UI worker received exact commit for its explicit
Repeat per section action and acceptance fixture. Delivery helper continues
independently in same playback task; no extra model/effort escalation.

UI group correction897f2478 integrated as5987b779;primary38/38 focused tests
pass. Mandala fixture failure diagnosed as live autosave overwriting direct
localStorage seeding; staged sessionStorage+before-boot init removes that race.
Integrated browser suite and authoring checkpoint now running (logs
/tmp/lightweaver-expression-lifecycle-final.log and
/tmp/lightweaver-expression-authoring-checkpoint.log).

Deliveryb7945467 returned for bounded authority fixes before integration:
no hardcoded ready access for foreign project; fresh exact preflight at run
before writes; validate full source envelope canonical hash; recheck source after
runtime verification; freeze runtime payload nested data. Same Sol/medium worker
adds adversarial tests for each, no protocol/firmware change. Root remains sole
integrator. UI install binding starts only after accepted helper returns.

Integrated authoring checkpoint complete at38ab49e4:2,596/2,596 library/unit
checks and production build passed;9/9 expression lifecycle browser tests
passed, including final real divided/mandala fixture. Logs above. No mutation
requests to card hosts occurred in suite. Source-edge helper38pass separate.
No further authoring polish needed before delivery integration. Resumption:
accept delivery authority correction, give exact API to sole UI owner for
Put scene on card + generic-save routing, then focused integrated delivery
journey with hardware fully mocked. No deploy/flash/physical playback proof.

Deliveryb7945467+83862d44 accepted/integrated as5c221a78+975ec591. Primary
64/64 focused integration tests pass. Verified actual firmware wiring-status
includes cardId/buildId (main.cpp runtimeWiringSafetyStatus), not invented proof.
Fresh access/identity/wiring preflight, full envelope validation, post-runtime
source re-read, frozen payload now enforced. UI integration next.

Final connected install assignment:existing UI task Sol/high, bounded to exact
source/runtime/React lifecycle glue where mistaken success could mislabel a
card; no new director. Own existing UI files and new browser integration test;
helper unchanged unless manager approves a demonstrated contract gap. Acceptance:
mocked card source-first path, pair/access failures no writes, unsupported scene
no writes, source or readback failure no false success, editing-during-install
preserves newer draft, correct generic Save to card with playbackSceneId, reload
unverified until fresh exact evidence. Return helper/transport mismatch before
bypassing evidence;20-minute convergence report; revert to medium for routine
correction. No deployment, real card calls, firmware changes or exhaustive Prove.

2026-09-22 owner reaffirmed end-to-end manager responsibility:continue all agreed
parts and bring every required owner question/physical observation back to this
manager task. Do not redirect owner to workers. Current install UI task active;
completion callback is the continuation mechanism (no unattended timer claimed).
Remaining outcome ledger beyond accepted authoring checkpoint:
- Connect/verify Put scene on card and generic updates with exact source/runtime.
- Reopen source from card in a second browser; simulated proof then real Bench.
- Try on lights remains an explicit separate, reversible rehearsal requirement;
  current production editor has no live action yet. Do not call install proof
  rehearsal proof or silently drop this from the journey.
- Show currently links to scene authoring; shared scene performance/picker is
  not implemented. Rich transitions, continuous group motion and recorded4096
  delivery remain unsupported; native cuts are the first slice, not full scope.
- Actual novice observation and physical playback/closed-browser/power-cycle
  proof require owner participation after concrete software candidate is ready.
- Firmware/SD/recorded expansion needs a concrete scoped proposal before action;
  current work does not authorize live hardware writes or deployment.
Manager continues independent implementation/verification and consolidates any
required decision here with recommendation and evidence.

Install UI1c748e28 reviewed, correction pending before integration. Core existing
transport binding verified in source. Concrete edge gaps returned same worker
Sol/medium:pristine New scene not in context before direct install;local On card
uses scene JSON only and ignores full-project/target evidence and concurrent
non-scene edits. Require context-flush before save/install and exact receipt
invalidation on layout/project/card change, retain earlier snapshot separately.
Test pristine create/install,non-scene edits during/after install,card switch,
plus actual installed/blocked desktop/phone screens. No generic scope growth.

Independent rehearsal prerequisite dispatch:reuse Layout task Terra/medium for
pure preview-frame->physical-output mapper. Own new sceneExpressionFrame.js and
tests only, no UI/network/session mutation. Match rendered pixel source refs to
compiled wiring exact order; reject missing/duplicate/out-of-range refs rather
than output truncated/misaddressed frame. Accept reversed/split/discontiguous
routes and mandala groups; source geometry never defines physical order. This
can finish independently of active install-UI corrections and makes subsequent
Try on lights integration concrete without overlapping files. Escalate unknown
frame authority/shape to manager. No actual LED commands. Cost unknown.

Rehearsal mapperf601f2b2 integrated as178911a8;primary28/28 focused tests pass.
Verified renderer callback provides smoothed whole-byte RGB (motionSmoothing
clampByte), mapped via exact segment stripId/sourceLed metadata to compiled
physical addresses. No frame is sent yet. Git worktree index required sandbox
escalation outside cwd; auto-review approved cherry-pick. Next:connect mapper to
existing reversible preview session after install UI correction settles.

Install UI1c748e28+53efd410 integrated as09aa23a2+ad4ca6bc. Primary55/55
expression/model/frame/delivery checks pass; worker19/19 browser+build passed.
Actual installed desktop inspected. One coherence gap visible:editor/topbar On
card but footer Save to card; same UI owner must prove/fix global indicator
against full source fingerprint before final acceptance (not ignore screenshot).

Next end-to-end workstream:Try on lights | same UI task Sol/medium | existing
renderer, exact frame mapper and transport session permit bounded integration |
explicit start/stop, verified identity/mapping, no source/config writes, restore
prior playback, no installed-state promotion, desktop/phone browser proof |
return transport/restoration contract gap before firmware change. Own only
scene-expression UI/helpers/new focused tests and minimal app props. Use exact
mapper178911a8, existing cardFrameStream/preview session with mandatory known
snapshot; prevent install/stream races and stale restore into another owner/card.
Stop/unmount/navigation/error tests; no real hardware. Final manager checkpoint
follows coherent connected journey, then real Bench/novice observation here.

Rehearsal7e3dec21 source review found physical preflight gap before acceptance:
ready card + same project ID does not prove draft Layout matches installed
wiring. Returned same UI worker Sol/medium for strict installed output/mapping
identity check using existing config/wiring authorities; mismatched count/pin/
reversal routes must emit zero frames and direct to install Layout first.
Unchanged topology with pattern-only edits remains usable. No automatic config
sync during rehearsal, no firmware fields. Worker17browser+12units+build evidence
retained but cannot prove this newly identified case. No real card commands.

Independent Show handoff dispatch:existing playback task Sol/medium, own
lw-show.jsx,new v3/ShowSceneLibrary.jsx/style and separate browser spec only.
Expose saved project expressionScenes as actual selectable named scenes in Show,
open existing shared SceneExpressionEditor with same source and supplied shell
actions (no duplicate editor/store). Preserve existing sound-reactive Show and
stop its own live stream before handing ownership to scene rehearsal. No sound
engine rewrite/audio-scene composition implied. Tests source identity/edit-return
continuity and no unsolicited hardware writes; return callback/ownership gap.
Main UI worker retains Lab/app/session edits; no overlapping source files.

Rehearsal topology82e54eff adds output/pin/count/direction checks but cannot
prove source mapping from run IDs alone (same ID/count can repoint source).
Manager fixed final authority contract:read validated exact-card editable
envelope,bound to installed status.projectFingerprint/contentHash;compile saved
Layout and compare ordered source keys to draft plus hardware topology. Allow
pattern-only draft edits. Missing/legacy source,unbound/newer source or source
mapping mismatch refuses rehearsal with install-first guidance. Same worker
Sol/medium owns correction;no invented firmware map/protocol. Tests include same
run ID/count/direction with changed strip/range. No real card writes.

Rehearsal7e3dec21+82e54eff+edbfd379 integrated as6a0b9c1a+74d329db+5dd9649b.
Primary72/72 focused expression tests pass (log
/tmp/lightweaver-expression-rehearsal-integrated.log). Installed-source envelope
validated and hash-bound to runtime before comparing compiled physical source
map; owner capability required, no automatic configuration change. Worker21
focused units/build pass; browser22/23 initially with brittle storage assertion
corrected and failing case rerun green. Final integrated browser checkpoint
awaits Show handoff and navigation guard. Show service403 recovered through same
worker; no work discarded. Browser slot now Show's; app owner coordinating
Show-host preview retention plus editor-close cleanup. No real card writes.

Showfd11317a integrated as3ccdc5d7 after Shell ownership guards774c60e3+ced9c615
(as002d82c7+5c10cebc). Shared collection/selection/save/edit continuity verified
by worker3 browser scenarios; primary reviewed source and both actual screens.
Screens reveal inherited Lab breadcrumb/Back label in Show plus clipped header
actions; returned bounded shared editor fix to UI owner, wrapper props to Show
owner. Existing3 scenarios do not exercise active rehearsal exit: requested
mocked success/failure restoration browser regression before acceptance. No
additional features dispatched. Final checkpoint waits only these concrete
corrections; then Bench/novice observations remain explicitly unperformed.

Final coherent expression batch complete locally: Show host props/test54852e90
integrated26393580, shared headerbcc03e03 integrated7dbb467d, mobile7838e017
integratedf66d873a. Primary inspected corrected desktop/phone screens. Checkpoint
2613units+72focused+build passed; browser37/38 then obsolete-entry test-only
correctiona4aedcaf integrated52ad00e0 and1/1 rerun passed. All38 scenarios have
passing evidence. No remaining active implementation assignments for this batch.
Bench/novice proof unperformed; not pushed, merged, deployed, or shipped.

2026-09-23 autonomous release authorized by Adrian: continue until launched;
no further routine approval needed. PR313 https://github.com/theyemingzhu/LED-Programming/pull/313
Current main integrated cleanly. Prototype moved out of public assets; expression
tests added to normal release suite. Operator guide added; advanced guide retained.
Release core/cloud/mapper/staging/freshness pass;2639unit tests pass. New scene38,
legacyShow11, recovery3, critical6, cloud73 browser cases passed. Existing notice
index-comparison race corrected/tested8pass; Layout unmocked-card fixture fixed6pass;
wiring lock fixture corrected4pass. Broad browser chunks116/116 and126/127
(the latter's known wiring fixture now corrected). Mobile33/41: eight failures
in private Lab naming/drawer/stateful interaction assigned original UI owner.
No merge/deploy claim yet. Hosted exhaustive runs stopped after new known
failures emerged, rerun once coherent corrections ready. Primary sole integrator.

Phone release correctionaeb1f534 integrated8ecd23a0: Edit/Evolve preserve compact
nonmodal controls, opening saved draft lands on Edit, Choose/Add to Patterns
expand full, compact sheet retains Save without oversized handoff panel.
Worker19/19 focusedmobile pass;primary inspected final phone capture. Full41
phone gate plus production/releaseUI now running. Wiring workspace defaults to
mocked/offline card access inaf979a46; assertions retained. Manual Tests dispatch
35755773372 passed source/production lanes so far; firmware version demand is
manual-dispatch conservative classification (no baseline), not a firmware-source
change. Exact origin/main..HEAD classification is firmwareBundleOnly=true.
Keep existing firmware version; normal main event will use exact baseline.

Release follow-up: all41 phone cases pass. Production67/68 then the isolated
LAN fixture correction passed its focused rerun. Broad releaseUI357/384 passed;
remaining cases were Card authority fixtures, retired Layout entry assertions,
Save/Saving copy, and three freshness tests invalidated by manager commits while
Vite was running. Final verification now freezes HEAD per browser run.
Corrected Card project-switch10 cases and Layout route/touch cases pass in the
145-case correction batch; manual handoff and passive-pairing remain unresolved.
Do not count static collection as browser proof.

Bounded followups retain Sol/medium owners: playback task owns Card test fixture
authority, accepts only unchanged explicit-pair/manual-Load behavior; editor task
owns CardInstallAction plus wiring-workspace tests. Inspection found compact Save
bypassed mappingReady/legacy-review while the full branch guarded it. Fix must
offer Finish Layout with concise reason, preserve valid staged installs and blank
discovery precedence, and prove no executable Save for incomplete mapping.
This is a real product correction, not a stale assertion to remove. No firmware,
compiler, or hardware write change authorized by this followup. Primary integrates
and runs hosted release gate after these concrete failures close. Not shipped.

Correction batch141/145 passes. Passive pairing failures are real, not remaining
fixture drift:30c8b484 bootstrap called owner connectTransport with empty expected
card ID and persisted identity without an owner click. Director decision: keep
two well-known-host read-only discovery, report found-unpaired, retain existing
explicit Connect for authority/persistence. Playback worker Sol/medium owns
studioCardBootstrap.js/test and first-action compatibility checks. Preserve
paired exact restore, bridge/update exclusions, no subnet sweep. Original Card
fixture init-script patch alone was insufficient and is not reported as a fix.
Manual-handoff helper separately fixed by seeding project/routes before initial
navigation(a46fa73d); focused browser proof pending. Wiring worker has browser
slot for red/green compact mapping guard. Primary does not run a second server.

Compact guard integrateda8d77c69(afterfixture3a2aab12): four red regressions
witnessed, four green, full24wiringpass; primary inspected card-finish-layout-guard
screen. Passive startup fixecaf0519 preserves read-only discovery and explicit
pairing;39focused units pass. Integrated2639unit+productionbuildpass. Six targeted
browserjourneys pass (pairing/bench/firstactions/manualLoad). ManualLoad regression
now seeds a real saved library match distinct from current workspace, uses the
single Setupbanner Load, and explicitly initializes abandonedintent state; the
separate real failed-claim test retains the refusal/circuit-breaker coverage.
No releaseUI failure is skipped. Final hosted launch:check follows fixtureclosure.

Finallocalmergechecks: six route/card smoke + four HTTPS bridge cases pass (one
fixture response-disposal teardown flake passed its single focused rerun);
78 journey/section/playlist cases pass after J01 explicitly pairs the discovered
card; two windowless and22preserving-update browsercases pass. J01 now counts13
deliberate clicks, including explicitpair. This last test-only correction is not
part of launch:check's selected browser specs; hosted35761730462 continues on the
identical product source at52f55470. No restart of that known-valid source run.
Allfourcardhandoffcases pass. Production merge/deploy/live proof remain pending.

## Release completion — 2026-09-23

**Shipped — Studio build 2048, firmware build 1939.** PR313 merged to
`f039ff8eb9014df19bb7287d2e2ca85d4f2bcbb4`; terminal origin/main was verified at
that revision. Exact-merge Tests 35765613236 passed all selected lanes. Production
deploy 35766592489 used real Cloudflare credentials and completed publication plus
its live check. Independent `PROD_CHECK_REQUIRED=1 npm run check:prod` passed:
strict no-store Studio marker 2048, all 63 staged Studio files, signed firmware
factory/update release graphs, production job, and private library denial.
Live: https://led.mandalacodes.com
Release evidence: https://github.com/theyemingzhu/LED-Programming/pull/313

Lab/Show share saved editable scenes and selection; steps target named Layout
areas; temporary rehearsal and verified native-card installation are separate
actions. Phone controls, incomplete-Layout save guard, and explicit card pairing
are included. No firmware flash or real-card commands were performed.

Remaining explicit limits: physical LED appearance/power-cycle playback and a
novice observation are unperformed. Unsupported richer expressions remain marked
preview-only; native delivery supports built-in card controls and timed cuts.
Legacy test debt: patterns-v3's removed `lw_local_chip_default` preference case
passed on retry in both hosted selections. The exact obsolete assumption and
evidence are recorded in PR313; no production failure was identified from it.
No active implementation assignment or launch blocker remains for this release.
This completion entry is a local documentation commit after live verification;
the production source remains the exact revision named above.


## Owner workflow UI publication — 2026-11-17

UI candidate based on current main; scoped phone refinement included. Native
relative-look/default-startup changes remain in the committed firmware queue.
Publishing authorization is for Studio/Player UI, not a card flash. Layout owns
the separate single-output, multi-section bench pass and recoverable restore gate.
See [release scope](docs/journeys/ui-release-2026-11-17.md). Background release
revision, state and proof are persisted in Git common-dir `lightweaver-releases`.
