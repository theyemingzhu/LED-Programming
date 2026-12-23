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

test('a piece that holds still draws nothing until something changes', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__draws = 0;
    const real = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args) { (window as any).__draws += 1; return real.apply(this, args); };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const draws = () => page.evaluate(() => (window as any).__draws as number);
  await expect.poll(draws).toBeGreaterThan(2);
  const inHalfASecond = async () => { const before = await draws(); await page.waitForTimeout(500); return await draws() - before; };
  await expect.poll(inHalfASecond).toBe(0);
  const rested = await draws();
  await scrollToStage(page, 'color');
  await expect.poll(draws).toBeGreaterThan(rested);
});

test('a computer with no graphics chip gets the picture, so the page still answers at once', async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).__drawInSoftware; });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(door(page)).toHaveClass(/is-picture/);
});
