import { test, expect } from '@playwright/test';

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const outputs = async (page: any) => (await saved(page))?.layout?.wiring?.outputs?.map((output: any) => output.runIds);
const runById = async (page: any, id: string) => (await saved(page))?.layout?.wiring?.runs?.find((run: any) => run.id === id);

// Eight vertical bars in two outputs (the fixture of layout-feel.spec.ts).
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
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
}

// Where a point of the drawing sits on the screen, once the camera has stopped fitting the piece.
const screenPoint = async (page: any, drawnX: number, drawnY: number) => {
  const x = drawnX; const y = drawnY;
  const read = () => page.evaluate(({ x, y }: { x: number; y: number }) => {
    const svg = document.querySelector('[data-testid="layout-stage"] .lw-viewport > svg') as SVGSVGElement;
    const point = svg.createSVGPoint(); point.x = x; point.y = y;
    const out = point.matrixTransform(svg.getScreenCTM()!);
    return { x: Math.round(out.x), y: Math.round(out.y) };
  }, { x, y });
  let last = await read();
  for (let i = 0; i < 20; i += 1) {
    await page.waitForTimeout(150);
    const next = await read();
    if (next.x === last.x && next.y === last.y) return next;
    last = next;
  }
  return last;
};

test('the tool strip shows wiring tools in Wiring and drawing tools in Arrange', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layout-tool-direct')).toBeVisible();
  await expect(page.getByTestId('wire-tool-wire')).toHaveCount(0);
  await page.getByTestId('mode-wiring').click();
  for (const id of ['select', 'wire', 'reverse', 'scissors', 'join', 'find', 'test', 'behind', 'colour', 'export']) {
    const button = page.getByTestId(`wire-tool-${id}`);
    await expect(button).toBeVisible();
    // A toolkit: the tooltip is the tool's name and nothing more.
    expect((await button.getAttribute('title') || '').length).toBeLessThan(20);
    expect(((await button.innerText()) || '').trim()).toBe('');
  }
  await expect(page.getByTestId('layout-tool-direct')).toHaveCount(0);
  await page.getByTestId('wire-tool-wire').click();
  await expect(page.getByTestId('canvas-status-hint')).toHaveText("Drag from a strip's end to the next strip");
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layout-tool-direct')).toBeVisible();
  await expect(page.getByTestId('wire-tool-wire')).toHaveCount(0);
});

test('dragging a jumper puts a strip next on the wire and makes the dropped end LED 1', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('mode-wiring').click();
  await page.getByTestId('wire-tool-wire').click();
  expect(await outputs(page)).toEqual([
    ['run-strip-1', 'run-strip-2', 'run-strip-3', 'run-strip-4'],
    ['run-strip-5', 'run-strip-6', 'run-strip-7', 'run-strip-8'],
  ]);
  // From the far end of Bar 1 to the far end of Bar 8 (on the other output).
  const from = await screenPoint(page, 90, 335);
  const to = await screenPoint(page, 90 + 7 * 65 + 40, 335);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await expect(page.locator('.wb-drag')).toHaveCount(1);
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => outputs(page)).toEqual([
    ['run-strip-1', 'run-strip-8', 'run-strip-2', 'run-strip-3', 'run-strip-4'],
    ['run-strip-5', 'run-strip-6', 'run-strip-7'],
  ]);
  expect((await runById(page, 'run-strip-8')).physicalDirection).toBe('source-reverse');
  // The sidebar list reads the same record.
  await expect(page.getByTestId('wire-strip-strip-8')).toHaveAttribute('data-wire-pin', '16');
  // One Undo puts the whole change back.
  await page.keyboard.press('Control+z');
  await expect.poll(() => outputs(page)).toEqual([
    ['run-strip-1', 'run-strip-2', 'run-strip-3', 'run-strip-4'],
    ['run-strip-5', 'run-strip-6', 'run-strip-7', 'run-strip-8'],
  ]);
  expect((await runById(page, 'run-strip-8')).physicalDirection).toBe('source-forward');
});

test('Wiring keeps the whole canvas for the drawing, and the View menu hides the wires on it', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-bar')).toHaveCount(0);
  await expect(page.getByTestId('wire-jumper-line')).toHaveCount(6);
  // What the list says on hover: the power of a pin, the plain wire before a strip.
  await expect(page.getByTestId('wire-pin-total-16')).toHaveValue('80');
  await expect(page.getByTestId('wire-pin-total-16')).toHaveAttribute('title', /at full white/);
  await expect(page.getByTestId('wire-range-strip-2')).toHaveAttribute('title', /mm of plain wire/);
  await expect(page.getByTestId('wire-range-strip-1')).not.toHaveAttribute('title', /plain wire/);
  const toggleWires = async () => {
    await page.getByTestId('layout-canvas-zoom').click();
    await page.getByRole('menuitemcheckbox', { name: 'Wires', exact: true }).click();
    await page.keyboard.press('Escape');
  };
  await toggleWires();
  await expect(page.getByTestId('wire-jumper-line')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_wires_v1'))).toBe('off');
  await toggleWires();
  await expect(page.getByTestId('wire-jumper-line')).toHaveCount(6);
});

test('Reverse flips which end is LED 1, and From behind only mirrors the view', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('mode-wiring').click();
  await page.getByTestId('wire-tool-reverse').click();
  const at = await screenPoint(page, 90, 190);
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await runById(page, 'run-strip-1')).physicalDirection).toBe('source-reverse');
  const before = await saved(page);
  await page.getByTestId('wire-tool-behind').click();
  await expect(page.locator('[data-testid="layout-stage"] .lw-viewport > svg')).toHaveCSS('transform', /matrix\(-1/);
  expect(await page.evaluate(() => localStorage.getItem('lw_layout_from_behind_v1'))).toBe('on');
  expect((await saved(page))?.layout?.strips).toEqual(before?.layout?.strips);
});
