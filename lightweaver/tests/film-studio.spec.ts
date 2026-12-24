import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { guardLaunchOptions } from './harness/networkGuard';

// Make a film: the piece on a wall, played and saved as a video or a picture. It reads the
// project and changes nothing in it.
test.use({ launchOptions: { ...guardLaunchOptions, args: [...(guardLaunchOptions.args || []), '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

const RING = (r: number) => `<circle cx="200" cy="200" r="${r}"/>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400mm" height="400mm">
  <g id="halo" data-name="Halo light">${RING(170)}</g>
  <g id="disc" data-name="Back disc">${RING(190)}${RING(20)}</g>
</svg>`;

const layout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout);

async function open(page: Page, { artwork = true } = {}) {
  // Drawing is slow without a graphics chip, so the test films a small picture for one second.
  await page.route('**/src/lib/film/filmPlan.js*', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('[1920, 1080]', '[320, 180]').replace('[1080, 1920]', '[180, 320]').replace('LENGTHS = [10', 'LENGTHS = [1');
    await route.fulfill({ response, body });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  if (!artwork) return;
  await page.locator('input[accept^=".svg"]').first().setInputFiles({ name: 'piece.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
  await expect.poll(async () => (await layout(page))?.strips?.length).toBe(1);
}
const film = (page: Page) => page.getByTestId('film-studio');
const hang = async (page: Page) => {
  await page.evaluate(() => { window.location.hash = '#screen=layout&film=open'; });
  await expect(page.getByTestId('film-picture')).toHaveAttribute('data-status', 'ready', { timeout: 30000 });
};

test('the film opens from the File menu, keeps what was chosen, and leaves the project alone', async ({ page }) => {
  await open(page);
  const before = JSON.stringify(await layout(page));
  await page.getByTestId('menu-button').click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Make a film…' }).click();
  await expect(film(page)).toBeVisible();
  expect(page.url()).toContain('film=open');
  await expect(page.getByTestId('film-picture')).toHaveAttribute('data-status', 'ready', { timeout: 30000 });
  await expect(page.getByTestId('film-canvas')).toBeVisible();

  await page.locator('[data-testid="film-wood"] [data-value="oak"]').click();
  await page.locator('[data-testid="film-shape"] [data-value="tall"]').click();
  const box = (await page.getByTestId('film-picture').boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(9 / 16, 1);

  // Keys meant for the canvas behind stay in the window.
  await page.locator('[data-testid="film-wood"] [data-value="oak"]').press('Delete');
  await page.keyboard.press('Escape');
  await expect(film(page)).toHaveCount(0);
  expect(page.url()).not.toContain('film=');
  expect(JSON.stringify(await layout(page))).toBe(before);

  await hang(page);
  await expect(page.locator('[data-testid="film-wood"] [data-value="oak"]')).toHaveAttribute('aria-checked', 'true');
  await page.goBack();
  await expect(film(page)).toHaveCount(0);
});

test('Save film gives a video of every picture, and Save a picture gives a JPEG', async ({ page }) => {
  test.setTimeout(150000);
  await open(page);
  await hang(page);
  await page.locator('[data-testid="film-length"] [data-value="1"]').click();
  await page.getByTestId('film-title').fill('');
  const canEncode = await page.evaluate(() => typeof VideoEncoder !== 'undefined');
  expect(canEncode).toBe(true);
  const [video] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.getByTestId('film-save').click()]);
  expect(video.suggestedFilename()).toMatch(/ film\.mp4$/);
  const bytes = readFileSync(await video.path());
  expect(bytes.toString('latin1', 4, 8)).toBe('ftyp');
  expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'));
  expect(bytes.readUInt32BE(bytes.indexOf('stsz') + 12)).toBe(30);
  await expect(page.getByTestId('film-saved')).toContainText('Film saved');

  const [picture] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByTestId('film-save-picture').click()]);
  expect(readFileSync(await picture.path()).readUInt16BE(0)).toBe(0xffd8);
});

test('a film can be stopped, and an empty project says what to do first', async ({ page }) => {
  await open(page);
  await hang(page);
  await page.getByTestId('film-save').click();
  await expect(page.getByTestId('film-progress')).toBeVisible();
  await page.getByTestId('film-stop').click();
  await expect(page.getByTestId('film-save')).toBeEnabled({ timeout: 20000 });
  await expect(page.getByTestId('film-saved')).toHaveCount(0);

  await open(page, { artwork: false });
  await page.evaluate(() => { window.location.hash = '#screen=layout&film=open'; });
  await expect(page.getByTestId('film-empty')).toBeVisible();
  await expect(page.getByTestId('film-save')).toBeDisabled();
});
