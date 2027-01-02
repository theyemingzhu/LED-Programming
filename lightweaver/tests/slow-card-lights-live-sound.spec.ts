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
  const claim = lightsDirector.statusFor('show-live-sound');
  return { state: state.state, driver: state.driver, claimState: claim?.state ?? null,
    delivered: claim?.delivered, stalledMs: claim?.stalledMs || 0 };
});

async function playDemoOnLights(page: Page) {
  await page.getByTestId('show-source-demo').click();
  await page.getByTestId('show-demo-ember').click();
  await expect(page.getByText(/Hearing /).first()).toBeVisible({ timeout: 15_000 });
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

test('a card restart while Live sound plays reconnects by itself, with no click', async ({ page }) => {
  const { card, timing, status } = await openShowWithCard(page);
  await playDemoOnLights(page);
  await expect.poll(() => card.frames.length, { timeout: 20_000 }).toBeGreaterThan(3);

  timing.restart();
  const stoppedAt = card.frames.length;
  await expect(page.getByText(/Waiting for the lights to answer/)).toBeVisible({ timeout: 25_000 });
  // A pending frame can stall before the transport rejects it. Both paths
  // must keep the claim, withdraw the live label and wait for a new receipt.
  const held = await director(page);
  expect(held).toMatchObject({ driver: 'show-live-sound', delivered: false });
  if (held.claimState === 'live') expect(held.stalledMs).toBeGreaterThan(0);
  else expect(held.claimState).toBe('reconnecting');
  await expect(page.getByText(/Streaming from Studio/)).toHaveCount(0);
  expect(timing.state().silent, 'the warning arrived during the outage').toBe(true);
  expect(card.frames.length, 'no accepted frames while the card is silent').toBe(stoppedAt);
  // The button never flipped off: the owner has nothing to press.
  await expect(page.getByRole('button', { name: 'Stop playing on the lights' })).toBeVisible();

  const before = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 70_000 }).toBeGreaterThan(before + 3);
  await expect.poll(async () => (await status()).streaming, { timeout: 15_000 }).toBe(true);
  await expect(page.getByText(/Waiting for the lights to answer/)).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText(/Streaming from Studio/)).toBeVisible();
  expect(await director(page)).toMatchObject({ state: 'live', driver: 'show-live-sound', delivered: true });
  await expect(page.getByRole('button', { name: 'Stop playing on the lights' })).toBeVisible();
});
