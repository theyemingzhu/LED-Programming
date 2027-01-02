// The Timeline under the Layout canvas: Moments, fades, layer changes and the
// brightness line are edited in place and land in the project's playlist, the
// same store the Playlist screen shows.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const playlist = async (page: Page) => (await saved(page))?.devices?.standaloneController?.playlist || [];

// The starter already has strips in storage, even though the canvas is
// empty. Wait for the maker's geometry to be saved before editing the copy.
async function waitForSavedDrawing(page: Page) {
  await expect.poll(async () => {
    const layout = (await saved(page))?.layout;
    return layout?.starterPending === false ? layout.strips?.length : 0;
  }).toBeGreaterThan(0);
}

// A project with strips, four layers in the first comp, and two more comps.
async function seed(page: Page) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await waitForSavedDrawing(page);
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
        // Two layers, so its structure differs from Rings: arrangements with the same structure are merged into comps (lib/compColumns.js).
        { id: 'g3', name: 'Left and right', seeded: true, stripLooks: {}, layers: [
          { id: 'q1', name: 'All', mirrorOf: null, look: { swatchId: 'ocean' }, children: ids.filter((_, i) => i % 2 === 0).map(stripId => ({ stripId })) },
          { id: 'q2', name: 'Rest', mirrorOf: null, look: { swatchId: 'ocean' }, children: ids.filter((_, i) => i % 2 === 1).map(stripId => ({ stripId })) },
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

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}
const centre = async (locator: ReturnType<Page['locator']>) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};

test('the closed Timeline is one row; open, it holds Moments, fades, layer changes and brightness', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  const timeline = page.getByTestId('timeline');

  // Closed: one row about 26px tall.
  expect((await timeline.boundingBox())!.height).toBeLessThan(32);
  await expect(page.getByTestId('timeline-body')).toHaveCount(0);

  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-empty')).toContainText('Drag a comp or a swatch here to start a timeline.');

  // Two Moments from comps: one from the plus menu, one dragged from the Comps panel.
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-comp-g1').click();
  await expect(page.getByTestId('timeline-moment-comp-g1')).toBeVisible();
  const lane = (await page.getByTestId('timeline-moments').boundingBox())!;
  // A comp tab is lifted with the pointer (like a swatch) and the Timeline hears lw:timeline-comp-drop.
  const tabBox = (await page.getByTestId('grouping-g2').boundingBox())!;
  await page.mouse.move(tabBox.x + tabBox.width / 2, tabBox.y + tabBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(tabBox.x + tabBox.width / 2 + 12, tabBox.y + tabBox.height / 2 + 12, { steps: 3 });
  await page.mouse.move(lane.x + lane.width - 8, lane.y + 15, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('timeline-moment-comp-g2')).toBeVisible();
  await expect.poll(async () => (await playlist(page)).map((e: any) => e.id)).toEqual(['comp-g1', 'comp-g2']);

  // Resize the first Moment by its right edge: whole seconds.
  const first = page.getByTestId('timeline-moment-comp-g1');
  const before = (await first.boundingBox())!;
  const edge = await centre(page.getByTestId('timeline-edge-comp-g1'));
  await drag(page, { x: edge.x, y: edge.y }, { x: edge.x - before.width / 3, y: edge.y });
  await expect.poll(async () => (await playlist(page))[0].dwellSeconds).toBeLessThan(30);
  const length = (await playlist(page))[0].dwellSeconds;
  expect(Number.isInteger(length)).toBe(true);

  // Fade: drag the grip at the start of the second Moment.
  const grip = await centre(page.getByTestId('timeline-fade-comp-g2'));
  await drag(page, { x: grip.x, y: grip.y }, { x: grip.x + 60, y: grip.y });
  await expect.poll(async () => (await playlist(page))[1].fade?.ms).toBeGreaterThan(1500);
  const fadeMs = (await playlist(page))[1].fade.ms;
  expect(fadeMs % 500).toBe(0);

  // Select the first Moment: its four layers appear. Drop a swatch on a layer row at some time.
  // The left of a Moment holds its join (a new Moment arrives with a 6 s blend); click near its right end.
  await first.click({ position: { x: (await first.boundingBox())!.width - 24, y: 8 } });
  await expect(page.getByTestId('timeline-layer-l1')).toBeVisible();
  await expect(page.getByTestId('timeline-layer-l4')).toBeVisible();
  const swatch = page.locator('[data-testid^="pattern-swatch-"]:not([data-testid="pattern-swatch-none"])').nth(5);
  const swatchId = (await swatch.getAttribute('data-swatch-id'))!;
  const row = await centre(page.getByTestId('timeline-layer-l1').locator('.tl-span'));
  const from = await centre(swatch);
  await drag(page, { x: from.x, y: from.y }, { x: row.x + row.box.width / 4, y: row.y });
  await expect.poll(async () => ((await playlist(page))[0].changes || []).length).toBe(1);
  const change = (await playlist(page))[0].changes[0];
  expect(change).toMatchObject({ layerId: 'l1', swatchId, fadeMs: 4000 });
  expect(change.at % 5).toBe(0);
  await expect(page.getByTestId(`timeline-change-${change.id}`)).toBeVisible();

  // Brightness: click the line to add a point.
  const bright = page.getByTestId('timeline-brightness').locator('.tl-bright-span');
  const box = (await bright.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.08);
  await expect.poll(async () => ((await playlist(page))[0].brightness || []).length).toBe(1);
  expect((await playlist(page))[0].brightness[0].level).toBeGreaterThanOrEqual(90);

  // Pressing play shows the Timeline's picture on the canvas.
  await page.getByTestId('timeline-play').click();
  await expect(page.getByTestId('timeline-engaged')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('timeline-engaged')).toHaveCount(0);

  // Everything is in the stored project, and survives a reload.
  const stored = await playlist(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline-moment-comp-g2')).toBeVisible();
  const after = await playlist(page);
  expect(after[0].dwellSeconds).toBe(length);
  expect(after[0].changes).toEqual(stored[0].changes);
  expect(after[0].brightness).toEqual(stored[0].brightness);
  expect(after[1].fade).toEqual({ ms: fadeMs, kind: 'blend' });

  // The old Playlist address opens this same Timeline, tall, with the same Moments.
  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#screen=layout&time=open');
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  await expect(page.locator('[data-testid^="timeline-moment-comp-"]')).toHaveCount(2);
});

test('a wide clip carries a picture of the piece, the clip under the playhead is marked, and the closed bar names its clips', async ({ page }) => {
  await seed(page);
  await page.getByTestId('timeline-toggle').click();
  await page.getByTestId('timeline-empty-add').click();
  const clip = page.locator('.tl-moment').first();
  await expect(clip.locator('.tl-moment-pic canvas').first()).toBeVisible();
  await expect(clip).toHaveAttribute('data-now', 'true');
  for (const id of ['prev', 'play', 'next', 'record', 'fade-chip', 'make']) await expect(page.getByTestId(`timeline-${id}`)).toBeVisible();
  await page.getByTestId('timeline-toggle').click();
  await expect(page.locator('.tl-mini-cell[data-now] .tl-mini-name')).toBeVisible();
  await expect(page.getByTestId('timeline-record')).toBeVisible();
});

test('Make a timeline for me: pick Slow drift, use it, and the Moments with changes survive a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.getByTestId('timeline-make').click();
  await expect(page.getByTestId('timeline-make-panel')).toBeVisible();
  await expect(page.getByTestId('timeline-make-calm')).toBeVisible();
  await page.getByTestId('timeline-make-drift').click();
  await page.getByTestId('timeline-make-use').click();
  await expect(page.getByTestId('timeline-make-panel')).toHaveCount(0);
  await expect.poll(async () => (await playlist(page)).length).toBeGreaterThanOrEqual(3);
  const made = await playlist(page);
  expect(made.every((entry: any) => entry.type === 'comp' && entry.groupingId === 'g1')).toBe(true);
  expect(made.every((entry: any) => (entry.changes || []).length >= 2)).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId(`timeline-moment-${made[0].id}`)).toBeVisible();
  expect(await playlist(page)).toEqual(made);

  // With Moments already there, "Use this" asks first, in the same panel.
  await page.getByTestId('timeline-make').click();
  await page.getByTestId('timeline-make-use').click();
  await expect(page.getByTestId('timeline-make-confirm')).toHaveText(`Replace the ${made.length} Moments you have?`);
  await page.getByTestId('timeline-make-cancel').click();
  await expect(page.getByTestId('timeline-make-panel')).toBeVisible();
  expect(await playlist(page)).toEqual(made);

  // Vary this Moment: asks before replacing its changes, then gives it 2 or 3 new ones.
  await page.getByTestId('timeline-make-close').click();
  await page.getByTestId(`timeline-moment-${made[0].id}`).click({ button: 'right', position: { x: 30, y: 12 } });
  await page.getByTestId('timeline-menu-vary').click();
  await expect(page.getByTestId('timeline-vary-confirm')).toContainText(`Replace the ${made[0].changes.length} layer changes`);
  await page.getByTestId('timeline-vary-replace').click();
  await expect.poll(async () => JSON.stringify((await playlist(page))[0].changes)).not.toBe(JSON.stringify(made[0].changes));
  expect((await playlist(page))[0].changes.length).toBeGreaterThanOrEqual(2);
});

test('Wipe from the middle and a speed line are kept in the playlist across a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.getByTestId('timeline-toggle').click();
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-comp-g1').click();
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-comp-g2').click();
  const second = page.getByTestId('timeline-moment-comp-g2');
  await expect(second).toBeVisible();

  // Fade: Wipe, then its direction, from the same menu.
  await second.click({ button: 'right', position: { x: (await second.boundingBox())!.width - 40, y: 10 } });
  await page.getByTestId('timeline-menu-fade-wipe').click();
  await expect(page.getByTestId('timeline-menu-fade-wipe-dir-forward')).toBeVisible();
  await page.getByTestId('timeline-menu-fade-wipe-dir-out').click();
  await expect.poll(async () => (await playlist(page))[1].fade).toMatchObject({ kind: 'wipe', dir: 'out' });
  await expect(page.getByTestId('timeline-wedge-comp-g2')).toHaveAttribute('data-kind', 'wipe');

  // Speed: two points on the selected Moment's Speed row.
  await expect(page.getByTestId('timeline-speed')).toBeVisible();
  const span = page.getByTestId('timeline-speed').locator('.tl-speed-span');
  const box = (await span.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width * 0.25, box.y + box.height * 0.2);
  await page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height * 0.8);
  await expect.poll(async () => ((await playlist(page))[1].speed || []).length).toBe(2);
  const speed = (await playlist(page))[1].speed;
  expect(speed[0].rate).toBeGreaterThan(100);
  expect(speed[1].rate).toBeLessThan(100);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline-moment-comp-g2')).toBeVisible();
  const after = await playlist(page);
  expect(after[1].fade).toMatchObject({ kind: 'wipe', dir: 'out' });
  expect(after[1].speed).toEqual(speed);
});

test('Make a timeline for me: a length is shared by the Moments, and calm Moments ease to gallery pace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.getByTestId('timeline-make').click();
  await page.getByTestId('timeline-make-length-quarter').click();
  await expect(page.getByTestId('timeline-make-length-quarter')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('timeline-make-total')).toContainText('15 min');
  await page.getByTestId('timeline-make-use').click();
  await expect.poll(async () => (await playlist(page)).length).toBeGreaterThanOrEqual(3);
  const made = await playlist(page);
  const total = made.reduce((sum: number, entry: any) => sum + entry.dwellSeconds, 0);
  expect(Math.abs(total - 900)).toBeLessThanOrEqual(made.length * 10);
  // The comps play Ocean and Aurora at 1x, far faster than a wall wants: they are slowed.
  const comps = made.filter((entry: any) => entry.type === 'comp');
  expect(comps.length).toBeGreaterThan(0);
  for (const entry of comps) expect(entry.speed?.[0]?.rate).toBeLessThan(100);
});

test('Swatch options say the speed in seconds and offer gallery pace when it will look busy', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.getByTestId('pattern-swatch-aurora').click();
  await page.getByTestId('pattern-swatch-aurora').dblclick();
  await expect(page.getByTestId('swatch-options-dialog')).toBeVisible();
  const pace = page.getByTestId('swatch-options-dialog').getByTestId('look-pace');
  await expect(pace).toContainText('For display, try one wave every 24 s.');
  await expect(pace.getByTestId('look-gallery-pace')).toHaveText('Slow to gallery pace');
  await page.getByTestId('look-gallery-pace').click();
  await expect(pace).toHaveText('One wave every 24 s, calm.');
  await expect(page.getByTestId('look-gallery-pace')).toHaveCount(0);
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.swatches?.aurora?.speed).toBe(0.19);
});

// Scrubbing shows the same lights at the same time, whatever was under the
// playhead before. A comp Moment that names no comp (an entry kept from before
// comps became columns) plays the arrangement's first comp, as the card does,
// not whichever comp the last Moment opened.
test('scrubbing to a time shows the same lights from wherever the playhead came', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await waitForSavedDrawing(page);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const ids: string[] = project.layout.strips.map((strip: any) => strip.id);
    const layer = (n: number) => ({ id: `l${n}`, name: `Layer ${n}`, mirrorOf: null, look: { swatchId: 'fire' }, children: ids.filter((_, i) => i % 3 === n - 1).map(stripId => ({ stripId })) });
    const looksOf = (swatchId: string) => ({ l1: { swatchId }, l2: { swatchId }, l3: { swatchId } });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [
      { id: 'g1', name: 'Piece', seeded: true, stripLooks: {}, layers: [1, 2, 3].map(layer), overlayRows: [], columnId: 'c2',
        columns: [{ id: 'c1', name: 'Day', looks: looksOf('ocean'), stripLooks: {}, cells: {} }, { id: 'c2', name: 'Night', looks: looksOf('fire'), stripLooks: {}, cells: {} }] },
    ] };
    const cut = { ms: 0, kind: 'cut' };
    project.devices.standaloneController = { ...(project.devices.standaloneController || {}), playlist: [
      { id: 'comp-g1-c1', type: 'comp', groupingId: 'g1', columnId: 'c1', label: 'Day', dwellSeconds: 10, enabled: true, fade: cut },
      { id: 'comp-g1-c2', type: 'comp', groupingId: 'g1', columnId: 'c2', label: 'Night', dwellSeconds: 10, enabled: true, fade: cut },
      { id: 'comp-g1', type: 'comp', groupingId: 'g1', label: 'Kept', dwellSeconds: 10, enabled: true, fade: cut, changes: [{ id: 'x1', at: 20, layerId: 'l1', swatchId: 'fire', fadeMs: 0 }] },
    ] };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.goto('/#screen=layout&time=open', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline-ruler')).toBeVisible();
  const leds = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="led-cores-"] circle')].map(dot => dot.getAttribute('fill')).join(','));
  const scrubTo = async (seconds: number, clock: string) => {
    const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
    await page.mouse.click(ruler.x + ruler.width * (seconds / 30), ruler.y + ruler.height / 2);
    await expect(page.getByTestId('timeline-time')).toHaveText(clock);
  };
  // The playhead stands still between scrubs, so the same time is the same picture.
  const settled = async () => { let last = ''; await expect.poll(async () => { const now = await leds(); const same = now === last && now !== ''; last = now; return same; }, { intervals: [400] }).toBe(true); return last; };
  await scrubTo(5, '0:05 / 0:30');
  await scrubTo(25, '0:25 / 0:30');
  const fromDay = await settled();
  await scrubTo(15, '0:15 / 0:30');
  const night = await settled();
  await scrubTo(25, '0:25 / 0:30');
  expect(await settled()).toBe(fromDay);
  expect(fromDay).not.toBe(night);
});

// A Looks Moment (a pattern from the Patterns library) is drawn as its own
// pattern. It used to be drawn as the open comp, so scrubbing from Fire to
// Ocean left the canvas on Fire.
async function openLookMoments(page: Page, blendFromOcean = false) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await waitForSavedDrawing(page);
  await page.evaluate(blendFromOcean => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const ids: string[] = project.layout.strips.map((strip: any) => strip.id);
    const layer = (n: number) => ({ id: `l${n}`, name: `Layer ${n}`, mirrorOf: null, look: { swatchId: 'fire' }, children: ids.filter((_, i) => i % 2 === n - 1).map(stripId => ({ stripId })) });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [
      { id: 'g1', name: 'Piece', seeded: true, stripLooks: {}, layers: [1, 2].map(layer) },
    ] };
    const cut = { ms: 0, kind: 'cut' };
    project.devices.standaloneController = { ...(project.devices.standaloneController || {}), playlist: [
      { id: 'fire', type: 'pattern', patternId: 'fire', groupingId: 'g1', label: 'Fire', dwellSeconds: 10, enabled: true, fade: cut },
      { id: 'ocean', type: 'pattern', patternId: 'ocean', groupingId: 'g1', label: 'Ocean', dwellSeconds: 10, enabled: true, fade: cut },
    ] };
    if (blendFromOcean) {
      const moments = project.devices.standaloneController.playlist.reverse();
      moments[1].fade = { ms: 4000, kind: 'blend' };
    }
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, blendFromOcean);
  await page.goto('/#screen=layout&time=open', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline-ruler')).toBeVisible();
  // Red against blue, summed over the LEDs: Fire is red, Ocean is blue.
  const tint = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="led-cores-"] circle')].reduce((sum, dot) => {
    const [r, , b] = (dot.getAttribute('fill')?.match(/\d+/g) || ['0', '0', '0']).map(Number);
    return sum + r - b;
  }, 0));
  const scrubTo = async (seconds: number, clock: string) => {
    const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
    await page.mouse.click(ruler.x + ruler.width * (seconds / 20), ruler.y + ruler.height / 2);
    await expect(page.getByTestId('timeline-time')).toHaveText(clock);
  };
  return { tint, scrubTo };
}

test('scrubbing across Looks Moments shows each Moment\'s own pattern', async ({ page }) => {
  const { tint, scrubTo } = await openLookMoments(page);
  await scrubTo(4, '0:04 / 0:20');
  await expect.poll(tint).toBeGreaterThan(0);
  await scrubTo(15, '0:15 / 0:20');
  await expect.poll(tint).toBeLessThan(0);
  await scrubTo(5, '0:05 / 0:20');
  await expect.poll(tint).toBeGreaterThan(0);
});

// Fail just Ocean inside the real isolated renderer. The ordinary Layout
// preview still has a healthy Fire pattern and must not own this Retry.
async function failOcean(page: Page) {
  return page.evaluate(async () => {
    const { getPatternById } = await import('/src/lib/patternRegistry.js');
    const ocean = getPatternById('ocean');
    const saved = ocean.code;
    ocean.code = 'return [;';
    return saved;
  });
}

test('a stopped Moment reports the failure and Retry draws the selected pattern in place', async ({ page }) => {
  const { tint, scrubTo } = await openLookMoments(page);
  await scrubTo(4, '0:04 / 0:20');
  await expect.poll(tint).toBeGreaterThan(0);
  const original = await failOcean(page);
  await scrubTo(15, '0:15 / 0:20');
  const status = page.getByTestId('layout-preview-error');
  await expect(status).toContainText('Light preview stopped', { timeout: 5000 });
  await expect.poll(tint).toBeGreaterThan(0);
  // Don't publish a source change event. Only the button can resume the frame.
  await page.evaluate(async code => {
    const { getPatternById } = await import('/src/lib/patternRegistry.js');
    getPatternById('ocean').code = code;
  }, original);
  await status.getByRole('button', { name: 'Retry' }).click();
  await expect(status).toHaveCount(0);
  await expect(page.getByTestId('timeline-time')).toHaveText('0:15 / 0:20');
  await expect.poll(tint).toBeLessThan(0);
});

test('an outgoing pattern failure is visible only while its blend is on screen', async ({ page }) => {
  const { tint, scrubTo } = await openLookMoments(page, true);
  await scrubTo(15, '0:15 / 0:20');
  await expect.poll(tint).toBeGreaterThan(0);
  await failOcean(page);
  const status = page.getByTestId('layout-preview-error');
  await scrubTo(11, '0:11 / 0:20');
  await expect(status).toContainText('Light preview stopped');
  await scrubTo(16, '0:16 / 0:20');
  await expect(status).toHaveCount(0);
  await expect.poll(tint).toBeGreaterThan(0);
  await scrubTo(11, '0:11 / 0:20');
  await expect(status).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(status).toHaveCount(0);
});

// A saved look Moment is drawn with its own patterns. It used to be drawn as
// the open comp under "Studio cannot draw this saved look here".
test('scrubbing across saved look Moments shows each look, with no note over the comps', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const cut = { ms: 0, kind: 'cut' };
    const controller = project.devices.standaloneController;
    controller.looks = [
      { id: 'warm', label: 'Warm', defaultLook: { patternId: 'fire' }, sectionLooks: {} },
      { id: 'cool', label: 'Cool', defaultLook: { patternId: 'ocean' }, sectionLooks: {} },
    ];
    controller.playlist = [
      { id: 'combo-warm', type: 'combo', lookId: 'warm', label: 'Warm', dwellSeconds: 10, enabled: true, fade: cut },
      { id: 'combo-cool', type: 'combo', lookId: 'cool', label: 'Cool', dwellSeconds: 10, enabled: true, fade: cut },
    ];
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.goto('/#screen=layout&time=open', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline-ruler')).toBeVisible();
  const tint = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="led-cores-"] circle')].reduce((sum, dot) => {
    const [r, , b] = (dot.getAttribute('fill')?.match(/\d+/g) || ['0', '0', '0']).map(Number);
    return sum + r - b;
  }, 0));
  const scrubTo = async (seconds: number, clock: string) => {
    const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
    await page.mouse.click(ruler.x + ruler.width * (seconds / 20), ruler.y + ruler.height / 2);
    await expect(page.getByTestId('timeline-time')).toHaveText(clock);
  };
  await scrubTo(4, '0:04 / 0:20');
  await expect.poll(tint).toBeGreaterThan(0);
  await scrubTo(15, '0:15 / 0:20');
  await expect.poll(tint).toBeLessThan(0);
  await scrubTo(5, '0:05 / 0:20');
  await expect.poll(tint).toBeGreaterThan(0);
  await expect(page.getByTestId('timeline-notice')).toHaveCount(0);
  await expect(page.getByTestId('timeline-preview-note')).toHaveCount(0);
});

// The newest choice leads: scrubbing hands the canvas to the Timeline, and a
// comp chip clicked by hand takes it back, so the canvas shows that comp.
test('a comp chip clicked by hand takes the canvas back from the Timeline', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const ids: string[] = project.layout.strips.map((strip: any) => strip.id);
    const looksOf = (swatchId: string) => ({ l1: { swatchId } });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [
      { id: 'g1', name: 'Piece', seeded: true, stripLooks: {}, overlayRows: [], columnId: 'c1',
        layers: [{ id: 'l1', name: 'All', mirrorOf: null, look: { swatchId: 'fire' }, children: ids.map(stripId => ({ stripId })) }],
        columns: [{ id: 'c1', name: 'Warm', looks: looksOf('fire'), stripLooks: {}, cells: {} }, { id: 'c2', name: 'Cool', looks: looksOf('ocean'), stripLooks: {}, cells: {} }] },
    ] };
    const cut = { ms: 0, kind: 'cut' };
    project.devices.standaloneController = { ...(project.devices.standaloneController || {}), playlist: [
      { id: 'comp-g1-c1', type: 'comp', groupingId: 'g1', columnId: 'c1', label: 'Warm', dwellSeconds: 10, enabled: true, fade: cut },
      { id: 'comp-g1-c2', type: 'comp', groupingId: 'g1', columnId: 'c2', label: 'Cool', dwellSeconds: 10, enabled: true, fade: cut },
    ] };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.goto('/#screen=layout&time=open', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('timeline-ruler')).toBeVisible();
  const tint = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="led-cores-"] circle')].reduce((sum, dot) => {
    const [r, , b] = (dot.getAttribute('fill')?.match(/\d+/g) || ['0', '0', '0']).map(Number);
    return sum + r - b;
  }, 0));
  // On Cool in the Timeline: the canvas is blue and the Timeline leads.
  const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
  await page.mouse.click(ruler.x + ruler.width * 0.75, ruler.y + ruler.height / 2);
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-engaged', 'true');
  await expect.poll(tint).toBeLessThan(0);
  // Warm, clicked by hand: the Timeline lets go and the canvas plays Warm.
  await page.getByTestId('comp-head-c1').click();
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-engaged', 'false');
  await expect.poll(tint).toBeGreaterThan(0);
  // A scrub takes it back.
  const again = (await page.getByTestId('timeline-ruler').boundingBox())!;
  await page.mouse.click(again.x + again.width * 0.75, again.y + again.height / 2);
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-engaged', 'true');
  await expect.poll(tint).toBeLessThan(0);
});

test('the first Add a Moment press stays on the button while the empty Timeline opens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  const timeline = page.getByTestId('timeline');
  await expect(timeline).toHaveAttribute('data-open', 'false');
  // A locator click waits for motion to finish. Keep the first usable point
  // instead, like a pointer that stays still from press through release.
  const first = await timeline.evaluateHandle(root => {
    const point = { x: 0, y: 0 };
    const watch = new MutationObserver(() => {
      const add = root.querySelector('[data-testid="timeline-add"]');
      if (!add) return;
      const box = add.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      if (!add.contains(document.elementFromPoint(x, y))) return;
      Object.assign(point, { x, y });
      watch.disconnect();
    });
    watch.observe(root, { childList: true, subtree: true });
    return point;
  });
  await page.getByTestId('timeline-toggle').click();
  const { x, y } = await first.jsonValue();
  expect(x).toBeGreaterThan(0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(timeline).not.toHaveAttribute('data-gliding', 'true');
  const add = page.getByTestId('timeline-add');
  const overAdd = await add.evaluate((button, p) => button.contains(document.elementFromPoint(p.x, p.y)), { x, y });
  await page.mouse.up();
  expect(overAdd).toBe(true);
  await page.getByTestId('timeline-add-comp-g1').click();
  await expect(page.getByTestId('timeline-moment-comp-g1')).toBeVisible();
  await expect.poll(async () => (await playlist(page)).map((entry: any) => entry.id)).toEqual(['comp-g1']);
});

test('a join is an object: new Moments arrive with a 6 s blend, its mark chooses the kind, its edge the length, and the loop seam edits the first Moment', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.getByTestId('timeline-toggle').click();
  for (const id of ['g1', 'g2']) { await page.getByTestId('timeline-add').click(); await page.getByTestId(`timeline-add-comp-${id}`).click(); }
  await expect.poll(async () => (await playlist(page)).map(entry => entry.fade)).toEqual([{ ms: 6000, kind: 'blend' }, { ms: 6000, kind: 'blend' }]);

  // The mark opens icon buttons; Dissolve is one press, Wipe turns through its directions.
  await page.getByTestId('timeline-join-comp-g2').click();
  await expect(page.getByTestId('timeline-join-menu')).toBeVisible();
  await page.getByTestId('timeline-join-kind-dissolve').click();
  await expect.poll(async () => (await playlist(page))[1].fade).toMatchObject({ kind: 'dissolve', ms: 6000 });
  await expect(page.getByTestId('timeline-wedge-comp-g2')).toHaveAttribute('data-kind', 'dissolve');
  await page.getByTestId('timeline-join-kind-wipe').click();
  await page.getByTestId('timeline-join-kind-wipe').click();
  await expect.poll(async () => (await playlist(page))[1].fade).toMatchObject({ kind: 'wipe', dir: 'back' });
  await page.getByTestId('timeline-join-kind-cut').click();
  await expect.poll(async () => (await playlist(page))[1].fade).toMatchObject({ kind: 'cut', ms: 0 });
  await page.keyboard.press('Escape');

  // The right edge of the band sets the length.
  await page.getByTestId('timeline-join-comp-g2').click();
  await page.getByTestId('timeline-join-kind-blend').click();
  await page.keyboard.press('Escape');
  const grip = await centre(page.getByTestId('timeline-fade-comp-g2'));
  await drag(page, { x: grip.x, y: grip.y }, { x: grip.x + 60, y: grip.y });
  await expect.poll(async () => (await playlist(page))[1].fade.ms).toBeGreaterThan(6000);

  // With the show on repeat the first Moment carries the join from the last one: the loop seam.
  const seam = page.getByTestId('timeline-wedge-comp-g1');
  await expect(seam).toHaveAttribute('data-seam', 'true');
  await page.getByTestId('timeline-join-comp-g1').click();
  await page.getByTestId('timeline-join-kind-dark').click();
  await expect.poll(async () => (await playlist(page))[0].fade).toMatchObject({ kind: 'dark' });
});

test('the layer rows run across every Moment, name the pattern on every bar, and draw a layer that does not change as one bar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.getByTestId('timeline-toggle').click();
  for (const id of ['g1', 'g1']) { await page.getByTestId('timeline-add').click(); await page.getByTestId(`timeline-add-comp-${id}`).click(); }
  await expect(page.getByTestId('timeline-layer-l1')).toBeVisible();
  // Two Moments of one comp: each layer is a single bar across both.
  await expect(page.getByTestId('timeline-layer-l1').getByTestId('timeline-bar-l1')).toHaveCount(1);
  const row = (await page.getByTestId('timeline-layer-l1').locator('.tl-track').boundingBox())!;
  const bar = (await page.getByTestId('timeline-bar-l1').first().boundingBox())!;
  expect(bar.width).toBeGreaterThan(row.width * 0.9);
});

test('the whole show has its brightness and speed drawn, the zoom goes back to fit, and a short window keeps the Timeline buttons free', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await seed(page);
  await page.getByTestId('timeline-toggle').click();
  await page.getByTestId('timeline-empty-add').click();
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-comp-g2').click();
  // Every Moment has a line; the one that is not selected is quiet and a click on it selects it.
  await page.getByTestId('timeline-moment-comp-g2').click({ position: { x: 200, y: 8 } });
  const rest = page.getByTestId('timeline-brightness').locator('.tl-curve-rest');
  await expect(rest).toHaveCount(1);
  await rest.click();
  await expect(page.getByTestId('timeline-moment-comp-g1')).toHaveAttribute('aria-selected', 'true');
  // Fit is one press, and rests when the show already fits.
  await expect(page.getByTestId('timeline-zoom-fit')).toBeDisabled();
  await page.getByTestId('timeline-zoom').fill('20');
  await page.getByTestId('timeline-zoom-fit').click();
  await expect(page.getByTestId('timeline-zoom')).toHaveValue('0');
  // The drawing tools reach down here on a short window; the Timeline's own button still answers.
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-body')).toHaveCount(0);
});
