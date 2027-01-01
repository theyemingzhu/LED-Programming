import { test, expect, type Page } from '@playwright/test';
import { PATTERNS_FIXTURES } from './harness/patternsFixtures.mjs';
import { zoomIn } from './harness/canvasView';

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
  // On a phone the layers are one tab of the drawer under the piece.
  // A piece in Wiring opens with Layers showing, and a press on the open tab closes it.
  if (page.viewportSize()!.width <= 600) {
    const layers = page.getByTestId('drawer-layers');
    await expect(layers).toBeVisible();
    if (await layers.getAttribute('aria-selected') !== 'true') await layers.click();
  }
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

  test('there is no toolbar row; play and save sit in the header, zoom at the foot of the canvas', async ({ page }) => {
    await openOwnerLayout(page);
    await expect(page.locator('.la > .toolbar')).toHaveCount(0);
    // The canvas begins at the top of the Layout area: nothing sits above it.
    const la = (await page.locator('.la.la--strip').boundingBox())!;
    const body = (await page.locator('.la.la--strip .body').boundingBox())!;
    expect(Math.abs(body.y - la.y)).toBeLessThanOrEqual(1);

    const header = page.locator('header.topbar');
    await expect(header.getByRole('button', { name: /^Zoom/ })).toHaveCount(0);
    await expect(header.getByTestId('layout-check-and-install')).toBeVisible();
    const readout = page.getByTestId('layout-canvas-zoom');
    await expect(readout).toBeVisible();
    const before = await readout.textContent();
    await zoomIn(page);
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
    await expect(slim.getByTestId('layout-check-and-install')).toBeVisible();
    await expect(slim.getByTestId('layout-preview-play')).toBeVisible();
    await expect(page.locator('header.topbar').getByTestId('layout-canvas-zoom')).toHaveCount(0);
  });
});

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('nothing changes at 390px: the toolbar row is there and there is no strip', async ({ page }) => {
    await openOwnerLayout(page);
    await expect(page.getByTestId('layout-tool-strip')).toHaveCount(0);
    await expect(page.locator('.la > .toolbar')).toHaveCount(1);
    await expect(page.locator('.la > .toolbar').getByTestId('layout-add-strip')).toBeVisible();
    await expect(page.locator('header.topbar').getByTestId('layout-canvas-zoom')).toHaveCount(0);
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
  await page.getByTestId('layout-canvas-zoom').click();
  await expect(page.getByTestId('zoom-menu-window-tools')).toHaveCount(0);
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

  // There is no left bar on desktop any more (the pages switch from the top bar), so
  // 'rail' is no longer a place; the Window menu offers beside-the-canvas and floating.
  // The Window menu puts it back beside the canvas.
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-tools-rail')).toHaveCount(0);
  await expect(page.getByTestId('dock-tools-float')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('dock-tools-strip').click();
  await expect(page.getByTestId('layout-tool-strip')).toHaveAttribute('data-place', 'strip');
  expect(Math.abs((await body.boundingBox())!.x - docked.x)).toBeLessThan(1);
});

test.describe('tool names and Join', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  const savedLayout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout);

  // Three separate bars on two outputs.
  async function openBars(page: Page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('lw_layout_owner_mode', '1'); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
    await expect.poll(async () => (await savedLayout(page))?.strips?.length).toBe(1);
    await page.evaluate(() => {
      const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
      const template = project.layout.strips[0];
      const strips: any[] = []; const runs: any[] = [];
      for (let i = 0; i < 3; i += 1) {
        const x = 150 + i * 150;
        const pixels = Array.from({ length: 20 }, (_, led) => ({ x, y: 50 + led * 15, index: 0 }));
        strips.push({ ...template, id: `strip-${i + 1}`, name: `Bar ${i + 1}`, pathData: `M ${x} 50 L ${x} 335`, svgLength: 285, pixelCount: 20, pixels });
        runs.push({ id: `run-strip-${i + 1}`, type: 'strip', verified: false, source: { stripId: `strip-${i + 1}`, from: 0, to: 19 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
      }
      project.layout.strips = strips;
      project.layout.wiring = { ...project.layout.wiring, runs, outputs: [
        { id: 'out1', name: 'Output 1', pin: 16, runIds: ['run-strip-1', 'run-strip-2'] },
        { id: 'out2', name: 'Output 2', pin: 17, runIds: ['run-strip-3'] },
      ] };
      const text = JSON.stringify(project);
      localStorage.setItem('lw_autosave_v3', text);
      localStorage.setItem('lw_autosave_v3_backup', text);
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-strip-hit]')).toHaveCount(3);
  }

  // The middle of a strip on the screen, once the camera has stopped moving.
  async function middleOf(page: Page, id: string) {
    const read = async () => (await page.locator(`[data-strip-hit="${id}"]`).boundingBox())!;
    let last = await read();
    await expect.poll(async () => { const next = await read(); const still = next.x === last.x && next.y === last.y; last = next; return still; }, { intervals: [150] }).toBe(true);
    return { x: last.x + last.width / 2, y: last.y + last.height / 2 };
  }

  for (const mode of ['arrange', 'wiring'] as const) {
    test(`in ${mode}, pointing at any tool says its name beside the strip`, async ({ page }) => {
      await openBars(page);
      await page.getByTestId(`mode-${mode}`).click();
      const strip = page.getByTestId('layout-tool-strip');
      const label = page.getByTestId('tool-name');
      const buttons = strip.locator('button.tb-btn:visible');
      const count = await buttons.count();
      expect(count).toBeGreaterThan(10);
      for (let index = 0; index < count; index += 1) {
        const button = buttons.nth(index);
        const name = (await button.getAttribute('aria-label'))!;
        const box = (await button.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(label).toContainText(name);
        const tipBox = (await label.boundingBox())!;
        expect(tipBox.x, name).toBeGreaterThanOrEqual(box.x + box.width);
      }
      await page.mouse.move(700, 450);
      await expect(label).toHaveCount(0);
      // The browser's own title is back once the pointer has left.
      await expect(strip.getByRole('button', { name: 'Join', exact: true })).toHaveAttribute('title', /^Join/);
    });

    test(`in ${mode}, Join makes one strip of two clicked strips, and Undo parts them`, async ({ page }) => {
      await openBars(page);
      await page.getByTestId(`mode-${mode}`).click();
      const before = await savedLayout(page);
      await page.getByTestId('layout-tool-strip').getByRole('button', { name: 'Join', exact: true }).click();
      const hint = page.getByTestId('canvas-status-hint');
      await expect(hint).toHaveText('Click the first strip to join');
      const first = await middleOf(page, 'strip-1');
      await page.mouse.click(first.x, first.y);
      await expect(hint).toHaveText('Now click the strip that follows Bar 1');
      // Bar 3 is on the other output: it comes over, and that output goes.
      const third = await middleOf(page, 'strip-3');
      await page.mouse.move(third.x, third.y, { steps: 4 });
      await expect(page.getByTestId('join-line')).toHaveAttribute('data-meets', 'true');
      await page.mouse.click(third.x, third.y);
      await expect(page.locator('[data-strip-hit]')).toHaveCount(2);
      await expect.poll(async () => (await savedLayout(page)).strips.length).toBe(2);
      const after = await savedLayout(page);
      const joined = after.strips.find((strip: any) => strip.id === 'strip-1');
      expect(joined.name).toBe('Bar 1');
      expect(joined.pixelCount).toBe(40);
      // Bar 1 ends at the bottom, so the LEDs go up Bar 3.
      expect(joined.pathData).toMatch(/^M 150 50 L 150 335 M 450(\.00)?,335/);
      expect(after.wiring.outputs.map((output: any) => output.runIds)).toEqual([['run-strip-1', 'run-strip-2']]);
      expect(after.wiring.runs.find((run: any) => run.id === 'run-strip-1').source.to).toBe(39);
      await page.keyboard.press('Control+z');
      await expect(page.locator('[data-strip-hit]')).toHaveCount(3);
      await expect.poll(async () => {
        const back = await savedLayout(page);
        return { outputs: back.wiring.outputs, paths: back.strips.map((strip: any) => strip.pathData) };
      }).toEqual({ outputs: before.wiring.outputs, paths: before.strips.map((strip: any) => strip.pathData) });
    });
  }

  test('Join puts the halves of a cut back together', async ({ page }) => {
    await openBars(page);
    await page.getByTestId('mode-arrange').click();
    await page.getByTestId('layout-tool-scissors').click();
    const middle = await middleOf(page, 'strip-2');
    await page.mouse.click(middle.x, middle.y);
    await expect(page.locator('[data-strip-hit]')).toHaveCount(4);
    await page.getByTestId('layout-tool-join').click();
    for (const id of ['strip-2', 'strip-4']) {
      const at = await middleOf(page, id);
      await page.mouse.click(at.x, at.y);
    }
    await expect(page.locator('[data-strip-hit]')).toHaveCount(3);
    await expect.poll(async () => {
      const strip = (await savedLayout(page)).strips.find((item: any) => item.id === 'strip-2');
      return { name: strip.name, pixelCount: strip.pixelCount };
    }).toEqual({ name: 'Bar 2', pixelCount: 20 });
  });
});
