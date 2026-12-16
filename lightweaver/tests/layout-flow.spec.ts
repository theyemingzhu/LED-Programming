import { test, expect } from '@playwright/test';

// Flow: how a layer's pattern travels through the artwork in space. One row in
// the Pattern panel; the choice is stored on the layer in the arrangement.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const layerFlow = async (page: any, id: string) => {
  const grouping = (await saved(page))?.layout?.groupings?.groupings?.[0];
  return grouping?.layers?.find((layer: any) => layer.id === id)?.flow;
};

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

test('Flow: a layer plays along the wire until a flow is chosen, and the choice is stored on the layer', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  const row = page.getByTestId('flow-row');
  await expect(row).toBeVisible();
  await expect(page.getByTestId('flow-wire')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('flow-repeats')).toHaveCount(0);
  // The chosen way is said in words at the end of the row, and the three rows start at one line.
  await expect(page.getByTestId('flow-now')).toHaveText('Along the wire');
  await expect(page.getByTestId('feel-now')).toHaveText('Still');
  const starts = await Promise.all(['flow-wire', 'feel-still', 'sound-off'].map(async id => Math.round((await page.getByTestId(id).boundingBox())!.x)));
  expect(new Set(starts).size).toBe(1);
  // One control height, not a block.
  expect((await row.locator('.ptn-flow-row').boundingBox())!.height).toBeLessThanOrEqual(32);

  await page.getByTestId('flow-centre').click();
  await expect(page.getByTestId('flow-centre')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('flow-wire')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => layerFlow(page, 'l1')).toEqual({ kind: 'centre' });
  await expect(page.getByTestId('layer-flow-mark-l1')).toBeVisible();
  await expect(page.getByTestId('flow-centre-dot')).toBeVisible();
  // The other layer is untouched.
  expect(await layerFlow(page, 'l2')).toBeUndefined();

  // Repeats and reverse.
  await page.getByTestId('flow-repeats').fill('3');
  await page.getByTestId('flow-reverse').click();
  await expect.poll(() => layerFlow(page, 'l1')).toEqual({ kind: 'centre', repeats: 3, reverse: true });
  await expect(page.getByTestId('flow-reverse')).toHaveAttribute('aria-pressed', 'true');

  // Straight starts left to right; clicking it again turns it a quarter, bottom to top first.
  await page.getByTestId('flow-straight').click();
  await expect.poll(() => layerFlow(page, 'l1')).toEqual({ kind: 'straight', repeats: 3, reverse: true });
  await expect(page.getByTestId('flow-arrow-guide')).toBeVisible();
  await page.getByTestId('flow-straight').click();
  await expect.poll(() => layerFlow(page, 'l1')).toEqual({ kind: 'straight', angle: 270, repeats: 3, reverse: true });
  await expect(page.getByTestId('flow-straight')).toHaveAttribute('data-angle', '270');

  // Back to along the wire stores nothing at all.
  await page.getByTestId('flow-wire').click();
  await expect.poll(async () => (await saved(page)).layout.groupings.groupings[0].layers[0]).not.toHaveProperty('flow');
  await expect(page.getByTestId('flow-arrow-guide')).toHaveCount(0);
  await expect(page.getByTestId('layer-flow-mark-l1')).toHaveCount(0);
});

test('Flow: dragging the centre dot moves the centre, and the arrow head turns a straight flow', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('flow-around').click();
  const dot = page.getByTestId('flow-centre-dot');
  await expect(dot).toBeVisible();
  const box = (await dot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await layerFlow(page, 'l1'))?.centre).toBeTruthy();
  expect((await layerFlow(page, 'l1')).kind).toBe('around');

  await page.getByTestId('flow-straight').click();
  const head = page.getByTestId('flow-arrow-head');
  const hb = (await head.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  // Straight down from the middle of the lights: 90 degrees.
  const mid = (await page.getByTestId('flow-arrow-guide').boundingBox())!;
  await page.mouse.move(mid.x + mid.width / 2, mid.y + mid.height / 2 + 120, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await layerFlow(page, 'l1'))?.angle).toBe(90);
});

test('Flow: Drawn path takes one stroke on the artwork, shows the line, and the pencil clears it to draw again', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('flow-path').click();
  await expect(page.getByTestId('flow-path')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => layerFlow(page, 'l1')).toEqual({ kind: 'path' });
  await expect(page.getByTestId('flow-draw-note')).toBeVisible();
  await expect(page.getByTestId('flow-path-draw')).toHaveCount(1);
  await expect(page.getByTestId('layer-flow-mark-l1')).toBeVisible();

  // Draw a stroke across the canvas, in the middle of the canvas area.
  const canvas = (await page.locator('svg').filter({ has: page.getByTestId('flow-path-draw') }).boundingBox())!;
  const x0 = canvas.x + canvas.width * 0.3; const y0 = canvas.y + canvas.height * 0.3;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 120, y0 + 20, { steps: 8 });
  await page.mouse.move(x0 + 200, y0 + 140, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await layerFlow(page, 'l1'))?.path?.length ?? 0).toBeGreaterThan(3);
  await expect(page.getByTestId('flow-path-guide')).toBeVisible();
  await expect(page.getByTestId('flow-draw-note')).toHaveCount(0);
  // The first point is where the stroke started: left of the last.
  const path = (await layerFlow(page, 'l1')).path;
  expect(path[0].x).toBeLessThan(path[path.length - 1].x);

  await page.getByTestId('flow-redraw').click();
  await expect.poll(() => layerFlow(page, 'l1')).toEqual({ kind: 'path' });
  await expect(page.getByTestId('flow-path-draw')).toHaveCount(1);
});
