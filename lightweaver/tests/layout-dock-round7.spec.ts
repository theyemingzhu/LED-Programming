import { test, expect } from '@playwright/test';

// Round 7 of the Layout dock: panels glide when they fold, floating panels shrink to icons,
// workspaces are saved by name, and a panel can be docked in a second column.

test.use({ viewport: { width: 1440, height: 900 } });

const ARTWORK = `
  <svg xmlns="http://www.w3.org/2000/svg" width="720mm" viewBox="0 0 720 340">
    <g id="outer" data-name="Outer ring"><path d="M 40 50 H 330" fill="none" stroke="white"/><path d="M 390 50 H 680" fill="none" stroke="white"/></g>
    <g id="trunk" data-name="Trunk"><path d="M 200 200 H 520" fill="none" stroke="white"/></g>
  </svg>`;

async function openArrange(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setInputFiles('input[accept^=".svg"]', { name: 'art.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(ARTWORK) });
  await expect(page.getByTestId('mode-arrange')).toBeAttached();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const bar = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).locator('.pnl-bar').first();
const stored = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_layout_panel_dock_v5') || '{}'));

async function dragBar(page: any, id: string, to: { x: number; y: number }) {
  const box = await bar(page, id).boundingBox();
  const from = { x: box!.x + 12, y: box!.y + box!.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

async function floatPanel(page: any, id: string) {
  await page.getByTestId(`dock-menu-${id}`).click();
  await page.getByTestId(`dock-menu-float-${id}`).click();
  await expect(page.getByTestId(`dock-panel-${id}`)).toHaveAttribute('data-floating', 'true');
  await page.waitForTimeout(300); // it settles in with a short fade
}

test('folding a panel glides to the folded height and nothing above it moves', async ({ page }) => {
  await openArrange(page);
  const motion = page.getByTestId('dock-panel-motion');
  const above = async () => page.locator('.dock > .dock-panel[data-dock-panel="layers"], .dock > .dock-panel[data-dock-panel="comps"], .dock > .dock-panel[data-dock-panel="swatches"]')
    .evaluateAll((items: HTMLElement[]) => items.map(item => { const box = item.getBoundingClientRect(); return [item.dataset.dockPanel, Math.round(box.top + item.closest('.dock')!.scrollTop), Math.round(box.height)]; }));
  // The imported strip selection is temporary. Measure a deliberate selection after it opens.
  await page.locator('[data-testid^="layer-row-"]').first().click();
  await expect(page.getByTestId('motion-target')).toBeVisible();
  await expect(motion).not.toHaveAttribute('data-gliding', 'true');
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {}))));
  const before = await above();
  const open = (await motion.boundingBox())!.height;
  // Click and sample the frame's height on every frame of the next 400 ms, in the page itself.
  const samples: number[] = await page.evaluate(() => new Promise<number[]>(resolve => {
    const el = document.querySelector('[data-testid="dock-panel-motion"]') as HTMLElement;
    const out: number[] = [];
    (document.querySelector('[data-testid="motion-fold"]') as HTMLElement).click();
    const start = performance.now();
    const tick = () => {
      out.push(Math.round(el.getBoundingClientRect().height));
      if (performance.now() - start < 400) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
  }));
  const folded = samples[samples.length - 1];
  expect(folded).toBeLessThan(open - 20);
  // It did not jump: some frame was between the open and the folded height.
  expect(samples.some(height => height > folded + 3 && height < open - 3)).toBe(true);
  // Nothing above moved, and no inline hold is left behind.
  expect(await above()).toEqual(before);
  await expect.poll(() => motion.evaluate((el: HTMLElement) => el.style.height)).toBe('');
  // Unfolding glides back to the same height.
  await page.getByTestId('motion-fold').click();
  await expect.poll(async () => Math.round((await motion.boundingBox())!.height)).toBe(Math.round(open));
  expect(await above()).toEqual(before);
});

test('a floating frame glides when it folds, and a reduced-motion owner gets no hold', async ({ page }) => {
  await openArrange(page);
  await floatPanel(page, 'motion');
  const panel = page.getByTestId('dock-panel-motion');
  const open = (await panel.boundingBox())!.height;
  await page.getByTestId('motion-fold').click();
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeLessThan(open - 20);
  await page.getByTestId('motion-fold').click();
  await expect.poll(async () => Math.round((await panel.boundingBox())!.height)).toBe(Math.round(open));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByTestId('motion-fold').click();
  await expect(panel).not.toHaveAttribute('data-gliding', 'true');
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeLessThan(open - 20);
});

test('a floating panel shrinks to icons, opens as a flyout, and expands again', async ({ page }) => {
  await openArrange(page);
  await floatPanel(page, 'advanced');
  const panel = page.getByTestId('dock-panel-advanced');
  await page.getByTestId('dock-shrink-advanced').click();
  const strip = page.getByTestId('dock-iconic-strip-advanced');
  await expect(strip).toBeVisible();
  await expect(panel).toBeHidden();
  expect((await stored(page)).iconic).toEqual({ advanced: true });
  // An icon pulls the panel out beside the strip.
  await page.getByTestId('dock-iconic-advanced').click();
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-flyout', 'true');
  const stripBox = (await strip.boundingBox())!;
  expect((await panel.boundingBox())!.x).toBeGreaterThanOrEqual(stripBox.x + stripBox.width);
  // The same icon puts it back; so does a press elsewhere.
  await page.getByTestId('dock-iconic-advanced').click();
  await expect(panel).toBeHidden();
  await page.getByTestId('dock-iconic-advanced').click();
  await expect(panel).toBeVisible();
  await page.getByTestId('layout-tool-strip').click({ position: { x: 3, y: 3 }, force: true }).catch(() => {});
  await page.mouse.click(300, 400);
  await expect(panel).toBeHidden();
  // The strip survives a reload.
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const arrange = page.getByTestId('mode-arrange');
  if (await arrange.getAttribute('aria-pressed') !== 'true') await arrange.click();
  await expect(page.getByTestId('dock-iconic-strip-advanced')).toBeVisible();
  // Expand restores the whole frame.
  await page.getByTestId('dock-iconic-expand-advanced').click();
  await expect(page.getByTestId('dock-iconic-strip-advanced')).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-floating', 'true');
  expect((await stored(page)).iconic).toEqual({});
});

test('a workspace is saved by name, switched to, reset and deleted', async ({ page }) => {
  await openArrange(page);
  const menu = async () => { await page.getByTestId('dock-window-menu').click(); await expect(page.getByTestId('dock-window-list')).toBeVisible(); };
  await menu();
  await expect(page.getByTestId('dock-workspace-current')).toHaveText('Workspace: Essentials');
  await expect(page.getByTestId('dock-workspace-delete')).toHaveCount(0);
  await page.getByTestId('dock-workspace-save').click();
  await expect(page.getByTestId('workspace-dialog')).toBeVisible();
  // Essentials is built in; an empty name is not a name.
  await page.getByTestId('workspace-confirm').click();
  await expect(page.getByTestId('workspace-problem')).toHaveText('Type a name.');
  await page.getByTestId('workspace-name').fill('Essentials');
  await page.getByTestId('workspace-confirm').click();
  await expect(page.getByTestId('workspace-problem')).toContainText('built in');
  await page.getByTestId('workspace-name').fill('Tight');
  await page.getByTestId('workspace-name').press('Enter');
  await expect(page.getByTestId('workspace-dialog')).toHaveCount(0);
  // Change the layout: close Motion and float Advanced.
  await menu();
  await expect(page.getByTestId('dock-workspace-current')).toHaveText('Workspace: Tight');
  await page.getByTestId('dock-window-motion').click();
  await expect(page.getByTestId('dock-panel-motion')).toHaveCount(0);
  await floatPanel(page, 'advanced');
  // Switching to Essentials puts the default back, and Tight puts the saved one back.
  await menu();
  await page.getByTestId('dock-workspace-Essentials').click();
  await expect(page.getByTestId('dock-panel-motion')).toBeVisible();
  await expect(page.getByTestId('dock-panel-advanced')).not.toHaveAttribute('data-floating', 'true');
  await floatPanel(page, 'advanced');
  await menu();
  await page.getByTestId('dock-workspace-Tight').click();
  await expect(page.getByTestId('dock-panel-motion')).toBeVisible();
  await expect(page.getByTestId('dock-panel-advanced')).not.toHaveAttribute('data-floating', 'true');
  // Reset goes back to how it was saved.
  await page.getByTestId('dock-menu-motion').click();
  await page.getByTestId('dock-menu-close-motion').click();
  await expect(page.getByTestId('dock-panel-motion')).toHaveCount(0);
  await menu();
  await expect(page.getByTestId('dock-workspace-reset')).toHaveText('Reset Tight');
  await page.getByTestId('dock-workspace-reset').click();
  await expect(page.getByTestId('dock-panel-motion')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_layout_workspaces_v1') || '{}'));
  expect(saved.active).toBe('Tight');
  expect(Object.keys(saved.saved)).toEqual(['Tight']);
  // Delete asks first.
  await menu();
  await page.getByTestId('dock-workspace-delete').click();
  await page.getByTestId('workspace-cancel').click();
  await expect(page.getByTestId('workspace-dialog')).toHaveCount(0);
  await menu();
  await page.getByTestId('dock-workspace-delete').click();
  await page.getByTestId('workspace-confirm').click();
  await menu();
  await expect(page.getByTestId('dock-workspace-current')).toHaveText('Workspace: Essentials');
  await expect(page.getByTestId('dock-workspace-Tight')).toHaveCount(0);
});

test('a panel docks into a second column and back, and the canvas keeps its scale', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Rings', exact: true }).click();
  await page.getByRole('button', { name: /Create/ }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  const body = page.locator('.la:not(.la--header) main.body');
  const mark = () => page.locator('path[data-strip-path]').first().evaluate(el => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const bodyBox = (await body.boundingBox())!;
  await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2);
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -60);
  await page.keyboard.up('Control');
  await page.waitForTimeout(250);
  const before = await mark();
  const canvasWidth = async () => Math.round((await body.boundingBox())!.width);
  const widthBefore = await canvasWidth();
  const steady = async () => {
    await page.waitForTimeout(250);
    const after = await mark();
    expect(Math.abs(after.w - before.w)).toBeLessThan(0.5);
    expect(Math.abs(after.h - before.h)).toBeLessThan(0.5);
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  };
  const main = (await page.getByTestId('panel-dock').boundingBox())!;
  // A strip along the main column's left edge starts the column.
  await dragBar(page, 'motion', { x: main.x + 3, y: main.y + 120 });
  const second = page.getByTestId('dock-second-column');
  await expect(second).toBeVisible();
  await expect(page.getByTestId('panel-dock-second').getByTestId('dock-panel-motion')).toBeVisible();
  const box = (await second.boundingBox())!;
  expect(Math.round(box.width)).toBe(240);
  expect(box.x + box.width).toBeLessThanOrEqual(main.x + 2);
  expect((await stored(page)).columns).toEqual({ second: ['motion'], secondW: 240 });
  // The canvas gave way by the column's width and kept its scale.
  await expect.poll(canvasWidth).toBeLessThan(widthBefore - 200);
  await steady();
  // A second panel goes below the first, in the empty part of the column.
  await dragBar(page, 'advanced', { x: box.x + 60, y: box.y + box.height - 60 });
  await expect(page.getByTestId('panel-dock-second').locator('[data-dock-panel]')).toHaveCount(2);
  expect((await stored(page)).columns.second).toEqual(['motion', 'advanced']);
  // Its left edge resizes it, within 200 and 400.
  const handle = (await page.getByTestId('dock-second-resize').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - 60, handle.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await second.boundingBox())!.width)).toBe(300);
  expect((await stored(page)).columns.secondW).toBe(300);
  await steady();
  await page.getByTestId('dock-second-resize').focus();
  for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await stored(page)).columns.secondW).toBe(400);
  await steady();
  // Back out, one panel at a time: the column goes with the last.
  const mainNow = (await page.getByTestId('panel-dock').boundingBox())!;
  await dragBar(page, 'advanced', { x: mainNow.x + 100, y: mainNow.y + mainNow.height - 10 });
  await expect(page.getByTestId('panel-dock-second').locator('[data-dock-panel]')).toHaveCount(1);
  await dragBar(page, 'motion', { x: mainNow.x + 100, y: mainNow.y + 60 });
  await expect(page.getByTestId('dock-second-column')).toHaveCount(0);
  expect((await stored(page)).columns.second).toEqual([]);
  await expect.poll(canvasWidth).toBe(widthBefore);
  await steady();
  // Closed in the column, a panel comes back there from the Window menu.
  await dragBar(page, 'motion', { x: mainNow.x + 3, y: mainNow.y + 120 });
  await expect(page.getByTestId('dock-second-column')).toBeVisible();
  await page.getByTestId('dock-window-menu').click();
  await page.getByTestId('dock-window-motion').click();
  await expect(page.getByTestId('dock-second-column')).toHaveCount(0);
  await page.getByTestId('dock-window-menu').click();
  await page.getByTestId('dock-window-motion').click();
  await expect(page.getByTestId('panel-dock-second').getByTestId('dock-panel-motion')).toBeVisible();
});
