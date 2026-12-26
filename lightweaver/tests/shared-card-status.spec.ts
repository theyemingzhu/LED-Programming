import { test, expect } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';
import { blockMainFrameServiceWorkers } from './harness/mainFrameServiceWorkerBlock';

test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ page }) => { await blockMainFrameServiceWorkers(page); });

test('first visit checks each setup address once while Find stays available', async ({ page }) => {
  const checks: string[] = [];
  await page.route(/^https?:\/\/(lightweaver\.local|192\.168\.4\.1)\//, route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname === '/api/status') checks.push(url.hostname);
    return route.abort('connectionrefused');
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('first-run-card-door')).toBeEnabled();
  await expect.poll(() => checks.length).toBeGreaterThanOrEqual(2);
  // Catch a second discovery started by the same render, before the first scheduled poll.
  await page.waitForTimeout(350);
  expect(checks.sort()).toEqual(['192.168.4.1', 'lightweaver.local']);
});

test('the Layout controls and status bar share a single live check when the network returns', async ({ page }) => {
  const card = createCardSimulator(cardState('playing'));
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 15_000 });
  // This fixture can offer Save to card in the footer even while connected.
  await expect.poll(() => page.evaluate(async () => {
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    return getCardLinkState().state;
  })).toBe('connected-direct');
  // Count only reads issued by these listeners. A timer, a fresh write guard
  // or the project reader can legitimately request separate live evidence.
  const checked = await page.evaluate(() => {
    const original = window.fetch;
    const hosts: string[] = [];
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname === '/api/status') hosts.push(url.hostname);
      return original.call(window, input, init);
    };
    try { window.dispatchEvent(new Event('online')); }
    finally { window.fetch = original; }
    return hosts;
  });
  expect(checked).toHaveLength(1);
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 15_000 });
});

test('hovering and focusing a motion swatch after Stop lights leaves the card alone', async ({ page }) => {
  // A live session can keep every idle callback busy until its timeout.
  // Reproduce the browser's zero remaining time even on a fast machine.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const schedule = window.requestIdleCallback.bind(window);
    window.requestIdleCallback = (callback, options) => schedule(
      () => callback({ didTimeout: true, timeRemaining: () => 0 }), options,
    );
  });
  const card = createCardSimulator(cardState('playing'), { previewPlayback: {
    syncZones: false,
    zones: [{ id: 'all', patternId: 'aurora' }],
    installedLook: { id: 'aurora', brightness: 1 },
  } });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 15_000 });
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  await page.evaluate(async () => { await (await import('/src/lib/lightsHold.js')).suspendLights('stop'); });
  const status = async () => (await card.handleBridge('status', {})).response;
  await expect.poll(async () => (await status()).streaming).toBe(false);
  await page.locator('.lyr-scroll .lyr-row').first().click();
  const tile = page.getByTestId('pattern-swatch-scanner');
  const motion = tile.getByTestId('swatch-print');
  await expect(motion).toBeVisible();
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path !== '/api/exact/v1/owner/capability').length;
  const before = { writes: writes(), frames: card.frames.length, look: (await status()).currentLookId };
  await tile.hover();
  await expect(motion).toHaveAttribute('data-playing', 'true');
  await expect.poll(() => motion.evaluate((node: HTMLCanvasElement) => node.height)).toBe(1);
  await page.mouse.move(0, 0);
  await expect(motion).not.toHaveAttribute('data-playing', 'true');
  await tile.focus();
  await expect(motion).toHaveAttribute('data-playing', 'true');
  await page.keyboard.press('Tab');
  await expect(motion).not.toHaveAttribute('data-playing', 'true');
  await expect.poll(() => motion.evaluate((node: HTMLCanvasElement) => node.height)).toBeGreaterThan(1);
  expect({ writes: writes(), frames: card.frames.length, look: (await status()).currentLookId }).toEqual(before);
  expect((await status()).streaming).toBe(false);
});
