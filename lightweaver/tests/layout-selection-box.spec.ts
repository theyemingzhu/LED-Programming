import { test, expect } from '@playwright/test';

// The selection box: a thin box with corner handles around the selected strips,
// and a turn from just outside a corner.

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


const stripPixels = async (page: any) => {
  const project = await saved(page);
  return Object.fromEntries(project.layout.strips.map((strip: any) => [strip.id, { pathData: strip.pathData, pixels: strip.pixels.map((px: any) => ({ x: px.x, y: px.y })), reversed: strip.reversed, pixelCount: strip.pixelCount }]));
};
const selectTwo = async (page: any) => {
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await page.locator('[data-strip-path="strip-2"]').click({ force: true, modifiers: ['Shift'] });
  await expect(page.getByTestId('selection-box')).toBeVisible();
};
const centreOf = async (locator: any) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('Selection box: appears around two selected strips, keeps its size when zoomed, and hides with no selection', async ({ page }) => {
  await openFence(page);
  await expect(page.getByTestId('selection-box')).toHaveCount(0);
  await selectTwo(page);
  await expect(page.getByTestId('selection-box-outline')).toHaveCSS('pointer-events', 'none');
  await expect(page.getByTestId('selection-box-outline')).toHaveAttribute('stroke', 'var(--accent)');
  for (const corner of ['nw', 'ne', 'se', 'sw']) await expect(page.getByTestId(`selection-handle-${corner}`)).toBeVisible();
  const handleWidth = async () => (await page.getByTestId('selection-handle-nw').boundingBox()).width;
  const before = await handleWidth();
  expect(before).toBeGreaterThan(6);
  expect(before).toBeLessThan(11);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await page.getByTestId('layout-stage').hover({ position: { x: 40, y: 200 } }); // the box shows while the pointer is over the canvas
  await expect.poll(async () => Math.abs((await handleWidth()) - before), { timeout: 5000 }).toBeLessThan(0.6);
  // A strip body still moves the group.
  const start = await stripPixels(page);
  const body = await centreOf(page.locator('[data-strip-path="strip-1"]'));
  await page.mouse.move(body.x, body.y);
  await page.mouse.down();
  await page.mouse.move(body.x + 25, body.y + 10, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await stripPixels(page))['strip-2'].pixels[0].x).not.toBe(start['strip-2'].pixels[0].x);
});

test('Rotate: a drag outside a corner turns the selection, one Undo puts every point back', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const start = await stripPixels(page);
  const outline = await centreOf(page.getByTestId('selection-box-outline'));
  const corner = await centreOf(page.getByTestId('selection-rotate-ne'));
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  // A quarter turn clockwise about the box centre.
  const dx = corner.x - outline.x; const dy = corner.y - outline.y;
  const turned = { x: outline.x - dy, y: outline.y + dx };
  await page.mouse.move(corner.x + (turned.x - corner.x) / 2, corner.y + (turned.y - corner.y) / 2, { steps: 5 });
  await page.mouse.move(turned.x, turned.y, { steps: 5 });
  await expect(page.getByTestId('selection-rotate-readout')).toContainText('\u00b0');
  await page.mouse.up();
  await expect(page.getByTestId('selection-rotate-readout')).toHaveCount(0);
  await expect.poll(async () => JSON.stringify((await stripPixels(page))['strip-1'].pixels)).not.toBe(JSON.stringify(start['strip-1'].pixels));
  const after = await stripPixels(page);
  for (const id of ['strip-1', 'strip-2']) {
    expect(after[id].pixelCount).toBe(start[id].pixelCount);
    expect(after[id].pixels.length).toBe(start[id].pixels.length);
    expect(after[id].reversed).toBe(start[id].reversed);
  }
  // A strip that was not selected did not move.
  expect(after['strip-3']).toEqual(start['strip-3']);
  // The strips are not straight up and down any more.
  expect(Math.abs(after['strip-1'].pixels[0].x - after['strip-1'].pixels[19].x)).toBeGreaterThan(50);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => JSON.stringify(await stripPixels(page))).toBe(JSON.stringify(start));
});

test('Rotate: Shift snaps to 15 degrees', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const outline = await centreOf(page.getByTestId('selection-box-outline'));
  const corner = await centreOf(page.getByTestId('selection-rotate-nw'));
  const radius = Math.hypot(corner.x - outline.x, corner.y - outline.y);
  const base = Math.atan2(corner.y - outline.y, corner.x - outline.x);
  const target = base + 22 * Math.PI / 180;
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(outline.x + radius * Math.cos(target), outline.y + radius * Math.sin(target), { steps: 6 });
  await expect(page.getByTestId('selection-rotate-readout')).toContainText(/^15/);
  await page.keyboard.up('Shift');
  await page.mouse.up();
});

test('Menu: rotate and flip the selection from the right-click menu', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  const start = await stripPixels(page);
  const openMenu = async () => {
    const box = await page.locator('[data-strip-path="strip-1"]').boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { button: 'right' });
    await expect(page.getByTestId('layer-menu')).toBeVisible();
  };

  await openMenu();
  await page.getByTestId('layer-menu-flip-horizontal').click();
  await expect.poll(async () => (await stripPixels(page))['strip-1'].pixels[0].x).not.toBeCloseTo(start['strip-1'].pixels[0].x, 1);
  let now = await stripPixels(page);
  // Mirrored across the box centre: LED 1 is still first, bars 1 and 2 swap sides.
  expect(now['strip-1'].pixels[0].y).toBeCloseTo(start['strip-1'].pixels[0].y, 2);
  expect(now['strip-1'].pixels[0].x).toBeCloseTo(start['strip-2'].pixels[0].x, 1);
  expect(now['strip-1'].pixels[19].y).toBeCloseTo(start['strip-1'].pixels[19].y, 2);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => JSON.stringify(await stripPixels(page))).toBe(JSON.stringify(start));

  await openMenu();
  await page.getByTestId('layer-menu-rotate-right').click();
  await expect.poll(async () => Math.abs((await stripPixels(page))['strip-1'].pixels[0].y - (await stripPixels(page))['strip-1'].pixels[19].y)).toBeLessThan(0.01);
  await openMenu();
  await page.getByTestId('layer-menu-rotate-left').click();
  await expect.poll(async () => (await stripPixels(page))['strip-1'].pixels[0].x).toBeCloseTo(start['strip-1'].pixels[0].x, 1);
  now = await stripPixels(page);
  expect(now['strip-1'].pixels[19].y).toBeCloseTo(start['strip-1'].pixels[19].y, 1);
  expect(now['strip-1'].pixels[0].y).toBeCloseTo(start['strip-1'].pixels[0].y, 1);

  await openMenu();
  await page.getByTestId('layer-menu-flip-vertical').click();
  await expect.poll(async () => (await stripPixels(page))['strip-1'].pixels[0].y).not.toBeCloseTo(start['strip-1'].pixels[0].y, 1);
  await expect(page.getByTestId('layer-menu-flip-vertical')).toHaveCount(0);
});

// One strip chosen: a handle on each end trims or extends it, the LED count stays.
test('Strip ends: dragging an end trims the strip, keeps its LEDs, and one Undo is exact', async ({ page }) => {
  await openFence(page);
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await expect(page.getByTestId('strip-end-end')).toBeVisible();
  await expect(page.getByTestId('strip-end-start')).toBeVisible();
  const start = await stripPixels(page);
  const grip = await centreOf(page.getByTestId('strip-end-hit-end'));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x, grip.y - 20, { steps: 4 });
  await page.mouse.move(grip.x, grip.y - 60, { steps: 6 });
  await expect(page.getByTestId('strip-end-readout')).toContainText(' m');
  await page.mouse.up();
  await expect(page.getByTestId('strip-end-readout')).toHaveCount(0);
  await expect.poll(async () => (await stripPixels(page))['strip-1'].pixels[19].y).not.toBe(start['strip-1'].pixels[19].y);
  const after = await stripPixels(page);
  const first = after['strip-1'].pixels; const was = start['strip-1'].pixels;
  expect(after['strip-1'].pixelCount).toBe(20);
  expect(first.length).toBe(20);
  expect(after['strip-1'].reversed).toBe(start['strip-1'].reversed);
  // LED 1 has not moved; the last LED came back up the strip; spacing is even.
  expect(first[0].x).toBeCloseTo(was[0].x, 3);
  expect(first[0].y).toBeCloseTo(was[0].y, 3);
  expect(first[19].y).toBeLessThan(was[19].y - 20);
  const gaps = first.slice(1).map((px: any, i: number) => px.y - first[i].y);
  for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 2);
  expect(after['strip-2']).toEqual(start['strip-2']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => JSON.stringify(await stripPixels(page))).toBe(JSON.stringify(start));
});

test('Strip ends: dragging the start end past the strip extends it along its direction', async ({ page }) => {
  await openFence(page);
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  const start = await stripPixels(page);
  const grip = await centreOf(page.getByTestId('strip-end-hit-start'));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 4, grip.y - 15, { steps: 4 });
  await page.mouse.move(grip.x + 4, grip.y - 30, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await stripPixels(page))['strip-1'].pixels[0].y).not.toBe(start['strip-1'].pixels[0].y);
  const after = await stripPixels(page);
  const pixels = after['strip-1'].pixels;
  expect(pixels.length).toBe(20);
  // The strip is still vertical, begins higher and still ends where it did.
  expect(pixels[0].y).toBeLessThan(start['strip-1'].pixels[0].y - 10);
  expect(pixels[0].x).toBeCloseTo(start['strip-1'].pixels[0].x, 3);
  expect(pixels[19].y).toBeCloseTo(start['strip-1'].pixels[19].y, 3);
});

test('Strip ends: no end handles with two strips selected', async ({ page }) => {
  await openFence(page);
  await selectTwo(page);
  await expect(page.getByTestId('strip-end-end')).toHaveCount(0);
});
