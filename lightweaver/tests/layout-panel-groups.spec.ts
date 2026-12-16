import { test, expect } from '@playwright/test';

// Panel titles are tabs, and one panel can be dropped on another's bar to share a frame.

test.use({ viewport: { width: 1440, height: 900 } });

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const dockState = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_layout_panel_dock_v4') || 'null'));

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

const bar = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).locator('.pnl-bar').first();
const shown = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).evaluate((el: HTMLElement) => getComputedStyle(el).display !== 'none');
const height = async (page: any, id: string) => (await page.getByTestId(`dock-panel-${id}`).boundingBox())!.height;

// Held by the grip at the bar's left edge, so a tab or button is never what is grabbed.
async function dragByGrip(page: any, id: string, to: { x: number; y: number }, release = true) {
  const box = (await bar(page, id).boundingBox())!;
  const from = { x: box.x + 12, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  if (release) await page.mouse.up();
}
async function dragTab(page: any, id: string, to: { x: number; y: number }, release = true) {
  const box = (await page.getByTestId(`dock-tab-${id}`).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  if (release) await page.mouse.up();
}
const barEnd = async (page: any, id: string) => {
  const box = (await bar(page, id).boundingBox())!;
  return { x: box.x + box.width - 60, y: box.y + box.height / 2 };
};
async function groupAdvancedIntoPattern(page: any) {
  await dragByGrip(page, 'advanced', await barEnd(page, 'patterns'));
  await expect(page.getByTestId('dock-tabs-patterns').getByRole('tab')).toHaveCount(2);
}

test('each panel\'s title is a tab in its bar, and no bar is taller for it', async ({ page }) => {
  await openFence(page);
  for (const id of ['layers', 'comps', 'advanced']) {
    const tab = page.getByTestId(`dock-tab-${id}`);
    await expect(tab).toHaveAttribute('role', 'tab');
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId(`dock-tabs-${id}`)).toHaveAttribute('role', 'tablist');
    const colours = await page.evaluate(([tabId, panelId]: string[]) => {
      const tabEl = document.querySelector(`[data-testid="dock-tab-${tabId}"]`)!;
      const panelEl = document.querySelector(`[data-testid="dock-panel-${panelId}"]`)!;
      return [getComputedStyle(tabEl).backgroundColor, getComputedStyle(panelEl).backgroundColor];
    }, [id, id]);
    expect(colours[0]).toBe(colours[1]);
    const barBox = (await bar(page, id).boundingBox())!;
    const tabBox = (await tab.boundingBox())!;
    expect(barBox.height).toBeLessThanOrEqual(27);
    // The tab reaches both edges of the band.
    expect(Math.abs(tabBox.y + tabBox.height - (barBox.y + barBox.height))).toBeLessThanOrEqual(1);
  }
  // Pattern alone keeps its Swatches and Overlays tabs as the title.
  await expect(page.getByTestId('pattern-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dock-tab-patterns')).toHaveCount(0);
});

test('dropping Advanced on Pattern\'s bar makes one frame with two tabs and gives the frame the room', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  const layersBefore = await height(page, 'layers');
  const advancedBefore = await height(page, 'advanced');
  const target = await barEnd(page, 'patterns');

  await dragByGrip(page, 'advanced', target, false);
  await expect(page.getByTestId('dock-group-target')).toBeVisible();
  await expect(page.getByTestId('dock-insertion-line')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId('dock-group-target')).toHaveCount(0);

  const tabs = page.getByTestId('dock-tabs-patterns').getByRole('tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toHaveText('Pattern');
  await expect(tabs.nth(1)).toHaveText('Advanced');
  // The dropped panel is shown; the other stays mounted and hidden.
  await expect(page.getByTestId('dock-tab-advanced')).toHaveAttribute('aria-selected', 'true');
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'patterns')).toBe(false);
  await expect(page.getByTestId('dock-panel-patterns')).toBeAttached();
  // The column stacks from the top: Layers keeps its height and the one frame, last in the column, takes the room Pattern held.
  expect(Math.abs((await height(page, 'layers')) - layersBefore)).toBeLessThanOrEqual(1);
  expect(await height(page, 'advanced')).toBeGreaterThan(advancedBefore + 50);
  expect((await dockState(page)).groups.patterns.tabs).toEqual(['patterns', 'advanced']);
});

test('a tab shows its panel, and the hidden panel keeps its state', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await expect(page.getByTestId('pattern-swatch-plasma')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('pattern-tab-overlays').click();
  await expect(page.getByTestId('pattern-tab-overlays')).toHaveAttribute('aria-selected', 'true');
  await groupAdvancedIntoPattern(page);

  await page.getByTestId('dock-tab-patterns').click();
  expect(await shown(page, 'patterns')).toBe(true);
  expect(await shown(page, 'advanced')).toBe(false);
  // Pattern's own switch is still there, now in a slim row under the bar, and still on Overlays.
  await expect(page.getByTestId('pattern-tab-overlays')).toHaveAttribute('aria-selected', 'true');
  const frameTab = (await page.getByTestId('dock-tab-advanced').boundingBox())!;
  const inner = (await page.getByTestId('pattern-tab-swatches').boundingBox())!;
  expect(inner.y).toBeGreaterThan(frameTab.y + frameTab.height - 1);
  await page.getByTestId('pattern-tab-swatches').click();
  await expect(page.getByTestId('pattern-swatch-plasma')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('dock-tab-advanced').click();
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'patterns')).toBe(false);
  await page.getByTestId('dock-tab-patterns').click();
  await expect(page.getByTestId('pattern-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('pattern-swatch-plasma')).toHaveAttribute('aria-pressed', 'true');

  // Arrow keys move between the tabs.
  await page.getByTestId('dock-tab-patterns').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('dock-tab-advanced')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dock-tab-advanced')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('dock-tab-patterns')).toBeFocused();
});

test('the grouping survives a reload', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoPattern(page);
  await page.getByTestId('dock-tab-patterns').click();
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const arrange = page.getByTestId('mode-arrange');
  await expect(arrange).toBeVisible();
  if (await arrange.getAttribute('aria-pressed') !== 'true') await arrange.click();
  await expect(page.getByTestId('dock-tabs-patterns').getByRole('tab')).toHaveCount(2);
  await expect(page.getByTestId('dock-tab-patterns')).toHaveAttribute('aria-selected', 'true');
  expect(await shown(page, 'advanced')).toBe(false);
});

test('Take out of group and dragging a tab out both undo it', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoPattern(page);
  await page.getByTestId('dock-menu-advanced').click();
  await page.getByTestId('dock-menu-ungroup-advanced').click();
  await expect(page.getByTestId('dock-tabs-advanced').getByRole('tab')).toHaveCount(1);
  await expect(page.getByTestId('dock-tabs-patterns').getByRole('tab')).toHaveCount(0);
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'patterns')).toBe(true);
  expect((await dockState(page)).groups).toEqual({});
  // Alone, the menu offers no such item.
  await page.getByTestId('dock-menu-advanced').click();
  await expect(page.getByTestId('dock-menu-ungroup-advanced')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Drag a tab out of the frame into the dock, above Comps.
  await groupAdvancedIntoPattern(page);
  const comps = (await page.getByTestId('dock-panel-comps').boundingBox())!;
  await dragTab(page, 'advanced', { x: comps.x + comps.width / 2, y: comps.y + 3 });
  await expect(page.getByTestId('dock-tabs-advanced').getByRole('tab')).toHaveCount(1);
  await expect(page.getByTestId('pattern-tab-swatches')).toBeVisible();
  expect((await dockState(page)).groups).toEqual({});
  const order = await page.locator('.dock > .dock-panel:not([data-floating])').evaluateAll((items: HTMLElement[]) => items.map(item => item.dataset.dockPanel));
  expect(order).toEqual(['layers', 'advanced', 'comps', 'patterns']);

  // Dropped over the canvas, a tab floats.
  await groupAdvancedIntoPattern(page);
  await dragTab(page, 'advanced', { x: 500, y: 420 });
  await expect(page.getByTestId('dock-panel-advanced')).toHaveAttribute('data-floating', 'true');
  expect((await dockState(page)).groups).toEqual({});
  expect(await shown(page, 'patterns')).toBe(true);
});

test('a group floats and docks as a whole', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoPattern(page);
  await dragByGrip(page, 'advanced', { x: 500, y: 420 });
  await expect(page.getByTestId('dock-panel-advanced')).toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('dock-panel-patterns')).toHaveAttribute('data-floating', 'true');
  expect(await shown(page, 'patterns')).toBe(false);
  await expect(page.getByTestId('dock-tabs-patterns').getByRole('tab')).toHaveCount(2);
  await page.getByTestId('dock-tab-patterns').click();
  expect(await shown(page, 'patterns')).toBe(true);
  await page.getByTestId('dock-menu-patterns').click();
  await page.getByTestId('dock-menu-dock-patterns').click();
  await expect(page.getByTestId('dock-panel-patterns')).not.toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('dock-tabs-patterns').getByRole('tab')).toHaveCount(2);
});

test('Layers and Comps cannot be grouped', async ({ page }) => {
  await openFence(page);
  // Advanced over the Comps bar and the Layers bar: no target, no group.
  for (const id of ['comps', 'layers']) {
    await dragByGrip(page, 'advanced', await barEnd(page, id), false);
    await expect(page.getByTestId('dock-group-target')).toHaveCount(0);
    await page.mouse.up();
    expect((await dockState(page))?.groups ?? {}).toEqual({});
  }
  // Layers and Comps dragged over Pattern's bar: no target either.
  for (const id of ['layers', 'comps']) {
    await dragByGrip(page, id, await barEnd(page, 'patterns'), false);
    await expect(page.getByTestId('dock-group-target')).toHaveCount(0);
    await page.mouse.up();
    expect((await dockState(page))?.groups ?? {}).toEqual({});
    await expect(page.getByTestId('dock-tabs-patterns').getByRole('tab')).toHaveCount(0);
  }
});

test('with the sidebar collapsed, a grouped panel\'s rail icon pulls that panel out', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoPattern(page);
  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail')).toBeVisible();
  for (const id of ['layers', 'comps', 'patterns', 'advanced']) await expect(page.getByTestId(`side-rail-${id}`)).toBeVisible();

  await page.getByTestId('side-rail-patterns').click();
  expect(await shown(page, 'patterns')).toBe(true);
  expect(await shown(page, 'advanced')).toBe(false);
  await expect(page.getByTestId('side-rail-patterns')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('dock-tab-patterns')).toHaveAttribute('aria-selected', 'true');

  // The other icon shows the other panel of the frame.
  await page.getByTestId('side-rail-advanced').click();
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'patterns')).toBe(false);
  await expect(page.getByTestId('side-rail-advanced')).toHaveAttribute('aria-pressed', 'true');

  // A tab chosen inside the flyout moves the flyout with it.
  await page.getByTestId('dock-tab-patterns').click();
  expect(await shown(page, 'patterns')).toBe(true);
  await expect(page.getByTestId('side-rail-patterns')).toHaveAttribute('aria-pressed', 'true');
});
