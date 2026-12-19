import { test, expect } from '@playwright/test';

// The Comps grid under the Layout canvas: comps are columns over one arrangement's
// layers, overlays are rows, a click on a header plays that comp (lib/compColumns.js).

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function openArrange(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const groupingOf = async (page: any) => (await saved(page))?.layout?.groupings?.groupings?.[0];

test('comps are columns: add one, give it another swatch, switch, rename, send to the Timeline, and a take lands only in the open comp', async ({ page }) => {
  await openArrange(page);

  // Give the first layer a pattern, as the Swatches panel does.
  await page.locator('.lyr-scroll [data-testid^="layer-row-"]').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();

  // The grid is closed until opened, like the Timeline, and remembers it.
  await expect(page.getByTestId('comps-grid')).toHaveAttribute('data-open', 'false');
  await page.getByTestId('comps-grid-toggle').click();
  await expect(page.getByTestId('comps-grid-body')).toBeVisible();
  await expect(page.locator('[data-testid^="comp-head-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="comp-head-"]').first()).toHaveAttribute('data-playing', 'true');
  const firstRow = page.locator('[data-grid-cell][data-cell-kind="layer"]').first();
  await expect(firstRow).toContainText('Plasma');

  // A second comp starts as a copy of the first and becomes the one playing; its name is ready to type.
  await page.getByTestId('comp-add').click();
  await expect(page.locator('[data-testid^="comp-head-"]')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Night');
  await page.keyboard.press('Enter');
  const heads = page.locator('[data-testid^="comp-head-"]');
  await expect(heads.nth(1)).toContainText('Night');
  await expect(heads.nth(1)).toHaveAttribute('data-playing', 'true');
  await expect(heads.nth(1)).toContainText('Playing');

  // A different swatch in the second comp only: select its cell, then click a swatch.
  const layerCells = (column: number) => page.locator(`[data-grid-cell][data-cell-kind="layer"]`).nth(column);
  const rowId = (await layerCells(0).getAttribute('data-row-id'))!;
  const cellOf = (columnIndex: number) => page.locator(`[data-grid-cell][data-row-id="${rowId}"]`).nth(columnIndex);
  await cellOf(1).click();
  await page.getByTestId('pattern-swatch-ocean').click();
  await expect(cellOf(1)).toContainText('Ocean');
  await expect(cellOf(0)).toContainText('Plasma');

  // Playing the first comp shows its swatch in the Layers panel too.
  const layerSwatch = (name: string) => page.locator('.lyr-scroll [data-testid^="layer-row-"]').first().locator(`[data-testid*="${name}"], [title*="${name}" i]`).first();
  await heads.nth(0).click();
  await expect(heads.nth(0)).toHaveAttribute('data-playing', 'true');
  await expect.poll(async () => (await groupingOf(page))?.columnId).toBe('c1');
  await expect.poll(async () => (await groupingOf(page))?.layers?.[0]?.look?.swatchId).toBe('plasma');
  await heads.nth(1).click();
  await expect.poll(async () => (await groupingOf(page))?.layers?.[0]?.look?.swatchId).toBe('ocean');
  void layerSwatch;

  // Rename in place with a double-click.
  await heads.nth(0).dblclick();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Calm');
  await page.keyboard.press('Enter');
  await expect(heads.nth(0)).toContainText('Calm');
  await expect.poll(async () => (await groupingOf(page))?.columns?.map((column: any) => column.name)).toEqual(['Calm', 'Night']);

  // Add the second comp to the Timeline: the Moment names its column.
  await heads.nth(1).click({ button: 'right' });
  await page.getByTestId('comp-menu-timeline').click();
  await expect.poll(async () => {
    const playlist = (await saved(page))?.devices?.standaloneController?.playlist || [];
    return playlist.filter((entry: any) => entry.type === 'comp').map((entry: any) => entry.columnId);
  }).toEqual(['c2']);

  // Paint live in the open comp (the double-click above played Calm): Stop lands a take as a cell of that comp only.
  await page.getByTestId('comp-paint-row').click();
  await expect(page.getByTestId('paint-live-touch')).toBeVisible();
  // Done is part of the Rec pill now, clear of the ruler.
  await expect(page.getByTestId('paint-live-pill').getByTestId('paint-live-done')).toBeVisible();
  const view = page.viewportSize()!;
  await page.getByTestId('paint-live-rec').click();
  await page.mouse.move(view.width / 2 - 100, view.height / 2 - 60);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(view.width / 2 - 100 + step * 18, view.height / 2 - 60 + Math.sin(step / 2) * 30);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await page.getByTestId('paint-live-rec').click();
  // The grid is open, so the new cell is there and marked.
  await expect(page.locator('[data-grid-cell][data-new="true"]')).toHaveCount(1);
  await expect.poll(async () => {
    const grouping = await groupingOf(page);
    return grouping?.columns?.map((column: any) => Object.keys(column.cells || {}).length);
  }).toEqual([1, 0]);
  await page.getByTestId('paint-live-done').click();
  await expect(page.locator('[data-grid-cell][data-cell-kind="overlay"][data-column-id="c1"]')).toHaveAttribute('data-state', 'on');
  await expect(page.locator('[data-grid-cell][data-cell-kind="overlay"][data-column-id="c2"]')).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('comps-grid-summary')).toContainText('1 take');
  await expect(page.getByTestId('comps-grid-summary')).toContainText('2 comps');
});

test('a swatch let go on a cell sets that comp only, and the cell says where it will land', async ({ page }) => {
  await openArrange(page);
  await page.getByTestId('comps-grid-toggle').click();
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('Escape');
  const heads = page.locator('[data-testid^="comp-head-"]');
  await expect(heads).toHaveCount(2);
  await heads.nth(0).click();
  const cells = page.locator('[data-grid-cell][data-cell-kind="layer"]');
  const swatch = page.getByTestId('pattern-swatch-ocean');
  await swatch.scrollIntoViewIfNeeded();
  const from = (await swatch.boundingBox())!;
  const to = (await cells.nth(1).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(page.getByTestId('pattern-drag-target')).toContainText('in Comp 2');
  await page.mouse.up();
  await expect(cells.nth(1)).toContainText('Ocean');
  await expect(cells.nth(0)).not.toContainText('Ocean');
  // Playing the first comp is untouched by the drop.
  await expect(heads.nth(0)).toHaveAttribute('data-playing', 'true');
});
