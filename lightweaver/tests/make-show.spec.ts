import { test, expect, type Page } from '@playwright/test';

// Artwork in, finished show out: a dropped drawing is offered a show, the
// chooser reads it into parts, and the choice becomes ordinary layers, comps
// and Moments that can be put back whole.
const turn = (r: number, i: number, of: number) => [200 + r * Math.sin((i / of) * 2 * Math.PI), 200 - r * Math.cos((i / of) * 2 * Math.PI)];
const petals = Array.from({ length: 8 }, (_, i) => `<circle cx="${turn(100, i, 8)[0].toFixed(1)}" cy="${turn(100, i, 8)[1].toFixed(1)}" r="26"/>`).join('');
const sparks = Array.from({ length: 8 }, (_, i) => `<circle cx="${turn(150, i + 0.5, 8)[0].toFixed(1)}" cy="${turn(150, i + 0.5, 8)[1].toFixed(1)}" r="8"/>`).join('');
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400mm" height="400mm">
  <circle cx="200" cy="200" r="30"/>${petals}${sparks}<circle cx="200" cy="200" r="185"/>
</svg>`;

const project = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
const arrangements = async (page: Page) => (await project(page)).layout?.groupings?.groupings || [];
const moments = async (page: Page) => (await project(page)).devices?.standaloneController?.playlist || [];
const parts = (page: Page) => page.getByTestId('show-part').evaluateAll(rows => rows.map(row => row.querySelector('span')?.textContent));

async function drop(page: Page) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('input[accept^=".svg"]').first().setInputFiles({ name: 'flower.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
  await expect.poll(async () => (await project(page)).layout?.strips?.length).toBe(18);
}

test('a dropped drawing is read into parts, and the show it makes is ordinary layers, comps and Moments', async ({ page }) => {
  const faults: string[] = [];
  // The sandboxed preview frames have no service worker; the test browser reports that itself.
  page.on('pageerror', error => { if (!/serviceWorker/.test(error.message)) faults.push(error.message); });
  await drop(page);
  await expect(page.getByTestId('show-offer')).toBeVisible();
  await page.getByTestId('show-offer-open').click();
  await expect(page.getByTestId('make-show')).toBeVisible();
  expect(await parts(page)).toEqual(['Centre', '8 petals', '8 dots', 'Border']);

  await page.getByTestId('show-mood-forest').click();
  await page.getByTestId('show-length-hour').click();
  await page.getByTestId('make-show-use').click();
  await expect(page.getByTestId('make-show')).toHaveCount(0);
  await expect(page.getByTestId('show-trying')).toBeVisible();

  await expect.poll(async () => (await arrangements(page)).length).toBe(2);
  const made = (await arrangements(page))[1];
  expect(made.layers.map((layer: any) => layer.name)).toEqual(['Centre', '8 petals', '8 dots', 'Border']);
  expect(made.columns).toHaveLength(6);
  const shown = await moments(page);
  expect(shown.every((entry: any) => entry.type === 'comp' && entry.groupingId === made.id)).toBe(true);
  expect(Math.round(shown.reduce((sum: number, entry: any) => sum + entry.dwellSeconds, 0) / 60)).toBe(60);
  await expect(page.getByTestId('timeline')).toBeVisible();

  // Kept, it is simply the project.
  await page.getByTestId('show-keep').click();
  await expect(page.getByTestId('show-trying')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await arrangements(page)).length).toBe(2);
  expect((await moments(page)).length).toBe(shown.length);
  expect(faults).toEqual([]);
});

test('Another tries a second one in its place, and Put back returns the piece and its Timeline as they were', async ({ page }) => {
  await drop(page);
  await expect(page.getByTestId('show-offer')).toBeVisible();
  const before = { arrangements: JSON.stringify(await arrangements(page)), moments: JSON.stringify(await moments(page)) };
  await page.getByTestId('show-offer-open').click();
  await page.getByTestId('make-show-use').click();
  await expect.poll(async () => (await arrangements(page)).length).toBe(2);
  const first = JSON.stringify((await project(page)).layout.groupings);

  await page.getByTestId('show-another').click();
  await expect.poll(async () => JSON.stringify((await project(page)).layout.groupings)).not.toBe(first);
  expect(await arrangements(page)).toHaveLength(2);

  await page.getByTestId('show-put-back').click();
  await expect(page.getByTestId('show-trying')).toHaveCount(0);
  await expect.poll(async () => JSON.stringify(await arrangements(page))).toBe(before.arrangements);
  expect(JSON.stringify(await moments(page))).toBe(before.moments);
});

test('the offer can be waved away and found again in the File menu, and Moments already made are asked about first', async ({ page }) => {
  await drop(page);
  await page.getByTestId('show-offer-dismiss').click();
  await expect(page.getByTestId('show-offer')).toHaveCount(0);

  const open = async () => {
    await page.getByTestId('menu-button').click();
    await page.getByRole('menuitem', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: /Make a show from this piece/ }).click();
  };
  await open();
  await page.getByTestId('make-show-use').click();
  await page.getByTestId('show-keep').click();
  const kept = JSON.stringify(await moments(page));

  await open();
  await page.getByTestId('make-show-use').click();
  await expect(page.getByTestId('make-show-confirm')).toBeVisible();
  await page.getByTestId('make-show-cancel').click();
  await page.getByTestId('make-show-close').click();
  await expect(page.getByTestId('make-show')).toHaveCount(0);
  expect(JSON.stringify(await moments(page))).toBe(kept);
});
