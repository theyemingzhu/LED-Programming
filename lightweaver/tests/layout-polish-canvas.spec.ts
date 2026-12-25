import { test, expect, type Page } from '@playwright/test';
import { openMenu } from './harness/menus';

// The Layout canvas follows Illustrator: scroll zooms at the pointer, V/H/Z are
// tools, Cmd +/- and F move the camera, and strips copy, snap and delete the
// way people expect. Keys the browser keeps (Cmd+number, Cmd+D, Cmd+U,
// Cmd+Shift+A, Tab) are never taken; those live in the View menu.
// One fixture: two line strips.

async function openTwoLines(page: Page) {
  await page.goto('/#screen=layout');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('layout-add-strip').click();
  await page.getByTestId('layout-add-strip-chooser').getByRole('button', { name: 'Line', exact: true }).click();
  await expect(page.locator('[data-strip-path]')).toHaveCount(2);
  await expect(page.locator('.lw-viewport svg')).toBeVisible();
  // The drawing tools live in Arrange; Wiring has its own set.
  await page.getByRole('tab', { name: 'Arrange' }).or(page.getByRole('button', { name: 'Arrange', exact: true })).first().click();
}

const svgOf = (page: Page) => page.locator('.lw-viewport svg');
async function view(page: Page) {
  const [x, y, w, h] = ((await svgOf(page).getAttribute('viewBox')) || '').split(/\s+/).map(Number);
  return { x, y, w, h };
}
async function offsets(page: Page) {
  return page.locator('[data-strip-path]').evaluateAll(nodes => nodes.map(node => node.parentElement!.getAttribute('transform')));
}
async function centreOf(page: Page, id: string) {
  const box = await page.locator(`[data-strip-identity="${id}"]`).boundingBox();
  if (!box) throw new Error(`no box for ${id}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}
async function emptyCanvasPoint(page: Page) {
  const box = (await svgOf(page).boundingBox())!;
  return { x: box.x + 14, y: box.y + box.height - 14 };
}
async function clickStrip(page: Page, id: string) {
  const { x, y } = await centreOf(page, id);
  await page.mouse.click(x, y);
}
// Strips picked: each one's lit line on the canvas carries data-selected.
const selected = (page: Page) => page.locator('[data-strip-identity][data-selected="true"]');
const translation = (value: string | null) => {
  const match = /translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/.exec(value || '');
  return { x: Number(match?.[1] ?? 0), y: Number(match?.[2] ?? 0) };
};
const stripCount = (page: Page) => page.locator('[data-strip-path]').count();

test('scroll zooms at the pointer without end, Shift-scroll goes sideways, Alt-scroll moves', async ({ page }) => {
  await openTwoLines(page);
  const box = (await svgOf(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const before = await view(page);

  // A plain scroll toward you zooms in, away zooms out.
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await view(page)).w).toBeLessThan(before.w);
  const zoomedIn = await view(page);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await view(page)).w).toBeGreaterThan(zoomedIn.w);

  // No hard stop: keep scrolling out well past the old 1/32 floor.
  for (let i = 0; i < 80; i += 1) await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await view(page)).w).toBeGreaterThan(before.w * 40);
  for (let i = 0; i < 80; i += 1) await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await view(page)).w).toBeLessThan(before.w * 1.5);

  const settled = await view(page);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 120);
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await view(page)).x).toBeGreaterThan(settled.x);
  expect((await view(page)).w).toBeCloseTo(settled.w, 3);
  expect((await view(page)).y).toBeCloseTo(settled.y, 3);

  const sideways = await view(page);
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, 120);
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await view(page)).y).toBeGreaterThan(sideways.y);
  expect((await view(page)).w).toBeCloseTo(sideways.w, 3);

  const moved = await view(page);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await view(page)).w).toBeLessThan(moved.w);
});

test('a middle-button drag moves the artwork', async ({ page }) => {
  await openTwoLines(page);
  const box = (await svgOf(page).boundingBox())!;
  const before = await view(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(async () => (await view(page)).x).toBeLessThan(before.x);
  expect((await view(page)).w).toBeCloseTo(before.w, 3);
});

test('holding Space shows the grab cursor at once and a drag moves the artwork', async ({ page }) => {
  await openTwoLines(page);
  const svg = svgOf(page);
  await expect(svg).toHaveCSS('cursor', 'default');
  await page.keyboard.down('Space');
  await expect(svg).toHaveCSS('cursor', 'grab');
  const before = await view(page);
  const start = await emptyCanvasPoint(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 80, start.y - 40, { steps: 5 });
  await expect(svg).toHaveCSS('cursor', 'grabbing');
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(svg).toHaveCSS('cursor', 'default');
  const after = await view(page);
  expect(after.x).toBeLessThan(before.x);
  expect(after.y).toBeGreaterThan(before.y);
  expect(after.w).toBeCloseTo(before.w, 3);
});

test('V, H and Z choose the tool and Escape goes back to Selection', async ({ page }) => {
  await openTwoLines(page);
  const select = page.getByTestId('layout-tool-select');
  const hand = page.getByTestId('layout-tool-hand');
  const zoom = page.getByTestId('layout-tool-zoom');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await expect(hand).toHaveAttribute('title', /^Hand \(.*H.*\)/);

  await page.keyboard.press('h');
  await expect(hand).toHaveAttribute('aria-pressed', 'true');
  await expect(svgOf(page)).toHaveCSS('cursor', 'grab');
  const before = await view(page);
  const start = await emptyCanvasPoint(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y, { steps: 4 });
  await expect(svgOf(page)).toHaveCSS('cursor', 'grabbing');
  await page.mouse.up();
  expect((await view(page)).x).toBeLessThan(before.x);

  // Hand drags over a strip move the artwork, not the strip.
  const offsetsBefore = await offsets(page);
  const over = await centreOf(page, 'strip-2');
  await page.mouse.move(over.x, over.y);
  await page.mouse.down();
  await page.mouse.move(over.x + 30, over.y + 10, { steps: 4 });
  await page.mouse.up();
  expect(await offsets(page)).toEqual(offsetsBefore);

  await page.keyboard.press('v');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('z');
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
  await expect(svgOf(page)).toHaveCSS('cursor', 'zoom-in');
  await page.keyboard.down('Alt');
  await expect(svgOf(page)).toHaveCSS('cursor', 'zoom-out');
  await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('layout-tool-hand').click();
  await expect(hand).toHaveAttribute('aria-pressed', 'true');
});

test('the Zoom tool doubles at the click and Alt-click halves it again', async ({ page }) => {
  await openTwoLines(page);
  await page.keyboard.press('z');
  const before = await view(page);
  const { x, y } = await centreOf(page, 'strip-1');
  await page.mouse.click(x, y);
  await expect.poll(async () => (await view(page)).w).toBeCloseTo(before.w / 2, 0);
  // A click with the Zoom tool never picks the strip beneath it.
  await expect(selected(page)).toHaveCount(1);
  await page.keyboard.down('Alt');
  await page.mouse.click(x, y);
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await view(page)).w).toBeCloseTo(before.w, 0);
});

test('Cmd/Ctrl with + and - step the zoom; Cmd/Ctrl+1 is left to the browser', async ({ page }) => {
  await openTwoLines(page);
  const readout = page.getByTestId('layout-canvas-zoom');
  const percent = async () => Number((await readout.textContent())!.replace('%', ''));
  const start = await percent();
  await page.keyboard.press('Control+=');
  await expect.poll(percent).toBeGreaterThan(start);
  const zoomed = await percent();
  await page.keyboard.press('Control+-');
  await expect.poll(percent).toBeLessThan(zoomed);
  await page.waitForTimeout(300);
  const settled = await percent();
  await page.keyboard.press('Control+1');
  await page.waitForTimeout(250);
  expect(await percent()).toBe(settled);
  // The browser's own page zoom is kept out of it.
  const prevented = await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});

test('F fits everything and the View menu zooms to the selected strip', async ({ page }) => {
  await openTwoLines(page);
  await page.keyboard.press('f');
  await page.waitForTimeout(300);
  const fitAll = await view(page);
  await clickStrip(page, 'strip-2');
  await page.getByTestId('layout-canvas-zoom').click();
  await page.getByTestId('zoom-menu-view-selection').click();
  await expect.poll(async () => (await view(page)).w).toBeLessThan(fitAll.w);
  // Nothing selected: Zoom to selection has nothing to zoom to; Fit all frames everything, as F does.
  await page.keyboard.press('Escape');
  await expect(selected(page)).toHaveCount(0);
  await page.getByTestId('layout-canvas-zoom').click();
  await expect(page.getByTestId('zoom-menu-view-selection')).toBeDisabled();
  await page.getByTestId('zoom-menu-view-fit').click();
  await expect.poll(async () => (await view(page)).w).toBeCloseTo(fitAll.w, 1);
});

test('the zoom percentage opens the View list', async ({ page }) => {
  await openTwoLines(page);
  const trigger = page.getByTestId('layout-canvas-zoom');
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Zoom' }).first();
  await expect(menu).toBeVisible();
  const items = menu.getByRole('menuitem');
  for (const name of ['Zoom in', 'Zoom out', 'Fit all', 'Actual size (100%)', 'Zoom to selection']) await expect(items.filter({ hasText: name })).toHaveCount(1);
  await expect(items.filter({ hasText: 'Fit all' }).locator('kbd')).not.toBeEmpty();
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('zoom-menu-view-theme-light')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole('menuitem', { name: /^Actual size/ }).click();
  await expect(trigger).toHaveText('100%');
});

test('Cmd/Ctrl+A selects every strip and Escape lets go; Cmd/Ctrl+Shift+A is left to the browser', async ({ page }) => {
  await openTwoLines(page);
  await page.keyboard.press('Escape');
  await expect(selected(page)).toHaveCount(0);
  await page.keyboard.press('Control+a');
  await expect(selected(page)).toHaveCount(2);
  await page.keyboard.press('Control+Shift+a');
  await expect(selected(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(selected(page)).toHaveCount(0);
});
test('Shift-click adds a strip to the selection', async ({ page }) => {
  await openTwoLines(page);
  await clickStrip(page, 'strip-1');
  await expect(selected(page)).toHaveCount(1);
  const { x, y } = await centreOf(page, 'strip-2');
  await page.keyboard.down('Shift');
  await page.mouse.click(x, y);
  await page.keyboard.up('Shift');
  await expect(selected(page)).toHaveCount(2);
});

test('Alt-drag leaves the strip and drags a copy, in one undo step', async ({ page }) => {
  await openTwoLines(page);
  await clickStrip(page, 'strip-2');
  const before = await offsets(page);
  const { x, y } = await centreOf(page, 'strip-2');
  await page.keyboard.down('Alt');
  await expect(page.locator('[data-strip-path="strip-2"]')).toHaveCSS('cursor', 'copy');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 90, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => stripCount(page)).toBe(3);
  const after = await offsets(page);
  expect(after.slice(0, 2)).toEqual(before);
  expect(after[2]).not.toBe(before[1]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => stripCount(page)).toBe(2);
});

test('Shift while dragging keeps the move horizontal', async ({ page }) => {
  await openTwoLines(page);
  await clickStrip(page, 'strip-2');
  const startAt = translation((await offsets(page))[1]);
  const { x, y } = await centreOf(page, 'strip-2');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 4, { steps: 3 });
  await page.keyboard.down('Shift');
  await page.mouse.move(x + 120, y + 14, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const movedTo = translation((await offsets(page))[1]);
  expect(Math.abs(movedTo.x - startAt.x)).toBeGreaterThan(5);
  expect(Math.abs(movedTo.y - startAt.y)).toBeLessThan(0.01);
});

test('Cmd/Ctrl+C then V pastes with an offset each time; Cmd/Ctrl+D is left to the browser', async ({ page }) => {
  await openTwoLines(page);
  await clickStrip(page, 'strip-2');
  const prevented = await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect.poll(() => stripCount(page)).toBe(2);

  await clickStrip(page, 'strip-1');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(() => stripCount(page)).toBe(3);
  await page.keyboard.press('Control+v');
  await expect.poll(() => stripCount(page)).toBe(4);
  const list = await offsets(page);
  expect(list[2]).not.toBe(list[3]);
  await expect(selected(page)).toHaveCount(1);
});
test('H is the Hand, not hide; the View menu shows everything again', async ({ page }) => {
  await openTwoLines(page);
  const opacityOf = (id: string) => page.locator(`[data-strip-identity="${id}"]`).getAttribute('opacity');
  await clickStrip(page, 'strip-2');
  await page.keyboard.press('h');
  expect(await opacityOf('strip-2')).not.toBe('0.25');
  await page.keyboard.press('v');
  const trigger = page.getByTestId('layout-canvas-zoom');
  await trigger.click();
  await expect(page.getByTestId('zoom-menu-view-show-all')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: '3', code: 'Digit3', ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
  });
  expect(await opacityOf('strip-2')).not.toBe('0.25');
});
test('Delete leaves a quiet note with Undo that puts the strip back', async ({ page }) => {
  await openTwoLines(page);
  await clickStrip(page, 'strip-2');
  await page.keyboard.press('Delete');
  await expect.poll(() => stripCount(page)).toBe(1);
  const note = page.getByTestId('canvas-note');
  await expect(note).toHaveAttribute('role', 'status');
  await expect(note).toContainText(/^Deleted /);
  await note.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => stripCount(page)).toBe(2);
  await expect(note).toHaveCount(0);

  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('canvas-note')).toContainText('Deleted 2 strips');
});

test('arrow keys nudge every selected strip and quick presses are one undo step', async ({ page }) => {
  await openTwoLines(page);
  await page.keyboard.press('Control+a');
  const before = await offsets(page);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await offsets(page)).join('|')).not.toBe(before.join('|'));
  const nudged = await offsets(page);
  nudged.forEach((item, index) => {
    expect(translation(item).x - translation(before[index]).x).toBeCloseTo(3, 3);
    expect(translation(item).y - translation(before[index]).y).toBeCloseTo(0, 3);
  });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await offsets(page)).join('|')).toBe(before.join('|'));
});

test('the View menu hides the panels, and Tab is always the way through the page', async ({ page }) => {
  await openTwoLines(page);
  // The header also carries the class `la` (its controls reuse the Layout styles).
  const la = page.locator('.la:not(.la--header)');
  const point = await emptyCanvasPoint(page);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.press('Tab');
  await expect(la).not.toHaveClass(/la--panels-hidden|la--side-hidden/);

  await page.getByTestId('layout-canvas-zoom').click();
  await page.getByTestId('zoom-menu-view-panels').click();
  await expect(la).toHaveClass(/la--panels-hidden/);
  await page.getByTestId('layout-show-panels').click();
  await expect(la).not.toHaveClass(/la--panels-hidden/);
  await expect(page.getByTestId('layout-show-panels')).toHaveCount(0);
});
test('the View menu turns smart guides on and off and remembers it', async ({ page }) => {
  await openTwoLines(page);
  expect(await page.evaluate(() => localStorage.getItem('lw_smart_guides_v1'))).toBeNull();
  const trigger = page.getByTestId('layout-canvas-zoom');
  await trigger.click();
  await expect(page.getByTestId('zoom-menu-view-smart-guides')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('zoom-menu-view-smart-guides').click();
  expect(await page.evaluate(() => localStorage.getItem('lw_smart_guides_v1'))).toBe('off');
  await trigger.click();
  await expect(page.getByTestId('zoom-menu-view-smart-guides')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('zoom-menu-view-smart-guides').click();
  expect(await page.evaluate(() => localStorage.getItem('lw_smart_guides_v1'))).toBe('on');
});
test('dragging a strip near another snaps it and draws a thin guide', async ({ page }) => {
  await openTwoLines(page);
  await clickStrip(page, 'strip-2');
  const one = await centreOf(page, 'strip-1');
  const two = await centreOf(page, 'strip-2');
  await page.mouse.move(two.x, two.y);
  await page.mouse.down();
  // Aim a few pixels short of lining the two strips up; the guide pulls it in.
  await page.mouse.move(two.x + 40, two.y + (one.y - two.y) + 3, { steps: 8 });
  await expect(page.getByTestId('smart-guide').first()).toBeAttached();
  await expect(page.getByTestId('smart-guide').first()).toHaveCSS('stroke-width', '1px');
  await page.mouse.up();
  await expect(page.getByTestId('smart-guide')).toHaveCount(0);
  const after = await centreOf(page, 'strip-2');
  expect(Math.abs(after.y - one.y)).toBeLessThan(1);

  // With guides off the same drag lands where the pointer put it.
  await page.keyboard.press('Control+z');
  await page.getByTestId('layout-canvas-zoom').click();
  await page.getByTestId('zoom-menu-view-smart-guides').click();
  await clickStrip(page, 'strip-2');
  const again = await centreOf(page, 'strip-2');
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + 40, again.y + (one.y - again.y) + 3, { steps: 8 });
  await expect(page.getByTestId('smart-guide')).toHaveCount(0);
  await page.mouse.up();
  const free = await centreOf(page, 'strip-2');
  expect(Math.abs(free.y - one.y)).toBeGreaterThan(1.5);
});

test('double-clicking the Hand fits everything', async ({ page }) => {
  await openTwoLines(page);
  await page.keyboard.press('f');
  await page.waitForTimeout(300);
  const fit = await view(page);
  await page.keyboard.press('Control+=');
  await expect.poll(async () => (await view(page)).w).toBeLessThan(fit.w);
  await page.getByTestId('layout-tool-hand').dblclick();
  await expect.poll(async () => (await view(page)).w).toBeCloseTo(fit.w, 1);
});

test('the Layers panel asking to reveal an off-screen strip glides the canvas to it', async ({ page }) => {
  await openTwoLines(page);
  const box = (await svgOf(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down('Alt');
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 600);
  await page.keyboard.up('Alt');
  const away = await view(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:reveal', { detail: { groupingId: 'x', ref: 'strip:strip-1' } })));
  await expect.poll(async () => (await view(page)).y).toBeLessThan(away.y);
  expect((await view(page)).w).toBeCloseTo(away.w, 3);
  const strip = await page.locator('[data-strip-identity="strip-1"]').boundingBox();
  const canvas = (await svgOf(page).boundingBox())!;
  expect(strip!.y).toBeGreaterThanOrEqual(canvas.y);
  expect(strip!.y + strip!.height).toBeLessThanOrEqual(canvas.y + canvas.height);
});

test('hovering a row in the Layers panel lights its strip on the artwork', async ({ page }) => {
  await openTwoLines(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { ref: 'strip:strip-1', stripIds: ['strip-1'] } })));
  await expect(page.getByTestId('row-hover-halo-strip-1')).toBeAttached();
  await expect(page.getByTestId('row-hover-halo-strip-2')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { ref: null, stripIds: [] } })));
  await expect(page.getByTestId('row-hover-halo-strip-1')).toHaveCount(0);
});

test('the Help menu opens the keyboard shortcuts sheet', async ({ page }) => {
  await openTwoLines(page);
  await openMenu(page, 'help');
  await page.getByTestId('menu-item-help-keys').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
