// Dragged edges stay under the pointer: the side panel's left edge and the Timeline's top edge.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}
const top = async (page: Page) => (await page.getByTestId('timeline').boundingBox())!.y;
const heightOf = async (page: Page) => Math.round((await page.getByTestId('timeline').boundingBox())!.height);
async function grab(page: Page, testId: string) {
  const box = (await page.getByTestId(testId).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

test('the side panel edge is under the pointer on the very next frame', async ({ page }) => {
  await open(page);
  const side = page.locator('.la > .side');
  const before = (await side.boundingBox())!.x;
  const at = await grab(page, 'layout-side-resize');
  await page.mouse.move(at.x - 160, at.y);
  // Read at once: no waiting for a glide to catch up.
  const now = await page.evaluate(() => new Promise<number>(done => requestAnimationFrame(() => done(document.querySelector('.la > .side')!.getBoundingClientRect().left))));
  expect(Math.abs(now - (before - 160))).toBeLessThanOrEqual(1);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_layout_side_w'))).toBe('480');
});

test('the Timeline edge follows a drag both ways, is remembered, and double-click fits its rows', async ({ page }) => {
  await open(page);
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  await expect(page.getByTestId('timeline')).not.toHaveAttribute('data-gliding', 'true');
  const fit = await heightOf(page);
  const start = await top(page);
  const at = await grab(page, 'timeline-resize');
  // Taller than its rows need: it still follows.
  await page.mouse.move(at.x, at.y - 220, { steps: 4 });
  expect(Math.abs((await top(page)) - (start - 220))).toBeLessThanOrEqual(1);
  await page.mouse.move(at.x, at.y - 150, { steps: 4 });
  expect(Math.abs((await top(page)) - (start - 150))).toBeLessThanOrEqual(1);
  await page.mouse.up();
  const kept = await heightOf(page);
  expect(kept).toBe(fit + 150);

  await page.getByTestId('timeline-resize').press('ArrowUp');
  await expect.poll(() => heightOf(page)).toBe(kept + 16);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => heightOf(page)).toBe(kept + 16);

  await page.getByTestId('timeline-resize').dblclick();
  await expect.poll(() => heightOf(page)).toBe(fit);
});

test('the Timeline shuts when dragged down, and a drag up from the closed bar opens it', async ({ page }) => {
  await open(page);
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline')).not.toHaveAttribute('data-gliding', 'true');
  const fit = await heightOf(page);
  let at = await grab(page, 'timeline-resize');
  await page.mouse.move(at.x, 890, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'false');
  expect(await heightOf(page)).toBeLessThan(32);

  // The height it had is not lost by closing it.
  await page.getByTestId('timeline-toggle').click();
  await expect.poll(() => heightOf(page)).toBe(fit);
  await page.getByTestId('timeline-toggle').click();
  await expect.poll(() => heightOf(page)).toBeLessThan(32);

  at = await grab(page, 'timeline-resize');
  await page.mouse.move(at.x, at.y - 230, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  await expect.poll(() => heightOf(page)).toBeGreaterThan(230);
});

test('the Window menu runs the Timeline full width, remembers it, and Essentials puts it back', async ({ page }) => {
  await open(page);
  const timeline = page.getByTestId('timeline');
  const side = page.locator('.la > .side');
  const width = async () => Math.round((await timeline.boundingBox())!.width);
  const narrow = await width();
  expect(narrow).toBeLessThan(1200);
  const savedDock = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('lw_layout_panel_dock')).join());
  const dockBefore = await savedDock();

  const item = page.getByTestId('dock-window-timeline-wide');
  await page.getByTestId('dock-window-menu').click();
  await expect(item).toHaveAttribute('aria-checked', 'false');
  // The open menu leaves the panels where they are.
  expect((await page.getByTestId('layers-panel').boundingBox())!.x).toBeGreaterThan(1100);
  await item.click();
  await expect.poll(width).toBe(1440);
  // The panels stop where the Comps bar begins, and keep the sizes they had.
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  const bottom = async () => { const box = (await side.boundingBox())!; return box.y + box.height; };
  await expect.poll(async () => (await bottom()) <= (await timeline.boundingBox())!.y + 1).toBe(true);
  expect(await savedDock()).toBe(dockBefore);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(width).toBe(1440);
  await page.getByTestId('dock-window-menu').click();
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('dock-workspace-Essentials').click();
  await expect.poll(width).toBe(narrow);
});
