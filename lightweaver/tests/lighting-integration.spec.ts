// Paths that cross lanes: Explore, the Layers panel, Swatch options and the Timeline,
// driven with real pointer drags (mouse down, several moves, up), not synthetic events.
import { test, expect } from '@playwright/test';
import type { Page, Locator } from '@playwright/test';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const playlist = async (page: Page) => (await saved(page))?.devices?.standaloneController?.playlist || [];
const groupings = async (page: Page) => (await saved(page))?.layout?.groupings;

// A Rings project: comp g1 has four layers (looks ocean, aurora, ocean, aurora), g2 one layer, g3 two.
// The three have different layers: arrangements with equal layers load as comps of one arrangement.
async function seed(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const ids: string[] = project.layout.strips.map((strip: any) => strip.id);
    const looks = ['ocean', 'aurora', 'ocean', 'aurora'];
    const layer = (n: number) => ({
      id: `l${n}`, name: `Layer ${n}`, mirrorOf: null, look: { swatchId: looks[n - 1] },
      children: ids.filter((_, i) => i % 4 === n - 1).map(stripId => ({ stripId })),
    });
    project.layout.groupings = {
      version: 3, activeId: 'g1', swatches: {},
      groupings: [
        { id: 'g1', name: 'By GPIO', seeded: true, stripLooks: {}, layers: [1, 2, 3, 4].map(layer) },
        { id: 'g2', name: 'Rings', seeded: true, stripLooks: {}, layers: [{ id: 'r1', name: 'All', mirrorOf: null, look: { swatchId: 'aurora' }, children: ids.map(stripId => ({ stripId })) }] },
        { id: 'g3', name: 'Left and right', seeded: true, stripLooks: {}, layers: [
          { id: 'q1', name: 'All but one', mirrorOf: null, look: { swatchId: 'ocean' }, children: ids.slice(1).map(stripId => ({ stripId })) },
          { id: 'q2', name: 'One', mirrorOf: null, look: { swatchId: 'aurora' }, children: ids.slice(0, 1).map(stripId => ({ stripId })) },
        ] },
      ],
    };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
}

const centre = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error('no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const at = async (locator: Locator, fx: number, fy = 0.5) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error('no box');
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
};
type Pt = { x: number; y: number };

// A real pointer drag. With release false the button stays down so the ghost can be read.
async function drag(page: Page, from: Pt, to: Pt, { release = true } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.move(to.x + 1, to.y + 1, { steps: 2 });
  if (release) await page.mouse.up();
}

// A swatch as a person grabs it: scrolled into view first, since the library is longer than its panel.
const swatchPoint = async (page: Page, id: string) => {
  const swatch = page.getByTestId(`pattern-swatch-${id}`);
  await swatch.scrollIntoViewIfNeeded();
  return centre(swatch);
};

const rowOf = (page: Page, id: string) => page.getByTestId(`layer-row-${id}`);
const chipOf = (page: Page, id: string) => page.getByTestId(`layer-effect-${id}`);
const tabs = (page: Page) => page.getByTestId('arrangement-tabs').locator('[role="tab"]');
const MOMENTS = '[data-testid="timeline-moments"]';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
});

async function openExploreOn(page: Page, layerId: string) {
  await rowOf(page, layerId).click();
  await expect(page.getByTestId('pattern-explore')).toBeVisible();
  await page.getByTestId('pattern-explore').click();
  await expect(page.getByTestId('explore')).toBeVisible();
}

test('1. an Explore tile dragged onto a layer row becomes a built swatch that layer plays; the wall stays open and the ghost names the row', async ({ page }) => {
  await openExploreOn(page, 'l2');
  const tile = page.getByTestId('explore-tile').nth(4);
  const name = (await tile.getByTestId('explore-name').innerText()).trim();
  const before = Object.keys((await groupings(page)).swatches || {}).length;

  await drag(page, await centre(tile.getByTestId('explore-try')), await centre(rowOf(page, 'l3')), { release: false });
  const ghost = page.getByTestId('pattern-drag-ghost');
  await expect(ghost).toBeVisible();
  await expect(page.getByTestId('pattern-drag-target')).toContainText('Layer 3');
  await page.mouse.up();
  await expect(ghost).toHaveCount(0);

  await expect(page.getByTestId('explore')).toBeVisible();
  await expect.poll(async () => Object.keys((await groupings(page)).swatches || {}).length).toBe(before + 1);
  const g = await groupings(page);
  const swatchId = g.groupings[0].layers[2].look.swatchId;
  expect(swatchId).not.toBe('ocean');
  expect(g.swatches[swatchId]).toBeTruthy();
  expect(g.swatches[swatchId].name).toBe(name);
  // The other layers keep what they played.
  expect(g.groupings[0].layers[1].look.swatchId).toBe('aurora');
});

test('2. an Explore tile dragged onto the open Timeline is never silent: a Moment, or the comp notice', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  await openExploreOn(page, 'l2');
  const tile = page.getByTestId('explore-tile').nth(5);
  const before = (await playlist(page)).length;

  await drag(page, await centre(tile.getByTestId('explore-try')), await at(page.locator('[data-testid="timeline-body"]'), 0.5, 0.5), { release: false });
  await expect(page.getByTestId('pattern-drag-ghost')).toBeVisible();
  const target = (await page.getByTestId('pattern-drag-target').innerText()).trim();
  expect(target).not.toBe('');
  await page.mouse.up();

  // Either a Moment was added, or the notice is shown. Nothing silent.
  await expect.poll(async () => {
    const added = (await playlist(page)).length > before;
    const notice = (await page.getByTestId('timeline-notice').count()) > 0;
    return added || notice;
  }).toBe(true);
  if ((await playlist(page)).length === before) {
    await expect(page.getByTestId('timeline-notice')).toHaveText('This pattern plays inside a comp. Put it on a layer, then drag the comp here.');
  } else {
    await expect(page.locator('[data-moment-id][aria-selected="true"]')).toHaveCount(1);
  }
});

test('3a. a comp tab dragged onto the open Timeline adds a Moment and selects it', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  const second = tabs(page).nth(1);
  const id = (await second.getAttribute('data-comp-tab'))!;
  await drag(page, await centre(second), await at(page.locator('[data-testid="timeline-empty"], ' + MOMENTS).first(), 0.5, 0.5));
  await expect.poll(async () => (await playlist(page)).map((entry: any) => entry.id)).toEqual([`comp-${id}`]);
  await expect(page.getByTestId(`timeline-moment-comp-${id}`)).toHaveAttribute('aria-selected', 'true');
});

test('3b. a comp tab dragged onto the closed bar opens the Timeline with the new Moment selected', async ({ page }) => {
  await expect(page.getByTestId('timeline-body')).toHaveCount(0);
  const third = tabs(page).nth(2);
  const id = (await third.getAttribute('data-comp-tab'))!;
  await drag(page, await centre(third), await centre(page.getByTestId('timeline')));
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  await expect(page.getByTestId(`timeline-moment-comp-${id}`)).toHaveAttribute('aria-selected', 'true');
  expect((await playlist(page)).map((entry: any) => entry.id)).toEqual([`comp-${id}`]);
});

test('3c. on a narrow screen a comp tab dragged onto the Moment list adds and selects a Moment', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  // Start the list with one comp, then make the Timeline narrow.
  await drag(page, await centre(tabs(page).nth(1)), await at(page.locator('[data-testid="timeline-empty"], ' + MOMENTS).first(), 0.5, 0.5));
  await expect.poll(async () => (await playlist(page)).length).toBe(1);
  await page.setViewportSize({ width: 700, height: 900 });
  const list = page.getByTestId('timeline-list');
  await expect(list).toBeVisible();
  const third = tabs(page).nth(2);
  const id = (await third.getAttribute('data-comp-tab'))!;
  await expect(third).toBeVisible();
  await drag(page, await centre(third), await at(list, 0.5, 0.9));
  await expect.poll(async () => (await playlist(page)).length).toBe(2);
  expect((await playlist(page)).map((entry: any) => entry.id)).toContain(`comp-${id}`);
  await expect(page.getByTestId(`timeline-row-comp-${id}`)).toHaveAttribute('aria-selected', 'true');
});

// Put a swatch on a layer and a Moment in the Timeline that changes it, for the focus tests.
async function useSwatchEverywhere(page: Page) {
  // plasma onto layer 1 of the open comp g1.
  await rowOf(page, 'l1').click();
  await drag(page, await swatchPoint(page, 'plasma'), await centre(rowOf(page, 'l1')));
  await expect(chipOf(page, 'l1')).toHaveAttribute('data-pattern', 'plasma');
  // A Moment for comp g2, then plasma as a change inside it, through the Timeline's one-layer block.
  await page.getByTestId('timeline-toggle').click();
  await drag(page, await centre(tabs(page).nth(1)), await at(page.locator('[data-testid="timeline-empty"], ' + MOMENTS).first(), 0.5, 0.5));
  await expect.poll(async () => (await playlist(page)).length).toBe(1);
  await expect(page.getByTestId('timeline-moment-comp-g2')).toBeVisible();
  await drag(page, await swatchPoint(page, 'plasma'), await at(page.getByTestId('timeline-moment-comp-g2'), 0.5, 0.5));
  await expect.poll(async () => ((await playlist(page))[0].changes || []).length).toBe(1);
  // Back to the first comp, with nothing selected in it.
  await tabs(page).nth(0).click();
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(chipOf(page, 'l1')).toBeVisible();
}

test('4. clicking a swatch with nothing selected marks the layer chips and Moments that use it', async ({ page }) => {
  await useSwatchEverywhere(page);
  // Let go of the selection: ctrl-click the selected row.
  await rowOf(page, 'l1').click({ modifiers: ['Control'] });
  await expect(page.getByTestId('pattern-preview-none')).toHaveText('Click a swatch to preview it');
  await page.getByTestId('pattern-swatch-plasma').click();
  await expect(page.getByTestId('pattern-name')).toHaveText('Plasma');
  await expect(chipOf(page, 'l1')).toHaveAttribute('data-uses-swatch', 'true');
  await expect(chipOf(page, 'l2')).not.toHaveAttribute('data-uses-swatch', 'true');
  await expect(page.getByTestId('timeline-moment-comp-g2')).toHaveAttribute('data-uses-swatch', 'true');
  // Let go again: marks go.
  await page.getByTestId('pattern-swatch-plasma').click();
  await page.mouse.move(5, 5);
  await expect(chipOf(page, 'l1')).not.toHaveAttribute('data-uses-swatch', 'true');
  await expect(page.getByTestId('timeline-moment-comp-g2')).not.toHaveAttribute('data-uses-swatch', 'true');
});

test('5. the used-by names in Swatch options reveal a layer in another comp and a Moment in the Timeline', async ({ page }) => {
  await useSwatchEverywhere(page);
  // Use plasma in a layer of another comp (g3) as well.
  await tabs(page).nth(2).click();
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await rowOf(page, 'q1').click();
  await drag(page, await swatchPoint(page, 'plasma'), await centre(rowOf(page, 'q1')));
  await expect(chipOf(page, 'q1')).toHaveAttribute('data-pattern', 'plasma');
  // Back in g1, open the swatch's options.
  await tabs(page).nth(0).click();
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  await rowOf(page, 'l1').click();
  await page.getByTestId('pattern-swatch-plasma').dblclick();
  const dialog = page.getByTestId('swatch-options-dialog');
  await expect(dialog).toBeVisible();
  const names = dialog.getByTestId('swatch-where-name');
  await expect(names.first()).toBeVisible();

  // The layer in the other comp.
  const other = dialog.locator('[data-testid="swatch-where-name"][data-kind="layer"]', { hasText: 'All but one' }).first();
  await expect(other).toBeVisible();
  await other.click();
  await expect(tabs(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(rowOf(page, 'q1')).toHaveAttribute('aria-selected', 'true');
  await expect(rowOf(page, 'q1')).toBeInViewport();

  // The Moment.
  const moment = dialog.locator('[data-testid="swatch-where-name"][data-kind="moment"]').first();
  await expect(moment).toBeVisible();
  await page.getByTestId('timeline-toggle').click();
  await moment.click();
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  await expect(page.locator('[data-moment-id][aria-selected="true"]')).toHaveCount(1);
});

test('6. a layer chip dragged onto the Timeline adds a Moment or says why not; onto another layer row it copies the swatch', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  // l2 plays aurora (a coded pattern); drag its chip onto the Timeline.
  const before = (await playlist(page)).length;
  await rowOf(page, 'l2').click();
  await drag(page, await centre(chipOf(page, 'l2')), await at(page.locator('[data-testid="timeline-empty"], ' + MOMENTS).first(), 0.5, 0.5));
  await expect.poll(async () => {
    const added = (await playlist(page)).length > before;
    return added || (await page.getByTestId('timeline-notice').count()) > 0;
  }).toBe(true);
  expect((await playlist(page)).length).toBeGreaterThan(before);
  await expect(page.locator('[data-moment-id][aria-selected="true"]')).toHaveCount(1);

  // Chip onto another row: the swatch is copied there.
  await expect(chipOf(page, 'l3')).toHaveAttribute('data-pattern', 'ocean');
  await drag(page, await centre(chipOf(page, 'l2')), await centre(rowOf(page, 'l3')), { release: false });
  await expect(page.getByTestId('pattern-drag-target')).toContainText('Layer 3');
  await page.mouse.up();
  await expect(chipOf(page, 'l3')).toHaveAttribute('data-pattern', 'aurora');
  await expect.poll(async () => (await groupings(page)).groupings[0].layers[2].look.swatchId).toBe('aurora');
  expect((await groupings(page)).groupings[0].layers[1].look.swatchId).toBe('aurora');
});

test('7. a swatch carried over the Timeline shows New Moment, or Change at a time, in the ghost', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await drag(page, await centre(tabs(page).nth(1)), await at(page.locator('[data-testid="timeline-empty"], ' + MOMENTS).first(), 0.5, 0.5));
  await drag(page, await centre(tabs(page).nth(0)), await at(page.locator(MOMENTS), 0.99, 0.5));
  await expect.poll(async () => (await playlist(page)).length).toBe(2);
  await expect(page.getByTestId('timeline-layer-l1')).toBeVisible();

  await drag(page, await swatchPoint(page, 'plasma'), await at(page.locator(MOMENTS), 0.99, 0.5), { release: false });
  await expect(page.getByTestId('pattern-drag-target')).toHaveText('onto New Moment');
  await page.mouse.move(...(Object.values(await at(page.locator('[data-testid="timeline-layer-l1"] .tl-span'), 0.5)) as [number, number]), { steps: 6 });
  await expect(page.getByTestId('pattern-drag-target')).toHaveText(/^onto Change at 0:\d\d on Layer 1$/);
  await page.mouse.up();
  // And the drop did what it said.
  await expect.poll(async () => (await playlist(page)).some((entry: any) => (entry.changes || []).length > 0)).toBe(true);
});

test('8. deleting a comp asks in the comp menu and Keep it keeps it', async ({ page }) => {
  let dialogs = 0;
  page.on('dialog', async dialog => { dialogs += 1; await dialog.dismiss(); });
  const count = await tabs(page).count();
  await page.getByTestId('grouping-menu').click();
  await page.getByTestId('grouping-remove').click();
  await expect(page.getByTestId('comp-delete-ask')).toContainText('Delete the comp');
  await page.getByTestId('comp-delete-keep').click();
  await expect(page.getByTestId('comp-delete-ask')).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(count);
  expect((await groupings(page)).groupings).toHaveLength(count);
  expect(dialogs).toBe(0);
});
