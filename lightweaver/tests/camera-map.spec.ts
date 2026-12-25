import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { guardLaunchOptions } from './harness/networkGuard';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

// Map lights with a camera: a film of the piece playing its light code puts every light where it
// really is. The film is made up (tests/harness/makeCameraFilm.mjs): 64 lights on a bent line.
test.use({ launchOptions: guardLaunchOptions });

const FILM = fileURLToPath(new URL('./fixtures/camera-64.webm', import.meta.url));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400mm" height="400mm"><g id="halo"><circle cx="200" cy="200" r="170"/></g></svg>';
type Strip = { id: string; name: string; pixelCount: number; pathData: string; pixels: { x: number; y: number }[] };
const layout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout);
const strip = async (page: Page): Promise<Strip> => (await layout(page)).strips[0];

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('input[accept^=".svg"]').first().setInputFiles({ name: 'piece.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
  await expect.poll(async () => (await layout(page))?.strips?.[0]?.pixelCount).toBe(64);
  await page.getByTestId('menu-button').click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Map lights with a camera…' }).click();
  await expect(page.getByTestId('camera-map')).toBeVisible();
}

test('a film puts every light in its place, in one step that Undo takes back', async ({ page }) => {
  test.setTimeout(180000);
  await open(page);
  expect(page.url()).toContain('camera=open');
  await expect(page.getByTestId('camera-play')).toBeDisabled(); // no card here
  await expect(page.getByTestId('camera-no-card')).toBeVisible();
  const before = await strip(page);

  await page.getByTestId('camera-file').setInputFiles(FILM);
  await expect(page.getByTestId('camera-progress')).toBeVisible();
  await expect(page.getByTestId('camera-result')).toBeVisible({ timeout: 150000 });
  const seen = Number((await page.getByTestId('camera-result').textContent())!.match(/^(\d+) of 64/)![1]);
  expect(seen).toBeGreaterThanOrEqual(54);
  await expect(page.getByTestId('camera-picture')).toBeVisible();
  await expect(page.getByTestId('camera-from-back')).toBeVisible(); // a ring is not this shape

  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/found.png` });
  await page.getByTestId('camera-place').click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/after.png` });
  await expect(page.getByTestId('camera-map')).toHaveCount(0);
  await expect.poll(async () => (await strip(page)).pathData).not.toBe(before.pathData);
  const after = await strip(page);
  expect([after.id, after.name, after.pixelCount, after.pixels.length]).toEqual([before.id, before.name, 64, 64]);
  // True size: 60 lights a metre in a 400 mm wide drawing, so 16.7 a step, and the long right angle is there.
  const gap = (a: number, b: number) => Math.hypot(after.pixels[a].x - after.pixels[b].x, after.pixels[a].y - after.pixels[b].y);
  expect(gap(2, 22) / 20).toBeGreaterThan(15.8);
  expect(gap(2, 22) / 20).toBeLessThan(17.6);
  expect(gap(2, 40)).toBeGreaterThan(420);
  expect(gap(2, 40)).toBeLessThan(540);

  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(async () => (await strip(page)).pathData).toBe(before.pathData);
});

test('a film without the light code says so and changes nothing', async ({ page }) => {
  await open(page);
  const before = JSON.stringify(await layout(page));
  await page.getByTestId('camera-file').setInputFiles({ name: 'not a film.mp4', mimeType: 'video/mp4', buffer: Buffer.from('nothing') });
  await expect(page.getByTestId('camera-problem')).toContainText('cannot open that film', { timeout: 30000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('camera-map')).toHaveCount(0);
  expect(page.url()).not.toContain('camera=');
  expect(JSON.stringify(await layout(page))).toBe(before);
});

test('the card plays the code live, says when the film is long enough, and gets its own look back', async ({ page }) => {
  const { card } = createPracticeCard(cardState('playing'), { timing: 'real' });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  await page.evaluate(() => { window.location.hash = '#screen=layout&camera=open'; });
  await expect(page.getByTestId('camera-play')).toBeEnabled({ timeout: 30000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/start.png` });
  await page.getByTestId('camera-play').click();
  await expect(page.getByTestId('camera-clock')).toContainText('Film now', { timeout: 30000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/playing.png` });
  const looks = (hex: string) => { const rgb = [0, 2, 4].map(at => parseInt(String(hex).slice(at, at + 2), 16)); return rgb.every(v => !v) ? 'dark' : ['red', 'green', 'blue'][rgb.indexOf(Math.max(...rgb))]; };
  // Within one round: a moment of dark, all lit lights alike, then each its own colour.
  const seen = () => new Set(card.frames.map((frame: string[]) => { const on = [...new Set(frame.map(looks).filter(look => look !== 'dark'))]; return on.length > 1 ? 'words' : on[0] || 'dark'; }));
  await expect.poll(() => ['dark', 'red', 'green', 'blue', 'words'].filter(look => seen().has(look)).length, { timeout: 20000 }).toBe(5);
  await page.getByTestId('camera-play-stop').click();
  await expect.poll(async () => ((await card.handleBridge('status', {})).response as { streaming?: boolean }).streaming, { timeout: 15000 }).not.toBe(true);
});
