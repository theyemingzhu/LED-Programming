// Pattern Lab's frame preview drives the lights through the one lights
// director. On the Real-timing practice card (a restart is silent for ~14 s):
// frames arrive within 3 s, a restart shows the reconnecting line and the
// frames come back by themselves, leaving Lab sends one stop and leaves the
// card's look alone, and switching project drops the claim without writing.
import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';
import { choosePattern, closeControls } from './helpers/pattern-lab.ts';
import { openStudioPlace } from './harness/rooms';
import { projectAction } from './harness/projectActions';

test.describe.configure({ timeout: 120_000 });

const REAL = { timing: 'real' as const, overrides: { spontaneousSilence: null, replyJitter: 0 } };

async function openLabLive(page: Page) {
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
  await page.goto('/#screen=pattern-lab', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response as Record<string, unknown>;
  // Gradient is library-only, so it streams frames (a bank look would be native).
  await choosePattern(page, 'gradient');
  await closeControls(page);
  await page.getByRole('button', { name: 'Live preview', exact: true }).click();
  return { card, timing, status };
}

const isStop = (r: { path: string; body?: unknown }) => r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''));
const isLookWrite = (r: { path: string; method?: string; body?: unknown }) =>
  r.path === '/api/config' || r.path === '/api/playlist' || (r.path === '/api/control' && !isStop(r));

test('Pattern Lab frames reach the card within 3 s', async ({ page }) => {
  const { card, status } = await openLabLive(page);
  const started = Date.now();
  await expect.poll(() => card.frames.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(Date.now() - started).toBeLessThan(3500);
  await expect(page.getByRole('button', { name: 'Stop preview', exact: true })).toBeVisible();
  expect(await status()).toMatchObject({ streaming: true });
});

test('a card restart says reconnecting, then the frames return without a click', async ({ page }) => {
  const { card, timing, status } = await openLabLive(page);
  await expect.poll(() => card.frames.length, { timeout: 10_000 }).toBeGreaterThan(3);
  const before = card.frames.length;
  timing.restart();
  await expect(page.locator('.plab-live-preview [role="status"]')).toContainText('Reconnecting to the card', { timeout: 20_000 });
  // The button never flipped off: the owner has nothing to press.
  await expect(page.getByRole('button', { name: 'Stop preview', exact: true })).toBeVisible();
  await expect.poll(() => card.frames.length, { timeout: 70_000 }).toBeGreaterThan(before + 3);
  await expect(page.locator('.plab-live-preview [role="status"]')).not.toContainText('Reconnecting to the card', { timeout: 20_000 });
  expect(await status()).toMatchObject({ streaming: true });
});

test('leaving Pattern Lab sends one stop and the card keeps its look', async ({ page }) => {
  const { card, status } = await openLabLive(page);
  await expect.poll(() => card.frames.length, { timeout: 5000 }).toBeGreaterThan(0);
  const stopsBefore = card.requests.filter(isStop).length;
  const writesBefore = card.requests.filter(isLookWrite).length;
  await openStudioPlace(page, 'Patterns');
  await expect.poll(async () => (await status()).streaming, { timeout: 8000 }).toBe(false);
  expect(card.requests.filter(isStop).length - stopsBefore).toBe(1);
  expect(card.requests.filter(isLookWrite).length - writesBefore, 'nothing written to look, zones or playlist').toBe(0);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});

test('switching project while live drops the claim and writes nothing to the card', async ({ page }) => {
  const { card, status } = await openLabLive(page);
  await expect.poll(() => card.frames.length, { timeout: 5000 }).toBeGreaterThan(0);
  const writesBefore = card.requests.filter(isLookWrite).length;
  await projectAction(page, 'New project');
  await expect.poll(async () => (await status()).streaming, { timeout: 10_000 }).toBe(false);
  // Live preview turned itself off: nothing will claim the lights again for the new project.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Live preview', exact: true })).toBeVisible();
  const after = card.frames.length;
  await page.waitForTimeout(1500);
  expect(card.frames.length, 'no frame after the project changed').toBe(after);
  expect(card.requests.filter(isLookWrite).length - writesBefore, 'no look, zone, playlist or config write').toBe(0);
  const claims = await page.evaluate(async () => {
    const { lightsDirector } = await import('/src/lib/lightsDirector.js');
    return lightsDirector.getState().driver;
  });
  expect(claims).toBe(null);
});
