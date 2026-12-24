import { test, expect } from '@playwright/test';

// The Layout side panel collapses to a strip of icons; each icon pulls its panel out beside the strip.

test.use({ viewport: { width: 1440, height: 900 } });

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

// Eight vertical bars in two layers, as the Feel spec builds them.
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

const stageWidth = async (page: any) => (await page.locator('main.body').boundingBox())!.width;
const shown = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).evaluate((el: HTMLElement) => getComputedStyle(el).display !== 'none');

test('collapsing gives the canvas the room, and expanding gives it back', async ({ page }) => {
  await openFence(page);
  const collapse = page.getByTestId('layout-side-collapse');
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await expect(collapse).toHaveAttribute('title', 'Collapse panels to icons');
  const wide = await stageWidth(page);

  await collapse.click();
  await expect(page.getByTestId('side-rail')).toBeVisible();
  await expect(page.getByTestId('layout-side-collapse')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('layout-side-collapse')).toHaveAttribute('title', 'Expand panels');
  await expect.poll(() => stageWidth(page)).toBeGreaterThan(wide + 250);
  expect((await page.getByTestId('side-rail').boundingBox())!.width).toBeLessThanOrEqual(41);
  for (const id of ['layers', 'comps', 'swatches', 'advanced']) {
    await expect(page.getByTestId(`side-rail-${id}`)).toHaveAttribute('aria-pressed', 'false');
    expect(await shown(page, id)).toBe(false);
    // Hidden, never unmounted: the panels keep their state.
    await expect(page.getByTestId(`dock-panel-${id}`)).toBeAttached();
  }

  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail')).toHaveCount(0);
  await expect.poll(() => stageWidth(page)).toBeLessThan(wide + 2);
  expect(await shown(page, 'swatches')).toBe(true);
});

test('one panel at a time is pulled out, and the panels stay mounted', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-side-collapse').click();
  const rail = (await page.getByTestId('side-rail').boundingBox())!;

  await page.getByTestId('side-rail-swatches').click();
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'true');
  expect(await shown(page, 'swatches')).toBe(true);
  const box = (await page.getByTestId('dock-panel-swatches').boundingBox())!;
  expect(Math.abs(box.x + box.width - rail.x)).toBeLessThanOrEqual(2);
  expect(box.x).toBeGreaterThan(0);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  expect(Math.round(box.width)).toBe(320);

  await page.getByTestId('side-rail-layers').click();
  await expect(page.getByTestId('side-rail-layers')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'false');
  expect(await shown(page, 'layers')).toBe(true);
  expect(await shown(page, 'swatches')).toBe(false);
  await expect(page.getByTestId('layer-row-l1')).toBeVisible();

  // The same icon again puts it away.
  await page.getByTestId('side-rail-layers').click();
  expect(await shown(page, 'layers')).toBe(false);
  await expect(page.getByTestId('dock-panel-layers')).toBeAttached();
});

test('Escape and a click on the canvas close the flyout; its own controls do not', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-side-collapse').click();
  await page.getByTestId('side-rail-swatches').click();
  expect(await shown(page, 'swatches')).toBe(true);

  // A swatch chosen, and a control pressed, inside the flyout.
  await page.getByTestId('pattern-swatch-fire').click();
  expect(await shown(page, 'swatches')).toBe(true);
  await page.getByTestId('dock-menu-swatches').click();
  await expect(page.getByTestId('dock-menu-list-swatches')).toBeVisible();
  expect(await shown(page, 'swatches')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dock-menu-list-swatches')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'false');
  expect(await shown(page, 'swatches')).toBe(false);

  await page.getByTestId('side-rail-swatches').click();
  expect(await shown(page, 'swatches')).toBe(true);
  const stage = (await page.locator('main.body').boundingBox())!;
  await page.mouse.click(stage.x + 120, stage.y + stage.height - 60);
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'false');
  expect(await shown(page, 'swatches')).toBe(false);
});

test('a swatch dragged out of the flyout onto the artwork lands and the flyout stays', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-side-collapse').click();
  await page.getByTestId('side-rail-swatches').click();
  // The swatches scroll, and Fire sits below the first screenful of them.
  await page.getByTestId('pattern-swatch-fire').scrollIntoViewIfNeeded();
  const swatch = (await page.getByTestId('pattern-swatch-fire').boundingBox())!;
  const led = (await page.getByTestId('strip-led-strip-1-8').boundingBox())!;
  await page.mouse.move(swatch.x + swatch.width / 2, swatch.y + swatch.height / 2);
  await page.mouse.down();
  await page.mouse.move(swatch.x - 40, swatch.y + 20, { steps: 4 });
  await page.mouse.move(led.x + led.width / 2, led.y + led.height / 2, { steps: 12 });
  await page.mouse.up();
  // The pattern landed on the artwork, and the flyout did not close under the drag.
  await expect.poll(async () => JSON.stringify((await saved(page))?.layout?.groupings ?? {})).toContain('fire');
  expect(await shown(page, 'swatches')).toBe(true);
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'true');
});

test('collapsed is remembered across a reload, the pulled-out panel is not', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-side-collapse').click();
  await page.getByTestId('side-rail-comps').click();
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_side_collapsed_v1'))).toBe('1');
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('side-rail')).toBeVisible();
  await expect(page.getByTestId('side-rail-comps')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('layout-side-collapse').click();
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_side_collapsed_v1'))).toBeNull();
});

test('Wiring and Arrange can be switched from the rail, and Wiring is one icon', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail-mode-arrange')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('side-rail-mode-wiring').click();
  await expect(page.getByTestId('side-rail-mode-wiring')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('side-rail-wiring')).toBeVisible();
  await expect(page.getByTestId('side-rail-layers')).toHaveCount(0);
  await page.getByTestId('side-rail-wiring').click();
  await expect(page.getByTestId('side-rail-wiring')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('layers-panel')).toBeVisible();

  await page.getByTestId('side-rail-mode-arrange').click();
  await expect(page.getByTestId('side-rail-mode-arrange')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('side-rail-layers')).toBeVisible();
  await expect(page.getByTestId('side-rail-wiring')).toHaveCount(0);
});

test('the View menu collapses the panels too', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-canvas-zoom').click();
  await expect(page.getByTestId('zoom-menu-view-rail')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('zoom-menu-view-rail').click();
  await expect(page.getByTestId('side-rail')).toBeVisible();
  await page.getByTestId('layout-canvas-zoom').click();
  await expect(page.getByTestId('zoom-menu-view-rail')).toHaveAttribute('aria-checked', 'true');
});
