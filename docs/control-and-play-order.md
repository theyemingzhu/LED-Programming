# Who has control and what plays

First check which window can send to the selected card. Then check which pattern rows contribute to the picture. Changing an effect on GPIO 16 in a draft does not give its window control of the card.

**On firmware 1.9.1 build 3500**, use one computer and one regular browser profile to control an installation. Studio can coordinate its windows when they share browser storage. **This browser only** means another computer, another profile or a Guest window could still send commands. Hand off deliberately. Let saves finish, release control and close the old session before starting the new one. The rules below that require support on the card apply only to firmware that reports that capability.

On build 3500, wait before opening the card’s copy in a different profile, even to look at it. The card gives out one permission for project access at a time. Fetching the layout can replace the permission used by a save in progress. An existing preview can still play. Check the playback and offline layout results before handing the card over.

## Start here

1. Select the piece in the bottom bar. Check its full card ID, project and connection. The drawing on screen can be a draft.
2. Open **Control**, **In control**, **Viewing** or **Draft** beside the card tabs. On a narrow screen, use the sliders icon. Under **My label** give the window a recognizable name, such as Stage or Workbench. The short suffix separates windows. Only use names suitable for other people on the local network.
3. The first deliberate play or qualifying edit can use a free card. **Edit a draft** keeps a design off that card. If another window is controlling it, use **Take control** deliberately. **Release control** gives it up. A busy operation must finish first.
4. In **Patterns** or **Layout**, open **What plays** beside the comp list. On narrow layouts look for **?**. Read the top line before changing a row. A viewer can have Fire in a draft while another computer is sending Forge. The last reported source can lag a few seconds.
5. In **All together**, expand **Who has control?** to see the pieces separately. **All** asks each eligible card to play the named choice. A single piece affects only its own card. Use **Play on available pieces** only when a partial result is intended.

## Which command can change a card?

| First applicable decision | Result | What cannot overrule it |
| --- | --- | --- |
| 1 · Identity and operating limits | Match the hardware ID and current boot, then the expected installed project where required. Keep the signed software, configuration and existing wiring and power protections. | A project title, IP address, COM number, green dot or old account record. |
| 2 · A job is in progress | Protect a save, update, restart, pending wiring verdict or Wi-Fi handoff. Only that job’s allowed continuations can proceed. Read back an uncertain result before any new write. | Take control, a group request, a late retry or an expired window timer. |
| 3 · A window already owns the card | Only the current controller can send protected changes. Taking over retires earlier control numbers and streaming permissions. Opening Studio, loading a drawing, scanning, reconnecting and focusing the window give no control by themselves. | Window order, most recent mouse movement, a faster internet connection or an earlier queued frame. |
| 4 · No one owns the card | A deliberate Play, qualifying edit or explicit control request can acquire it. Concurrent requests for the same state have one winner. A manual change still has to pass its ordinary confirmation checks. | A timer trying to store an abandoned edit. |
| 5 · Selected destination | The chosen card, or the verified members chosen in All together, receive the request. A group gets no extra priority. One piece can stay with Stage while another belongs to Workbench. | Other checked tabs, similar names, or a card appearing after the original press. |
| 6 · No current live source | Retire the temporary stream. The card can continue its installed playback. The last accepted ordinary look is a separate decision from what is stored for the next boot. | An old preview, a disconnected browser’s Stop or an unconfirmed local edit. |

When a window goes away, Studio discards its authority. For an idle direct connection it tries to release exactly that grant once. In the same browser on older firmware, it marks the exact departing owner and generation as retired. A restored window starts without its old right to send. A background tab, a hidden panel and a closed window are different cases. If the browser drops the release, the old grant can still take up to 15 seconds to expire. A protected job may take longer.

USB is a separate physical path. Use it for identification, installation and setup. The device loader does not run the Studio controller protocol. A busy COM port is local to that computer. There is no cross-PC lease on a bootloader. Check the actual chip before installation and confirm the same board’s running software afterward. Reinstalling can change its boot, USB handle and IP address. A connected old Wi-Fi tab cannot certify the new installation. Do not infer that live pattern traffic travels over the setup cable.

On supporting firmware, USB network setup also respects an active controller or a protected operation. A window holding that card can use **Release control** first. If the card is saving, restarting, updating or checking wiring, wait for the operation to finish. A port locked by another program is a different issue. A website control button cannot free a Windows serial handle.

## Which screen is sending?

| Source | When it leads | What happens to other work |
| --- | --- | --- |
| Output stopped or unavailable | An off state, held preview, restart, stale target or lost control prevents ordinary editor following. | Keep the draft. A previous pattern name alone is insufficient evidence that output resumed. |
| Light check, calibration or wiring test | A permitted test takes temporary priority on its target. A test or save can block takeover. | The comp remains editable where allowed. Restore only a still-valid source. A new card, new boot, changed owner or explicit stop invalidates old work. |
| All together, individual installed look, or an explicit card command | A deliberate request hands the selected piece from the editor to that action. A received reply applies to that member only. | Pause the outgoing preview and its pending automatic store. A later deliberate editor action may lead again if ownership allows. |
| Timeline | A playing Moment can be the picture being sent from Layout. | The visible comp can still be a draft. Changing the order in the comp leaves Timeline playback in Layout. Adding an entry and playing an entry are different actions. |
| Patterns or Layout | The eligible front editor sends the selected comp. A current frame receipt must match the target before **What plays** claims it is sending. | A hidden editor cannot take control just because it re-renders. A stopped renderer holds the pending automatic store. |
| Draft or viewer | No live claim for that edit. A separate line can identify the controller’s last reported screen, comp and look. | A missing or stale report stays unknown. A draft can differ from the card and from the online project. |

The frame director itself has two priorities, test above screen. A scoped source must match the front screen. At equal priority the latest eligible source wins. Installed playback, group commands, stopping and saving are explicit handoffs around that director. They are not additional numeric rendering layers.

## Which pattern reaches a strip?

For an older project without a saved comp, the editor can suggest GPIO rows. The installed sections stay in use until you actually assign a pattern or edit the arrangement. Opening Layout or selecting a row for inspection must leave the saved design and pending card writes alone. An intentionally empty comp stays empty.

In **What plays**, read **Base patterns** as the result after resolving covers and mirrors. Counts describe strips. For a mirror that samples a mix, a strip can have multiple sources. Overlays are shown separately. Draft headings identify choices that are not being sent.

| In the active comp | Decision | What you can do |
| --- | --- | --- |
| 1 · Choose the comp | Its stored looks and hidden settings determine the starting picture. Wiring and some arrangement data are shared. | Select **+** for a working copy of a locked comp. Changing the comp alone is not proof of a card save. |
| 2 · Whole piece | A newly chosen or raised whole-piece look covers the artwork. More specific saved patterns can still exist behind it. | Choose Forge or use **Bring forward** on the Whole piece row. |
| 3 · Group, GPIO, nested layer, strip | A later choice in a branch can come forward just there. A covering parent can in turn come back ahead of its children. It is not a fixed “strip always wins” rule. | Choose Ocean on GPIO 16. Its covered children use Ocean. Unaffected strips still use Forge. Open **Individual strips** to see the sources. |
| 4 · Hidden row | Hiding reveals what was underneath and keeps the choice for later. | **Hide** on GPIO 16 reveals Forge. **Show** or **Bring forward** restores the choice. **Undo** and **Redo** work from the panel. |
| 5 · Mirror and kaleidoscope | These use their resolved source rows and mapping. A mirror can borrow a mixture from its source. | Look for the source row. Change the source to alter its followers. A mirror does not automatically create another physical strip. |
| 6 · Overlays | Apply visible overlays to their targets from the bottom up. The top row mixes last. Amount and blend matter. | Hide or show an overlay. **Move up** and **Move down** are available where shared comp rows can stay intact. A hidden base and a hidden overlay are different decisions. |

**Bring forward** changes precedence without moving wires. **Clear patterns** removes pattern assignments and is distinct from Hide. Avoid structural changes when a shared arrangement must stay untouched. The same comp and row decisions are available from both editors.

### Example for a rehearsal

| Press | GPIO 16 | Other outputs | Window sending |
| --- | --- | --- | --- |
| Workbench chooses Whole piece → Forge on an available card | Forge | Forge | Workbench |
| Workbench chooses GPIO 16 → Ocean | Ocean | Forge | Workbench |
| Workbench hides GPIO 16 | Forge | Forge | Workbench |
| Another window opens the project and edits a draft | Forge | Forge | Workbench |
| The second window takes control and chooses Whole piece → Fire | Fire | Fire | Second window |
| The original window wakes and its old save timer fires | Fire | Fire | Second window |

This is an expected example with no overriding overlay, mirror, off state or wiring test. A preview that never arrived cannot be inferred from this table.

## A group is several decisions

**All** reads each card and compares the names installed on the members. To add a shared look, prepare it in each project’s Timeline and save the intended versions to the correct cards. A row in **What plays → All together · Project Timeline** is a plan. **Current sections** uses each piece’s own design and can look different across cards.

| Count | What it establishes |
| --- | --- |
| Discovered | A card answered with the expected identity. |
| Available | The member can participate in this selection. Busy, conflicting, duplicate or missing targets can block the group. |
| Accepted | A member acknowledged the requested operation. |
| Verified | A matching acknowledgement or reconciled read for that action. A lost first reply can still be recorded as a first-try failure. |

The group checks members, acquires available controllers in card ID order, and checks them again before sending. A failed check releases provisional grants. After dispatch, one card can still fail while another succeeds. Report each separately. Do not replay the group automatically. A saved scene still counts a missing member, even when the remaining pieces are online. If Lotus lacks Ocean, name the missing look. A reply received after selecting another piece may update the original piece only. A read that confirms the requested look after a missing reply does not retroactively turn the first send into an acknowledgement. A shared name is not a continuous picture across multiple artworks. It does not prove matching physical colors or phase.

If an artwork is reassigned, its previous card drops out of the verified list. Select **Look again**. Check the new assignment and choose the pattern afresh. A press already sent may have reached the previous card. A delayed receipt cannot count toward the replacement.

## When checking wiring

| What you pressed | What it may do | Where it must stop |
| --- | --- | --- |
| Open a setup link or return to the page | Read the card and show eligible pins. | An address alone must never start a light test. |
| Wiring → Test lights or Check colors | The drawing, including its glow, and live test use the same selected outputs. When checking one GPIO or strip, the remaining strips are dark. **Done** returns to the editor. | A partial check only previews. Clear the selection before offering a correction for all outputs. Opening Check colors never rewrites a color order. |
| Wiring → No, fix all outputs | The first and middle colors you see are interpreted using the card’s current order. A change applies across the card. | Refuse a changed count, boot, owner, project or order. Read the result again on the same card before showing **Fixed**. A software check cannot answer for the person looking at the strip. |
| Patterns → Card tools → Shift colors | A deliberate request takes temporary priority for a red and green test. In Settings, use **Start color check**. Both ask before applying a new order. | Opening a Settings link, reloading or closing the panel must not send a brightness setting, start recovery or turn the card off. Leaving the test retires its own frames. The previous editor can resume only if it still has control. |
| Pick up where I left off | After a page reload, a previous test can still be protected for up to 15 seconds. Wait for the button to become available. A new test picture must arrive before answering. | A busy test does not prove the board restarted. A verified restart requires a fresh look before continuing. |
| Find and count or Watch instead | Send test markers to the verified board. After a restart, check the exact board, project and available pins again. | A different window’s wiring trial, an ordinary installed artwork or a changed board prevents the counting setup from overwriting it. |
| Test this pin in Layout | Temporarily try that pin using the card’s own test markers. Look at the requested strip. Other outputs may show markers too. | Yes and No both restore the previous setup. A successful test alone never stores the new pin. |
| Replace GPIO → Test replacement | Stage the proposed change and check the exact trial after the card restarts. | Only Keep this pin confirms the tested change. Restore previous setup must read back the original outputs. |
| Show again after an unexpected restart | Restart the marker on the same verified counting project once requested. | A different project cannot resume the old test. Seeing the counter advance does not prove frames reached the card. |

On public Studio 3511, avoid **Find my strips** on an installed artwork. In a separate practice test of that path, the old setup flow could clear a saved card program after the user answered a light question. It could also undo a trial from another window. Use a backed-up disposable board when qualifying the replacement flow.

## Check what happened after a return

Open **Control → Recent check** on Card or Layout. In Patterns use **Card tools → Recent check**. Confirm the selected card ID, boot and installed project. On a new tab the action list can be empty even though the card is playing. If the boot changed unexpectedly, record the reported reset reason and uptime before another action. **Unknown (code 0)** leaves the cause open.

In a group, read each piece separately. A first failed Wi-Fi lookup can be followed by fresh replies. **Before first reading** records those earlier attempts when available. A green status now cannot prove that the first try succeeded.

If **Last reply is out of date** appears, wait for a fresh reading before comparing boots. **Action history** can contain a save from before a project swap. **Earlier save** flags a known difference between the final save receipt and a newer reading. A missing flag alone cannot prove they match.

An unconfirmed picture leaves delivery uncertain. **Before a reply** means Studio received no response headers. **Unreadable reply** means a response arrived but its contents could not be read as JSON. Older records may have only the count. Keep gaps between status readings separate from missed requests and from a stop in the lights.

If **Save countdown restarted** appears, check the whole timeline for that selection. A previous save can finish its layout backup while a new look is playing. Studio checks the new saved copy and starts a fresh countdown. **Final preview** covers the last interval only. **Earlier preview** lists separate evidence from before the restart when Studio can match it to the same selection and connection. **Between previews** shows measured misses or long gaps after the earlier check ended and through the first confirmation in the next one. Treat unavailable counts as unknown. A clean final interval alone cannot establish that every frame arrived.

## Save and recovery boundaries

A local draft, an online revision, a downloaded file, an accepted live picture and a stored card project are distinct. Automatic storage still waits for two quiet minutes and the normal eligibility checks. A manual save can change the card’s installed design and Timeline. A missing acknowledgement, blocked test, draft-only decision, controller change or preview failure must never become proof of a completed save.

Leave Studio open while the save finishes. **Playback saved. Offline layout verified.** confirms both the running copy and the editable layout were checked. A partial copy may still lack the original drawing. Keep the separate project file. If storage is uncertain, read the installed copy again before considering another write.

When the controller changes, look at the fresh card status. Reopening, relabeling a window and loading a project are not takeover actions. Renewals carry short display-only descriptions of a confirmed source. **Last reported** can be older than the latest edit. It is separate from **Last frame accepted**, **Picture changed**, and the project revision. None proves an LED turned on.

## Contract for maintainers

- **Discovery**. A supporting card reports `capabilities.controllerLease = 1` and `controller` with active, generation, busy, label, screen, source and expiresInMs. The public description carries no controller credential. Label and screen are at most 48 UTF-8 bytes each. Source is a display-only summary of at most 96 bytes. An omitted source on renew preserves the last one. An empty string clears it. A browser label is user-supplied and gives no authentication or permanent preference.
- **Claim and handoff**. A supported card serializes `POST /api/controller` for claim, take, renew and release. Requests carry cardId, bootId, expectedProjectHead, expectedGeneration and a per-window controllerId. On success a new controller or retirement advances the card’s generation. Renewing the same claim does not. The first generation can be zero. A mutation must use the currently issued nonzero generation and associated controller credential with the exact card and boot. A stale claim cannot evict a newer one. The limited client can claim a free card, renew and release. It cannot take another owner’s card or request a test reservation.
- **Lifetime**. The ordinary lease lasts 15 seconds, normally renewed on a five-second cadence. Ordinary frames and polls cannot silently renew it. A hidden, unselected or closed group stops ordinary renewal after its applicable grace. A running protected job remains protected through its completion. A hardware restart invalidates the old boot. A released or expired controller loses its temporary stream. The frame director’s older three-minute hidden-window timer is a separate fallback.
- **Compatibility**. With an older card Studio uses a per-card browser record and an available origin-local Web Lock to coordinate updates to that record. Other browser profiles, origins and computers remain outside this fallback. While a supporting card has an active owner, mutation requests without the required proof are refused. Compatibility clients may still use permitted legacy paths on a free card. A local physical control, a USB bootloader, project authorization and a network controller have distinct boundaries.
- **Dispatch**. Protected writes keep their original identity, project and generation checks across awaits. Exceptions for a rebooted wiring verdict or pending handoff require the existing exact transaction evidence. Stale state displays as last known. The UI must not infer current authority from the cached label. Keep firmware validation, content checks and operation-specific permissions in place.
- **What plays**. Use the actual played grouping and compositor. Identify sources by row, since two rows can use the same swatch. Keep assigned, hidden, behind, mixed and mirrored choices distinct. Reorder a row only when the selected grouping, column and saved state still match. Never alter a second comp to change overlay order. Acknowledgements can repeat for a still image. A renderer error must keep the draft distinct from the card.

| Boundary | Implementation | Focused regression |
| --- | --- | --- |
| Controller admission | `LightweaverControllerLease.h`, `LightweaverController.cpp`, `LightweaverWeb.cpp` | `controller-lease.cpp`, `controller-http.cpp`, client policy tests |
| Windows and commands | `cardController.js`, `ControllerMenu.jsx`, `ControllerRows.jsx`, `editorControl.js` | `cardController.test.js`, `card-controller.spec.ts` |
| Active editor and picture | `lightsDirector.js`, `whatPlays.js`, `WhatPlays.jsx`, `groupings.js` | `whatPlays.test.js`, `comp-follow-recovery.spec.ts` |
| All and one | `placeController.js`, `placeSession.js`, `usePlaceSession.js` | `place-wall.spec.ts`, `place-together.spec.ts` |
| Wiring trials | `wiringTrial.js`, `stripDiscoveryRecovery.js`, `stripDiscoverySweep.js` | `replace-full-output.spec.ts`, `strip-discovery.spec.ts`, `first-find-wiring-journey.spec.ts` |
| Wiring and Patterns color checks | `wireColorCheck.js`, `WireColorCheck.jsx`, `StripColorOrderCheck.jsx` | `wireColorCheck.test.js`, `layout-live-lights.spec.ts`, `patterns-v3.spec.ts` |
| Restore and switching | `firstCardUsb.js`, `cardCommissioningFlow.js`, `cardPicker.js`, `cardTabs.js` | `first-card-usb.spec.ts`, `find-card-one-screen.spec.ts`, `cards-bar.spec.ts` |

The local tests use separate browser contexts and practice boards. They do not certify cross-PC radio reliability, USB re-enumeration, installed firmware or physical LED behavior.
