// Layout on a phone before there is a strip: the piece keeps about half the
// screen, one small row of shapes sits under the thumb, and a strip can be
// drawn with a finger alone.
import { test, expect, type Page } from '@playwright/test';

const SCREENS = [{ width: 320, height: 568 }, { width: 393, height: 665 }, { width: 430, height: 800 }];
test.use({ hasTouch: true, isMobile: true });

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem('lw_layout_owner_mode', '1'));
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('layout-primitive-picker')).toBeVisible();
}

for (const viewport of SCREENS) {
  test.describe(`${viewport.width} wide`, () => {
    test.use({ viewport });
    test('everything to start a layout fits under the piece', async ({ page }) => {
      await open(page);
      const canvas = (await page.locator('.lw-viewport').boundingBox())!;
      expect(canvas.height).toBeGreaterThan(viewport.height * 0.38);
      // One row of shapes, each wide and tall enough for a thumb.
      const shapes = await page.getByRole('group', { name: 'Layout shape' }).getByRole('button').evaluateAll(all => all.map(el => {
        const box = el.getBoundingClientRect();
        return { y: Math.round(box.y), w: box.width, h: box.height };
      }));
      expect(shapes).toHaveLength(7);
      expect(new Set(shapes.map(shape => shape.y)).size).toBe(1);
      expect(Math.min(...shapes.map(shape => shape.w))).toBeGreaterThanOrEqual(38);
      expect(Math.min(...shapes.map(shape => shape.h))).toBeGreaterThanOrEqual(44);
      // Create is in reach without scrolling, and nothing is off the edge.
      await expect(page.getByRole('button', { name: 'Create line' })).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      // Import is said once, and so is the card.
      await expect(page.getByRole('button', { name: 'Import SVG' })).toHaveCount(1);
      await expect(page.getByTestId('timeline-bar')).toBeHidden();
      await expect(page.locator('.status-bar')).toBeHidden();
    });
  });
}

test.describe('by finger', () => {
  test.use({ viewport: { width: 393, height: 665 } });

  test('a shape is made with the chosen spacing, and its row opens under it', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Circle', exact: true }).tap();
    await page.getByLabel('Starting strip density').selectOption('30');
    await page.getByLabel('Starting strip LEDs').fill('30');
    await expect(page.getByLabel('Starting strip size in metres')).toHaveValue('1.00');
    await page.getByRole('button', { name: 'Create circle' }).tap();
    await expect(page.locator('[data-strip-hit]')).toHaveCount(1);
    // Never an empty drawer: in Wiring the strip's row is what opens.
    await expect(page.getByTestId('drawer-layers')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('layers-panel')).toBeVisible();
  });

  test('the start drawer folds away and comes back', async ({ page }) => {
    await open(page);
    const height = async () => (await page.locator('.lw-viewport').boundingBox())!.height;
    const before = await height();
    await page.getByTestId('drawer-start').tap();
    await expect.poll(height).toBeGreaterThan(before + 100);
    await page.getByTestId('layout-add-strip').tap();
    await expect(page.getByRole('button', { name: 'Create line' })).toBeInViewport();
  });

  test('a strip is drawn with taps, a wrong point is taken back, and Finish ends it', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Free draw' }).tap();
    await page.getByRole('button', { name: 'Start drawing' }).tap();
    const panel = page.getByTestId('draw-touch');
    await expect(panel.getByRole('button', { name: 'Finish' })).toBeDisabled();
    const points = [[80, 200], [200, 320], [300, 220]];
    for (const [i, [x, y]] of points.entries()) {
      await page.touchscreen.tap(x, y);
      await expect(panel).toContainText(`${i + 1} point`);
      await page.waitForTimeout(350); // two quick taps would be a double tap, which also finishes
    }
    await panel.getByRole('button', { name: 'Undo point' }).tap();
    await expect(panel).toContainText('2 points');
    await panel.getByRole('button', { name: 'Finish' }).tap();
    // While it gets its name, the line stays in view and nothing asks for artwork.
    await expect(page.getByTestId('pending-draw-line')).toBeVisible();
    await expect(page.getByTestId('canvas-empty')).toHaveCount(0);
    await page.getByRole('button', { name: '+ Add Strip' }).tap();
    await expect(page.locator('[data-strip-hit]')).toHaveCount(1);
  });

  test('Specs opens in the drawer and Done goes back', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Create line' }).tap();
    await page.getByTestId('layout-specs-trigger').tap();
    await expect(page.getByTestId('layout-specs-panel')).toBeVisible();
    await page.getByTestId('phone-drawer-tabs').getByRole('button', { name: 'Done' }).tap();
    await expect(page.getByTestId('layers-panel')).toBeVisible();
  });
});
