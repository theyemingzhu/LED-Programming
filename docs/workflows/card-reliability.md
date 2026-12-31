# Release plan for two real artworks

A worker should be able to open Studio, select either artwork, change a look, leave and come back to the expected design. A deliberate **All** choice should reach every selected piece. Any difference should be clear before a worker can overwrite work.

## Decide what a successful action means

Record four answers for each attempt in the private bench journal. Do not publish customer project files, credentials, addresses or raw diagnostics.

| Question | Evidence required |
| --- | --- |
| Which card answered? | Match the full hardware ID and current boot. A USB port, browser tab, title or address is only a route. If the boot changes, verify it again. |
| Which copy opened? | Match the project, saved version, playback and wiring. An installed partial may lack the drawing. Keep the drawing and the working partial separately recoverable. Record a conflicting draft as a draft. |
| Who is sending? | Identify the controlling window, target and source. Distinguish a temporary wiring test, group command, Timeline and selected comp. Opening a view grants no new control. Check any resumed preview against the original editor's permission and the current installed copy. |
| What survived? | Separate a preview, a frame the card accepted, stored playback, a verified editable layout, and later reopening. Record the last stage actually reached. Check the other card for unintended changes. |

A project can be shared. A deliberate edit belongs to that project. Different looks can live in its comps. Selecting a second card does not grant permission to play or store the edit there. Use a separate project only for an independent design.

## Work in this order

| Priority | Reproduce on the same route | Evidence that closes the fault |
| --- | --- | --- |
| 1. Wrong copy or wrong target | Start from the installed partial with several same-name drafts. Switch A → B → A, then repeat from a fresh start. Exercise a shared project separately. | The intended copy and settings return. Opening never stores. A passive viewer sends no frames. For a quick return after editing, distinguish a still-authorized preview from a stale one. A changed boot, changed library record or unresolved edit stops stale reuse. |
| 2. Save and restore | Make a temporary comp, let it store, then undo it in Layout and stay there. Include a short lost reply just before the two-minute deadline in the engineering test. | One save per settled edit. A pause has a visible reason. A short delay does not silently discard confirmed quiet time. A changed target or interrupted write requires a fresh check. Verify saved playback and the editable copy independently, then reopen. |
| 3. Preview and real playback | Combine a generated whole-piece look and an output override. Hide, show and undo. Leave Recent check open over a save and return. Observe both installed projects for five minutes. | No stopped preview, wrong source, unexplained restart or unreported gap. A stale or late frame cannot authorize a save. Record gaps in sampling and distinguish a frozen browser from a card that stopped. |
| 4. Separate and grouped control | Alternate five choices, then try All → Left → Right → All. In engineering tests delay one member, change its owner and rejoin. | Record each card's reply and final look. A solo leaves the other alone. A partial group result names the missing member. An old command cannot replay on rejoin. |
| 5. USB and Wi-Fi recovery | Keep returning and signed-out Guest runs separate. Exercise chooser cancellation, a busy port, an address change and a lost confirmation. Test a reinstall only on a specifically authorized spare. | Distinguish port, detected chip, running signed build, new boot, Wi-Fi and restored project. Verify the same board after every handoff. An uncertain result triggers readback before another write. |
| 6. Cold return and competing computers | Close Studio after storage. With an available operator, test actual power return and two Windows restarts, then a takeover between two computers on supported hardware. | After each start the correct projects reopen and the first deliberate commands work. A previous owner cannot change an artwork after takeover. A browser reload cannot provide this evidence. |

### Keep the original eight checks visible

| Check | Completion condition |
| --- | --- |
| 1. Prepare | Verify the public build and reopen both file backups. Record the actual projects used where an original was never built. |
| 2. Reinstall | On the authorized target only, finish USB installation, Wi-Fi return and restoration to that same board. |
| 3. Switch | Five first-press changes reach only their intended cards. Verify the copy every time and confirm each save without an extra command. |
| 4. Swap | Load a compatible alternative, restore, exercise the alternative chooser on an approved reinstall and create a new layout without altering originals. |
| 5. Edit | In a temporary comp check layering, visibility, mirror, group, clear and Undo, both editors, wiring tests and three minutes without fade. Restore the original and verify storage from Layout. |
| 6. Link | Confirm two of two, each solo and both together. Check the reported look per member. A continuous image across artworks is a separate feature. |
| 7. Sustain | Watch five minutes of playback on both. Check automatic storage and return after quiet edits. Preserve any first reconnect, unexplained stop or gap for diagnosis. |
| 8. Restart | Verify both stored projects after closing Studio, power return when available and both real Windows restarts. Test each first connection and first look change. |

## Release discipline

- One person or assistant operates the bench. Repair, review and hosted tests can proceed separately. Keep heavy local builds off the bench during timing checks.
- At the first miss save the whole window, exact message, time, action and last verified state. Protect pending writes and unsaved work. Retry once after safe recovery. Keep the first failure on record. A second miss ends that route until something relevant changes.
- Reproduce the first missing step with [focused engineering checks](quick-card-checks.md). Verify it failed before the fix. Add a negative case, then check normal use. Keep any failures that only pass on retry visible.
- Ship small related batches through protected checks. Verify the exact live Studio and firmware builds and files, then return to the original route on the real cards. Require a second independent start before closing a recurring defect.
- Record the public build, firmware per card, route, expected and actual copy, first result, retry result, elapsed time, evidence, next action and owner. After 20 minutes on the bench check for a new completed journey. Every 90 minutes reassess the biggest remaining failure and change the approach if it has produced no evidence.
- Report engineering, real-card replies and visible LED output separately. Missing observations stay unknown. A new failure reopens the affected check. Track first-try results and elapsed time to a verified repair, without counting reruns as progress.

## Boundaries for release

Treat wrong-card writes, lost work, silent disagreement about storage and stale controller writes as release blockers. An unresolved preview stop or first-try reconnect prevents a reliability claim for that route.

**This browser only** means the controller coordinates windows in the same browser storage. Firmware 1.9.1 build 3500 cannot promise exclusive control between computers. The [control order](../control-and-play-order.md) describes both modes. The [firmware queue](../../firmware-queue/queue.json) tracks card-side enforcement. Check it on an approved spare with two independent computers, interrupted operations and recovery before offering a signed update. A Studio release cannot extend this limit on installed cards.

A test plan grants no write, erase, firmware, power or restart permission. Preserve original projects, output mapping, brightness and limits. Do not interrupt a card write. Treat an uncertain target as a reason to stop writes and investigate.

## Deciding whether to invite beta users

1. **Name the limits.** Start with one controlling computer per installation, the tested Windows and Chrome setup and the exact signed card build. List which functions need the network. Make sure an unfamiliar operator can find the active card, source, pending save and recovery action without coaching. Record every blank screen or unexplained prompt, including the route back from a browser dialog.
2. **Use one candidate for the decision.** Record the Studio build, firmware per board and supported journeys. Keep a first-try numerator and denominator for each. An older build can explain prior behavior. It cannot close a new regression. Record unavailable evidence as blocked. Show the two independent returns and the first command after each real restart separately.
3. **Prove recovery before expanding.** On disposable data, fill browser storage, interrupt a save after the card has received it, then recover from an old tab and from a fresh browser. Check the saved file, editable copy and playback independently. Test mismatched and missing group members. A failure must leave a known way back without repeated writes, erased originals or changed output limits.
4. **Start small.** Rehearse with one installation before adding another. Keep a private report of build, anonymized card, action, elapsed time, exact message and recovery. Track first-try failures and the longest unexplained gap. Never request Wi-Fi credentials, raw customer projects or an unredacted desktop recording for a bug report.
5. **Stop expansion on a serious fault.** Protect pending writes, preserve both copies and suspend the affected action. Read back the actual state before retrying. Restore only from a verified backup. For a Studio regression revert the responsible change through the protected release process, check compatibility with existing saved data and signed firmware, verify public files and repeat the failing route. A site rollback does not undo changes to a card, browser library or database.

Use the [deployment checklist](../deployment-checklist.md) for shipment and the [recovery guide](../recovery.md) for stored project versions. A successful deployment alone cannot close the worker checks.
