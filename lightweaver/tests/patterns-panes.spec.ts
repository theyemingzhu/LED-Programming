import { test, expect, type Page } from '@playwright/test';
import { waitForSavedRings } from './helpers/saved-rings';
import { guardLaunchOptions } from './harness/networkGuard';

// The panels of the Patterns page: the line between two sizes both, a bar carries a panel somewhere else.
const PARTS = { library: '.pm-library-col', piece: '.pl-stage', plays: '.pl-comps', adjust: '.pm-aside' };
const box = async (page: Page, id: keyof typeof PARTS) => (await page.locator(PARTS[id]).boundingBox())!;

async function open(page: Page, viewport = { width: 1440, height: 860 }) {
  await page.route(/^https?:\/\/(lightweaver\.local|192\.168\.4\.1)\//, route => route.abort());
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('lw_layout_owner_mode', '1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await waitForSavedRings(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await expect(page.getByTestId('pane-dock')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('adjust-rows')).toBeVisible();
}

// Use the same space-taking scrollbars as a normal desktop window. The
// default headless switch hides the feedback between the two axes.
test.use({ launchOptions: { ...guardLaunchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('the wood preview stays painted after the dock loses one scrollbar of height', async ({ page }) => {
  await open(page, { width: 1386, height: 1290 });
  const picture = page.getByTestId('pattern-piece-preview').locator('canvas').first();
  const painted = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!
    .getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] > 0;
  await expect.poll(() => picture.evaluate(painted)).toBe(true);
  const overflows = await picture.evaluateHandle((canvas: HTMLCanvasElement) => {
    const scroll = canvas.closest<HTMLElement>('.screen-scroll')!;
    const grid = canvas.closest<HTMLElement>('.pm-grid')!;
    const seen: string[] = [];
    const watch = new ResizeObserver(() => {
      if (scroll.scrollWidth > scroll.clientWidth || scroll.scrollHeight > scroll.clientHeight) {
        seen.push([scroll.clientWidth, scroll.clientHeight, scroll.scrollWidth, scroll.scrollHeight].join('x'));
      }
    });
    watch.observe(grid);
    watch.observe(scroll);
    return { seen, watch };
  });
  // A one-axis change leaves the old pane boxes in place until the next
  // resize delivery. Their overflow must not resize the parent again.
  await page.setViewportSize({ width: 1386, height: 1280 });
  const sizes = await picture.evaluate(async (canvas: HTMLCanvasElement) => {
    const scroll = canvas.closest<HTMLElement>('.screen-scroll')!;
    const frames = new Set<string>();
    for (let frame = 0; frame < 28; frame++) {
      await new Promise(requestAnimationFrame);
      if (frame >= 8) frames.add([scroll.clientWidth, scroll.clientHeight, canvas.width, canvas.height].join('x'));
    }
    return [...frames];
  });
  expect(await overflows.evaluate(({ seen, watch }) => { watch.disconnect(); return seen; })).toEqual([]);
  expect(sizes).toHaveLength(1);
  await expect.poll(() => picture.evaluate(painted)).toBe(true);
});

async function carry(page: Page, handle: string, to: { x: number; y: number }) {
  const at = (await page.locator(handle).boundingBox())!;
  await page.mouse.move(at.x + 60, at.y + 12);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
}

test('carrying What plays to any corner keeps its label inside the dock', async ({ page }) => {
  await open(page);
  const dock = page.getByTestId('pane-dock');
  const label = dock.locator('.pdk-ghost');
  const rect = (await dock.boundingBox())!;
  const left = rect.x + 3, right = rect.x + rect.width - 3;
  const top = rect.y + 4, bottom = rect.y + rect.height - 4;
  const before = await box(page, 'plays');
  await carry(page, '[data-testid="comps-grid-bar"]', { x: right, y: top });
  try {
    await expect(page.getByTestId('pane-drop')).toBeVisible();
    await expect(label).toContainText(/What plays/i);
    for (const [x, y] of [[right, top], [right, bottom], [left, bottom], [left, top]]) {
      await page.mouse.move(x, y, { steps: 3 });
      await expect(label).toBeInViewport({ ratio: 0.99, timeout: 2000 });
      const at = (await label.boundingBox())!;
      expect(at.x + at.width).toBeLessThanOrEqual(rect.x + rect.width);
      expect(at.y + at.height).toBeLessThanOrEqual(rect.y + rect.height);
      expect(at.x).toBeGreaterThanOrEqual(rect.x);
      expect(at.y).toBeGreaterThanOrEqual(rect.y);
    }
  } finally {
    await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  await expect(label).toHaveCount(0);
  expect(await box(page, 'plays')).toEqual(before);
});

test('What plays goes all the way across the bottom, the others sit above it, and it stays so', async ({ page }) => {
  await open(page);
  const before = await box(page, 'plays');
  expect(before.width).toBeLessThan(700);
  await carry(page, '[data-testid="comps-grid-bar"]', { x: 700, y: 812 });
  await expect(page.getByTestId('pane-drop')).toHaveText('All the way across the bottom');
  const promised = (await page.getByTestId('pane-drop').boundingBox())!;
  await page.mouse.up();
  await expect(page.getByTestId('pane-drop')).toHaveCount(0);
  await expect.poll(async () => (await box(page, 'plays')).width).toBeGreaterThan(1350);
  const plays = await box(page, 'plays');
  expect(Math.abs(plays.y - promised.y)).toBeLessThan(2);
  for (const id of ['library', 'piece', 'adjust'] as const) { const at = await box(page, id); expect(at.y + at.height).toBeLessThanOrEqual(plays.y); }
  // Carrying it by its button did not also press the button.
  await expect(page.locator('[data-testid="comps-grid-bar"] [aria-expanded="true"]')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await page.locator(PARTS.plays).boundingBox())?.width ?? 0, { timeout: 20_000 }).toBeGreaterThan(1350);
});

test('the line between two panels sizes both, clicks into its usual place, and stops before a panel is too small', async ({ page }) => {
  await open(page);
  const edge = page.getByTestId('pane-edge-library-piece');
  const pull = async (by: number) => {
    const at = (await edge.boundingBox())!;
    await page.mouse.move(at.x + 4, at.y + 200);
    await page.mouse.down();
    await page.mouse.move(at.x + 4 + by, at.y + 200, { steps: 6 });
  };
  const [library, piece] = [await box(page, 'library'), await box(page, 'piece')];
  await pull(120);
  // It follows while it is held, not only when it is let go.
  await expect.poll(async () => (await box(page, 'library')).width).toBe(library.width + 120);
  expect((await box(page, 'piece')).width).toBe(piece.width - 120);
  await page.mouse.up();
  await pull(-116);
  await expect(edge).toHaveAttribute('data-snapped', '');
  await page.mouse.up();
  await expect.poll(async () => (await box(page, 'library')).width).toBe(library.width);
  await pull(-600);
  await page.mouse.up();
  await expect.poll(async () => (await box(page, 'library')).width).toBe(220);
  await edge.dblclick();
  await expect.poll(async () => (await box(page, 'library')).width).toBe(library.width);
});

test('Escape and a drop on itself change nothing, a click on a tab is still a click, and the menu puts panels back', async ({ page }) => {
  await open(page);
  const before = await box(page, 'adjust');
  await carry(page, '.pd-bar', { x: 700, y: 812 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await box(page, 'adjust')).toEqual(before);
  await carry(page, '.pd-bar', { x: before.x + 150, y: before.y + 300 });
  await expect(page.getByTestId('pane-drop')).toHaveText('Stays here');
  await page.mouse.up();
  expect(await box(page, 'adjust')).toEqual(before);
  await page.getByTestId('room-tab-ideas').click();
  await expect(page.getByTestId('room-tab-ideas')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('panes-menu').click();
  await page.getByTestId('panes-big-piece').click();
  await expect.poll(async () => (await box(page, 'piece')).x - (await box(page, 'library')).x).toBeLessThan(0);
  await page.getByTestId('panes-menu').click();
  await expect(page.getByTestId('panes-big-piece')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('panes-standard').click();
  await expect.poll(() => box(page, 'adjust')).toEqual(before);
});

test('a small window keeps the page as it was', async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(page.getByTestId('pane-dock')).toHaveCount(0);
  expect(await page.locator(PARTS.library).evaluate((node: HTMLElement) => node.style.width)).toBe('');
  await expect(page.locator(PARTS.library)).toBeVisible();
});
