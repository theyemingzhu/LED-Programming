// Kaleidoscope calibration drives the lights through the one lights director.
// On the Real-timing practice card (a restart is silent for ~14 s): frames
// arrive within 3 s, a restart shows the reconnecting line and the frames come
// back by themselves, and leaving Layout sends one stop and leaves the card's
// look as it was.
import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

test.describe.configure({ timeout: 120_000 });

async function openCalibration(page: Page) {
  const { card, timing } = createPracticeCard({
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
  const status = async () => (await card.handleBridge('status', {})).response as Record<string, unknown>;
  await page.locator('.la-strip-row').first().click();
  await page.getByLabel('More strip actions').first().click();
  await page.getByRole('button', { name: 'Edit Kaleidoscope reflection points' }).click();
  // Picking the start LED is what lights the points on the strip.
  await page.getByRole('button', { name: 'Pick starting reflection point on canvas' }).click();
  return { card, timing, status };
}

test('Kaleidoscope calibration: frames reach the card within 3 s', async ({ page }) => {
  const { card, status } = await openCalibration(page);
  const started = Date.now();
  await expect.poll(() => card.frames.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(Date.now() - started).toBeLessThan(3500);
  await expect(page.locator('.la-kaleidoscope-status')).toHaveText('Preview live', { timeout: 5000 });
  expect(await status()).toMatchObject({ streaming: true });
});

test('Kaleidoscope calibration: a card restart says reconnecting, then the frames return without a click', async ({ page }) => {
  const { card, timing, status } = await openCalibration(page);
  await expect(page.locator('.la-kaleidoscope-status')).toHaveText('Preview live', { timeout: 10_000 });
  const before = card.frames.length;
  timing.restart();
  await expect(page.locator('.la-kaleidoscope-status')).toContainText('Reconnecting to the card', { timeout: 20_000 });
  // No Connect button while the director is reconnecting by itself.
  await expect(page.getByRole('button', { name: 'Connect card for live preview' })).toHaveCount(0);
  await expect(page.locator('.la-kaleidoscope-status')).toHaveText('Preview live', { timeout: 60_000 });
  expect(card.frames.length).toBeGreaterThan(before);
  expect(await status()).toMatchObject({ streaming: true });
});

test('Kaleidoscope calibration: leaving Layout sends one stop and the card keeps its look', async ({ page }) => {
  const { card, status } = await openCalibration(page);
  await expect.poll(() => card.frames.length, { timeout: 3000 }).toBeGreaterThan(0);
  const stopsBefore = card.requests.filter(r => r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''))).length;
  await page.evaluate(() => { window.location.hash = '#screen=card'; });
  await expect.poll(async () => (await status()).streaming, { timeout: 5000 }).toBe(false);
  const stops = card.requests.filter(r => r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''))).length - stopsBefore;
  expect(stops).toBe(1);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});
