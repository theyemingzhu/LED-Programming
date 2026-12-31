// Reads the card's crash record back from /api/status ("lastCrash").
// Contract: todo/plans/crash-recorder.md; the card (1.2.7, PR #522) also serves its last
// three records in full on GET /api/crash-log, which this reader does not use. Cards without the recorder omit the
// field; a card that has never crashed reports null. Both mean "nothing to show".
// A field that is present but malformed is reported as unreadable, never guessed.

const REASON_WORDS = {
  panic: 'crashed (software panic)',
  taskWatchdog: 'stopped responding (task watchdog)',
  interruptWatchdog: 'stopped responding (interrupt watchdog)',
  watchdog: 'stopped responding (watchdog)',
  brownout: 'lost power briefly (brownout)',
};

// The firmware can classify a recent request by path without knowing whether
// it was still in progress when the reset occurred.
const ACTIVITY_SENTENCES = {
  render: 'Recent activity involved drawing lights.',
  configSave: 'Recent activity involved project or wiring settings.',
  wifi: 'Recent activity involved Wi-Fi.',
  storage: 'Recent activity involved storage.',
  update: 'Recent activity involved an update.',
  http: 'The card recorded a recent HTTP request.',
};

const HEX32 = /^0x[0-9a-f]{8}$/;
const COUNT_FIELDS = ['sequence', 'resetReason', 'uptimeMs', 'freeHeap', 'minFreeHeap'];

function isCount(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xFFFFFFFF;
}

// Firmware sends esp_reset_reason_t as a byte for the current boot.
// The last crash may be many boots older and is never a fallback here.
const RESET_LABELS = [
  'Unknown', 'Power on', 'External reset', 'Software reset', 'Software panic',
  'Interrupt watchdog', 'Task watchdog', 'Watchdog', 'Wake from deep sleep', 'Brownout', 'SDIO reset',
];

function reportedUptime(ms) {
  if (ms < 1000) return ms + ' ms';
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return [hours && hours + ' h', minutes && (minutes % 60) + ' min', (seconds % 60) + ' s', '(' + ms + ' ms)']
    .filter(Boolean).join(' ');
}

// Match Control's 35-second sighting window and its short boot label.
export const CURRENT_BOOT_MAX_AGE_MS = 35_000;

// Only the random digits belong on screen. Never return the hardware suffix.
export function currentBootReport(link, now = Date.now()) {
  const status = link?.readiness;
  const id = link?.card?.id;
  if (!status || !['connected-direct', 'connected-bridge'].includes(link.state)
    || link.missedPings !== 0 || link.handoffCorrelation || link.requiresStableRevalidation
    || status.app !== 'Lightweaver' || status.identityValid === false || status.ok === false
    || typeof id !== 'string' || !/^lw-[0-9a-f]{12}$/i.test(id) || id !== link.expectedCard?.id || id !== status.cardId
    || typeof status.bootId !== 'string' || status.bootId !== link.validatedBootId
    || typeof link.acknowledgedAt !== 'string') return null;
  const age = now - Date.parse(link.acknowledgedAt);
  const boot = /^boot-([0-9a-f]{8})-([0-9a-f]{12})$/i.exec(status.bootId);
  const { resetReason, uptimeMs } = status;
  if (!(age >= 0 && age <= CURRENT_BOOT_MAX_AGE_MS) || !boot || boot[2].toLowerCase() !== id.slice(3).toLowerCase()
    || !isCount(resetReason) || resetReason > 255 || !isCount(uptimeMs)) return null;
  const reset = (RESET_LABELS[resetReason] || 'Unknown') + ' (code ' + resetReason + ')';
  return { bootLabel: boot[1].toUpperCase(), reset, uptime: reportedUptime(uptimeMs) };
}

export function parseCardCrashReport(status) {
  const raw = status && typeof status === 'object' ? status.lastCrash : undefined;
  if (raw === undefined || raw === null) return { state: 'none', crash: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { state: 'unreadable', crash: null };
  for (const field of COUNT_FIELDS) {
    if (!isCount(raw[field])) return { state: 'unreadable', crash: null };
  }
  if (raw.sequence < 1) return { state: 'unreadable', crash: null };
  if (typeof raw.reason !== 'string' || typeof raw.phase !== 'string' || typeof raw.task !== 'string') {
    return { state: 'unreadable', crash: null };
  }
  if (typeof raw.pc !== 'string' || !HEX32.test(raw.pc)) return { state: 'unreadable', crash: null };
  if (!Array.isArray(raw.backtrace) || raw.backtrace.length > 16 ||
      !raw.backtrace.every(entry => typeof entry === 'string' && HEX32.test(entry))) {
    return { state: 'unreadable', crash: null };
  }
  return {
    state: 'recorded',
    crash: {
      sequence: raw.sequence,
      resetReason: raw.resetReason,
      reason: raw.reason,
      phase: raw.phase,
      task: raw.task,
      uptimeMs: raw.uptimeMs,
      freeHeap: raw.freeHeap,
      minFreeHeap: raw.minFreeHeap,
      pc: raw.pc,
      backtrace: raw.backtrace.slice(),
      hasBacktrace: raw.backtrace.length > 0,
    },
  };
}

export function describeCardCrash(report) {
  if (report?.state !== 'recorded') return '';
  const { crash } = report;
  const what = Object.hasOwn(REASON_WORDS, crash.reason) ? REASON_WORDS[crash.reason] : 'restarted unexpectedly';
  const activity = Object.hasOwn(ACTIVITY_SENTENCES, crash.phase) ? ACTIVITY_SENTENCES[crash.phase] : null;
  const hours = (crash.uptimeMs / 3600000).toFixed(2);
  const resetWord = crash.sequence === 1 ? 'reset' : 'resets';
  return [
    `The card ${what} after ${hours} hours running.`,
    activity,
    `The card has recorded ${crash.sequence} unexpected ${resetWord} in total.`,
  ].filter(Boolean).join(' ');
}

// The Health row's line: the plain sentence for a recorded crash, a short
// admission for a record Studio cannot read, nothing otherwise.
export function cardCrashLine(report) {
  if (report?.state === 'recorded') return describeCardCrash(report);
  if (report?.state === 'unreadable') return 'The card reports a crash record Studio cannot read.';
  return '';
}

// What "Copy crash details" puts on the clipboard: enough for support to
// decode the trace addresses against the firmware.elf of the named build.
export function formatCardCrashDetails(report, { cardId = '', firmwareVersion = '', buildNumber = null } = {}) {
  if (report?.state !== 'recorded') return '';
  const { crash } = report;
  const build = Number.isInteger(buildNumber) && buildNumber > 0 ? String(buildNumber) : 'unknown';
  return [
    'Lightweaver card crash record',
    describeCardCrash(report),
    `Card: ${cardId || 'unknown'}`,
    `Firmware: ${firmwareVersion || 'unknown'} (build ${build})`,
    `Total unexpected resets: ${crash.sequence}`,
    `Reset reason: ${crash.resetReason} (${crash.reason})`,
    `Recorded phase: ${crash.phase}`,
    `Task: ${crash.task || 'unknown'}`,
    `Uptime: ${crash.uptimeMs} ms`,
    `Free memory: ${crash.freeHeap} bytes (lowest ${crash.minFreeHeap})`,
    `Program address: ${crash.pc}`,
    `Backtrace: ${crash.hasBacktrace ? crash.backtrace.join(' ') : 'none recorded'}`,
  ].join('\n');
}
