import { getRunningStudioRelease } from './studioRelease.js';

// Milestones only. No frames, polling, request bodies or arbitrary messages.
// This is observation, never a source of authority for a card operation.
const KEY = 'lw_card_action_trail_v1';
const LIMIT = 80;
const values = text => new Set(text.trim().split(/\s+/));
const kinds = values('switch pattern composition layout-edit save group usb install restore release');
const editScreen = kind => kind === 'layout-edit' ? 'layout' : kind === 'pattern' || kind === 'composition' ? 'pattern' : '';
const canTimeEdit = kind => Boolean(editScreen(kind));
const steps = values('open port identity startup return wifi project selected sent accepted verified preview stored erase verify upload checking reply storing waiting timer layout');
const outcomes = values('ok failed blocked cancelled');
// The requested card opened, but the editor retained a separate design.
// This is a normal switch result and must not displace an earlier issue.
const validOutcome = (kind, step) => outcomes.has(step) || (kind === 'switch' && step === 'draft');
// Closed vocabulary for both Recent check and its copy. Never persist the
// runtime scope, source, arbitrary status strings or transport errors.
const saveReasons = {
  'timer-set': 'Save countdown started',
  'timer-restart': 'Save countdown restarted',
  'preview-ready': 'First preview ready. Counting quiet time',
  'frame-limit': 'Save countdown reset after more than 5 seconds without a confirmed frame',
  'renderer-limit': 'Save countdown reset after Studio took more than 10 seconds to resume drawing',
  'pause-limit': 'Save countdown reset after pauses totaled more than 30 seconds',
  'frame-wait': 'Save paused while waiting for a frame to reach the card',
  'frame-resume': 'Save countdown resumed after the frame arrived',
  'renderer-wait': 'Save paused while Studio drew the next picture',
  'renderer-resume': 'Save countdown resumed after drawing the picture',
  'new-stream': 'Save countdown restarted with a new preview session or picture source',
  'stream-reset': 'No save deadline while the preview reconnects',
  'preview-permission': 'Save countdown stopped because Studio could no longer confirm preview permission',
  'no-deadline': 'Changes pending with no save deadline',
  'save-held': 'Save on hold during a light check, blackout or another card operation',
  'timer-ended': 'Save countdown stopped',
  'timer-due': 'Save countdown reached its deadline',
  'hidden': 'Save countdown stopped while the tab was hidden',
  'frame-unverified': 'Studio could not confirm fresh frames at the save deadline',
  'control-unverified': 'Studio could not confirm control of the same card',
  'copy-unverified': 'Studio could not verify the installed copy',
  'wiring-check': 'The wiring needs a check before saving',
};
export const saveReasonText = key => typeof key === 'string' && Object.hasOwn(saveReasons, key) ? saveReasons[key] : '';
const tabReasons = {
  'proof-gate': 'Installed copy could not be verified',
  'online-check': 'Online drawing could not be confirmed',
  'layout-read': 'No verified layout returned',
  'layout-empty': 'No saved layout on the card',
  'layout-project': 'Saved layout does not identify this installation',
  'layout-differs': 'Saved layout differs from playback',
  'view-unconfirmed': 'Studio could not confirm the opened layout',
};
export function tabReasonText(event) {
  if (event.kind !== 'switch' || event.step !== 'draft' || !Object.hasOwn(tabReasons, event.tabReason)) return '';
  return [tabReasons[event.tabReason], event.tabCopies != null && 'Browser copies ' + event.tabCopies,
    event.tabMatches != null && 'Playback matches ' + event.tabMatches].filter(Boolean).join(' · ');
}
const timerResets = values('timer-restart new-stream stream-reset preview-permission timer-ended hidden frame-unverified frame-limit renderer-limit pause-limit');
// Only the bounded time excluded from this countdown. Never store the
// delivery receipt or the timer scope in the log.
const pauseDuration = (reason, ms) => reason === 'timer-due' && Number.isSafeInteger(ms) && ms > 0 && ms <= 30_000
  ? { pausedMs: ms } : {};
const counterKeys = ['accepted', 'missed', 'timeouts', 'httpErrors', 'gaps'];
const gapKeys = ['slowSends', 'lateStarts'];
const frameTimeoutKeys = ['frameTimeouts', 'afterHeaders', 'withStatus', 'withPermission'];
const waitKeys = ['samePictureTimeouts', 'noQueuedPictureTimeouts', 'changedOwnerTimeouts', 'linkNotWarmTimeouts', 'ineligibleTimeouts'];
const isPause = reason => reason === 'frame-wait' || reason === 'renderer-wait';
const bounded = n => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000;
// A missing counter is not zero. Older receipts did not observe these
// failures, so only show a remainder with a complete, consistent pair.
function unclassifiedDeliveries({ missed, timeouts, httpErrors, interruptedReplies = 0, beforeReplyErrors, unreadableReplies }) {
  if (!bounded(beforeReplyErrors) || !bounded(unreadableReplies) || !bounded(interruptedReplies)) return null;
  const remaining = missed - timeouts - httpErrors - interruptedReplies - beforeReplyErrors - unreadableReplies;
  return remaining >= 0 ? remaining : null;
}

function timerDetails(reason, ms, counts, pauseCount, earlierCounts, betweenCounts) {
  const details = pauseDuration(reason, ms);
  if (reason !== 'timer-due') return details;
  if (bounded(pauseCount) && pauseCount > 0) details.pauseCount = pauseCount;
  const final = checkedCounts(counts);
  if (final) details.counts = final;
  if (earlierCounts !== undefined) details.earlierCounts = checkedCounts(earlierCounts) ?? null;
  if (details.earlierCounts) {
    const interval = final && checkedCounts(betweenCounts);
    details.betweenCounts = interval?.accepted ? Object.fromEntries(counterKeys.map(key => [key, interval[key]])) : null;
  }
  return details;
}

function checkedCounts(counts) {
  if (!counts || !counterKeys.every(key => bounded(counts[key]))
    || counts.timeouts + counts.httpErrors > counts.missed || counts.gaps > counts.accepted) return undefined;
  // Older local receipts did not measure these two intervals.
  const measured = gapKeys.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
    && counts.slowSends + counts.lateStarts <= counts.gaps;
  const keys = measured ? [...counterKeys, ...gapKeys] : [...counterKeys];
  if (counts.missed && unclassifiedDeliveries(counts) !== null) keys.push('beforeReplyErrors', 'unreadableReplies');
  if (bounded(counts.timeoutGaps) && counts.timeoutGaps <= Math.min(counts.gaps, counts.timeouts)) keys.push('timeoutGaps');
  let uncertain = 0;
  if (bounded(counts.interruptedReplies) && counts.interruptedReplies > 0
    && counts.interruptedReplies <= counts.missed - counts.timeouts - counts.httpErrors) {
    keys.push('interruptedReplies');
    uncertain += counts.interruptedReplies;
  }
  if (bounded(counts.frameTimeouts) && counts.frameTimeouts > 0 && counts.frameTimeouts <= counts.timeouts
    && frameTimeoutKeys.every(key => bounded(counts[key]) && counts[key] <= counts.frameTimeouts)) {
    keys.push(...frameTimeoutKeys);
    uncertain += counts.frameTimeouts;
    // A long gap without a timeout cannot be a timeout interval. Only
    // compare confirmed frame attempts when all timeouts were identified.
    const intervals = counts.frameTimeoutIntervals;
    if (counts.frameTimeouts > 1 && counts.frameTimeouts === counts.timeouts && keys.includes('timeoutGaps')
      && bounded(intervals) && intervals > 0 && intervals >= counts.timeoutGaps
      && intervals <= Math.min(counts.frameTimeouts, counts.accepted - counts.gaps + counts.timeoutGaps)) {
      keys.push('frameTimeoutIntervals');
    }
    const beforeHeaders = counts.frameTimeouts - counts.afterHeaders;
    const early = counts.newerFrameTimeouts === undefined ? 0 : counts.newerFrameTimeouts;
    if (bounded(early) && early <= beforeHeaders) {
      if (early) keys.push('newerFrameTimeouts');
      // A full wait can contribute at most one reason. Older receipts
      // carry none. Never infer a reason from the number of timeouts.
      if (waitKeys.every(key => bounded(counts[key]))) {
        const observed = waitKeys.reduce((sum, key) => sum + counts[key], 0);
        if (observed > 0 && observed <= beforeHeaders - early) keys.push(...waitKeys);
      }
    }
  }
  if (bounded(counts.sequenceRecoveries) && counts.sequenceRecoveries > 0
    && counts.sequenceRecoveries <= Math.min(uncertain, counts.accepted)) keys.push('sequenceRecoveries');
  if (counts.gaps > 0 && bounded(counts.longestGapMs) && counts.longestGapMs >= 1500) keys.push('longestGapMs');
  return Object.fromEntries(keys.map(key => [key, counts[key]]));
}

// Only live snapshots can establish ordering. Aggregate and older receipts
// have no session identity. Never serialize that identity or a frame history.
const intervalSamples = new WeakMap();
export function createFrameCountSnapshot() {
  const session = {};
  let order = 0;
  return (counts, intervals) => {
    intervalSamples.set(counts, { session, intervals, order: ++order });
    return Object.freeze(counts);
  };
}

export function frameCountDelta(start, end) {
  if (!start || !end) return undefined;
  const first = intervalSamples.get(start), last = intervalSamples.get(end);
  if (first?.session !== last?.session) return undefined;
  const keys = [...counterKeys, ...gapKeys, 'timeoutGaps', ...frameTimeoutKeys, 'newerFrameTimeouts', ...waitKeys,
    'interruptedReplies', 'sequenceRecoveries', 'beforeReplyErrors', 'unreadableReplies']
    .filter(key => Number.isSafeInteger(start[key]) && start[key] >= 0 && Number.isSafeInteger(end[key]));
  const delta = Object.fromEntries(keys.map(key => [key, end[key] - start[key]]));
  if (first?.intervals != null && last?.intervals != null) delta.frameTimeoutIntervals = last.intervals - first.intervals;
  // An earlier edit may have had a longer gap. If the new interval is
  // incomplete, omit its maximum instead of reporting a partial value.
  if (delta.gaps > 0 && delta.gaps <= 128 && Array.isArray(end.recentGaps) && end.recentGaps.length >= delta.gaps) {
    const gaps = end.recentGaps.slice(-delta.gaps);
    if (gaps.every(ms => bounded(ms) && ms >= 1500)) delta.longestGapMs = Math.max(...gaps);
  }
  return checkedCounts(delta);
}

// Only the immediately preceding measured turn of this same press can
// explain earlier failures. Never sum across breaks or restored samples.
export function startPreviewCounts(receipt, scope, delivery, selection) {
  const { stream, counts } = delivery;
  if (receipt.startCounts && (selection || receipt.selection)) {
    const prior = stream.earlier;
    const start = intervalSamples.get(receipt.startCounts);
    const release = intervalSamples.get(prior?.counts);
    const next = intervalSamples.get(counts);
    const same = selection && selection === receipt.selection && receipt.earlierCounts === undefined
      && prior && prior.turn === receipt.stream.turn && prior.turn + 2 === stream.turn
      && start && start.session === release?.session && start.session === next?.session
      && start.order < release.order && release.order < next.order;
    receipt.earlierCounts = same ? frameCountDelta(receipt.startCounts, prior.counts) ?? null : null;
    // The next baseline already includes its first confirmation. Count any
    // gap or missed reply since release without assigning it to either turn.
    receipt.betweenCounts = receipt.earlierCounts && !receipt.stream.permissionLost && !stream.permissionLost
      ? frameCountDelta(prior.counts, counts) ?? null : null;
  }
  Object.assign(receipt, { scope, stream, startCounts: counts, selection });
}

export function earlierPreviewText(counts) {
  if (counts === undefined) return '';
  return counts ? 'Earlier preview · ' + frameCountText(counts) : 'Earlier preview counts unavailable.';
}

export function betweenPreviewText(counts) {
  if (counts === undefined) return '';
  if (!counts) return 'Counts between previews unavailable.';
  const { missed, gaps } = counts;
  return missed || gaps ? 'Between previews · ' + missed + ' unconfirmed · ' + gaps + (gaps === 1 ? ' long gap' : ' long gaps') : '';
}

export function frameCountText(counts) {
  if (!counts) return '';
  const { accepted, missed, timeouts, httpErrors, gaps, slowSends, lateStarts, interruptedReplies, sequenceRecoveries } = counts;
  const measured = gaps > 0 && slowSends != null && lateStarts != null;
  const other = gaps - slowSends - lateStarts;
  const unclassified = unclassifiedDeliveries(counts);
  return [accepted + (accepted === 1 ? ' frame accepted' : ' frames accepted'), missed + ' unconfirmed',
    timeouts + ' timed out', httpErrors + (httpErrors === 1 ? ' HTTP error' : ' HTTP errors'),
    interruptedReplies && interruptedReplies + (interruptedReplies === 1 ? ' interrupted frame reply' : ' interrupted frame replies'),
    unclassified !== null && counts.beforeReplyErrors && counts.beforeReplyErrors + ' before a reply',
    unclassified !== null && counts.unreadableReplies && counts.unreadableReplies + (counts.unreadableReplies === 1 ? ' unreadable reply' : ' unreadable replies'),
    unclassified && unclassified + ' unclassified',
    sequenceRecoveries && sequenceRecoveries + (sequenceRecoveries === 1 ? ' frame number mismatch resolved' : ' frame number mismatches resolved'),
    gaps + (gaps === 1 ? ' long gap' : ' long gaps'),
    measured && slowSends + ' during send', measured && lateStarts + ' before send',
    measured && other > 0 && other + ' undetermined',
    gaps > 0 && counts.timeoutGaps != null && counts.timeoutGaps + (counts.timeoutGaps === 1 ? ' gap' : ' gaps') + ' with a timeout',
    counts.longestGapMs && 'Longest gap ' + seconds(counts.longestGapMs)].filter(Boolean).join(' · ');
}

export function frameTimeoutText({ frameTimeouts, frameTimeoutIntervals, afterHeaders, withStatus, withPermission, newerFrameTimeouts,
  samePictureTimeouts, noQueuedPictureTimeouts, changedOwnerTimeouts, linkNotWarmTimeouts, ineligibleTimeouts }) {
  let ordering;
  if (frameTimeouts === 2 && frameTimeoutIntervals === 1) ordering = 'No frame was confirmed between those two timeouts.';
  if (frameTimeouts === 2 && frameTimeoutIntervals === 2) ordering = 'At least one frame was confirmed between those two timeouts.';
  if (frameTimeouts > 2 && frameTimeoutIntervals) {
    const unit = frameTimeoutIntervals === 1 ? ' interval' : ' intervals';
    ordering = 'Frame timeouts occurred in ' + frameTimeoutIntervals + unit + ' between confirmed frames.';
  }
  const checks = [
    samePictureTimeouts && samePictureTimeouts + (samePictureTimeouts === 1 ? ' unchanged picture' : ' unchanged pictures'),
    noQueuedPictureTimeouts && noQueuedPictureTimeouts + ' with no picture queued',
    changedOwnerTimeouts && changedOwnerTimeouts + ' with a changed source or control',
    linkNotWarmTimeouts && linkNotWarmTimeouts + ' while waiting for four quick replies',
    ineligibleTimeouts && ineligibleTimeouts + ' needing the full wait',
  ].filter(Boolean);
  return [frameTimeouts + (frameTimeouts === 1 ? ' frame timeout' : ' frame timeouts'),
    afterHeaders + ' after headers', withStatus + ' overlapped a status check',
    withPermission + ' overlapped a permission request',
    newerFrameTimeouts && newerFrameTimeouts + ' timed out early with a newer picture ready',
    checks.length && 'At the last check before timeout · ' + checks.join(' · '),
    ordering,
  ].filter(Boolean).join(' · ');
}
const layoutStages = {
  status: 'checking the installed project', permission: 'checking permission', list: 'listing copies',
  previous: 'reading the previous copy', prepare: 'preparing the copy', preflight: 'checking storage',
  begin: 'starting the upload', chunk: 'sending the copy', commit: 'finishing the upload', readback: 'reading the copy back',
};
const layoutResults = {
  verified: 'verified', timeout: 'timed out', refused: 'request refused', protected: 'previous copy protected',
  'svg-protected': 'previous layout kept to protect the SVG',
  interrupted: 'interrupted', changed: 'card or project not confirmed', full: 'insufficient space', unconfirmed: 'unconfirmed',
};
export function layoutSummary(event) {
  if (event.kind !== 'save' || event.step !== 'layout') return '';
  const stage = fields.layoutStage.has(event.layoutStage) && layoutStages[event.layoutStage];
  const result = fields.layoutResult.has(event.layoutResult) ? event.layoutResult : 'unconfirmed';
  if (result === 'verified') return 'Playback saved. Offline layout verified.';
  return ['Playback saved. Offline layout', layoutResults[result], stage].filter(Boolean).join(' · ');
}
const fields = {
  layoutStage: new Set(Object.keys(layoutStages)),
  layoutResult: new Set(Object.keys(layoutResults)),
  saveReason: new Set(Object.keys(saveReasons)),
  tabReason: new Set(Object.keys(tabReasons)),
  screen: values('card cards install pattern patterns layout group discovery setup'),
  transport: values('usb direct bridge wifi local direct-lna'),
  // The common built-ins can be named. Never include a custom pattern name.
  patternId: values(`aurora plasma fire ocean ripple lava rainbow sparkle twinkle meteor chase scanner breathe candle
    ember lightning neon matrix heartbeat stained confetti warp pulse-ring blocks bloom calm drift wave forge
    warm-white warm-fade current-sections blackout`),
  code: values(`opened unavailable superseded not-ready preview-only frame-accepted command-accepted unconfirmed
    denied manual-save quiet-save stored save-needed partial all-verified no-reply usb-open-failed usb-hello-unverified
    usb-read-interrupted no-port card-busy network-denied wrong-card boot-changed restart-port-changed restart-usb-silent
    restart-usb-mismatch restart-wifi-lost restart-wifi-mismatch restarted-again restart-unverified wifi-pending
    network-prompt-timeout connection-superseded not-reached mismatch unverified unexpected controller-held
    controller-busy controller-changed controller-required controller-unconfirmed released same-choice
    readback-match readback-conflict`),
};
const number = value => Number.isSafeInteger(value) && value >= 0;
const validBuild = n => number(n) && n > 0 && n <= 0xffffffff;
const issue = event => event.step === 'failed' || event.step === 'blocked'
  || (event.kind === 'save' && event.step === 'layout' && event.layoutResult !== 'verified');
const validLabel = value => typeof value === 'string' && /^[A-F0-9]{8}$/.test(value);

// Short labels let a worker spot a change of card, boot or project without
// copying the identifier. The same card has a different label in another tab.
function alias(windowId, value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(value)) return '';
  let hash = parseInt(windowId, 16);
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

function allowed(source, windowId) {
  const result = {};
  try {
    for (const key of ['cardId', 'bootId', 'projectId']) {
      const value = source?.[key];
      const label = windowId ? alias(windowId, value) : value;
      if (validLabel(label)) result[key] = label;
    }
    for (const [key, allowedValues] of Object.entries(fields)) {
      const value = source?.[key];
      if (allowedValues.has(value)) result[key] = value;
    }
    const revision = source?.revision;
    if (number(revision) && revision <= 0xffffffff) result.revision = revision;
    if (result.tabReason) {
      for (const key of ['tabCopies', 'tabMatches']) {
        if (number(source[key]) && source[key] <= 24) result[key] = source[key];
      }
    }
  } catch { /* diagnostics must never interrupt the caller */ }
  return result;
}

function restore(events) {
  if (!Array.isArray(events)) return [];
  return events.slice(-LIMIT).flatMap(event => {
    if (!event || !number(event.at) || event.at > 8640000000000000 || !number(event.elapsed)
      || !number(event.click) || !kinds.has(event.kind)
      || !(event.step === 'start' || steps.has(event.step) || validOutcome(event.kind, event.step))) return [];
    const { click, kind, at, step, elapsed } = event;
    const pause = canTimeEdit(kind) && step === 'timer'
      ? timerDetails(event.saveReason, event.pausedMs, event.counts, event.pauseCount, event.earlierCounts, event.betweenCounts) : {};
    const build = validBuild(event.studioBuild) ? { studioBuild: event.studioBuild } : {};
    return [{ click, kind, at, step, elapsed, ...build, ...allowed(event), ...pause }];
  });
}

function session() {
  try {
    const tab = globalThis.window;
    const storage = tab?.sessionStorage;
    // A popup can receive a copy of the opener's sessionStorage on launch.
    // Only discard this tab's inherited check, never touch the other window.
    if (tab?.opener && tab.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'navigate') {
      storage?.removeItem(KEY);
    }
    return storage;
  } catch { return null; }
}

function runningBuild() {
  try { return getRunningStudioRelease().buildNumber; } catch { return null; }
}

export function createCardActionTrail({ now = Date.now, storage = session(), studioBuild = runningBuild() } = {}) {
  // An older page may have recorded an issue before this tab reloaded.
  // Do not label a restored event with the build that reads it.
  const build = validBuild(studioBuild) ? { studioBuild } : {};
  let saved;
  try {
    const raw = storage?.getItem(KEY);
    if (raw && raw.length <= 65536) saved = JSON.parse(raw);
  } catch { /* An unreadable history starts empty. */ }
  const windowId = validLabel(saved?.windowId)
    ? saved.windowId : Math.floor(Math.random() * 4294967296).toString(16).padStart(8, '0').toUpperCase();
  let recent = restore(saved?.recent);
  let frozen = restore(saved?.frozen);
  let firstIssue = restore([saved?.firstIssue]).find(issue) || frozen.find(issue);
  let click = Math.max(0, ...recent.map(e => e.click), ...frozen.map(e => e.click));
  const pending = new Map();
  let pattern;
  // Only the latest writer can warn the returning editor. Its full target
  // stays in this closure, never in the persisted or displayed history.
  let lastStoredClick = 0;
  let failedLayout = null;
  function layoutIssueFor(status, projectGeneration) {
    if (projectGeneration !== undefined && (!Number.isSafeInteger(projectGeneration)
      || projectGeneration < 0 || failedLayout?.projectGeneration !== projectGeneration)) return '';
    return failedLayout && failedLayout.cardId === status.cardId && failedLayout.bootId === status.bootId
      && failedLayout.projectId === status.projectId && failedLayout.revision === status.projectRevision
      && failedLayout.projectFingerprint === status.projectFingerprint ? failedLayout.layoutResult : '';
  }
  const listeners = new Set();
  function publish() {
    try {
      if (recent.length) storage?.setItem(KEY, JSON.stringify({ windowId, recent, frozen, firstIssue }));
      else storage?.removeItem(KEY);
    } catch {
      try { storage.removeItem(KEY); } catch { /* keep the in-memory view */ }
      storage = null;
    }
    for (const listener of listeners) {
      try { listener(); } catch { /* observer failures stay local */ }
    }
  }
  function append(action, step, details, at) {
    const event = { at, click: action.click, kind: action.kind, step, elapsed: Math.max(0, at - action.start), ...build, ...details };
    recent.push(event);
    if (recent.length > LIMIT) recent.shift();
    if (issue(event)) {
      firstIssue ||= event;
      frozen = recent.filter(e => e.at >= at - 30000 && e.at <= at);
    }
    publish();
  }
  function begin(kind, context) {
    if (!kinds.has(kind)) return null;
    const id = Symbol();
    const action = { click: ++click, kind, start: now(), details: allowed(context, windowId) };
    pattern = canTimeEdit(kind) && action.details.screen === editScreen(kind) ? { id, action, count: 0, pauses: 0 } : null;
    // A local Layout edit is an observation. Unlike a tile preview it
    // has no tagged frame and cannot receive a success or failure reply.
    if (kind !== 'layout-edit') {
      if (pending.size >= LIMIT) pending.delete(pending.keys().next().value);
      pending.set(id, action);
    }
    append(action, 'start', action.details, action.start);
    return id;
  }
  function note(id, step, context) {
    const action = pending.get(id);
    if (action && steps.has(step)) append(action, step, allowed(context, windowId), now());
  }
  // The timer can outlive a successful frame receipt. Keep its notes on
  // that one press, never on a later action. Preserve the original receipt.
  function timer(id, saveReason, pausedMs, counts, earlierCounts, betweenCounts) {
    if (!pattern || pattern.id !== id || !saveReasonText(saveReason) || pattern.last === saveReason) return;
    if (pending.has(id)) { pattern.waiting = saveReason; return; }
    if (isPause(saveReason) && !isPause(pattern.last)) pattern.pauses++;
    pattern.last = saveReason;
    if (pattern.count >= 12) {
      // Repeated short waits must not bury the reason a two-minute save
      // took longer. Keep the first start and pause, latest reset and next start.
      const same = e => e.click === pattern.action.click && e.step === 'timer';
      const start = e => same(e) && e.saveReason === 'timer-set';
      const first = recent.findIndex(start);
      const pause = recent.findIndex(e => same(e) && isPause(e.saveReason));
      const latest = recent.findLastIndex(start);
      const reset = recent.findLastIndex(e => same(e) && timerResets.has(e.saveReason));
      const oldest = recent.findIndex((e, i) => same(e) && i !== first && i !== pause && i !== latest && i !== reset);
      if (oldest >= 0) recent.splice(oldest, 1);
    } else pattern.count++;
    append(pattern.action, 'timer', { screen: pattern.action.details.screen, saveReason,
      ...timerDetails(saveReason, pausedMs, counts, pattern.pauses, earlierCounts, betweenCounts) }, now());
  }
  function finish(id, outcome, context) {
    const action = pending.get(id);
    if (!action || !validOutcome(action.kind, outcome)) return;
    pending.delete(id);
    const details = allowed(context, windowId);
    if (pattern?.id === id && (outcome !== 'ok' || details.code !== 'frame-accepted')) pattern = null;
    // A reply can describe a different target from the start of the check.
    const base = action.details;
    if (details.cardId && details.cardId !== base.cardId) return append(action, outcome, details, now());
    if (details.bootId && details.bootId !== base.bootId) {
      delete base.projectId;
      delete base.revision;
    }
    if (details.projectId && details.projectId !== base.projectId) delete base.revision;
    const receipt = { ...base, ...details };
    const stored = action.kind === 'save' && outcome === 'ok' && details.code === 'stored';
    if (stored && action.click > lastStoredClick) {
      lastStoredClick = action.click;
      failedLayout = null;
    }
    append(action, outcome, receipt, now());
    if (pattern?.id === id && pattern.waiting) timer(id, pattern.waiting);
    // A layout copy finishes separately. Retain the exact playback receipt,
    // even if another save completes before that copy is read back.
    if (stored) {
      const check = {};
      let done = false;
      return { check, finish(result) {
        if (done || !recent.some(e => e.click === action.click && e.step === 'ok')) return;
        done = true;
        const { cardId, bootId, projectId, revision, screen, transport } = receipt;
        const layoutResult = result?.ok === true && typeof result.verifiedHead === 'string' && /^[a-f0-9]{64}$/i.test(result.verifiedHead) ? 'verified'
          : result?.reason === 'too-big' ? 'full'
          : result?.reason === 'svg-protected' ? 'svg-protected'
          : fields.layoutResult.has(check.issue) && check.issue !== 'verified' ? check.issue
          : ['card-changed', 'project-changed'].includes(result?.reason) ? 'changed'
          : ['head-conflict', 'full-project', 'different-project'].includes(result?.reason) ? 'protected'
          : 'unconfirmed';
        if (action.click === lastStoredClick && screen === 'card' && base.code === 'manual-save' && layoutResult !== 'verified') {
          // This document marker stays private to the tab, outside the recorded trail.
          failedLayout = { projectGeneration: context.projectGeneration, cardId: context.cardId, bootId: context.bootId, projectId: context.projectId,
            revision: context.revision, projectFingerprint: context.projectFingerprint, layoutResult };
        }
        append(action, 'layout', allowed({ cardId, bootId, projectId, revision, screen, transport,
          layoutResult, layoutStage: check.stage }), now());
      } };
    }
  }
  function clear() {
    recent = [];
    frozen = [];
    firstIssue = undefined;
    pending.clear();
    failedLayout = null;
    pattern = null;
    publish();
  }
  return { begin, note, timer, finish, clear, layoutIssueFor,
    read: () => ({ windowId, recent: recent.map(e => ({ ...e })), frozen: frozen.map(e => ({ ...e })),
      firstIssue: firstIssue && { ...firstIssue }, persistent: !!storage }),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
}

let shared;
const trail = () => shared ||= createCardActionTrail();
export const beginCardAction = (kind, context) => trail().begin(kind, context);
export const noteCardAction = (id, step, context) => trail().note(id, step, context);
export const noteCardTimer = (id, reason, pausedMs, counts, earlierCounts, betweenCounts) => {
  if (id) trail().timer(id, reason, pausedMs, counts, earlierCounts, betweenCounts);
};
export const finishCardAction = (id, outcome, context) => trail().finish(id, outcome, context);
export const readCardActionTrail = () => trail().read();
export const layoutIssueFor = (status, projectGeneration) => trail().layoutIssueFor(status, projectGeneration);
export const subscribeCardActionTrail = listener => trail().subscribe(listener);
export const clearCardActionTrail = () => trail().clear();

function describe(event) {
  const { at, click, kind, step, elapsed, cardId, bootId, projectId, revision, patternId, transport, screen, code } = event;
  return [new Date(at).toISOString(), '#' + click, kind, step, '+' + elapsed + 'ms', screen, transport,
    event.studioBuild && 'Studio ' + event.studioBuild,
    cardId && 'card ' + cardId, bootId && 'boot ' + bootId, projectId && 'project ' + projectId,
    revision != null && 'rev ' + revision, patternId, code, saveReasonText(event.saveReason), tabReasonText(event),
    event.pausedMs && (event.pausedMs / 1000).toFixed(1) + ' s paused', layoutSummary(event)].filter(Boolean).join(' · ');
}

// Only combine adjacent receipts when the countdown led straight to the
// automatic save of this exact edit. Missing history is not a measurement.
// A verified save can have a new boot and revision. The layout receipt
// must then refer to the new ones, never another installation.
export function recentSaveTiming(snapshot) {
  const events = restore(snapshot?.recent);
  const last = events.at(-1);
  if (last?.kind !== 'save' || !['ok', 'layout', 'failed', 'blocked'].includes(last.step)) return null;
  const index = events.findLastIndex(e => e.click === last.click && e.kind === 'save' && e.step === 'start');
  const save = events[index], due = events[index - 1];
  if (save?.code !== 'quiet-save' || due?.step !== 'timer' || save.screen !== editScreen(due.kind) || due.screen !== save.screen
    || !canTimeEdit(due.kind) || due.saveReason !== 'timer-due' || due.click + 1 !== save.click
    || save.at < due.at || save.at - due.at > 1000) return null;
  const edit = events.slice(0, index).filter(e => e.click === due.click && e.kind === due.kind);
  const press = edit[0];
  const layout = due.kind === 'layout-edit';
  const accepted = layout ? undefined : edit.find(e => e.step === 'ok' && e.code === 'frame-accepted');
  const target = ['cardId', 'bootId', 'projectId', 'revision', 'transport'];
  if (press?.step !== 'start' || press.screen !== save.screen || (!layout && !accepted) ||
    !target.every(key => press[key] != null && (!accepted || press[key] === accepted[key]) && press[key] === save[key])
    || (accepted && accepted.at < press.at) || due.at < (accepted || press).at || last.at < save.at
    || last.cardId !== press.cardId || last.projectId !== press.projectId) return null;
  const stored = events.find(e => e.click === save.click && e.kind === 'save' && e.step === 'ok' && e.code === 'stored');
  if (last.step === 'layout' || last.step === 'ok') {
    if (!stored || stored.at < save.at || stored.at > last.at ||
      !target.every(key => stored[key] != null && stored[key] === last[key])) return null;
  }
  const verified = last.step === 'layout' && last.layoutResult === 'verified';
  const firstPause = due.pauseCount && edit.find(e => e.step === 'timer' && isPause(e.saveReason));
  const reset = edit.findLast(e => timerResets.has(e.saveReason) && (e.saveReason !== 'timer-restart' || e.elapsed > (accepted || press).elapsed));
  const result = layoutSummary(last) || (stored ? 'Playback saved. Offline layout unconfirmed.'
    : last.step === 'blocked' ? 'Save blocked. Storage unconfirmed.' : 'Save failed. Storage unconfirmed.');
  return {
    cardId: press.cardId, kind: press.kind, patternId: press.kind === 'pattern' ? press.patternId : undefined, verified, result,
    totalMs: last.at - press.at, firstFrameMs: accepted?.elapsed, untilWriteMs: save.at - press.at,
    pausedMs: due.pausedMs, playbackMs: stored?.elapsed ?? null, completionMs: last.elapsed,
    ...(firstPause && firstPause.elapsed <= due.elapsed && { firstPauseMs: firstPause.elapsed, pauseCount: due.pauseCount }),
    reset: reset && saveReasonText(reset.saveReason), resetAt: reset?.elapsed, counts: due.counts,
    ...(reset && !layout && due.earlierCounts !== undefined && { earlierCounts: due.earlierCounts }),
    ...(reset && !layout && due.earlierCounts && { betweenCounts: due.betweenCounts }),
  };
}

export function cardActionLabel(snapshot, id) {
  return validLabel(snapshot?.windowId) ? alias(snapshot.windowId, id) : '';
}

const seconds = ms => (ms / 1000).toFixed(1) + ' s';
export const pauseText = timing => timing.pauseCount + (timing.pauseCount === 1 ? ' pause' : ' pauses')
  + (timing.kind === 'layout-edit' ? ' since edit' : ' since selection') + ' · First at ' + seconds(timing.firstPauseMs);
export const timingHeading = timing => (timing.kind === 'layout-edit' ? 'Layout edit' : 'Selection')
  + (timing.verified ? ' to verification' : ' to last report') + ' · ' + seconds(timing.totalMs);

export function formatCardActionTrail(snapshot = readCardActionTrail()) {
  const recent = restore(snapshot.recent);
  const frozen = restore(snapshot.frozen);
  const lines = ['Lightweaver · Window ' + (validLabel(snapshot.windowId) ? snapshot.windowId : 'unknown')];
  const timing = recentSaveTiming(snapshot);
  if (timing) lines.push(timingHeading(timing),
    [timing.firstFrameMs != null && 'First frame ' + timing.firstFrameMs + ' ms', 'Save began after ' + seconds(timing.untilWriteMs),
      timing.pausedMs && 'Paused ' + seconds(timing.pausedMs), 'Save step ' + seconds(timing.completionMs)].filter(Boolean).join(' · '));
  if (timing?.pauseCount) lines.push(pauseText(timing));
  if (timing?.earlierCounts !== undefined) lines.push(earlierPreviewText(timing.earlierCounts));
  const between = betweenPreviewText(timing?.betweenCounts);
  if (between) lines.push(between);
  if (timing?.counts) lines.push('Final preview · ' + frameCountText(timing.counts));
  if (timing?.counts?.frameTimeouts) lines.push(frameTimeoutText(timing.counts));
  const failure = frozen.at(-1);
  const first = restore([snapshot.firstIssue])[0];
  if (first && first.click !== failure?.click && issue(first)) {
    lines.push('First issue in this tab · ' + describe(first));
  }
  if (failure) lines.push('Last issue · preceding 30 seconds', ...frozen.map(describe));
  const later = failure ? recent.slice(recent.findLastIndex(e => e.click === failure.click && e.step === failure.step) + 1) : recent;
  if (later.length) lines.push(failure ? 'Since then' : 'Recent actions', ...later.map(describe));
  return lines.join('\n');
}
