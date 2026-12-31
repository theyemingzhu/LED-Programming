// Runs only with the explicit local quick command. No telemetry, raw logs,
// project data, browser traces or hardware claims are stored in this history.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const historyFile = join(homedir(), '.lightweaver', 'LED-Programming', 'quick-checks.jsonl');
export const quickCases = new Map([
  ['pair', ['cards-bar', 'quick two-card check', /CardActionTrail|cardActionTrail|editorTrail|cards-bar/,
    'Check the first failed step. A visible preview does not prove a saved project.']],
  ['usb', ['first-card-usb', 'Allow before a slow post-restart read', /usb|serial|cardPicker|firmware|lw-flash/i,
    'Separate port, chip, boot, Wi-Fi and project. Delay the final read without repeating a write.']],
  ['cable', ['first-card-usb', 'a delayed Wi-Fi return leaves the other remembered card’s authorized USB port closed', /(?:^|[/\\])studioCardBootstrap(?:\.test)?\.js$/,
    'Delay the selected practice card’s Wi-Fi reply. Verify its ID and require zero USB opens on the other card, including read-only opens.']],
  ['reload', ['first-card-usb', 'an unattended Studio update does not open an authorized USB cable absent from the card list', /(?:^|[/\\])studioFreshness(?:\.test)?\.js$/,
    'Reload into the new Studio build with one remembered practice card. Check Wi-Fi returns without opening the other board’s previously authorized cable.']],
  ['boot', ['card-home-crash', 'Recent check separates this boot from an older crash without taking control', /(?:^|[/\\])(?:cardCrashReport(?:\.test)?\.js|card-home-crash\.spec\.ts)$/,
    'Reopen Recent check after a new boot of the same card. Verify the current reset reason and uptime separately from the last crash without taking control.']],
  ['switch', ['cards-bar', 'five switches from Patterns send each look', /CardTabs|cardSwitch|cardLink|cardTransport/i,
    'Compare the requested card with both replies. Hold one stale reply across a switch.']],
  ['save', ['layout-comp-card-save', 'Patterns: after a quiet while Studio stores', /compReplay|[pP]attern(?!Preview\.jsx$|-preview-recovery\.spec\.ts$)|[sS]ave|[sS]torage|[lL]ayout|[pP]rojectLifecycle/,
    'Check the installation receipt and whether this is a separate draft. Count writes and reopen the stored look.']],
  ['handoff', ['place-wall', 'Rejoin a group member after a second tab takes and releases it', /[pP]lace|[cC]ontroller|[wW]all|[lL]ease/,
    'Hold one member in a second tab. Check release and the next deliberate group choice separately.']],
  ['revision', ['comp-replay-wait', 'after a deliberate comp save only a verified return permits the next quiet save · changed revision', /\bkeepOnPiece|viewerSave|comp-replay-wait|applyLedCountToCard/i,
    'Install a separate draft once, reload after a second writer advances the revision, then edit. No second configuration or restart is allowed.']],
  ['latest', ['comp-replay-wait', 'switching comps during a quiet wiring check', /quietEdit|quietSnapshot|comp-replay-wait/i,
    'Hold the wiring reply. Change Aurora to Ocean before sending. Check one Ocean write after a fresh quiet interval and the startup pattern on the new boot.']],
  ['library', ['cards-bar', 'two visits with the same edit number keep the last installed look online', /CloudLibraryContext|emptyCardProject/i,
    'Save Ocean and Plasma on separate visits. Compare the online startup look, first playlist entry and every section against the card backup. Switch away and reopen.']],
  ['native', ['fresh-install-usb-wifi', 'native post-flash USB close: missed read', /serialPortSelection|usbWifiProvisioning|usbCardHello|fresh-install-usb-wifi/i,
    'Drop the first status reply. Verify one firmware write, one Wi-Fi submission and one handoff to the same boot.']],
  ['install', ['fresh-install-usb-wifi', 'reload after a lost USB provision reply', /[pP]rovision|[fF]resh[-A-Za-z]*[iI]nstall|[uU]sbWifi/,
    'Drop the confirmation, reload and resume the same attempt. Count credential writes across the reload.']],
  ['swap', ['cards-bar', 'a failed swap retains the preparation error', /[sS]wap|[pP]rojectResolver|[pP]rojectRestore/,
    'Force a preparation failure. Only the previous card and project may come back.']],
  ['guest', ['guest-card-return', 'Guest returns from Sky', /cardPickup\.js$|cardPickup\.test|guest-card-return|cardLayoutBackup/i,
    'Return from the other offline copy and reload. Match the editor name, card ID, light count and both saved copies.']],
  ['restore', ['guest-card-return', 'Guest returning to Sky from Patterns', /CardPickup\.jsx|useFoundCard|guest-card-return|cardLayoutBackup/i,
    'Refuse only the saved layout read. Keep both copies intact, then retry and verify the original branch positions.']],
  ['viewer', ['top-bar', 'quiet save from Layout to Patterns with a passive Layout visit', /useKeepOnPiece|top-bar\.spec/i,
    'Open a clean viewer during a pending edit. Follow the editor into Patterns and verify one write from that editor.']],
  ['lookup', ['cards-bar', 'a Guest can check an exact ID while the default Wi-Fi name is waiting', /cardFind|CardConnectionCenter|connectPanelSearch/i,
    'Hold the default name lookup open. Check the typed card first and reject a late answer from the other one.']],
  ['misses', ['cards-bar', 'Control remembers failed inactive tab lookups before the first reading without granting control', /(?:^|[/\\])(?:cardStatusSamples(?:\.test)?\.js|ControllerRows\.jsx)$/,
    'Miss a lookup before the first verified reply. Check that the right card shows the earlier failure separately and no window takes control.']],
  ['refresh', ['comp-follow-recovery', 'Patterns defers a Studio update through the quiet save and its editable readback', /(?:^|[/\\])(?:studioUpdate\.ts|one-studio\.spec\.ts)$/,
    'Offer a newer Studio while Patterns counts down. Hold the final read of the editable copy and verify one save before the refresh.']],
  ['memory', ['cards-bar', 'a group keeps its verified memory after a delayed read with a lost reply', /(?:^|[/\\])(?:usePlaceResume|placeResume)(?:\.test)?\.js$/,
    'Change both cards. Drop one reply when remembering the new look. Keep the earlier group choice and verify the other card separately.']],
  ['mood', ['cards-bar', 'All refuses a live-only mood after Look again when the cards share a saved look', /(?:^|[/\\])placeLivePatterns(?:\.test)?\.js$/,
    'Save an installed look, then look again while a card plays a temporary pattern. Only the installed mood should be kept.']],
  ['panes', ['patterns-panes', 'the wood preview stays painted after the dock loses one scrollbar of height', /(?:^|[/\\])(?:pane-dock\.css|PaneDock\.jsx|patterns-panes\.spec\.ts)$/,
    'Shorten the docked Patterns window once. Check that the pane sizes settle and the wood preview stays painted without opening a menu.']],
  ['preview', ['layout-cold-preview', 'a restored paused 12-light Layout survives its first slow picture', /previewRecovery|patternFrameIsolation|layoutFrameOwner|layout-cold-preview/i,
    'Delay the first picture on a paused piece. Reopen it and check it stays paused without taking control.']],
  ['opening', ['pattern-preview-recovery', 'an initially hidden Layout gets its first picture on activation without Retry', /(?:^|[/\\])(?:useIsolatedLayoutFrame|layoutOpeningRestore)(?:\.test)?\.js$/,
    'Keep Layout hidden past startup. Check that the renderer starts once when the page becomes visible and draws all 553 lights without Retry.']],
  ['replies', ['comp-follow-recovery', 'Recent check distinguishes a lost reply while the same preview is warming up again', /(?:^|[/\\])(?:cardFrameStream|previewRequestTiming|editorFrameDeadline)(?:\.test)?\.js$/,
    'Lose two replies with one confirmation between them. Check for one early timeout, one full wait for four quick replies and one quiet save.']],
  ['intervals', ['comp-follow-recovery', 'Recent check retains earlier unconfirmed attempts when the first layout commit restarts the preview', /(?:^|[/\\])cardActionTrail(?:\.test)?\.js$/,
    'Let the first layout finish after two unconfirmed frames. Check the earlier and final counts separately, then verify Aurora on the same card.']],
  ['history', ['comp-follow-recovery', 'Layout Undo after closing Control following Check colors resumes only the intended edit', /(?:^|[/\\])(?:useLayoutCanvasInteraction|layoutUndoExact|ControllerMenu)(?:\.test)?\.jsx?$/,
    'End Check colors and close Control. Expect no frames or saves while waiting. Undo should resume Ocean and save once on the same card without changing wiring.']],
  ['mixed', ['pattern-preview-recovery', 'a playing Forge and Ocean preview recovers after two attached stalls', /PatternPreview\.jsx$|pattern-preview-recovery\.spec\.ts$/,
    'Keep Forge under an Ocean override. Withhold two frame replies, require fresh frames to resume and stop on a third stall.']],
  ['reinstall', ['find-card-one-screen', 'after a missed USB confirmation the same blank Spirit', /cardCommissioning(Return|Flow)|useFirmwareReleaseIdentity|lw-setup\.jsx/i,
    'Miss the USB reply after a single factory write. Reload, find the same blank boot over Wi-Fi, restore once and count every write.']],
  ['addresses', ['cards-bar', 'a clean worker can use the artwork address and the card name from the ID', /cardDiscoveryHints|firstRunGuide/i,
    'Start without browser state. One card has only an ID. The other moved. Verify each before playing a solo or group look.']],
  ['startup', ['guest-card-return', 'Guest returns to the verified Fire installation', /cardTabRecovery|cardProjectAdoption/i,
    'Open the other piece from Guest, then return. Match the actual startup pattern, branch wiring and saved drafts.']],
  ['copies', ['cards-bar', 'a tab returns to the verified reconstruction when the same drawing has older browser, online and layout copies', /cardTabWording|cardTabMenu|returningTabPickup/i,
    'Open the installed partial, switch projects and come back. Compare the exact wiring, saved playback and both local saves. Keep every other copy and send nothing.']],
  ['restart', ['slow-card-bridge', 'Recover lights through an 18 s restart', /cardLiveControl|cardRecoverLights/i,
    'Confirm one restart and one recovery on the new boot. Another editor must still stop the operation.']],
  ['elements', ['cards-bar', 'after 118 card names the next two are Oxygen 2 and Neon 2', /cardElements|cardDisplayName|cardHomeName|element-names/i,
    'Fill the first 118 names. Reopen both numbered cards and check the selected ID after reload.']],
  ['press', ['card-controller', 'a deliberate pattern press checks control in the same browser during idle editor', /editorControl|cardController[.]pattern/i,
    'Click in the other window. Verify the previous owner yields on the same installation and its late frames stop.']],
  ['shared', ['cards-bar', 'quick return to the shared composition keeps the other card’s edit off this card until a new press (saved)', /installedLook|cardTabProject|CompCardPreview/i,
    'Let one card finish saving. Edit the same project on the other. On return keep the shared look and check for zero new frames or writes.']],
  ['popup', ['journey-open-studio', 'a verified open-studio bridge message applies', /[cC]ardBridge|[oO]pen[-S].*tudio/,
    'Check the source window, boot and saved project before the queued edit. Verify that leaving cancels it.']],
]);
const modes = ['single', 'parallel'];
const surfaces = ['preview', 'built', 'prior'];
const surfaceOf = row => row?.surface ?? 'prior';
const results = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];
const valid = row => row?.version === 1 && quickCases.has(row.key) && modes.includes(row.mode)
  && surfaces.includes(surfaceOf(row)) && results.includes(row.result) && Number.isFinite(row.ms) && row.ms >= 0;
const clean = row => row.result === 'passed' && !row.retry && !row.duplicate;

export function readRuns(file = historyFile) {
  let data;
  try { data = readFileSync(file, 'utf8'); }
  catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read local quick history.');
    return [];
  }
  return data.split('\n').flatMap(line => {
    try { const row = JSON.parse(line); return valid(row) ? [row] : []; }
    catch { return []; }
  });
}

export function historyFor(rows, key, mode, surface) {
  return rows.filter(row => valid(row) && row.key === key && row.mode === mode
    && (!surface || surfaceOf(row) === surface));
}

const median = values => [...values].sort((a,b) => a-b)[1];
export function measurement(rows, key, mode, surface) {
  const attempts = historyFor(rows, key, mode);
  const selected = surface ?? surfaceOf(attempts.at(-1));
  const ms = attempts.filter(row => surfaceOf(row) === selected && clean(row) && row.ms > 0).map(row => row.ms);
  if (ms.length < 6) return null;
  const before = median(ms.slice(0,3)), after = median(ms.slice(-3));
  return { before, after, reduction: Math.floor(100 * (before - after) / before), target: after <= before / 10 };
}

// Elapsed time includes debugging and time away. A faster isolated rerun
// cannot close a failure seen in the parallel check or on a different build.
function lastRecovery(samples) {
  let firstMiss, oneClean = false, elapsed;
  for (const row of samples) {
    if (!clean(row)) {
      firstMiss ??= row;
      oneClean = false;
      elapsed = undefined;
    } else if (firstMiss) {
      if (!oneClean) { oneClean = true; continue; }
      const ms = Date.parse(row.at) - Date.parse(firstMiss.at);
      if (Number.isFinite(ms) && ms >= 0) elapsed = Math.ceil(ms / 1000);
      firstMiss = undefined;
      oneClean = false;
    }
  }
  return elapsed;
}

// Group and isolated timings are different experiments. A failed group check
// cannot be cleared by a fast single check. Keep the first failure visible.
function state(rows) {
  const last = rows.at(-1);
  if (!last) return 'untried';
  if (!clean(last)) return 'open';
  return rows.length > 1 && !clean(rows.at(-2)) ? 'recovered' : 'passed';
}

export function chooseCheck(rows, changed = []) {
  for (const priority of ['open', 'recovered']) {
    const seen = new Set();
    for (const row of [...rows].reverse()) {
      if (!valid(row)) continue;
      const id = row.mode + '/' + row.key + '/' + surfaceOf(row);
      if (seen.has(id)) continue;
      seen.add(id);
      if (state(historyFor(rows, row.key, row.mode, surfaceOf(row))) === priority) {
        return row.mode === 'parallel' ? 'parallel' : row.key;
      }
    }
  }
  const matched = new Set();
  for (const file of changed) {
    // Prefer an exact filename over broad matches on that file only.
    const focused = ['opening', 'panes', 'replies', 'intervals', 'history', 'misses', 'memory', 'mood'].find(key => quickCases.get(key)[2].test(file));
    if (focused) matched.add(focused);
    else {
      for (const [key, [, , re]] of quickCases) if (re.test(file)) matched.add(key);
    }
    if (matched.size > 1) return 'parallel';
  }
  return matched.values().next().value ?? 'pair';
}

export function summarizeRuns(rows) {
  const lines = ['Practice checks only. Hardware and first-attempt results remain separate.'];
  const counts = { passed: 0, recovered: 0, open: 0, reopened: 0 };
  for (const [key, [, , , tip]] of quickCases) for (const mode of modes) for (const surface of surfaces) {
    const samples = historyFor(rows, key, mode, surface);
    if (!samples.length) continue;
    const status = state(samples);
    const failures = samples.filter(r => !clean(r)).length;
    if (failures) {
      counts[status]++;
      // Never-tested paths and paths that never failed earn no repair credit.
      // A new miss takes the check out of the confirmed count immediately.
      const first = samples.findIndex(r => !clean(r));
      const last = samples.findLastIndex(r => !clean(r));
      if (status !== 'passed' && samples.slice(first + 1, last)
        .some((row, i, tail) => i > 0 && clean(row) && clean(tail[i - 1]))) counts.reopened++;
    }
    const timing = measurement(samples, key, mode, surface);
    const cleanTail = samples.slice(-3).every(clean);
    const recovered = lastRecovery(samples);
    const speed = timing ? timing.before + ' → ' + timing.after + ' ms (' + timing.reduction + '% reduction)'
      + (timing.target && cleanTail ? ' · 90% timing target met' : '') : 'need six clean timings';
    lines.push([key, mode, surface, status, failures + ' of ' + samples.length + ' not clean',
      'last ' + samples.at(-1).ms + ' ms', speed].join(' · '));
    if (recovered != null) lines.push('  From first miss to two clean runs in ' + recovered + ' s including time between checks.');
    if (status === 'open') {
      const repeat = failures > 1 && !clean(samples.at(-2));
      lines.push('  ' + (repeat ? 'Repeat failure. Change the experiment. ' : '') + tip);
    }
  }
  const total = counts.passed + counts.recovered + counts.open;
  if (total) lines.splice(1, 0, counts.passed + ' of ' + total + ' affected checks passed twice · '
    + counts.recovered + ' waiting for a repeat · ' + counts.open + ' open · '
    + counts.reopened + ' reopened since a prior recovery.');
  return lines.join('\n');
}

export default class Feedback {
  constructor({ file = historyFile, mode = process.env.LW_QUICK_MODE, action = process.env.LW_QUICK_ACTION, list = process.argv.includes('--list') } = {}) {
    this.file = file;
    this.mode = mode;
    this.action = action;
    this.list = list;
    this.surface = process.env.LW_TEST_ROOT ? 'built' : 'preview';
    this.seen = new Set();
    this.incomplete = false;
  }
  onTestEnd(test, result) {
    if (this.list) return;
    const found = [...quickCases].find(([, [spec, name]]) =>
      basename(test.location.file) === spec + '.spec.ts' && test.title.includes(name));
    if (!found || !modes.includes(this.mode)
      || (this.mode === 'single' && this.action && this.action !== found[0])) {
      this.incomplete = true;
      return;
    }
    const [key] = found;
    const row = {
      version: 1, key, mode: this.mode, surface: this.surface, at: new Date().toISOString(), result: result.status,
      ms: Math.round(result.duration), retry: Boolean(result.retry),
      ...(this.seen.has(key) ? { duplicate: true } : {}),
    };
    if (!valid(row)) return;
    if (!clean(row)) this.incomplete = true;
    this.seen.add(key);
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      appendFileSync(this.file, JSON.stringify(row) + '\n', { mode: 0o600 });
    } catch { console.warn('Could not save local timing. Test outcome unchanged.'); }
  }
  onEnd(run) {
    if (this.list) return;
    if (!this.seen.size && !this.mode) return;
    const expected = this.mode === 'parallel' ? quickCases.size : 1;
    const incomplete = (this.seen.size !== expected || this.incomplete) && run.status === 'passed';
    const rows = readRuns(this.file);
    console.log(summarizeRuns(rows.filter(r => this.seen.has(r.key))));
    for (const key of this.seen) {
      if (state(historyFor(rows,key,this.mode,this.surface)) === 'open') {
        console.log('Focus this path with node scripts/lightweaver-dev.mjs quick ' + key);
      }
    }
    if (incomplete) {
      console.error('Quick checks need exactly one clean attempt for each selected action.');
      return { status: 'failed' };
    }
  }
}
