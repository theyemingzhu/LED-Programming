import { expect, test, type Page } from '@playwright/test';
import { waitForSavedRings } from './helpers/saved-rings';

// The pages stand in one frame (2026-12-30): the search box, the second row, the page tabs and the
// right panel keep their places from page to page, and what a page says is said once.
const at = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return [box.x, box.y, box.width, box.height].map(Math.round);
};
const go = async (page: Page, hash: string, ready: string) => {
  await page.evaluate(to => { window.location.hash = to; }, hash);
  await expect(page.locator(ready).first()).toBeVisible({ timeout: 20_000 });
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('lw_layout_owner_mode', '1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await waitForSavedRings(page);
});

test('nothing in the frame moves from page to page', async ({ page }) => {
  test.setTimeout(90_000);
  const find: Record<string, number[]> = {};
  const row: Record<string, number[]> = {};
  await go(page, '#screen=layout', '[data-testid="control-bar-slot"]');
  find.layout = await at(page, '.find-button');
  row.layout = await at(page, '[data-testid="control-bar-slot"]');
  await go(page, '#screen=pattern', '.pm-aside');
  find.patterns = await at(page, '.find-button');
  row.patterns = await at(page, '.room-header');
  const [x, , width] = await at(page, '.pm-aside');
  expect([x + width, width], 'the right panel stands against the window edge, as wide as in Layout').toEqual([1440, 320]);
  await go(page, '#screen=card&section=setup', '.card-workspace-header.is-home');
  find.card = await at(page, '.find-button');
  row.card = await at(page, '.card-workspace-header');
  const tabs = await at(page, '.card-page-tabs');
  await go(page, '#screen=card&section=workshop', '.card-workspace-header.is-workshop');
  find.workshop = await at(page, '.find-button');
  row.workshop = await at(page, '.card-workspace-header');
  expect(await at(page, '.card-page-tabs'), 'Card and Workshop stay where they are').toEqual(tabs);
  expect(new Set(Object.values(find).map(String)).size, JSON.stringify(find)).toBe(1);
  // Also with wider letters, as another computer may draw them.
  await page.addStyleTag({ content: '.topbar { letter-spacing: 0.12px; }' });
  await go(page, '#screen=pattern', '.pm-aside');
  const wide = await at(page, '.find-button');
  await go(page, '#screen=layout', '[data-testid="control-bar-slot"]');
  await expect.poll(async () => (await at(page, '.find-button'))[0]).toBe(wide[0]);
  expect(new Set(Object.values(row).map(box => `${box[1]},${box[3]}`)).size, JSON.stringify(row)).toBe(1);
});

test('card settings start their values on one line', async ({ page }) => {
  await go(page, '#screen=card&section=setup', 'section.lw-facts');
  const starts = await page.locator('section.lw-facts .lw-fact').evaluateAll(rows => rows
    .map(item => item.querySelector('.lw-rv, .lw-keys, .lw-fader'))
    .filter(item => item && item.getClientRects().length)
    .map(item => Math.round(item!.getBoundingClientRect().left + parseFloat(getComputedStyle(item!).paddingLeft))));
  expect(starts.length).toBeGreaterThan(4);
  expect(Math.max(...starts) - Math.min(...starts), starts.join(' ')).toBeLessThanOrEqual(1);
});

test('panels with nothing to show rest as their bar and open when a strip is picked', async ({ page }) => {
  const adjust = page.getByTestId('dock-panel-motion');
  const height = async () => (await adjust.boundingBox())!.height;
  const swatches = async () => (await page.getByTestId('dock-panel-swatches').boundingBox())!.height;
  await page.keyboard.press('Escape');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Arrange' }).click();
  await expect(page.getByTestId('canvas-status-selection')).toHaveText('No selection');
  await expect.poll(height).toBeLessThanOrEqual(26);
  await expect.poll(swatches).toBeGreaterThan(200);
  await page.locator('.lyr-row').last().click();
  await expect.poll(height).toBeGreaterThan(120);
  await page.waitForTimeout(500); // the panels have finished opening
  expect(await swatches()).toBeGreaterThan(200);
  // What was picked stays in sight in the shorter list.
  await expect(page.locator('.lyr-row[aria-selected="true"]').first()).toBeInViewport({ ratio: 0.9 });
});

test('the drawing readouts stand on the bottom bar, and still open upward', async ({ page }) => {
  const footer = page.locator('footer.status-bar');
  await expect(footer.getByTestId('canvas-status-chip')).toContainText('strips');
  await expect(page.locator('.la .lw-status-bar')).toHaveCount(0);
  await footer.getByTestId('layout-canvas-zoom').click();
  await page.getByRole('menuitem', { name: /Fit all/ }).click();
  await expect(footer.getByTestId('canvas-status-selection')).toBeVisible();
  // Less room for it: the pointer's place goes first, the counts stay.
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(footer.getByTestId('canvas-status-cursor')).toBeHidden();
  await expect(footer.getByTestId('canvas-status-chip')).toBeVisible();
});

test('the open piece is shown where you go back to it', async ({ page }) => {
  await go(page, '#screen=layout&home=recent', '.home-open-now');
  await expect(page.locator('.home-open-now').getByTestId('lit-piece')).toBeVisible();
});
