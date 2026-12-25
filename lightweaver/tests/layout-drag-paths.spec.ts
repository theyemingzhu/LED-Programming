import { test, expect } from '@playwright/test';

// The drag hub in the Layers panel: comps, swatches, overlays and layer chips are carried the same
// way, say where they will land, and hand over to the Timeline through window events.

const FOUR_LAYER_ARTWORK = `
  <svg xmlns="http://www.w3.org/2000/svg" width="720mm" viewBox="0 0 720 340">
    <g id="outer" data-name="Outer ring"><path d="M 40 50 H 330" fill="none" stroke="white"/><path d="M 390 50 H 680" fill="none" stroke="white"/></g>
    <g id="branches" data-name="Branches"><path d="M 90 125 H 330" fill="none" stroke="white"/><path d="M 390 125 H 630" fill="none" stroke="white"/></g>
    <g id="trunk" data-name="Trunk"><path d="M 200 200 H 520" fill="none" stroke="white"/></g>
    <g id="roots" data-name="Roots"><path d="M 140 275 H 330" fill="none" stroke="white"/><path d="M 390 275 H 580" fill="none" stroke="white"/></g>
  </svg>`;

async function openLine(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

async function openFourLayers(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setInputFiles('input[accept^=".svg"]', { name: 'four-layers.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(FOUR_LAYER_ARTWORK) });
  await expect(page.getByTestId('mode-wiring')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  const rows = page.locator('.lyr-scroll [data-testid^="layer-row-"]');
  await expect(rows).toHaveCount(4);
  return rows;
}

// A stand-in for the Timeline's drop place, and a log of what the panel sends it.
async function addTimelineStandIn(page: any) {
  await page.evaluate(() => {
    const target = document.createElement('div');
    target.setAttribute('data-timeline-drop', 'bar');
    target.id = 'fake-timeline';
    target.style.cssText = 'position:fixed;right:20px;bottom:20px;width:260px;height:70px;z-index:50;background:#222';
    document.body.appendChild(target);
    const w = window as any;
    w.__events = [];
    window.addEventListener('lw:timeline-comp-drop', (event: any) => w.__events.push({ type: 'comp', groupingId: event.detail.groupingId }));
    window.addEventListener('lw:timeline-swatch-drop', (event: any) => w.__events.push({ type: 'swatch', swatchId: event.detail.swatchId }));
    window.addEventListener('lw:drag-over', (event: any) => {
      w.__events.push({ type: 'over', kind: event.detail.kind });
      if (event.detail.kind && event.detail.element?.closest?.('[data-timeline-drop]')) event.detail.reply = 'New Moment';
    });
  });
}

const centre = async (locator: any) => {
  // A drag can only start from what is on screen; the swatches sit below the layers.
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
};

async function carry(page: any, from: { x: number; y: number }, to: { x: number; y: number }, { release = true } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  if (release) await page.mouse.up();
}

const tabs = (page: any) => page.getByTestId('arrangement-tabs').locator('[role="tab"]');

test('a comp tab lifts like a swatch and tells the Timeline when it lands there; a plain click still opens it', async ({ page }) => {
  await openLine(page);
  await page.getByTestId('grouping-menu').click();
  await page.getByTestId('grouping-new-arrangement').click();
  await expect(tabs(page)).toHaveCount(2);
  const second = tabs(page).nth(1);
  const secondId = (await second.getAttribute('data-comp-tab'))!;
  await expect(second).not.toHaveAttribute('draggable', 'true');
  await addTimelineStandIn(page);

  await carry(page, await centre(second), await centre(page.locator('#fake-timeline')), { release: false });
  await expect(page.getByTestId('pattern-drag-ghost')).toHaveAttribute('data-drag-kind', 'comp');
  await expect(page.getByTestId('pattern-drag-target')).toHaveText('onto New Moment');
  await page.mouse.up();
  await expect(page.getByTestId('pattern-drag-ghost')).toHaveCount(0);

  const events = await page.evaluate(() => (window as any).__events);
  expect(events.filter((event: any) => event.type === 'comp')).toEqual([{ type: 'comp', groupingId: secondId }]);
  expect(events.some((event: any) => event.type === 'over' && event.kind === 'comp')).toBe(true);
  expect(events[events.length - 1]).toEqual({ type: 'over', kind: null });

  // The drag swallowed its own click; a real click on the first tab opens it.
  await tabs(page).nth(0).click();
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
});

test('a comp let go anywhere but the Timeline does nothing', async ({ page }) => {
  await openLine(page);
  await page.getByTestId('grouping-menu').click();
  await page.getByTestId('grouping-new-arrangement').click();
  await addTimelineStandIn(page);
  const second = tabs(page).nth(1);
  const row = await centre(page.locator('.lyr-scroll .lyr-row').first());
  await carry(page, await centre(second), row);
  const events = await page.evaluate(() => (window as any).__events);
  expect(events.filter((event: any) => event.type === 'comp')).toEqual([]);
});

test('a swatch carried over a comp tab opens that comp after a moment', async ({ page }) => {
  await openLine(page);
  await page.getByTestId('grouping-menu').click();
  await page.getByTestId('grouping-new-arrangement').click();
  await expect(tabs(page)).toHaveCount(2);
  await tabs(page).nth(0).click();
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');

  const swatch = page.getByTestId('pattern-swatch-plasma');
  const target = await centre(tabs(page).nth(1));
  await carry(page, await centre(swatch), target, { release: false });
  await expect(page.getByTestId('pattern-drag-target')).toHaveText(/onto /);
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true', { timeout: 3000 });
  // The drag is still in hand, so it can go on to that comp's rows.
  await expect(page.getByTestId('pattern-drag-ghost')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('a swatch chip on a row is carried to another row', async ({ page }) => {
  const rows = await openFourLayers(page);
  const swatch = page.getByTestId('pattern-swatch-plasma');
  const firstChip = rows.nth(0).locator('.lyr-fx');
  const secondChip = rows.nth(1).locator('.lyr-fx');
  await carry(page, await centre(swatch), await centre(rows.nth(0)));
  await expect(firstChip).toHaveAttribute('data-pattern', 'plasma');
  await expect(firstChip).toHaveClass(/is-carry/);
  await expect(secondChip).not.toHaveAttribute('data-pattern', 'plasma');

  await carry(page, await centre(firstChip), await centre(rows.nth(1)), { release: false });
  await expect(page.getByTestId('pattern-drag-target')).toHaveText(/onto /);
  await page.mouse.up();
  await expect(secondChip).toHaveAttribute('data-pattern', 'plasma');
});

test('Alt with the arrow keys no longer moves a layer row', async ({ page }) => {
  const rows = await openFourLayers(page);
  const names = () => page.locator('.lyr-scroll [data-testid^="layer-row-"] .lyr-layer-name').allInnerTexts();
  const before = await names();
  await rows.nth(1).focus();
  await expect(rows.nth(1)).not.toHaveAttribute('aria-keyshortcuts', /Alt/);
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowDown');
  expect(await names()).toEqual(before);
});

test('an overlay carried over the Timeline is refused with a notice, and nothing is sent', async ({ page }) => {
  await openLine(page);
  await page.getByTestId('dock-tab-overlays').click();
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '1');
  await addTimelineStandIn(page);

  const name = page.getByTestId('overlay-name-o1');
  await carry(page, await centre(name), await centre(page.locator('#fake-timeline')), { release: false });
  await expect(page.getByTestId('pattern-drag-ghost')).toHaveClass(/is-blocked/);
  await expect(page.getByTestId('pattern-drag-target')).toHaveText('Overlays play inside a comp');
  await page.mouse.up();
  await expect(page.locator('.lyr-foot-error')).toHaveText('Overlays play inside a comp. Drop it on a layer.');
  const events = await page.evaluate(() => (window as any).__events);
  expect(events.filter((event: any) => event.type === 'comp' || event.type === 'swatch')).toEqual([]);
});

test('a swatch let go on the Timeline is sent with the lw:timeline-swatch-drop event', async ({ page }) => {
  await openLine(page);
  await addTimelineStandIn(page);
  await carry(page, await centre(page.getByTestId('pattern-swatch-plasma')), await centre(page.locator('#fake-timeline')));
  const events = await page.evaluate(() => (window as any).__events);
  expect(events.filter((event: any) => event.type === 'swatch')).toEqual([{ type: 'swatch', swatchId: 'plasma' }]);
});
