import { test, expect, type Page } from '@playwright/test';

// The Build tab: a dropped SVG becomes sheets of wood and lights, in the file's order.
const RING = (r: number) => `<circle cx="200" cy="200" r="${r}"/>`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400mm" height="400mm">
  <g id="halo" data-name="Halo light">${RING(170)}</g>
  <g id="disc" data-name="Back disc">${RING(190)}${RING(20)}</g>
  <g id="ring" data-name="Ring light">${RING(130)}</g>
  <g id="flower" data-name="Flower">${RING(110)}${RING(30)}</g>
</svg>`;

const layout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout);
const rows = (page: Page) => page.locator('[data-stack-id]').evaluateAll(all => all.map(row => row.querySelector('.bld-name')?.textContent));

async function drop(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('input[accept^=".svg"]').first().setInputFiles({ name: 'piece.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
  // The starter already has two strips. Read the wiring only once the
  // autosave contains this imported artwork, including the ring layer.
  await expect.poll(async () => (await layout(page))?.svgText).toContain('Ring light');
  await expect.poll(async () => (await layout(page))?.strips?.length).toBe(2);
  await page.getByTestId('mode-build').click();
}

test('a dropped file stacks itself: wood is not wired, and each light says what it shines on', async ({ page }) => {
  await drop(page);
  expect(await rows(page)).toEqual(['Flower', 'Ring light', 'Back disc', 'Halo light']);
  await expect(page.getByTestId('layout-wall-view')).toHaveAttribute('data-sheets', '2');
  await page.getByTestId('build-row-ring').click();
  await expect(page.getByTestId('build-sentence')).toHaveText('Shines on Back disc');
  await page.getByTestId('build-row-halo').click();
  await expect(page.getByTestId('build-sentence')).toHaveText('Shines on the wall');
});

test('dragging a light changes what it lights, the way it faces is kept, and the wiring is untouched', async ({ page }) => {
  await drop(page);
  const wiring = JSON.stringify((await layout(page)).wiring);
  const from = (await page.getByTestId('build-row-ring').boundingBox())!;
  const top = (await page.getByTestId('build-row-flower').boundingBox())!;
  await page.mouse.move(from.x + 80, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(top.x + 80, top.y + 3, { steps: 6 });
  await page.mouse.up();
  expect(await rows(page)).toEqual(['Ring light', 'Flower', 'Back disc', 'Halo light']);
  await expect(page.getByTestId('build-sentence')).toHaveText('Shines on Flower');

  await page.getByTestId('build-aim-ring-side').click();
  await expect(page.getByTestId('build-sentence')).toHaveText('On its side, across Flower');
  await expect.poll(async () => (await layout(page)).woodStack?.[0]).toEqual({ kind: 'light', id: 'ring', aim: 'side' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-build').click();
  await expect(page.getByTestId('build-aim-ring-side')).toHaveAttribute('aria-checked', 'true');

  await page.getByTestId('build-row-ring').click();
  await page.getByTestId('build-shine-wall').click();
  await expect(page.getByTestId('build-sentence')).toHaveText('Shines on the wall');
  expect((await rows(page)).at(-1)).toBe('Ring light');
  expect(JSON.stringify((await layout(page)).wiring)).toBe(wiring);
});

test('a layer can be turned from lights into wood and back, and leaving Build shows the LED chips again', async ({ page }) => {
  await drop(page);
  await page.getByTestId('build-row-ring').click();
  await page.getByTestId('build-kind-wood').click();
  await expect(page.getByTestId('build-row-ring')).toHaveAttribute('data-kind', 'wood');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(1);
  await page.getByTestId('build-kind-light').click();
  await expect(page.getByTestId('build-row-ring')).toHaveAttribute('data-kind', 'light');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(2);

  await page.getByTestId('mode-arrange-tab').click();
  await expect(page.getByTestId('build-panel')).toHaveCount(0);
  await expect(page.getByTestId('layout-wall-view')).toHaveCount(0);
  await expect(page.locator('[data-strip-chips]').first()).toBeAttached();
});
