import { test, expect } from '@playwright/test';

// Find patterns by feel: filter chips in the Swatches panel and feel words in the Patterns search.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

// Eight vertical bars in two layers, made from a created line so the project has the app's own shape.
async function openFence(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(1);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const template = project.layout.strips[0];
    const strips: any[] = []; const runs: any[] = [];
    for (let i = 0; i < 8; i += 1) {
      const x = 90 + i * 65 + (i >= 4 ? 40 : 0);
      const pixels = Array.from({ length: 20 }, (_, led) => ({ x, y: 50 + led * 15, index: 0 }));
      strips.push({ ...template, id: `strip-${i + 1}`, name: `Bar ${i + 1}`, pathData: `M ${x} 50 L ${x} 335`, svgLength: 285, pixelCount: 20, pixels });
      runs.push({ id: `run-strip-${i + 1}`, type: 'strip', verified: false, source: { stripId: `strip-${i + 1}`, from: 0, to: 19 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
    }
    project.layout.strips = strips;
    project.layout.wiring = { ...project.layout.wiring, runs, outputs: [
      { id: 'out1', name: 'Output 1', pin: 16, runIds: runs.slice(0, 4).map(run => run.id) },
      { id: 'out2', name: 'Output 2', pin: 17, runIds: runs.slice(4).map(run => run.id) },
    ] };
    const layer = (id: string, name: string, ids: number[], swatchId: string) => ({ id, name, mirrorOf: null, look: { swatchId }, children: ids.map(n => ({ stripId: `strip-${n}` })) });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Fence', seeded: true, stripLooks: {}, layers: [
      layer('l1', 'Left bars', [1, 2, 3, 4], 'plasma'), layer('l2', 'Right bars', [5, 6, 7, 8], 'rainbow'),
    ] }] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('layer-row-l1')).toBeVisible();
}


test('filter chips narrow the swatches live and All brings them back', async ({ page }) => {
  await openFence(page);
  const tiles = page.locator('[data-testid="pattern-swatches"] > .ptn-swatch:not(.ptn-swatch-none)');
  const total = await tiles.count();
  await page.getByTestId('pattern-filter').click();
  const chips = page.getByTestId('pattern-filter-chips');
  await expect(chips).toBeVisible();
  await chips.locator('[data-filter="pace:calm"]').click();
  await expect.poll(() => tiles.count()).toBeLessThan(total);
  const calm = await tiles.count();
  expect(calm).toBeGreaterThan(0);
  await chips.locator('[data-filter="family:cool"]').click();
  await expect.poll(() => tiles.count()).toBeLessThan(calm);
  // The chips sit clear of the tiles.
  const box = (await chips.boundingBox())!;
  const grid = (await page.getByTestId('pattern-swatches').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(grid.x + 1);
  await page.screenshot({ path: 'test-results/swatch-filter.png' });
  await page.getByTestId('pattern-filter-all').click();
  await expect.poll(() => tiles.count()).toBe(total);
  await page.keyboard.press('Escape');
  await expect(chips).toHaveCount(0);
});

test('Patterns search and filter read feel words', async ({ page }) => {
  await openFence(page);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const search = page.getByRole('textbox', { name: 'Search patterns' });
  const before = (await search.getAttribute('placeholder'))!;
  await page.getByRole('textbox', { name: 'Search patterns' }).fill('calm warm');
  await expect(page.locator('.pmcard').first()).toBeVisible();
  await expect(search).not.toHaveAttribute('placeholder', before);
  await page.getByRole('textbox', { name: 'Search patterns' }).fill('');
  await page.getByTestId('patterns-feel-filter').click();
  await page.locator('[data-filter="motion:sparkle"]').click();
  await expect(search).not.toHaveAttribute('placeholder', before);
  await page.screenshot({ path: 'test-results/patterns-filter.png' });
});
