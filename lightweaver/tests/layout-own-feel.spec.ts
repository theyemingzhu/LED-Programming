import { test, expect } from '@playwright/test';

// Layout's own feel: resting on a swatch tries it live and opens its card, the grid is grouped,
// and the chrome stays put at rest unless Lights down is chosen.

const saved = (page: any) => page.evaluate(() => localStorage.getItem('lw_autosave_v3'));

async function open(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line', exact: true }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await page.getByTestId('layers-panel').getByText('Line', { exact: true }).first().click();
  const play = page.locator('.la-preview-play').first();
  if ((await play.getAttribute('aria-pressed')) !== 'true') await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
}

const swatch = (page: any, id: string) => page.locator(`[data-testid="pattern-swatch-${id}"]`);

test('resting on a swatch tries it without saving, shows the card, and leaving restores', async ({ page }) => {
  await open(page);
  await swatch(page, 'lava').scrollIntoViewIfNeeded();
  await expect.poll(() => saved(page)).not.toBeNull();
  await page.waitForTimeout(1500);
  const before = await saved(page);
  const canvasBefore = await page.getByTestId('layout-stage').screenshot();
  await swatch(page, 'lava').hover();
  const card = page.getByTestId('swatch-card');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('swatch-card-name')).toHaveText('Lava Lamp');
  await expect(page.getByTestId('swatch-card-motion')).not.toHaveText('');
  await expect.poll(async () => (await page.getByTestId('layout-stage').screenshot()).equals(canvasBefore), { timeout: 4000 }).toBe(false);
  expect(await saved(page)).toBe(before);
  await page.mouse.move(600, 400);
  await expect(card).toHaveCount(0);
  expect(await saved(page)).toBe(before);
});

test('Escape ends a try, and a click keeps the swatch', async ({ page }) => {
  await open(page);
  await swatch(page, 'lava').scrollIntoViewIfNeeded();
  await swatch(page, 'lava').hover();
  await expect(page.getByTestId('swatch-card')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('swatch-card')).toHaveCount(0);
  await swatch(page, 'lava').click();
  await expect(swatch(page, 'lava')).toHaveAttribute('aria-pressed', 'true');
});

test('keyboard focus shows the same card', async ({ page }) => {
  await open(page);
  await swatch(page, 'lava').scrollIntoViewIfNeeded();
  await page.keyboard.press('Tab');
  await swatch(page, 'lava').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('swatch-card')).toBeVisible();
});

test('swatches sit under group labels, Recent first once one was used', async ({ page }) => {
  await open(page);
  const label = page.getByTestId('pattern-group-label');
  await expect(label.first()).toBeVisible();
  await expect(label.filter({ hasText: 'Recent' })).toHaveCount(0); // nothing used yet: no empty row
  await swatch(page, 'lava').click();
  await expect(label.first()).toHaveText('Recent');
  const labels = await label.allTextContents();
  expect(labels).toEqual(expect.arrayContaining(['Warm', 'Cool']));
  await expect(swatch(page, 'lava').first()).toBeVisible();
});

test('nothing fades while the mouse is still, unless Lights down is chosen in the View menu', async ({ page }) => {
  await open(page);
  const root = page.locator('.la').first();
  const toggle = async () => {
    await page.getByTestId('layout-canvas-zoom').click();
    await page.getByTestId('zoom-menu-view-lights-down').click();
  };
  await page.mouse.move(600, 400);
  await page.waitForTimeout(4000);
  await expect(root).not.toHaveClass(/la--lights-down/);
  await expect(page.locator('.la .side').first()).toHaveCSS('opacity', '1');
  await expect(page.locator('.la-workspace-toolbar').first()).toHaveCSS('opacity', '1');
  // Chosen, it dims at rest and clears on movement.
  await toggle();
  await page.mouse.move(610, 410);
  await expect(root).toHaveClass(/la--lights-down/, { timeout: 6000 });
  await page.mouse.move(640, 430);
  await expect(root).not.toHaveClass(/la--lights-down/);
  await toggle();
  await page.mouse.move(600, 400);
  await page.waitForTimeout(3500);
  await expect(root).not.toHaveClass(/la--lights-down/);
});
