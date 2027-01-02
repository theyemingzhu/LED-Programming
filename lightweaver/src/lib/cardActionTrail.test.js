import test from 'node:test';
import assert from 'node:assert/strict';
import { createCardActionTrail, createFrameCountSnapshot, formatCardActionTrail, frameCountDelta, recentSaveTiming, startPreviewCounts } from './cardActionTrail.js';

function bench() {
  let at = 1700000000000, raw = '';
  const storage = {
    getItem: () => raw, setItem: (_, next) => { raw = next; }, removeItem: () => { raw = ''; },
  };
  const load = () => createCardActionTrail({ storage, now: () => at });
  return { trail: load(), load, storage, advance: ms => { at += ms; }, raw: () => raw };
}

test('a draft switch reports bounded local comparisons and fixed reasons without project data', () => {
  const b = bench(), t = b.trail;
  t.finish(t.begin('switch'), 'draft', { code: 'mismatch', tabReason: 'layout-differs', tabCopies: 3, tabMatches: 2 });
  t.finish(t.begin('switch'), 'draft', { code: 'mismatch', tabReason: 'Private copy', tabCopies: 25, tabMatches: -1 });
  const saved = b.load().read();
  assert.match(formatCardActionTrail(saved), /Saved layout differs from playback · Browser copies 3 · Playback matches 2/);
  assert.doesNotMatch(b.raw(), /Private copy|"tabCopies":25|"tabMatches":-1/);
});

test('save timer notes follow one accepted edit, stay bounded and stop at a new action or Clear', () => {
  const b = bench(), t = b.trail;
  const press = () => t.begin('pattern', { screen: 'pattern', cardId: 'private-card', projectId: 'secret-piece' });
  const id = press();
  t.finish(id, 'ok', { code: 'frame-accepted' });
  b.advance(110000);
  t.timer(id, 'frame-wait');
  t.timer(id, 'frame-wait');
  t.timer(id, 'Private network password');
  assert.deepEqual(t.read().recent.map(e => [e.click, e.step]), [[1, 'start'], [1, 'ok'], [1, 'timer']]);
  assert.equal(t.read().recent.at(-1).elapsed, 110000);
  assert.match(formatCardActionTrail(b.load().read()), /waiting for a frame/i);
  for (let i = 0; i < 20; i++) {
    t.timer(id, 'frame-resume');
    t.timer(id, 'frame-wait');
  }
  assert.ok(t.read().recent.length <= 14);
  assert.equal(t.read().recent[1].code, 'frame-accepted');
  assert.deepEqual(t.read().frozen, []);
  assert.doesNotMatch(b.raw(), /private-card|secret-piece|Private network/);
  const next = press();
  t.timer(id, 'frame-resume');
  assert.equal(t.read().recent.at(-1).click, 2);
  t.finish(next, 'ok', { code: 'preview-only' });
  t.timer(next, 'frame-wait');
  assert.equal(t.read().recent.at(-1).code, 'preview-only');
  const last = press();
  t.finish(last, 'ok', { code: 'frame-accepted' });
  const reloaded = b.load();
  reloaded.timer(last, 'frame-wait');
  assert.equal(reloaded.read().recent.at(-1).step, 'ok');
  t.clear();
  t.timer(last, 'frame-wait');
  assert.deepEqual(t.read().recent, []);
});

test('a long save keeps the start and the latest clock reset through repeated short frame waits', () => {
  const b = bench(), t = b.trail;
  const id = t.begin('pattern', { screen: 'pattern' });
  t.finish(id, 'ok', { code: 'frame-accepted' });
  b.advance(500);
  t.timer(id, 'timer-set');
  b.advance(90_000);
  t.timer(id, 'new-stream');
  b.advance(20_000);
  t.timer(id, 'stream-reset');
  // A second publication while the connection is down adds no information
  // about what caused the previous countdown to end.
  b.advance(500);
  t.timer(id, 'no-deadline');
  b.advance(2000);
  t.timer(id, 'timer-set');
  for (let i = 0; i < 15; i++) {
    b.advance(6000);
    t.timer(id, 'frame-wait');
    b.advance(1800);
    t.timer(id, 'frame-resume');
  }
  t.timer(id, 'timer-due', 27_000);
  const notes = b.load().read().recent.filter(e => e.step === 'timer');
  assert.equal(notes.length, 12);
  assert.equal(notes[0].elapsed, 500);
  assert.equal(notes.find(e => e.saveReason === 'frame-wait').elapsed, 119_000);
  assert.equal(notes.at(-1).pauseCount, 15);
  assert.ok(notes.some(e => e.saveReason === 'stream-reset' && e.elapsed === 110_500));
  assert.ok(notes.some(e => e.saveReason === 'timer-set' && e.elapsed === 113_000));
  assert.deepEqual(notes.slice(-3).map(e => e.saveReason), ['frame-wait', 'frame-resume', 'timer-due']);
  assert.match(formatCardActionTrail(b.load().read()), /Save countdown reached its deadline · 27\.0 s paused/);
});

test('Recent check keeps only the fixed explanation when preview permission ends a countdown', () => {
  const b = bench(), t = b.trail;
  const id = t.begin('layout-edit', { screen: 'layout', cardId: 'private-card' });
  t.timer(id, 'timer-set');
  b.advance(100_000);
  t.timer(id, 'preview-permission', undefined, { error: 'not for the trail' });
  t.timer(id, 'timer-set');
  for (let i = 0; i < 12; i++) {
    t.timer(id, 'frame-wait');
    t.timer(id, 'frame-resume');
  }
  const log = b.load().read();
  assert.equal(log.recent.find(e => e.saveReason === 'preview-permission')?.elapsed, 100_000);
  assert.match(formatCardActionTrail(log), /could no longer confirm preview permission/);
  assert.doesNotMatch(b.raw(), /not for the trail|private-card/);
});

test('timer durations are bounded numbers on the deadline only', () => {
  for (const pausedMs of [-1, 30_001, NaN, 'private', {}, 0]) {
    const b = bench(), t = b.trail;
    const id = t.begin('pattern', { screen: 'pattern' });
    t.finish(id, 'ok', { code: 'frame-accepted' });
    t.timer(id, 'timer-set', 2000);
    t.timer(id, 'timer-due', pausedMs);
    assert.doesNotMatch(b.raw(), /pausedMs|private/);
    const saved = t.read();
    saved.recent.at(-1).pausedMs = pausedMs;
    assert.doesNotMatch(formatCardActionTrail(saved), /s paused|private/);
  }
});

function quietSave({ changed = {}, outcome = 'ok', delay = 0, manual = false, otherPress = false, copy = true, counts, earlierCounts, betweenCounts, composition = false, pause = false, layoutEdit = false } = {}) {
  const b = bench(), t = b.trail;
  const target = { screen: 'pattern', transport: 'direct', cardId: 'private-card', bootId: 'before', projectId: 'private-project', revision: 3 };
  if (layoutEdit) target.screen = 'layout';
  const pattern = layoutEdit ? t.begin('layout-edit', target)
    : composition ? t.begin('composition', target) : t.begin('pattern', { ...target, patternId: 'aurora' });
  b.advance(450);
  if (!layoutEdit) t.finish(pattern, 'ok', { code: 'frame-accepted' });
  t.timer(pattern, 'timer-set');
  if (pause) {
    b.advance(2050);
    t.timer(pattern, 'frame-wait');
    t.timer(pattern, 'frame-wait');
    b.advance(100);
    t.timer(pattern, 'stream-reset');
    t.timer(pattern, 'timer-set');
    b.advance(300);
    t.timer(pattern, 'frame-wait');
    t.timer(pattern, 'frame-resume');
  }
  if (earlierCounts !== undefined) {
    b.advance(3000);
    t.timer(pattern, 'timer-restart');
    b.advance(250);
    t.timer(pattern, 'preview-ready');
  }
  b.advance(145476);
  t.timer(pattern, 'timer-due', 25_476, counts, earlierCounts, betweenCounts);
  if (otherPress) t.finish(t.begin('switch'), 'ok');
  b.advance(delay);
  const save = t.begin('save', { ...target, code: manual ? 'manual-save' : 'quiet-save', ...changed });
  b.advance(8844);
  if (outcome === 'ok') {
    const receipt = { ...target, ...changed, code: 'stored', bootId: 'after', revision: 4 };
    t.note(save, 'verified', receipt);
    const layout = t.finish(save, 'ok', receipt);
    b.advance(2623);
    if (copy) layout.finish({ ok: true, verifiedHead: 'f'.repeat(64) });
  } else t.finish(save, outcome, { code: 'unconfirmed' });
  return b.load().read();
}

test('Layout tracks an edit and its own automatic save without attributing an earlier frame or pattern to Undo', () => {
  const counts = { accepted: 95, missed: 1, timeouts: 1, httpErrors: 0, gaps: 1 };
  const log = quietSave({ layoutEdit: true, pause: true, counts });
  const timing = recentSaveTiming(log);
  assert.equal(timing?.kind, 'layout-edit');
  assert.equal(timing.firstFrameMs, undefined);
  assert.equal(timing.untilWriteMs, 148376);
  assert.equal(timing.verified, true);
  assert.deepEqual(timing.counts, counts);
  assert.match(timing.reset, /reconnects/);
  const summary = formatCardActionTrail(log);
  assert.match(summary, /Layout edit to verification/);
  assert.match(summary, /2 pauses since edit/);
  assert.match(summary, /95 frames accepted/);
  assert.doesNotMatch(summary, /First frame|frame-accepted|private-|aurora|undefined/);
  for (const changed of [{ cardId: 'another' }, { bootId: 'other' }, { projectId: 'other' },
    { revision: 4 }, { transport: 'bridge' }, { screen: 'pattern' }]) {
    assert.equal(recentSaveTiming(quietSave({ layoutEdit: true, changed })), null);
  }
  for (const options of [{ delay: 3000 }, { otherPress: true }, { manual: true }]) {
    assert.equal(recentSaveTiming(quietSave({ layoutEdit: true, ...options })), null);
  }
});

test('Layout explains a missing save deadline with bounded, private notes even before a write', () => {
  const b = bench(), t = b.trail;
  const edit = t.begin('layout-edit', { screen: 'layout', projectId: 'private-piece', raw: 'secret' });
  t.timer(edit, 'no-deadline');
  t.timer(edit, 'no-deadline');
  t.timer(edit, 'unexpected input');
  assert.match(formatCardActionTrail(b.load().read()), /Changes pending with no save deadline/);
  assert.equal(t.read().recent.length, 2);
  for (let i = 0; i < 25; i++) { t.timer(edit, 'timer-set'); t.timer(edit, 'frame-wait'); }
  assert.equal(b.load().read().recent.length, 13);
  assert.doesNotMatch(b.raw(), /private-piece|secret|unexpected input/);
  t.begin('switch');
  t.timer(edit, 'timer-due');
  assert.equal(t.read().recent.at(-1).kind, 'switch');
});

test('all reported pauses span resets but duration covers only the last countdown', () => {
  const log = quietSave({ composition: true, pause: true });
  const timing = recentSaveTiming(log);
  assert.equal(timing.pauseCount, 2);
  assert.equal(timing.firstPauseMs, 2500);
  assert.equal(timing.pausedMs, 25476);
  assert.match(formatCardActionTrail(log), /2 pauses since selection · First at 2\.5 s/);
  const due = log.recent.find(e => e.saveReason === 'timer-due');
  for (const pauseCount of [undefined, 'private', 0, 1.5, -1, 1_000_001]) {
    due.pauseCount = pauseCount;
    assert.equal(recentSaveTiming(log).firstPauseMs, undefined);
    assert.doesNotMatch(formatCardActionTrail(log), /First at|private/);
  }
});

test('a saved composition has its own quiet timing without a single pattern or project name', () => {
  const counts = { accepted: 88, missed: 2, timeouts: 1, httpErrors: 0, gaps: 3, slowSends: 1, lateStarts: 1 };
  const log = quietSave({ composition: true, counts });
  const timing = recentSaveTiming(log);
  assert.equal(timing?.totalMs, 157393);
  assert.equal(timing.pausedMs, 25476);
  assert.deepEqual(timing.counts, counts);
  assert.equal(timing.patternId, undefined);
  assert.match(formatCardActionTrail(log), /composition · start/);
  assert.doesNotMatch(formatCardActionTrail(log), /private-|aurora|TEST/);
  for (const changed of [{ cardId: 'another' }, { bootId: 'other' }, { projectId: 'other' },
    { revision: 4 }, { transport: 'bridge' }]) assert.equal(recentSaveTiming(quietSave({ composition: true, changed })), null);
  for (const options of [{ delay: 3000 }, { otherPress: true }, { manual: true }]) {
    assert.equal(recentSaveTiming(quietSave({ composition: true, ...options })), null);
  }
  log.recent[0].kind = 'pattern';
  assert.equal(recentSaveTiming(log), null);
});

test('a quiet save reports from selection through layout verification, without exposing the actual target', () => {
  const log = quietSave();
  const timing = recentSaveTiming(log);
  assert.equal(timing.totalMs, 157393);
  assert.equal(timing.firstFrameMs, 450);
  assert.equal(timing.untilWriteMs, 145926);
  assert.equal(timing.pausedMs, 25476);
  assert.equal(timing.playbackMs, 8844);
  assert.equal(timing.completionMs, 11467);
  assert.equal(timing.patternId, 'aurora');
  assert.equal(timing.result, 'Playback saved. Offline layout verified.');
  assert.doesNotMatch(JSON.stringify(timing), /private-|before|after/);
  assert.match(formatCardActionTrail(log), /Selection to verification · 157\.4 s/);
  assert.equal(recentSaveTiming(quietSave({ copy: false })).result, 'Playback saved. Offline layout unconfirmed.');
  assert.equal(recentSaveTiming(quietSave({ outcome: 'blocked' })).result, 'Save blocked. Storage unconfirmed.');
  assert.equal(recentSaveTiming(quietSave({ outcome: 'failed' })).playbackMs, null);
});

test('starting a preview is distinct from a countdown restart, with the actual time limit on the latter', () => {
  const log = quietSave();
  const note = log.recent.find(e => e.saveReason === 'timer-set');
  note.saveReason = 'preview-ready';
  assert.equal(recentSaveTiming(log).reset, undefined);
  assert.match(formatCardActionTrail(log), /first preview/i);
  for (const [cause, message] of [['frame-limit', /5 seconds/], ['renderer-limit', /10 seconds/], ['pause-limit', /30 seconds/]]) {
    note.saveReason = cause;
    assert.match(recentSaveTiming(log).reset, message);
    assert.match(formatCardActionTrail(log), message);
  }
});

test('only count activity since this edit, discard counters from a restarted stream', () => {
  const initial = { accepted: 13, missed: 6, timeouts: 2, httpErrors: 1, gaps: 3 };
  const end = { accepted: 23, missed: 8, timeouts: 2, httpErrors: 2, gaps: 4 };
  assert.deepEqual(frameCountDelta(initial, end), { accepted: 10, missed: 2, timeouts: 0, httpErrors: 1, gaps: 1 });
  assert.equal(frameCountDelta(end, initial), undefined);
  assert.equal(frameCountDelta(initial, null), undefined);
  assert.equal(frameCountDelta(undefined, end), undefined);
});

test('time spent sending and before sending is reported only for measured gaps on this edit', () => {
  const before = { accepted: 54, missed: 3, timeouts: 1, httpErrors: 1, gaps: 8, slowSends: 2, lateStarts: 4 };
  const after = { ...before, accepted: 103, gaps: 12, slowSends: 3, lateStarts: 6 };
  const counts = frameCountDelta(before, after);
  assert.equal(counts.slowSends, 1);
  assert.equal(counts.lateStarts, 2);
  const report = formatCardActionTrail(quietSave({ counts }));
  assert.match(report, /4 long gaps · 1 during send · 2 before send · 1 undetermined/);
  for (const invalid of [{ slowSends: -1 }, { slowSends: 'private' }, { lateStarts: 7 }, { lateStarts: null }]) {
    const report = formatCardActionTrail(quietSave({ counts: { ...counts, ...invalid } }));
    assert.doesNotMatch(report, /during send|before send|private/);
  }
});

test('count gaps containing timeouts and the longest gap on this edit only, never copy the history', () => {
  const before = { accepted: 40, missed: 4, timeouts: 3, httpErrors: 0, gaps: 2, timeoutGaps: 1 };
  const after = { accepted: 77, missed: 7, timeouts: 5, httpErrors: 0, gaps: 4, timeoutGaps: 2, recentGaps: [9000, 4400, 1560, 2400] };
  const counts = frameCountDelta(before, after);
  assert.deepEqual(counts, { accepted: 37, missed: 3, timeouts: 2, httpErrors: 0, gaps: 2, timeoutGaps: 1, longestGapMs: 2400 });
  assert.equal(frameCountDelta(before, { ...after, recentGaps: [2400] }).longestGapMs, undefined);
  const log = quietSave({ counts: { ...counts, recentGaps: ['private'] } });
  assert.deepEqual(recentSaveTiming(log).counts, counts);
  assert.match(formatCardActionTrail(log), /1 gap with a timeout · Longest gap 2\.4 s/);
  assert.doesNotMatch(JSON.stringify(log), /recentGaps|private/);
  for (const value of [0, 1.2, -10, 1_000_001, 'private']) {
    const invalid = quietSave({ counts: { ...counts, longestGapMs: value, timeoutGaps: value || 3 } });
    assert.doesNotMatch(formatCardActionTrail(invalid), /with a timeout|Longest gap|private/);
  }
});

test('frame timeout details only describe the measured interval and never expose request data', () => {
  const start = { accepted: 1, missed: 1, timeouts: 1, httpErrors: 0, gaps: 0,
    frameTimeouts: 1, afterHeaders: 0, withStatus: 1, withPermission: 0 };
  const end = { ...start, accepted: 48, missed: 5, timeouts: 5, frameTimeouts: 4,
    afterHeaders: 1, withStatus: 3, withPermission: 1, host: 'private' };
  const counts = frameCountDelta(start, end);
  const report = formatCardActionTrail(quietSave({ counts }));
  assert.match(report, /3 frame timeouts · 1 after headers · 2 overlapped a status check · 1 overlapped a permission request/);
  assert.doesNotMatch(report, /private/);
  for (const invalid of [{ frameTimeouts: 5 }, { withStatus: 4 }, { withPermission: -1 }, { afterHeaders: 'private' }]) {
    const log = quietSave({ counts: { ...counts, ...invalid } });
    assert.doesNotMatch(formatCardActionTrail(log), /after headers|overlapped|private/);
    assert.equal(recentSaveTiming(log).counts.timeouts, 4);
  }
});

test('show only the measured early frame deadlines, bounded by missing headers', () => {
  const start = { accepted: 1, missed: 1, timeouts: 1, httpErrors: 0, gaps: 0,
    frameTimeouts: 1, afterHeaders: 0, withStatus: 0, withPermission: 0, newerFrameTimeouts: 1 };
  const end = { ...start, accepted: 74, missed: 6, timeouts: 6, frameTimeouts: 6, afterHeaders: 2, newerFrameTimeouts: 4 };
  const counts = frameCountDelta(start, end);
  assert.equal(counts.newerFrameTimeouts, 3);
  assert.match(formatCardActionTrail(quietSave({ counts })), /3 timed out early with a newer picture ready/);
  for (const value of [-1, 4, 1.5, 'private', undefined]) {
    const report = formatCardActionTrail(quietSave({ counts: { ...counts, newerFrameTimeouts: value } }));
    assert.match(report, /5 frame timeouts/);
    assert.doesNotMatch(report, /newer picture|private/);
  }
});

test('the last check counts only this countdown, even with overlapping requests and no long gap', () => {
  const start = { accepted: 80, missed: 8, timeouts: 8, httpErrors: 0, gaps: 1,
    frameTimeouts: 8, afterHeaders: 1, withStatus: 0, withPermission: 0, newerFrameTimeouts: 1,
    samePictureTimeouts: 3, noQueuedPictureTimeouts: 1, changedOwnerTimeouts: 1, linkNotWarmTimeouts: 0, ineligibleTimeouts: 1 };
  const end = { ...start, accepted: 2011, missed: 16, timeouts: 16, frameTimeouts: 16,
    afterHeaders: 2, withStatus: 2, withPermission: 1, newerFrameTimeouts: 2,
    samePictureTimeouts: 5, noQueuedPictureTimeouts: 2, changedOwnerTimeouts: 2, linkNotWarmTimeouts: 1, ineligibleTimeouts: 2 };
  const counts = frameCountDelta(start, end);
  assert.deepEqual(counts, { accepted: 1931, missed: 8, timeouts: 8, httpErrors: 0, gaps: 0,
    frameTimeouts: 8, afterHeaders: 1, withStatus: 2, withPermission: 1, newerFrameTimeouts: 1,
    samePictureTimeouts: 2, noQueuedPictureTimeouts: 1, changedOwnerTimeouts: 1, linkNotWarmTimeouts: 1, ineligibleTimeouts: 1 });
  const reloaded = quietSave({ counts });
  assert.deepEqual(recentSaveTiming(reloaded).counts, counts);
  const report = formatCardActionTrail(reloaded);
  assert.match(report, /8 frame timeouts · 1 after headers · 2 overlapped a status check · 1 overlapped a permission request/);
  assert.match(report, /At the last check before timeout · 2 unchanged pictures · 1 with no picture queued · 1 with a changed source or control · 1 while waiting for four quick replies · 1 needing the full wait/);

  // Never carry a previous reason across a restart or a missing older baseline.
  for (const initial of [undefined, -1, 'private', 6]) {
    const delta = frameCountDelta({ ...start, samePictureTimeouts: initial }, end);
    assert.equal(delta.frameTimeouts, 8);
    assert.doesNotMatch(formatCardActionTrail(quietSave({ counts: delta })), /last check|private/);
  }
});

test('first timeout names only the observed last check, and older or invalid groups add no report text', () => {
  const base = { accepted: 1931, missed: 1, timeouts: 1, httpErrors: 0, gaps: 1,
    frameTimeouts: 1, afterHeaders: 0, withStatus: 0, withPermission: 0 };
  const counts = { ...base, samePictureTimeouts: 1, noQueuedPictureTimeouts: 0, changedOwnerTimeouts: 0, linkNotWarmTimeouts: 0, ineligibleTimeouts: 0 };
  const sample = quietSave({ counts: { ...counts, waitReason: 'private', host: 'private' } });
  const report = formatCardActionTrail(sample);
  assert.match(report, /At the last check before timeout · 1 unchanged picture(?!s)/);
  assert.doesNotMatch(report, /queued|changed source|quick replies|full wait|private/);
  assert.doesNotMatch(JSON.stringify(sample), /private|waitReason/);
  for (const invalid of [base, ...[-1, 0, 1.5, 'private', undefined, 1_000_001].map(samePictureTimeouts => ({ ...counts, samePictureTimeouts })),
    { ...counts, noQueuedPictureTimeouts: 1 }, { ...counts, newerFrameTimeouts: 1 }, { ...counts, afterHeaders: 1 }]) {
    const log = quietSave({ counts: invalid });
    assert.match(formatCardActionTrail(log), /1 frame timeout/);
    assert.doesNotMatch(formatCardActionTrail(log), /last check|private/);
    assert.equal(recentSaveTiming(log).counts.samePictureTimeouts, undefined);
  }
  sample.recent.find(e => e.saveReason === 'timer-due').counts.changedOwnerTimeouts = 'private';
  assert.doesNotMatch(formatCardActionTrail(sample), /last check|private/);
});

test('an early timeout and a full wait can share one interval without assigning either to a particular gap', () => {
  const counts = { accepted: 1200, missed: 2, timeouts: 2, httpErrors: 0, gaps: 1, timeoutGaps: 1, longestGapMs: 2300,
    frameTimeouts: 2, afterHeaders: 0, withStatus: 0, withPermission: 0, newerFrameTimeouts: 1,
    samePictureTimeouts: 0, noQueuedPictureTimeouts: 0, changedOwnerTimeouts: 0, linkNotWarmTimeouts: 1, ineligibleTimeouts: 0 };
  const report = formatCardActionTrail(quietSave({ counts }));
  assert.match(report, /1 gap with a timeout · Longest gap 2\.3 s/);
  assert.match(report, /1 timed out early with a newer picture ready/);
  assert.match(report, /At the last check before timeout · 1 while waiting for four quick replies/);
  assert.doesNotMatch(report, /unchanged picture|queued|changed source|needing the full wait/);
});

test('Recent check retains only measured, compatible frame timeout intervals after reopening', () => {
  const counts = { accepted: 1200, missed: 2, timeouts: 2, httpErrors: 0, gaps: 1, timeoutGaps: 1,
    frameTimeouts: 2, afterHeaders: 0, withStatus: 0, withPermission: 0, frameTimeoutIntervals: 1 };
  const paired = quietSave({ counts });
  assert.equal(recentSaveTiming(paired).counts.frameTimeoutIntervals, 1);
  assert.match(formatCardActionTrail(paired), /No frame was confirmed between those two timeouts\./);
  const split = { ...counts, frameTimeoutIntervals: 2 };
  assert.match(formatCardActionTrail(quietSave({ counts: split })), /At least one frame was confirmed between those two timeouts\./);
  const many = { ...split, frameTimeouts: 3, timeouts: 3, missed: 3 };
  assert.match(formatCardActionTrail(quietSave({ counts: many })), /Frame timeouts occurred in 2 intervals between confirmed frames\./);
  for (const bad of [
    ...[undefined, null, 'private', -1, 0, 1.5, 3, 1_000_001].map(frameTimeoutIntervals => ({ ...counts, frameTimeoutIntervals })),
    { ...split, accepted: 1 }, { ...counts, gaps: 2, timeoutGaps: 2 }, { ...counts, withStatus: 3 },
    { ...counts, timeouts: 3, missed: 3 }, { ...counts, timeoutGaps: undefined },
    { ...split, gaps: 2, timeoutGaps: 1, accepted: 2 }, { ...counts, frameTimeouts: 1 },
  ]) {
    const log = quietSave({ counts: bad });
    assert.equal(recentSaveTiming(log).counts.frameTimeoutIntervals, undefined);
    assert.doesNotMatch(formatCardActionTrail(log), /between those two|intervals between|private/);
  }
  paired.recent.find(e => e.saveReason === 'timer-due').counts.frameTimeoutIntervals = 'private';
  assert.doesNotMatch(formatCardActionTrail(paired), /between those two|private/);
});

test('only count confirmed frame number recoveries inside the measured timeout interval', () => {
  const start = { accepted: 1, missed: 1, timeouts: 1, httpErrors: 0, gaps: 0,
    frameTimeouts: 1, afterHeaders: 0, withStatus: 0, withPermission: 0, sequenceRecoveries: 1 };
  const end = { ...start, accepted: 5, missed: 4, timeouts: 4, frameTimeouts: 4, sequenceRecoveries: 3 };
  const counts = frameCountDelta(start, end);
  const report = formatCardActionTrail(quietSave({ counts }));
  assert.match(report, /3 frame timeouts/);
  assert.match(report, /2 frame number mismatches resolved/);
  for (const value of [-1, 0, 4, 0.5, 'private', undefined]) {
    const text = formatCardActionTrail(quietSave({ counts: { ...counts, sequenceRecoveries: value } }));
    assert.doesNotMatch(text, /mismatch|private/);
    assert.match(text, /3 frame timeouts/);
  }
  assert.doesNotMatch(formatCardActionTrail(quietSave({ counts: { ...counts, accepted: 1 } })), /mismatch/);
});

test('interrupted frame replies stay distinct from timeouts on the same preview and after reopening', () => {
  const start = { accepted: 3, missed: 2, timeouts: 1, httpErrors: 0, gaps: 0,
    interruptedReplies: 1, sequenceRecoveries: 2 };
  const end = { ...start, accepted: 4, missed: 3, interruptedReplies: 2, sequenceRecoveries: 3 };
  const counts = frameCountDelta(start, end);
  const log = quietSave({ counts });
  assert.equal(recentSaveTiming(log).counts.interruptedReplies, 1);
  const report = formatCardActionTrail(log);
  assert.match(report, /1 interrupted frame reply/);
  assert.match(report, /1 frame number mismatch resolved/);
  assert.match(report, /0 timed out/);
  assert.doesNotMatch(report, /after headers|frame timeout/);
  for (const invalid of [-1, 0, 2, 0.5, 'private', undefined]) {
    const changed = quietSave({ counts: { ...counts, interruptedReplies: invalid } });
    assert.doesNotMatch(formatCardActionTrail(changed), /mismatch|interrupted frame|private/);
  }
  for (const conflict of [{ httpErrors: 1 }, { timeouts: 1 }]) {
    const changed = quietSave({ counts: { ...counts, ...conflict } });
    assert.doesNotMatch(formatCardActionTrail(changed), /mismatch|interrupted frame/);
  }
});

test('a quiet restart reports the earlier measured misses apart from its clean final preview after reload', () => {
  const counts = { accepted: 48, missed: 0, timeouts: 0, httpErrors: 0, gaps: 0 };
  const earlier = { ...counts, accepted: 19, missed: 2, beforeReplyErrors: 1, unreadableReplies: 1 };
  const log = quietSave({ counts, earlierCounts: { ...earlier, source: 'private', driver: 'private' } });
  assert.deepEqual(recentSaveTiming(log).counts, counts);
  assert.deepEqual(recentSaveTiming(log).earlierCounts, earlier);
  const report = formatCardActionTrail(log);
  assert.match(report, /Earlier preview · 19 frames accepted · 2 unconfirmed · 0 timed out · 0 HTTP errors · 1 before a reply · 1 unreadable reply/);
  assert.match(report, /Final preview · 48 frames accepted · 0 unconfirmed/);
  assert.doesNotMatch(JSON.stringify(log), /private/);
  for (const bad of [null, 'private', { ...earlier, missed: -1 }, { ...earlier, accepted: 1_000_001 }]) {
    const incomplete = quietSave({ counts, earlierCounts: bad });
    assert.match(formatCardActionTrail(incomplete), /Earlier preview counts unavailable\./);
    assert.doesNotMatch(formatCardActionTrail(incomplete), /1 unreadable reply|private/);
    assert.deepEqual(recentSaveTiming(incomplete).counts, counts);
  }
  assert.doesNotMatch(formatCardActionTrail(quietSave({ counts, pause: true })), /Earlier preview/);
});

test('a missed reply or long gap between release and resumption belongs to neither preview', () => {
  for (const [missed, gaps] of [[1, 0], [0, 1], [1, 1], [0, 0]]) {
    const snapshot = createFrameCountSnapshot();
    const sample = (accepted, missed, gaps) => snapshot({ accepted, missed, gaps, httpErrors: 0, timeouts: 0 }, 0);
    const selection = {}, receipt = {};
    startPreviewCounts(receipt, {}, { stream: { turn: 2 }, counts: sample(1, 0, 0) }, selection);
    const earlier = { turn: 2, counts: sample(20, 0, 0) };
    const resumed = { stream: { turn: 4, earlier }, counts: sample(21, missed, gaps) };
    startPreviewCounts(receipt, {}, resumed, selection);
    const counts = frameCountDelta(receipt.startCounts, sample(105, missed, gaps));
    const log = quietSave({ counts, earlierCounts: receipt.earlierCounts, betweenCounts: receipt.betweenCounts });
    const timing = recentSaveTiming(log);
    assert.deepEqual(timing.betweenCounts, frameCountDelta(earlier.counts, resumed.counts));
    const report = formatCardActionTrail(log);
    assert.match(report, /Earlier preview · 19 frames accepted · 0 unconfirmed .* 0 long gaps/);
    assert.match(report, /Final preview · 84 frames accepted · 0 unconfirmed .* 0 long gaps/);
    if (missed || gaps) {
      assert.deepEqual(report.split('\n').filter(line => line.startsWith('Between previews')),
        ['Between previews · ' + missed + ' unconfirmed · ' + gaps + (gaps === 1 ? ' long gap' : ' long gaps')]);
    } else assert.doesNotMatch(report, /Between previews|unavailable/);
  }
});

test('the interval between previews needs both measured sides and a fresh confirmation', () => {
  const counts = { accepted: 12, missed: 0, gaps: 0, timeouts: 0, httpErrors: 0 };
  const interval = { ...counts, accepted: 1, missed: 1, gaps: 1, source: 'private' };
  const pair = { counts, earlierCounts: counts, betweenCounts: interval };
  assert.doesNotMatch(JSON.stringify(quietSave(pair)), /private/);
  for (const betweenCounts of [undefined, null, { ...interval, gaps: 2 }, { ...interval, accepted: 0, gaps: 0 },
    { ...interval, missed: -1 }, { ...interval, missed: 1_000_001 }]) {
    const report = formatCardActionTrail(quietSave({ ...pair, betweenCounts }));
    assert.match(report, /Counts between previews unavailable\./);
    assert.doesNotMatch(report, /Between previews ·|private/);
  }
  for (const change of [{ earlierCounts: null }, { counts: null }, { layoutEdit: true }, { manual: true },
    { changed: { bootId: 'other' } }, { otherPress: true }]) {
    assert.doesNotMatch(formatCardActionTrail(quietSave({ ...pair, ...change })), /Between previews ·/);
  }
});

test('earlier counts require one measured session, the same selection, and an adjacent interval', () => {
  const snapshot = createFrameCountSnapshot();
  const sample = (n, missed, measure = snapshot) => measure({ accepted: n, missed, timeouts: 0, httpErrors: 0, gaps: 0 }, 0);
  const selection = {};
  const initial = { stream: { turn: 2 }, counts: sample(2, 0) };
  const earlier = { turn: 2, counts: sample(20, 2) };
  const resumed = { stream: { turn: 4, earlier }, counts: sample(21, 2) };
  for (const [next, edit] of [
    [resumed, {}], [resumed, null],
    [{ ...resumed, counts: sample(21, 2, createFrameCountSnapshot()) }, selection],
    [{ ...resumed, counts: { ...resumed.counts } }, selection],
    [{ ...resumed, stream: { turn: 4 } }, selection],
    [{ ...resumed, stream: { turn: 6, earlier } }, selection],
    [{ ...resumed, stream: { turn: 4, earlier: { turn: 2, counts: sample(22, 2) } } }, selection],
    [{ ...resumed, stream: { turn: 6, earlier: { ...earlier, turn: 4 } } }, selection],
    [{ ...resumed, stream: { turn: 4, earlier: { ...earlier, counts: { ...earlier.counts } } } }, selection],
  ]) {
    const receipt = {};
    startPreviewCounts(receipt, {}, initial, selection);
    startPreviewCounts(receipt, {}, next, edit);
    assert.equal(receipt.earlierCounts, null);
    assert.equal(receipt.betweenCounts, null);
    assert.equal(receipt.startCounts, next.counts);
  }
  const anotherPress = {};
  startPreviewCounts(anotherPress, {}, resumed, selection);
  assert.equal(anotherPress.earlierCounts, undefined);
  for (const lostTurn of [2, 4]) {
    const receipt = {};
    startPreviewCounts(receipt, {}, { ...initial, stream: { turn: 2, permissionLost: lostTurn === 2 } }, selection);
    startPreviewCounts(receipt, {}, { ...resumed, stream: { turn: 4, earlier, permissionLost: lostTurn === 4 } }, selection);
    assert.equal(receipt.betweenCounts, null);
  }
});

test('the final preview counts only the measured interval before a reply or on unreadable JSON', () => {
  const start = { accepted: 4, missed: 5, timeouts: 0, httpErrors: 0, gaps: 0,
    beforeReplyErrors: 3, unreadableReplies: 2, interruptedReplies: 0, sequenceRecoveries: 0 };
  const end = { ...start, accepted: 1975, missed: 7, beforeReplyErrors: 4, unreadableReplies: 3 };
  const counts = frameCountDelta(start, end);
  const log = quietSave({ counts: { ...counts, sequenceRecoveries: 1, message: 'private' } });
  assert.deepEqual(recentSaveTiming(log).counts, { accepted: 1971, missed: 2, timeouts: 0, httpErrors: 0, gaps: 0,
    beforeReplyErrors: 1, unreadableReplies: 1 });
  const report = formatCardActionTrail(log);
  assert.match(report, /1971 frames accepted · 2 unconfirmed · 0 timed out · 0 HTTP errors/);
  assert.match(report, /1 before a reply/);
  assert.match(report, /1 unreadable reply/);
  assert.doesNotMatch(report, /interrupted frame|mismatch resolved|unclassified|private/);
});

test('unclassified deliveries exclude observations already counted and never reclassify an old receipt', () => {
  const old = { accepted: 20, missed: 7, timeouts: 1, httpErrors: 1, interruptedReplies: 1, gaps: 0 };
  const measured = { ...old, beforeReplyErrors: 1, unreadableReplies: 2 };
  const report = formatCardActionTrail(quietSave({ counts: measured }));
  assert.match(report, /1 interrupted frame reply/);
  assert.match(report, /1 before a reply/);
  assert.match(report, /2 unreadable replies/);
  assert.match(report, /1 unclassified/);
  assert.match(formatCardActionTrail(quietSave({ counts: { ...old, beforeReplyErrors: 0, unreadableReplies: 0 } })), /4 unclassified/);
  for (const invalid of [old, { ...old, beforeReplyErrors: 1 }, { ...old, unreadableReplies: 1 },
    ...[-1, 0.5, 'private', 1_000_001, 3].map(beforeReplyErrors => ({ ...measured, beforeReplyErrors }))]) {
    const log = quietSave({ counts: invalid });
    assert.deepEqual(recentSaveTiming(log).counts, old);
    assert.doesNotMatch(formatCardActionTrail(log), /before a reply|unreadable|unclassified|private/);
  }
});

test('the final preview records only bounded, consistent totals, including on reload', () => {
  const counts = { accepted: 1031, missed: 9, timeouts: 7, httpErrors: 1, gaps: 8 };
  const log = quietSave({ counts: { ...counts, message: 'private', id: 'local' } });
  assert.deepEqual(recentSaveTiming(log).counts, counts);
  const report = formatCardActionTrail(log);
  assert.match(report, /1031 frames accepted · 9 unconfirmed · 7 timed out · 1 HTTP error · 8 long gaps/);
  assert.doesNotMatch(report, /private|local/);
  for (const invalid of [{ missed: -1 }, { httpErrors: 3 }, { timeouts: '7' }, { accepted: 3.2 },
    { accepted: 5_000_000 }, { gaps: 1400 }, { gaps: Infinity }]) {
    const bad = { ...counts, ...invalid };
    assert.equal(recentSaveTiming(quietSave({ counts: bad })).counts, undefined);
    log.recent.find(e => e.saveReason === 'timer-due').counts = bad;
    assert.doesNotMatch(formatCardActionTrail(log), /frames accepted/);
  }
});

test('never join a manual, stale or incomplete save to a previous pattern, even with the same name', () => {
  for (const changed of [{ cardId: 'other' }, { bootId: 'other' }, { revision: 4 }, { projectId: 'other' },
    { transport: 'bridge' }, { screen: 'layout' }]) assert.equal(recentSaveTiming(quietSave({ changed })), null);
  for (const options of [{ delay: 3000 }, { otherPress: true }, { manual: true }]) assert.equal(recentSaveTiming(quietSave(options)), null);
  const log = quietSave();
  log.recent.at(-1).cardId = '77777777';
  assert.equal(recentSaveTiming(log), null);
  const incomplete = quietSave();
  incomplete.recent.shift();
  assert.equal(recentSaveTiming(incomplete), null);
});

test('retain the first incomplete offline copy even after a later success, another problem and reload', () => {
  const b = bench(), t = b.trail;
  const commit = () => t.finish(t.begin('save', { screen: 'pattern' }), 'ok', { code: 'stored' });
  const first = commit();
  assert.equal(t.read().firstIssue, undefined, 'the copy is still pending');
  first.check.stage = 'readback';
  first.check.issue = 'refused';
  first.finish({ ok: false });
  assert.equal(t.read().firstIssue?.layoutResult, 'refused');
  assert.equal(t.read().frozen.at(-1).click, 1);
  commit().finish({ ok: true, verifiedHead: 'a'.repeat(64) });
  b.advance(31_000);
  t.finish(t.begin('usb'), 'failed', { code: 'no-reply' });
  const after = b.load().read();
  assert.equal(after.firstIssue.click, 1);
  assert.equal(after.frozen.at(-1).click, 3);
  assert.match(formatCardActionTrail(after), /First issue in this tab.*Playback saved. Offline layout · request refused · reading the copy back/);
  assert.equal(quietSave().firstIssue, undefined);
});

test('preserve the Studio build of each action on reload and reject forged version strings', () => {
  const b = bench();
  const earlier = createCardActionTrail({ storage: b.storage, studioBuild: 3501 });
  earlier.finish(earlier.begin('switch'), 'blocked', { code: 'wrong-card' });
  const later = createCardActionTrail({ storage: b.storage, studioBuild: 3502 });
  later.finish(later.begin('usb'), 'ok', { code: 'opened' });
  const all = later.read();
  assert.equal(all.firstIssue?.studioBuild, 3501);
  assert.equal(all.recent.at(-1).studioBuild, 3502);
  assert.match(formatCardActionTrail(all), /Studio 3501.*wrong-card/);
  assert.match(formatCardActionTrail(all), /Studio 3502.*opened/);
  for (const e of [...all.recent, ...all.frozen, all.firstIssue]) e.studioBuild = 'private-data';
  assert.doesNotMatch(formatCardActionTrail(all), /private-data/);
});

test('a frozen failure keeps the previous 30 seconds, including another action and the full duration of a slow save', () => {
  const b = bench();
  const t = b.trail;
  const save = t.begin('save', { cardId: 'lw-40402bad4f7c', revision: 12, screen: 'pattern' });
  b.advance(90000);
  const tap = t.begin('pattern', { patternId: 'ocean' });
  b.advance(30000);
  t.finish(save, 'failed', { code: 'unconfirmed' });
  t.finish(tap, 'ok', { code: 'command-accepted' });
  t.note(save, 'stored');
  t.finish(save, 'ok');
  const { frozen, recent } = t.read();
  assert.deepEqual(frozen.map(e => [e.click, e.step]), [[2, 'start'], [1, 'failed']]);
  assert.equal(frozen[1].elapsed, 120000);
  assert.equal(frozen[1].revision, 12);
  assert.equal(recent.at(-1).click, 2);
  assert.equal(recent.at(-1).step, 'ok');
  assert.match(formatCardActionTrail(t.read()), /unconfirmed/);
  b.advance(61000);
  t.finish(t.begin('group'), 'cancelled');
  assert.deepEqual(t.read().frozen, frozen);
});

test('aliases are stable within one tab across reload and change for another target', () => {
  const b = bench();
  const source = { cardId: 'lw-283e4e8fee68', bootId: 'boot-102', projectId: 'private-tree', patternId: 'plasma' };
  const id = b.trail.begin('group', source);
  b.trail.note(id, 'accepted', { cardId: 'lw-40402bad4f7c' });
  b.trail.finish(id, 'blocked', { code: 'partial' });
  const next = b.load();
  next.finish(id, 'ok');
  next.begin('pattern', source);
  const { recent, frozen, windowId } = next.read();
  assert.equal(windowId, b.trail.read().windowId);
  assert.equal(frozen.length, 3);
  assert.equal(recent.length, 4);
  assert.equal(recent[3].click, 2);
  assert.notEqual(recent[0].cardId, recent[1].cardId);
  for (const field of ['cardId', 'bootId', 'projectId']) {
    assert.ok(recent[0][field]);
    assert.equal(recent[0][field], recent[3][field]);
    assert.doesNotMatch(b.raw(), new RegExp(source[field]));
  }
});

test('a new window starts clean even when the browser copies the opener’s session, then keeps its own actions on reload', t => {
  const parent = bench();
  parent.trail.finish(parent.trail.begin('save'), 'blocked');
  const child = bench();
  child.storage.setItem('', parent.raw());
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'window', before);
    else delete globalThis.window;
  });
  let type = 'navigate';
  globalThis.window = { opener: {}, performance: { getEntriesByType: () => [{ type }] }, sessionStorage: child.storage };
  const next = createCardActionTrail();
  assert.deepEqual(next.read().recent, []);
  assert.deepEqual(next.read().frozen, []);
  assert.equal(child.raw(), '');
  assert.equal(parent.load().read().frozen.length, 2);
  next.finish(next.begin('switch'), 'ok');
  type = 'reload';
  const reloaded = createCardActionTrail();
  assert.deepEqual(reloaded.read(), next.read());
  assert.equal(reloaded.read().recent.at(-1).click, 1);
});

test('no arbitrary strings, identifiers, payloads or credentials enter the report, including on reload', () => {
  const b = bench();
  const secret = 'TOPSECRET';
  const context = Object.fromEntries(['password', 'message', 'token', 'projectId', 'patternId', 'cardId', 'bootId',
    'screen', 'transport', 'payload', 'projectName', 'revision', 'code', 'saveReason'].map(field => [field, secret]));
  context.host = 'http://192.168.4.1/private';
  context.path = 'C:/Users/someone';
  b.trail.begin(secret, context);
  const action = b.trail.begin('usb', context);
  b.trail.note(action, secret, context);
  b.trail.finish(action, secret, context);
  b.trail.finish(action, 'failed', { code: 'usb-open-failed', transport: 'usb' });
  assert.doesNotMatch(b.raw(), /TOPSECRET|192\.168|Users|password|payload/);
  assert.match(formatCardActionTrail(b.trail.read()), /usb-open-failed/);
  const forged = JSON.parse(b.raw());
  forged.windowId = secret;
  for (const event of [...forged.recent, ...forged.frozen]) Object.assign(event, context);
  b.storage.setItem('', JSON.stringify(forged));
  const loaded = b.load();
  loaded.begin('restore');
  assert.doesNotMatch(formatCardActionTrail(loaded.read()) + b.raw(), /TOPSECRET|192\.168|Users|password|payload/);
});

test('bounded history, quota errors, clear and late callbacks cannot disturb the operation', () => {
  const b = bench();
  const t = b.trail;
  b.storage.setItem = () => { throw new Error('quota'); };
  for (let i = 0; i < 300; i++) t.finish(t.begin('install'), 'ok');
  assert.ok(t.read().recent.length <= 100);
  const id = t.begin('switch');
  t.clear();
  t.note(id, 'identity');
  t.finish(id, 'failed');
  assert.deepEqual(t.read().recent, []);
  assert.deepEqual(t.read().frozen, []);
  t.finish(t.begin('usb'), 'failed');
  assert.equal(t.read().recent.at(-1).step, 'failed');
  assert.equal(t.read().persistent, false);
});

test('a separate draft survives reload without hiding a previous issue or exposing the design', () => {
  const b = bench(), t = b.trail;
  t.finish(t.begin('switch'), 'failed', { code: 'mismatch' });
  const previous = t.read();
  const id = t.begin('switch', { cardId: 'private-card' });
  t.finish(id, 'draft', { code: 'unverified', projectId: 'private-layout', name: 'Private drawing' });
  const next = b.load().read();
  assert.deepEqual(next.firstIssue, previous.firstIssue);
  assert.deepEqual(next.frozen, previous.frozen);
  assert.equal(next.recent.at(-1).step, 'draft');
  assert.match(formatCardActionTrail(next), /switch · draft .*unverified/);
  assert.doesNotMatch(b.raw() + formatCardActionTrail(next), /private/i);
  const usb = t.begin('usb');
  t.finish(usb, 'draft');
  t.finish(usb, 'failed', { code: 'no-port' });
  assert.equal(t.read().recent.at(-1).step, 'failed');
});

test('a reply from a new boot never inherits the old project or revision', () => {
  const { trail: t } = bench();
  const before = { cardId: 'lw-123456789abc', bootId: 'before', projectId: 'old', revision: 9 };
  t.finish(t.begin('install', before), 'ok', { bootId: 'after' });
  assert.equal(t.read().recent.at(-1).projectId, undefined);
  assert.equal(t.read().recent.at(-1).revision, undefined);
  t.finish(t.begin('switch', before), 'ok', { projectId: 'new' });
  assert.equal(t.read().recent.at(-1).revision, undefined);
  t.finish(t.begin('restore', before), 'blocked', { cardId: 'lw-111111111111', code: 'wrong-card' });
  assert.equal(t.read().recent.at(-1).bootId, undefined);
});

test('keep the first failed action in this tab after a recovery, later failure and reload', () => {
  const b = bench();
  const t = b.trail;
  t.finish(t.begin('usb'), 'cancelled');
  t.finish(t.begin('usb'), 'failed', { code: 'no-port', message: 'private SSID' });
  t.finish(t.begin('usb'), 'ok', { code: 'opened' });
  for (let i = 0; i < 100; i++) t.finish(t.begin('pattern'), 'ok');
  t.finish(t.begin('group'), 'blocked', { code: 'no-reply' });
  const next = b.load();
  const view = next.read();
  assert.equal(view.firstIssue?.click, 2);
  assert.equal(view.frozen.at(-1).click, 104);
  assert.match(formatCardActionTrail(view), /First issue in this tab.*#2.*no-port/);
  view.firstIssue.code = 'private SSID';
  assert.doesNotMatch(formatCardActionTrail(view) + b.raw(), /private SSID/);
  assert.equal(next.read().firstIssue.code, 'no-port');
  next.clear();
  assert.equal(b.load().read().firstIssue, undefined);
});

test('the failure snapshot survives rotation and reload, and clear removes both records', () => {
  const b = bench();
  const t = b.trail;
  t.finish(t.begin('usb'), 'failed', { code: 'no-port' });
  for (let i = 0; i < 100; i++) t.finish(t.begin('pattern', { patternId: 'fire' }), 'ok');
  const reload = b.load();
  assert.equal(reload.read().frozen.at(-1).code, 'no-port');
  assert.equal(reload.read().recent.at(-1).click, 101);
  const report = formatCardActionTrail(reload.read());
  assert.match(report, /no-port/);
  assert.match(report, /#101/);
  assert.ok(b.raw().length < 65536);
  reload.clear();
  assert.equal(b.raw(), '');
  assert.equal(b.load().read().frozen.length, 0);
});

test('corrupt storage, hostile fields and a failing observer cannot break the caller or leak into the copy', () => {
  const b = bench();
  b.storage.setItem('', 'not JSON');
  const t = b.load();
  t.subscribe(() => { throw new Error('a broken observer'); });
  let notices = 0;
  const unsubscribe = t.subscribe(() => notices++);
  const id = t.begin('release', { get cardId() { throw new Error('inaccessible'); } });
  t.note(id, 'sent');
  t.finish(id, 'ok', { code: 'released' });
  unsubscribe();
  assert.equal(notices, 3);
  const view = t.read();
  view.recent[0].code = 'private free text';
  assert.doesNotMatch(formatCardActionTrail(view), /private free text/);
  assert.equal(t.read().recent[0].code, undefined);
});
