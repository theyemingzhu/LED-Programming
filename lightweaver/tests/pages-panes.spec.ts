import { test, expect, type Page } from '@playwright/test';
import { waitForSavedRings } from './helpers/saved-rings';

// The panels of Studio's other pages: each can be made bigger, and carried by its bar to another side.
async function open(page: Page, hash: string) {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('lw_layout_owner_mode', '1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await waitForSavedRings(page);
  await page.evaluate(to => { window.location.hash = to; }, hash);
}
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;
async function carry(page: Page, handle: string, dx: number, to: { x: number; y: number }) {
  const at = await box(page, handle);
  await page.mouse.move(at.x + dx, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
}

for (const { name, hash, piece, controls, width, side } of [
  { name: 'Look designer', hash: '#screen=look-design', piece: '.look-design-stage', controls: '.look-design-side', width: 340, side: 'right' },
  { name: 'Full Lab', hash: '#screen=pattern-lab', piece: '.plab-piece', controls: '.plab-controls', width: 300, side: 'left' },
  { name: 'Live show', hash: '#screen=show', piece: '.sh-piece', controls: '.sh-insp', width: 300, side: 'right' },
]) {
  test(`${name}: the controls size, cross over, go across the bottom, and come back`, async ({ page }) => {
    await open(page, hash);
    await expect(page.getByTestId('pane-dock')).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await box(page, controls)).width).toBe(width);
    const start = await box(page, controls);
    const line = page.locator('[data-testid^="pane-edge-"]');
    const at = (await line.boundingBox())!;
    const by = side === 'left' ? 90 : -90;
    await page.mouse.move(at.x + 4, at.y + 200);
    await page.mouse.down();
    await page.mouse.move(at.x + 4 + by, at.y + 200, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await box(page, controls)).width).toBe(width + 90);

    await carry(page, '[data-testid="pane-bar"]', 120, { x: side === 'left' ? 1434 : 6, y: 450 });
    await expect(page.getByTestId('pane-drop')).toBeVisible();
    await page.mouse.up();
    await expect.poll(async () => (await box(page, controls)).x > (await box(page, piece)).x).toBe(side === 'left');

    await carry(page, '[data-testid="pane-bar"]', 120, { x: 720, y: 820 });
    await expect(page.getByTestId('pane-drop')).toHaveText('All the way across the bottom');
    await page.mouse.up();
    await expect.poll(async () => (await box(page, controls)).width).toBe(1440);
    const [top, low] = [await box(page, piece), await box(page, controls)];
    expect(top.height).toBeGreaterThan(200);
    expect(top.y + top.height).toBeLessThanOrEqual(low.y);

    await page.getByTestId('panes-menu').click();
    await page.getByTestId('panes-standard').click();
    await expect.poll(() => box(page, controls)).toEqual(start);
  });
}

test('Home: the menu can be made wider, and stays so', async ({ page }) => {
  await open(page, '#screen=layout&home=projects');
  await expect(page.locator('.home-side')).toBeVisible();
  await expect.poll(async () => (await box(page, '.home-side')).width).toBe(240);
  const at = await box(page, '.home [data-testid="pane-edge-menu-page"]');
  await page.mouse.move(at.x + 4, 500);
  await page.mouse.down();
  await page.mouse.move(at.x + 84, 500, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await box(page, '.home-side')).width).toBe(320);
  expect((await box(page, '.home-main')).x).toBe(321);
});

test('Layout: the side panels go to the left, the Timeline all the way across, and both come back', async ({ page }) => {
  await open(page, '#screen=layout');
  const side = '.la > .side';
  const tabs = '[data-testid="layers-modes"]';
  const start = await box(page, side);
  expect(start.x).toBeGreaterThan(1000);
  // Carried by a tab: the tab is not pressed too.
  await page.getByTestId('mode-arrange-tab').click();
  await carry(page, tabs, 30, { x: 300, y: 400 });
  await expect(page.getByTestId('pane-drop')).toHaveText('Down the left');
  await page.mouse.up();
  await expect.poll(async () => (await box(page, side)).x).toBe(0);
  await expect(page.getByTestId('mode-arrange-tab')).toHaveAttribute('aria-selected', 'true');
  expect((await box(page, '.la > .body')).x).toBeGreaterThanOrEqual(start.width); // the tool strip stands between them

  // Its line is on the canvas side now, and clicks into the usual width.
  const pull = async (by: number) => {
    const at = await box(page, '[data-testid="layout-side-resize"]');
    await page.mouse.move(at.x + 6, at.y + 300);
    await page.mouse.down();
    await page.mouse.move(at.x + 6 + by, at.y + 300, { steps: 5 });
    await page.mouse.up();
  };
  await pull(100);
  await expect.poll(async () => (await box(page, side)).width).toBe(420);
  await pull(-95);
  await expect.poll(async () => (await box(page, side)).width).toBe(320);

  const line = '[data-testid="timeline"]';
  await carry(page, '[data-testid="timeline-bar"]', 600, { x: 100, y: 600 });
  await expect(page.getByTestId('pane-drop')).toHaveText('All the way across the bottom');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await box(page, line)).width).toBeLessThan(1200);
  await carry(page, '[data-testid="timeline-bar"]', 600, { x: 100, y: 600 });
  await page.mouse.up();
  await expect.poll(async () => (await box(page, line)).width).toBe(1440);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await box(page, side)).x, { timeout: 15_000 }).toBe(0);
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-side-left')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('dock-window-side-left').click();
  await expect.poll(async () => (await box(page, side)).x).toBe(start.x);
});

test('Layout: folded to icons on the left, a panel opens beside them on the canvas side', async ({ page }) => {
  await open(page, '#screen=layout');
  await page.getByTestId('mode-arrange-tab').click();
  await page.getByTestId('dock-window-menu').click();
  await page.getByTestId('dock-window-side-left').click();
  await page.getByTestId('layout-side-collapse').click();
  const rail = await box(page, '[data-testid="side-rail"]');
  await page.getByTestId('side-rail-layers').click();
  const panel = await box(page, '[data-dock-panel="layers"]');
  expect(panel.x).toBeGreaterThanOrEqual(Math.floor(rail.x + rail.width) - 1);
  expect(panel.x + panel.width).toBeLessThan(800);
});
