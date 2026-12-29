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

test('Feel: the row name opens a card for each choice, and a card chooses it', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await expect(page.getByTestId('feel-tray')).toHaveCount(0);
  await page.getByTestId('feel-open').click();
  const tray = page.getByTestId('feel-tray');
  await expect(tray).toBeVisible();
  await expect(tray).toContainText('Does it also change slowly, all by itself?');
  await expect(tray.locator('.choice-card')).toHaveCount(6);
  await expect(page.getByTestId('feel-card-still')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('feel-card-breathe')).toContainText('Breathe');
  await expect(page.getByTestId('feel-card-breathe')).toContainText('Brightness rises and falls gently.');
  // Every card shows its small piece, lit.
  await expect.poll(() => litPoints(page, 'feel-card-evolve')).toBeGreaterThan(200);

  await page.getByTestId('feel-card-breathe').click();
  await expect(page.getByTestId('feel-card-breathe')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('feel-breathe')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('feel-now')).toHaveText('Breathe');
  await expect.poll(async () => (await swatchRecord(page, 'plasma'))?.feel).toBe('breathe');

  // The name closes them again.
  await page.getByTestId('feel-open').click();
  await expect(tray).toHaveCount(0);
});

test('One row is open at a time, and Flow and Sound cards choose too', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('flow-open').click();
  await expect(page.getByTestId('flow-tray')).toBeVisible();
  await expect(page.getByTestId('flow-tray').locator('.choice-card')).toHaveCount(5);
  await expect(page.getByTestId('flow-card-wire')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('flow-card-centre').click();
  await expect.poll(async () => (await layerRecord(page, 'l1'))?.flow?.kind).toBe('centre');
  await expect(page.getByTestId('flow-centre')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('sound-open').click();
  await expect(page.getByTestId('sound-tray')).toBeVisible();
  await expect(page.getByTestId('flow-tray')).toHaveCount(0);
  await expect(page.getByTestId('sound-tray').locator('.choice-card')).toHaveCount(7);
  await page.getByTestId('sound-card-kick').click();
  await expect.poll(async () => (await swatchRecord(page, 'plasma'))?.react).toBe('kick');
  await expect(page.getByTestId('sound-now')).toHaveText('Kick');
});

test('The pictures move, and hold still for someone who asked for less motion', async ({ page }) => {
  await openFence(page, { calm: false });
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('flow-open').click();
  const picture = () => page.getByTestId('flow-card-centre').locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect.poll(() => litPoints(page, 'flow-card-centre')).toBeGreaterThan(200);
  const first = await picture();
  await expect.poll(picture).not.toBe(first);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('flow-tray')).toHaveCount(0);
  await page.getByTestId('flow-open').click();
  await expect.poll(() => litPoints(page, 'flow-card-centre')).toBeGreaterThan(200);
  const still = await picture();
  await page.waitForTimeout(400);
  expect(await picture()).toBe(still);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the closed row shows only the chosen icon and its name, and the whole row opens the cards', async ({ page }) => {
    await openFence(page);
    await page.getByRole('button', { name: 'Keep as drawn' }).click().catch(() => {});
    await page.getByTestId('layer-row-l1').click();
    await page.getByTestId('feel-open').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('feel-still')).toBeVisible();
    await expect(page.getByTestId('feel-breathe')).toBeHidden();
    await expect(page.getByTestId('feel-now')).toHaveText('Still');
    // A tap in the middle of the row, away from its name.
    const row = (await page.getByTestId('feel-row').locator('.ptn-flow-row').boundingBox())!;
    await page.touchscreen.tap(row.x + row.width * 0.7, row.y + row.height / 2);
    const tray = page.getByTestId('feel-tray');
    await expect(tray).toBeVisible();
    // Two cards side by side, and the sheet reaches the bottom of the screen.
    const first = (await page.getByTestId('feel-card-still').boundingBox())!;
    const second = (await page.getByTestId('feel-card-breathe').boundingBox())!;
    expect(Math.abs(first.y - second.y)).toBeLessThan(2);
    expect(second.x).toBeGreaterThan(first.x + first.width - 1);
    const sheet = (await tray.boundingBox())!;
    expect(Math.round(sheet.y + sheet.height)).toBe(844);

    await page.getByTestId('feel-card-wander').tap();
    await expect.poll(async () => (await swatchRecord(page, 'plasma'))?.feel).toBe('wander');
    await page.getByTestId('feel-done').tap();
    await expect(tray).toHaveCount(0);
    await expect(page.getByTestId('feel-wander')).toBeVisible();
    await expect(page.getByTestId('feel-now')).toHaveText('Wander');
  });
});
