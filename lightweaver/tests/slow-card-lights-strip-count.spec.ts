import { test, expect } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { CARD_HOSTS } from './harness/cardSimulator';
import { configWrites, lastSent, realPracticeCard, linkState } from './harness/interruptions';

// Find my strips, the LED count stream (Real-timing card). The count stream
// keeps its own frame stream (its health counters and awaited stop feed the
// screen), so the rule here is that it starts only after the window's lights
// director has let go, its frames reach the card quickly, and leaving the
// screen ends the stream without leaving the card on a counting frame.

test.describe.configure({ timeout: 240_000 });

test('counting LEDs: frames reach the card after the colour step and leaving ends the stream', async ({ page }) => {
  const { card } = realPracticeCard(cardState('factory-blank'));
  await card.install(page);
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await expect.poll(() => linkState(page), { timeout: 30_000 }).toMatch(/^connected-/);
  await page.getByTestId('setup-lights-action').click();
  const lit = page.locator('[data-testid="discovery-pin-map"] .is-pulse[data-pin="18"]');
  await expect(lit).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(700);
  await page.getByTestId('discovery-sweep-mine').click();
  // The counting setup is written first and the card restarts (about 14 s on
  // the Real-timing card); the clock starts when the question is on screen.
  await expect(page.getByTestId('discovery-color-proof').or(page.getByTestId('discovery-run'))).toBeVisible({ timeout: 90_000 });
  const before = card.frames.length;
  const t0 = Date.now();
  await expect.poll(() => card.frames.length, { timeout: 15_000 }).toBeGreaterThan(before + 3);
  console.log(`COUNT frames flowing after ${Date.now() - t0} ms`);
  // Today the count stream rides out the card's restart on its own backoff (5 to 15 s
  // measured); the director would retry at 1, 2, 4 s. Pin the ceiling, not a hope.
  expect(Date.now() - t0).toBeLessThan(20_000);

  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => ((await card.handleBridge('status', {})).response as { streaming?: boolean }).streaming, { timeout: 10_000 }).not.toBe(true);
});

test('counting LEDs: a faster setup hotspot cannot replace the station while the new boot is checked', async ({ page }) => {
  // Keep the real restart and first not-ready status. Replace random late
  // replies with a single reproducible slow spell on the two station routes.
  const { card } = realPracticeCard(cardState('factory-blank'), {
    overrides: { spontaneousSilence: null, unsettledAfterRestart: null, replyJitter: 0 },
  });
  await card.install(page);
  const [station, hotspot] = CARD_HOSTS;
  const { cardId, bootId: oldBoot } = card.state;
  let firstStatusAt = 0, delayed = 0, hotspotReads = 0;
  const otherFrames: string[] = [];
  const ready = new Set<string>();
  page.on('response', async response => {
    const url = new URL(response.url());
    if (url.hostname !== station || url.pathname !== '/api/status' || !response.ok()
      || response.request().method() !== 'GET' || card.state.bootId === oldBoot) return;
    const status = await response.json().catch(() => null);
    if (status?.cardId !== cardId || status.bootId !== card.state.bootId
      || status.projectId !== 'lightweaver-bench-discovery-v1') return;
    firstStatusAt ||= performance.now();
    if (status.commandReady && status.playbackReady && status.projectFingerprint === lastSent(card).projectFingerprint) {
      ready.add(status.bootId);
    }
  });
  await page.route(url => CARD_HOSTS.includes(url.hostname) && /^\/api\/(status|firmware-info)$/.test(url.pathname), async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET') return route.fallback();
    // Only the selected name answers at pairing. After restart even the
    // hotspot can answer for the very same chip. Never fetch outside the mock.
    if (card.state.bootId === oldBoot && url.hostname !== station) return route.abort('connectionrefused');
    if (url.hostname === hotspot) {
      if (url.pathname === '/api/status') hotspotReads++;
    } else if (firstStatusAt && performance.now() - firstStatusAt < 11_200) {
      if (url.pathname === '/api/status') delayed++;
      await new Promise(resolve => setTimeout(resolve, 8_200));
    }
    return route.fallback();
  });
  // Watch both stream transports. The last frame alone could hide a brief
  // send to an unverified address followed by a successful second attempt.
  for (const host of CARD_HOSTS.filter(host => host !== station)) {
    await page.routeWebSocket(`ws://${host}:81/ws`, socket => {
      socket.onMessage(() => { otherFrames.push(host); });
    });
  }
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && url.pathname.endsWith('/stream/frame') && url.hostname !== station) {
      otherFrames.push(url.hostname);
    }
  });

  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await expect(page.getByTestId('setup-lights-action')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('setup-lights-action').click();
  await expect(page.locator('[data-testid="discovery-pin-map"] .is-pulse[data-pin="18"]')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(700);
  await page.getByTestId('discovery-sweep-mine').click();
  await expect(page.getByTestId('discovery-color-proof').or(page.getByTestId('discovery-run'))).toBeVisible({ timeout: 90_000 });
  const before = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 15_000 }).toBeGreaterThan(before + 3);
  expect(delayed).toBeGreaterThan(0);
  expect(hotspotReads).toBe(0);
  expect(configWrites(card)).toHaveLength(1);
  expect(card.state.bootId).not.toBe(oldBoot);
  expect([...ready]).toEqual([card.state.bootId]);
  expect(card.lastFrameHost()).toBe(station);
  expect(otherFrames).toEqual([]);
});

test('counting LEDs: an immediate ready reply and a slow socket check do not stack two waits', async ({ page }) => {
  const { card } = realPracticeCard(cardState('factory-blank'), {
    overrides: { spontaneousSilence: null, unsettledAfterRestart: null, replyJitter: 0 },
  });
  await card.install(page);
  const [station] = CARD_HOSTS;
  const { cardId, bootId: prior } = card.state;
  let restart = 0, ready = 0, readyReads = 0, slowInfo = 0, slowestPoll = 0;
  page.on('response', async response => {
    const url = new URL(response.url());
    if (url.hostname !== station || !response.ok()) return;
    // Accepting the setup schedules the restart. It can beat Studio's
    // next identity check, so a reboot POST might never be sent.
    if (response.request().method() === 'POST' && /^\/api\/(?:exact\/v1\/)?config$/.test(url.pathname)) {
      const at = performance.now();
      const receipt = await response.json().catch(() => null);
      if (receipt?.ok === true && receipt.requiresReboot === true) restart ||= at;
      return;
    }
    if (!restart || response.request().method() !== 'GET' || url.pathname !== '/api/status') return;
    const status = await response.json().catch(() => null);
    if (status?.cardId === cardId && status.bootId === card.state.bootId && status.bootId !== prior
      && status.projectId === 'lightweaver-bench-discovery-v1' && status.projectFingerprint === lastSent(card).projectFingerprint
      && status.commandReady && status.playbackReady) {
      ready ||= performance.now();
      readyReads++;
    }
  });
  // Reproduce the first failed count. The installer hears a ready boot first,
  // then Setup reads it immediately. Ordinary polls get stuck on the network
  // for another 8.5 s. Firmware checks also take 9 s on this recovering card.
  await page.route(url => CARD_HOSTS.includes(url.hostname) && /^\/api\/(status|firmware-info)$/.test(url.pathname), async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET') return route.fallback();
    if (url.hostname !== station) return route.abort('connectionrefused');
    const now = performance.now();
    let delay = 0;
    if (restart && !ready && url.pathname === '/api/status') {
      // A poll already outstanding during the reboot cannot report an
      // intermediate starting boot ahead of the installer's read.
      const age = now - restart;
      delay = (age < 13_000 ? 23_500 : 15_900) - age;
    } else if (ready && now - ready < 10_000) {
      if (url.pathname === '/api/firmware-info') {
        slowInfo++;
        delay = 8_950;
      } else if (now - ready > 350) {
        delay = 8_550 - (now - ready);
        slowestPoll = Math.max(slowestPoll, delay);
      }
    }
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    return route.fallback();
  });

  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await expect(page.getByTestId('setup-lights-action')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('setup-lights-action').click();
  await expect(page.locator('[data-testid="discovery-pin-map"] .is-pulse[data-pin="18"]')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(700);
  await page.getByTestId('discovery-sweep-mine').click();
  await expect(page.getByTestId('discovery-color-proof').or(page.getByTestId('discovery-run'))).toBeVisible({ timeout: 90_000 });
  const before = card.frames.length;
  const start = performance.now();
  await expect.poll(() => card.frames.length, { timeout: 15_000 }).toBeGreaterThan(before + 3);
  console.log('COUNT ready first, frames flowing after', Math.round(performance.now() - start), 'ms');
  console.log('COUNT restart', { rebootPosts: card.requests.filter(r => r.path === '/api/reboot').length,
    readyReads, slowInfo, longestPollDelayMs: Math.round(slowestPoll) });
  expect(card.state.bootId).not.toBe(prior);
  expect(readyReads).toBeGreaterThanOrEqual(2);
  expect(slowestPoll).toBeGreaterThan(0);
  expect(slowInfo).toBeGreaterThan(0);
  expect(configWrites(card)).toHaveLength(1);
  expect(card.lastFrameHost()).toBe(station);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => ((await card.handleBridge('status', {})).response as { streaming?: boolean }).streaming,
    { timeout: 10_000 }).not.toBe(true);
});
