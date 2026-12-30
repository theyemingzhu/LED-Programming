import { test, expect } from '@playwright/test';
import { fitAll, zoomOut } from './harness/canvasView';

test('unchanged LED targets skip status renders while new colours and pick handlers take effect', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { LedDots } = await import('/src/components/layout/canvas/LedDots.jsx');
    const host = document.createElement('div');
    document.body.append(host);
    const root = (client.createRoot || client.default.createRoot)(host);
    let reads = 0;
    const strip = { id: 'probe', pixels: [{ get x() { reads++; return 10; }, y: 10 }] };
    const leds = [{ r: 255 }];
    const picks: string[] = [];
    // A new parent render allocates callbacks even with both pickers closed.
    const draw = (label: string, props = {}) => new Promise<void>(resolve => {
      const dots = React.createElement(LedDots, {
        strip, leds, lit: true, glowMode: 'dots', scale: 1, vbScale: 1,
        restingColor: () => label,
        onFirstLedPick: () => picks.push(label),
        onKaleidoscopeLedPick: () => picks.push('other'),
        ...props,
      });
      root.render(React.createElement('svg', { ref: (node: SVGSVGElement | null) => { if (node) resolve(); } }, dots));
    });
    try {
      await draw('initial');
      const initial = reads;
      await draw('status');
      const extra = reads - initial;
      const fill = () => host.querySelector('circle')!.getAttribute('fill');
      const firstLedPicker = { stripId: strip.id };
      await draw('first', { firstLedPicker });
      await draw('latest', { firstLedPicker });
      host.querySelector('circle')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await draw('frame', { leds: [{ g: 255 }] });
      const frame = fill();
      await draw('orange', { lit: false });
      return { initial, extra, picks, frame, resting: fill() };
    } finally {
      root.unmount();
      host.remove();
    }
  });
  expect(result.initial).toBeGreaterThan(0);
  expect(result).toMatchObject({ extra: 0, picks: ['latest'], frame: 'rgb(0 255 0)', resting: 'orange' });
});

async function screenRadius(locator: any) {
  return locator.evaluate((node: SVGCircleElement) => {
    const ctm = node.getScreenCTM()!;
    return Number(node.getAttribute('r')) * Math.hypot(ctm.a, ctm.b);
  });
}

test('resting divided strips keep legible LEDs and a subdued selection ribbon at Fit all', async ({ page }) => {
  await page.goto('/#screen=layout');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Create line', exact: true }).click();

  const count = page.locator('.la-strip-detail input[type="number"]').first();
  await count.fill('41');
  await count.blur();
  await page.locator('[data-testid^="divide-toggle-"]').click();
  await page.locator('[data-testid^="divide-sections-"]').fill('4');
  await page.locator('[data-testid^="divide-commit-"]').click();
  await fitAll(page);
  await page.getByTestId('layout-stage').hover({ position: { x: 40, y: 200 } }); // the selection shows in full while the pointer is over the canvas

  const rails = page.locator('[data-strip-identity]');
  await expect(rails).toHaveCount(4);
  expect(new Set(await rails.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).stroke))).size).toBe(4);

  const stripIds = await rails.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-strip-identity')));
  const selectedId = await page.locator('.la-strip-row.sel').locator('xpath=..').getAttribute('data-strip-id');
  const restingId = stripIds.find(id => id !== selectedId);
  const selectedDot = page.getByTestId(`strip-led-${selectedId}-0`).locator('circle').first();
  const restingDot = page.getByTestId(`strip-led-${restingId}-0`).locator('circle').first();
  const expectLegibleDots = async () => {
    expect(await screenRadius(selectedDot)).toBeCloseTo(5.8, 1);
    expect(await screenRadius(restingDot)).toBeCloseTo(5, 1);
  };
  await expectLegibleDots();
  await expect(selectedDot).not.toHaveAttribute('stroke', 'none');
  await expect(restingDot).not.toHaveAttribute('stroke', 'none');
  expect(await selectedDot.evaluate(node => getComputedStyle(node.parentElement!).filter)).toBe('none');

  const zoom = page.getByTestId('layout-canvas-zoom');
  for (let index = 0; index < 20 && Number((await zoom.textContent())?.replace('%', '')) > 17; index += 1) {
    await zoomOut(page);
  }
  expect(Number((await zoom.textContent())?.replace('%', ''))).toBeLessThanOrEqual(17);
  await expectLegibleDots();
  await page.getByTestId('layout-stage').hover({ position: { x: 40, y: 200 } });

  // One frame, around the selected strip only, in its own colour rather than the strip's.
  const frame = page.locator('.lw-selected-sleeve-edge');
  await expect(frame).toHaveCount(1);
  expect(await frame.evaluate(node => getComputedStyle(node).stroke)).not.toBe(await rails.first().getAttribute('stroke'));
});

test('an LED remains easy to select and drag beside its center at 17% zoom', async ({ page }) => {
  await page.goto('/#screen=layout');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: 'Create line', exact: true }).click();
  const count = page.locator('.la-strip-detail input[type="number"]').first();
  await count.fill('41');
  await count.blur();
  await page.locator('[data-testid^="divide-toggle-"]').click();
  await page.locator('[data-testid^="divide-sections-"]').fill('4');
  await page.locator('[data-testid^="divide-commit-"]').click();
  const stripId = await page.locator('.la-strip-item').nth(1).getAttribute('data-strip-id');
  const secondPath = page.locator(`[data-strip-path="${stripId}"]`);
  for (let index = 0; index < 30 && Number((await page.getByTestId('layout-canvas-zoom').textContent())?.replace('%', '')) > 17; index += 1) {
    await zoomOut(page);
  }
  expect(Number((await page.getByTestId('layout-canvas-zoom').textContent())?.replace('%', ''))).toBeLessThanOrEqual(17);
  await page.screenshot({ path: '/tmp/lightweaver-led-targets-17-percent.png', fullPage: true });
  const dot = page.getByTestId(`strip-led-${stripId}-5`).locator('circle').first();
  const point = await dot.evaluate((circle: SVGCircleElement) => {
    const screen = new DOMPoint(Number(circle.getAttribute('cx')), Number(circle.getAttribute('cy')))
      .matrixTransform(circle.getScreenCTM()!);
    return { x: screen.x, y: screen.y };
  });
  const grab = { x: point.x, y: point.y + 8 };
  await page.mouse.click(grab.x, grab.y);
  await expect(page.getByTestId(`strip-callout-${stripId}`)).toHaveAttribute('data-selected', 'true');
  const before = await secondPath.locator('xpath=..').getAttribute('transform');
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 48, grab.y + 26, { steps: 8 });
  await page.mouse.up();
  await expect(secondPath.locator('xpath=..')).not.toHaveAttribute('transform', before!);
});
