import { test, expect } from '@playwright/test';
import { waitForSavedRings } from './helpers/saved-rings';
import type { Page } from '@playwright/test';
import { installReplacementFixture } from './harness/replacementFixture';

// One list of comps on Layout and Patterns: a pattern goes on the whole piece,
// plus locks in the comp you like and carries on in a copy, a locked comp never
// changes, and a look saved before comps opens as one (lib/compLock.js, lib/lookToComp.js).

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const grouping = async (page: Page, index = 0) => (await saved(page))?.layout?.groupings?.groupings?.[index];

async function seed(page: Page) {
  await page.route(/^https?:\/\/(lightweaver\.local|192\.168\.4\.1)\//, route => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await waitForSavedRings(page);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const [first, ...rest] = project.layout.strips.map((strip: any) => ({ stripId: strip.id }));
    const layer = (id: string, name: string, swatchId: string, children: any[]) => ({ id, name, mirrorOf: null, look: { swatchId }, children });
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [
      { id: 'g1', name: 'Comp 1', seeded: true, stripLooks: {}, layers: [layer('l1', 'Inside', 'ocean', [first]), layer('l2', 'Outside', 'plasma', rest)] },
      { id: 'g2', name: 'By GPIO', seeded: true, stripLooks: {}, layers: [layer('m1', 'GPIO 1', 'rainbow', [first, ...rest])] },
    ] };
    project.devices.standaloneController = { ...project.devices.standaloneController,
      looks: [{ id: 'winter', label: 'Winter fire', defaultLook: { patternId: 'fire', speed: 1, brightness: 1, hueShift: 0 }, sectionLooks: {} }] };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('comp-label-l1')).toBeVisible();
}

const pick = async (page: Page, name: string) => {
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(name);
  await page.locator('.pmcard').first().click();
};

test('opening a project without comps keeps the installed sections until a deliberate edit', async ({ page }, info) => {
  const { card, project } = await installReplacementFixture(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  const row = page.getByTestId('layer-row-l1');
  await expect(row).toContainText('GPIO 15');
  const size = async () => (await grouping(page))?.layers?.length || 0;
  await row.locator('.lyr-name').click();
  await page.waitForTimeout(1_350);
  expect((await saved(page)).id).toBe(project.id);
  expect(await size()).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_keep_on_piece_v1') || '[]'))).not.toContain(project.id);
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
  await page.getByTestId('what-plays').click();
  await expect(page.getByTestId('what-plays-source')).toContainText('original sections');
  await expect(page.getByTestId('what-plays-panel')).toContainText('Editing these rows creates a comp');
  await page.screenshot({ path: info.outputPath('before-first-pattern.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('what-plays-panel')).not.toBeVisible();

  const choose = () => page.getByTestId('pattern-swatch-plasma').click();
  await choose();
  await expect.poll(size).toBe(4);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(size).toBe(0);
  await expect(row).toContainText('GPIO 15');
  await row.locator('.lyr-name').click();
  await choose();
  await expect.poll(size).toBe(4);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  await expect(page.getByTestId('comp-cell-c1-l1')).toHaveAttribute('data-swatch-id', 'plasma');
  await expect(page.getByTestId('comp-cell-c1-l2')).not.toHaveAttribute('data-swatch-id', 'plasma');
  await page.screenshot({ path: info.outputPath('after-first-pattern.png') });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('comp-cell-c1-l1')).toHaveAttribute('data-swatch-id', 'plasma');
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
});

test('a pattern goes on the whole piece, and its square brings the own patterns back', async ({ page }) => {
  await seed(page);
  await expect(page.getByTestId('comp-cell-c1-whole')).toContainText('Click a pattern');
  await pick(page, 'Fire');
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'fire');
  await expect(page.getByTestId('comp-cell-c1-l1')).toHaveAttribute('data-pattern-state', 'waiting');
  await expect(page.getByTestId('comp-cell-c1-l1')).toHaveAttribute('data-swatch-id', 'ocean');
  await page.getByTestId('comp-square-whole').click();
  await expect(page.getByTestId('comp-cell-c1-l1')).toHaveAttribute('data-pattern-state', 'playing');
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-pattern-state', 'hidden');
});

test('plus keeps the original name and focuses the new comp for naming and editing on both pages', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-add').click();
  const name = page.getByTestId('comps-grid').getByRole('textbox');
  await expect(name).toBeFocused();
  expect(await name.getAttribute('aria-label')).toBe('New name for Comp 2');
  await page.keyboard.type('Calm sea');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('comp-head-c1')).toContainText('Comp 1');
  await expect(page.getByTestId('comp-head-c1')).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('comp-head-c2')).toHaveAttribute('data-playing', 'true');
  await expect(page.getByTestId('comp-head-c2')).toContainText('Calm sea');
  await pick(page, 'Fire');
  await expect.poll(async () => (await grouping(page))?.columns?.map((column: any) => column.whole?.look?.swatchId || '')).toEqual(['', 'fire']);

  // A change made while the locked comp plays goes into a new copy, which opens.
  await page.getByTestId('comp-head-c1').click();
  await pick(page, 'Aurora');
  await expect(page.getByTestId('comp-head-c3')).toHaveAttribute('data-playing', 'true');
  await expect(page.getByTestId('comp-cell-c3-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await expect(page.getByTestId('comp-cell-c1-whole')).not.toHaveAttribute('data-swatch-id', /./);

  // Unlocked, the comp itself changes.
  await page.getByTestId('comp-lock-c1').click();
  await expect(page.getByTestId('comp-head-c1')).not.toHaveAttribute('data-locked', 'true');
  await page.getByTestId('comp-head-c1').click();
  await pick(page, 'Aurora');
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await expect(page.locator('[data-testid^="comp-head-c"]')).toHaveCount(3);

  // Layout shows the same list, the same comp playing.
  await page.evaluate(() => { window.location.hash = '#screen=layout'; });
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await expect(page.getByTestId('comp-head-c1')).toHaveAttribute('data-playing', 'true');
  await expect(page.getByTestId('comp-head-c1')).toContainText('Comp 1');
  await expect(page.getByTestId('comp-head-c2')).toContainText('Calm sea');
  await expect(page.locator('[data-testid^="comp-head-c"]')).toHaveCount(3);
});

test('a copy from a named or locked comp opens its own name field, even when the bar scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 840 });
  await seed(page);
  await page.getByTestId('comp-other-g2-c1').click();
  const original = page.getByTestId('comp-head-c1');
  for (const index of [2, 3]) {
    await original.click();
    await page.getByTestId('comp-add').click();
    const copy = page.getByTestId(`comp-head-c${index}`);
    await expect(copy).toHaveAttribute('data-playing', 'true');
    const field = copy.getByRole('textbox');
    await expect(field).toBeFocused({ timeout: 3000 });
    await expect(field).toBeInViewport({ ratio: 1 });
    const fieldBox = (await field.boundingBox())!;
    expect(fieldBox.x + fieldBox.width).toBeLessThanOrEqual((await page.getByTestId('comp-add').boundingBox())!.x);
    await page.keyboard.type(`TEST ${index}`);
    await page.keyboard.press('Enter');
    await expect(copy).toContainText(`TEST ${index}`);
    await expect(original).toContainText('By GPIO');
  }
  expect(await page.getByTestId('comps-grid-body').evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(async () => (await grouping(page, 1))?.columns?.map((column: any) => column.name)).toEqual(['By GPIO', 'TEST 2', 'TEST 3']);
});

test('Patterns can undo and redo clearing a comp, leaving text editing and other comps alone', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('Escape');
  const whole = page.getByTestId('comp-cell-c2-whole');
  const inside = page.getByTestId('comp-cell-c2-l1');
  await pick(page, 'Forge');
  await inside.click();
  await pick(page, 'Plasma');
  await page.getByTestId('comp-clear-all').click();
  await expect(whole).not.toHaveAttribute('data-swatch-id', /./);
  await expect(inside).not.toHaveAttribute('data-swatch-id', /./);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(whole).toHaveAttribute('data-swatch-id', 'forge', { timeout: 3000 });
  await expect(inside).toHaveAttribute('data-swatch-id', 'plasma');
  await expect(page.getByTestId('comp-cell-c1-l1')).toHaveAttribute('data-swatch-id', 'ocean');
  for (const redo of ['ControlOrMeta+Shift+z', 'ControlOrMeta+y']) {
    await page.keyboard.press(redo);
    await expect(whole).not.toHaveAttribute('data-swatch-id', /./);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(whole).toHaveAttribute('data-swatch-id', 'forge');
  }
  const search = page.getByPlaceholder(/^Search (\d+ )?patterns?$/);
  await search.focus();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(search).toHaveValue('Plasma');
  await expect(inside).toHaveAttribute('data-swatch-id', 'plasma');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(whole).toHaveAttribute('data-swatch-id', 'forge');
});

test('Layout can undo a Patterns erase, then Patterns can redo it and remove only TEST', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-other-g2-c1').click();
  await page.getByTestId('comp-add').click();
  await page.keyboard.type('TEST');
  await page.keyboard.press('Enter');
  await pick(page, 'Forge');
  const whole = page.getByTestId('comp-cell-c2-whole');
  await expect(whole).toHaveAttribute('data-swatch-id', 'forge');
  await page.getByTestId('comp-clear-all').click();
  await expect(whole).not.toHaveAttribute('data-swatch-id', /./);

  await page.evaluate(() => { window.location.hash = '#screen=layout'; });
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await page.getByTestId('comps-grid-toggle').click();
  await expect(page.getByTestId('comp-head-c2')).toContainText('TEST');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(whole).toHaveAttribute('data-swatch-id', 'forge', { timeout: 3000 });

  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await expect(page.getByTestId('patterns-comps')).toBeVisible();
  await expect(whole).toHaveAttribute('data-swatch-id', 'forge');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(whole).not.toHaveAttribute('data-swatch-id', /./);
  await page.getByTestId('comp-head-c2').click({ button: 'right' });
  await page.getByTestId('comp-menu-delete').click();
  await expect(page.getByTestId('comp-head-c2')).toHaveCount(0);
  await expect(page.getByTestId('comp-head-c1')).toHaveAttribute('data-playing', 'true');
  // New deliberately leaves the kept comp locked, even as the last comp.
  await expect(page.getByTestId('comp-head-c1')).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('comp-head-c1')).toContainText('By GPIO');
  await expect(page.getByTestId('comp-cell-c1-m1')).toHaveAttribute('data-swatch-id', 'rainbow');
  await expect(page.getByTestId('comp-cell-c1-whole')).not.toHaveAttribute('data-swatch-id', /./);
});

test('comps with other layers are in the same list, and an earlier saved look opens as a comp', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-other-g2-c1').click();
  await expect(page.getByTestId('comp-label-m1')).toBeVisible();
  await page.getByTestId('comp-other-g1-c1').click();
  await expect(page.getByTestId('comp-label-l1')).toBeVisible();

  await page.getByTestId('comps-view-all').click();
  await expect(page.getByTestId('earlier-looks')).toBeVisible();
  await page.locator('[data-stack-id="winter"]').click();
  await expect(page.getByTestId('comp-head-c2')).toContainText('Winter fire');
  await expect(page.getByTestId('comp-head-c2')).toHaveAttribute('data-playing', 'true');
  await expect(page.getByTestId('comp-head-c2')).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'fire');
  await expect(page.getByTestId('earlier-looks')).toHaveCount(0);
});

test('two rows become one group on the Patterns page, and come apart again', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-label-l1').click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('comp-label-l2').click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('comp-group').click();
  await expect(page.getByTestId('comp-label-l1')).toHaveCount(0);
  const row = page.locator('[data-testid^="comp-label-"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Inside + Outside');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('comp-label-l1')).toBeVisible({ timeout: 3000 });
  await expect(page.getByTestId('comp-label-l2')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(row).toHaveCount(1);
  await row.click({ button: 'right' });
  await page.getByTestId('comp-row-ungroup').click();
  await expect(page.getByTestId('comp-label-l1')).toBeVisible();
  await expect(page.getByTestId('comp-label-l2')).toBeVisible();
});
