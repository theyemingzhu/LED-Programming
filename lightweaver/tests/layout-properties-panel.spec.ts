import { test, expect } from '@playwright/test';

// The Properties panel: what matters about the selection in one place. It starts closed and opens from the Window menu.

test.use({ viewport: { width: 1440, height: 900 } });

async function openArrange(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Rings', exact: true }).click();
  await page.getByRole('button', { name: /Create/ }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

test('Properties opens from the Window menu and follows the selection', async ({ page }) => {
  await openArrange(page);
  await expect(page.getByTestId('properties-panel')).toHaveCount(0);
  await page.getByTestId('dock-window-menu').click();
  await expect(page.getByTestId('dock-window-properties')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('dock-window-properties').click();
  const panel = page.getByTestId('properties-panel');
  await expect(panel).toBeVisible();

  // Nothing selected.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prop-empty')).toContainText('Select a strip or a layer to see its properties.');

  // One strip.
  const row = page.locator('[data-testid^="layer-strip-"]').first();
  await row.click();
  await expect(page.getByTestId('prop-name')).toBeVisible();
  const original = await page.getByTestId('prop-name').inputValue();
  expect(original.length).toBeGreaterThan(0);
  await expect(page.getByTestId('prop-leds')).toContainText(/\d+/);
  await expect(page.getByTestId('prop-output')).toContainText(/GPIO \d+|Not on an output/);

  // Rename.
  await page.getByTestId('prop-name').fill('Halo');
  await page.getByTestId('prop-name').press('Enter');
  await expect(page.getByTestId('properties-target')).toHaveText('Halo');
  await expect(page.locator('.lyr-name', { hasText: 'Halo' })).toHaveCount(1);

  // Flip direction.
  const flip = page.getByTestId('prop-flip');
  await expect(flip).toHaveAttribute('title', /LED 1 moves to the other end/);
  await expect(page.getByTestId('prop-direction')).toContainText('At the start');
  await flip.click();
  await expect(page.getByTestId('prop-direction')).toContainText('At the far end');

  // One layer.
  const layerRow = page.locator('[data-testid^="layer-row-"]').first();
  await layerRow.click();
  await expect(page.getByTestId('prop-strip-count')).toHaveText(/\d+/);
  await expect(page.getByTestId('prop-leds')).toHaveText(/\d+/);
  await expect(page.getByTestId('prop-outputs')).toContainText('GPIO');

  // Deselect: Ctrl-click the selected row, and the hint comes back.
  await layerRow.click({ modifiers: ['Control'] });
  await expect(page.getByTestId('prop-empty')).toContainText('Select a strip or a layer to see its properties.');
});
