# When a new card software version starts badly

A card goes back to its old software by itself. This is what makes it safe to
install a version with nobody there. Written 2026-12-26.

## Up to 1.9.1 it did not

The card had a start-up check that would send a bad version back. It never ran:
the Arduino core approves a new version before `setup()` starts, unless the
firmware defines `verifyRollbackLater()`, and it did not. A version that crashed
at start would have crashed for ever, until someone came with a cable.

## How it works now

| What the new version does | Who notices | How long |
|---|---|---|
| Crashes, or loses power, before its check is done | the bootloader, at the next start | seconds |
| Hangs before its check is done | a timer beside `setup()` | 35 s |
| Fails its check: storage, project, lights, web page | the check itself | seconds |
| Passes, then keeps crashing within a minute of each start | the trial record, at the third start | minutes |
| Was installed with nobody there and has not joined the Wi-Fi | the trial record | 10 minutes |

After 30 minutes of running, the version stays. A version that came back twice is
not installed again by the nightly check. A person pressing Update still can.

- The protection is in the **new** version. So the first update that contains it
  already has it, on any card.
- A new version may not rewrite saved data in a form the old one cannot read
  before its 30 minutes are over.
- `GET /api/update/status` says `trialActive`, and `failedBuildId`,
  `failedReason` and `failedTimes` for a version that came back.
- Code: `LightweaverFirmwareBootHealth.*` (the check), `LightweaverFirmwareTrial.*`
  (the first half hour).

## Proving it on the test card

```
node scripts/test-station/bad-start.mjs --port /dev/cu.usbmodem1101 --i-hold-the-test-card
```

It builds five versions that start badly on purpose and one good one, puts each
in the slot the card is not using, chooses it as the card's updater does, and
waits. It passes when the old version answers again with the same project and
brightness, and the chip's own boot choice says the new one was stopped. The
first case lacks the fix and has to stay broken, which shows the test can fail.
The card is put back as it was. Its list of the last three crashes is not: those
are now the ones made here.

### Without the Mac: a page in Chrome

`scripts/test-station/card-test-page/` makes the same test as one file that opens
in Chrome or Edge on any computer, with the test versions inside:

```
node scripts/test-station/card-test-page/build.mjs --parts <folder> --out <file.html> --build <revision>
```

The folder holds the `firmware.bin` of each `bad-start-*` environment and of the
normal one, named `before`, `crash`, `hang`, `check`, `later` and `good`. The page
works only on the spare test card and checks its number each time it connects. It
saves a copy to Downloads before it writes, puts everything back at the end, and
can put that copy back by itself later. The person pastes the result to Claude.
The files name folders of the computer that built them, so do not publish the page.

**Not proven yet.** Results go here.

## The switch for installing without a person

`LW_SELF_INSTALL` in `firmware/lightweaver-controller/platformio.ini` is 0. With 0 the code that
lets a card take a new version by itself (`docs/card-daily-check.md`) is not in the image at all.
Set it to 1 only after the way back above has been seen working on the test card.
