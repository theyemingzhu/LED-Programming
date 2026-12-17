import { test, expect } from '@playwright/test';

// The Reflect tool (O): click a point, drag to set a mirror line, then choose what it does.
// Flip it moves the drawing; a twin adds no LEDs; a new strip is real. Each choice is one undo step.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const layout = async (page: any) => (await saved(page)).layout;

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
    for (let i = 0; i < 4; i += 1) {
      const x = 90 + i * 65;
      const pixels = Array.from({ length: 20 }, (_, led) => ({ x, y: 50 + led * 15, index: 0 }));
      strips.push({ ...template, id: `strip-${i + 1}`, name: `Bar ${i + 1}`, pathData: `M ${x} 50 L ${x} 335`, svgLength: 285, pixelCount: 20, pixels });
      runs.push({ id: `run-strip-${i + 1}`, type: 'strip', verified: false, source: { stripId: `strip-${i + 1}`, from: 0, to: 19 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
    }
    project.layout.strips = strips;
    project.layout.wiring = { ...project.layout.wiring, runs, outputs: [
      { id: 'out1', name: 'Output 1', pin: 16, runIds: runs.map(run => run.id) },
    ] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
}

const centreOf = async (locator: any) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// Select Bar 1, take the Reflect tool with O, and click (no drag) well to its right: a vertical line there.
async function reflectBar1(page: any, choice?: string) {
  const bar = await centreOf(page.locator('[data-strip-path="strip-1"]'));
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await page.keyboard.press('o');
  await expect(page.getByTestId('layout-tool-reflect')).toHaveAttribute('aria-pressed', 'true');
  const at = { x: bar.x + 120, y: bar.y };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByTestId('reflect-popover')).toBeVisible();
  await expect(page.getByTestId('reflect-line')).toHaveAttribute('data-angle', '90');
  if (choice) await page.getByTestId(choice).click();
  return at;
}

const undo = async (page: any) => { await page.keyboard.press('Control+z'); };

test('the popover offers the three choices in plain words, and Escape cancels', async ({ page }) => {
  await openFence(page);
  await reflectBar1(page);
  const pop = page.getByTestId('reflect-popover');
  await expect(pop.getByTestId('reflect-flip')).toContainText('Flip it');
  await expect(pop.getByTestId('reflect-twin')).toContainText('Add a twin on the same output');
  await expect(pop.getByTestId('reflect-new')).toContainText('Add a new strip');
  await expect(pop.getByTestId('reflect-new')).toContainText('To make it reflect the first one, put both in a Kaleidoscope.');
  expect(await pop.innerText()).not.toContain('\u2014');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('reflect-popover')).toHaveCount(0);
  expect((await layout(page)).strips).toHaveLength(4);
});

test('Shift snaps the mirror line to 0, 45 and 90 degrees', async ({ page }) => {
  await openFence(page);
  const bar = await centreOf(page.locator('[data-strip-path="strip-1"]'));
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await page.keyboard.press('o');
  await page.mouse.move(bar.x + 120, bar.y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(bar.x + 220, bar.y + 90, { steps: 6 });
  await expect(page.getByTestId('reflect-line')).toHaveAttribute('data-angle', '45');
  await page.mouse.move(bar.x + 220, bar.y + 4, { steps: 6 });
  await expect(page.getByTestId('reflect-line')).toHaveAttribute('data-angle', '0');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(page.getByTestId('reflect-popover')).toBeVisible();
});

test('Flip it moves the strip to its mirrored place: same strips, same LED order, one undo', async ({ page }) => {
  await openFence(page);
  const before = await layout(page);
  await reflectBar1(page, 'reflect-flip');
  await expect.poll(async () => (await layout(page)).strips[0].pixels[0].x).not.toBe(before.strips[0].pixels[0].x);
  const after = await layout(page);
  expect(after.strips).toHaveLength(4);
  expect(after.strips[0].pixelCount).toBe(20);
  // Mirrored about a vertical line: x changes, y and LED order do not.
  after.strips[0].pixels.forEach((px: any, i: number) => {
    expect(px.y).toBeCloseTo(before.strips[0].pixels[i].y, 3);
    expect(px.x).toBeGreaterThan(before.strips[0].pixels[0].x);
  });
  expect(after.wiring.runs).toHaveLength(4);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips[0].pixels[0].x).toBe(before.strips[0].pixels[0].x);
});

test('a twin adds no LEDs and no wiring, and says so; undo removes it', async ({ page }) => {
  await openFence(page);
  await reflectBar1(page, 'reflect-twin');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
  const made = (await layout(page)).strips[1];
  expect(made.twinOf).toBe('strip-1');
  expect(made.pixelCount).toBe(20);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
  const runs = (await layout(page)).wiring.runs;
  expect(runs).toHaveLength(4);
  expect(runs.some((run: any) => run.source.stripId === made.id)).toBe(false);
  // Selected, so Advanced describes it.
  await expect(page.getByTestId('sadv-twin-info')).toContainText('Twin of Bar 1, same output. Adds no LEDs.');
  await expect(page.locator(`[data-strip-identity="${made.id}"]`)).toHaveAttribute('stroke-dasharray', /.+/);
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips.length).toBe(4);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
});

test('Make it a real strip wires it like a new strip, in one undo step', async ({ page }) => {
  await openFence(page);
  await reflectBar1(page, 'reflect-twin');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
  await expect(page.getByTestId('sadv-make-real')).toBeVisible();
  await page.getByTestId('sadv-make-real').click();
  await expect.poll(async () => (await layout(page)).strips[1].twinOf).toBeUndefined();
  await expect(page.getByTestId('layer-total-leds')).toHaveText('100');
  expect((await layout(page)).wiring.runs).toHaveLength(5);
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips[1].twinOf).toBe('strip-1');
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
  expect((await layout(page)).wiring.runs).toHaveLength(4);
});

test('Add a new strip adds real LEDs and a run; one undo takes it back', async ({ page }) => {
  await openFence(page);
  await reflectBar1(page, 'reflect-new');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
  const made = (await layout(page)).strips[1];
  expect(made.twinOf).toBeUndefined();
  expect(made.pixelCount).toBe(20);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('100');
  expect((await layout(page)).wiring.runs).toHaveLength(5);
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips.length).toBe(4);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
});

test('deleting the source deletes its twin, and the note names it', async ({ page }) => {
  await openFence(page);
  await reflectBar1(page, 'reflect-twin');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
  await page.keyboard.press('v');
  await page.locator('[data-strip-path="strip-1"]').click({ force: true });
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(3);
  await expect(page.getByTestId('canvas-note')).toContainText('Bar 1 twin');
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
});
