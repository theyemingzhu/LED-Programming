import { test, expect } from '@playwright/test';

// The Loop library in Overlay options (lib/overlayLoops.js): a shelf of ready
// moving pictures. Choosing a card makes it the overlay's picture; the lights
// move with it and the overlay's effects still apply.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const overlaysSaved = async (page: any) => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays || [];
const ledFills = (page: any) => page.locator('[data-testid^="strip-led-"] circle')
  .evaluateAll((nodes: Element[]) => nodes.map(node => node.getAttribute('fill')));

async function openOptions(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.getByTestId('dock-tab-overlays').click();
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.getByTestId('overlay-row-o1').dblclick();
  await expect(page.getByTestId('overlay-options-dialog')).toBeVisible();
}

for (const [label, size] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 780 }]] as const) {
  test(`the Loops shelf plays a loop as the overlay picture (${label})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openOptions(page);
    const dialog = page.getByTestId('overlay-options-dialog');
    const shelf = dialog.getByTestId('overlay-loop-shelf');
    await expect(shelf.locator('button.oopt-loop')).toHaveCount(12);
    await expect(shelf.locator('[aria-pressed="true"]')).toHaveCount(0);

    await dialog.getByTestId('overlay-loop-fire').scrollIntoViewIfNeeded();
    await dialog.getByTestId('overlay-loop-fire').click();
    await expect(dialog.getByTestId('overlay-loop-fire')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByTestId('overlay-loop-fire-selected')).toHaveText('Playing');
    await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.mode).toBe('loop');
    const [overlay] = await overlaysSaved(page);
    expect(overlay.picture.loop).toBe('fire');
    expect(overlay.picture.media).toBeUndefined();
    expect(overlay.name).toBe('Fire');
    // The pattern controls step aside, as they do for a clip.
    await expect(dialog.getByTestId('overlay-opt-sweep')).toHaveCount(0);
    // Effects still apply to it.
    await expect(dialog.getByTestId('overlay-opt-soften')).toBeVisible();

    // The preview and the lights move.
    const seen = new Set<string>();
    await expect.poll(async () => { (await ledFills(page)).forEach(fill => seen.add(String(fill))); return seen.size; }, { timeout: 8000 }).toBeGreaterThan(1);

    // Another card replaces it; the original pattern comes back on request.
    await dialog.getByTestId('overlay-loop-aurora').click();
    await expect(dialog.getByTestId('overlay-loop-fire')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.loop).toBe('aurora');
    await dialog.getByTestId('overlay-loop-remove').click();
    await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.mode).toBe('rings');
    expect((await overlaysSaved(page))[0].picture.loop).toBeUndefined();

    await dialog.getByTestId('overlay-loop-ocean').click();
    await shelf.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `/tmp/loops-${label}.png` });
  });
}
