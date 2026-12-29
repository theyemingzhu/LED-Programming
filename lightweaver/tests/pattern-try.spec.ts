import { test, expect } from '@playwright/test';

// The Flow, Feel and Sound rows open into picture cards: a click on the row's
// name shows one card for each choice, with a small piece playing what it does.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const swatchRecord = async (page: any, id: string) => (await saved(page))?.layout?.groupings?.swatches?.[id];
const layerRecord = async (page: any, id: string) => (await saved(page))?.layout?.groupings?.groupings?.[0]?.layers?.find((layer: any) => layer.id === id);

// Eight vertical bars in two layers, made from a created line so the project has the app's own shape.
async function openFence(page: any, { calm = true } = {}) {
  if (calm) await page.emulateMedia({ reducedMotion: 'reduce' });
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

// How many points of a card's picture are lit.
const litPoints = (page: any, card: string) => page.getByTestId(card).locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
  const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  let lit = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at] > 40) lit += 1;
  return lit;
});

// Pointing at a Library tile plays it on the selected lights and chooses nothing.
test('pointing at a Library tile tries it on the piece, and leaving puts back what was there', async ({ page }) => {
  await openFence(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const stage = page.getByTestId('pattern-piece-preview');
  await expect(stage).toBeVisible();
  const before = await stage.getAttribute('data-preview-patterns');
  const free = page.locator('[data-testid^="pattern-tile-"][aria-pressed="false"]:visible').filter({ hasNot: page.locator('.mixtag') });
  const ids = await free.evaluateAll(tiles => tiles.map(tile => tile.getAttribute('data-pattern-id')));
  const id = ids.find(one => one && !before!.split(',').includes(one))!;
  const tile = page.getByTestId(`pattern-tile-${id}`);
  expect(before).not.toContain(id);
  await tile.hover();
  await expect(stage).toHaveAttribute('data-preview-patterns', new RegExp(id));
  await expect(page.getByText('Click to keep it; move away to go back.')).toBeVisible();
  await expect(tile).toHaveAttribute('aria-pressed', 'false');
  await page.mouse.move(2, 2);
  await expect(stage).toHaveAttribute('data-preview-patterns', before!);
  await expect(page.getByText('Click to keep it; move away to go back.')).toHaveCount(0);

  await tile.hover();
  await expect(stage).toHaveAttribute('data-preview-patterns', new RegExp(id));
  await tile.click();
  await page.mouse.move(2, 2);
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(stage).toHaveAttribute('data-preview-patterns', new RegExp(id));
});
