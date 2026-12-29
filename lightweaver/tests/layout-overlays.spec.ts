import { openSavedLooks } from './helpers/saved-looks';
import { test, expect } from '@playwright/test';

// Overlays on a comp: a placed swatch adds a picture to the open arrangement,
// stored in the project, listed top first in the Overlays group above the
// layers. The strip patterns keep playing under it (lib/overlays.js).

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const overlaysSaved = async (page: any) => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays || [];

async function openArrange(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

// The overlay pictures live in the Overlays tab of the Pattern panel.
const overlaysTab = async (page: any) => {
  await page.getByTestId('dock-tab-overlays').click();
  await expect(page.getByTestId('pattern-placed')).toBeVisible();
};

const ledFills = (page: any) => page.locator('[data-testid^="strip-led-"] circle')
  .evaluateAll((nodes: Element[]) => nodes.map(node => node.getAttribute('fill')));

test('with no overlays the group takes no room; New overlay waits in the Layers foot', async ({ page }) => {
  await openArrange(page);
  const section = page.getByTestId('overlays-section');
  await expect(section).toHaveAttribute('data-count', '0');
  const box = await section.boundingBox();
  expect(box?.height ?? 0).toBeLessThan(2);
  await expect(page.getByTestId('layer-new-overlay')).toBeVisible();
});

test('a placed swatch adds an overlay that is saved with the arrangement, and its blend, amount and eye are kept', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '1');
  await expect(page.getByTestId('overlay-name-o1')).toHaveText('Tide rings');
  await expect(page.getByTestId('placed-look-frame')).toBeVisible();
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => [overlay.id, overlay.blend, overlay.amount]))
    .toEqual([['o1', 'cover', 1]]);

  // Its settings are on the artwork while it is selected; the row only shows them.
  await page.getByTestId('overlay-blend-shape').click();
  await page.getByTestId('overlay-amount').fill('50');
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => [overlay.blend, overlay.amount]))
    .toEqual([['shape', 0.5]]);
  await expect(page.getByTestId('overlay-amount-o1')).toHaveText('50%');
  await expect(page.getByTestId('overlay-amount-value')).toHaveText('50%');

  const withOverlay = await ledFills(page);
  await page.getByTestId('overlay-eye-o1').click();
  await expect.poll(async () => (await overlaysSaved(page))[0]?.hidden).toBe(true);
  await expect(page.getByTestId('placed-look-picture')).toHaveCount(0);
  await expect.poll(() => ledFills(page)).not.toEqual(withOverlay);

  // A click always adds one on top, with the first still selected.
  await expect(page.getByTestId('overlay-row-o1')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '2');
  await expect(page.getByTestId('overlay-name-o1')).toHaveText('Tide rings');
  await expect(page.getByTestId('overlay-name-o2')).toHaveText('Ember sweep');
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.id)).toEqual(['o2', 'o1']);
});

// The frame moves from anywhere inside it, and a lock keeps it where it is:
// no drag, no corners, no nudge, and a press inside goes through to the strips.
test('an overlay frame drags from its middle, and once locked it stays put until unlocked', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-rings-tide').click();
  const frame = page.getByTestId('placed-look-frame');
  await expect(frame).toBeVisible();
  const where = async () => [Number(await frame.getAttribute('data-x')), Number(await frame.getAttribute('data-y'))];
  const body = page.getByTestId('placed-look-body');
  const grab = async (dx: number, dy: number) => {
    const box = (await body.boundingBox())!;
    // A third of the way in: inside the frame, off the centre mark.
    const from = { x: box.x + box.width / 3, y: box.y + box.height / 3 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 3 });
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 3 });
    await page.mouse.up();
  };
  const [x0, y0] = await where();
  await grab(60, 40);
  await expect.poll(async () => (await where())[0]).toBeGreaterThan(x0);
  const [x1, y1] = await where();
  expect(y1).toBeGreaterThan(y0);
  await expect.poll(async () => (await overlaysSaved(page))[0]?.picture?.frame?.x).toBeCloseTo(x1, 1);

  await page.getByTestId('placed-look-lock').click();
  await expect.poll(async () => (await overlaysSaved(page))[0]?.locked).toBe(true);
  await expect(frame).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('placed-look-move')).toHaveCount(0);
  await expect(page.getByTestId('placed-look-corner-0')).toHaveCount(0);
  await expect(page.getByTestId('overlay-lock-o1')).toHaveAttribute('aria-pressed', 'true');
  await grab(-80, -50);
  await frame.focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300);
  expect(await where()).toEqual([x1, y1]);

  // The row's lock undoes it, and the frame moves again; the lock survives a reload.
  await page.getByTestId('overlay-lock-o1').click();
  await expect.poll(async () => (await overlaysSaved(page))[0]?.locked).toBeFalsy();
  await expect(page.getByTestId('placed-look-move')).toBeVisible();
  await page.getByTestId('overlay-lock-o1').click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await overlaysSaved(page))[0]?.locked).toBe(true);
});

// An overlay that is not selected is pressed and dragged on the canvas
// itself: the press selects it and the same drag moves it. A strip under
// the pointer still wins, and a locked overlay is left alone.
test('pressing an overlay\'s picture on the canvas selects it and drags it in one go', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.locator('[data-layer-tail]').click();
  await expect(page.getByTestId('overlay-row-o1')).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByTestId('placed-look-frame')).toHaveCount(0);
  // A point inside the picture where nothing else (no strip) is on top.
  const spot = async () => page.getByTestId('overlay-pick-o1').evaluate((node: Element) => {
    const box = node.getBoundingClientRect();
    for (let fy = 0.15; fy < 0.9; fy += 0.1) for (let fx = 0.15; fx < 0.9; fx += 0.1) {
      const x = box.left + box.width * fx;
      const y = box.top + box.height * fy;
      if (document.elementFromPoint(x, y) === node) return { x, y };
    }
    return null;
  });
  const from = (await spot())!;
  expect(from).not.toBeNull();
  const before = (await overlaysSaved(page))[0].picture.frame;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 20, { steps: 3 });
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId('overlay-row-o1')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('placed-look-frame')).toBeVisible();
  await expect.poll(async () => (await overlaysSaved(page))[0].picture.frame.x).toBeGreaterThan(before.x);
  expect((await overlaysSaved(page))[0].picture.frame.y).toBeGreaterThan(before.y);

  // Locked, it is not offered on the canvas.
  await page.getByTestId('overlay-lock-o1').click();
  await page.locator('[data-layer-tail]').click();
  await expect(page.getByTestId('overlay-pick-o1')).toHaveCount(0);
});

test('Delete on a selected overlay row, Remove, or the bin takes an overlay out of the project', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-sweep-moss').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.getByTestId('overlay-row-o1').press('Delete');
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '0');
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);

  await page.getByTestId('placed-swatch-sweep-moss').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await expect(page.getByTestId('layer-delete')).toBeEnabled();
  await page.getByTestId('layer-delete').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);

  await page.getByTestId('placed-swatch-rings-moss').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.getByTestId('placed-off').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);
});

test('an overlay row reads like a layer row and has no controls but its eye and lock; dragging it onto another reorders', async ({ page }) => {
  await twoLayers(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-rings-tide').click();
  await page.locator('[data-layer-tail]').click();
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.id)).toEqual(['o2', 'o1']);
  const row = page.getByTestId('overlay-row-o1');
  await expect(row).toHaveClass(/lyr-row/);
  await expect(row.locator('input, select')).toHaveCount(0);
  await expect(row.locator('button')).toHaveCount(2); // the eye and the lock
  await expect(row.getByTestId('overlay-name-o1')).toHaveText('Tide rings');
  await expect(row.getByTestId('overlay-amount-o1')).toHaveText('100%');
  const layer = await page.getByTestId('layer-row-l1').boundingBox();
  const own = await row.boundingBox();
  expect(Math.round(own!.height)).toBe(Math.round(layer!.height));

  await dragTo(page, row.getByTestId('overlay-name-o1'), page.getByTestId('overlay-row-o2'));
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.id)).toEqual(['o1', 'o2']);
});

test('in Patterns a comp with an overlay shows the stacked mark, the top picture, "name + overlay" and the card note', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-rings-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  // A layer with its own pattern makes the arrangement a comp worth showing.
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const grouping = project.layout.groupings.groupings[0];
    grouping.name = 'Whole tree';
    grouping.layers = [{ id: 'l1', name: 'All', mirrorOf: null, look: { swatchId: 'ocean' }, children: project.layout.strips.map((strip: any) => ({ stripId: strip.id })) }];
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openSavedLooks(page);
  const chip = page.getByTestId('comp-chip');
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute('data-overlays', '1');
  await expect(chip.getByTestId('comp-overlay-mark')).toBeVisible();
  await expect(chip).toContainText('Whole tree + Ember rings');
  await expect(chip.getByTestId('comp-overlay-note')).toHaveText('Saved to the card as a 20 second recording.');
});

// ---- overlays on some layers

const PIECE = [
  { name: 'Left inner', d: 'M 100 200 L 200 200' },
  { name: 'Left tip', d: 'M 200 200 L 260 150' },
  { name: 'Right inner', d: 'M 500 200 L 400 200' },
  { name: 'Right tip', d: 'M 400 200 L 340 150' },
];

// Four strips in two layers, Left (l1) and Right (l2), each with its own pattern.
async function twoLayers(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.locator('.la-strip-row')).toHaveCount(1);
  for (let index = 1; index < PIECE.length; index += 1) {
    await page.locator('.la-strip-item.is-editing .la-strip-menu > summary').click();
    await page.locator('.la-strip-item.is-editing .la-strip-menu-popover').getByRole('button', { name: 'Duplicate strip' }).click();
    await expect(page.locator('.la-strip-row')).toHaveCount(index + 1);
  }
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(PIECE.length);
  const ids: string[] = await page.evaluate((defs: typeof PIECE) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.strips = project.layout.strips.map((strip: any, index: number) => {
      const { pixels, ...rest } = strip;
      return { ...rest, name: defs[index].name, pathData: defs[index].d, x: 0, y: 0, reversed: false, sourceLayerId: null, sourcePathId: null };
    });
    const ids = project.layout.strips.map((strip: any) => strip.id);
    project.layout.symmetryOfferDismissed = true;
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{ id: 'g1', name: 'Wings', seeded: true, stripLooks: {}, layers: [
      { id: 'l1', name: 'Left', mirrorOf: null, look: { swatchId: 'ocean' }, children: [{ stripId: ids[0] }, { stripId: ids[1] }] },
      { id: 'l2', name: 'Right', mirrorOf: null, look: { swatchId: 'fire' }, children: [{ stripId: ids[2] }, { stripId: ids[3] }] },
    ] }] };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    return ids;
  }, PIECE);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.locator('[data-layer-ref="layer:l2"]')).toBeVisible();
  return ids;
}

const fillsOf = (page: any, stripIds: string[]) => page.locator(stripIds.map(id => `[data-testid^="strip-led-${id}-"] circle`).join(', '))
  .evaluateAll((nodes: Element[]) => nodes.map(node => node.getAttribute('fill')));

async function dragTo(page: any, from: any, to: any, { alt = false } = {}) {
  await from.scrollIntoViewIfNeeded(); // the Overlays panel scrolls
  await to.scrollIntoViewIfNeeded(); // the tree of Layers scrolls on a short screen
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
}

test('a picture swatch dropped on a layer plays on that layer only; the other layer keeps its pattern', async ({ page }) => {
  const ids = await twoLayers(page);
  await overlaysTab(page);
  await dragTo(page, page.getByTestId('placed-swatch-sweep-ember'), page.locator('[data-layer-ref="layer:l1"]'));
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => [overlay.targets, overlay.blend, overlay.amount]))
    .toEqual([[['layer:l1'], 'cover', 1]]);
  // It sits under Left, not in the pinned group.
  await expect(page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]')).toBeVisible();
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-everything', '0');
  // It is Left's first child, and its columns line up with Left's strips.
  const child = page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]');
  const firstStrip = page.getByTestId(`layer-strip-${ids[0]}`);
  expect((await child.boundingBox())!.y).toBeLessThan((await firstStrip.boundingBox())!.y);
  expect(Math.round((await child.boundingBox())!.height)).toBe(Math.round((await firstStrip.boundingBox())!.height));
  for (const [mine, theirs] of [['.lyr-name', '.lyr-name'], ['.lyr-pixels', '.lyr-pixels'], ['.lyr-fx', '.lyr-fx'], ['.lyr-eye', '.lyr-eye']]) {
    const x = (await child.locator(mine).boundingBox())!.x;
    expect(Math.abs(x - (await firstStrip.locator(theirs).boundingBox())!.x), mine).toBeLessThan(1);
  }
  // Its frame is fitted to Left's strips.
  const frame = (await overlaysSaved(page))[0].picture.frame;
  expect(frame.x).toBeLessThan(300);

  const shown = { left: await fillsOf(page, ids.slice(0, 2)), right: await fillsOf(page, ids.slice(2)) };
  await page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]').getByTestId('overlay-eye-o1').click();
  await expect.poll(async () => (await overlaysSaved(page))[0]?.hidden).toBe(true);
  await expect.poll(() => fillsOf(page, ids.slice(0, 2)), { message: 'Left changes with the overlay' }).not.toEqual(shown.left);
  expect(await fillsOf(page, ids.slice(2)), 'Right keeps its own pattern').toEqual(shown.right);
});

test('the On checklist moves an overlay onto two layers and back onto everything; dragging a row moves it too', async ({ page }) => {
  await twoLayers(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  const pinned = page.getByTestId('overlays-section');
  await expect(pinned).toHaveAttribute('data-everything', '1');
  // Plays on is in Overlay options; its checklist stays open while rows move.
  await page.getByTestId('overlay-row-o1').dblclick();
  const dialog = page.getByTestId('overlay-options-dialog');
  const on = dialog.getByTestId('overlay-on');
  await expect(on).toContainText('Everything');
  await on.click();
  await page.getByTestId('overlay-on-layer:l1').click();
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toEqual(['layer:l1']);
  await page.getByTestId('overlay-on-layer:l2').click();
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toEqual(['layer:l1', 'layer:l2']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('overlay-on-menu')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(on).toContainText('2 layers');
  await dialog.getByTestId('overlay-opt-done').click();
  await expect(dialog).toHaveCount(0);
  const underLeft = page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]');
  const underRight = page.locator('[data-testid="overlay-row-o1"][data-on="layer:l2"]');
  await expect(underLeft).toBeVisible();
  await expect(underRight).toBeVisible();
  await expect(underLeft.getByTestId('overlay-shared-o1')).toHaveAttribute('title', 'Also on Right');
  // Either row is the same overlay.
  await underRight.click();
  await expect(underLeft).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('overlay-blend-shape').click();
  await expect(underLeft).toHaveAttribute('data-blend', 'shape');
  await underLeft.dblclick();
  await on.click();
  await page.getByTestId('overlay-on-everything').click();
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toBeUndefined();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(pinned).toHaveAttribute('data-everything', '1');

  // Drag the row from the pinned group onto Right, then back.
  await dragTo(page, pinned.getByTestId('overlay-name-o1'), page.locator('[data-layer-ref="layer:l2"]'));
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toEqual(['layer:l2']);
  await dragTo(page, underRight.getByTestId('overlay-name-o1'), page.getByTestId('overlays-section').locator('.ovl-empty'));
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toBeUndefined();
});

// A quick drag: the first move leaves the swatch onto a spot that is no swatch
// at all, before the lift has started, and the next jumps to the target. A
// drag that only worked while the pointer happened to cross other swatches on
// its way (the bug PR 653's panel changes exposed) fails here.
async function quickDragTo(page: any, from: any, to: any, { alt = false } = {}) {
  await to.scrollIntoViewIfNeeded(); // the tree of Layers scrolls on a short screen
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  const off = { x: a.x + a.width / 2, y: a.y - 10 };
  const offIsSwatch = await page.evaluate(({ x, y }: any) => Boolean(document.elementFromPoint(x, y)?.closest('.ptn-swatch, [data-testid^="placed-swatch-"]')), off);
  expect(offIsSwatch, 'the first move lands off every swatch').toBe(false);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(off.x, off.y);
  // One jump to the target, so no move on the way can fall on another swatch.
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
}

test('a quick drag from a picture swatch lands on a layer, a strip row or the LEDs, wherever the pointer goes on the way', async ({ page }) => {
  const ids = await twoLayers(page);
  const targets = async () => (await overlaysSaved(page)).map((overlay: any) => overlay.targets ?? 'everything');
  await overlaysTab(page);

  await quickDragTo(page, page.getByTestId('placed-swatch-sweep-moss'), page.locator('[data-layer-ref="layer:l2"]'));
  await expect.poll(targets).toEqual([['layer:l2']]);
  await quickDragTo(page, page.getByTestId('placed-swatch-rings-tide'), page.getByTestId(`layer-strip-${ids[3]}`));
  await expect.poll(targets).toEqual([[`strip:${ids[3]}`], ['layer:l2']]);
  const led = page.locator(`[data-testid^="strip-led-${ids[0]}-"] circle`).nth(3);
  await quickDragTo(page, page.getByTestId('placed-swatch-sweep-ember'), led);
  await expect.poll(targets).toEqual([[`strip:${ids[0]}`], [`strip:${ids[3]}`], ['layer:l2']]);
});

test('a click with a layer selected plays there; an overlay row dragged onto a layer moves there, and with Alt it plays there too', async ({ page }) => {
  await twoLayers(page);
  await page.locator('[data-layer-ref="layer:l1"]').click();
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-rings-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.targets)).toEqual([['layer:l1']]);
  const underLeft = page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]');
  await dragTo(page, underLeft.getByTestId('overlay-name-o1'), page.locator('[data-layer-ref="layer:l2"]'));
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toEqual(['layer:l2']);
  const underRight = page.locator('[data-testid="overlay-row-o1"][data-on="layer:l2"]');
  await dragTo(page, underRight.getByTestId('overlay-name-o1'), page.locator('[data-layer-ref="layer:l1"]'), { alt: true });
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toEqual(['layer:l2', 'layer:l1']);
  // A double-click on its name opens its options; the row never turns into a text field.
  await page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]').getByTestId('overlay-name-o1').dblclick();
  await expect(page.getByTestId('overlay-options-dialog')).toBeVisible();
  await expect(page.locator('[data-testid="overlay-row-o1"] input')).toHaveCount(0);
});

test('deleting the last layer an overlay plays on deletes the overlay', async ({ page }) => {
  await twoLayers(page);
  await overlaysTab(page);
  await dragTo(page, page.getByTestId('placed-swatch-sweep-moss'), page.locator('[data-layer-ref="layer:l2"]'));
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.targets)).toEqual([['layer:l2']]);
  await page.locator('[data-layer-ref="layer:l2"]').click();
  await page.locator('[data-layer-ref="layer:l2"]').press('Delete');
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.layers?.length).toBe(1);
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '0');
});

// ---- the Overlay options window

const dialogOf = (page: any) => page.getByTestId('overlay-options-dialog');

test('a double-click anywhere on an overlay row opens Overlay options with the name first; Escape and Done close it and focus goes back to the row', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  const row = page.getByTestId('overlay-row-o1');
  for (const part of ['overlay-name-o1', 'overlay-thumb-o1', 'overlay-amount-o1']) {
    await row.getByTestId(part).dblclick();
    await expect(dialogOf(page), part).toBeVisible();
    await expect(dialogOf(page).getByTestId('overlay-opt-name')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(row).toBeFocused();
  }
  // The eye is a button: a double-click on it toggles twice and opens nothing.
  await row.getByTestId('overlay-eye-o1').dblclick();
  await expect(dialogOf(page)).toHaveCount(0);

  // The name is the first field; renaming happens here.
  await row.dblclick();
  const name = dialogOf(page).getByTestId('overlay-opt-name');
  await expect(name).toBeFocused();
  await name.fill('Evening sweep');
  await name.press('Enter');
  await expect.poll(async () => (await overlaysSaved(page))[0]?.name).toBe('Evening sweep');
  await expect(row.getByTestId('overlay-name-o1')).toHaveText('Evening sweep');
  await dialogOf(page).getByTestId('overlay-opt-done').click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(row).toBeFocused();

  // The row is still a layer row: its eye is its only control.
  await expect(row.locator('input, select')).toHaveCount(0);
  await expect(row.locator('button')).toHaveCount(2); // the eye and the lock
});

test('a preset is one click: the LEDs and the summary change, the chip shows selected until a value moves, and one Undo takes it back', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await expect(page.getByTestId('placed-edit')).toHaveAttribute('data-effects', '');
  const before = await ledFills(page);

  await page.getByTestId('overlay-row-o1').dblclick();
  const dialog = dialogOf(page);
  await expect(dialog.getByTestId('overlay-preset-sharp')).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByTestId('overlay-preset-ripple').click();
  await expect(dialog.getByTestId('overlay-preset-ripple')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByTestId('overlay-preset-sharp')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => {
    const [overlay] = await overlaysSaved(page);
    return [overlay?.picture?.mode, overlay?.picture?.repeat, overlay?.picture?.speed, overlay?.effects];
  }).toEqual(['rings', 3, 0.4, { trails: 1.2, soften: 0.15 }]);
  await expect(page.getByTestId('placed-edit')).toHaveAttribute('data-effects', 'Trails 1.2 s, Soften 15%');
  await expect(dialog.getByTestId('overlay-opt-speed-value')).toHaveText('40%');
  await expect(dialog.getByTestId('overlay-opt-rings')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ledFills(page)).not.toEqual(before);

  // Nudge Trails: the chip lets go.
  await dialog.getByTestId('overlay-opt-trails').fill('150');
  await expect(dialog.getByTestId('overlay-opt-trails-value')).toHaveText('1.5 s');
  await expect(dialog.getByTestId('overlay-preset-ripple')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('placed-edit')).toHaveAttribute('data-effects', 'Trails 1.5 s, Soften 15%');
  await dialog.getByTestId('overlay-opt-done').click();

  // Undo the trails nudge, then the preset: one step each.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await overlaysSaved(page))[0]?.effects).toEqual({ trails: 1.2, soften: 0.15 });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => {
    const [overlay] = await overlaysSaved(page);
    return [overlay?.picture?.mode, overlay?.effects ?? null];
  }).toEqual(['sweep', null]);
  await expect(page.getByTestId('placed-edit')).toHaveAttribute('data-effects', '');
});

test('Save as preset makes a swatch in the Overlays tab; dropped on a layer it makes an overlay with those options, and it all survives a reload', async ({ page }) => {
  await twoLayers(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await page.getByTestId('overlay-row-o1').dblclick();
  const dialog = dialogOf(page);
  await dialog.getByTestId('overlay-preset-ripple').click();
  await dialog.getByTestId('overlay-opt-trails').fill('150');
  await dialog.getByTestId('overlay-opt-blend-add').click();
  await dialog.getByTestId('overlay-preset-save').click();
  const field = dialog.getByTestId('overlay-preset-name');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('My look 1');
  await field.fill('Warm ripple');
  await field.press('Enter');
  await expect(dialog.getByTestId('overlay-preset-p1')).toHaveText('Warm ripple');
  await expect(dialog.getByTestId('overlay-preset-p1')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.overlayPresets).toEqual([{
    id: 'p1', name: 'Warm ripple', amount: 1, blend: 'add', effects: { trails: 1.5, soften: 0.15 },
    picture: expect.objectContaining({ mode: 'rings', speed: 0.4, repeat: 3, width: 0.3, softness: 0.6 }),
  }]);
  const stored = (await saved(page)).layout.groupings.overlayPresets[0];
  expect(stored.picture.frame).toBeUndefined();
  expect(stored.targets).toBeUndefined();
  await dialog.getByTestId('overlay-opt-done').click();

  // After the six built-in swatches, with its name as its title.
  const swatch = page.getByTestId('placed-swatch-preset-p1');
  await expect(swatch).toBeVisible();
  await expect(swatch).toHaveAttribute('title', /Warm ripple/);

  // Dropped on Left: a new overlay there with the preset's options.
  await page.locator('[data-layer-tail]').click();
  // The click scrolled the short list down, and the Whole piece row stays over its first rows.
  await page.locator('.lyr-scroll').evaluate(list => { list.scrollTop = 0; });
  await dragTo(page, swatch, page.locator('[data-layer-ref="layer:l1"]'));
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => [overlay.id, overlay.name, overlay.blend, overlay.picture.mode, overlay.picture.repeat, overlay.effects]))
    .toEqual([
      ['o2', 'Warm ripple', 'add', 'rings', 3, { trails: 1.5, soften: 0.15 }],
      ['o1', 'Ember sweep', 'add', 'rings', 3, { trails: 1.5, soften: 0.15 }],
    ]);
  expect((await overlaysSaved(page))[0].targets).toEqual(['layer:l1']);

  // A reload keeps the preset, its swatch and the overlay's options.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('placed-swatch-preset-p1')).toBeVisible();
  await page.locator('[data-testid="overlay-row-o2"][data-on="layer:l1"]').dblclick();
  await expect(dialogOf(page).getByTestId('overlay-opt-trails-value')).toHaveText('1.5 s');
  await expect(dialogOf(page).getByTestId('overlay-preset-p1')).toHaveAttribute('aria-pressed', 'true');

  // Removing a preset is only in the window; the overlays keep their options.
  await dialogOf(page).getByTestId('overlay-preset-p1').hover();
  await dialogOf(page).getByTestId('overlay-preset-remove-p1').click();
  await expect(dialogOf(page).getByTestId('overlay-preset-p1')).toHaveCount(0);
  await expect(page.getByTestId('placed-swatch-preset-p1')).toHaveCount(0);
  await expect.poll(async () => 'overlayPresets' in ((await saved(page))?.layout?.groupings || {})).toBe(false);
  expect((await overlaysSaved(page))[0].effects).toEqual({ trails: 1.5, soften: 0.15 });
});

test('a selected overlay\'s controls sit on the artwork under its frame and push nothing down; right-click and the bin delete overlays', async ({ page }) => {
  await openArrange(page);
  await page.getByTestId('dock-tab-overlays').click();
  const compsTop = async () => (await page.getByTestId('comps-titlebar').boundingBox())!.y;
  const before = await compsTop();
  await page.getByTestId('placed-swatch-sweep-ember').click();
  const bar = page.getByTestId('placed-status');
  await expect(bar).toBeVisible();
  expect(await compsTop()).toBe(before);
  const box = (await bar.boundingBox())!;
  const stage = (await page.getByTestId('layout-stage').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(stage.x);
  expect(box.y).toBeGreaterThanOrEqual(stage.y);
  expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
  expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height);

  // Studio's own right-click menu, not the browser's.
  await page.getByTestId('overlay-row-o1').click({ button: 'right' });
  await expect(page.getByTestId('layer-menu')).toBeVisible();
  await page.getByTestId('layer-menu-delete').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);

  // An overlay row carried onto the bin is deleted.
  await page.getByTestId('placed-swatch-sweep-tide').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  const row = (await page.locator('[data-testid^="overlay-row-"]').first().boundingBox())!;
  const bin = (await page.getByTestId('layer-delete').boundingBox())!;
  await page.mouse.move(row.x + 100, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 110, row.y + 30, { steps: 4 });
  await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 12 });
  await expect(page.getByTestId('layer-delete')).toHaveAttribute('data-drop', 'true');
  await page.mouse.up();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);
});

test('a comp tab has its own right-click menu', async ({ page }) => {
  await openArrange(page);
  await page.locator('[data-testid^="grouping-g"]').first().click({ button: 'right' });
  await expect(page.getByTestId('layer-menu').getByRole('menuitem')).toHaveText(['Rename', 'Duplicate', 'New empty comp', 'Delete']);
  await page.getByTestId('layer-menu-empty').click();
  await expect(page.getByTestId('arrangement-tabs').locator('[role="tab"][aria-selected="true"] .arr-tab-name')).toHaveText('Empty');
});

// ---- Swatches | Overlays: two panels, tabs of one frame

// The frame of Swatches and Overlays, whichever of the two it shows.
const frame = (page: any) => page.locator('[data-frame="swatches"]:not([data-tab-hidden])');
const panelHeight = async (page: any) => Math.round((await frame(page).boundingBox())!.height * 10) / 10;

test('Swatches and Overlays are two panels in one frame, each shows only its own things, the choice survives a reload, and the height never changes', async ({ page }) => {
  await twoLayers(page);
  const tabs = page.getByTestId('dock-tabs-swatches');
  const swatches = tabs.getByTestId('dock-tab-swatches');
  const overlays = tabs.getByTestId('dock-tab-overlays');
  await expect(tabs).toHaveAttribute('role', 'tablist');
  await expect(tabs.getByRole('tab')).toHaveText(['Swatches', 'Overlays']);
  // The tabs stand in the title bar, so they add no row: the bar keeps its height.
  const bar = frame(page).locator('.pnl-bar').first();
  expect(Math.round((await tabs.boundingBox())!.height)).toBeLessThanOrEqual(Math.round((await bar.boundingBox())!.height));
  await expect(swatches).toHaveAttribute('aria-selected', 'true');
  await expect(overlays).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByTestId('dock-panel-swatches')).toBeVisible();
  await expect(page.getByTestId('dock-panel-overlays')).toBeHidden();
  await expect(page.getByTestId('pattern-swatches')).toBeVisible();
  await expect(page.getByTestId('pattern-recent')).toBeVisible();
  await expect(page.getByTestId('pattern-placed')).toBeHidden();

  // A layer selected: Swatches shows its preview strip, Overlays the stack and the drawer of pictures.
  await page.locator('[data-layer-ref="layer:l1"]').click();
  await expect(page.getByTestId('pattern-preview-strip')).toBeVisible();
  const withLayer = await panelHeight(page);
  await overlays.click();
  await expect(overlays).toHaveAttribute('aria-selected', 'true');
  await expect(swatches).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByTestId('dock-panel-overlays')).toBeVisible();
  await expect(page.getByTestId('pattern-placed')).toBeVisible();
  await expect(page.getByTestId('placed-swatch-sweep-ember')).toBeVisible();
  await expect(page.getByTestId('pattern-swatches')).toBeHidden();
  await expect(page.getByTestId('pattern-recent')).toBeHidden();
  await expect(page.getByTestId('overlay-add')).toBeVisible();
  expect(await panelHeight(page)).toBe(withLayer);
  // The drawer goes with its tab.
  await swatches.click();
  await expect(page.getByTestId('overlay-library')).toHaveCount(0);

  // Nothing selected: still one height for both tabs.
  await page.locator('[data-layer-tail]').click();
  await expect(page.getByTestId('pattern-preview-none')).toHaveText('Click a swatch to preview it');
  const plain = await panelHeight(page);
  await overlays.click();
  expect(await panelHeight(page)).toBe(plain);

  // Arrow keys move between the tabs, and focus moves with them.
  await overlays.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(swatches).toHaveAttribute('aria-selected', 'true');
  await expect(swatches).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(overlays).toHaveAttribute('aria-selected', 'true');
  await expect(overlays).toBeFocused();
  await expect(swatches).toHaveAttribute('tabindex', '-1');

  // A double-click on a tab folds the frame, like Illustrator's tabs; a single click never does.
  const fold = frame(page).locator('.pnl-fold');
  await swatches.dblclick();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await overlays.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  // Folded, the tabs stay in the bar, and a tab opens the frame on itself.
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(tabs).toBeVisible();
  await swatches.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(swatches).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('pattern-swatches')).toBeVisible();

  // The choice is kept for this browser.
  await overlays.click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('dock-tab-overlays')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('pattern-placed')).toBeVisible();
  await expect(page.getByTestId('pattern-swatches')).toBeHidden();
});

test('the tab changes only when clicked, also when an overlay is selected; its controls stay on the artwork', async ({ page }) => {
  await twoLayers(page);
  const swatches = page.getByTestId('dock-tab-swatches');
  const overlays = page.getByTestId('dock-tab-overlays');
  await expect(swatches).toHaveAttribute('aria-selected', 'true');

  // Dragged from the drawer onto Left, a picture lands there and is selected.
  await overlays.click();
  await dragTo(page, page.getByTestId('placed-swatch-sweep-ember'), page.locator('[data-layer-ref="layer:l1"]'));
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.targets)).toEqual([['layer:l1']]);
  const row = page.locator('[data-testid="overlay-row-o1"][data-on="layer:l1"]');
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('overlay-amount')).toBeVisible();

  // Selecting a layer leaves the tab where it is and takes the bar away.
  await page.locator('[data-layer-ref="layer:l2"]').click();
  await expect(row).toHaveAttribute('aria-selected', 'false');
  await expect(overlays).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('overlay-amount')).toHaveCount(0);

  // On Swatches, selecting the overlay keeps Swatches and brings the bar.
  await swatches.click();
  await row.click();
  await expect(page.getByTestId('overlay-amount')).toBeVisible();
  await page.waitForTimeout(150);
  await expect(swatches).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('pattern-swatches')).toBeVisible();
  await expect(page.getByTestId('pattern-placed')).toHaveCount(0);

  await page.getByTestId('placed-off').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(0);
  await expect(swatches).toHaveAttribute('aria-selected', 'true');
});

test('the Overlays panel shows what plays: select, hide and reorder there, and set colour tones as one Undo', async ({ page }) => {
  await twoLayers(page);
  await page.locator('[data-layer-tail]').click();
  await page.getByTestId('dock-tab-overlays').click();
  await expect(page.getByTestId('overlays-playing')).toHaveText('Nothing playing');
  await page.getByTestId('placed-swatch-sweep-ember').click();
  await page.locator('[data-layer-tail]').click();
  await page.getByTestId('placed-swatch-loop-fire').click();
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.id)).toEqual(['o2', 'o1']);
  await expect(page.getByTestId('overlays-playing')).toHaveText('2 of 4 playing');

  await dragTo(page, page.getByTestId('overlay-slot-o1'), page.getByTestId('overlay-slot-o2'));
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.id)).toEqual(['o1', 'o2']);
  await page.getByTestId('overlay-slot-eye-o1').click();
  await expect.poll(async () => (await overlaysSaved(page))[0].hidden).toBe(true);
  await page.getByTestId('overlay-slot-o2').click();
  await expect(page.getByTestId('overlay-row-o2')).toHaveAttribute('aria-selected', 'true');

  await page.getByTestId('overlay-colour').click();
  await page.getByTestId('overlay-all-sliders').click();
  const warmth = page.getByTestId('overlay-tone-warmth');
  await warmth.fill('30');
  await warmth.fill('60');
  await expect(page.getByTestId('overlay-tone-warmth-value')).toHaveText('+60');
  await expect.poll(async () => (await overlaysSaved(page))[1].effects).toEqual({ warmth: 0.6 });
  await page.getByTestId('overlay-look-plain').click();
  await expect.poll(async () => (await overlaysSaved(page))[1].effects).toBeUndefined();
});

// ---- Delete and Backspace

test('Delete or Backspace removes the overlay being worked on, after a click, a slider or mid-drag, and never the strip under it', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  const names = async () => (await overlaysSaved(page)).map((overlay: any) => overlay.name);
  const strips = async () => (await saved(page)).layout.strips.length;
  const add = async (id: string, name: string) => {
    await page.getByTestId(`placed-swatch-${id}`).click();
    await expect.poll(names).toEqual([name]);
  };
  // Right after adding it, with the strip still marked as well.
  await add('loop-embers', 'Embers');
  await page.keyboard.press('Backspace');
  await expect.poll(names).toEqual([]);
  expect(await strips()).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(names).toEqual(['Embers']);

  // Selected by pressing it, after its Amount slider was used.
  await page.getByTestId('overlay-slot-o1').click();
  await page.getByTestId('overlay-amount').focus();
  await page.keyboard.press('Delete');
  await expect.poll(names).toEqual([]);

  // Held on the artwork.
  await add('loop-embers', 'Embers');
  const mark = (await page.getByTestId('placed-look-move').boundingBox())!;
  const [x, y] = [mark.x + mark.width / 2, mark.y + mark.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 20, { steps: 4 });
  await page.keyboard.press('Delete');
  await page.mouse.up();
  await expect.poll(names).toEqual([]);

  // Held as a card from the stack.
  await add('loop-embers', 'Embers');
  const card = (await page.locator('[data-testid^="overlay-slot-o"]').first().boundingBox())!;
  await page.mouse.move(card.x + 60, card.y + 20);
  await page.mouse.down();
  await page.mouse.move(card.x + 20, card.y + 60, { steps: 4 });
  await expect(page.getByTestId('pattern-drag-ghost')).toBeVisible();
  await page.keyboard.press('Backspace');
  await page.mouse.up();
  await expect.poll(names).toEqual([]);
  expect(await strips()).toBe(1);

  // A video name being typed keeps its Backspace.
  await add('loop-embers', 'Embers');
  await page.getByTestId('overlay-search').fill('lav');
  await page.getByTestId('overlay-search').press('Backspace');
  expect(await names()).toEqual(['Embers']);
});

test('a strip pressed on the artwork lets go of the overlay, so Delete takes the strip', async ({ page }) => {
  const ids = await twoLayers(page);
  await overlaysTab(page);
  await dragTo(page, page.getByTestId('placed-swatch-loop-embers'), page.locator('[data-layer-ref="layer:l1"]'));
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  await expect(page.getByTestId('placed-status')).toBeVisible();

  // A strip of the other layer, outside the overlay's frame.
  const point = await page.locator(`[data-strip-path="${ids[2]}"]`).evaluate((node: Element) => {
    const path = node as SVGPathElement;
    const at = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
    return { x: at.x, y: at.y, hit: document.elementFromPoint(at.x, at.y)?.getAttribute('data-strip-path') };
  });
  expect(point.hit).toBe(ids[2]);
  await page.mouse.click(point.x, point.y);
  await expect(page.getByTestId('placed-status')).toHaveCount(0);
  await expect(page.getByTestId('placed-look-frame')).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await saved(page)).layout.strips.map((strip: any) => strip.id)).toEqual(ids.filter(id => id !== ids[2]));
  expect((await overlaysSaved(page)).map((overlay: any) => overlay.name)).toEqual(['Embers']);
});

// ---- the flow on the artwork: try, click, place, colour

const frameSaved = async (page: any) => (await overlaysSaved(page))[0].picture.frame;

test('pointing at a picture plays it on the lights without saving anything; a click keeps it', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  const plain = await ledFills(page);
  await page.getByTestId('placed-swatch-loop-lava').hover();
  await expect.poll(() => ledFills(page)).not.toEqual(plain);
  await expect(page.getByTestId('placed-look-picture')).toBeVisible();
  expect(await overlaysSaved(page)).toEqual([]);
  await page.mouse.move(5, 5);
  await expect(page.getByTestId('placed-look-picture')).toHaveCount(0);
  await expect(page.getByTestId('overlays-section')).toHaveAttribute('data-count', '0');
  await page.getByTestId('placed-swatch-loop-lava').click();
  await expect.poll(async () => (await overlaysSaved(page)).map((overlay: any) => overlay.name)).toEqual(['Lava']);
});

test('a side pulls one edge and keeps the opposite one; the turn mark turns; Fit puts it on a layer and back on everything', async ({ page }) => {
  await twoLayers(page);
  await page.locator('[data-layer-tail]').click();
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-loop-clouds').click();
  await expect.poll(async () => (await overlaysSaved(page)).length).toBe(1);
  const start = await frameSaved(page);
  const pull = async (id: string, dx: number, dy: number) => {
    const box = (await page.getByTestId(id).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  await pull('placed-look-side-right', -60, 0);
  await expect.poll(async () => (await frameSaved(page)).halfWidth).toBeLessThan(start.halfWidth);
  const pulled = await frameSaved(page);
  expect(pulled.x - pulled.halfWidth).toBeCloseTo(start.x - start.halfWidth, 1);
  expect(pulled.halfHeight).toBeCloseTo(start.halfHeight, 3);
  await pull('placed-look-turn', 60, 30);
  await expect.poll(async () => Math.abs((await frameSaved(page)).turn || 0)).toBeGreaterThan(5);

  await page.getByTestId('overlay-fit').click();
  await page.getByTestId('overlay-fit-layer:l1').click();
  await expect(page.getByTestId('overlay-fit-box')).toHaveCount(0);
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toEqual(['layer:l1']);
  const fitted = await frameSaved(page);
  expect(fitted.x).toBeLessThan(300);
  await page.getByTestId('overlay-fit').click();
  await page.getByTestId('overlay-fit-all').click();
  await expect.poll(async () => (await overlaysSaved(page))[0].targets).toBeUndefined();
  expect((await frameSaved(page)).halfWidth).toBeGreaterThan(fitted.halfWidth);
});

test('a colour look and the pad colour the picture; holding Before shows it plain and saves nothing', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('placed-swatch-loop-clouds').click();
  // The clouds are blue in places and gold never is; the picture moves, so compare that and not the exact colours.
  const blue = async () => (await ledFills(page)).some((fill: string) => { const [r, , b] = (fill.match(/\d+/g) || []).map(Number); return b > r; });
  await expect.poll(blue).toBe(true);
  await page.getByTestId('overlay-colour').click();
  await expect(page.getByTestId('overlay-before')).toBeDisabled();
  // The whole box is on the screen, also with every slider open.
  await page.getByTestId('overlay-all-sliders').click();
  await expect.poll(async () => { const box = (await page.getByTestId('overlay-colour-box').boundingBox())!; return box.y >= 0 && box.y + box.height <= page.viewportSize()!.height; }).toBe(true);
  await page.getByTestId('overlay-all-sliders').click();
  await page.getByTestId('overlay-look-gold').click();
  await expect(page.getByTestId('overlay-look-gold')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(blue).toBe(false);
  await expect.poll(async () => (await overlaysSaved(page))[0]?.effects?.tint).toBeTruthy();
  const effects = (await overlaysSaved(page))[0].effects;
  const before = (await page.getByTestId('overlay-before').boundingBox())!;
  await page.mouse.move(before.x + 10, before.y + 10);
  await page.mouse.down();
  await expect.poll(blue).toBe(true);
  await page.mouse.up();
  await expect.poll(blue).toBe(false);
  expect((await overlaysSaved(page))[0].effects).toEqual(effects);

  await page.getByTestId('overlay-look-plain').click();
  await page.getByTestId('overlay-colour-pad').click({ position: { x: 270, y: 15 } });
  await expect.poll(async () => {
    const tones = (await overlaysSaved(page))[0].effects || {};
    return tones.warmth > 0.5 && tones.colour > 0.5;
  }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('overlay-colour-box')).toHaveCount(0);
  await expect(page.getByTestId('overlay-colour')).toBeFocused();
});

test('the drawer filters, searches, and stays put away until it is asked for', async ({ page }) => {
  await openArrange(page);
  await overlaysTab(page);
  await page.getByTestId('overlay-search').fill('lava');
  await expect(page.getByTestId('overlay-pictures').locator('[data-testid^="placed-swatch-"]')).toHaveCount(1);
  await page.getByTestId('overlay-search').fill('');
  await page.getByTestId('overlay-filter-loops').click();
  await expect(page.getByTestId('placed-swatch-loop-fire')).toBeVisible();
  await expect(page.getByTestId('placed-swatch-sweep-ember')).toHaveCount(0);
  await page.getByTestId('overlay-drawer-close').click();
  await expect(page.getByTestId('overlay-library')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('overlay-add')).toBeVisible();
  await expect(page.getByTestId('overlay-library')).toHaveCount(0);
  await page.getByTestId('overlay-add').click();
  await expect(page.getByTestId('overlay-library')).toBeVisible();
});
