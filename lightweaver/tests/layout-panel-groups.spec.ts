import { test, expect } from '@playwright/test';

// Panel titles are tabs, and one panel can be dropped on another's bar to share a frame. Swatches and Overlays start as two tabs of one frame.

test.use({ viewport: { width: 1440, height: 900 } });

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const dockState = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_layout_panel_dock_v5') || 'null'));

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
// The right end of the bar of the frame a panel is in (whichever of its tabs is shown).
const barEnd = async (page: any, id: string) => {
  const box = (await page.locator(`[data-frame="${id}"]:not([data-tab-hidden]) .pnl-bar`).first().boundingBox())!;
  return { x: box.x + box.width - 60, y: box.y + box.height / 2 };
};
async function groupAdvancedIntoSwatches(page: any) {
  // Keep both ends of the drag in view, even with Adjust expanded between them.
  const grip = bar(page, 'advanced');
  // Selection can finish laying out Adjust after the tab is already active.
  await expect.poll(async () => {
    const start = await grip.boundingBox();
    await page.waitForTimeout(250);
    return JSON.stringify(start) === JSON.stringify(await grip.boundingBox());
  }).toBe(true);
  await grip.evaluate((el: HTMLElement) => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
  await expect(grip).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator('[data-frame="swatches"]:not([data-tab-hidden]) .pnl-bar').first()).toBeInViewport({ ratio: 0.95 });
  await dragByGrip(page, 'advanced', await barEnd(page, 'swatches'));
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveCount(3);
}
// The frames in the column, by the panel each one shows.
const columnOrder = (page: any) => page.locator('.dock > .dock-panel:not([data-floating]):not([data-tab-hidden])').evaluateAll(
  (items: HTMLElement[]) => items.map(item => item.dataset.frame));

test('each panel\'s title is a tab in its bar, and no bar is taller for it', async ({ page }) => {
  await openFence(page);
  for (const id of ['layers', 'comps', 'swatches', 'advanced']) {
    const tab = page.getByTestId(`dock-tab-${id}`);
    await expect(tab).toHaveAttribute('role', 'tab');
    await expect(tab).toHaveAttribute('aria-selected', id === 'swatches' || id === 'layers' || id === 'comps' || id === 'advanced' ? 'true' : 'false');
    await expect(page.getByTestId(`dock-tabs-${id === 'swatches' ? 'swatches' : id}`)).toHaveAttribute('role', 'tablist');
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
  // Swatches and Overlays share one frame from the start: two tabs, Swatches shown.
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveText(['Swatches', 'Overlays']);
  await expect(page.getByTestId('dock-tab-overlays')).toHaveAttribute('aria-selected', 'false');
  expect(await shown(page, 'overlays')).toBe(false);
});

test('dropping Advanced on the Swatches bar adds it as a third tab and gives the frame the room', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  const layersBefore = await height(page, 'layers');
  const advancedBefore = await height(page, 'advanced');
  const target = await barEnd(page, 'swatches');

  await dragByGrip(page, 'advanced', target, false);
  // The target says what the drop does: it adds a tab.
  await expect(page.getByTestId('dock-group-target')).toBeVisible();
  await expect(page.getByTestId('dock-group-target')).toHaveAttribute('data-label', 'Add as tab');
  await expect(page.getByTestId('dock-insertion-line')).toHaveCount(0);
  await expect(page.getByTestId('dock-stack-target')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId('dock-group-target')).toHaveCount(0);

  const tabs = page.getByTestId('dock-tabs-swatches').getByRole('tab');
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(0)).toHaveText('Swatches');
  await expect(tabs.nth(1)).toHaveText('Overlays');
  await expect(tabs.nth(2)).toHaveText('Advanced');
  // The dropped panel is shown; the others stay mounted and hidden.
  await expect(page.getByTestId('dock-tab-advanced')).toHaveAttribute('aria-selected', 'true');
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'swatches')).toBe(false);
  await expect(page.getByTestId('dock-panel-swatches')).toBeAttached();
  // The column stacks from the top: Layers keeps its height and the one frame, last in the column, takes the room Swatches held.
  expect(Math.abs((await height(page, 'layers')) - layersBefore)).toBeLessThanOrEqual(1);
  expect(await height(page, 'advanced')).toBeGreaterThan(advancedBefore + 50);
  expect((await dockState(page)).groups.swatches.tabs).toEqual(['swatches', 'overlays', 'advanced']);
});

test('a tab shows its panel, and the hidden panel keeps its state', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await expect(page.getByTestId('pattern-swatch-plasma')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('dock-tab-overlays').click();
  await expect(page.getByTestId('dock-tab-overlays')).toHaveAttribute('aria-selected', 'true');
  await groupAdvancedIntoSwatches(page);

  await page.getByTestId('dock-tab-swatches').click();
  expect(await shown(page, 'swatches')).toBe(true);
  expect(await shown(page, 'advanced')).toBe(false);
  expect(await shown(page, 'overlays')).toBe(false);
  await expect(page.getByTestId('pattern-swatch-plasma')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('dock-tab-advanced').click();
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'swatches')).toBe(false);
  await page.getByTestId('dock-tab-swatches').click();
  await expect(page.getByTestId('dock-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('pattern-swatch-plasma')).toHaveAttribute('aria-pressed', 'true');

  // Arrow keys move between the tabs.
  await page.getByTestId('dock-tab-swatches').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('dock-tab-overlays')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dock-tab-overlays')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('dock-tab-advanced')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dock-tab-advanced')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('dock-tab-overlays')).toBeFocused();
});

test('the grouping survives a reload', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoSwatches(page);
  await page.getByTestId('dock-tab-swatches').click();
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const arrange = page.getByTestId('mode-arrange');
  await expect(arrange).toBeVisible();
  if (await arrange.getAttribute('aria-pressed') !== 'true') await arrange.click();
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveCount(3);
  await expect(page.getByTestId('dock-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  expect(await shown(page, 'advanced')).toBe(false);
});

test('Take out of group and dragging a tab out both undo it', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoSwatches(page);
  await page.getByTestId('dock-menu-advanced').click();
  await page.getByTestId('dock-menu-ungroup-advanced').click();
  await expect(page.getByTestId('dock-tabs-advanced').getByRole('tab')).toHaveCount(1);
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveCount(2);
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'swatches')).toBe(true);
  expect((await dockState(page)).groups.swatches.tabs).toEqual(['swatches', 'overlays']);
  // Alone, the menu offers no such item.
  await page.getByTestId('dock-menu-advanced').click();
  await expect(page.getByTestId('dock-menu-ungroup-advanced')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Drag a tab out of the frame into the dock, above Comps.
  await groupAdvancedIntoSwatches(page);
  const comps = (await page.getByTestId('dock-panel-comps').boundingBox())!;
  // Just above Comps' bar, not on it: a drop on a bar would add a tab there.
  await dragTab(page, 'advanced', { x: comps.x + comps.width / 2, y: comps.y - 3 });
  await expect(page.getByTestId('dock-tabs-advanced').getByRole('tab')).toHaveCount(1);
  await expect(page.getByTestId('dock-tab-swatches')).toBeVisible();
  expect((await dockState(page)).groups.swatches.tabs).toEqual(['swatches', 'overlays']);
  expect(await columnOrder(page)).toEqual(['layers', 'advanced', 'comps', 'swatches', 'motion']);

  // Dropped over the canvas, a tab floats.
  await groupAdvancedIntoSwatches(page);
  await dragTab(page, 'advanced', { x: 500, y: 420 });
  await expect(page.getByTestId('dock-panel-advanced')).toHaveAttribute('data-floating', 'true');
  expect((await dockState(page)).groups.swatches.tabs).toEqual(['swatches', 'overlays']);
  expect(await shown(page, 'swatches')).toBe(true);
});

test('a group floats and docks as a whole', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoSwatches(page);
  await dragByGrip(page, 'advanced', { x: 500, y: 420 });
  await expect(page.getByTestId('dock-panel-advanced')).toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('dock-panel-swatches')).toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('dock-panel-overlays')).toHaveAttribute('data-floating', 'true');
  expect(await shown(page, 'swatches')).toBe(false);
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveCount(3);
  await page.getByTestId('dock-tab-swatches').click();
  expect(await shown(page, 'swatches')).toBe(true);
  await page.getByTestId('dock-menu-swatches').click();
  await page.getByTestId('dock-menu-dock-swatches').click();
  await expect(page.getByTestId('dock-panel-swatches')).not.toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveCount(3);
});

test('Layers and Comps group like any other panel: either can host a frame or be a tab in one', async ({ page }) => {
  await openFence(page);
  // Advanced over the Comps bar: it is a target, and the drop makes a Comps frame with two tabs.
  await dragByGrip(page, 'advanced', await barEnd(page, 'comps'), false);
  await expect(page.getByTestId('dock-group-target')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('dock-tabs-comps').getByRole('tab')).toHaveText(['Arrangements', 'Advanced']);
  expect((await dockState(page)).groups.comps.tabs).toEqual(['comps', 'advanced']);
  // Layers dragged over the Swatches bar joins that frame as its last tab.
  await dragByGrip(page, 'layers', await barEnd(page, 'swatches'));
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveText(['Swatches', 'Overlays', 'Layers']);
  expect((await dockState(page)).groups.swatches.tabs).toEqual(['swatches', 'overlays', 'layers']);
  await expect(page.getByTestId('dock-tab-layers')).toHaveAttribute('aria-selected', 'true');
  // The Layers tab shows Layers, with its tree and its foot.
  await expect(page.getByTestId('layer-new')).toBeVisible();
});

test('with the sidebar collapsed, a grouped panel\'s rail icon pulls that panel out', async ({ page }) => {
  await openFence(page);
  await groupAdvancedIntoSwatches(page);
  await page.getByTestId('layout-side-collapse').click();
  await expect(page.getByTestId('side-rail')).toBeVisible();
  for (const id of ['layers', 'comps', 'swatches', 'overlays', 'advanced']) await expect(page.getByTestId(`side-rail-${id}`)).toBeVisible();

  await page.getByTestId('side-rail-swatches').click();
  expect(await shown(page, 'swatches')).toBe(true);
  expect(await shown(page, 'advanced')).toBe(false);
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('dock-tab-swatches')).toHaveAttribute('aria-selected', 'true');

  // The other icons show the other panels of the frame.
  await page.getByTestId('side-rail-advanced').click();
  expect(await shown(page, 'advanced')).toBe(true);
  expect(await shown(page, 'swatches')).toBe(false);
  await expect(page.getByTestId('side-rail-advanced')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('side-rail-overlays').click();
  expect(await shown(page, 'overlays')).toBe(true);
  await expect(page.getByTestId('side-rail-overlays')).toHaveAttribute('aria-pressed', 'true');

  // A tab chosen inside the flyout moves the flyout with it.
  await page.getByTestId('dock-tab-swatches').click();
  expect(await shown(page, 'swatches')).toBe(true);
  await expect(page.getByTestId('side-rail-swatches')).toHaveAttribute('aria-pressed', 'true');
});
