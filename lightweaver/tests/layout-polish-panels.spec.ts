// Fit and finish in the Layout panels: folding, right-click menus, the eye column,
// number fields, scrubbing, renaming, the Timeline keys and the shortcut sheet.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

// A project with strips and four layers in the first comp, two more comps beside it.
async function seed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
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

const row = (page: Page, id: string) => page.getByTestId(`layer-row-${id}`);
const hidden = (page: Page, id: string) => row(page, id).evaluate(node => node.classList.contains('is-hidden'));
const stripRows = (page: Page) => page.locator('.lyr-scroll [data-testid^="layer-strip-"]');

async function openAdvanced(page: Page) {
  await stripRows(page).first().click();
  const fold = page.getByTestId('strip-advanced-fold');
  if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click();
  await expect(page.getByTestId('strip-advanced-body')).toBeVisible();
}

test('a double-click on a panel title folds it once and a second one opens it', async ({ page }) => {
  await seed(page);
  const fold = page.getByTestId('layers-fold');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('layers-titlebar').locator('.pnl-title').dblclick();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#lyr-scroll')).toHaveCount(0);
  await page.getByTestId('layers-titlebar').locator('.pnl-title').dblclick();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#lyr-scroll')).toBeVisible();
});

test('the right-click menu duplicates, hides, shows only this, shows everything, and names its shortcuts', async ({ page }) => {
  await seed(page);
  await row(page, 'l1').click({ button: 'right' });
  await expect(page.getByTestId('layer-menu')).toBeVisible();
  await expect(page.getByTestId('layer-menu-rename').locator('kbd')).toHaveText('F2');
  await expect(page.getByTestId('layer-menu-new-layer').locator('kbd')).toHaveText(/G$/);
  await expect(page.getByTestId('layer-menu-options').locator('kbd')).toBeVisible();
  // Items without a shortcut show none.
  await expect(page.getByTestId('layer-menu-hide').locator('kbd')).toHaveCount(0);
  await expect(page.getByTestId('layer-menu-show-only').locator('kbd')).toHaveCount(0);
  await expect(page.getByTestId('layer-menu-show-all')).toHaveAttribute('aria-disabled', 'true');

  await page.getByTestId('layer-menu-hide').click();
  expect(await hidden(page, 'l1')).toBe(true);
  await row(page, 'l1').click({ button: 'right' });
  await expect(page.getByTestId('layer-menu-hide')).toHaveText('Show');
  await page.getByTestId('layer-menu-show-all').click();
  expect(await hidden(page, 'l1')).toBe(false);

  await row(page, 'l2').click({ button: 'right' });
  await page.getByTestId('layer-menu-show-only').click();
  expect(await hidden(page, 'l2')).toBe(false);
  expect(await hidden(page, 'l1')).toBe(true);
  expect(await hidden(page, 'l3')).toBe(true);

  await row(page, 'l2').click({ button: 'right' });
  await page.getByTestId('layer-menu-show-all').click();
  for (const id of ['l1', 'l2', 'l3', 'l4']) expect(await hidden(page, id)).toBe(false);

  // Duplicate a layer.
  const before = await page.locator('[data-testid^="layer-row-"]').count();
  await row(page, 'l3').click({ button: 'right' });
  await page.getByTestId('layer-menu-duplicate').click();
  await expect(page.locator('[data-testid^="layer-row-"]')).toHaveCount(before + 1);

  // Duplicate a strip.
  const strips = (await saved(page)).layout.strips.length;
  await stripRows(page).first().click({ button: 'right' });
  await page.getByTestId('layer-menu-duplicate').click();
  await expect.poll(async () => (await saved(page)).layout.strips.length).toBe(strips + 1);
});

test('Alt-click on an eye shows only that layer, and again shows everything', async ({ page }) => {
  await seed(page);
  // The seeded rings make three strips, so the fourth layer holds none and has nothing to hide.
  await page.getByTestId('layer-eye-l2').click({ modifiers: ['Alt'] });
  expect(await hidden(page, 'l2')).toBe(false);
  for (const id of ['l1', 'l3']) await expect.poll(() => hidden(page, id), { message: id }).toBe(true);
  await page.getByTestId('layer-eye-l2').click({ modifiers: ['Alt'] });
  for (const id of ['l1', 'l2', 'l3']) await expect.poll(() => hidden(page, id), { message: id }).toBe(false);
});

test('pressing on an eye and dragging across the others sets them all the same way', async ({ page }) => {
  await seed(page);
  const from = (await page.getByTestId('layer-eye-l1').boundingBox())!;
  const to = (await page.getByTestId('layer-eye-l3').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  for (const id of ['l1', 'l2', 'l3']) expect(await hidden(page, id)).toBe(true);
  expect(await hidden(page, 'l4')).toBe(false);
});

test('number fields: arrows step, Shift goes by ten, limits hold, Escape puts the old value back', async ({ page }) => {
  await seed(page);
  await openAdvanced(page);
  const field = page.getByTestId('sadv-divide-count');
  const start = Number(await field.inputValue());
  const max = Number(await field.getAttribute('max'));
  await field.click();
  await page.keyboard.press('ArrowUp');
  await expect(field).toHaveValue(String(Math.min(max, start + 1)));
  await page.keyboard.press('Shift+ArrowUp');
  await expect(field).toHaveValue(String(Math.min(max, start + 1 + 10)));
  for (let n = 0; n < 4; n += 1) await page.keyboard.press('Shift+ArrowDown');
  await expect(field).toHaveValue('2');
  await field.fill('7');
  await page.keyboard.press('Escape');
  await expect(field).not.toBeFocused();
  await expect(field).toHaveValue(String(start));
});

test('pressing on a number field label and dragging changes the value; a click only focuses', async ({ page }) => {
  await seed(page);
  await openAdvanced(page);
  const field = page.getByTestId('sadv-divide-count');
  const max = Number(await field.getAttribute('max'));
  const start = Number(await field.inputValue());
  const label = page.locator('label[for="sadv-divide-count"]');
  await label.hover();
  await expect(label).toHaveAttribute('data-scrub', 'true');
  expect(await label.evaluate(node => getComputedStyle(node).cursor)).toBe('ew-resize');

  // A click with no movement focuses the field and changes nothing.
  await label.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(String(start));
  await page.keyboard.press('Escape');

  const box = (await label.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 4, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 4 + 20, y, { steps: 5 });
  await expect(field).toHaveValue(String(Math.min(max, start + 5)));
  await page.mouse.up();
  await expect(field).toHaveValue(String(Math.min(max, start + 5)));
});

test('a double-click on a name renames it in place: Escape keeps the old name, Enter keeps the new one', async ({ page }) => {
  await seed(page);
  const name = row(page, 'l1').locator('.lyr-name');
  await name.dblclick();
  const input = page.getByLabel('New name for Layer 1');
  await expect(input).toBeFocused();
  // The whole name is selected on entering.
  expect(await input.evaluate((node: HTMLInputElement) => node.selectionEnd! - node.selectionStart!)).toBe('Layer 1'.length);
  await page.keyboard.type('Trunk');
  await page.keyboard.press('Escape');
  await expect(row(page, 'l1').locator('.lyr-name')).toHaveText('Layer 1');
  await row(page, 'l1').locator('.lyr-name').dblclick();
  await page.keyboard.type('Trunk');
  await page.keyboard.press('Enter');
  await expect(row(page, 'l1').locator('.lyr-name')).toHaveText('Trunk');
});

test('Timeline: Home and End move the playhead, and Escape in a Moment name keeps the old name', async ({ page }) => {
  await seed(page);
  await page.getByTestId('timeline-toggle').click();
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-comp-g1').click();
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-comp-g2').click();
  await expect(page.getByTestId('timeline-moment-comp-g2')).toBeVisible();
  const time = page.getByTestId('timeline-time');
  await page.getByTestId('timeline-next').click();
  const at = await time.innerText();
  await page.keyboard.press('End');
  await expect.poll(async () => time.innerText()).not.toBe(at);
  const end = await time.innerText();
  await page.keyboard.press('Home');
  await expect.poll(async () => time.innerText()).not.toBe(end);
  expect((await time.innerText()).startsWith('0:00')).toBe(true);

  // Moment names rename in place too.
  const label = page.getByTestId('timeline-moment-comp-g1').locator('.tl-moment-name');
  const before = await label.innerText();
  await label.dblclick();
  await page.getByTestId('timeline-rename').fill('Changed');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('timeline-moment-comp-g1').locator('.tl-moment-name')).toHaveText(before);
});

test('? opens the shortcut sheet, Escape closes it and focus returns; it stays shut while typing', async ({ page }) => {
  await seed(page);
  await page.getByTestId('timeline-toggle').focus();
  await page.keyboard.press('?');
  const sheet = page.getByTestId('shortcut-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  await expect(sheet.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  await expect(sheet.locator('kbd').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('timeline-toggle')).toBeFocused();

  // The event another part of the app can send opens it too; the Close text closes it.
  await page.evaluate(() => window.dispatchEvent(new Event('lw:shortcuts-sheet')));
  await expect(sheet).toBeVisible();
  await page.getByTestId('shortcut-sheet-close').click();
  await expect(sheet).toHaveCount(0);

  // Typing a question mark in a field is typing.
  await openAdvanced(page);
  const field = page.getByTestId('sadv-divide-count');
  await field.focus();
  await page.keyboard.press('?');
  await expect(sheet).toHaveCount(0);
});
