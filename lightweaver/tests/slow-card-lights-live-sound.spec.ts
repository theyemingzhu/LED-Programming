import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

// Live sound drives the card through the one lights director, like Layout.
// Real-timing card: the restart gap, reply times and jitter are the real
// card's, so "comes back by itself" is measured, not assumed.

test.describe.configure({ timeout: 120_000 });

const REAL = { timing: 'real' as const, overrides: { spontaneousSilence: null, replyJitter: 0 } };

async function openShowWithCard(page: Page) {
  const { card, timing } = createPracticeCard({
    ...cardState('playing'),
    currentId: 'installed-evening',
    currentIndex: 0,
    patterns: [{ id: 'installed-evening', label: 'Evening' }, { id: 'aurora', label: 'Aurora' }],
  }, { previewPlayback: {
    syncZones: false,
    zones: [{ id: 'outer', patternId: 'aurora' }],
    installedLook: { id: 'installed-evening', brightness: 1 },
  }, ...REAL });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=show', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response;
  return { card, timing, status };
}

/** The one lights director's own view: who is driving the card's lights, and how. */
const director = (page: Page) => page.evaluate(async () => {
  const { lightsDirector } = await import('/src/lib/lightsDirector.js');
  const state = lightsDirector.getState();
  return { state: state.state, driver: state.driver, claimState: lightsDirector.statusFor('show-live-sound')?.state ?? null };
});

async function playDemoOnLights(page: Page) {
  await page.getByTestId('show-demo-ember').click();
  await expect(page.getByText(/hearing /).first()).toBeVisible({ timeout: 15_000 });
  const play = page.getByRole('button', { name: 'Play on the lights' });
  await expect(play).toBeEnabled({ timeout: 20_000 });
  await play.click();
}

test('the demo track drives frames to the card, and Stop gives the card its own look back', async ({ page }) => {
  const { card, status } = await openShowWithCard(page);
  await playDemoOnLights(page);
  await expect.poll(() => card.frames.length, { timeout: 20_000 }).toBeGreaterThan(3);
  await expect.poll(async () => (await status()).streaming, { timeout: 10_000 }).toBe(true);
  await expect(page.getByRole('button', { name: 'Stop playing on the lights' })).toBeVisible();
  // One owner: the director drives, with Live sound's claim.
  expect(await director(page)).toMatchObject({ state: 'live', driver: 'show-live-sound', claimState: 'live' });

  await page.getByRole('button', { name: 'Stop playing on the lights' }).click();
  await expect.poll(async () => (await status()).streaming, { timeout: 10_000 }).toBe(false);
  await expect.poll(async () => (await director(page)).driver, { timeout: 10_000 }).toBe(null);
  const after = card.frames.length;
  await page.waitForTimeout(1500);
  expect(card.frames.length, 'no frame after Stop').toBe(after);
});

test('a Playlist preview makes Live sound let go with the existing sentence', async ({ page }) => {
  const { card, status } = await openShowWithCard(page);
  await playDemoOnLights(page);
  await expect.poll(() => card.frames.length, { timeout: 20_000 }).toBeGreaterThan(3);

  await page.getByTestId('room-tab-playlist').click();
  await expect(page).toHaveURL(/#screen=playlist/);
  await page.getByRole('button', { name: /Reset live/ }).click();
  await page.getByTestId('room-tab-live-sound').click();

  await expect(page.getByText('Live sound stopped: the playlist took over the lights.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Play on the lights' })).toBeVisible();
  const after = card.frames.length;
  await page.waitForTimeout(1500);
  expect(card.frames.length, 'Live sound sends nothing after the playlist took over').toBe(after);
  expect((await status()).streaming).toBe(false);
  expect(await director(page)).toMatchObject({ driver: null, claimState: 'restored' });
});

test('a card restart while Live sound plays reconnects by itself, with no click', async ({ page }) => {
  const { card, timing, status } = await openShowWithCard(page);
  await playDemoOnLights(page);
  await expect.poll(() => card.frames.length, { timeout: 20_000 }).toBeGreaterThan(3);

  timing.restart();
  await expect(page.getByText(/Waiting for the lights to answer/)).toBeVisible({ timeout: 25_000 });
  // The director, not Live sound, is what reconnects: it still holds the claim.
  expect((await director(page)).claimState).toBe('reconnecting');
  // The button never flipped off: the owner has nothing to press.
  await expect(page.getByRole('button', { name: 'Stop playing on the lights' })).toBeVisible();

  const before = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 70_000 }).toBeGreaterThan(before + 3);
  await expect.poll(async () => (await status()).streaming, { timeout: 15_000 }).toBe(true);
  await expect(page.getByText(/Waiting for the lights to answer/)).toHaveCount(0, { timeout: 20_000 });
  expect(await director(page)).toMatchObject({ state: 'live', driver: 'show-live-sound' });
  await expect(page.getByRole('button', { name: 'Stop playing on the lights' })).toBeVisible();
});
