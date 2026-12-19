import { test, expect, type Page } from '@playwright/test';
import { PATTERNS_FIXTURES } from './harness/patternsFixtures.mjs';

// Layout on a desktop screen: the tools stand in a narrow strip down the left
// edge of the canvas, the view, preview and save controls sit in the app header,
// and there is no toolbar row, so the canvas keeps that height. Below 901px
// wide the old toolbar row is unchanged.

async function openOwnerLayout(page: Page) {
  const project = (PATTERNS_FIXTURES as Record<string, () => unknown>).tree();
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
}

const stripCount = (page: Page) => page.locator('[data-strip-hit]').count();

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the tools stand in a strip beside the canvas in order, and the pressed tool follows the choice', async ({ page }) => {
    await openOwnerLayout(page);
    const strip = page.getByTestId('layout-tool-strip');
    await expect(strip).toBeVisible();
    // In Wiring the strip holds the wire tools; the drawing tools belong to Arrange.
    await expect(strip.getByTestId('wire-tool-wire')).toBeVisible();
    await page.getByTestId('mode-arrange').click();
    await expect(strip.getByTestId('wire-tool-wire')).toHaveCount(0);
    const stripBox = (await strip.boundingBox())!;
    expect(Math.round(stripBox.width)).toBe(32);

    const names = ['Selection', 'Hand', 'Zoom', 'Add strip', 'Import SVG', 'Undo', 'Redo'];
    const tops: number[] = [];
    for (const name of names) {
      const button = strip.getByRole('button', { name, exact: true });
      await expect(button).toBeVisible();
      const box = (await button.boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(28.5);
      expect(box.x).toBeGreaterThanOrEqual(stripBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(stripBox.x + stripBox.width);
      tops.push(box.y);
    }
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);

    // The canvas starts where the strip ends.
    const body = (await page.locator('.la.la--strip .body').boundingBox())!;
    expect(body.x).toBeGreaterThanOrEqual(stripBox.x + stripBox.width - 1);

    await page.getByTestId('layout-tool-hand').click();
    await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('layout-tool-select')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('layout-tool-zoom').click();
    await expect(page.getByTestId('layout-tool-zoom')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('layout-tool-select').click();
    await expect(page.getByTestId('layout-tool-select')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Add strip opens its chooser beside the strip, and a dragged line makes a strip', async ({ page }) => {
    await openOwnerLayout(page);
    const before = await stripCount(page);
    const strip = page.getByTestId('layout-tool-strip');
    await page.getByTestId('layout-add-strip').click();
    const tray = page.getByTestId('add-strip-tray');
    await expect(tray).toBeVisible();
    const stripBox = (await strip.boundingBox())!;
    const trayBox = (await tray.boundingBox())!;
    expect(trayBox.x).toBeGreaterThanOrEqual(stripBox.x + stripBox.width);
    expect(trayBox.y).toBeLessThan(stripBox.y + stripBox.height);

    await page.getByTestId('add-strip-tool-line').click();
    const svg = (await page.locator('[data-strip-hit]').first().evaluate(el => {
      const box = el.closest('svg')!.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }));
    const from = { x: svg.x + svg.width * 0.3, y: svg.y + svg.height * 0.8 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 160, from.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => stripCount(page)).toBe(before + 1);
  });

  test('there is no toolbar row; zoom, play and save controls work from the header', async ({ page }) => {
    await openOwnerLayout(page);
    await expect(page.locator('.la > .toolbar')).toHaveCount(0);
    // The canvas begins at the top of the Layout area: nothing sits above it.
    const la = (await page.locator('.la.la--strip').boundingBox())!;
    const body = (await page.locator('.la.la--strip .body').boundingBox())!;
    expect(Math.abs(body.y - la.y)).toBeLessThanOrEqual(1);

    const header = page.locator('header.topbar');
    const readout = header.getByTestId('layout-zoom-percentage');
    await expect(readout).toBeVisible();
    const before = await readout.textContent();
    await header.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(() => readout.textContent()).not.toBe(before);

    const play = header.getByTestId('layout-preview-play');
    await expect(play).toBeVisible();
    const pressed = await play.getAttribute('aria-pressed');
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', pressed === 'true' ? 'false' : 'true');

    // The tool and add buttons are not up there.
    await expect(header.getByTestId('layout-add-strip')).toHaveCount(0);
    await expect(header.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    // The View menu opens inside the window.
    await readout.click();
    const menu = page.locator('.lw-zoom-menu-list');
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1440);
  });
});

test.describe('narrow desktop', () => {
  test.use({ viewport: { width: 1000, height: 800 } });

  test('the strip stays and the header has no room, so the other controls keep a slim row', async ({ page }) => {
    await openOwnerLayout(page);
    await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
    const slim = page.locator('.la > .toolbar.la-workspace-toolbar--slim');
    await expect(slim.getByTestId('layout-zoom-percentage')).toBeVisible();
    await expect(slim.getByTestId('layout-preview-play')).toBeVisible();
    await expect(page.locator('header.topbar').getByTestId('layout-zoom-percentage')).toHaveCount(0);
  });
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('nothing changes at 390px: the toolbar row is there and there is no strip', async ({ page }) => {
    await openOwnerLayout(page);
    await expect(page.getByTestId('layout-tool-strip')).toHaveCount(0);
    await expect(page.locator('.la > .toolbar')).toHaveCount(1);
    await expect(page.locator('.la > .toolbar').getByTestId('layout-add-strip')).toBeVisible();
    await expect(page.locator('header.topbar').getByTestId('layout-zoom-percentage')).toHaveCount(0);
  });
});

test('the strip closes from its own control and opens again from the Window menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout');
  // The Window menu is on the side panel, which a piece with artwork has.
  await page.setInputFiles('input[accept^=".svg"]', {
    name: 'line.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300mm" viewBox="0 0 300 100"><path d="M 20 50 H 280" fill="none" stroke="white"/></svg>'),
  });
  await expect(page.getByTestId('dock-window-menu')).toBeVisible();
  const strip = page.getByTestId('layout-tool-strip');
  await expect(strip).toBeVisible();
  const before = (await page.locator('.la:not(.la--header) .body').boundingBox())!;
  await page.getByTestId('layout-tool-strip-close').click();
  await expect(strip).toHaveCount(0);
  const closed = (await page.locator('.la:not(.la--header) .body').boundingBox())!;
  expect(closed.x).toBeLessThan(before.x);
  expect(Math.abs(closed.y - before.y)).toBeLessThan(1);
  // It stays closed after a reload, and the Window menu brings it back. The View menu no longer lists it.
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.getByTestId('layout-tool-strip')).toHaveCount(0);
  await page.getByTestId('layout-zoom-percentage').click();
  await expect(page.getByTestId('view-menu-tools')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-tools')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('dock-window-tools').click();
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-tools')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  // Another menu can ask for it by its event.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:tools-strip', { detail: { open: false } })));
  await expect(page.getByTestId('layout-tool-strip')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:tools-strip', { detail: { open: true } })));
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
});

test('the tools tear off by their grip, float, and dock in the left bar or beside the canvas again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout');
  await page.setInputFiles('input[accept^=".svg"]', {
    name: 'line.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300mm" viewBox="0 0 300 100"><path d="M 20 50 H 280" fill="none" stroke="white"/></svg>'),
  });
  // The drawing tools live in Arrange; Wiring swaps in the wire tools.
  await page.getByTestId('mode-arrange').click();
  const strip = page.getByTestId('layout-tool-strip');
  await expect(strip).toHaveAttribute('data-place', 'strip');
  const body = page.locator('.la:not(.la--header) .body');
  const docked = (await body.boundingBox())!;

  // Carry it out over the canvas: it floats where it was dropped, and the canvas takes the strip's room.
  const grip = (await page.getByTestId('layout-tool-strip-grip').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(500, 300, { steps: 6 });
  await page.mouse.move(520, 320, { steps: 2 });
  await page.mouse.up();
  await expect(strip).toHaveAttribute('data-place', 'float');
  const floated = (await strip.boundingBox())!;
  expect(floated.x).toBeGreaterThan(400);
  expect((await body.boundingBox())!.x).toBeLessThan(docked.x);
  await expect(strip.getByRole('button', { name: 'Selection', exact: true })).toBeVisible();

  // It stays floating after a reload.
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.getByTestId('layout-tool-strip')).toHaveAttribute('data-place', 'float');

  // Dropped on the left bar it docks there, under the rooms.
  const rail = (await page.locator('aside.rail').boundingBox())!;
  const grip2 = (await page.getByTestId('layout-tool-strip-grip').boundingBox())!;
  await page.mouse.move(grip2.x + grip2.width / 2, grip2.y + grip2.height / 2);
  await page.mouse.down();
  await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('layout-tool-strip')).toHaveAttribute('data-place', 'rail');
  await expect(page.locator('aside.rail').getByTestId('layout-tool-strip')).toBeVisible();
  await page.locator('aside.rail').getByRole('button', { name: 'Hand', exact: true }).click();
  await expect(page.locator('aside.rail').getByRole('button', { name: 'Hand', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // The Window menu puts it back beside the canvas.
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-tools-rail')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('dock-tools-strip').click();
  await expect(page.getByTestId('layout-tool-strip')).toHaveAttribute('data-place', 'strip');
  expect(Math.abs((await body.boundingBox())!.x - docked.x)).toBeLessThan(1);
});
