import { test, expect } from '@playwright/test';

// The dock's panels are separate: Swatches and Overlays start as tabs of one frame, any tab can be dragged out or
// dropped on another bar, floating frames stack in one window, any panel can be closed and opened again from the
// Window menu, and Overlays and Comps have the same quiet bottom bar as Layers.

test.use({ viewport: { width: 1440, height: 900 } });

const ARTWORK = `
  <svg xmlns="http://www.w3.org/2000/svg" width="720mm" viewBox="0 0 720 340">
    <g id="outer" data-name="Outer ring"><path d="M 40 50 H 330" fill="none" stroke="white"/><path d="M 390 50 H 680" fill="none" stroke="white"/></g>
    <g id="branches" data-name="Branches"><path d="M 90 125 H 330" fill="none" stroke="white"/><path d="M 390 125 H 630" fill="none" stroke="white"/></g>
    <g id="trunk" data-name="Trunk"><path d="M 200 200 H 520" fill="none" stroke="white"/></g>
  </svg>`;

async function openArrange(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setInputFiles('input[accept^=".svg"]', { name: 'layers.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(ARTWORK) });
  await expect(page.getByTestId('mode-arrange')).toBeAttached();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]')).toHaveCount(3);
}
async function reloadArrange(page: any) {
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const arrange = page.getByTestId('mode-arrange');
  await expect(arrange).toBeVisible();
  if (await arrange.getAttribute('aria-pressed') !== 'true') await arrange.click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const dockState = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_layout_panel_dock_v5') || 'null'));
// The frames in the column, by the panel each one shows.
const column = (page: any) => page.locator('.dock > .dock-panel:not([data-floating]):not([data-tab-hidden])').evaluateAll(
  (items: HTMLElement[]) => items.map(item => item.dataset.frame));
const shown = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).evaluate((el: HTMLElement) => getComputedStyle(el).display !== 'none');
const frameBar = (page: any, id: string) => page.locator(`[data-frame="${id}"]:not([data-tab-hidden]) .pnl-bar`).first();

async function drag(page: any, from: { x: number; y: number }, to: { x: number; y: number }, release = true) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  if (release) await page.mouse.up();
}
// Held by the grip at the bar's left edge: that moves the whole frame.
async function dragGrip(page: any, id: string, to: { x: number; y: number }, release = true) {
  const box = (await frameBar(page, id).boundingBox())!;
  await drag(page, { x: box.x + 12, y: box.y + box.height / 2 }, to, release);
}
// Held by the tab: that moves only that panel.
async function dragTab(page: any, id: string, to: { x: number; y: number }, release = true) {
  const box = (await page.getByTestId(`dock-tab-${id}`).boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, to, release);
}
const barEnd = async (page: any, id: string) => {
  const box = (await frameBar(page, id).boundingBox())!;
  return { x: box.x + box.width - 60, y: box.y + box.height / 2 };
};

test('Swatches and Overlays start as two tabs of one frame, Swatches shown', async ({ page }) => {
  await openArrange(page);
  const tabs = page.getByTestId('dock-tabs-swatches');
  await expect(tabs.getByRole('tab')).toHaveText(['Swatches', 'Overlays']);
  await expect(page.getByTestId('dock-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  expect(await shown(page, 'swatches')).toBe(true);
  expect(await shown(page, 'overlays')).toBe(false);
  expect(await column(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
  // Nothing is stored until the first change; the tabs themselves are the proof.
  await expect(page.getByTestId('dock-tabs-swatches')).toBeVisible();
  await expect(page.getByTestId('dock-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dock-tab-overlays')).toHaveAttribute('aria-selected', 'false');
  // The old single Pattern panel and its inner tab switch are gone.
  await expect(page.getByTestId('pattern-tabs')).toHaveCount(0);
  await expect(page.getByTestId('dock-panel-patterns')).toHaveCount(0);
});

test('dragging the Overlays tab out makes its own docked frame', async ({ page }) => {
  await openArrange(page);
  const comps = (await page.getByTestId('dock-panel-comps').boundingBox())!;
  // Just above Comps' bar: a drop on a bar would add a tab there instead.
  await dragTab(page, 'overlays', { x: comps.x + comps.width / 2, y: comps.y - 3 }, false);
  await expect(page.getByTestId('dock-insertion-line')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveCount(1);
  await expect(page.getByTestId('dock-tabs-overlays').getByRole('tab')).toHaveCount(1);
  expect(await column(page)).toEqual(['layers', 'overlays', 'comps', 'swatches', 'motion', 'advanced']);
  expect((await dockState(page)).groups).toEqual({});
  // Each frame has its own bar, fold and foot now.
  await expect(page.getByTestId('overlays-foot')).toBeVisible();
  await expect(page.getByTestId('pattern-foot')).toBeVisible();
  await reloadArrange(page);
  expect(await column(page)).toEqual(['layers', 'overlays', 'comps', 'swatches', 'motion', 'advanced']);
});

test('dragging the Layers tab onto another bar groups it, and Layers keeps working in a frame', async ({ page }) => {
  await openArrange(page);
  await dragTab(page, 'layers', await barEnd(page, 'advanced'), false);
  await expect(page.getByTestId('dock-group-target')).toBeVisible();
  await expect(page.getByTestId('dock-group-target')).toHaveAttribute('data-label', 'Add as tab');
  await page.mouse.up();
  await expect(page.getByTestId('dock-tabs-advanced').getByRole('tab')).toHaveText(['Advanced', 'Layers']);
  expect((await dockState(page)).groups.advanced.tabs).toEqual(['advanced', 'layers']);
  await expect(page.getByTestId('dock-tab-layers')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]')).toHaveCount(3);
  await expect(page.getByTestId('layer-new')).toBeVisible();
  // The tab can be dragged back out.
  const comps = (await page.getByTestId('dock-panel-comps').boundingBox())!;
  await dragTab(page, 'layers', { x: comps.x + comps.width / 2, y: comps.y - 3 });
  await expect(page.getByTestId('dock-tabs-layers').getByRole('tab')).toHaveCount(1);
  expect((await dockState(page)).groups.advanced).toBeUndefined();
});

test('Comps can host and join a frame too, and a frame showing Comps is only its tab row', async ({ page }) => {
  await openArrange(page);
  const alone = (await page.getByTestId('dock-panel-comps').boundingBox())!.height;
  await dragGrip(page, 'advanced', await barEnd(page, 'comps'));
  await expect(page.getByTestId('dock-tabs-comps').getByRole('tab')).toHaveText(['Arrangements', 'Advanced']);
  // A click within 60ms of a drop is the drop's own and is ignored.
  await page.waitForTimeout(150);
  await page.getByTestId('dock-tab-comps').click();
  await expect(page.getByTestId('dock-panel-comps')).toBeVisible();
  expect(Math.abs((await page.getByTestId('dock-panel-comps').boundingBox())!.height - alone)).toBeLessThanOrEqual(2);
});

test('the empty bar is a grab target, a tab is only a tab, and the controls keep their own cursors', async ({ page }) => {
  await openArrange(page);
  const cursors = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="dock-panel-layers"] .pnl-bar') as HTMLElement;
    const grip = getComputedStyle(bar, '::before');
    return {
      gripWidth: Number.parseFloat(grip.width), gripEvents: grip.pointerEvents, bar: getComputedStyle(bar).cursor,
      tab: getComputedStyle(bar.querySelector('.dock-tab') as HTMLElement).cursor,
      fold: getComputedStyle(bar.querySelector('.pnl-fold') as HTMLElement).cursor,
      menu: getComputedStyle(bar.querySelector('.dock-menu-btn') as HTMLElement).cursor,
    };
  });
  // No break-off button: at most a tiny decorative gripper, which takes no pointer.
  expect(cursors.gripWidth).toBeLessThanOrEqual(8);
  expect(cursors.gripEvents).toBe('none');
  expect(cursors.bar).toBe('grab');
  expect(cursors.tab).toBe('default');
  expect(cursors.fold).toBe('pointer');
  expect(cursors.menu).toBe('pointer');
});

test.describe('floating stacks', () => {
  async function floatTwo(page: any) {
    await openArrange(page);
    await dragGrip(page, 'advanced', { x: 520, y: 260 });
    await expect(page.getByTestId('dock-panel-advanced')).toHaveAttribute('data-floating', 'true');
  }

  test('dropping on a floating frame\'s bottom edge stacks below it, as one window that moves together', async ({ page }) => {
    await floatTwo(page);
    const advanced = (await page.getByTestId('dock-panel-advanced').boundingBox())!;
    // On the bar it would be a tab; on the edge band it is a stack, and the highlight says which.
    await dragGrip(page, 'comps', { x: advanced.x + 100, y: advanced.y + advanced.height + 3 }, false);
    await expect(page.getByTestId('dock-stack-target')).toBeVisible();
    await expect(page.getByTestId('dock-stack-target')).toHaveAttribute('data-where', 'below');
    await expect(page.getByTestId('dock-group-target')).toHaveCount(0);
    await page.mouse.up();
    const stack = page.locator('.dock-stack');
    await expect(stack).toHaveCount(1);
    await expect(stack.locator('[data-dock-panel]:not([data-tab-hidden])')).toHaveCount(2);
    await expect(page.getByTestId('dock-panel-comps')).toHaveAttribute('data-stacked', 'true');
    // Advanced is on top; Comps sits below it in the same window.
    const a = (await page.getByTestId('dock-panel-advanced').boundingBox())!;
    const c = (await page.getByTestId('dock-panel-comps').boundingBox())!;
    expect(c.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
    // The dropped panel slides into place, so its edge is read until it rests.
    await expect.poll(async () => Math.abs((await page.getByTestId('dock-panel-comps').boundingBox())!.x - (await page.getByTestId('dock-panel-advanced').boundingBox())!.x)).toBeLessThanOrEqual(1);
    expect((await dockState(page)).stacks).toEqual({ advanced: ['advanced', 'comps'] });
    expect(await column(page)).toEqual(['layers', 'swatches', 'motion']);

    // The top frame's grip moves the whole window.
    await dragGrip(page, 'advanced', { x: 300, y: 200 });
    const moved = (await page.getByTestId('dock-panel-comps').boundingBox())!;
    expect(moved.x).toBeLessThan(c.x - 100);
    expect(moved.y).toBeLessThan(c.y - 20);
    const movedTop = (await page.getByTestId('dock-panel-advanced').boundingBox())!;
    expect(moved.y).toBeGreaterThanOrEqual(movedTop.y + movedTop.height - 1);

    // It survives a reload.
    await reloadArrange(page);
    await expect(page.locator('.dock-stack')).toHaveCount(1);
    expect((await dockState(page)).stacks).toEqual({ advanced: ['advanced', 'comps'] });
  });

  test('the top edge stacks above, and docking the top frame puts the whole stack back in the column in order', async ({ page }) => {
    await floatTwo(page);
    const advanced = (await page.getByTestId('dock-panel-advanced').boundingBox())!;
    await dragGrip(page, 'comps', { x: advanced.x + 100, y: advanced.y - 3 }, false);
    await expect(page.getByTestId('dock-stack-target')).toHaveAttribute('data-where', 'above');
    await page.mouse.up();
    expect((await dockState(page)).stacks).toEqual({ comps: ['comps', 'advanced'] });
    // Docking from the menu of the top frame docks both, Comps then Advanced.
    await page.getByTestId('dock-menu-comps').click();
    await page.getByTestId('dock-menu-dock-comps').click();
    await expect(page.locator('.dock-stack')).toHaveCount(0);
    expect(await column(page)).toEqual(['layers', 'swatches', 'motion', 'comps', 'advanced']);
    const state = await dockState(page);
    expect(state.stacks).toEqual({});
    expect(state.floating).toEqual({});
  });

  test('a frame dragged out of a stack leaves it, and a tab dropped on a stacked frame\'s bar joins it', async ({ page }) => {
    await floatTwo(page);
    const advanced = (await page.getByTestId('dock-panel-advanced').boundingBox())!;
    await dragGrip(page, 'comps', { x: advanced.x + 100, y: advanced.y + advanced.height + 3 });
    await expect(page.locator('.dock-stack')).toHaveCount(1);
    // Drag the lower frame out onto the canvas: both float alone again.
    await dragGrip(page, 'comps', { x: 900, y: 500 });
    await expect(page.locator('.dock-stack')).toHaveCount(0);
    await expect(page.getByTestId('dock-panel-comps')).toHaveAttribute('data-floating', 'true');
    await expect(page.getByTestId('dock-panel-advanced')).toHaveAttribute('data-floating', 'true');
    expect((await dockState(page)).stacks).toEqual({});
    // Stack them again, then drop the Overlays tab on the bar of the lower frame: it joins as a tab, inside the stack.
    const again = (await page.getByTestId('dock-panel-advanced').boundingBox())!;
    await dragGrip(page, 'comps', { x: again.x + 100, y: again.y + again.height + 3 });
    await dragTab(page, 'overlays', await barEnd(page, 'comps'));
    await expect(page.getByTestId('dock-tabs-comps').getByRole('tab')).toHaveText(['Arrangements', 'Overlays']);
    await expect(page.locator('.dock-stack')).toHaveCount(1);
  });
});

test('Close panel hides a panel and the Window menu opens it again where it was', async ({ page }) => {
  await openArrange(page);
  // A frame of its own: Advanced, last in the column.
  await page.getByTestId('dock-menu-advanced').click();
  await page.getByTestId('dock-menu-close-advanced').click();
  await expect(page.getByTestId('dock-panel-advanced')).toHaveCount(0);
  expect(await column(page)).toEqual(['layers', 'comps', 'swatches', 'motion']);
  expect((await dockState(page)).closed).toEqual({ advanced: true, properties: true });

  await page.getByTestId('dock-window-menu').click();
  for (const id of ['layers', 'comps', 'swatches', 'overlays']) await expect(page.getByTestId(`dock-window-${id}`)).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('dock-window-advanced')).toHaveAttribute('aria-checked', 'false');
  expect((await page.getByTestId('dock-window-list').getByRole('menuitemcheckbox').allTextContents()).map(t => t.replace(/[^A-Za-z]/g, ''))).toEqual(['Layers', 'Properties', 'Arrangements', 'Swatches', 'Overlays', 'Adjust', 'Advanced', 'Tools', 'Timelinefullwidth', 'Panelsontheleft']);
  await page.getByTestId('dock-window-advanced').click();
  await expect(page.getByTestId('dock-panel-advanced')).toBeVisible();
  expect(await column(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);

  // A tab of a frame: its frame stays, with the tab that is left, and it comes back as a tab.
  await page.getByTestId('dock-menu-swatches').click();
  await page.getByTestId('dock-menu-close-swatches').click();
  await expect(page.getByTestId('dock-panel-swatches')).toHaveCount(0);
  await expect(page.getByTestId('dock-tab-swatches')).toHaveCount(0);
  expect(await shown(page, 'overlays')).toBe(true);
  // The closed state is kept across a reload.
  await reloadArrange(page);
  await expect(page.getByTestId('dock-panel-swatches')).toHaveCount(0);
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-swatches')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('dock-window-swatches').click();
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveText(['Swatches', 'Overlays']);
  await expect(page.getByTestId('dock-tab-swatches')).toHaveAttribute('aria-selected', 'true');
  expect((await dockState(page)).closed).toEqual({ properties: true });
});

test('the Window menu closes a shown panel, lists Reset all panels, and Escape closes it', async ({ page }) => {
  await openArrange(page);
  await page.getByTestId('dock-window-menu').click();
  await page.getByTestId('dock-window-comps').click();
  await expect(page.getByTestId('dock-panel-comps')).toHaveCount(0);
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dock-window-list')).toHaveCount(0);
  await page.getByTestId('dock-window-menu').click();
  await page.getByTestId('dock-window-reset').click();
  await expect(page.getByTestId('dock-panel-comps')).toBeVisible();
  expect(await column(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
  expect((await dockState(page)).closed).toEqual({ properties: true });
});

test('the Window menu shows and hides the Tools strip', async ({ page }) => {
  await openArrange(page);
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-tools')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('dock-window-tools').click();
  await expect(page.getByTestId('layout-tool-strip')).toHaveCount(0);
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-tools')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('dock-window-tools').click();
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
});

test('Overlays and Comps have the same quiet bottom bar as Layers, and the title bars hold only grip, tabs, fold and menu', async ({ page }) => {
  await openArrange(page);
  const layersFoot = (await page.locator('.lyr-foot.lyr-foot-arrange').first().boundingBox())!;
  const compsFoot = page.getByTestId('comps-foot');
  await expect(compsFoot).toBeVisible();
  expect(Math.abs((await compsFoot.boundingBox())!.height - layersFoot.height)).toBeLessThanOrEqual(1);
  for (const id of ['grouping-add', 'grouping-comp', 'grouping-menu']) {
    const button = compsFoot.getByTestId(id);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-label', /.+/);
    await expect(button).toHaveAttribute('title', /.+/);
    await expect(button).toHaveText(id === 'grouping-add' ? 'New comp' : '');
  }
  // The Comps bar: fold, tab, panel menu.
  await expect(page.getByTestId('comps-titlebar').locator('button')).toHaveCount(3);
  // A new comp from the foot.
  const tabs = page.getByTestId('arrangement-tabs').locator('[role="tab"]');
  const before = await tabs.count();
  // The plus adds a comp (a column of the Comps grid), not an arrangement tab.
  await compsFoot.getByTestId('grouping-add').click();
  await expect(tabs).toHaveCount(before);
  await compsFoot.getByTestId('grouping-menu').click();
  await page.getByTestId('grouping-new-arrangement').click();
  await expect(tabs).toHaveCount(before + 1);

  // Overlays: the foot sits under its pictures.
  await page.getByTestId('dock-tab-overlays').click();
  const overlaysFoot = page.getByTestId('overlays-foot');
  await expect(overlaysFoot).toBeVisible();
  expect(Math.abs((await overlaysFoot.boundingBox())!.height - layersFoot.height)).toBeLessThanOrEqual(1);
  for (const id of ['overlay-new', 'overlay-delete']) {
    await expect(overlaysFoot.getByTestId(id)).toHaveAttribute('aria-label', /.+/);
    await expect(overlaysFoot.getByTestId(id)).toHaveAttribute('title', /.+/);
    await expect(overlaysFoot.getByTestId(id)).toHaveText('');
  }
  await expect(overlaysFoot.getByTestId('overlay-delete')).toBeDisabled();
  // New opens the drawer of pictures; a click on one adds it.
  await page.getByTestId('overlay-drawer-close').click();
  await expect(page.getByTestId('overlay-library')).toHaveCount(0);
  await overlaysFoot.getByTestId('overlay-new').click();
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect(page.locator('[data-testid^="overlay-row-"]').first()).toBeVisible();
  await expect(overlaysFoot.getByTestId('overlay-delete')).toBeEnabled();
  await overlaysFoot.getByTestId('overlay-delete').click();
  await expect(page.locator('[data-testid^="overlay-row-"]')).toHaveCount(0);
});

test('each panel has its own items in its menu, and Close panel on every one', async ({ page }) => {
  await openArrange(page);
  await page.getByTestId('dock-menu-swatches').click();
  await expect(page.getByTestId('dock-menu-list-swatches').locator('[role="menuitem"]')).toHaveText(['Take out of group', 'Float panel', 'Grid large', 'Grid small', 'List', 'Gallery pace for all', 'Close panel', 'Reset all panels']);
  await page.getByTestId('dock-menu-view-list-swatches').click();
  await expect(page.getByTestId('pattern-swatches')).toHaveAttribute('data-view', 'list');
  await page.getByTestId('dock-menu-swatches').click();
  await expect(page.getByTestId('dock-menu-view-list-swatches')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await page.getByTestId('dock-menu-layers').click();
  await page.getByTestId('dock-menu-collapse-all-layers').click();
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]').first()).toBeVisible();
  for (const id of ['layers', 'comps', 'advanced']) {
    await page.getByTestId(`dock-menu-${id}`).click();
    await expect(page.getByTestId(`dock-menu-close-${id}`)).toBeVisible();
    await page.keyboard.press('Escape');
  }
});
