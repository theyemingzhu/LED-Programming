import { test, expect, type Page } from '@playwright/test';
import { PATTERNS_FIXTURES } from './harness/patternsFixtures.mjs';

// The canvas behaves like an Illustrator artboard: opening, closing or resizing a panel beside it never moves
// or rescales the drawing, unless the view is a fit, which refits as it always did. The width handle is a
// 12 px target on the side panel's left edge.

test.use({ viewport: { width: 1440, height: 900 } });

async function openLayout(page: Page) {
  const project = (PATTERNS_FIXTURES as Record<string, () => unknown>).tree();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(saved => {
    localStorage.setItem('lw_layout_owner_mode', '1');
    if (sessionStorage.getItem('lw_seeded')) return;
    sessionStorage.setItem('lw_seeded', '1');
    localStorage.setItem('lw_autosave_v3', JSON.stringify(saved));
  }, project);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wiring-panel')).toBeVisible();
  await expect(page.locator('[data-strip-hit]').first()).toBeAttached();
  await expect(page.getByTestId('layout-side-resize')).toBeVisible();
}

// Where the first strip is on screen: its corner and size.
const mark = (page: Page) => page.locator('path[data-strip-path]').first().evaluate(el => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});
async function settle(page: Page) { await page.waitForTimeout(150); }
async function expectSteady(page: Page, before: { x: number; y: number; w: number; h: number }) {
  await settle(page);
  const after = await mark(page);
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  expect(Math.abs(after.w - before.w)).toBeLessThan(0.5);
  expect(Math.abs(after.h - before.h)).toBeLessThan(0.5);
}

async function zoomIn(page: Page) {
  const body = (await page.locator('.la:not(.la--header) main.body').boundingBox())!;
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -60);
  await page.keyboard.up('Control');
  await settle(page);
}

test('off fit, panel changes never move or rescale the drawing', async ({ page }) => {
  await openLayout(page);
  await zoomIn(page);
  const before = await mark(page);

  // Collapse to the rail and expand again.
  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail')).toBeVisible();
  await expectSteady(page, before);
  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail')).toHaveCount(0);
  await expectSteady(page, before);

  // Drag the width handle wider, then double-click to reset.
  const handle = page.getByTestId('layout-side-resize');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + 200);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - 120, hb.y + 200, { steps: 6 });
  await page.mouse.up();
  await expectSteady(page, before);
  await handle.dblclick();
  await expectSteady(page, before);

  // Close and open the tool strip.
  await page.getByTestId('layout-tool-strip-close').click();
  await expect(page.getByTestId('layout-tool-strip')).toHaveCount(0);
  await expectSteady(page, before);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:tools-strip', { detail: { open: true } })));
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
  await expectSteady(page, before);
});

test('in fit, a resize refits as before', async ({ page }) => {
  await openLayout(page);
  await zoomIn(page);
  await page.locator('.la-fit-board').click();
  await settle(page);
  const fitted = await mark(page);
  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail')).toBeVisible();
  await settle(page);
  const wider = await mark(page);
  // The canvas got wider but not taller; a fit view keeps the artwork framed, so its screen place follows the canvas.
  expect(Math.abs(wider.x - fitted.x) + Math.abs(wider.w - fitted.w)).toBeGreaterThan(1);
});

test('the width handle is a 12 px target that resizes, resets, takes arrow keys and never starts a canvas gesture', async ({ page }) => {
  await openLayout(page);
  const handle = page.getByTestId('layout-side-resize');
  const side = page.locator('.la:not(.la--header) aside.side');
  const box = (await handle.boundingBox())!;
  expect(Math.round(box.width)).toBe(12);
  const sideBox = (await side.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - sideBox.x)).toBeLessThan(2.5); // the panel's own 1 px border is in between
  await expect(handle).toHaveCSS('cursor', 'col-resize');
  await expect(handle).toHaveAttribute('aria-valuemin', '280');
  await expect(handle).toHaveAttribute('aria-valuemax', '720');

  // Nothing covers it: the element at its centre is the handle.
  const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-testid'), { x: box.x + box.width / 2, y: box.y + 300 });
  expect(top).toBe('layout-side-resize');

  const startWidth = Math.round(sideBox.width);
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Math.round((await side.boundingBox())!.width)).toBe(startWidth + 16);
  await expect(handle).toHaveAttribute('aria-valuenow', String(startWidth + 16));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => Math.round((await side.boundingBox())!.width)).toBe(startWidth - 16);

  // A drag from the very edge of the target changes the width, and does not select or pan the canvas.
  await zoomIn(page);
  const view = await mark(page);
  const selected = await page.locator('[data-strip-selected="true"], .strip-selected').count();
  const edge = (await handle.boundingBox())!;
  await page.mouse.move(edge.x + 1, edge.y + 300);
  await page.mouse.down();
  await page.mouse.move(edge.x - 79, edge.y + 300, { steps: 5 });
  await page.mouse.up();
  const dragged = Math.round((await side.boundingBox())!.width);
  expect(dragged).toBeGreaterThan(startWidth - 16 + 60);
  expect(await page.locator('[data-strip-selected="true"], .strip-selected').count()).toBe(selected);
  await expectSteady(page, view);

  await handle.dblclick();
  await expect.poll(async () => Math.round((await side.boundingBox())!.width)).toBe(startWidth);
});
