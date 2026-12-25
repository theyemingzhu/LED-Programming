import { test, expect } from '@playwright/test';

// Reflection points can be removed from the Advanced fold: one at a time, or all at once, and both undo.
const points = (page: any) => page.evaluate(() => {
  const strip = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.strips?.[0];
  const mapping = strip?.kaleidoscope;
  if (!mapping) return Number.isInteger(strip?.reflectionPointDraft) ? [strip.reflectionPointDraft] : [];
  return mapping.offsets.map((offset: number, index: number) =>
    ((mapping.startLed + Math.round(index * strip.pixelCount / mapping.pointCount) + offset) % strip.pixelCount + strip.pixelCount) % strip.pixelCount);
});

test('Advanced removes one reflection point or all of them, with undo', async ({ page }) => {
  await page.route(/^http:\/\/(lightweaver\.local|192\.168\.4\.1)(:\d+)?\//, route => route.fulfill({ status: 503, body: '{}' }));
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.locator('.la-strip-row')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.strips?.length)).toBe(1);
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    saved.layout.strips[0].kaleidoscope = { enabled: true, pointCount: 4, startLed: 3, offsets: [0, 0, 0, 0] };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(saved));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  const original = await points(page);
  await page.locator('.lyr-scroll [data-testid^="layer-strip-"]').first().click();
  const fold = page.getByTestId('strip-advanced-fold');
  if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click();
  const group = page.getByTestId('sadv-reflection');
  await expect(group.locator('.sadv-part')).toHaveCount(4);

  await page.getByTestId('sadv-remove-reflection-point-1').click();
  await expect(group.locator('.sadv-part')).toHaveCount(3);
  await expect.poll(() => points(page)).toEqual(original.filter((_: number, index: number) => index !== 1));
  await page.getByTitle(/Undo/).click();
  await expect(group.locator('.sadv-part')).toHaveCount(4);
  await expect.poll(() => points(page)).toEqual(original);

  await page.getByTestId('sadv-remove-reflection').click();
  await expect(page.getByTestId('sadv-reflection')).toHaveCount(0);
  await expect.poll(() => points(page)).toEqual([]);
  await page.getByTitle(/Undo/).click();
  await expect(page.getByTestId('sadv-reflection').locator('.sadv-part')).toHaveCount(4);
  await expect.poll(() => points(page)).toEqual(original);
});

// The number boxes used to push the row past the window, so the last controls could not be reached.
for (const width of [1280, 1440]) {
  test(`every Advanced strip control stays inside a ${width} px window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route(/^http:\/\/(lightweaver\.local|192\.168\.4\.1)(:\d+)?\//, route => route.fulfill({ status: 503, body: '{}' }));
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
    await page.getByTestId('mode-arrange').click();
    await page.locator('.lyr-scroll [data-testid^="layer-strip-"]').first().click();
    const fold = page.getByTestId('strip-advanced-fold');
    if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click();
    await expect(page.locator('.sadv-controls').first()).toBeVisible();
    const outside = await page.locator('.sadv-controls').locator('button, input, select').evaluateAll(controls => controls
      .map(control => ({ label: control.getAttribute('aria-label') || control.textContent, right: control.getBoundingClientRect().right }))
      .filter(control => control.right > window.innerWidth));
    expect(outside).toEqual([]);
  });
}
