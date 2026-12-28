// The practice card's two timing profiles. See docs/practice-card.md.
import { test, expect } from '@playwright/test';
import { cardState } from './harness/cardStates.js';
import { createPracticeCard, TimingController, REAL_PROFILE, FAST_PROFILE } from './harness/practiceTiming.js';

test('a firmware preset changes the current look without adding a saved look or accepting an unknown ID', () => {
  const { card } = createPracticeCard({
    ...cardState('playing'), currentId: 'aurora', currentIndex: 0, patterns: [{ id: 'aurora', label: 'Aurora' }],
  }, { compiledPatternIds: ['aurora', 'plasma'] });
  const pattern = (patternId: string) => card.handleBridge('control', { patternId, syncZones: true });
  expect(pattern('plasma')).toMatchObject({ ok: true, response: { appliedPatternId: 'plasma' } });
  expect(card.state.currentId).toBe('plasma');
  expect(card.state.currentIndex).toBe(-1);
  const revision = card.state.stateRevision;
  // The bridge exposes the HTTP failure, not the controller's JSON body.
  expect(pattern('missing-look')).toMatchObject({ ok: false, reason: 'http', error: 'HTTP 422' });
  expect(card.state.currentId).toBe('plasma');
  expect(card.state.stateRevision).toBe(revision);
  expect(card.state.patterns.map(look => look.id)).toEqual(['aurora']);
  expect(pattern('aurora')).toMatchObject({ ok: true, response: { appliedPatternId: 'aurora' } });
  expect(card.state.currentIndex).toBe(0);
});

test.describe('practice card timing', () => {
  test('every Real-timing number names the trace it came from', () => {
    const numbers = [
      ...Object.keys(REAL_PROFILE.replyMs).map(k => `replyMs ${k}`),
      'restartSilenceMs', 'wifiReconnectGapMs', 'spontaneousSilence', 'unsettledAfterRestart', 'defaultReplyMs',
    ];
    for (const key of numbers) expect(REAL_PROFILE.sources[key], key).toBeTruthy();
    expect(REAL_PROFILE.restartSilenceMs).toBe(14_200);
  });

  test('Fast answers at once; Real-timing restarts for 14.2 s, then answers at card speed', () => {
    let now = 0;
    const clock = () => now;
    const fast = new TimingController('fast', { now: clock });
    const real = new TimingController('real', { now: clock, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
    expect(fast.verdict('GET', '/api/status')).toEqual({ kind: 'answer', delayMs: 0 });
    const status = real.verdict('GET', '/api/status');
    expect(status.kind).toBe('answer');
    if (status.kind === 'answer') expect(status.delayMs).toBeGreaterThanOrEqual(59), expect(status.delayMs).toBeLessThanOrEqual(81);

    fast.answered('POST', '/api/reboot');
    real.answered('POST', '/api/reboot');
    now = 14_000;
    expect(fast.verdict('GET', '/api/status').kind).toBe('answer');
    expect(real.verdict('GET', '/api/status')).toMatchObject({ kind: 'drop', reason: 'restart' });
    now = 14_300;
    expect(real.verdict('GET', '/api/status').kind).toBe('answer');
  });

  test('a restart discards the HTTP preview lease and refuses delayed pre-restart frames', async ({ page }) => {
    const { card, timing } = createPracticeCard(cardState('playing'), {
      timing: 'real',
      overrides: { spontaneousSilence: null, unsettledAfterRestart: null, restartSilenceMs: 250 },
    });
    await card.install(page, ['rehearsal.invalid']);
    const call = (path: string, body?: object) => page.evaluate(async ({ path, body }) => {
      const reply = await fetch('http://rehearsal.invalid/api/' + path,
        body ? { method: 'POST', body: JSON.stringify(body) } : {});
      return { status: reply.status, data: await reply.json() };
    }, { path, body });
    const { leaseId } = (await call('stream/lease', {})).data;
    const frame = { leaseId, pixels: ['123456'], sequence: 1 };
    expect((await call('stream/frame', frame)).status).toBe(200);
    expect((await call('status')).data.streaming).toBe(true);
    timing.restart();
    expect((await call('stream/frame', { ...frame, sequence: 2 })).status).toBe(409);
    expect(card.frames).toHaveLength(1);
    expect((await call('status')).data.streaming).toBe(false);
    const newLease = (await call('stream/lease', {})).data.leaseId;
    expect(newLease).not.toBe(leaseId);
    expect((await call('stream/frame', { ...frame, leaseId: newLease })).status).toBe(200);
    expect(card.frames).toHaveLength(2);
  });

  test('a Fast card and a Real-timing card run at the same time in two tabs', async ({ browser }) => {
    const fast = createPracticeCard(cardState('playing'), { timing: 'fast' });
    const real = createPracticeCard(cardState('playing'), {
      timing: 'real',
      overrides: { spontaneousSilence: null, unsettledAfterRestart: null, restartSilenceMs: 3_000 },
    });
    expect(FAST_PROFILE.restartSilenceMs).toBe(0);
    const [a, b] = await Promise.all([browser.newPage(), browser.newPage()]);
    await fast.card.install(a);
    await real.card.install(b);
    const timed = (page: typeof a, path: string, method = 'GET') => page.evaluate(async ({ path, method }) => {
      const t0 = performance.now();
      try {
        const r = await fetch(`http://lightweaver.local${path}`, { method, body: method === 'POST' ? '{}' : undefined, signal: AbortSignal.timeout(1500) });
        return { ok: r.ok, ms: performance.now() - t0 };
      } catch { return { ok: false, ms: performance.now() - t0 }; }
    }, { path, method });

    expect((await timed(b, '/api/reboot', 'POST')).ok).toBe(true);
    expect((await timed(a, '/api/reboot', 'POST')).ok).toBe(true);
    // Same moment: the Fast card is back at once, the Real-timing card is off the air.
    const [fastAfter, realAfter] = await Promise.all([timed(a, '/api/status'), timed(b, '/api/status')]);
    expect(fastAfter.ok).toBe(true);
    expect(realAfter.ok).toBe(false);
    await b.waitForTimeout(1_700);
    const realBack = await timed(b, '/api/status');
    expect(realBack.ok).toBe(true);
    expect(realBack.ms).toBeGreaterThan(50);
    await Promise.all([a.close(), b.close()]);
  });
});
