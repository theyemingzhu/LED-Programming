import { test, expect, type Page } from '@playwright/test';
import { fitAll, zoomIn, zoomOut } from './harness/canvasView';

// The selection is drawn in full only while the pointer is over the canvas (a side panel or the top bar is not).
const overCanvas = (page: any) => page.getByTestId('layout-stage').hover({ position: { x: 40, y: 200 } });

async function createTwoLineStrips(page: any) {
  await page.goto('/#screen=layout');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('layout-add-strip').click();
  await page.getByTestId('layout-add-strip-chooser').getByRole('button', { name: 'Line', exact: true }).click();
  await page.locator('.la-strip-row').first().click({ position: { x: 8, y: 8 } });
  await overCanvas(page);
}

async function screenSize(locator: any, property: string) {
  return locator.evaluate((node: SVGGraphicsElement, property: string) => {
    const ctm = node.getScreenCTM()!;
    return parseFloat(getComputedStyle(node).getPropertyValue(property)) * Math.hypot(ctm.a, ctm.b);
  }, property);
}

test('selected identity stays compact and its overlays leave the strip grabbable at fit and zoomed out', async ({ page }) => {
  await createTwoLineStrips(page);
  const id = await page.locator('.la-strip-item').first().getAttribute('data-strip-id');
  const hit = page.locator(`[data-strip-path="${id}"]`);
  const edge = page.locator('.lw-selected-sleeve-edge');
  const inside = page.locator('.lw-selected-sleeve-inside');
  const label = page.getByTestId(`strip-callout-${id}`);
  await expect(label).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('selected-strip-badge')).toHaveCount(0);
  await expect(edge).toHaveAttribute('d', (await hit.getAttribute('d'))!);
  for (const overlay of [edge, inside]) await expect(overlay).toHaveCSS('pointer-events', 'none');
  await expect(label).toHaveCSS('pointer-events', 'all');
  await expect(hit).toHaveCSS('cursor', 'grab');
  for (const zoomedOut of [false, true]) {
    if (zoomedOut) for (let i = 0; i < 8; i++) await zoomOut(page);
    await overCanvas(page);
    // The gold edge is 1.25 screen pixels on each side of the inside, at any zoom.
    expect(await screenSize(edge, 'stroke-width') - await screenSize(inside, 'stroke-width')).toBeCloseTo(2.5, 1);
    expect(await screenSize(inside, 'stroke-width')).toBeGreaterThan(10);
    expect(await screenSize(label.locator('text').first(), 'font-size')).toBeCloseTo(11, 1);
  }
  await fitAll(page);
  await overCanvas(page);
  const box = await hit.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await expect(hit).toHaveCSS('cursor', 'grabbing');
  await expect(label).toBeVisible();
  await page.mouse.up();
  await expect(label).toBeVisible();
});

const longStripName = 'Atrium north wall illuminated contour installation segment alpha';

async function nameSelectedStrip(page: Page, name: string) {
  const firstRow = page.locator('.la-strip-row').first();
  await firstRow.locator('.layer-name').dblclick();
  const nameInput = firstRow.locator('input').first();
  await nameInput.fill(name);
  await nameInput.press('Enter');
  await overCanvas(page);
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`a long custom strip name has one bounded label with its full accessible identity on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await createTwoLineStrips(page);
    const id = await page.locator('.la-strip-item').first().getAttribute('data-strip-id');
    await nameSelectedStrip(page, longStripName);
    const label = page.getByTestId(`strip-callout-${id}`);
    const chip = label.getByTestId(`strip-chip-${id}`);
    await expect(chip).toHaveCount(1);
    await expect(chip).toBeInViewport();
    await expect(label).toHaveAttribute('aria-label', `${longStripName} · 44 LEDs`);
    await expect(label.locator('title')).toHaveText(`${longStripName} · 44 LEDs`);
    await expect(chip.locator('text')).toContainText('…');
    const box = await chip.locator('rect').boundingBox();
    expect(box!.width).toBeLessThanOrEqual(150);
    await expect(page.locator('.lw-strip-callout line')).toHaveCount(0);
    await expect(page.locator('.lw-strip-callout:not([data-selected]) .lw-strip-chip')).toHaveCount(0);
    await expect(chip).toHaveCSS('pointer-events', 'none');
    if (viewport.name === 'desktop') {
      const svg = page.locator('.lw-viewport svg');
      const viewBox = await svg.getAttribute('viewBox');
      const canvas = (await svg.boundingBox())!;
      const startX = canvas.x + 30;
      const startY = canvas.y + 50;
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.mouse.move(startX, startY);
      await page.keyboard.down('Space');
      await page.mouse.down();
      await page.mouse.move(startX + 100, startY, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up('Space');
      await expect(svg).not.toHaveAttribute('viewBox', viewBox!);
      await page.locator('.la-strip-row .layer-name').first().click();
      await overCanvas(page);
      await expect(svg).not.toHaveAttribute('viewBox', viewBox!);
      await expect(label).toHaveAttribute('data-selected', 'true');
      await expect(chip).toBeInViewport();
    }
  });
}

async function zoomToTerminal(page: any, controlTitle: string) {
  const svg = page.locator('.lw-viewport svg');
  // Traverse the middle of the range using Studio's keyboard zoom. Finish
  // with the menu and prove an extra click at the clamp changes nothing.
  // Reopening the menu more than 120 times made this a test of pointer speed.
  const inward = controlTitle === 'Zoom in';
  for (let index = 0; index < 31; index += 1) {
    await page.keyboard.press(inward ? 'Control+=' : 'Control+-');
  }
  const width = async () => Number((await svg.getAttribute('viewBox'))?.split(/\s+/)[2]);
  if (inward) await expect.poll(width).toBeLessThan(640 / 1e4);
  else await expect.poll(width).toBeGreaterThan(640 / 1e-4);
  for (let index = 0; index < 49; index += 1) {
    const previousViewBox = await svg.getAttribute('viewBox');
    await (controlTitle === 'Zoom in' ? zoomIn(page) : zoomOut(page));
    await overCanvas(page);
    try {
      await expect.poll(() => svg.getAttribute('viewBox'), {
        timeout: 1000,
        intervals: [50, 100, 200],
      }).not.toBe(previousViewBox);
    } catch {
      // A clamp is terminal only after the post-click value is confirmed
      // unchanged, rather than treating a render race as the minimum zoom.
      await expect.poll(() => svg.getAttribute('viewBox'), {
        timeout: 500,
        intervals: [50, 100, 200],
      }).toBe(previousViewBox);
      return previousViewBox;
    }
  }
  const lastViewBox = await svg.getAttribute('viewBox');
  const zoomPercentage = await page.getByTestId('layout-canvas-zoom').textContent();
  throw new Error(`${controlTitle} did not reach its terminal clamp within 80 steps (zoom ${zoomPercentage}, viewBox ${lastViewBox}).`);
}

async function fitSelectionView(page: any) {
  const svg = page.locator('.lw-viewport svg');
  for (let index = 0; index < 10; index += 1) {
    const previousViewBox = await svg.getAttribute('viewBox');
    await fitAll(page);
    await overCanvas(page);
    try {
      await expect.poll(() => svg.getAttribute('viewBox'), {
        timeout: 1000,
        intervals: [50, 100, 200],
      }).not.toBe(previousViewBox);
    } catch {
      await expect.poll(() => svg.getAttribute('viewBox')).toBe(previousViewBox);
      return previousViewBox;
    }
  }
  return svg.getAttribute('viewBox');
}


test('selected annotation and selection strokes remain screen-sized at both numerical zoom limits', async ({ page }) => {
  test.setTimeout(60_000);
  await createTwoLineStrips(page);
  const label = page.locator('.lw-strip-callout[data-selected="true"]');
  const edge = page.locator('.lw-selected-sleeve-edge');
  const inside = page.locator('.lw-selected-sleeve-inside');
  const chip = label.locator('rect');
  const originalName = (await page.locator('.la-strip-row .layer-name').first().innerText()).trim();
  const paintedWidth = async () => await screenSize(chip, 'width') + await screenSize(chip, 'stroke-width');
  const compactFitWidth = await paintedWidth();
  expect(compactFitWidth).toBeLessThan(100);
  await nameSelectedStrip(page, longStripName);
  const fitWidth = await paintedWidth();
  const minimum = await zoomToTerminal(page, 'Zoom out');
  expect(Number(minimum?.split(/\s+/)[2])).toBeGreaterThanOrEqual(640 / 1e-6);
  for (const control of [null, 'Zoom in']) {
    if (control) {
      await fitSelectionView(page);
      const maximum = await zoomToTerminal(page, control);
      expect(Number(maximum?.split(/\s+/)[2])).toBeLessThanOrEqual(640 / 1e6 * 1.001);
    }
    await expect(label).toBeVisible();
    // The gold edge is 1.25 screen pixels on each side of the inside, at any zoom.
    expect(await screenSize(edge, 'stroke-width') - await screenSize(inside, 'stroke-width')).toBeCloseTo(2.5, 1);
    expect(await screenSize(inside, 'stroke-width')).toBeGreaterThan(10);
    expect(await screenSize(label.locator('text').first(), 'font-size')).toBeCloseTo(11, 1);
    const box = await label.locator('rect').boundingBox();
    expect(box!.width).toBeGreaterThan(100);
    // The chip is 148 units wide at the screen scale (checked exactly by
    // paintedWidth below). The browser measures boxes in 32-bit floats, so at
    // the deepest zoom its answer snaps to the float grid of the view's own
    // coordinates: one grid step there is tens of screen pixels. Allow one step.
    const floatStepPx = await page.evaluate(() => {
      const svg = document.querySelector('.lw-viewport svg') as SVGSVGElement;
      const [x, , w] = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      const reach = Math.max(Math.abs(x), Math.abs(x + w), Number.MIN_VALUE);
      return 2 ** (Math.floor(Math.log2(reach)) - 23) / (w / svg.clientWidth);
    });
    expect(box!.width).toBeLessThanOrEqual(152 + floatStepPx);
    expect(await paintedWidth()).toBeCloseTo(fitWidth, 1);
    await nameSelectedStrip(page, originalName);
    expect(await paintedWidth()).toBeCloseTo(compactFitWidth, 1);
    await nameSelectedStrip(page, longStripName);
    for (const overlay of [edge, inside]) await expect(overlay).toHaveCSS('pointer-events', 'none');
    await expect(label).toHaveCSS('pointer-events', 'all');
  }
});

test('Layout stops filtering the full sheet at deep zoom and restores its shadow at fit', async ({ page }) => {
  await createTwoLineStrips(page);
  const sheet = page.getByTestId('layout-artboard').locator('.lw-artboard-sheet');
  const svg = page.locator('.lw-viewport svg');
  const width = async () => Number((await svg.getAttribute('viewBox'))?.split(/\s+/)[2]);
  const startWidth = await width();
  await expect(sheet).toHaveCSS('filter', /drop-shadow/);
  for (let n = 0; n < 12; n += 1) await page.keyboard.press('Control+=');
  await expect.poll(width).toBeLessThan(startWidth / 24);
  await expect(sheet).toHaveCSS('filter', 'none');
  await expect(page.getByTestId('layout-artboard').locator('.lw-artboard-edge')).toBeAttached();
  await fitAll(page);
  await expect(sheet).toHaveCSS('filter', /drop-shadow/);
});
