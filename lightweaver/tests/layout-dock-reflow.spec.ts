import { test, expect } from '@playwright/test';

// The dock stacks from the top like Illustrator's: a fold or a divider drag moves only what is below it,
// double-click folds from anywhere in a bar, and the fold lives in the dock with size and active tab.

test.use({ viewport: { width: 1440, height: 900 } });

const FOUR_LAYER_ARTWORK = `
  <svg xmlns="http://www.w3.org/2000/svg" width="720mm" viewBox="0 0 720 340">
    <g id="outer" data-name="Outer ring"><path d="M 40 50 H 330" fill="none" stroke="white"/><path d="M 390 50 H 680" fill="none" stroke="white"/></g>
    <g id="branches" data-name="Branches"><path d="M 90 125 H 330" fill="none" stroke="white"/><path d="M 390 125 H 630" fill="none" stroke="white"/></g>
    <g id="trunk" data-name="Trunk"><path d="M 200 200 H 520" fill="none" stroke="white"/></g>
    <g id="roots" data-name="Roots"><path d="M 140 275 H 330" fill="none" stroke="white"/><path d="M 390 275 H 580" fill="none" stroke="white"/></g>
  </svg>`;

async function openArrange(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setInputFiles('input[accept^=".svg"]', {
    name: 'four-layers.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(FOUR_LAYER_ARTWORK),
  });
  await expect(page.getByTestId('mode-arrange')).toBeAttached();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.locator('.lyr-scroll [data-testid^="layer-row-"]')).toHaveCount(4);
}

// Reload the same piece: the autosave brings it back.
async function reloadArrange(page: any) {
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const arrange = page.getByTestId('mode-arrange');
  await expect(arrange).toBeVisible();
  if (await arrange.getAttribute('aria-pressed') !== 'true') await arrange.click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const bar = (page: any, id: string) => page.getByTestId(`dock-panel-${id}`).locator('.pnl-bar').first();
const top = async (page: any, id: string) => (await bar(page, id).boundingBox())!.y;
const high = async (page: any, id: string) => (await page.getByTestId(`dock-panel-${id}`).boundingBox())!.height;
const dockState = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_layout_panel_dock_v5') || 'null'));
const IDS = ['layers', 'comps', 'swatches', 'advanced'];
const tops = async (page: any) => Object.fromEntries(await Promise.all(IDS.map(async id => [id, await top(page, id)])));

// Drag a frame's bottom divider by `dy`.
async function dragDivider(page: any, id: string, dy: number) {
  const box = (await page.getByTestId(`dock-resize-${id}`).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 6, y + dy / 2, { steps: 4 });
  await page.mouse.move(x, y + dy, { steps: 4 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('folding Pattern keeps its bar where it is and the frames below move up; unfolding reverses it', async ({ page }) => {
  await openArrange(page);
  const open = await tops(page);
  const patternHeight = await high(page, 'swatches');
  await page.getByTestId('pattern-fold').click();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => (await top(page, 'advanced'))).toBeLessThan(open.advanced - 100);
  const folded = await tops(page);
  expect(Math.abs(folded.swatches - open.swatches)).toBeLessThanOrEqual(1);
  expect(Math.abs(folded.layers - open.layers)).toBeLessThanOrEqual(1);
  expect(Math.abs(folded.comps - open.comps)).toBeLessThanOrEqual(1);
  // Pattern is only its bar. The last frame fills the column or grows with
  // its contents. Its bottom must be reachable in the column's own scroll.
  expect(await high(page, 'swatches')).toBeLessThanOrEqual(28);
  const dock = page.getByTestId('panel-dock');
  await expect.poll(() => dock.evaluate(column => {
    const last = column.querySelector('[data-dock-panel="advanced"]')!;
    const bottom = last.getBoundingClientRect().bottom - column.getBoundingClientRect().top;
    return Math.abs(bottom + column.scrollTop - column.scrollHeight);
  })).toBeLessThanOrEqual(1);
  expect((await dockState(page)).folded).toEqual({ swatches: true });

  await page.getByTestId('pattern-fold').click();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => Math.abs((await top(page, 'advanced')) - open.advanced)).toBeLessThanOrEqual(1);
  const back = await tops(page);
  expect(Math.abs(back.swatches - open.swatches)).toBeLessThanOrEqual(1);
  expect(Math.abs((await high(page, 'swatches')) - patternHeight)).toBeLessThanOrEqual(1);
  expect((await dockState(page)).folded).toEqual({});
});

test('folding Comps or Layers keeps that bar still too', async ({ page }) => {
  await openArrange(page);
  const open = await tops(page);
  await page.getByTestId('comps-fold').click();
  await expect(page.getByTestId('comps-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => (await top(page, 'swatches'))).toBeLessThan(open.swatches - 10);
  const comps = await tops(page);
  expect(Math.abs(comps.comps - open.comps)).toBeLessThanOrEqual(1);
  expect(Math.abs(comps.layers - open.layers)).toBeLessThanOrEqual(1);
  await page.getByTestId('comps-fold').click();
  await page.getByTestId('layers-fold').click();
  await expect.poll(async () => (await top(page, 'comps'))).toBeLessThan(open.comps - 100);
  expect(Math.abs((await top(page, 'layers')) - open.layers)).toBeLessThanOrEqual(1);
  await page.getByTestId('layers-fold').click();
  await expect.poll(async () => Math.abs((await top(page, 'advanced')) - open.advanced)).toBeLessThanOrEqual(1);
});

test('a double-click folds from Pattern\'s inner tabs, a dock tab and empty bar, and never from a button', async ({ page }) => {
  await openArrange(page);
  const folded = (id: string) => page.getByTestId(`${id}-fold`).getAttribute('aria-expanded');
  // Pattern's own Swatches tab: a single click only switches tabs.
  await page.getByTestId('dock-tab-overlays').click();
  await expect(page.getByTestId('dock-tab-overlays')).toHaveAttribute('aria-selected', 'true');
  expect(await folded('pattern')).toBe('true');
  await page.getByTestId('dock-tab-swatches').dblclick();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'false');
  // On a folded bar it opens again, and the tab it landed on is the one shown.
  await page.getByTestId('dock-tab-swatches').dblclick();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'true');
  // A dock tab (its title) folds its frame.
  await page.getByTestId('dock-tab-advanced').dblclick();
  await expect(page.getByTestId('strip-advanced-fold')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('dock-tab-advanced').dblclick();
  await expect(page.getByTestId('strip-advanced-fold')).toHaveAttribute('aria-expanded', 'true');
  // Layers' title, and its empty bar.
  await page.getByTestId('dock-tab-layers').dblclick();
  await expect(page.getByTestId('layers-fold')).toHaveAttribute('aria-expanded', 'false');
  const layersBar = (await bar(page, 'layers').boundingBox())!;
  await page.mouse.dblclick(layersBar.x + layersBar.width - 60, layersBar.y + layersBar.height / 2);
  await expect(page.getByTestId('layers-fold')).toHaveAttribute('aria-expanded', 'true');
  // The chevron and the panel menu are buttons: a double-click on them does not fold twice or at all.
  await page.getByTestId('dock-menu-comps').dblclick();
  await expect(page.getByTestId('comps-fold')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await page.getByTestId('comps-fold').dblclick();
  await expect(page.getByTestId('comps-fold')).toHaveAttribute('aria-expanded', 'true');
});

test('the divider between Pattern and Motion moves nothing above it and trades their height', async ({ page }) => {
  await openArrange(page);
  const open = await tops(page);
  const pattern = await high(page, 'swatches');
  const advanced = await high(page, 'motion');
  await dragDivider(page, 'swatches', 50);
  const moved = await tops(page);
  expect(Math.abs(moved.layers - open.layers)).toBeLessThanOrEqual(1);
  expect(Math.abs(moved.comps - open.comps)).toBeLessThanOrEqual(1);
  expect(Math.abs(moved.swatches - open.swatches)).toBeLessThanOrEqual(1);
  const grown = (await high(page, 'swatches')) - pattern;
  expect(grown).toBeGreaterThanOrEqual(40);
  expect(Math.abs((advanced - (await high(page, 'motion'))) - grown)).toBeLessThanOrEqual(2);
  // Upward, the other way, and the arrow keys move it 16 px a press.
  await dragDivider(page, 'swatches', -30);
  expect(Math.abs((await top(page, 'layers')) - open.layers)).toBeLessThanOrEqual(1);
  const before = await high(page, 'swatches');
  await page.getByTestId('dock-resize-swatches').focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => Math.round((await high(page, 'swatches')) - before)).toBe(16);
  expect(Math.abs((await top(page, 'comps')) - open.comps)).toBeLessThanOrEqual(1);
});

test('a divider above a frame that is not last trades with the frame below it, and Advanced\'s bar stays', async ({ page }) => {
  await openArrange(page);
  const open = await tops(page);
  const layers = await high(page, 'layers');
  const pattern = await high(page, 'swatches');
  await dragDivider(page, 'layers', 40);
  expect(Math.abs((await top(page, 'advanced')) - open.advanced)).toBeLessThanOrEqual(1);
  const grown = (await high(page, 'layers')) - layers;
  expect(grown).toBeGreaterThanOrEqual(30);
  expect(Math.abs((pattern - (await high(page, 'swatches'))) - grown)).toBeLessThanOrEqual(2);
  expect(Math.abs((await top(page, 'layers')) - open.layers)).toBeLessThanOrEqual(1);
  // Pushed as far as it goes, Pattern keeps its minimum and Advanced is still where it was.
  await dragDivider(page, 'layers', 600);
  expect(await high(page, 'swatches')).toBeGreaterThanOrEqual(59);
  expect(Math.abs((await top(page, 'advanced')) - open.advanced)).toBeLessThanOrEqual(1);
});

test('fold survives Float panel and Dock panel, and a floating frame folds to its bar and opens to the height it had', async ({ page }) => {
  await openArrange(page);
  await dragDivider(page, 'swatches', 30);
  const sized = await high(page, 'swatches');
  await page.getByTestId('pattern-fold').click();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('dock-menu-swatches').click();
  await page.getByTestId('dock-menu-float-swatches').click();
  await expect(page.getByTestId('dock-panel-swatches')).toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'false');
  expect(await high(page, 'swatches')).toBeLessThanOrEqual(30);
  await page.getByTestId('pattern-fold').click();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'true');
  // Let the height settle first; the unfold animates and a read mid-way is not the height it opens to.
  await expect.poll(async () => { const a = await high(page, 'swatches'); await page.waitForTimeout(250); return a === await high(page, 'swatches'); }).toBe(true);
  const floatHeight = await high(page, 'swatches');
  expect(floatHeight).toBeGreaterThan(100);
  await page.getByTestId('pattern-fold').click();
  await expect.poll(() => high(page, 'swatches')).toBeLessThanOrEqual(30);
  await page.getByTestId('pattern-fold').click();
  await expect.poll(() => high(page, 'swatches')).toBe(floatHeight);
  await page.getByTestId('pattern-fold').click();
  await page.getByTestId('dock-menu-swatches').click();
  await page.getByTestId('dock-menu-dock-swatches').click();
  await expect(page.getByTestId('dock-panel-swatches')).not.toHaveAttribute('data-floating', 'true');
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('pattern-fold').click();
  // Docking puts it last, so it is now the filler and fills the rest; the height it was given is kept for when something opens below it.
  expect(Math.round((await dockState(page)).heights.swatches)).toBe(Math.round(sized));
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'true');
});

test('fold and height are remembered across a reload', async ({ page }) => {
  await openArrange(page);
  await dragDivider(page, 'swatches', 40);
  const sized = await high(page, 'swatches');
  await page.getByTestId('comps-fold').click();
  await page.getByTestId('strip-advanced-fold').click();
  await expect.poll(async () => (await dockState(page)).folded).toEqual({ comps: true, advanced: true });
  const state = await dockState(page);
  expect(Math.round(state.heights.swatches)).toBe(Math.round(sized));
  await reloadArrange(page);
  await expect(page.getByTestId('comps-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('strip-advanced-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'true');
  // Advanced is folded, so Pattern is now the last open frame and fills; its stored height comes back when Advanced opens.
  await page.getByTestId('strip-advanced-fold').click();
  await expect.poll(async () => Math.abs((await high(page, 'swatches')) - sized)).toBeLessThanOrEqual(1);
});

test('folds from the old per-panel keys and the v3 dock carry over once', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('lw_layout_panel_dock_v3', JSON.stringify({ order: ['layers', 'comps', 'patterns', 'advanced'], heights: { patterns: 250 } }));
    localStorage.setItem('lw_layout_pattern_panel_collapsed', '1');
    localStorage.setItem('lw_layout_comps_collapsed', '1');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.setInputFiles('input[accept^=".svg"]', { name: 'four-layers.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(FOUR_LAYER_ARTWORK) });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('pattern-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('comps-fold')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('layers-fold')).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('pattern-fold').click();
  expect(Math.round(await high(page, 'swatches'))).toBe(250);
});
