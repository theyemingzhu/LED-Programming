import { test, expect, Page } from '@playwright/test';

// A double-click on a swatch opens its options straight away, with no click before it.
// The first click of the pair focuses or picks the swatch; nothing it fills in (the
// preview strip, the Motion rows) may shrink the grid or scroll it, or the second click
// lands beside the swatch and the options never open.
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function openLayout(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBeGreaterThan(0);
  // A fresh load of the saved project, as after a page reload: the Timeline bar is up and the side column is short.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('pattern-swatches')).toBeVisible();
}

for (const selectLayer of [false, true]) {
  test(`the first double-click on a low swatch opens its options (${selectLayer ? 'a layer selected' : 'nothing selected'})`, async ({ page }) => {
    await openLayout(page);
    if (selectLayer) await page.locator('.lyr-row', { hasText: 'GPIO 16' }).first().click();
    // A swatch on the grid's bottom edge: the place a shrinking grid pushes out of sight first.
    const swatch = page.getByTestId('pattern-swatch-aurora');
    const grid = page.getByTestId('pattern-swatches');
    await swatch.evaluate(el => {
      const box = el.parentElement!;
      box.scrollTop += el.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 2;
    });
    await page.waitForTimeout(100);
    const before = { swatch: await swatch.boundingBox(), grid: await grid.boundingBox(), motion: await page.getByTestId('motion-panel').boundingBox() };
    await swatch.dblclick();
    await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
    expect(await swatch.boundingBox()).toEqual(before.swatch);
    expect(await grid.boundingBox()).toEqual(before.grid);
    expect(await page.getByTestId('motion-panel').boundingBox()).toEqual(before.motion);
  });
}
