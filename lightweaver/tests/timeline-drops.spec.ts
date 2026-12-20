// What the Timeline does with things carried to it. The events are the ones the
// Layers panel sends (lw:drag-over, lw:timeline-swatch-drop, lw:timeline-comp-drop,
// lw:timeline-reveal, lw:swatch-focus); the spec sends them itself.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const playlist = async (page: Page) => (await saved(page))?.devices?.standaloneController?.playlist || [];

// A project with strips, four layers in the first comp, and two more comps.
async function seed(page: Page) {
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
      version: 3, activeId: 'g1', swatches: { s1: { patternId: 'ocean', name: 'Slow ocean', speed: 0.5, brightness: 1, hueShift: 30 }, s2: { patternId: 'ocean', name: 'Breathing', speed: 1, brightness: 1, hueShift: 0, feel: 'breathe' } },
      groupings: [
        { id: 'g1', name: 'By GPIO', seeded: true, stripLooks: {}, layers: [1, 2, 3, 4].map(layer) },
        { id: 'g2', name: 'Rings', seeded: true, stripLooks: {}, layers: [{ id: 'r1', name: 'All', mirrorOf: null, look: { swatchId: 'aurora' }, children: ids.map(stripId => ({ stripId })) }] },
        { id: 'g3', name: 'Left and right', seeded: true, stripLooks: {}, layers: [{ id: 'q1', name: 'All', mirrorOf: null, look: { swatchId: 'ocean' }, children: ids.map(stripId => ({ stripId })) }] },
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


type Where = { selector: string; fx?: number; fy?: number };
// Send an event at a point inside an element (fx, fy are fractions of its box).
async function send(page: Page, name: string, detail: Record<string, unknown>, where: Where) {
  // The target may only just be rendering after the previous drop.
  await page.locator(where.selector).first().waitFor({ state: 'visible' });
  return page.evaluate(({ name, detail, where }) => {
    const element = document.querySelector(where.selector) as HTMLElement;
    const box = element.getBoundingClientRect();
    const full: any = { ...detail, element, x: box.left + box.width * (where.fx ?? 0.5), y: box.top + box.height * (where.fy ?? 0.5), reply: '' };
    window.dispatchEvent(new CustomEvent(name, { detail: full }));
    return full.reply as string;
  }, { name, detail, where });
}
const MOMENTS = '[data-testid="timeline-moments"]';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
});

test('a comp dropped on the closed bar opens the Timeline and selects the new Moment', async ({ page }) => {
  await expect(page.getByTestId('timeline-body')).toHaveCount(0);
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g2' }, { selector: '[data-testid="timeline"]' });
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  await expect(page.getByTestId('timeline-moment-comp-g2')).toHaveAttribute('aria-selected', 'true');
  expect((await playlist(page)).map((entry: any) => entry.id)).toEqual(['comp-g2']);
  // A second comp lands where it was dropped: at the front.
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g1' }, { selector: MOMENTS, fx: 0.02 });
  await expect(page.getByTestId('timeline-moment-comp-g1')).toHaveAttribute('aria-selected', 'true');
  expect((await playlist(page)).map((entry: any) => entry.id)).toEqual(['comp-g1', 'comp-g2']);
});

test('a comp dropped on the empty box starts a timeline', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-empty')).toContainText('Drag a comp or a swatch here to start a timeline.');
  const reply = await send(page, 'lw:drag-over', { kind: 'comp' }, { selector: '[data-testid="timeline-empty"]' });
  expect(reply).toBe('New Moment');
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g1' }, { selector: '[data-testid="timeline-empty"]' });
  await expect(page.getByTestId('timeline-moment-comp-g1')).toHaveAttribute('aria-selected', 'true');
});

test('a swatch dropped as a Moment keeps its settings and name; one that needs a comp says so', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g1' }, { selector: '[data-testid="timeline-empty"]' });
  await expect(page.getByTestId('timeline-moment-comp-g1')).toBeVisible();

  await send(page, 'lw:timeline-swatch-drop', { swatchId: 's1' }, { selector: MOMENTS, fx: 0.99 });
  await expect.poll(async () => (await playlist(page)).length).toBe(2);
  const entry = (await playlist(page))[1];
  expect(entry).toMatchObject({ type: 'pattern', patternId: 'ocean', label: 'Slow ocean', tuning: { speed: 0.5, hueShift: 30, brightness: 1 } });
  await expect(page.getByTestId(`timeline-moment-${entry.id}`)).toHaveAttribute('aria-selected', 'true');

  await send(page, 'lw:timeline-swatch-drop', { swatchId: 's2' }, { selector: MOMENTS, fx: 0.99 });
  await expect(page.getByTestId('timeline-notice')).toHaveText('This pattern plays inside a comp. Put it on a layer, then drag the comp here.');
  expect(await playlist(page)).toHaveLength(2);
});

test('while carrying, the Timeline says where it will land and marks the place', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g2' }, { selector: '[data-testid="timeline-empty"]' });
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g1' }, { selector: MOMENTS, fx: 0.99 });
  await expect(page.getByTestId('timeline-layer-l1')).toBeVisible();

  expect(await send(page, 'lw:drag-over', { kind: 'swatch' }, { selector: MOMENTS, fx: 0.99 })).toBe('New Moment');
  await expect(page.locator('.tl-insert')).toHaveCount(1);
  // Over a layer row: the time and the layer's name.
  const reply = await send(page, 'lw:drag-over', { kind: 'swatch' }, { selector: '[data-testid="timeline-layer-l1"] .tl-span', fx: 0.5 });
  expect(reply).toMatch(/^Change at 0:\d\d on Layer 1$/);
  await expect(page.locator('[data-testid="timeline-layer-l1"] .tl-span.is-drop-over')).toHaveCount(1);
  await expect(page.locator('.tl-insert')).toHaveCount(0);
  // Over a comp block with one layer: the change there.
  const middle = await send(page, 'lw:drag-over', { kind: 'swatch' }, { selector: '[data-testid="timeline-moment-comp-g2"]', fx: 0.5 });
  expect(middle).toMatch(/^Change at 0:\d\d on All$/);
  // Several layers: a tip. An overlay: no answer.
  expect(await send(page, 'lw:drag-over', { kind: 'swatch' }, { selector: '[data-testid="timeline-moment-comp-g1"]', fx: 0.5 })).toBe('Drop on a layer row');
  expect(await send(page, 'lw:drag-over', { kind: 'overlay' }, { selector: MOMENTS })).toBe('');
  // The end of a carry clears the marks.
  await send(page, 'lw:drag-over', { kind: null }, { selector: MOMENTS });
  await expect(page.locator('.tl-insert')).toHaveCount(0);
  await expect(page.locator('.is-drop-over')).toHaveCount(0);
});

test('a swatch on the middle of a one-layer comp block adds the change and selects it; several layers get a tip', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g2' }, { selector: '[data-testid="timeline-empty"]' });
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g1' }, { selector: MOMENTS, fx: 0.99 });
  const g2 = page.getByTestId('timeline-moment-comp-g2');
  await g2.click({ position: { x: (await g2.boundingBox())!.width - 24, y: 4 } }); // the left holds its join

  await send(page, 'lw:timeline-swatch-drop', { swatchId: 's1' }, { selector: '[data-testid="timeline-moment-comp-g1"]', fx: 0.5 });
  await expect(page.getByTestId('timeline-notice')).toHaveText('Drop on a layer row');
  await expect(page.getByTestId('timeline-moment-comp-g1')).toHaveAttribute('aria-selected', 'true');
  expect((await playlist(page))[1].changes || []).toHaveLength(0);

  await send(page, 'lw:timeline-swatch-drop', { swatchId: 's1' }, { selector: '[data-testid="timeline-moment-comp-g2"]', fx: 0.5 });
  await expect.poll(async () => ((await playlist(page))[0].changes || []).length).toBe(1);
  expect((await playlist(page))[0].changes[0]).toMatchObject({ layerId: 'r1', swatchId: 's1' });
  await expect(page.getByTestId('timeline-moment-comp-g2')).toHaveAttribute('aria-selected', 'true');
  expect((await playlist(page)).map((entry: any) => entry.id)).toEqual(['comp-g2', 'comp-g1']);
});

test('double-click opens what a Moment plays', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g2' }, { selector: '[data-testid="timeline-empty"]' });
  await send(page, 'lw:timeline-swatch-drop', { swatchId: 'ocean' }, { selector: MOMENTS, fx: 0.99 });
  await expect(page.getByTestId('timeline-moment-ocean')).toBeVisible();
  // A pattern opens Tune, which says it shows on the card only.
  await page.getByTestId('timeline-moment-ocean').dblclick({ position: { x: 150, y: 20 } });
  await expect(page.getByTestId('timeline-tune')).toBeVisible();
  await expect(page.getByTestId('timeline-tune')).toContainText('Hue');
  await expect(page.getByTestId('timeline-tune-note')).toHaveText('Shows on the card, not in this preview.');
  await page.keyboard.press('Escape');
  // A comp opens in Layers with the Moment selected.
  // Open another comp first, so the double-click has something to change.
  await page.getByRole('tab', { name: 'By GPIO' }).click();
  await expect.poll(async () => (await saved(page)).layout.groupings.activeId).toBe('g1');
  await page.getByTestId('timeline-moment-comp-g2').dblclick({ position: { x: 150, y: 20 } });
  await expect(page.getByTestId('timeline-moment-comp-g2')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await saved(page)).layout.groupings.activeId).toBe('g2');
});

test('the swatch in focus marks the Moments that play it, open or closed; reveal selects a Moment', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g2' }, { selector: '[data-testid="timeline-empty"]' });
  await send(page, 'lw:timeline-comp-drop', { groupingId: 'g1' }, { selector: MOMENTS, fx: 0.99 });
  await send(page, 'lw:timeline-swatch-drop', { swatchId: 's1' }, { selector: '[data-testid="timeline-moment-comp-g2"]', fx: 0.5 });
  await expect.poll(async () => ((await playlist(page))[0].changes || []).length).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:swatch-focus', { detail: { swatchId: 's1' } })));
  await expect(page.locator('.tl-moment[data-uses-swatch]')).toHaveCount(1);
  await expect(page.getByTestId('timeline-moment-comp-g2')).toHaveAttribute('data-uses-swatch', 'true');
  await page.getByTestId('timeline-toggle').click();
  await expect(page.locator('.tl-mini-cell[data-uses-swatch]')).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:swatch-focus', { detail: { swatchId: null } })));
  await expect(page.locator('[data-uses-swatch]')).toHaveCount(0);

  // Reveal opens the closed Timeline on the Moment.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw:timeline-reveal', { detail: { groupingId: 'g1' } })));
  await expect(page.getByTestId('timeline-body')).toBeVisible();
  await expect(page.getByTestId('timeline-moment-comp-g1')).toHaveAttribute('aria-selected', 'true');
});

test('the words: Looks in the add menu, Hue in Tune', async ({ page }) => {
  await page.getByTestId('timeline-toggle').click();
  await page.getByTestId('timeline-add').click();
  await expect(page.getByTestId('timeline-add-menu')).toContainText('Looks');
  await expect(page.getByTestId('timeline-add-menu')).not.toContainText('Looks from the card');
});
