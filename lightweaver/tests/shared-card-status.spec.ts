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
  await expect(page.getByTestId('wire-live')).toBeEnabled();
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
  await expect(page.getByTestId('wire-live')).toBeEnabled();
  expect(card.frames).toHaveLength(0);
});
