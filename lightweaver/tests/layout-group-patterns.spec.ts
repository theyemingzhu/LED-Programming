import { test, expect, type Page } from '@playwright/test';
// More tests of what plays on a selection. They run with this file, so the lists of specs in package.json stay as they are.
import './patterns-ideas-adjust.cases';

// One pattern over a group or the whole piece, the square that hides it and brings it back,
// Mirror, Group and Clear, in the Layers panel. The rules are unit tested in src/lib/groupCover.test.js.

type Look = Record<string, string>;

// A tree: GPIO 15 on the right and GPIO 18 on the left, two branches each, and a trunk.
async function openTree(page: Page, stripLooks: Look = {}) {
  await page.route(/^https?:\/\/(lightweaver\.local|192\.168\.4\.1)\//, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.strips?.length === 1);
  await page.evaluate((looks: Look) => {
    const line = (count: number, from: number[], to: number[]) => Array.from({ length: count }, (_, i) => from.map((at, axis) => at + (to[axis] - at) * i / (count - 1)));
    const list: [string, string, number, number[][]][] = [
      ['strip-1', 'High right', 15, line(40, [430, 200], [560, 100])], ['strip-2', 'Low right', 15, line(26, [430, 320], [570, 280])],
      ['strip-3', 'High left', 18, line(40, [370, 200], [240, 100])], ['strip-4', 'Low left', 18, line(26, [370, 320], [230, 280])],
      ['strip-5', 'Trunk', 17, line(80, [400, 40], [400, 460])],
    ];
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3')!);
    const template = project.layout.strips[0];
    const outputs: any[] = [];
    const byPin = new Map<number, any[]>();
    const runs = list.map(([id, , pin, points]) => {
      const run = { id: `run-${id}`, type: 'strip', verified: false, source: { stripId: id, from: 0, to: points.length - 1 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null };
      let output = outputs.find(item => item.pin === pin);
      if (!output) outputs.push(output = { id: `out${pin}`, name: `Output ${pin}`, pin, runIds: [] });
      output.runIds.push(run.id);
      byPin.set(pin, [...(byPin.get(pin) || []), { stripId: id }]);
      return run;
    });
    project.layout.strips = list.map(([id, name, , points]) => ({
      ...template, id, name, x: 0, y: 0, pixelCount: points.length, svgLength: 300,
      pathData: points.map(([x, y], n) => `${n ? 'L' : 'M'} ${x.toFixed(2)} ${y.toFixed(2)}`).join(' '),
      pixels: points.map(([x, y]) => ({ x, y, index: 0 })),
    }));
    project.layout.wiring = { ...project.layout.wiring, runs, outputs };
    project.layout.symmetryOfferDismissed = true;
    project.layout.groupings = {
      version: 3, activeId: 'g1', swatches: {},
      groupings: [{
        id: 'g1', name: 'Comp 1', seeded: true, stripLooks: Object.fromEntries(Object.entries(looks).map(([id, swatchId]) => [id, { swatchId }])),
        layers: [15, 18, 17].map(pin => ({ id: `p${pin}`, name: `GPIO ${pin}`, mirrorOf: null, look: null, children: byPin.get(pin) })),
      }],
    };
    const saved = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', saved);
    localStorage.setItem('lw_autosave_v3_backup', saved);
  }, stripLooks);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layer-row-p15')).toBeVisible();
}

const square = (page: any, id: string) => page.getByTestId(`layer-effect-${id}`);
const says = async (page: any, id: string, state: string, pattern?: string) => {
  await expect(square(page, id)).toHaveAttribute('data-pattern-state', state);
  if (pattern) await expect(square(page, id)).toHaveAttribute('data-pattern', pattern);
};
const pick = (page: any, id: string) => page.getByTestId(`layer-row-${id}`).locator('.lyr-name').click();
const choose = (page: any, swatchId: string) => page.getByTestId(`pattern-swatch-${swatchId}`).click();

test('a pattern on a GPIO plays on everything under it; its square hides it and brings it back', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  await pick(page, 'p15');
  await choose(page, 'ocean');
  await says(page, 'p15', 'playing', 'ocean');
  await says(page, 'strip-1', 'waiting', 'fire');

  await square(page, 'p15').click();
  await says(page, 'p15', 'hidden', 'ocean');
  await says(page, 'strip-1', 'playing', 'fire');
  await square(page, 'p15').click();
  await says(page, 'p15', 'playing', 'ocean');
  await says(page, 'strip-1', 'waiting', 'fire');

  // A double-click opens the swatch and leaves the pattern as it was.
  await square(page, 'p15').dblclick();
  await expect(page.getByRole('dialog', { name: 'Swatch options' })).toBeVisible();
  await says(page, 'p15', 'playing', 'ocean');
  // Bringing the strip forward hides the pattern around it.
  await page.keyboard.press('Escape');
  await square(page, 'strip-1').click();
  await says(page, 'strip-1', 'playing', 'fire');
});

test('one pattern on Whole piece covers everything, a GPIO chosen after it plays on top, and Clear takes all patterns off', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  await page.getByTestId('layers-whole-piece').click();
  await choose(page, 'ocean');
  await says(page, 'whole', 'playing', 'ocean');
  await says(page, 'strip-1', 'waiting', 'fire');
  await expect(square(page, 'strip-5')).toHaveAttribute('data-pattern', 'ocean');
  await expect(page.getByTestId('layers-parts')).toContainText('playing 1 of');

  await pick(page, 'p17');
  await choose(page, 'aurora');
  await says(page, 'p17', 'playing', 'aurora');
  await says(page, 'whole', 'playing', 'ocean');
  await says(page, 'strip-1', 'waiting', 'fire');
  await square(page, 'p17').click();
  await says(page, 'p17', 'waiting', 'aurora');
  await square(page, 'whole').click();
  await says(page, 'whole', 'hidden', 'ocean');
  await says(page, 'strip-1', 'playing', 'fire');

  await page.getByTestId('layers-clear-patterns').click();
  for (const id of ['whole', 'p17', 'strip-1']) await says(page, id, 'none');
  await expect(page.getByTestId('layers-clear-patterns')).toBeDisabled();
  await expect(page.getByTestId('layer-row-p15')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await says(page, 'strip-1', 'playing', 'fire');
});

test('Mirror finds the other side from the drawing, and a second press unlinks it', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  const mirror = page.getByTestId('layer-mirror');
  await expect(mirror).toBeDisabled();
  await pick(page, 'p17');
  await expect(mirror).toBeDisabled();
  await expect(mirror).toHaveAttribute('title', /no other side found/);
  await pick(page, 'p15');
  await expect(mirror).toHaveAttribute('title', 'Mirror: GPIO 18 plays as the reflection of GPIO 15.');
  await mirror.click();
  await expect(page.getByTestId('layer-mirror-mark-p18')).toContainText('GPIO 15');
  await expect(mirror).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('layer-mirror-mark-p18')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.getByTestId('layer-mirror-mark-p18')).toContainText('GPIO 15');
  await mirror.click();
  await expect(page.getByTestId('layer-mirror-mark-p18')).toHaveCount(0);
});

test('Mirror then Undo keeps both selected GPIO layers intact for Group', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  await page.getByTestId('layer-arrow-p15').click();
  await pick(page, 'p15');
  await page.keyboard.press('Shift+ArrowDown');
  const pair = ['p15', 'p18'].map(id => page.getByTestId(`layer-row-${id}`));
  for (const row of pair) await expect(row).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('layer-mirror').click();
  await expect(page.getByTestId('layer-mirror-mark-p18')).toContainText('GPIO 15');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('layer-mirror-mark-p18')).toHaveCount(0);
  for (const row of pair) await expect(row).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('layer-group').click();
  await expect(page.locator('[data-testid^="layer-row-"]', { hasText: 'GPIO 15 + GPIO 18' })).toBeVisible();
  // A total alone also passes if the second layer emptied into the group as loose strips.
  await expect.poll(() => page.evaluate(() => {
    const { layers } = JSON.parse(localStorage.getItem('lw_autosave_v3')!).layout.groupings.groupings[0];
    return layers.map((row: any) => [row.name, row.group
      ? row.children.map((child: any) => [child.id, child.children?.map((strip: any) => strip.stripId)])
      : row.children.map((strip: any) => strip.stripId)]);
  })).toEqual([
    ['GPIO 15 + GPIO 18', [['p15', ['strip-1', 'strip-2']], ['p18', ['strip-3', 'strip-4']]]],
    ['GPIO 17', ['strip-5']],
  ]);
});

test('Group then Undo can group those same layers again without selecting loose strips', async ({ page }) => {
  await openTree(page);
  await page.getByTestId('layer-arrow-p15').click();
  await pick(page, 'p15');
  await page.keyboard.press('Shift+ArrowDown');
  const group = page.locator('[data-testid^="layer-row-"]', { hasText: 'GPIO 15 + GPIO 18' });
  await page.getByTestId('layer-group').click();
  await expect(group).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(group).toHaveCount(0);
  for (const id of ['p15', 'p18']) await expect(page.getByTestId('layer-row-' + id)).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('layer-group').click();
  await expect(group).toBeVisible();
  await expect(page.getByTestId('layer-row-p18')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(group).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(group).toHaveAttribute('aria-selected', 'true');
});

test('Shift+Down selects the next GPIO without moving either strip group, including after Group and Undo', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  const offsets = () => page.locator('[data-strip-path]').evaluateAll(paths =>
    paths.map(path => path.parentElement!.getAttribute('transform')));
  await expect(page.locator('[data-strip-path]')).toHaveCount(5);
  const before = await offsets();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const history = await undo.getAttribute('title');
  await page.getByTestId('layer-arrow-p15').click();
  await pick(page, 'p15');
  await expect(page.getByTestId('layer-row-p15')).toBeFocused();
  // Left on a folded top-level row is a no-op even though the tree has
  // nothing to do and does not call preventDefault for it.
  await page.keyboard.press('ArrowLeft');
  expect(await offsets()).toEqual(before);
  await page.keyboard.press('Shift+ArrowDown');
  for (const id of ['p15', 'p18']) await expect(page.getByTestId(`layer-row-${id}`)).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('layer-group').click();
  await expect(page.getByTestId('layer-row-p15')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('layer-row-p15')).toBeVisible();
  await expect(page.getByTestId('layer-row-p18')).toBeVisible();
  expect(await offsets()).toEqual(before);
  expect(await undo.getAttribute('title')).toEqual(history);

  // Shift+Down remains a 10-unit nudge on the canvas.
  await page.locator('.lw-viewport').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(offsets).toEqual(Array(5).fill('translate(0 10)'));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(offsets).toEqual(before);
});

test('Delete on a layer removes the row and leaves its physical strips on the canvas', async ({ page }) => {
  await openTree(page);
  await pick(page, 'p15');
  await expect(page.getByTestId('layer-row-p15')).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('layer-row-p15')).toHaveCount(0);
  await expect(page.locator('[data-strip-path]')).toHaveCount(5);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('layer-row-p15')).toBeVisible();
});

test('Group makes two GPIOs one closed row with one pattern, and Ungroup brings both back', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  await expect(page.getByTestId('layer-group')).toBeDisabled();
  await pick(page, 'p15');
  await page.getByTestId('layer-row-p18').locator('.lyr-name').click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('layer-group').click();
  const group = page.locator('[data-testid^="layer-row-"]', { hasText: 'GPIO 15 + GPIO 18' });
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(group.locator('.lyr-fx')).toHaveAttribute('data-pattern', 'fire');
  await expect(page.getByTestId('layer-row-p15')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('layer-row-p15')).toBeVisible();
  await expect(page.getByTestId('layer-row-p18')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(group.locator('.lyr-fx')).toHaveAttribute('data-pattern', 'fire');
  await group.locator('.lyr-name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Ungroup/ }).click();
  await expect(group).toHaveCount(0);
  await expect(page.getByTestId('layer-row-p18')).toBeVisible();
  await says(page, 'strip-1', 'playing', 'fire');
});

// The Adjust panel: one selection for both pages, one click for everything selected, and
// "only these" against "every". The rules are unit tested in src/lib/adjust.test.js.
const strip = (page: Page, id: string) => page.getByTestId(`layer-strip-${id}`);
const looks = (page: Page) => page.evaluate(() => {
  const { swatches, groupings: [comp] } = JSON.parse(localStorage.getItem('lw_autosave_v3')!).layout.groupings;
  const of = (id?: string) => (id ? { pattern: swatches[id]?.patternId || id, speed: swatches[id]?.speed ?? 1 } : null);
  return Object.fromEntries(['strip-1', 'strip-2', 'strip-3', 'strip-4', 'strip-5'].map(id => [id, of(comp.stripLooks?.[id]?.swatchId)]));
});

test('one click fills every selected strip, and the selection and its speed are the same on Patterns', async ({ page }) => {
  await openTree(page, { 'strip-3': 'ocean' });
  await strip(page, 'strip-1').click();
  await strip(page, 'strip-2').click({ modifiers: ['ControlOrMeta'] });
  await choose(page, 'ocean');
  const panel = page.getByTestId('motion-panel');
  await expect(panel.getByTestId('motion-target')).toHaveText('Ocean');
  await expect(panel.getByTestId('adjust-place')).toHaveText('2 strips');
  await expect.poll(async () => (await looks(page))['strip-2']?.pattern).toBe('ocean');

  // Only these two: the third strip that plays Ocean keeps its speed.
  await expect(panel.getByTestId('adjust-only')).toHaveAttribute('aria-pressed', 'true');
  await panel.getByTestId('adjust-speed').press('Home');
  await expect.poll(async () => (await looks(page))['strip-1']!.speed).toBeLessThan(0.5);
  const slow = (await looks(page))['strip-1']!.speed;
  expect((await looks(page))['strip-2']!.speed).toBe(slow);
  expect((await looks(page))['strip-3']).toEqual({ pattern: 'ocean', speed: 1 });

  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const tune = page.getByTestId('comp-tune-pane');
  await expect(tune.getByTestId('adjust-place')).toHaveText('2 strips');
  await expect(tune.getByTestId('comp-tuning-scope')).toHaveText('Ocean');
  // Every Ocean: the third strip follows.
  await tune.getByTestId('adjust-every').click();
  await tune.getByTestId('adjust-speed').press('End');
  await expect.poll(async () => (await looks(page))['strip-3']!.speed).toBeGreaterThan(1);
  expect((await looks(page))['strip-1']!.speed).toBe((await looks(page))['strip-3']!.speed);

  // A strip chosen on Patterns is the one selected back in Layout.
  await page.getByTestId('comp-strip-strip-4').click();
  await expect(tune.getByTestId('adjust-place')).toHaveText('Low left');
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await expect(page.getByTestId('motion-panel').getByTestId('adjust-place')).toHaveText('Low left');
  // The trunk is alone in its layer, so that layer's row stands for it.
  await strip(page, 'strip-5').click();
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  await expect(page.getByTestId('comp-label-p17')).toHaveAttribute('aria-selected', 'true');

  // Chosen on Patterns for a pattern, a row does not narrow what Wiring checks.
  await page.getByTestId('comp-strip-strip-4').click();
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await expect(page.getByTestId('motion-panel').getByTestId('adjust-place')).toHaveText('Low left');
  await page.getByTestId('mode-wiring').click();
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await expect(page.getByTestId('motion-panel')).toBeVisible();
  await expect(page.getByTestId('motion-panel').getByTestId('adjust-place')).toHaveCount(0);
});

test('a strip whose pattern is under another one says so, and brings its own to the front', async ({ page }) => {
  await openTree(page, { 'strip-1': 'fire' });
  await pick(page, 'p15');
  await choose(page, 'ocean');
  await strip(page, 'strip-1').click();
  await expect(page.getByTestId('adjust-covered')).toContainText('Ocean on GPIO 15 plays over this');
  await page.getByTestId('adjust-uncover').click();
  await says(page, 'strip-1', 'playing', 'fire');
  await expect(page.getByTestId('adjust-covered')).toHaveCount(0);
});
