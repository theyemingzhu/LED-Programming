import { test, expect } from '@playwright/test';

// Feel: a ready-made slow movement over a swatch. One row in the Pattern panel;
// the choice is stored on the swatch, so every layer using it follows.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const swatchRecord = async (page: any, id: string) => (await saved(page))?.layout?.groupings?.swatches?.[id];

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

test('Feel: one click gives the swatch a feel, and Still takes it away again', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  const row = page.getByTestId('feel-row');
  await expect(row).toBeVisible();
  await expect(page.getByTestId('feel-still')).toHaveAttribute('aria-pressed', 'true');
  // One control height, not a block.
  expect((await row.locator('.ptn-flow-row').boundingBox())!.height).toBeLessThanOrEqual(32);
  await expect(page.getByTestId('feel-breathe')).toHaveAttribute('aria-label', 'Breathe. Brightness rises and falls gently.');

  await page.getByTestId('feel-breathe').click();
  await expect(page.getByTestId('feel-breathe')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('feel-still')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await swatchRecord(page, 'plasma'))?.feel).toBe('breathe');
  // The swatch is shared: the other layer's swatch is untouched.
  expect(await swatchRecord(page, 'rainbow')).toBeUndefined();

  await page.getByTestId('feel-wander').click();
  await expect.poll(async () => (await swatchRecord(page, 'plasma'))?.feel).toBe('wander');

  await page.getByTestId('feel-still').click();
  await expect(page.getByTestId('feel-still')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await swatchRecord(page, 'plasma'))).toBeUndefined();
});
