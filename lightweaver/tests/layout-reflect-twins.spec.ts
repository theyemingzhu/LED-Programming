import { test, expect } from '@playwright/test';

// Reflect as a new strip lands right after its source (output, wiring order, layer). A twin has its own
// row under its source in Layers: select, rename, remove, or make it a strip of its own.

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

const rowOrder = (page: any) => page.locator('[data-testid^="layer-strip-"], [data-testid^="layer-twin-"]:not([data-testid^="layer-twin-note"])')
  .evaluateAll((nodes: any[]) => nodes.map(node => node.getAttribute('data-testid')));
const wireOrder = async (page: any) => {
  const wiring = (await layout(page)).wiring;
  const byId: any = Object.fromEntries(wiring.runs.map((run: any) => [run.id, run.source?.stripId]));
  return wiring.outputs.map((output: any) => output.runIds.map((id: string) => byId[id]));
};

test('a reflected new strip sits right after its source in Layers and in wiring, and undo restores', async ({ page }) => {
  await openFence(page);
  const before = await wireOrder(page);
  const rowsBefore = await rowOrder(page);
  await reflectBar1(page, 'reflect-new');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
  const made = (await layout(page)).strips[1];
  expect(made.name).toBe('Bar 1 reflected');
  const wired = await wireOrder(page);
  expect(wired[0]).toEqual(['strip-1', made.id, 'strip-2', 'strip-3', 'strip-4']);
  const rows = await rowOrder(page);
  expect(rows.indexOf(`layer-strip-${made.id}`)).toBe(rows.indexOf('layer-strip-strip-1') + 1);
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips.length).toBe(4);
  expect(await wireOrder(page)).toEqual(before);
  expect(await rowOrder(page)).toEqual(rowsBefore);
});

test('a twin has its own row under its source; select, rename, remove, make it its own', async ({ page }) => {
  await openFence(page);
  await reflectBar1(page, 'reflect-twin');
  await expect.poll(async () => (await layout(page)).strips.length).toBe(5);
  const twin = (await layout(page)).strips[1];
  const row = page.getByTestId(`layer-twin-${twin.id}`);
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('title', 'Twin of Bar 1: same output, wired in parallel, adds no LEDs');
  await expect(page.getByTestId(`layer-twin-note-${twin.id}`)).toHaveText('parallel');
  const rows = await rowOrder(page);
  expect(rows.indexOf(`layer-twin-${twin.id}`)).toBe(rows.indexOf('layer-strip-strip-1') + 1);

  // Selecting the row selects the twin.
  await page.getByTestId('layer-strip-strip-2').click();
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('sadv-twin-info')).toBeVisible();

  // Rename.
  await row.locator('.lyr-name').dblclick();
  const field = row.locator('input');
  await field.fill('Mirror bar');
  await field.press('Enter');
  await expect.poll(async () => (await layout(page)).strips[1].name).toBe('Mirror bar');

  // Make it a strip of its own: right after the source, with its own LEDs, row becomes a normal one.
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Make it a strip of its own' }).click();
  await expect.poll(async () => (await layout(page)).strips[1].twinOf).toBeUndefined();
  expect((await wireOrder(page))[0]).toEqual(['strip-1', twin.id, 'strip-2', 'strip-3', 'strip-4']);
  await expect(page.getByTestId(`layer-twin-${twin.id}`)).toHaveCount(0);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('100');
  await undo(page);
  await expect.poll(async () => (await layout(page)).strips[1].twinOf).toBe('strip-1');

  // Remove twin.
  await page.getByTestId(`layer-twin-${twin.id}`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove twin' }).click();
  await expect.poll(async () => (await layout(page)).strips.length).toBe(4);
  await expect(page.getByTestId(`layer-twin-${twin.id}`)).toHaveCount(0);
  await expect(page.getByTestId('layer-total-leds')).toHaveText('80');
});
