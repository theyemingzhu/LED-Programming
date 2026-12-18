import { test, expect } from '@playwright/test';

// Swatch options: "Used by" names the layers, strips and Moments using the
// swatch and each name reveals its place; Delete asks in the window, never in
// a browser dialog; Make a copy; the Builder carries Sound; a swatch clicked
// with nothing selected is focused.

async function openLayout(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

async function openLine(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const selectRow = (page: any) => page.locator('.lyr-row', { hasText: 'GPIO 16' }).first().click();

test('Builder window is Swatch options, has Sound, and its Used by names reveal the layer', async ({ page }) => {
  await openLayout(page);
  await selectRow(page);
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder).toBeVisible();
  await expect(builder.locator('.fp-title')).toHaveText('Swatch options');
  await expect(builder.getByTestId('builder-subtitle')).toHaveText('Built pattern');
  await builder.locator('summary', { hasText: 'Brightness, hue, feel and sound' }).click();
  await expect(builder.getByTestId('sound-row')).toBeVisible();
  await expect(builder.getByTestId('sound-listen')).toBeVisible();
  await expect(builder.getByTestId('sound-test')).toBeVisible();

  const name = builder.getByTestId('swatch-where-name').first();
  await expect(name).toBeVisible();
  await page.evaluate(() => {
    (window as any).__reveals = [];
    window.addEventListener('lw:reveal', (event: any) => (window as any).__reveals.push(event.detail));
  });
  await name.click();
  const reveals = await page.evaluate(() => (window as any).__reveals);
  expect(reveals).toHaveLength(1);
  expect(reveals[0].groupingId).toBeTruthy();
  expect(reveals[0].ref).toBeTruthy();
});

test('Delete of a used swatch asks in the window, and a copy is called Make a copy', async ({ page }) => {
  let dialogs = 0;
  page.on('dialog', async dialog => { dialogs += 1; await dialog.dismiss(); });
  await openLayout(page);
  await selectRow(page);
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await expect(builder.getByTestId('swatch-duplicate')).toHaveText('Make a copy');

  await builder.getByTestId('swatch-delete').click();
  const question = builder.getByTestId('swatch-delete-question');
  await expect(question).toContainText('1 layer');
  await builder.getByTestId('swatch-delete-cancel').click();
  await expect(question).toHaveCount(0);
  await expect(builder).toBeVisible();

  await builder.getByTestId('swatch-delete').click();
  await builder.getByTestId('swatch-delete-confirm').click();
  await expect(builder).toHaveCount(0);
  expect(dialogs).toBe(0);
});

test('coded swatch options: tools beside Sound, Used by names, Make a copy', async ({ page }) => {
  await openLayout(page);
  await selectRow(page);
  await page.getByTestId('pattern-swatch-aurora').click();
  await page.getByTestId('pattern-swatch-aurora').dblclick();
  const dialog = page.getByTestId('swatch-options-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('sound-listen')).toBeVisible();
  await expect(dialog.getByTestId('swatch-usage')).toContainText('Used by');
  await expect(dialog.getByTestId('swatch-duplicate')).toHaveText('Make a copy');
  await dialog.getByTestId('swatch-duplicate').click();
  await expect(dialog.getByTestId('swatch-name')).toHaveValue('Aurora copy');
});

test('a swatch clicked with nothing selected is focused: name bar, Feel, Sound and the focus event', async ({ page }) => {
  await openLine(page);
  // Creating the line selected it; ctrl-click lets go, so nothing is selected.
  await page.locator('.lyr-scroll [data-testid^="layer-strip-"]').first().click({ modifiers: ['Control'] });
  await expect(page.getByTestId('pattern-preview-none')).toHaveText('Click a swatch to preview it');
  await page.evaluate(() => {
    (window as any).__focus = [];
    window.addEventListener('lw:swatch-focus', (event: any) => (window as any).__focus.push(event.detail.swatchId));
  });
  await expect(page.getByTestId('feel-row')).toHaveCount(0);
  await page.getByTestId('pattern-swatch-aurora').click();
  await expect(page.getByTestId('pattern-name')).toHaveText('Aurora');
  await expect(page.getByTestId('pattern-focus-hint')).toContainText('Drag it onto a layer, a strip or the Timeline');
  await expect(page.getByTestId('feel-row')).toBeVisible();
  await expect(page.getByTestId('sound-row')).toBeVisible();
  await page.getByTestId('sound-pulse').click();
  await expect(page.getByTestId('sound-pulse')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  expect(await page.evaluate(() => (window as any).__focus)).toContain('aurora');
  // A second click lets go.
  await page.getByTestId('pattern-swatch-aurora').click();
  await expect(page.getByTestId('feel-row')).toHaveCount(0);
});

test('Layer options shows the swatch chip and Flow, and says Colour', async ({ page }) => {
  await openLine(page);
  await page.locator('.lyr-scroll [data-testid^="layer-strip-"]').first().click();
  await page.getByTestId('layer-new').click();
  const row = page.locator('.lyr-scroll [data-testid^="layer-row-"]').first();
  await row.click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await row.locator('.lyr-tab').dblclick();
  const dialog = page.getByTestId('layer-options-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Colour (GPIO)')).toBeVisible();
  await expect(dialog.getByTestId('lopt-swatch-chip')).toBeVisible();
  await expect(dialog.getByTestId('flow-row')).toBeVisible();
  await dialog.getByTestId('lopt-swatch-chip').dblclick();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
});
