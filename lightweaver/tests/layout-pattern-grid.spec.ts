import { test, expect } from '@playwright/test';

// The Pattern panel's swatches work like Illustrator's Swatches panel: a strict grid, a reserved
// first row for recent swatches, three views (Grid large, Grid small, List) and a tool strip along
// the foot (view, New, Explore, Edit, Make a copy, Delete).

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const swatchRecord = async (page: any, id: string) => (await saved(page))?.layout?.groupings?.swatches?.[id];

// Eight vertical bars in two layers, made from a created line so the project has the app's own shape.
async function openFence(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(1);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const template = project.layout.strips[0];
    const strips: any[] = []; const runs: any[] = [];
    for (let i = 0; i < 8; i += 1) {
      const x = 90 + i * 65 + (i >= 4 ? 40 : 0);
      const pixels = Array.from({ length: 20 }, (_, led) => ({ x, y: 50 + led * 15, index: 0 }));
      strips.push({ ...template, id: `strip-${i + 1}`, name: `Bar ${i + 1}`, pathData: `M ${x} 50 L ${x} 335`, svgLength: 285, pixelCount: 20, pixels });
      runs.push({ id: `run-strip-${i + 1}`, type: 'strip', verified: false, source: { stripId: `strip-${i + 1}`, from: 0, to: 19 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
    }
    project.layout.strips = strips;
    project.layout.wiring = { ...project.layout.wiring, runs, outputs: [
      { id: 'out1', name: 'Output 1', pin: 16, runIds: runs.slice(0, 4).map(run => run.id) },
      { id: 'out2', name: 'Output 2', pin: 17, runIds: runs.slice(4).map(run => run.id) },
    ] };
    const layer = (id: string, name: string, ids: number[], swatchId: string) => ({ id, name, mirrorOf: null, look: { swatchId }, children: ids.map(n => ({ stripId: `strip-${n}` })) });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Fence', seeded: true, stripLooks: {}, layers: [
      layer('l1', 'Left bars', [1, 2, 3, 4], 'plasma'), layer('l2', 'Right bars', [5, 6, 7, 8], 'rainbow'),
    ] }] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('layer-row-l1')).toBeVisible();
}


const layerLook = async (page: any, id: string) => ((await saved(page))?.layout?.groupings?.groupings?.[0]?.layers ?? []).find((layer: any) => layer.id === id)?.look?.swatchId;
const box = async (locator: any) => (await locator.boundingBox())!;
const near = (a: number, b: number) => Math.abs(a - b) < 0.75;

async function dragSwatchToLayer(page: any, swatchId: string, layerId: string) {
  await page.getByTestId(`pattern-swatch-${swatchId}`).scrollIntoViewIfNeeded();
  const swatch = await box(page.getByTestId(`pattern-swatch-${swatchId}`));
  const row = await box(page.getByTestId(`layer-row-${layerId}`));
  await page.mouse.move(swatch.x + swatch.width / 2, swatch.y + swatch.height / 2);
  await page.mouse.down();
  await page.mouse.move(swatch.x + swatch.width / 2 + 30, swatch.y - 20, { steps: 4 });
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2, { steps: 12 });
  await page.mouse.up();
}

test('the swatches are a strict grid: same size, same gaps, rows that line up', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  for (const view of ['large', 'small']) {
    await expect(page.getByTestId('pattern-swatches')).toHaveAttribute('data-view', view);
    // Rows line up within one section; a section label between sections adds its own height.
    const all = await page.locator('[data-testid="pattern-swatches"] > .ptn-swatch').evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
    }));
    const secondLabel = await page.getByTestId('pattern-group-label').nth(1).evaluate(node => node.getBoundingClientRect().y);
    const chips = all.filter(chip => chip.y < secondLabel);
    expect(all.length).toBeGreaterThan(12);
    expect(chips.length).toBeGreaterThan(5);
    for (const chip of chips) { expect(near(chip.w, chips[0].w)).toBe(true); expect(near(chip.h, chips[0].h)).toBe(true); }
    const tops = [...new Set(chips.map(chip => Math.round(chip.y)))].sort((a, b) => a - b);
    expect(tops.length).toBeGreaterThan(1);
    // Equal pitch between rows, and every chip of a row starts on that row's top.
    const pitch = tops[1] - tops[0];
    tops.forEach((top, index) => expect(Math.abs(top - tops[0] - index * pitch)).toBeLessThanOrEqual(1));
    expect(near(pitch - chips[0].h, 4)).toBe(true);
    // Equal gaps along a row.
    const first = chips.filter(chip => Math.round(chip.y) === tops[0]);
    for (let i = 1; i < first.length; i += 1) expect(near(first[i].x - first[i - 1].x - first[i - 1].w, 4)).toBe(true);
    if (view === 'large') { expect(chips[0].w).toBeGreaterThan(44); expect(chips[0].w).toBeLessThan(80); expect(near(chips[0].h, 28)).toBe(true); expect(chips[0].w / chips[0].h).toBeGreaterThan(1.7); }
    await page.getByTestId('pattern-view').click();
  }
});

test('the recent row comes with the first swatch used, and moves nothing after that', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  const recent = page.getByTestId('pattern-recent');
  // An empty shelf takes no room (2026-12-30): it is there from the first use on.
  await expect(recent).toHaveCount(0);
  const ids = await page.locator('[data-testid="pattern-swatches"] > .ptn-swatch-none ~ .ptn-swatch').evaluateAll(nodes => nodes.slice(0, 2).map(node => (node as HTMLElement).dataset.swatchId!));
  await page.getByTestId(`pattern-swatch-${ids[1]}`).click();
  await expect(recent).toHaveAttribute('aria-label', 'Recently used');
  await expect(recent.locator('button')).toHaveCount(1);
  await page.getByTestId('pattern-swatches').evaluate(node => { node.scrollTop = 0; });
  // The first swatch after "none": in view, so choosing it scrolls nothing.
  const firstId = (await page.locator('[data-testid="pattern-swatches"] > .ptn-swatch-none + .ptn-swatch').getAttribute('data-swatch-id'))!;
  const before = { recent: await box(recent), none: await box(page.getByTestId('pattern-swatch-none')), fire: await box(page.getByTestId(`pattern-swatch-${firstId}`)) };
  expect(before.recent.height).toBeGreaterThan(20);
  expect(before.none.y).toBeGreaterThan(before.recent.y + before.recent.height - 1);
  await page.getByTestId(`pattern-swatch-${firstId}`).click();
  await expect(recent.locator('button')).toHaveCount(2);
  await expect(page.getByTestId(`pattern-recent-${firstId}`)).toHaveAttribute('title', /^Recent: /);
  const after = { recent: await box(recent), none: await box(page.getByTestId('pattern-swatch-none')), fire: await box(page.getByTestId(`pattern-swatch-${firstId}`)) };
  expect(after.recent).toEqual(before.recent);
  expect(after.none).toEqual(before.none);
  expect(after.fire).toEqual(before.fire);
  await expect(page.getByText('Recent', { exact: true })).toHaveCount(1); // the group label, nothing stray
});

test('the view switch cycles Grid large, Grid small and List, and is remembered', async ({ page }) => {
  await openFence(page);
  const grid = page.getByTestId('pattern-swatches');
  const view = page.getByTestId('pattern-view');
  await expect(grid).toHaveAttribute('data-view', 'large');
  await expect(view).toHaveAttribute('title', /Grid large.*Grid small/);
  await view.click();
  await expect(grid).toHaveAttribute('data-view', 'small');
  await view.click();
  await expect(grid).toHaveAttribute('data-view', 'list');
  expect(await page.evaluate(() => localStorage.getItem('lw_pattern_swatch_view_v1'))).toBe('list');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('pattern-swatches')).toHaveAttribute('data-view', 'list');
  await page.getByTestId('pattern-view').click();
  await expect(page.getByTestId('pattern-swatches')).toHaveAttribute('data-view', 'large');
});

test('in List a swatch shows its name, and a click, a double-click and a right-click still work', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('pattern-view').click();
  await page.getByTestId('pattern-view').click();
  const fire = page.getByTestId('pattern-swatch-fire');
  await expect(fire).toContainText('Fire');
  await page.getByTestId('layer-row-l1').click();
  await fire.click();
  await expect.poll(() => layerLook(page, 'l1')).toBe('fire');
  await expect(fire).toHaveAttribute('aria-pressed', 'true');
  await fire.dblclick();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await fire.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Make a copy' })).toBeVisible();
});

for (const view of ['large', 'list']) {
  test(`a swatch dragged onto a layer row still lands in ${view === 'large' ? 'Grid large' : 'List'}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFence(page);
    if (view === 'list') { await page.getByTestId('pattern-view').click(); await page.getByTestId('pattern-view').click(); }
    await expect(page.getByTestId('pattern-swatches')).toHaveAttribute('data-view', view);
    await dragSwatchToLayer(page, 'fire', 'l2');
    await expect.poll(() => layerLook(page, 'l2')).toBe('fire');
    expect(await layerLook(page, 'l1')).toBe('plasma');
  });
}

test('the footer holds New and Explore, and the title bar no longer does', async ({ page }) => {
  await openFence(page);
  const bar = page.getByTestId('pattern-titlebar');
  await expect(bar.getByTestId('pattern-new')).toHaveCount(0);
  await expect(bar.getByTestId('pattern-explore')).toHaveCount(0);
  const foot = page.getByTestId('pattern-foot');
  await expect(foot.getByTestId('pattern-new')).toBeVisible();
  await expect(foot.getByTestId('pattern-explore')).toBeVisible();
  // Pinned to the bottom of the panel.
  const panel = await box(page.getByTestId('pattern-panel'));
  const strip = await box(foot);
  expect(panel.y + panel.height - (strip.y + strip.height)).toBeLessThanOrEqual(2);
  expect(panel.y + panel.height - (strip.y + strip.height)).toBeGreaterThanOrEqual(0);
  for (const id of ['pattern-view', 'pattern-new', 'pattern-explore', 'pattern-edit', 'pattern-copy', 'pattern-delete']) {
    await expect(foot.getByTestId(id)).toHaveAttribute('title', /.+/);
    await expect(foot.getByTestId(id)).toHaveAttribute('aria-label', /.+/);
  }
  await page.getByTestId('layer-row-l1').click();
  await foot.getByTestId('pattern-explore').click();
  await expect(page.getByTestId('explore')).toBeVisible();
  await foot.getByTestId('pattern-new').click();
  await expect(page.getByTestId('pattern-builder')).toBeVisible();
});

test('Edit, Make a copy and Delete act on the selected swatch and are disabled when they do not apply', async ({ page }) => {
  await openFence(page);
  const foot = page.getByTestId('pattern-foot');
  // Nothing selected.
  for (const id of ['pattern-edit', 'pattern-copy', 'pattern-delete']) await expect(foot.getByTestId(id)).toBeDisabled();
  await page.getByTestId('layer-row-l1').click();
  await expect(foot.getByTestId('pattern-edit')).toBeEnabled();
  await expect(foot.getByTestId('pattern-copy')).toBeEnabled();
  // Plasma is one of the built-in patterns: it can be edited and copied, not deleted.
  await expect(foot.getByTestId('pattern-delete')).toBeDisabled();
  await foot.getByTestId('pattern-edit').click();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('swatch-options-dialog')).toHaveCount(0);

  const customs = page.locator('[data-testid^="swatch-"].ptn-swatch');
  await expect(customs).toHaveCount(0);
  await foot.getByTestId('pattern-copy').click();
  await expect(customs).toHaveCount(1);
  expect(await layerLook(page, 'l1')).toBe('plasma');
  // Select the copy: now Delete applies, and an unused copy goes at once.
  await customs.first().click();
  await expect(foot.getByTestId('pattern-delete')).toBeEnabled();
  await page.getByTestId('layer-row-l2').click();
  await expect(foot.getByTestId('pattern-delete')).toBeDisabled();
  await customs.first().click();
  // The copy is on layer 2 now; Delete asks in Swatch options because something plays it.
  await expect(foot.getByTestId('pattern-delete')).toBeEnabled();
  await foot.getByTestId('pattern-delete').click();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
});

test('with a Flow chosen the Pattern panel does not scroll at its default height', async ({ page }) => {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('flow-centre').click();
  await expect(page.getByTestId('flow-centre')).toHaveAttribute('aria-pressed', 'true');
  for (const view of ['large', 'small', 'list']) {
    await expect(page.getByTestId('pattern-swatches')).toHaveAttribute('data-view', view);
    const body = await page.locator('#ptn-body').evaluate(node => ({ scroll: node.scrollHeight, client: node.clientHeight }));
    expect(body.scroll).toBeLessThanOrEqual(body.client);
    const foot = await box(page.getByTestId('pattern-foot'));
    const panel = await box(page.getByTestId('pattern-panel'));
    expect(foot.y + foot.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
    await page.getByTestId('pattern-view').click();
  }
});
