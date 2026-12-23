import { test, expect } from '@playwright/test';

// The Layout canvas tools: scale from the box, Direct Selection, Scissors, Rotate with a pivot,
// Cmd-hold, and the View menu's bounding box switch.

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



const project = async (page: any) => (await saved(page)).layout;
const pixelsOf = async (page: any) => Object.fromEntries((await project(page)).strips.map((strip: any) => [strip.id, strip.pixels.map((px: any) => ({ x: px.x, y: px.y }))]));
const boundsOf = (map: any, ids: string[]) => {
  const all = ids.flatMap(id => map[id]);
  const xs = all.map((p: any) => p.x); const ys = all.map((p: any) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
const centreOf = async (locator: any) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const selectTwo = async (page: any) => {
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await page.locator('[data-strip-path="strip-2"]').click({ force: true, modifiers: ['Shift'] });
  await expect(page.getByTestId('selection-box')).toBeVisible();
};
const drag = async (page: any, from: any, to: any, hold: string[] = []) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (const key of hold) await page.keyboard.down(key);
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  return async () => {
    await page.mouse.up();
    for (const key of hold) await page.keyboard.up(key);
  };
};
const undo = async (page: any) => { await page.keyboard.press('Control+z'); };

test('Scale: a side or corner handle scales, Shift keeps the ratio, undo is exact, LEDs stay', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const before = await pixelsOf(page);
  const startBounds = boundsOf(before, ['strip-1', 'strip-2']);
  const handle = await centreOf(page.getByTestId('selection-scale-nw'));
  const release = await drag(page, handle, { x: handle.x - 90, y: handle.y - 10 }, ['Shift']);
  await expect(page.getByTestId('selection-scale-readout')).toContainText(/m$/);
  await release();
  await expect(page.getByTestId('selection-scale-readout')).toHaveCount(0);
  await expect.poll(async () => boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']).w).toBeGreaterThan(startBounds.w * 1.2);
  const after = await pixelsOf(page);
  const grown = boundsOf(after, ['strip-1', 'strip-2']);
  expect(grown.w / grown.h).toBeCloseTo(startBounds.w / startBounds.h, 2);
  // The bottom right corner stays: the opposite handle was the anchor.
  expect(grown.x + grown.w).toBeCloseTo(startBounds.x + startBounds.w, 1);
  expect(grown.y + grown.h).toBeCloseTo(startBounds.y + startBounds.h, 1);
  const strips = (await project(page)).strips;
  expect(strips[0].pixelCount).toBe(20);
  expect(strips[0].pixels).toHaveLength(20);
  expect(strips[0].pixels[0].y).toBeLessThan(strips[0].pixels[19].y);
  await undo(page);
  await expect.poll(async () => JSON.stringify(await pixelsOf(page))).toBe(JSON.stringify(before));
  // A side handle scales one axis only.
  const east = await centreOf(page.getByTestId('selection-scale-e'));
  const stop = await drag(page, east, { x: east.x + 60, y: east.y + 40 });
  await stop();
  await expect.poll(async () => boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']).w).toBeGreaterThan(startBounds.w + 5);
  expect(boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']).h).toBeCloseTo(startBounds.h, 1);
});

test('Scale: Alt scales from the centre', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const before = boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']);
  const handle = await centreOf(page.getByTestId('selection-scale-nw'));
  const release = await drag(page, handle, { x: handle.x - 60, y: handle.y - 40 }, ['Alt']);
  await release();
  await expect.poll(async () => boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']).h).toBeGreaterThan(before.h + 20);
  const after = boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']);
  expect(after.x + after.w / 2).toBeCloseTo(before.x + before.w / 2, 1);
  expect(after.y + after.h / 2).toBeCloseTo(before.y + before.h / 2, 1);
});

test('Cmd-hold lends the Selection tool and gives it back; another key cancels it', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layout-tool-hand').click();
  await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.down('Control');
  await expect(page.getByTestId('layout-tool-select')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.up('Control');
  await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.down('Meta');
  await expect(page.getByTestId('layout-tool-select')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.up('Meta');
  await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'true');
  // A combo is not a tool switch: the other key puts the tool back at once.
  await page.keyboard.down('Control');
  await page.keyboard.press('q');
  await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.up('Control');
  await expect(page.getByTestId('layout-tool-hand')).toHaveAttribute('aria-pressed', 'true');
});

test('Direct Selection: A shows the strip ends without the box', async ({ page }) => {
  await openFence(page);
  await page.keyboard.press('a');
  await expect(page.getByTestId('layout-tool-direct')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await expect(page.getByTestId('strip-end-start')).toBeVisible();
  await expect(page.getByTestId('strip-end-end')).toBeVisible();
  await expect(page.getByTestId('selection-handle-nw')).toHaveCount(0);
  const end = await centreOf(page.getByTestId('strip-end-hit-end'));
  const release = await drag(page, end, { x: end.x, y: end.y - 60 });
  await release();
  await expect.poll(async () => (await project(page)).strips[0].pixels[19].y).toBeLessThan(330);
  expect((await project(page)).strips[0].pixelCount).toBe(20);
});

test('Scissors: C cuts a strip at the nearest LED gap, keeps the LEDs and the output order, and Undo restores', async ({ page }) => {
  await openFence(page);
  const total = async () => (await project(page)).strips.reduce((sum: number, strip: any) => sum + strip.pixelCount, 0);
  expect(await total()).toBe(160);
  await page.keyboard.press('c');
  await expect(page.getByTestId('layout-tool-scissors')).toHaveAttribute('aria-pressed', 'true');
  const box = await page.locator('[data-strip-path="strip-1"]').boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height * 0.25);
  await expect(page.getByTestId('canvas-note')).toContainText('Cut Bar 1 into two strips');
  await expect.poll(async () => (await project(page)).strips.length).toBe(9);
  expect(await total()).toBe(160);
  const layout = await project(page);
  const parts = layout.strips.filter((strip: any) => /^Bar 1/.test(strip.name));
  expect(parts).toHaveLength(2);
  expect(parts[0].pixelCount).toBeLessThan(parts[1].pixelCount);
  expect(parts[0].pixelCount + parts[1].pixelCount).toBe(20);
  // Named 1A and 1B, and sitting where Bar 1 sat: same layer, first in the list, in order.
  expect(parts.map((strip: any) => strip.name)).toEqual(['Bar 1A', 'Bar 1B']);
  const left = layout.groupings.groupings[0].layers[0].children.map((node: any) => node.stripId);
  expect(left).toEqual([parts[0].id, parts[1].id, 'strip-2', 'strip-3', 'strip-4']);
  const rows = page.getByTestId('layers-panel').locator('[data-layer-ref^="strip:"]');
  await expect(rows.nth(0)).toContainText('Bar 1A');
  await expect(rows.nth(1)).toContainText('Bar 1B');
  await expect(rows.nth(2)).toContainText('Bar 2');
  const out = layout.wiring.outputs[0].runIds.map((id: string) => layout.wiring.runs.find((run: any) => run.id === id).source.stripId);
  const first = out.indexOf(parts[0].id);
  expect(out[first + 1]).toBe(parts[1].id);
  expect(layout.wiring.outputs).toHaveLength(2);
  await page.getByTestId('canvas-note').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await project(page)).strips.length).toBe(8);
  expect(await total()).toBe(160);
  expect((await project(page)).groupings.groupings[0].layers[0].children.map((node: any) => node.stripId))
    .toEqual(['strip-1', 'strip-2', 'strip-3', 'strip-4']);
});

test('Rotate: R, a click sets the pivot, a drag turns about it', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const before = await pixelsOf(page);
  await page.keyboard.press('r');
  await expect(page.getByTestId('layout-tool-rotate')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('selection-handle-nw')).toHaveCount(0);
  const outline = await page.getByTestId('selection-box-outline').boundingBox();
  const click = { x: outline!.x + outline!.width + 70, y: outline!.y + outline!.height / 2 };
  await page.mouse.click(click.x, click.y);
  await expect(page.getByTestId('rotate-pivot')).toBeVisible();
  const pivot = { x: Number(await page.getByTestId('rotate-pivot').getAttribute('data-x')), y: Number(await page.getByTestId('rotate-pivot').getAttribute('data-y')) };
  expect(await pixelsOf(page)).toEqual(before);
  const release = await drag(page, { x: click.x + 80, y: click.y }, { x: click.x, y: click.y + 80 });
  await expect(page.getByTestId('selection-rotate-readout')).toContainText('90');
  await release();
  await expect.poll(async () => JSON.stringify((await pixelsOf(page))['strip-1'])).not.toBe(JSON.stringify(before['strip-1']));
  const after = await pixelsOf(page);
  for (const [i, px] of before['strip-1'].entries()) {
    expect(after['strip-1'][i].x).toBeCloseTo(pivot.x - (px.y - pivot.y), 0);
    expect(after['strip-1'][i].y).toBeCloseTo(pivot.y + (px.x - pivot.x), 0);
  }
  await undo(page);
  await expect.poll(async () => JSON.stringify(await pixelsOf(page))).toBe(JSON.stringify(before));
});

test('Rotate without a pivot turns about the selection centre', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const before = await pixelsOf(page);
  const b = boundsOf(before, ['strip-1', 'strip-2']);
  await page.keyboard.press('r');
  const outline = await page.getByTestId('selection-box-outline').boundingBox();
  const centre = { x: outline!.x + outline!.width / 2, y: outline!.y + outline!.height / 2 };
  const release = await drag(page, { x: centre.x + 90, y: centre.y }, { x: centre.x, y: centre.y + 90 });
  await release();
  await expect.poll(async () => JSON.stringify(await pixelsOf(page))).not.toBe(JSON.stringify(before));
  const after = boundsOf(await pixelsOf(page), ['strip-1', 'strip-2']);
  expect(after.x + after.w / 2).toBeCloseTo(b.x + b.w / 2, 0);
  expect(after.y + after.h / 2).toBeCloseTo(b.y + b.h / 2, 0);
});

test('Tool strip: new tools carry their letters, Rotate and Reflect share a pop-out', async ({ page }) => {
  await openFence(page);
  await expect(page.getByTestId('layout-tool-select')).toHaveAttribute('title', /\(V\)/);
  await expect(page.getByTestId('layout-tool-direct')).toHaveAttribute('title', /\(A\)/);
  await expect(page.getByTestId('layout-tool-scissors')).toHaveAttribute('title', /\(C\)/);
  await expect(page.getByTestId('layout-tool-rotate')).toHaveAttribute('title', /\(R\)/);
  await page.getByTestId('layout-tool-group-toggle').click();
  await expect(page.getByTestId('layout-tool-popout')).toBeVisible();
  await expect(page.getByTestId('layout-tool-pop-reflect')).toBeEnabled();
  await expect(page.getByTestId('layout-tool-pop-reflect')).toHaveAttribute('title', /\(O\)/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('layout-tool-popout')).toHaveCount(0);
});

test('View menu: Show bounding box hides the handles, keeps the outline, and is remembered', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  await expect(page.getByTestId('selection-handle-nw')).toBeVisible();
  const toggle = async () => {
    await page.getByTestId('layout-canvas-zoom').click();
    await page.getByTestId('zoom-menu-view-bounding-box').click();
  };
  await toggle();
  await expect(page.getByTestId('selection-handle-nw')).toHaveCount(0);
  await expect(page.getByTestId('selection-rotate-nw')).toHaveCount(0);
  await expect(page.getByTestId('selection-box-outline')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_bounding_box_v1'))).toBe('off');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click().catch(() => {});
  await selectTwo(page);
  await expect(page.getByTestId('selection-handle-nw')).toHaveCount(0);
  await toggle();
  await expect(page.getByTestId('selection-handle-nw')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_bounding_box_v1'))).toBe('on');
});
