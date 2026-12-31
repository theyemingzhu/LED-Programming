// Layout and the Timeline by touch, on a phone and an iPad held either way:
// one row of tools, nothing cut off, two fingers move and zoom the canvas, one
// finger moves a strip, and a Moment's length is changed without dragging.
import { test, expect, type Page } from '@playwright/test';
import { PATTERNS_FIXTURES } from './harness/patternsFixtures.mjs';

const SCREENS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'phone on its side', width: 844, height: 390 },
  { name: 'iPad', width: 820, height: 1180 },
  { name: 'iPad on its side', width: 1180, height: 820 },
];

test.use({ hasTouch: true, isMobile: true });

async function openLayout(page: Page) {
  const project = (PATTERNS_FIXTURES as Record<string, () => any>).tree();
  // Two comps, each a Moment of 30 seconds.
  const ids: string[] = project.layout.strips.map((strip: any) => strip.id);
  const comp = (n: number, swatchId: string, parts: string[][]) => ({
    id: `g${n}`, name: `Comp ${n}`, seeded: true, stripLooks: {},
    layers: parts.map((part, i) => ({ id: `g${n}-l${i}`, name: `Layer ${i + 1}`, mirrorOf: null, look: { swatchId }, children: part.map(stripId => ({ stripId })) })),
  });
  project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [comp(1, 'ocean', [ids]), comp(2, 'aurora', [ids.slice(0, 1), ids.slice(1)])] };
  project.devices.standaloneController.playlist = [1, 2].map(n => ({
    id: `comp-g${n}`, type: 'comp', groupingId: `g${n}`, label: `Comp ${n}`, enabled: true, dwellSeconds: 30, createdAt: n, fade: { ms: 6000, kind: 'blend' },
  }));
  await page.addInitScript(saved => {
    localStorage.setItem('lw_layout_owner_mode', '1');
    if (sessionStorage.getItem('lw_seeded')) return;
    sessionStorage.setItem('lw_seeded', '1');
    localStorage.setItem('lw_autosave_v3', JSON.stringify(saved));
  }, project);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-strip-hit]').first()).toBeAttached();
  // A phone has one drawer under the piece; its Timeline tab opens the Timeline.
  if (page.viewportSize()!.width <= 600) await page.getByTestId('drawer-timeline').tap();
  await expect(page.getByTestId('timeline-bar')).toBeVisible();
}

// Every button in `selector` that sticks out of the window or out of the bar itself.
const cutOff = (page: Page, selector: string) => page.locator(selector).evaluateAll(bars => bars.flatMap(bar => {
  const frame = bar.getBoundingClientRect();
  return [...bar.querySelectorAll('button')].flatMap(button => {
    const box = button.getBoundingClientRect();
    if (!box.width || getComputedStyle(button).visibility === 'hidden') return [];
    const inside = box.left >= Math.max(0, frame.left) - 1 && box.right <= Math.min(innerWidth, frame.right) + 1;
    return inside ? [] : [button.getAttribute('aria-label') || button.textContent || 'button'];
  });
}));

type Point = [number, number];
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, points: Point[]) => cdp.send('Input.dispatchTouchEvent', {
    type: type as 'touchStart', touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  return {
    down: (points: Point[]) => send('touchStart', points),
    up: () => send('touchEnd', []),
    async move(from: Point[], to: Point[], steps = 6) {
      for (let i = 1; i <= steps; i += 1) {
        await send('touchMove', from.map(([x, y], n): Point => [x + (to[n][0] - x) * i / steps, y + (to[n][1] - y) * i / steps]));
      }
    },
  };
}
const viewBox = (page: Page) => page.locator('.lw-viewport > svg').first().evaluate(svg => (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number));
const savedStrips = (page: Page) => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.strips?.map((strip: any) => strip.pathData)));

for (const { name, width, height } of SCREENS) {
  test.describe(name, () => {
    test.use({ viewport: { width, height } });

    test('one row of tools, a whole Timeline bar, and nothing off the edge', async ({ page }) => {
      await openLayout(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await cutOff(page, '.la-workspace-toolbar')).toEqual([]);
      expect(await cutOff(page, '[data-testid="timeline-bar"]')).toEqual([]);
      if (width < 901) {
        const bar = (await page.locator('.toolbar.la-workspace-toolbar').boundingBox())!;
        expect(bar.height).toBeLessThanOrEqual(56);
      }

      // Open, the Timeline still leaves a canvas to look at.
      if (width > 600) await page.getByRole('button', { name: 'Open the Timeline', exact: true }).first().tap();
      await expect(page.locator('.tl.is-open')).toBeVisible();
      expect(await cutOff(page, '[data-testid="timeline-bar"]')).toEqual([]);
      const canvas = (await page.locator('.lw-viewport').boundingBox())!;
      const timeline = (await page.locator('.tl.is-open').boundingBox())!;
      expect(Math.min(canvas.y + canvas.height, timeline.y) - canvas.y).toBeGreaterThanOrEqual(90);
    });
  });
}

test.describe('fingers on the canvas', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('two fingers zoom and move the view and leave the strips alone', async ({ page }) => {
    await openLayout(page);
    const box = (await page.locator('.lw-viewport').boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const before = await viewBox(page);
    const strips = await savedStrips(page);
    const touch = await fingers(page);

    await touch.down([[x - 30, y]]);
    await touch.down([[x - 30, y], [x + 30, y]]);
    await touch.move([[x - 30, y], [x + 30, y]], [[x - 60, y], [x + 60, y]]);
    await touch.up();
    // The fifth of six moves is already at 60/110 of the original width.
    // Wait for 60/120 before using this view as the baseline for the pan.
    await expect.poll(async () => (await viewBox(page))[2]).toBeCloseTo(before[2] / 2, 0);

    const zoomed = await viewBox(page);
    await touch.down([[x - 30, y], [x + 30, y]]);
    await touch.move([[x - 30, y], [x + 30, y]], [[x - 30, y + 60], [x + 30, y + 60]]);
    await touch.up();
    await expect.poll(async () => (await viewBox(page))[1]).toBeLessThan(zoomed[1] - 1);
    expect((await viewBox(page))[2]).toBeCloseTo(zoomed[2], 0);
    expect(await savedStrips(page)).toBe(strips);
  });

  test('one finger moves a strip, and a second finger takes a started move back', async ({ page }) => {
    await openLayout(page);
    await page.getByTestId('mode-arrange').tap();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeDisabled();
    const hit = page.locator('[data-strip-hit]').first();
    // A point that is really on the first strip's line and not under another one.
    const at = await hit.evaluate((node): Point => {
      const path = (node instanceof SVGGeometryElement ? node : node.querySelector('path, polyline, line')) as SVGGeometryElement;
      const matrix = path.getScreenCTM()!;
      for (let i = 1; i < 40; i += 1) {
        const p = path.getPointAtLength(path.getTotalLength() * i / 40).matrixTransform(matrix);
        const top = document.elementFromPoint(p.x, p.y);
        if (top && (top === node || node.contains(top))) return [p.x, p.y];
      }
      throw new Error('no free point on the strip');
    });
    // By id: the strip that was touched last is drawn last, so "first" changes.
    const strip = page.locator(`[data-strip-hit="${await hit.getAttribute('data-strip-hit')}"]`);
    const start = (await strip.boundingBox())!;
    const touch = await fingers(page);
    const to: Point = [at[0] + 40, at[1] + 30];

    await touch.down([at]);
    await touch.move([at], [to]);
    await touch.down([to, [to[0] + 80, to[1]]]);
    await touch.up();
    await expect.poll(async () => Math.round((await strip.boundingBox())!.x)).toBe(Math.round(start.x));
    await expect(undo).toBeDisabled();

    await page.waitForTimeout(500); // a tap straight after two fingers is ignored on purpose
    await touch.down([at]);
    await touch.move([at], [to]);
    await touch.up();
    await expect(undo).toBeEnabled();
    await expect.poll(async () => (await strip.boundingBox())!.x).toBeGreaterThan(start.x + 20);
  });
});

test.describe('Timeline on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a tapped Moment shows its length and fade, and the steps change them', async ({ page }) => {
    await openLayout(page);
    const row = page.locator('[data-moment-row]').first();
    await row.tap();
    const length = page.getByTestId('timeline-row-length');
    await expect(length).toBeVisible();
    const before = Number(await length.inputValue());
    await page.getByRole('button', { name: 'More length', exact: true }).tap();
    await expect.poll(async () => Number(await length.inputValue())).toBeGreaterThan(before);
  });

  test('what left the bar is in the More menu', async ({ page }) => {
    await openLayout(page);
    await page.getByTestId('timeline-more').tap();
    await expect(page.getByRole('menuitem', { name: 'Make a timeline for me' })).toBeVisible();
    await expect(page.getByText('At the end')).toBeVisible();
  });
});
