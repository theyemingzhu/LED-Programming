import { test, expect } from '@playwright/test';

// The Loop library in Overlay options (lib/overlayLoops.js): a shelf of ready
// moving pictures. Choosing a card makes it the overlay's picture; the lights
// move with it and the overlay's effects still apply.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const overlaysSaved = async (page: any) => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays || [];

for (const prepared of [1, 12]) test(`loop stills are exact on first click and reopen (${prepared} prepared)`, async ({ page }) => {
  for (const host of ['lightweaver.local', '192.168.4.1']) {
    await page.route('http://' + host + '/api/status', r => r.request().method() === 'GET' ? r.abort('connectionrefused') : r.fallback());
  }
  await page.addInitScript(() => {
    const w = window as any;
    w.stills = 0;
    // Release one idle turn at a time. Leave timed pattern printing alone.
    const idle = window.requestIdleCallback.bind(window);
    const cancel = window.cancelIdleCallback.bind(window);
    const waiting = new Map<number, IdleRequestCallback>();
    let ticket = 0;
    window.requestIdleCallback = (callback, options) => {
      if (options?.timeout != null) return idle(callback, options);
      waiting.set(--ticket, callback);
      return ticket;
    };
    window.cancelIdleCallback = id => { if (!waiting.delete(id)) cancel(id); };
    w.loopJobs = () => waiting.size;
    w.nextIdle = () => {
      const [id, callback] = [...waiting][0];
      waiting.delete(id);
      callback({ didTimeout: false, timeRemaining: () => 20 });
    };
    const image = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      if (this.width === 40 && this.height === 26) w.stills++;
      return image.apply(this, args);
    };
  });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  const count = () => page.evaluate(() => (window as any).stills);
  const drawer = page.getByTestId('overlay-library');
  await expect(drawer).toHaveCount(0);
  expect(await count()).toBe(0);
  const jobs = () => page.evaluate(() => (window as any).loopJobs());
  await expect.poll(jobs).toBe(1);
  for (let i = 1; i <= prepared; i++) {
    await page.evaluate(() => (window as any).nextIdle());
    expect(await count()).toBe(i);
    expect(await jobs()).toBe(i < 12 ? 1 : 0);
  }
  const tiles = drawer.locator('[data-testid^="placed-swatch-loop-"]');
  const images = () => tiles.evaluateAll(buttons => buttons.map(b => (b as HTMLElement).style.backgroundImage));
  await page.getByTestId('dock-tab-overlays').click();
  await expect(tiles).toHaveCount(12);
  const first = await images();
  if (await jobs()) await page.evaluate(() => (window as any).nextIdle());
  expect(await jobs()).toBe(0);
  expect(await count()).toBe(12);
  await page.getByTestId('overlay-drawer-close').click();
  await expect(drawer).toHaveCount(0);
  const beforeReopen = await count();
  await page.getByTestId('overlay-add').click();
  await expect(tiles).toHaveCount(12);
  expect(await images()).toEqual(first);
  expect(await count()).toBe(beforeReopen);
  await page.getByTestId('placed-swatch-loop-fire').click();
  await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.loop).toBe('fire');
  const expected = await page.evaluate(async () => {
    const { OVERLAY_LOOPS } = await import('/src/lib/overlayLoops.js');
    const { overlayPictureUrl } = await import('/src/lib/overlayPicture.js');
    return OVERLAY_LOOPS.map((loop: any) => 'url("' + overlayPictureUrl({ mode: 'loop', loop: loop.id }, { t: 6 }) + '")');
  });
  expect(first).toEqual(expected);
});

const ledFills = (page: any) => page.locator('[data-testid^="strip-led-"] circle')
  .evaluateAll((nodes: Element[]) => nodes.map(node => node.getAttribute('fill')));

async function openOptions(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.getByTestId('dock-tab-overlays').click();
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.getByTestId('overlay-row-o1').dblclick();
  await expect(page.getByTestId('overlay-options-dialog')).toBeVisible();
}

for (const [label, size] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 780 }]] as const) {
  test(`the Loops shelf plays a loop as the overlay picture (${label})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openOptions(page);
    const dialog = page.getByTestId('overlay-options-dialog');
    const shelf = dialog.getByTestId('overlay-loop-shelf');
    await expect(shelf.locator('button.oopt-loop')).toHaveCount(12);
    await expect(shelf.locator('[aria-pressed="true"]')).toHaveCount(0);

    await dialog.getByTestId('overlay-loop-fire').scrollIntoViewIfNeeded();
    await dialog.getByTestId('overlay-loop-fire').click();
    await expect(dialog.getByTestId('overlay-loop-fire')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByTestId('overlay-loop-fire-selected')).toHaveText('Playing');
    await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.mode).toBe('loop');
    const [overlay] = await overlaysSaved(page);
    expect(overlay.picture.loop).toBe('fire');
    expect(overlay.picture.media).toBeUndefined();
    expect(overlay.name).toBe('Fire');
    // The pattern controls step aside, as they do for a clip.
    await expect(dialog.getByTestId('overlay-opt-sweep')).toHaveCount(0);
    // Effects still apply to it.
    await expect(dialog.getByTestId('overlay-opt-soften')).toBeVisible();

    // The preview and the lights move.
    const seen = new Set<string>();
    await expect.poll(async () => { (await ledFills(page)).forEach(fill => seen.add(String(fill))); return seen.size; }, { timeout: 8000 }).toBeGreaterThan(1);

    // Another card replaces it; the original pattern comes back on request.
    await dialog.getByTestId('overlay-loop-aurora').click();
    await expect(dialog.getByTestId('overlay-loop-fire')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.loop).toBe('aurora');
    await dialog.getByTestId('overlay-loop-remove').click();
    await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.mode).toBe('rings');
    expect((await overlaysSaved(page))[0].picture.loop).toBeUndefined();

    await dialog.getByTestId('overlay-loop-ocean').click();
    await shelf.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `/tmp/loops-${label}.png` });
  });
}
