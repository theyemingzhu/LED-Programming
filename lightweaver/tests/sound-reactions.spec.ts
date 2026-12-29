import { test, expect } from '@playwright/test';

// Sound reactions: the Sound row in the Pattern panel, the mark on chips that
// react, the custom links in Swatch options, and the silent test sound driving
// a reacting layer's preview light while a non-reacting layer holds still.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const swatchRecord = async (page: any, id: string) => (await saved(page))?.layout?.groupings?.swatches?.[id];

// Eight vertical bars in two layers, made from a created line so the project has the app's own shape.
async function openFence(page: any) {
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
      layer('l1', 'Left bars', [1, 2, 3, 4], 'warm-white'), layer('l2', 'Right bars', [5, 6, 7, 8], 'gradient'),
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


// Brightness (sum of r, g, b) of every LED of one strip, read in one evaluate.
const brightness = (page: any, stripId: string): Promise<number[]> => page.evaluate((id: string) => Array.from({ length: 20 }, (_, index) => {
  const fill = document.querySelector(`[data-testid="strip-led-${id}-${index}"] circle`)?.getAttribute('fill') || '';
  const parts = (fill.match(/[\d.]+/g) || []).map(Number);
  return parts.length >= 3 ? parts[0] + parts[1] + parts[2] : -1;
}), stripId);
const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

test('Sound: the row shows for a swatch, Pulse presses and marks only the layers that react', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  const row = page.getByTestId('sound-row');
  await expect(row).toBeVisible();
  expect((await row.locator('.ptn-flow-row').boundingBox())!.height).toBeLessThanOrEqual(32);
  await expect(page.getByTestId('sound-off')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sound-pulse')).toHaveAttribute('aria-label', 'Pulse. Bass pushes the light out from the middle.');
  await expect(page.getByTestId('sound-mark')).toHaveCount(0);

  await page.getByTestId('sound-pulse').click();
  await expect(page.getByTestId('sound-pulse')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sound-off')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await swatchRecord(page, 'warm-white'))?.react).toBe('pulse');
  // The layer's chip and the swatch chip carry the mark; the other layer does not.
  await expect(page.getByTestId('layer-effect-l1').getByTestId('sound-mark')).toHaveCount(1);
  await expect(page.getByTestId('layer-effect-l2').getByTestId('sound-mark')).toHaveCount(0);
  await expect(page.getByTestId('pattern-swatch-warm-white').getByTestId('sound-mark')).toHaveCount(1);
  expect(await swatchRecord(page, 'gradient')).toBeUndefined();

  await page.getByTestId('sound-off').click();
  await expect.poll(async () => (await swatchRecord(page, 'warm-white'))).toBeUndefined();
  await expect(page.getByTestId('sound-mark')).toHaveCount(0);
});

test('Sound: Test sound cycles Beat, Music, Room, Off and the meter follows it', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('adjust-open-sound').click();
  const test_ = page.getByTestId('sound-test');
  await expect(test_).toHaveAttribute('data-test-kind', 'off');
  await expect(page.getByTestId('sound-meter')).toHaveCount(0);
  for (const kind of ['beat', 'music', 'room']) {
    await test_.click();
    await expect(test_).toHaveAttribute('data-test-kind', kind);
    await expect(test_).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('sound-meter')).toBeVisible();
  }
  await test_.click();
  await expect(test_).toHaveAttribute('data-test-kind', 'off');
  await expect(page.getByTestId('sound-meter')).toHaveCount(0);
  // The microphone and the test sound exclude each other: with no microphone the
  // engine answers with one plain sentence.
  await test_.click();
  await page.evaluate(() => { Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) }, configurable: true }); });
  await page.getByTestId('sound-listen').click();
  await expect(page.getByTestId('sound-error')).toContainText('microphone');
  await expect(test_).toHaveAttribute('data-test-kind', 'off');
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('aria-pressed', 'false');
});

test('Sound: Swatch options shows the three links and editing one turns the row to Custom', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('sound-pulse').click();
  await page.getByTestId('pattern-swatch-warm-white').dblclick();
  const dialog = page.getByTestId('swatch-options-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('sound-link-bass')).toBeVisible();
  await expect(dialog.getByTestId('sound-link-mid')).toBeVisible();
  await expect(dialog.getByTestId('sound-link-high')).toBeVisible();
  await expect(dialog.getByTestId('sound-to-bass-glow')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByTestId('sound-pulse')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByTestId('sound-custom')).toHaveCount(0);

  await dialog.getByTestId('sound-to-mid-colour').click();
  await expect(dialog.getByTestId('sound-custom')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByTestId('sound-pulse')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await swatchRecord(page, 'warm-white'))?.react?.mid?.to).toBe('colour');
  expect((await swatchRecord(page, 'warm-white')).react.bass).toEqual({ to: 'glow', amount: 100 });
  await dialog.getByTestId('sound-response-slow').click();
  await expect.poll(async () => (await swatchRecord(page, 'warm-white'))?.react?.slow).toBe(true);
  await dialog.getByTestId('sound-quiet').fill('30');
  await expect.poll(async () => (await swatchRecord(page, 'warm-white'))?.react?.quiet).toBe(30);
  // A ready-made choice puts the row back to one of the six.
  await dialog.getByTestId('sound-sparkle').click();
  await expect(dialog.getByTestId('sound-custom')).toHaveCount(0);
  await expect.poll(async () => (await swatchRecord(page, 'warm-white'))?.react).toBe('sparkle');
});

test('Sound: with the Beat test sound the beat pushes light out from the middle and a plain layer holds still', async ({ page }) => {
  await openFence(page);
  await page.getByTitle('Turn the light preview on or off').click();
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('sound-pulse').click();
  await expect.poll(async () => (await brightness(page, 'strip-1')).every(value => value >= 0)).toBe(true);
  // Silent: the reaction rests and the pattern plays as it would without one.
  const restingReact = mean(await brightness(page, 'strip-1'));
  await page.getByTestId('adjust-open-sound').click();
  await page.getByTestId('sound-test').click();
  await expect(page.getByTestId('sound-test')).toHaveAttribute('data-test-kind', 'beat');
  // The reaction fades in over about a second and a half; read after that.
  await page.waitForTimeout(2000);
  // Bar 4 is nearest the middle of the piece, Bar 1 is at its edge.
  const reacting: number[] = [];
  const edge: number[] = [];
  const plain: number[] = [];
  const start = Date.now();
  while (Date.now() - start < 3500) {
    reacting.push(mean(await brightness(page, 'strip-4')));
    edge.push(mean(await brightness(page, 'strip-1')));
    plain.push(mean(await brightness(page, 'strip-5')));
    await page.waitForTimeout(60);
  }
  // How far brightness swings, as a ratio of its dimmest reading.
  const swing = (values: number[]) => Math.max(...values) / Math.max(1, Math.min(...values));
  expect(restingReact).toBeGreaterThan(0);
  expect(swing(reacting)).toBeGreaterThan(1.6);
  // The light reaches the edge only for a moment of each beat.
  expect(mean(reacting)).toBeGreaterThan(mean(edge) * 1.3);
  expect(swing(plain)).toBeLessThan(1.05);
});
