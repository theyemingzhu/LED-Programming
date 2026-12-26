import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

// One list of comps on Layout and Patterns: a pattern goes on the whole piece,
// plus locks in the comp you like and carries on in a copy, a locked comp never
// changes, and a look saved before comps opens as one (lib/compLock.js, lib/lookToComp.js).

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const grouping = async (page: Page, index = 0) => (await saved(page))?.layout?.groupings?.groupings?.[index];

async function seed(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBeGreaterThan(1);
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
  await page.getByPlaceholder('Search patterns').fill(name);
  await page.locator('.pmcard').first().click();
};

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

test('plus locks in the comp with its name ready to type, and the copy takes the changes, on both pages', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Calm sea');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('comp-head-c1')).toContainText('Calm sea');
  await expect(page.getByTestId('comp-head-c1')).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('comp-head-c2')).toHaveAttribute('data-playing', 'true');
  await expect(page.getByTestId('comp-head-c2')).toContainText('Comp 2');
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
  await expect(page.locator('[data-testid^="comp-head-c"]')).toHaveCount(3);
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
  await row.click({ button: 'right' });
  await page.getByTestId('comp-row-ungroup').click();
  await expect(page.getByTestId('comp-label-l1')).toBeVisible();
  await expect(page.getByTestId('comp-label-l2')).toBeVisible();
});
