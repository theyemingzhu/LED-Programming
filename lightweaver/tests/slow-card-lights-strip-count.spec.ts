import { test, expect } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { realPracticeCard, linkState } from './harness/interruptions';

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
  // The connected card is on the home Wi-Fi with its own network off, so its
  // setup address goes silent, as on a real card. Left answering, it could win
  // Studio's search after the restart, at an address the counting setup never named.
  await page.route('http://192.168.4.1/**', route => route.abort('connectionrefused'));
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
