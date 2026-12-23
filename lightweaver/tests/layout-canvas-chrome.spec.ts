import { openMenu } from './harness/menus';
import { test, expect } from '@playwright/test';

// Canvas chrome (round one of the visual upgrades): the Control bar says what is
// selected and edits it, rulers in mm make guides, and one status bar along the
// bottom says the zoom, the cursor and the selection.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function openFence(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(1);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const template = project.layout.strips[0];
    const strips: any[] = []; const runs: any[] = [];
    for (let i = 0; i < 8; i += 1) {
      const x = 90 + i * 65 + (i >= 4 ? 40 : 0);
      const pixels = Array.from({ length: 20 }, (_, led) => ({ x, y: 50 + led * 15, index: 0 }));
      strips.push({ ...template, id: `strip-${i + 1}`, name: `Bar ${i + 1}`, pathData: `M ${x} 50 L ${x} 335`, svgLength: 285, pixelCount: 20, pixels });
      runs.push({ id: `run-strip-${i + 1}`, type: 'strip', verified: false, source: { stripId: `strip-${i + 1}`, from: 0, to: 19 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
    }
    project.layout.strips = strips;
    project.layout.wiring = { ...project.layout.wiring, runs, outputs: [
      { id: 'out1', name: 'Output 1', pin: 16, runIds: runs.slice(0, 4).map(run => run.id) },
      { id: 'out2', name: 'Output 2', pin: 17, runIds: runs.slice(4).map(run => run.id) },
    ] };
    const layer = (id: string, name: string, ids: number[], swatchId: string) => ({ id, name, mirrorOf: null, look: { swatchId }, children: ids.map(n => ({ stripId: `strip-${n}` })) });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Fence', seeded: true, stripLooks: {}, layers: [
      layer('l1', 'Left bars', [1, 2, 3, 4], 'plasma'), layer('l2', 'Right bars', [5, 6, 7, 8], 'rainbow'),
    ] }] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('layer-row-l1')).toBeVisible();
}


test('the Control bar follows the selection and its LED field edits the strip', async ({ page }) => {
  await openFence(page);
  const bar = page.getByTestId('control-bar');
  await expect(bar).toHaveAttribute('data-kind', 'none');
  await expect(page.getByTestId('control-bar-name')).toHaveText('No selection');
  await expect(page.getByTestId('control-bar-artboard')).toContainText('mm');

  await page.getByTestId('layer-row-l1').click();
  await expect(bar).toHaveAttribute('data-kind', 'layer');
  await expect(page.getByTestId('control-bar-name')).toHaveText('Left bars');
  await expect(page.getByTestId('control-bar-layer-leds')).toHaveText('80');

  const chips = page.locator('[data-strip-chips="strip-3"]').first();
  const box = (await chips.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(bar).toHaveAttribute('data-kind', 'strip');
  await expect(page.getByTestId('control-bar-name')).toHaveText('Bar 3');
  await expect(page.getByTestId('canvas-status-selection')).toHaveText('Bar 3 · 20 LEDs');

  const leds = page.getByTestId('control-bar-leds');
  await leds.fill('24');
  await leds.press('Enter');
  await expect.poll(async () => (await saved(page))?.layout?.strips?.find((s: any) => s.id === 'strip-3')?.pixelCount).toBe(24);
  await expect(page.getByTestId('canvas-status-selection')).toHaveText('Bar 3 · 24 LEDs');
});

test('a guide is dragged out of the ruler, moved, and cleared from the View menu', async ({ page }) => {
  await openFence(page);
  const ruler = page.getByTestId('canvas-ruler-top');
  await expect(ruler).toBeVisible();
  await expect(page.getByTestId('canvas-ruler-left')).toBeVisible();
  const rb = (await ruler.boundingBox())!;
  await page.mouse.move(rb.x + 200, rb.y + 8);
  await page.mouse.down();
  await page.mouse.move(rb.x + 200, rb.y + 150, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('canvas-guide')).toHaveCount(1);

  // The status bar reads the cursor in millimetres.
  await page.mouse.move(rb.x + 300, rb.y + 300);
  await expect(page.getByTestId('canvas-status-cursor')).toContainText('mm');
  await expect(page.getByTestId('canvas-status-cursor')).toContainText('X');

  // Dragged back onto its ruler, a guide goes away.
  const guide = page.getByTestId('canvas-guide');
  const gb = (await guide.boundingBox())!;
  await page.mouse.move(gb.x + 300, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(gb.x + 300, rb.y + 6, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('canvas-guide')).toHaveCount(0);

  await page.mouse.move(rb.x + 260, rb.y + 8);
  await page.mouse.down();
  await page.mouse.move(rb.x + 260, rb.y + 180, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('canvas-guide')).toHaveCount(1);
  await page.getByTestId('layout-canvas-zoom').click();
  await page.getByTestId('zoom-menu-view-clear-guides').click();
  await expect(page.getByTestId('canvas-guide')).toHaveCount(0);

  // Rulers can be turned off from the View menu, and stay off.
  await page.getByTestId('layout-canvas-zoom').click();
  await page.getByTestId('zoom-menu-view-rulers').click();
  await expect(page.getByTestId('canvas-ruler-top')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('control-bar')).toBeVisible();
  await expect(page.getByTestId('canvas-ruler-top')).toHaveCount(0);
});

test('the artboard sits on the pasteboard and the lit canvas throws a wash of light', async ({ page }) => {
  await openFence(page);
  await expect(page.getByTestId('layout-artboard')).toHaveCount(1);
  await page.getByRole('button', { name: 'Light', exact: true }).first().click();
  await expect(page.getByTestId('layout-light-wash')).toHaveCount(1);
});

test('with nothing selected the Control bar sets the artboard size in millimetres', async ({ page }) => {
  await openFence(page);
  const width = page.getByTestId('control-bar-artboard-w');
  const height = page.getByTestId('control-bar-artboard-h');
  await expect(width).toBeVisible();
  const sheet = page.getByTestId('layout-artboard').locator('rect').first();
  const before = Number(await sheet.getAttribute('width'));

  const doubled = Number(await width.inputValue()) * 2;
  await width.fill(String(doubled));
  await width.press('Enter');
  await expect.poll(async () => Number(await sheet.getAttribute('width'))).toBeGreaterThan(before * 1.9);
  await height.fill('150');
  await height.press('Enter');
  await expect(height).toHaveValue('150');
  await expect.poll(async () => (await saved(page))?.layout?.viewBox).toBeTruthy();

  // Fit to strips wraps the artboard around every LED with a margin.
  await page.getByTestId('control-bar-artboard-fit').click();
  await expect.poll(async () => Number(await width.inputValue())).toBeLessThan(doubled / 2);
  await expect.poll(async () => Number(await height.inputValue())).not.toBe(150);
});

test.describe('round two: selection craft, LED detail, compact panels, menus, field slider', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a strip lights its path under the pointer, and dragging one measures the gap in mm', async ({ page }) => {
    await openFence(page);
    const chips = (id: string) => page.locator(`[data-strip-chips="${id}"]`).first();
    const six = (await chips('strip-6').boundingBox())!;
    await page.mouse.move(six.x + six.width / 2, six.y + six.height / 2);
    await expect(page.getByTestId('hover-pre-strip-6')).toHaveCount(1);
    await page.mouse.move(20, 20);
    await expect(page.getByTestId('hover-pre-strip-6')).toHaveCount(0);

    const four = (await chips('strip-4').boundingBox())!;
    await page.mouse.move(four.x + four.width / 2, four.y + four.height / 2);
    await page.mouse.down();
    await page.mouse.move(four.x + four.width / 2 + 20, four.y + four.height / 2 + 2, { steps: 8 });
    const gap = page.getByTestId('smart-gap').first();
    await expect(gap).toBeAttached();
    await expect(gap).toHaveAttribute('data-mm', /^\d+(\.\d)? mm$/);
    await page.mouse.up();
    await expect(page.getByTestId('smart-gap')).toHaveCount(0);
  });

  test('far out a strip is one line of light; close in every LED shows its number in Wiring only', async ({ page }) => {
    await openFence(page);
    await expect(page.locator('[data-strip-chips="strip-1"]').first()).not.toHaveAttribute('data-detail', 'line');
    await page.getByTestId('layout-canvas-zoom').click();
    for (let i = 0; i < 8; i += 1) await page.keyboard.press('Control+Minus');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-strip-chips="strip-1"][data-detail="line"]')).toHaveCount(1);
    for (let i = 0; i < 14; i += 1) await page.keyboard.press('Control+Equal');
    // Close in the LEDs grow with the zoom, so they stay what you see.
    const chip = page.locator('[data-strip-chips="strip-1"] rect').first();
    expect((await chip.boundingBox())!.width).toBeGreaterThan(20);
    // Wire numbers are for checking the wiring: Arrange never draws them, Wiring
    // does, and View > Wire numbers turns them off there once it is aligned.
    await expect(page.getByTestId('led-numbers')).toHaveCount(0);
    await expect(page.locator('[data-testid^="strip-dot-"]')).toHaveCount(0);
    await page.getByTestId('mode-wiring').click();
    await expect(page.getByTestId('led-numbers').first()).toBeAttached();
    await openMenu(page, 'view');
    await expect(page.getByTestId('menu-item-view-wire-numbers')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('menu-item-view-wire-numbers').click();
    await expect(page.getByTestId('led-numbers')).toHaveCount(0);
  });

  test('the Layers panel top stays compact: slim title bar, no empty Overlays row', async ({ page }) => {
    await openFence(page);
    const section = page.getByTestId('overlays-section');
    await expect(section).toHaveAttribute('data-count', '0');
    expect((await section.boundingBox())?.height ?? 0).toBeLessThan(2);
    const bar = page.locator('.dock-panel[data-dock-panel="layers"] .pnl-bar').first();
    expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(23);
    await page.getByTestId('layer-new-overlay').click();
    await page.getByTestId('placed-swatch-sweep-ember').click();
    await expect(section).toHaveAttribute('data-count', '1');
  });

  test('Light steps Off, 1, 2, 3 without changing width, and the step is kept', async ({ page }) => {
    await openFence(page);
    const light = page.getByTestId('layout-light');
    const play = page.getByTestId('layout-preview-play');
    const width = (await light.boundingBox())!.width;
    const playX = (await play.boundingBox())!.x;
    const steps: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      await light.click();
      steps.push((await light.getAttribute('data-light-step'))!);
      expect((await light.boundingBox())!.width).toBeCloseTo(width, 0);
    }
    expect(steps).toEqual(['1', '2', '3', '0']);
    await light.click();
    await light.click();
    await expect(page.locator('main.body[data-led-level="normal"]')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('main.body[data-led-level="normal"]')).toHaveCount(1);
    await play.click();
    await expect(play).toHaveAccessibleName('Pause');
    expect((await play.boundingBox())!.x).toBeCloseTo(playX, 0);
    await expect(page.getByRole('button', { name: 'LEDs', exact: true })).toHaveCount(0);
  });

  test('View turns the artboard off and switches the interface between dark and light', async ({ page }) => {
    await openFence(page);
    await expect(page.getByTestId('layout-artboard')).toHaveCount(1);
    await openMenu(page, 'view');
    await page.getByTestId('menu-item-view-artboard').click();
    await expect(page.getByTestId('layout-artboard')).toHaveCount(0);
    await openMenu(page, 'view');
    await page.getByTestId('menu-item-view-theme-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'daylight');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'daylight');
    await expect(page.getByTestId('layout-artboard')).toHaveCount(0);
    await openMenu(page, 'view');
    await expect(page.getByTestId('menu-item-view-theme-light')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('menu-item-view-theme-dark').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio');
  });

  test('the menu bar runs the same commands as the buttons and panels', async ({ page }) => {
    await openFence(page);
    const bar = page.getByTestId('menu-bar');
    await expect(bar).toBeVisible();
    // One Menu button; its menu lists the seven names as submenus.
    await expect(bar.getByTestId('menu-button')).toHaveAccessibleName('Menu');
    await page.getByTestId('menu-button').click();
    await expect(page.getByTestId('menu-root').getByRole('menuitem')).toHaveText(['File', 'Edit', 'Object', 'Select', 'View', 'Window', 'Help']);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('menu-root')).toHaveCount(0);

    // View > Rulers turns the rulers off, and the tick follows.
    await openMenu(page, 'view');
    await expect(page.getByTestId('menu-item-view-rulers')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('menu-item-view-rulers').click();
    await expect(page.getByTestId('canvas-ruler-top')).toHaveCount(0);
    // Moving across the bar with a menu open opens the next one.
    await openMenu(page, 'view');
    await page.getByTestId('menu-window').hover();
    await expect(page.getByTestId('menu-window-list')).toBeVisible();
    await expect(page.getByTestId('menu-view-list')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('menu-window-list')).toHaveCount(0);

    // Select > All, then Object > Rotate 90° right turns the strips.
    await openMenu(page, 'select');
    await page.getByTestId('menu-item-select-all').click();
    await expect(page.getByTestId('canvas-status-selection')).toContainText('8');
    const before = await saved(page);
    await openMenu(page, 'object');
    await page.getByTestId('menu-item-object-rotate-right').click();
    await expect.poll(async () => JSON.stringify((await saved(page))?.layout?.strips?.[0]?.pixels?.[1])).not.toBe(JSON.stringify(before.layout.strips[0].pixels[1]));
    // Edit > Undo puts it back.
    await openMenu(page, 'edit');
    await page.getByTestId('menu-item-edit-undo').click();
    await expect.poll(async () => JSON.stringify((await saved(page))?.layout?.strips?.[0]?.pixels?.[1])).toBe(JSON.stringify(before.layout.strips[0].pixels[1]));
  });

  test('the Menu button is on every page, opens by keyboard, and the top bar stays one compact row', async ({ page }) => {
    await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
    const button = page.getByTestId('menu-button');
    await expect(button).toBeVisible();
    await expect(page.locator('.topbar .brand .name')).toBeHidden();
    await expect(page.getByTestId('menu-bar').getByText('Edit', { exact: true })).toHaveCount(0);
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('menu-root').getByRole('menuitem')).toHaveText(['File', 'View', 'Help']);
    // The menu takes the keyboard a frame after it opens.
    await expect(page.getByTestId('menu-root').getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('menu-file-list')).toBeVisible();
    await expect(page.getByTestId('menu-item-file-new')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('menu-file-list')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('menu-root')).toHaveCount(0);
    const box = await page.locator('.topbar').boundingBox();
    expect(box!.height).toBeLessThan(70);
  });

  test('a number field with a range shows a slider that sets it', async ({ page }) => {
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('room-switch')).toBeVisible();
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'number'; input.min = '0'; input.max = '100'; input.step = '1'; input.value = '10';
      input.setAttribute('data-testid', 'probe-field');
      input.style.cssText = 'position:fixed;left:200px;top:200px;width:120px';
      document.body.appendChild(input);
    });
    await page.getByTestId('probe-field').focus();
    const slider = page.getByTestId('field-slider');
    await expect(slider).toBeVisible();
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(async () => Number(await page.getByTestId('probe-field').inputValue())).toBeGreaterThan(60);
    await expect(slider).toHaveCount(0);
  });
});

test('Wall view is a switch in View: it keeps the strips selectable and turning it off brings the LED chips back', async ({ page }) => {
  await openFence(page);
  await expect(page.locator('[data-strip-chips]').first()).toBeAttached();
  await openMenu(page, 'view');
  await page.getByTestId('menu-item-view-wall').click();
  await expect(page.getByTestId('layout-wall-view')).toBeVisible();
  await expect(page.getByTestId('layout-light')).not.toHaveAttribute('data-light-step', '0');

  await page.getByTestId('layer-row-l1').click();
  await expect(page.getByTestId('control-bar-name')).toHaveText('Left bars');

  await openMenu(page, 'view');
  await page.getByTestId('menu-item-view-wall').click();
  await expect(page.getByTestId('layout-wall-view')).toHaveCount(0);
  await expect(page.locator('[data-strip-chips]').first()).toBeAttached();
});

test('every LED is one size whatever its strip or brightness, and a fading LED never gains or loses parts', async ({ page }) => {
  await openFence(page);
  // One strip of eight has half the LEDs, so they sit twice as far apart; Ripple fades every LED through dark.
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const strip = project.layout.strips[0];
    strip.pixelCount = 10;
    strip.pixels = strip.pixels.filter((_: any, i: number) => i % 2 === 0);
    project.layout.wiring.runs[0].source.to = 9;
    project.layout.groupings.groupings[0].layers.forEach((layer: any) => { layer.look = { swatchId: 'ripple' }; });
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.locator('[data-strip-chips="strip-1"] > g')).toHaveCount(10);
  await page.getByTestId('layout-light').click();
  await expect(page.locator('[data-strip-chips="strip-1"] > g > g[opacity]')).toHaveCount(10);

  const seen = await page.evaluate(async () => {
    const sizes = new Set<string>(); const parts = new Set<number>(); const strengths = new Set<string>();
    for (let frame = 0; frame < 60; frame += 1) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      document.querySelectorAll('[data-strip-chips] > g').forEach(led => {
        parts.add(led.querySelectorAll('*').length);
        strengths.add(led.querySelector(':scope > g')?.getAttribute('opacity') || '');
        led.querySelectorAll('rect').forEach(rect => sizes.add(Number(rect.getAttribute('width')).toFixed(3)));
      });
    }
    return { sizes: [...sizes], parts: [...parts], strengths: strengths.size };
  });
  expect(seen.strengths).toBeGreaterThan(5);
  expect(seen.sizes).toHaveLength(1);
  expect(seen.parts).toHaveLength(1);
});
