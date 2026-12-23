// The drawn piece on the introduction page. It needs WebGL, which headless
// Chromium only offers through its software renderer, so it has its own launch.
import { type Page } from '@playwright/test';

import { LibraryFixture } from './harness/libraryFixture';
import { test, expect } from './studioTest';

test.use({
  viewport: { width: 900, height: 600 },
  contextOptions: { reducedMotion: 'reduce' },
  launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
});

const door = (page: Page) => page.getByTestId('front-door');

const scrollToStage = (page: Page, stage: string, screens = 0) => door(page).evaluate((el, [name, extra]) => {
  el.scrollTop = (el.querySelector(`[data-stage="${name}"]`) as HTMLElement).offsetTop + Number(extra) * el.clientHeight;
}, [stage, screens] as const);

test.beforeEach(async ({ page }) => {
  const fixture = new LibraryFixture(null, 'nobody@example.test');
  fixture.markFrontDoorSeen = false;
  await fixture.install(page);
  await page.addInitScript(() => {
    (window as any).__lwFrontDoor = 'on';
    // The page refuses a software renderer; this spec has nothing else to draw with.
    (window as any).__drawInSoftware = true;
    const real = WebGL2RenderingContext.prototype.getExtension as any;
    (WebGL2RenderingContext.prototype as any).getExtension = function (name: string) {
      return (window as any).__drawInSoftware && name === 'WEBGL_debug_renderer_info' ? null : real.call(this, name);
    };
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(door(page)).toBeVisible();
});

test('lights are counted in as they are placed', async ({ page }) => {
  await expect(door(page)).not.toHaveClass(/is-picture/);
  await scrollToStage(page, 'place', 0.3);
  await expect(door(page).locator('.front-count')).toHaveText(/^(?!0 |156 )\d+ of 156 lights placed$/);
  await scrollToStage(page, 'place', 1.1);
  await expect(door(page).locator('.front-count')).toHaveText('156 of 156 lights placed');
});

test('each part of the piece keeps its own pattern', async ({ page }) => {
  await scrollToStage(page, 'color');
  const part = door(page).getByRole('group', { name: 'Part of the piece' });
  const pattern = door(page).getByRole('group', { name: 'Pattern' });
  await part.getByRole('button', { name: 'Outer' }).click();
  await pattern.getByRole('button', { name: 'Ocean' }).click();
  await part.getByRole('button', { name: 'Centre' }).click();
  await expect(pattern.getByRole('button', { name: 'Ember' })).toHaveAttribute('aria-pressed', 'true');
  await part.getByRole('button', { name: 'Outer' }).click();
  await expect(pattern.getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'true');
  // Mixed parts: no one pattern is the whole piece's.
  await part.getByRole('button', { name: 'All' }).click();
  await expect(pattern.locator('[aria-pressed="true"]')).toHaveCount(0);
});

// The page once worked every pixel out again on every frame, and lagged on a good computer.
test('scrolling slides finished pictures and only the small patch of light is ever drawn', async ({ page }) => {
  await page.addInitScript(() => {
    const seen = { draws: 0, pixels: 0 };
    (window as any).__drawn = seen;
    let size = 0;
    const { viewport, drawArrays } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.viewport = function (x, y, w, h) { size = w * h; return viewport.call(this, x, y, w, h); };
    WebGL2RenderingContext.prototype.drawArrays = function (...args) { seen.draws += 1; seen.pixels += size; return drawArrays.apply(this, args); };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const drawn = () => page.evaluate(() => ({ ...(window as any).__drawn }) as { draws: number; pixels: number });
  await expect.poll(async () => (await drawn()).draws).toBeGreaterThan(2);
  await expect.poll(async () => { const before = (await drawn()).draws; await page.waitForTimeout(400); return (await drawn()).draws - before; }).toBe(0);

  const rested = await drawn();
  await scrollToStage(page, 'draw', 0.5);
  await scrollToStage(page, 'place', 1.1);
  await expect(door(page).locator('.front-count')).toHaveText('156 of 156 lights placed');
  expect((await drawn()).draws).toBe(rested.draws);

  await scrollToStage(page, 'color');
  await door(page).getByRole('group', { name: 'Pattern' }).getByRole('button', { name: 'Ocean' }).click();
  await expect.poll(async () => (await drawn()).draws).toBeGreaterThan(rested.draws);
  const lit = await drawn();
  expect((lit.pixels - rested.pixels) / ((lit.draws - rested.draws) / 2)).toBeLessThan(200_000);
});

test('a computer with no graphics chip gets the picture, so the page still answers at once', async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).__drawInSoftware; });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(door(page)).toHaveClass(/is-picture/);
});
