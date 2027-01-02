import { test, expect } from '@playwright/test';
import { useOwnerLayout } from './harness/ownerLayout';

// The Layout side panel as a dock: panels reorder by their title bars, tear off
// to float over the canvas, fold and resize, and the arrangement is remembered.

test.use({ viewport: { width: 1440, height: 900 } });

const FOUR_LAYER_ARTWORK = `
  <svg xmlns="http://www.w3.org/2000/svg" width="720mm" viewBox="0 0 720 340">
    <g id="outer" data-name="Outer ring"><path d="M 40 50 H 330" fill="none" stroke="white"/><path d="M 390 50 H 680" fill="none" stroke="white"/></g>
    <g id="branches" data-name="Branches"><path d="M 90 125 H 330" fill="none" stroke="white"/><path d="M 390 125 H 630" fill="none" stroke="white"/></g>
    <g id="trunk" data-name="Trunk"><path d="M 200 200 H 520" fill="none" stroke="white"/></g>
    <g id="roots" data-name="Roots"><path d="M 140 275 H 330" fill="none" stroke="white"/><path d="M 390 275 H 580" fill="none" stroke="white"/></g>
  </svg>`;

async function openArrange(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setInputFiles('input[accept^=".svg"]', {
    name: 'four-layers.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(FOUR_LAYER_ARTWORK),
  });
  await expect(page.getByTestId('mode-arrange')).toBeAttached();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]')).toHaveCount(4);
}

// Reload the same piece: the autosave brings it back.
async function reloadArrange(page: any) {
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const arrange = page.getByTestId('mode-arrange');
  await expect(arrange).toBeVisible();
  if (await arrange.getAttribute('aria-pressed') !== 'true') await arrange.click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const order = (page: any) => page.locator('.dock > .dock-panel:not([data-floating]):not([data-tab-hidden])').evaluateAll(
  (items: HTMLElement[]) => items.map(item => item.dataset.dockPanel));
const bar = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).locator('.pnl-bar').first();

async function dragBar(page: any, id: string, to: { x: number; y: number }, release = true) {
  const box = await bar(page, id).boundingBox();
  // Held by its grip: the Pattern bar's title is its Swatches and Overlays tabs, which are buttons.
  const from = { x: box!.x + 12, y: box!.y + box!.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  if (release) await page.mouse.up();
}

test('selection keeps the list and library steady while Adjust and Advanced fit their controls', async ({ page }) => {
  await useOwnerLayout(page);
  await openArrange(page);
  const boxes = () => page.locator('.dock > .dock-panel:is([data-dock-panel="layers"],[data-dock-panel="comps"],[data-dock-panel="swatches"])').evaluateAll((items: HTMLElement[]) => items.map(item => {
    const box = item.getBoundingClientRect();
    return [item.dataset.dockPanel, Math.round(box.top), Math.round(box.height)];
  }));
  const idle = await boxes();
  expect(idle[0][0]).toBe('layers');
  const controls = page.locator('.dock > .dock-panel[data-natural]');
  const checkFit = async () => {
    await expect(page.getByTestId('dock-panel-motion')).toHaveAttribute('data-natural', 'true');
    await expect.poll(() => controls.evaluateAll(items => items
      .filter(item => item.scrollHeight > item.clientHeight + 2)
      .map(item => [item.getAttribute('data-dock-panel'), item.scrollHeight, item.clientHeight])
    )).toEqual([]);
    expect(await boxes()).toEqual(idle);
  };
  // A layer, then a strip (Advanced fills with its settings), then a pattern swatch.
  await page.locator('.lyr-scroll [data-testid^="layer-row-"]').first().click();
  await checkFit();
  await page.locator('.lyr-scroll [data-testid^="layer-strip-"]').first().click();
  await expect(page.getByTestId('dock-panel-advanced').locator('#sadv-content')).toBeVisible();
  await checkFit();
  await page.getByTestId('pattern-swatches').locator('button').nth(2).click();
  await checkFit();
});

test('the dock starts in the order layers, comps, patterns, advanced', async ({ page }) => {
  await openArrange(page);
  expect(await order(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
  // Title bars are no taller than before.
  expect((await bar(page, 'layers').boundingBox())!.height).toBe(22);
  await expect(page.getByTestId('comps-titlebar')).toContainText('Arrangements');
});

test('dragging the Pattern bar above Comps reorders the dock and survives a reload', async ({ page }) => {
  await openArrange(page);
  const comps = await page.getByTestId('dock-panel-comps').boundingBox();
  await dragBar(page, 'swatches', { x: comps!.x + 100, y: comps!.y + 2 }, false);
  await expect(page.getByTestId('dock-insertion-line')).toBeVisible();
  await expect(page.getByTestId('dock-ghost')).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(['layers', 'swatches', 'comps', 'motion', 'advanced']);
  await reloadArrange(page);
  expect(await order(page)).toEqual(['layers', 'swatches', 'comps', 'motion', 'advanced']);
});

test('Escape cancels a drag and leaves the dock as it was', async ({ page }) => {
  await openArrange(page);
  const comps = await page.getByTestId('dock-panel-comps').boundingBox();
  await dragBar(page, 'swatches', { x: comps!.x + 100, y: comps!.y + 2 }, false);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await order(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
  await expect(page.getByTestId('dock-ghost')).toHaveCount(0);
});

test('dragging the Pattern bar onto the canvas floats it; a swatch dragged from it sets a layer pattern', async ({ page }) => {
  await openArrange(page);
  await dragBar(page, 'swatches', { x: 500, y: 300 });
  const floating = page.getByTestId('dock-panel-swatches');
  await expect(floating).toHaveAttribute('data-floating', 'true');
  expect(await order(page)).toEqual(['layers', 'comps', 'motion', 'advanced']);
  // It floats over the canvas, on top: the point under its bar is the panel.
  const box = await floating.boundingBox();
  const top = await page.evaluate(({ x, y }: { x: number; y: number }) => document.elementFromPoint(x, y)?.closest('[data-dock-panel]')?.getAttribute('data-dock-panel') ?? null,
    { x: box!.x + 100, y: box!.y + 13 });
  expect(top).toBe('swatches');

  await reloadArrange(page);
  await expect(page.getByTestId('dock-panel-swatches')).toHaveAttribute('data-floating', 'true');

  const row = page.locator('.lyr-scroll [data-testid^="layer-row-"]').nth(1);
  // The swatches scroll, and Fire sits below the first screenful of them.
  await page.getByTestId('pattern-swatch-fire').scrollIntoViewIfNeeded();
  const swatch = await page.getByTestId('pattern-swatch-fire').boundingBox();
  const target = await row.boundingBox();
  await page.mouse.move(swatch!.x + swatch!.width / 2, swatch!.y + swatch!.height / 2);
  await page.mouse.down();
  await page.mouse.move(swatch!.x + 20, swatch!.y + 30, { steps: 4 });
  await page.mouse.move(target!.x + 80, target!.y + target!.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(row.locator('.lyr-fx')).toHaveAttribute('data-pattern', 'fire');
});

test('the panel menu docks a floating panel, and resets everything', async ({ page }) => {
  await openArrange(page);
  await page.getByTestId('dock-menu-swatches').click();
  await page.getByTestId('dock-menu-float-swatches').click();
  await expect(page.getByTestId('dock-panel-swatches')).toHaveAttribute('data-floating', 'true');

  await page.getByTestId('dock-menu-swatches').click();
  await expect(page.getByTestId('dock-menu-up-swatches')).toHaveCount(0);
  await page.getByTestId('dock-menu-dock-swatches').click();
  await expect(page.getByTestId('dock-panel-swatches')).not.toHaveAttribute('data-floating', 'true');
  expect(await order(page)).toEqual(['layers', 'comps', 'motion', 'advanced', 'swatches']);

  // The menu holds no reorder items: reordering is by dragging. It has the dock's own items and the panel's two.
  await page.getByTestId('dock-menu-layers').click();
  await expect(page.getByTestId('dock-menu-list-layers').locator('[role="menuitem"]')).toHaveText(['Float panel', 'Collapse all layers', 'Expand all layers', 'Close panel', 'Reset all panels']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dock-menu-list-layers')).toHaveCount(0);

  await page.getByTestId('dock-menu-layers').click();
  await page.getByTestId('dock-menu-reset-layers').click();
  expect(await order(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
});

test('Comps folds on its own, and folding Layers no longer hides the arrangement tabs', async ({ page }) => {
  await openArrange(page);
  const tabs = page.getByTestId('arrangement-tabs');
  await page.getByTestId('layers-fold').click();
  await expect(page.locator('.lyr-scroll')).toHaveCount(0);
  await expect(tabs).toBeVisible();
  await page.getByTestId('layers-fold').click();

  await page.getByTestId('comps-fold').click();
  await expect(tabs).toHaveCount(0);
  await expect(page.locator('.lyr-scroll')).toBeVisible();
  await reloadArrange(page);
  await expect(page.getByTestId('comps-fold')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('comps-fold').click();
  await expect(tabs).toBeVisible();
});

test('resizing Pattern with its bottom divider persists; Advanced, the last open frame, has no divider and fills the rest', async ({ page }) => {
  await openArrange(page);
  // The last open frame is the filler: it has no divider of its own.
  await expect(page.getByTestId('dock-resize-advanced')).toHaveCount(0);
  const panel = page.getByTestId('dock-panel-swatches');
  const before = (await panel.boundingBox())!.height;
  const handle = await page.getByTestId('dock-resize-swatches').boundingBox();
  await expect(page.getByTestId('dock-resize-swatches')).toHaveAttribute('role', 'separator');
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + 40, handle!.y + 40, { steps: 6 });
  await page.mouse.up();
  const after = (await panel.boundingBox())!.height;
  expect(after).toBeGreaterThan(before + 20);
  await reloadArrange(page);
  expect(Math.abs((await page.getByTestId('dock-panel-swatches').boundingBox())!.height - after)).toBeLessThan(2);
  // Double-click puts it back.
  await page.getByTestId('dock-resize-swatches').dblclick();
  // Back to the height it starts with, which it holds whether or not a strip is selected.
  await expect.poll(async () => Math.round((await page.getByTestId('dock-panel-swatches').boundingBox())!.height)).toBe(Math.round(before));
});

test('the Arrangements foot holds the actions, the bar only the tabs and controls, and a new arrangement is numbered with a colour of its own', async ({ page }) => {
  await openArrange(page);
  // The title bar holds the grip, the tab, the fold and the panel menu; the comp actions are in the quiet bar below the tabs.
  await expect(page.getByTestId('comps-titlebar').locator('button')).toHaveCount(3);
  await expect(page.getByTestId('comps-titlebar').getByTestId('grouping-comp')).toHaveCount(0);
  const bar = page.getByTestId('comps-foot');
  await expect(bar.getByTestId('grouping-add')).toBeVisible();
  await expect(bar.getByTestId('grouping-comp')).toBeVisible();
  await expect(bar.getByTestId('grouping-menu')).toBeVisible();
  // One press on the playlist button, no menu; the menu holds no duplicates of the plus or of double-click.
  await expect(bar.getByTestId('grouping-comp')).toHaveAttribute('aria-pressed', 'false');
  await bar.getByTestId('grouping-comp').click();
  await expect(bar.getByTestId('grouping-comp')).toHaveAttribute('aria-pressed', 'true');
  await bar.getByTestId('grouping-comp').click();
  await expect(bar.getByTestId('grouping-comp')).toHaveAttribute('aria-pressed', 'false');
  await bar.getByTestId('grouping-menu').click();
  await expect(page.getByTestId('grouping-menu-list').getByRole('menuitem')).toHaveText(['New arrangement', 'New empty comp', 'New from GPIO pins', 'Symmetry', 'Sound across layers', 'Sound off for all layers', 'Delete']);
  await page.keyboard.press('Escape');
  const tabs = page.getByTestId('arrangement-tabs');
  await expect(tabs.getByTestId('grouping-comp')).toHaveCount(0);
  await expect(tabs.getByTestId('grouping-add')).toHaveCount(0);

  for (let n = 0; n < 2; n += 1) {
    await bar.getByTestId('grouping-menu').click();
    await page.getByTestId('grouping-new-arrangement').click();
  }
  const names = await tabs.locator('[role="tab"] .arr-tab-name').allInnerTexts();
  expect(names.slice(-2)).toEqual(['1', '2']);
  const colours = await tabs.locator('[role="tab"]').evaluateAll(list => list.map(item => getComputedStyle(item).backgroundColor));
  expect(new Set(colours).size).toBe(colours.length);
});

test('the Wiring and Arrange switch is fixed on top: it is outside the dock and stays when Comps folds or a panel floats', async ({ page }) => {
  await openArrange(page);
  const modes = page.getByTestId('layers-modes');
  await expect(modes).toBeVisible();
  // First thing in the side panel, and no panel of the dock holds it.
  await expect(page.locator('[data-dock-panel] [data-testid="layers-modes"]')).toHaveCount(0);
  const top = (await modes.boundingBox())!.y;
  const firstBar = (await page.locator('[data-dock-panel] .pnl-bar').first().boundingBox())!.y;
  expect(top).toBeLessThan(firstBar);

  await page.getByTestId('comps-fold').click();
  await expect(page.getByTestId('arrangement-tabs')).toHaveCount(0);
  await modes.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wiring-panel')).toBeVisible();
  await expect(page.getByTestId('layers-modes')).toBeVisible();
  expect((await page.getByTestId('layers-modes').boundingBox())!.y).toBe(top);
  await page.getByTestId('mode-arrange-tab').click();
  await expect(page.getByTestId('wiring-panel')).toHaveCount(0);
  await expect(page.getByTestId('mode-arrange-tab')).toHaveAttribute('aria-selected', 'true');
});

test('a piece opens on the By GPIO comp, one layer per pin, and New empty comp holds no layers so every strip plays as wired', async ({ page }) => {
  await openArrange(page);
  const tabs = page.getByTestId('arrangement-tabs');
  await expect(tabs.locator('[role="tab"][aria-selected="true"] .arr-tab-name')).toHaveText('By GPIO');
  // Each artwork layer sits on its own pin, so each GPIO layer keeps the artwork's name.
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"] .lyr-layer-name')).toHaveText(['Outer ring', 'Branches', 'Trunk', 'Roots']);

  await page.getByTestId('comps-foot').getByTestId('grouping-menu').click();
  await page.getByTestId('grouping-empty').click();
  await expect(tabs.locator('[role="tab"][aria-selected="true"] .arr-tab-name')).toHaveText('Empty');
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]')).toHaveCount(0);
  await expect(page.locator('.lyr-scroll [data-testid^="layer-strip-"]')).toHaveCount(7);

  // It stays empty after a reload: nothing fills it with GPIO layers.
  await reloadArrange(page);
  await expect(tabs.locator('[role="tab"][aria-selected="true"] .arr-tab-name')).toHaveText('Empty');
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]')).toHaveCount(0);
});
