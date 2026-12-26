import { test, expect } from '@playwright/test';

// Two strips on one output light the same, but only one is drawn. A double-click on it shows the
// other one, mirrored over the middle of the piece. Drawn like the Tree: branches on both sides,
// a trunk in the middle, and an outline on the right only.
const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const layout = async (page: any) => (await saved(page)).layout;

const curve = (n: number, at: (t: number) => number[]) => Array.from({ length: n }, (_, i) => at(i / (n - 1)));
const right: any = {
  outline: curve(155, t => [405 + 235 * Math.sin(Math.PI * t) * (0.8 + 0.2 * Math.cos(9 * t)), 30 + 440 * t]),
  high: curve(32, t => [425 + 110 * t, 200 - 90 * t + 12 * Math.sin(7 * t)]),
  mid: curve(28, t => [430 + 150 * t, 250 - 40 * t + 10 * Math.sin(8 * t)]),
  low: curve(26, t => [425 + 140 * t, 330 - 30 * t + 12 * Math.sin(9 * t)]),
};
const mirrored = (points: number[][]) => points.map(([x, y]) => [800 - x, y]);
const parts: any[] = [
  ['Outline', 16, right.outline], ['High right', 15, right.high], ['Mid right', 15, right.mid], ['Low right', 15, right.low],
  ['Trunk', 17, curve(145, t => [400, 30 + 440 * t])],
  ['High left', 18, mirrored(right.high)], ['Mid left', 18, mirrored(right.mid)], ['Low left', 18, mirrored(right.low)],
];

async function openTree(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(1);
  await page.evaluate((list: any[]) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const template = project.layout.strips[0];
    const runs: any[] = []; const outputs: any[] = [];
    project.layout.strips = list.map(([name, pin, points], i) => {
      const id = `strip-${i + 1}`;
      const run = { id: `run-${id}`, type: 'strip', verified: false, source: { stripId: id, from: 0, to: points.length - 1 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null };
      runs.push(run);
      let output = outputs.find(item => item.pin === pin);
      if (!output) outputs.push(output = { id: `out${pin}`, name: `Output ${pin}`, pin, runIds: [] });
      output.runIds.push(run.id);
      return { ...template, id, name, x: 0, y: 0, pixelCount: points.length, svgLength: 500,
        pathData: points.map(([x, y]: number[], n: number) => `${n ? 'L' : 'M'} ${x.toFixed(2)} ${y.toFixed(2)}`).join(' '),
        pixels: points.map(([x, y]: number[]) => ({ x, y, index: 0 })) };
    });
    project.layout.wiring = { ...project.layout.wiring, runs, outputs };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  }, parts);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.locator('[data-strip-path="strip-1"]')).toBeVisible();
}

// A real double-click on a light of the strip, where a person would press.
async function doubleClickLed(page: any, id: string, led: number) {
  const at = await page.evaluate(({ id, led }: any) => {
    const strip = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout.strips.find((item: any) => item.id === id);
    const path: any = document.querySelector(`[data-strip-path="${id}"]`);
    const point = new DOMPoint(strip.pixels[led].x, strip.pixels[led].y).matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y };
  }, { id, led });
  await page.mouse.dblclick(at.x, at.y);
}

test('double-click a strip shows the same light on the other side, and takes it away again', async ({ page }) => {
  await openTree(page);
  const before = await layout(page);
  const total = await page.getByTestId('layer-total-leds').innerText();
  await doubleClickLed(page, 'strip-1', 90);
  const pop = page.getByTestId('strip-popover');
  await expect(pop).toBeVisible();
  await expect(page.getByTestId('reflect-line')).toHaveAttribute('data-angle', '90');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/1-box.png` });
  await page.getByTestId('strip-pop-across').click();
  await expect(pop).toHaveCount(0);
  await expect.poll(async () => (await layout(page)).strips.length).toBe(before.strips.length + 1);
  const after = await layout(page);
  const [source, twin] = after.strips;
  expect(twin.twinOf).toBe('strip-1');
  // The middle is the trunk, and LED for LED it is the same strip.
  twin.pixels.forEach((pixel: any, i: number) => {
    expect(pixel.x).toBeCloseTo(800 - source.pixels[i].x, 1);
    expect(pixel.y).toBeCloseTo(source.pixels[i].y, 1);
  });
  // Nothing for the card: same wiring, same count of lights.
  expect(after.wiring.runs).toEqual(before.wiring.runs);
  expect(after.wiring.outputs).toEqual(before.wiring.outputs);
  await expect(page.getByTestId('layer-total-leds')).toHaveText(total);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-both.png` });

  // A double-click on the drawn copy talks about the strip it copies.
  await doubleClickLed(page, twin.id, 90);
  await page.getByTestId('strip-pop-off').click();
  await expect.poll(async () => (await layout(page)).strips.length).toBe(before.strips.length);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(before.strips.length + 1);
});

test('the strip settings hold the same choice, and Escape or a press outside closes the box', async ({ page }) => {
  await openTree(page);
  await doubleClickLed(page, 'strip-1', 90);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('strip-popover')).toHaveCount(0);
  await doubleClickLed(page, 'strip-1', 90);
  await page.getByTestId('strip-pop-settings').click();
  const choice = page.getByTestId('sadv-other-side-select');
  await expect(choice).toBeVisible();
  await expect(choice).toHaveValue('off');
  await choice.selectOption('across');
  await expect(choice).toHaveValue('across');
  await expect.poll(async () => (await layout(page)).strips[1].twinOf).toBe('strip-1');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/3-settings.png` });
  await choice.selectOption('off');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(parts.length);
});

test('the trunk lies on the middle line, so it has no left or right copy', async ({ page }) => {
  await openTree(page);
  await doubleClickLed(page, 'strip-5', 60);
  await expect(page.getByTestId('strip-pop-across')).toBeDisabled();
  await expect(page.getByTestId('strip-pop-across')).toContainText('lies on the middle line');
});

test('the other side also lights on Patterns, and the card gets nothing extra', async ({ page }) => {
  await openTree(page);
  await doubleClickLed(page, 'strip-1', 90);
  await page.getByTestId('strip-pop-across').click();
  await expect.poll(async () => (await layout(page)).strips.length).toBe(parts.length + 1);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('[data-preview-view-box]').first();
  await expect(stage).toBeVisible();
  const total = parts.reduce((sum, [, , points]) => sum + points.length, 0);
  await expect(stage).toHaveAttribute('data-preview-led-count', String(total));
  // Only the twin reaches the far left, so light there is the twin's.
  const lit = () => stage.locator('canvas').first().evaluate((canvas: any) => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    const [vx, , vw, vh] = canvas.closest('[data-preview-view-box]').dataset.previewViewBox.split(' ').map(Number);
    const scale = Math.min(width / vw, height / vh);
    const at = (x: number) => (width - vw * scale) / 2 + (x - vx) * scale;
    const bright = (from: number, to: number) => {
      let best = 0;
      for (let y = 0; y < height; y += 1) for (let x = Math.max(0, Math.round(from)); x < Math.min(width, to); x += 1) best = Math.max(best, data[(y * width + x) * 4], data[(y * width + x) * 4 + 1], data[(y * width + x) * 4 + 2]);
      return best;
    };
    return { left: bright(at(160), at(240)), right: bright(at(560), at(640)) };
  });
  await expect.poll(async () => { const { left, right } = await lit(); return left > 120 && right > 120; }).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/4-patterns.png` });
});
