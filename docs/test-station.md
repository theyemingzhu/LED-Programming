# Test station: hardware tests Claude runs without asking

The Mac the bench card is plugged into (Creation) is the test station. Once it
is set up, Claude proves card, USB, Wi-Fi, signed-in and real-light behaviour
itself, and asks Adrian only for the few things below that no machine can do.

Start every hardware session with:

```
npm run station:check
```

It is read-only and prints, for each capability, `ready` or `missing` and what
the missing one blocks. Treat that output as the truth about what may run.

## Windows and alternate bench cards

Install the locked dependencies in `lightweaver/` first. In PowerShell, point
the station at a directory containing the operator's approval.json and the
specific authorized card. Keep backups and approvals outside the checkout.

```powershell
$env:LW_STATION_DIR = 'C:\path\to\station'
$env:LW_BENCH_HOST = '192.168.18.70'
$env:LW_BENCH_CARD_ID = 'lw-b0fe81f61b44'
npm run station:check -- --bench-only --json
npm run station:bench -- --only card-status,crash-record --i-hold-the-test-card
```

The ID selects the expected network peer. It does not grant write permission.
The reply must also match an entry in `approval.json`. Leave the ID unset for
the default bench card. On Windows the serial check lists native ESP32 USB
separately from a CH340 adapter. Finding a port never proves card identity.
Use `--usb COM7` (substitute the actual port) with `bench:rig`. A UART-only
adapter can inspect the bootloader even on older releases that have no
running USB protocol on that connector. The camera, SSH, Chrome policy and
signed-in profile checks below describe the Mac setup.

### Repeated USB and network connections

With Studio's serial port released and a configured card running the USB
protocol on that port, run this from the repository root. Use the card and
host selected above. Replace `COM7` with the actual port.

```powershell
node scripts/test-station/usb-reliability.mjs $env:LW_BENCH_CARD_ID $env:LW_BENCH_HOST COM7 50
```

Every sample opens the port once, requests one hello, closes it, then reads
status and firmware information over the network. The first network reading
pins the card, boot, build and saved project. A changed boot, project,
control event count, or missing reply fails the run. Inspect the first failed
sample before trying again. The command requests no reset or configuration
change. It prints one JSON line per sample including milliseconds and the
successful streak. Keep those lines in the private station directory.

Keep an eye on the card's Next button counter. On some Windows CH340 drivers
the opening control lines also drive GPIO0. The bench client immediately
releases both lines on recognized Windows CH340 ports. A CH340 with older
firmware that only answers on native USB cannot pass the runtime hello check.

## What it uses

| Capability | How | Unlocks |
|---|---|---|
| Bench card on USB | `lw-b0fe81f61b44` on `/dev/cu.usbmodem*` | `bash scripts/firmware-dev.sh`, USB Wi-Fi tests, `npm run bench:rig` |
| Bench card on the network | `lightweaver.local` (`LW_BENCH_HOST` overrides) | rig read-back, live Studio checks |
| Standing approval | `~/.lightweaver-test-station/approval.json` names the card | writes and flashes without asking |
| Camera | ffmpeg + avfoundation, region in `camera.json` | `npm run station:look -- --expect red` |
| Web Serial policy | Chrome `SerialAllowUsbDevicesForUrls`, vendor 0x303A, Studio origins | scripted USB journeys with no port picker |
| Signed-in profile | `~/.lightweaver-test-station/chrome-profile`, real Chrome | online library, save online, second-computer open (`tests/harness/stationBrowser.ts`) |
| Innerstellar | `ssh innerstellar` over Tailscale | the Tree card at the studio, read-only |

## Rules that still hold

- Writes and flashes go only to a card named in `approval.json`. Every live
  spec calls `assertCardApproved(cardId)` before writing. The Tree card
  (`lw-40402bad4f7c`) is an installed piece: read-only unless Adrian says so
  for a specific change.
- Never raise brightness or the power cap while the strip runs from the Mac's
  USB port. Back up the card's project before writing and restore it after
  (the bench rig does both). For a test that writes through Studio, run
  `npm run bench:rig -- --card <id> --i-hold-the-test-card --backup` first and
  `... --restore <backup file>` after. The restore is rebuilt from the card's
  own readback, never from Studio, and must end "every readable endpoint
  matches the backup". Saving the adopted project back from Studio is not a
  restore: it rebuilds looks and can change the power ceiling.
- One session holds the bench card at a time. Say so in the thread when you
  take it and when you let it go.
- Shipping rules let Claude merge what Adrian approved without a second
  prompt. A merge that bumps `firmware/lightweaver-controller/VERSION` starts a
  signed card release, so Claude still asks Adrian for that one merge in its
  own words, and still asks before any write to the Tree card.
- Live specs skip when the station is missing, so they never run on GitHub.

## One command for every real-card proof

```
npm run station:bench -- --i-hold-the-test-card     # on Creation, card on the network
npm run station:bench -- --list                     # what it would run, touches nothing
npm run station:bench -- --only card-status,wall-check --i-hold-the-test-card
```

It prints pass, fail or skip per proof and writes
`~/.lightweaver-test-station/bench-reports/<timestamp>.json` and `.txt`, plus
the card backup it took. Exit 0 is green, 1 is a failed proof or a restore that
did not verify, 2 means it stopped before touching the card.

- **Address.** `--host`, else `LW_BENCH_HOST`, else `host` in
  `~/.lightweaver-test-station/bench.json` (or a `host`/`ip` on the approved
  card in `approval.json`), else the stored IP `192.168.18.70`.
  `lightweaver.local` works but can take about 5 s to resolve; requests wait up
  to 15 s (`--timeout`, `LW_BENCH_TIMEOUT_MS`).
- **Before anything.** It runs `station:check` (card only). A card that does not
  answer, is not named in `approval.json`, or answers as a different card stops
  the run with the reason. The shared test card also needs
  `--i-hold-the-test-card`.
- **Backup and restore.** The same readback `bench:rig --backup` takes, saved
  next to the report. At the end, on failure, and on Ctrl-C or SIGTERM, it
  releases any stream, puts the project back only if a proof wrote one (from the
  card's own readback, as `bench:rig --restore` does), reads the card again and
  compares it with the backup. The report says whether every readable endpoint
  matched.
- **Limits.** Brightness limit and power cap are read first. Any write above
  them is refused before it is sent, streamed pixels are capped at 32/255, and
  the end check fails the run if either number changed.
- **Proofs** live in `scripts/test-station/bench-proofs/`: `id`, `title`,
  `needs` (`card`, `usb`, `studio-browser`, `hands`) and `run(ctx)` returning
  `{pass, detail}` or `{skip: reason}`. A proof whose needs are unmet is skipped,
  never failed.

| Proof | Checks |
|---|---|
| `card-status` | cardId, firmware, build number, runtimePhase ready, config valid, project head |
| `wall-check` | `/api/frame` against `/api/zones` through Studio's own wall check (mirrors copy pixel for pixel); skipped without capability `frameReadback` |
| `stream-timing` | owner permission, lease and dim frames for 3 s; status shows streaming; after stop, streaming false within 1.5 s |
| `restart-recovery` | `POST /api/reboot`, new boot ready within 45 s, same project (id, revision, fingerprint, head) and same look |
| `crash-record` | crash summary and `/api/crash-log` readable; prints count, last reason, uptime; fails if the count rose during the run |
| `hands-power-pull`, `hands-wifi-rollback` | need a person; always skipped, with the instructions to run them by hand |

A proof is not evidence about Studio's project: the wall check here compares the
card with its own zones. Run it from Studio for the project comparison.

## One-time setup (Adrian)

1. On Creation, in the led folder: `npm run station:setup`. It asks before each
   step: Claude's command rules for this folder, the shipping rules (merge,
   close and auto-merge pull requests in this repository, push `claude/*`
   branches; force pushes, pushes to main and `npm run firmware:release` are
   denied), the standing approval for the
   bench card, the Chrome USB policy, a camera test photo, the signed-in
   profile, and SSH to Innerstellar.
2. Aim a webcam at the bench strip and leave it there. Then
   `npm run station:look -- --setup` and tell Claude where the strip is in the
   photo, or let Claude read the photo and set the region.
3. Keep the bench card plugged into Creation, with its short strip, at its
   current brightness.

## What stays human, and why

- **Signing in again after a long break.** Studio sessions last 90 days and renew whenever Studio is opened, so a profile used at least once in that time stays signed in. Google refuses sign-in from an automated browser, so
  `npm run station:signin` opens a plain Chrome window for it.
- **A real iPhone.** Claude tests Safari's engine with Playwright WebKit on the
  Mac. A real phone in the hand is still a person's check, unless iPhone
  Mirroring on Creation is turned on and Claude is allowed to use it.
- **The installed Tree piece.** Writes to it need a yes for that change.
