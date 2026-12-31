import assert from 'node:assert/strict';
import test from 'node:test';
import { currentBootReport, describeCardCrash, parseCardCrashReport } from './cardCrashReport.js';

const recorded = {
  sequence: 2, resetReason: 6, reason: 'taskWatchdog', phase: 'configSave', task: 'loopTask',
  uptimeMs: 27252000, freeHeap: 91234, minFreeHeap: 40960, pc: '0x420a1b2c',
  backtrace: ['0x420a1b2c', '0x4037f001'],
};

const now = Date.parse('2026-12-31T09:45:00.000Z');
const cardId = 'lw-aabbccddeeff';
const bootId = 'boot-89abcdef-aabbccddeeff';
const active = {
  state: 'connected-direct', expectedCard: { id: cardId }, card: { id: cardId },
  validatedBootId: bootId, missedPings: 0, acknowledgedAt: new Date(now - 20000).toISOString(),
  readiness: { app: 'Lightweaver', cardId, bootId, resetReason: 3, uptimeMs: 3723000, lastCrash: recorded },
};

test('Recent check uses only this boot’s reset and uptime, even with a historical task watchdog', () => {
  const expected = { bootLabel: '89ABCDEF', reset: 'Software reset (code 3)', uptime: '1 h 2 min 3 s (3723000 ms)' };
  assert.deepEqual(currentBootReport(active, now), expected);
  assert.deepEqual(currentBootReport({ ...active, state: 'connected-bridge',
    readiness: { ...active.readiness, lastCrash: null } }, now), expected);
  assert.equal(parseCardCrashReport(active.readiness).crash.reason, 'taskWatchdog');
});

test('the current boot disappears for a stale reply, missed poll, card switch or unverified replacement boot', () => {
  const next = 'boot-01234567-aabbccddeeff';
  const readiness = { ...active.readiness, bootId: next, uptimeMs: 0, resetReason: 1 };
  for (const change of [
    { state: 'disconnected' }, { state: 'reconnecting' }, { state: 'revalidating' }, { missedPings: 1 },
    { requiresStableRevalidation: true }, { handoffCorrelation: {} }, { acknowledgedAt: null },
    { acknowledgedAt: new Date(now - 36000).toISOString() }, { acknowledgedAt: new Date(now + 1).toISOString() },
    { card: { id: 'lw-112233445566' } }, { expectedCard: { id: 'lw-112233445566' } }, { expectedCard: null },
    { readiness: { ...active.readiness, cardId: 'lw-112233445566' } }, { validatedBootId: next }, { readiness },
    { readiness: { ...active.readiness, identityValid: false } }, { readiness: null },
  ]) assert.equal(currentBootReport({ ...active, ...change }, now), null, JSON.stringify(change));
  assert.deepEqual(currentBootReport({ ...active, validatedBootId: next, readiness }, now),
    { bootLabel: '01234567', reset: 'Power on (code 1)', uptime: '0 ms' });
});

test('the current reset code and uptime are unsigned firmware numbers, never inferred from history', () => {
  const report = status => currentBootReport({ ...active, readiness: { ...active.readiness, ...status } }, now);
  for (const bad of [null, undefined, false, '', '3', -1, 1.5, NaN, Infinity]) {
    assert.equal(report({ resetReason: bad }), null);
    assert.equal(report({ uptimeMs: bad }), null);
  }
  assert.equal(report({ resetReason: 256 }), null);
  assert.equal(report({ uptimeMs: 0x100000000 }), null);
  assert.equal(report({ resetReason: 255 }).reset, 'Unknown (code 255)');
  assert.equal(report({ resetReason: 0 }).reset, 'Unknown (code 0)');
  assert.equal(report({ resetReason: 9 }).reset, 'Brownout (code 9)');
  for (const bad of [null, '', 'private text', 'boot-bad', 7]) {
    assert.equal(currentBootReport({ ...active, validatedBootId: bad,
      readiness: { ...active.readiness, bootId: bad } }, now), null);
  }
});

test('a matching validated boot still has to belong to the selected card’s hardware', () => {
  const other = 'boot-89abcdef-112233445566';
  assert.equal(currentBootReport({ ...active, validatedBootId: other,
    readiness: { ...active.readiness, bootId: other } }, now), null);
});

test('older cards and cards that never crashed show nothing', () => {
  assert.deepEqual(parseCardCrashReport({}), { state: 'none', crash: null });
  assert.deepEqual(parseCardCrashReport({ lastCrash: null }), { state: 'none', crash: null });
  assert.deepEqual(parseCardCrashReport(null), { state: 'none', crash: null });
  assert.equal(describeCardCrash(parseCardCrashReport({})), '');
});

test('a recorded crash is read back whole', () => {
  const report = parseCardCrashReport({ lastCrash: recorded });
  assert.equal(report.state, 'recorded');
  assert.equal(report.crash.reason, 'taskWatchdog');
  assert.equal(report.crash.uptimeMs, 27252000);
  assert.equal(report.crash.hasBacktrace, true);
  assert.deepEqual(report.crash.backtrace, recorded.backtrace);
});

test('a crash with no backtrace (watchdog) is still a crash', () => {
  const report = parseCardCrashReport({ lastCrash: { ...recorded, pc: '0x00000000', backtrace: [] } });
  assert.equal(report.state, 'recorded');
  assert.equal(report.crash.hasBacktrace, false);
});

test('malformed records are unreadable, never guessed', () => {
  for (const broken of [
    'crashed', [], { ...recorded, sequence: 0 }, { ...recorded, uptimeMs: -1 },
    { ...recorded, uptimeMs: 1.5 }, { ...recorded, freeHeap: '91234' }, { ...recorded, pc: '420a1b2c' },
    { ...recorded, pc: 4333500204 }, { ...recorded, backtrace: ['zz'] }, { ...recorded, backtrace: 'x' },
    { ...recorded, backtrace: new Array(17).fill('0x00000001') }, { ...recorded, task: 7 },
    { ...recorded, reason: undefined },
  ]) {
    assert.equal(parseCardCrashReport({ lastCrash: broken }).state, 'unreadable', JSON.stringify(broken));
  }
});

test('the plain-language line names the cause, the activity and the count', () => {
  const line = describeCardCrash(parseCardCrashReport({ lastCrash: recorded }));
  assert.match(line, /task watchdog/);
  assert.match(line, /Recent activity involved project or wiring settings/);
  assert.match(line, /7\.57 hours/);
  assert.match(line, /2 unexpected resets in total/);
  const first = describeCardCrash(parseCardCrashReport({ lastCrash: { ...recorded, sequence: 1, reason: 'mystery', phase: 'x' } }));
  assert.match(first, /restarted unexpectedly/);
  assert.match(first, /1 unexpected reset in total/);
});

test('an HTTP breadcrumb reports a recent request without claiming the request was still running', () => {
  const report = parseCardCrashReport({ lastCrash: { ...recorded, sequence: 5, phase: 'http' } });
  assert.equal(describeCardCrash(report), 'The card stopped responding (task watchdog) after 7.57 hours running. The card recorded a recent HTTP request. The card has recorded 5 unexpected resets in total.');
});

test('the Health line speaks only when there is something to say', async () => {
  const { cardCrashLine } = await import('./cardCrashReport.js');
  assert.equal(cardCrashLine(parseCardCrashReport({})), '');
  assert.equal(cardCrashLine(parseCardCrashReport({ lastCrash: 'x' })), 'The card reports a crash record Studio cannot read.');
  assert.match(cardCrashLine(parseCardCrashReport({ lastCrash: recorded })), /stopped responding \(task watchdog\) after 7\.57 hours/);
});

test('copied crash details name the build and every trace address', async () => {
  const { formatCardCrashDetails } = await import('./cardCrashReport.js');
  assert.equal(formatCardCrashDetails(parseCardCrashReport({})), '');
  const text = formatCardCrashDetails(parseCardCrashReport({ lastCrash: recorded }), {
    cardId: 'lw-b0fe81f61b44', firmwareVersion: '1.2.7', buildNumber: 2895,
  });
  assert.match(text, /Firmware: 1\.2\.7 \(build 2895\)/);
  assert.match(text, /Card: lw-b0fe81f61b44/);
  assert.match(text, /Total unexpected resets: 2/);
  assert.match(text, /Recorded phase: configSave/);
  assert.match(text, /Backtrace: 0x420a1b2c 0x4037f001/);
  const bare = formatCardCrashDetails(parseCardCrashReport({ lastCrash: { ...recorded, pc: '0x00000000', backtrace: [] } }));
  assert.match(bare, /Backtrace: none recorded/);
  assert.match(bare, /build unknown/);
});
