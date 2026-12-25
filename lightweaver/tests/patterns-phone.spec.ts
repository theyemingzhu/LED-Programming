// Phone Patterns: the piece preview stays docked while the bank scrolls.
import { test, expect, type Page } from '@playwright/test';
import { bootSetUp } from './ux/journeySeed';

const SHOTS = process.env.LW_PHONE_SHOTS || '';
const open = async (page: Page) => {
  await bootSetUp(page);
  await page.goto('/#screen=patterns', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.pmcard').first()).toBeVisible();
};
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/wp3-${name}.png` });
};

for (const size of [{ width: 393, height: 852 }, { width: 375, height: 667 }]) {
  test.describe(`phone ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });

    test('bank is near the top and has no sideways overflow', async ({ page }) => {
      await open(page);
      await shot(page, `${size.width}-top`);
      const top = await page.locator('.pmcard').first().evaluate(e => e.getBoundingClientRect().top);
      if (size.width === 393) expect(top).toBeLessThanOrEqual(830);
      const over = await page.locator('.screen-scroll').evaluate(e => e.scrollWidth - e.clientWidth);
      expect(over).toBeLessThanOrEqual(0);
    });

    test('tapping a tile deep in the bank keeps the docked preview in view', async ({ page }) => {
      await open(page);
      const tiles = page.locator('.pmcard');
      const tile = tiles.nth(19);
      await tile.scrollIntoViewIfNeeded();
      await shot(page, `${size.width}-scrolled`);
      const stage = page.getByTestId('pattern-piece-preview');
      const before = await stage.getAttribute('data-preview-patterns');
      const id = await tile.getAttribute('data-pattern-id');
      expect(await tile.getAttribute('data-testid')).toBe(`pattern-tile-${id}`);
      await page.getByTestId(`pattern-tile-${id}`).click();
      const box = await stage.boundingBox();
      const vh = page.viewportSize()!.height;
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(vh);
      expect(box!.height).toBeGreaterThan(100);
      await expect(stage).toHaveAttribute('data-preview-patterns', new RegExp(id!));
      expect(before).not.toBe(await stage.getAttribute('data-preview-patterns'));
      await expect(tile).toBeInViewport();
      await shot(page, `${size.width}-tapped`);
      const over = await page.locator('.screen-scroll').evaluate(e => e.scrollWidth - e.clientWidth);
      expect(over).toBeLessThanOrEqual(0);
    });
  });
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('layout keeps the preview beside the bank', async ({ page }) => {
    await open(page);
    const jump = await page.locator('.pm-jump').evaluate(e => getComputedStyle(e).display);
    expect(jump).toBe('none');
    // The bank sits beside the preview, not under it.
    const [preview, bank] = [await page.locator('.pm-preview-pane').first().boundingBox(), await page.locator('.pm-browse').first().boundingBox()];
    expect(Math.min(preview!.y + preview!.height, bank!.y + bank!.height) - Math.max(preview!.y, bank!.y)).toBeGreaterThan(100);
    await shot(page, 'desktop');
  });
});
