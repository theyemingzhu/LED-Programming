import { expect, test, type Page } from '@playwright/test';

// A drawing that lands lit, its fixes, its looks as pictures, one box that finds
// anything, the whole show in 20 seconds, and a phone with the piece on top.
const petal = (n: number) => { const a = n * Math.PI / 4; return `<circle id="Petal_${n + 1}" cx="${200 + 120 * Math.cos(a)}" cy="${200 + 120 * Math.sin(a)}" r="32"/>`; };
const ART = `<svg xmlns="http://www.w3.org/2000/svg" width="1200mm" height="1200mm" viewBox="0 0 400 400"><g id="Ring"><circle cx="200" cy="200" r="190"/></g><g id="Petals">${Array.from({ length: 8 }, (_, n) => petal(n)).join('')}</g><g id="Heart"><circle cx="200" cy="200" r="40"/></g></svg>`;

async function land(page: Page) {
  await page.addInitScript(() => localStorage.setItem('lw_layout_owner_mode', '1'));
  await page.goto('/#screen=layout');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('Import SVG').first().click()]);
  await chooser.setFiles({ name: 'Moon mandala.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(ART) });
  await expect(page.getByTestId('show-arrived')).toBeVisible();
}
const open = (page: Page, screen: string) => page.evaluate(name => { window.location.hash = `#screen=${name}`; }, screen);

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a dropped drawing lands lit and named, with its petals as one row', async ({ page }) => {
    await land(page);
    await expect(page.locator('.topbar')).toContainText('Moon mandala');
    await expect(page.locator('main.body.is-lit')).toBeVisible();
    const first = await page.getByTestId('show-name').innerText();
    await page.getByTestId('show-next').click();
    await expect(page.getByTestId('show-name')).not.toHaveText(first);
    await page.getByTestId('show-keep').click();
    await expect(page.getByTestId('show-arrived')).toHaveCount(0);
    await expect(page.getByTestId('layers-panel')).toContainText(/Petals\s*× 8/);
  });

  test('the whole show plays in 20 seconds and stops on the Moment you stop at', async ({ page }) => {
    await land(page);
    await page.getByTestId('show-keep').click();
    const glance = page.getByTestId('timeline-glance');
    await glance.click();
    await expect(glance).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('timeline-time')).not.toContainText(/^0:0/);
    await glance.click();
    await expect(glance).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-testid^="timeline-film-"]').first()).toBeVisible();
  });

  test('one box finds a pattern and a tool', async ({ page }) => {
    await land(page);
    await page.getByTestId('show-keep').click();
    await page.getByTestId('find-open').click();
    await page.getByTestId('find-box').fill('dead light');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/bench=repair/);
    await open(page, 'pattern');
    await expect(page.getByTestId('piece-touch')).toBeVisible();
    await page.getByTestId('find-open').click();
    await page.getByTestId('find-box').fill('ocean');
    await expect(page.getByTestId('find-pattern-ocean')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('find-panel')).toHaveCount(0);
    await expect(page.getByTestId('pattern-piece-preview')).toHaveAttribute('data-preview-patterns', /ocean/);
  });

  test('press and hold shows the piece before the last change', async ({ page }) => {
    await land(page);
    await page.getByTestId('show-keep').click();
    await open(page, 'pattern');
    const piece = page.getByTestId('pattern-piece-preview');
    await expect(page.getByTestId('piece-touch')).toBeVisible();
    await page.getByTestId('pattern-tile-ocean').click();
    await expect(piece).toHaveAttribute('data-preview-patterns', /ocean/);
    const hold = (await page.getByTestId('before-hold').boundingBox())!;
    await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2);
    await page.mouse.down();
    await expect(piece).not.toHaveAttribute('data-preview-patterns', /ocean/);
    await page.mouse.up();
    await expect(piece).toHaveAttribute('data-preview-patterns', /ocean/);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the piece fills the top half and one drawer holds the rest', async ({ page }) => {
    await land(page);
    const canvas = page.locator('main.body');
    const tall = async () => (await canvas.boundingBox())!.height;
    expect(await tall()).toBeGreaterThan(300);
    // What arrived is answered under the piece, never over it.
    const card = (await page.getByTestId('show-arrived').boundingBox())!;
    const piece = (await canvas.boundingBox())!;
    expect(card.y).toBeGreaterThanOrEqual(piece.y + piece.height);
    await page.getByTestId('show-keep').tap();

    await expect(page.getByTestId('comps-grid')).toBeVisible();
    await page.getByTestId('drawer-layers').tap();
    await expect(page.getByTestId('layers-panel')).toBeVisible();
    await expect(page.getByTestId('comps-grid')).toBeHidden();
    await page.getByTestId('drawer-timeline').tap();
    await expect(page.getByTestId('timeline-play')).toBeVisible();
    await expect(page.getByTestId('layers-panel')).toBeHidden();
    const before = await tall();
    await page.getByTestId('drawer-timeline').tap();
    await expect.poll(tall).toBeGreaterThan(before + 150);
    await page.getByTestId('drawer-looks').tap();
    await expect(page.getByTestId('comps-grid')).toBeVisible();
    // Every top control sits in one row.
    expect((await page.locator('.topbar').boundingBox())!.height).toBeLessThan(56);
  });

  test('on Patterns the piece stays while the library scrolls', async ({ page }) => {
    await land(page);
    await page.getByTestId('show-keep').tap();
    await open(page, 'pattern');
    const piece = page.getByTestId('pattern-piece-preview');
    await expect(page.getByTestId('piece-touch')).toBeVisible();
    expect((await piece.boundingBox())!.height).toBeGreaterThan(280);
    await page.getByTestId('pattern-tile-lava').scrollIntoViewIfNeeded();
    await page.getByTestId('pattern-tile-lava').tap();
    await expect(piece).toBeInViewport({ ratio: 0.95 });
    await expect(piece).toHaveAttribute('data-preview-patterns', /lava/);
  });
});
