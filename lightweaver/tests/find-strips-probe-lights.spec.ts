import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

// Find my strips, pin test on a card that is already driving the pin: the probe
// is a claim on the window's lights director ('test' level). Real-timing card:
// the first light must show at once, switching pins must not wait on a restore,
// and ending the test must hand the card back to its own look.

test.describe.configure({ timeout: 120_000 });

async function openDiscovery(page: Page) {
  const { card } = createPracticeCard({
    ...cardState('playing'),
    currentId: 'installed-evening',
    currentIndex: 0,
    patterns: [{ id: 'installed-evening', label: 'Evening' }, { id: 'aurora', label: 'Aurora' }],
  }, { timing: 'real', previewPlayback: {
    syncZones: false,
    zones: [{ id: 'outer', patternId: 'aurora' }],
    installedLook: { id: 'installed-evening', brightness: 1 },
  } });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.goto('/#screen=discovery', { waitUntil: 'domcontentloaded' });
  const status = async () => (await card.handleBridge('status', {})).response;
  return { card, status };
}

test('Find my strips: testing a pin the card drives lights at once, switching is immediate, and ending hands the card back', async ({ page }) => {
  const { card, status } = await openDiscovery(page);
  await expect(page.getByTestId('strip-discovery')).toBeVisible({ timeout: 30_000 });
  const pins = page.locator('[data-testid^="discovery-probe-"]');
  await expect(pins.first()).toBeVisible({ timeout: 30_000 });
  const outputs = ((await status()).outputs || []) as Array<{ pin: number; pixels: number }>;
  const driven = outputs.filter(output => output.pixels > 0).map(output => output.pin);
  expect(driven.length).toBeGreaterThan(0);
  const pinButton = (pin: number) => page.getByTestId(`discovery-probe-${pin}`);

  const framesBefore = card.frames.length;
  const t0 = Date.now();
  await pinButton(driven[0]).click();
  await expect.poll(() => card.frames.length, { timeout: 15_000 }).toBeGreaterThan(framesBefore);
  const firstLightMs = Date.now() - t0;
  console.log(`PROBE first light after click: ${firstLightMs} ms`);
  await expect.poll(async () => (await status()).streaming, { timeout: 5_000 }).toBe(true);
  // The card's own playback is not stopped first: the stream simply covers it.
  expect(card.requests.some(r => r.path === '/api/playback/stop' || /stop/.test(r.path) && r.method === 'POST' && /playback/.test(r.path))).toBe(false);
  expect(firstLightMs).toBeLessThan(5_000);

  // Pressing the lit pin again turns it off, and the card goes back to its own look.
  await page.getByTestId('discovery-try-another').click();
  const tOff = Date.now();
  await pinButton(driven[0]).click();
  await expect.poll(async () => (await status()).streaming, { timeout: 5_000 }).toBe(false);
  console.log(`PROBE card back to its own look after ${Date.now() - tOff} ms`);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });

  // Light a pin again (another one when the card drives two), then leave the screen: the claim is released.
  await page.getByTestId('discovery-try-another').click();
  const tSwitch = Date.now();
  await pinButton(driven[1] ?? driven[0]).click();
  await expect.poll(async () => (await status()).streaming, { timeout: 15_000 }).toBe(true);
  console.log(`PROBE second pin lit after ${Date.now() - tSwitch} ms`);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await status()).streaming, { timeout: 8_000 }).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});
