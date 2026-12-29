import { test, expect } from '@playwright/test';

// Adjust (the settings of what is selected) is its own dock panel beside Swatches, and the selected strip never covers its lights
// while the pointer is away from the canvas (in a side panel or the timeline).

test.use({ viewport: { width: 1440, height: 900 } });

async function openArrangeWithLine(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create line', exact: true }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}
const column = (page: any) => page.locator('.dock > .dock-panel:not([data-floating]):not([data-tab-hidden])').evaluateAll(
  (items: HTMLElement[]) => items.map(item => item.dataset.frame));
const overCanvas = (page: any) => page.getByTestId('layout-stage').hover({ position: { x: 40, y: 200 } });
const overPanel = (page: any) => page.getByTestId('pattern-swatches').hover();

test('Adjust is a dock panel of its own below Swatches, with Feel and Sound for the picked swatch', async ({ page }) => {
  await openArrangeWithLine(page);
  expect(await column(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
  await expect(page.getByTestId('dock-tab-motion')).toHaveText('Adjust');
  // Not a tab of the Swatches frame: both are on screen at once.
  await expect(page.getByTestId('dock-tabs-swatches').getByRole('tab')).toHaveText(['Swatches', 'Overlays']);
  const swatches = (await page.getByTestId('dock-panel-swatches').boundingBox())!;
  const motion = (await page.getByTestId('dock-panel-motion').boundingBox())!;
  expect(motion.y).toBeGreaterThanOrEqual(swatches.y + swatches.height - 1);
  // The rows moved out of Swatches and act on the same swatch.
  await expect(page.getByTestId('pattern-panel').getByTestId('feel-row')).toHaveCount(0);
  await page.getByTestId('pattern-swatch-fire').click();
  await expect(page.getByTestId('motion-panel').getByTestId('feel-row')).toBeVisible();
  await expect(page.getByTestId('motion-panel').getByTestId('sound-row')).toBeVisible();
  await page.getByTestId('feel-breathe').click();
  await expect(page.getByTestId('feel-now')).toHaveText('Breathe');
  // The foot names what is being edited; the strip name is in the Swatches foot, not above the swatches.
  await expect(page.getByTestId('motion-target')).toHaveText('Fire');
  await expect(page.getByTestId('pattern-foot').getByTestId('pattern-target')).toBeVisible();
  await expect(page.getByTestId('pattern-swatches').locator('xpath=preceding-sibling::*[@data-testid="pattern-target"]')).toHaveCount(0);
  // Like every panel: listed in the Window menu, closes, and has a rail icon.
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-motion')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('dock-window-motion').click();
  await expect(page.getByTestId('motion-panel')).toHaveCount(0);
});

test('a saved v5 arrangement that does not know Adjust gains it after Overlays', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('lw_layout_panel_dock_v5', JSON.stringify({
      order: ['layers', 'comps', 'swatches', 'overlays', 'advanced'], floating: {}, heights: { swatches: 250 },
      groups: { swatches: { tabs: ['swatches', 'overlays'], active: 'swatches' } }, folded: {}, stacks: {}, closed: {},
    }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create line', exact: true }).click();
  await page.getByTestId('mode-arrange').click();
  expect(await column(page)).toEqual(['layers', 'comps', 'swatches', 'motion', 'advanced']);
  expect(Math.round((await page.getByTestId('dock-panel-swatches').boundingBox())!.height)).toBe(250);
});

test('the selection box, handles and LED 1 callout wait for the pointer to enter the canvas', async ({ page }) => {
  await openArrangeWithLine(page);
  await overPanel(page);
  // Away from the canvas: one thin outline beside the strip, nothing over the lights.
  await expect(page.locator('[data-testid^="selected-outline-"]')).toHaveCount(1);
  await expect(page.getByTestId('selection-box')).toHaveCount(0);
  await expect(page.getByTestId('selection-handle-nw')).toHaveCount(0);
  await expect(page.getByTestId('first-led-marker')).toHaveCount(0);
  await expect(page.getByTestId('selected-strip-halo')).toHaveCount(0);
  await expect(page.locator('.lw-selected-leds')).toHaveCount(0);
  await expect(page.locator('.lw-strip-chip')).toHaveCount(0);
  await expect(page.locator('[data-testid^="strip-end-"]')).toHaveCount(0);
  // The lights draw whole: the dots layer is after everything that marks the selection.
  const lastIsDots = await page.evaluate(() => {
    const svg = document.querySelector('.lw-viewport svg')!;
    const all = [...svg.querySelectorAll('*')];
    const dot = all.findIndex(node => node.getAttribute('data-testid')?.startsWith('strip-led-'));
    const mark = all.findIndex(node => node.classList.contains('lw-selected-outline') || node.classList.contains('lw-selected-leds'));
    return mark < dot;
  });
  expect(lastIsDots).toBe(true);

  // Over the canvas (not yet on the strip): the box and handles are back, the callout is not.
  await overCanvas(page);
  await expect(page.getByTestId('selection-box')).toBeVisible();
  await expect(page.getByTestId('selection-handle-nw')).toBeVisible();
  await expect(page.locator('[data-testid^="selected-outline-"]')).toHaveCount(0);
  await expect(page.getByTestId('first-led-marker')).toHaveCount(0);
  // On the strip itself: the LED 1 callout shows.
  const at = await page.locator('[data-strip-path]').first().evaluate((node: SVGPathElement) => {
    const point = node.getPointAtLength(node.getTotalLength() / 2);
    const matrix = node.getScreenCTM()!;
    return { x: matrix.a * point.x + matrix.c * point.y + matrix.e, y: matrix.b * point.x + matrix.d * point.y + matrix.f };
  });
  await page.mouse.move(at.x - 3, at.y - 3);
  await page.mouse.move(at.x, at.y);
  await expect(page.getByTestId('first-led-marker')).toBeVisible();
  // Back in a panel: gone again.
  await overPanel(page);
  await expect(page.getByTestId('selection-box')).toHaveCount(0);
  await expect(page.getByTestId('first-led-marker')).toHaveCount(0);
});

test('View > Show selection on canvas off keeps only the thin outline, even over the canvas, and is remembered', async ({ page }) => {
  await openArrangeWithLine(page);
  await overCanvas(page);
  await expect(page.getByTestId('selection-box')).toBeVisible();
  await page.getByTestId('layout-canvas-zoom').click();
  await expect(page.getByTestId('zoom-menu-view-show-selection')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('zoom-menu-view-show-selection').click();
  await overCanvas(page);
  await expect(page.getByTestId('selection-box')).toHaveCount(0);
  await expect(page.locator('[data-testid^="selected-outline-"]')).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_show_selection_v1'))).toBe('off');
  await page.getByTestId('layout-canvas-zoom').click();
  await expect(page.getByTestId('zoom-menu-view-show-selection')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('zoom-menu-view-show-selection').click();
  await overCanvas(page);
  await expect(page.getByTestId('selection-box')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_show_selection_v1'))).toBe('on');
});
