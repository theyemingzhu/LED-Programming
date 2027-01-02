import { expect, test } from '@playwright/test';
import { MATRIX_CARD_ID } from './harness/cardStates';
import {
  drawing, paths, expectNoCardChange as noCardChange,
  openPartialArtwork as openPartial, readBrowserProject as read,
} from './harness/partialArtwork';

const file = (svg: string) => ({ name: 'Branch.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });

for (const width of [1440, 390]) test.describe('drawing fit at ' + width, () => {
  test.use({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
  test('late SVG recovery frames all measured paths at their saved scale', async ({ page }, info) => {
    const { card, library, initial, saved } = await openPartial(page, { hold: true });
    await library.delayedReadStarted;
    const first = page.locator('[data-strip-hit="strip-1"]').first();
    await expect(first).toBeAttached();
    await expect(first).not.toHaveAttribute('d', paths[0]);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    library.releaseRead();
    await expect(first).toHaveAttribute('d', paths[0]);
    await expect.poll(async () => (await read(page)).layout.svgText).toBe(drawing);
    await page.screenshot({ path: info.outputPath('late-artwork.png') });
    const measure = () => page.getByTestId('layout-stage').evaluate(stage => {
      const box = stage.getBoundingClientRect();
      const hits = [...stage.querySelectorAll('[data-strip-hit]')].map(p => p.getBoundingClientRect());
      const left = Math.min(...hits.map(r => r.left));
      const right = Math.max(...hits.map(r => r.right));
      const top = Math.min(...hits.map(r => r.top));
      const bottom = Math.max(...hits.map(r => r.bottom));
      return {
        inView: left >= box.left && right <= box.right && top >= box.top && bottom <= box.bottom,
        fraction: Math.max((right - left) / box.width, (bottom - top) / box.height),
      };
    });
    await expect.poll(measure).toMatchObject({ inView: true });
    await expect.poll(async () => (await measure()).fraction).toBeGreaterThan(0.53);
    expect((await read(page)).layout.pxPerMm).toBe(2.5);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(first).toHaveAttribute('d', paths[0]);
    await expect.poll(async () => (await measure()).fraction).toBeGreaterThan(0.53);
    expect((await read(page)).layout.pxPerMm).toBe(2.5);
    expect(saved.document).toEqual(initial);
    noCardChange(card);
  });
});

test('older installed copies that retained their placed SVG strips regain the drawing in place', async ({ page }) => {
  const { card, before, saved, initial } = await openPartial(page, { placed: 'exact' });
  await expect.poll(async () => (await read(page)).layout.svgText, { timeout: 12_000 }).toBe(drawing);
  const opened = await read(page);
  expect(opened.layout.strips).toEqual(before.layout.strips);
  expect(opened.layout.wiring).toEqual(before.layout.wiring);
  expect(opened.devices.standaloneController).toEqual(before.devices.standaloneController);
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  expect(saved.document).toEqual(initial);
  noCardChange(card);
});

test('a moved strip in an old card copy is never reset to an earlier placement', async ({ page }) => {
  const { card, before } = await openPartial(page, { placed: 'moved' });
  await page.getByTestId('room-switch').getByRole('button', { name: 'Card', exact: true }).click();
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Open library version');
  const opened = await read(page);
  expect(opened.layout.svgText).toBeFalsy();
  expect(opened.layout.strips).toEqual(before.layout.strips);
  noCardChange(card);
});

for (const screen of ['layout', 'pattern'] as const) test('automatic artwork on ' + screen + ' brings back the drawing and strips without replacing playback', async ({ page }, info) => {
  const { saved, initial, card, before, library } = await openPartial(page, { screen });
  await expect.poll(async () => (await read(page)).layout.svgText, { timeout: 12_000 }).toBe(drawing);
  const result = await read(page);
  expect(result.layout.strips.map((s: any) => s.pathData)).toEqual(paths);
  expect(result.layout.wiring).toEqual(before.layout.wiring);
  expect(result.layout.patchBoard).toEqual(before.layout.patchBoard);
  expect(result.cardBinding).toEqual(before.cardBinding);
  expect(result.devices.standaloneController).toEqual(before.devices.standaloneController);
  await expect(page.getByRole('button', { name: 'Restore SVG' })).toHaveCount(0);
  if (screen === 'pattern') await page.getByTestId('room-switch').getByRole('button', { name: 'Layout', exact: true }).click();
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  await page.screenshot({ path: info.outputPath('drawing-returned.png') });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', MATRIX_CARD_ID, { timeout: 15_000 });
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  expect((await read(page)).layout.svgText).toBe(drawing);
  expect(library.updateCount).toBe(0);
  expect(saved.document).toEqual(initial);
  expect(saved.revision).toBe(1);
  noCardChange(card);
});

test('a late drawing read cannot change the layout after the user takes control', async ({ page }) => {
  const { card, library, saved } = await openPartial(page, { hold: true });
  const control = page.getByTestId('controller-menu');
  const before = await read(page);
  const readResult = page.waitForResponse(r => new URL(r.url()).pathname === '/api/library/projects/' + saved.id);
  try {
    await library.delayedReadStarted;
    await control.click();
    await page.getByTestId('controller-claim').click();
    await expect(control).toHaveAttribute('data-state', 'owned');
  } finally {
    library.releaseRead();
  }
  await (await readResult).finished();
  // Allow the automatic recovery and the debounced browser copy to settle.
  await page.waitForTimeout(1_200);
  await expect(control).toHaveAttribute('data-state', 'owned');
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', /^M 80 100 L /);
  const after = await read(page);
  expect(after.layout).toEqual(before.layout);
  expect(after.devices).toEqual(before.devices);
  expect(library.updateCount).toBe(0);
  expect(card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/projects/commit'].includes(r.path))).toEqual([]);
});

test('a newer drawing during automatic recovery leaves the open card copy untouched', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { library, saved, card } = await openPartial(page, { hold: true });
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', /^M 80 100 L /);
  await expect(page.locator('button.la-import-svg:visible').first()).toBeInViewport();
  const before = await read(page);
  const readResult = page.waitForResponse(r => new URL(r.url()).pathname === '/api/library/projects/' + saved.id);
  try {
    await library.delayedReadStarted;
    saved.revision++;
  } finally {
    library.releaseRead();
  }
  await (await readResult).finished();
  await expect(page.locator('button.la-import-svg:visible').first()).toBeEnabled();
  await page.screenshot({ path: info.outputPath('partial-phone.png') });
  const after = await read(page);
  expect(after.layout).toEqual(before.layout);
  expect(after.devices).toEqual(before.devices);
  noCardChange(card);
});

for (const same of [true, false]) test(same
  ? 'Import SVG reconnects exact saved strip positions without replacing the card setup'
  : 'a different SVG keeps card strips waiting for manual placement', async ({ page }, info) => {
  const { saved, initial, card, library } = await openPartial(page, { hold: true });
  // Delay the background lookup. The owner's explicit import must take precedence.
  await library.delayedReadStarted;
  const before = await read(page);
  expect(card.frames.length, 'before file selection').toBe(0);
  const svg = same ? drawing : drawing.replace('240 40', '340 40');
  const importSvg = async () => {
    const event = page.waitForEvent('filechooser');
    await page.locator('button.la-import-svg:visible').first().click();
    await (await event).setFiles(file(svg));
  };
  await importSvg();
  await expect.poll(async () => (await read(page)).layout.svgText).toBe(svg);
  library.releaseRead();
  const expected = same ? paths : before.layout.strips.map((strip: any) => strip.pathData);
  await expect.poll(async () => (await read(page)).layout.strips.map((strip: any) => strip.pathData)).toEqual(expected);
  const after = await read(page);
  expect(after.layout.wiring).toEqual(before.layout.wiring);
  expect(after.layout.patchBoard).toEqual(before.layout.patchBoard);
  expect(after.devices.standaloneController).toEqual(before.devices.standaloneController);
  expect(after.layout.strips[1].reversed).toBe(true);
  if (same) {
    expect(after.layout.pxPerMm).toBe(2.5);
    expect(after.layout.strips[2].twinOf).toBe('strip-1');
    await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
    await page.screenshot({ path: info.outputPath('reconnected.png') });
    await importSvg();
    await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  }
  noCardChange(card);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await read(page)).layout.svgText).toBe(before.layout.svgText);
  const undo = await read(page);
  expect(undo.layout.strips).toEqual(before.layout.strips);
  expect(undo.layout.wiring).toEqual(before.layout.wiring);
  expect(saved.document).toEqual(initial);
  expect(saved.revision).toBe(1);
  // A real Undo is an explicit editor action and may start live preview.
  // It must never install a change just to remove the drawing again.
  expect(card.requests.filter(r => r.method === 'POST' && /config|projects|activate|install|reboot|update/.test(r.path))).toEqual([]);
});
