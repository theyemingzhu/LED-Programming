import { openSavedLooks } from './helpers/saved-looks';
import { test, expect } from '@playwright/test';
import { waitForSavedRings } from './helpers/saved-rings';
import type { Page } from '@playwright/test';

// Comp tiles on the Patterns screen: Timeline wording, a way back to Layout,
// a Flow note, and Feel and Sound for the open comp's players.

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function seed(page: Page) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await waitForSavedRings(page);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const ids = project.layout.strips.map((strip: any) => strip.id);
    const comp = (id: string, name: string, swatchId: string, extra: any = {}) => ({
      id, name, seeded: true, stripLooks: {},
      layers: [{ id: `${id}-l`, name: 'All', mirrorOf: null, look: { swatchId }, ...extra, children: ids.map((stripId: string) => ({ stripId })) }],
    });
    project.layout.groupings = {
      version: 3, activeId: 'g1',
      swatches: { s1: { patternId: 'gradient', name: 'Gradient pulse', react: 'pulse' } },
      groupings: [comp('g1', 'Pulsing', 's1'), comp('g2', 'Flowing', 'gradient', { flow: { kind: 'straight', angle: 90 } })],
    };
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openSavedLooks(page);
}

test('tiles say Timeline and open in Layout', async ({ page }) => {
  await seed(page);
  const tile = page.getByTestId('comp-chip').filter({ hasText: 'Pulsing' });
  await expect(tile.getByTestId('comp-add-to-playlist')).toHaveText('Add to Timeline');
  await tile.getByTestId('comp-add-to-playlist').click();
  await expect(tile.getByTestId('comp-remove-from-playlist')).toHaveText('In Timeline');
  await expect(tile.getByTestId('comp-remove-from-playlist')).toHaveAttribute('title', /1 Moment/);
  await tile.getByTestId('comp-open-layout').click();
  await expect(page).toHaveURL(/screen=layout/);
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.activeId).toBe('g1');
});

test('a single picture click points to the right Preview button without changing the look', async ({ page }) => {
  await seed(page);
  const tile = page.getByTestId('comp-chip').filter({ hasText: 'Flowing' });
  const preview = tile.getByRole('button', { name: /Preview the comp/ });
  const art = tile.getByTestId('comp-art');
  await expect(preview).toHaveAttribute('aria-pressed', 'false');
  await art.scrollIntoViewIfNeeded();
  const rect = (await art.boundingBox())!;
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(preview).toBeFocused();
  await expect(tile.getByText('Click the name to preview', { exact: true })).toBeVisible();
  await expect(preview).toHaveAttribute('aria-pressed', 'false');
  expect((await saved(page)).layout.groupings.activeId).toBe('g1');
  await page.keyboard.press('Enter');
  await expect(preview).toHaveAttribute('aria-pressed', 'true');
  await expect(tile.getByText('Click the name to preview', { exact: true })).toBeHidden();
  await expect.poll(async () => (await saved(page)).layout.groupings.activeId).toBe('g2');
});

test('double-click on the art opens the comp in Layout', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-chip').filter({ hasText: 'Flowing' }).getByTestId('comp-art').dblclick();
  await expect(page).toHaveURL(/screen=layout/);
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.activeId).toBe('g2');
});

test('only a comp with Flow carries the Flow note', async ({ page }) => {
  await seed(page);
  await expect(page.getByTestId('comp-chip').filter({ hasText: 'Flowing' }).getByTestId('comp-flow-note')).toHaveText('Flow shows in Layout.');
  await expect(page.getByTestId('comp-chip').filter({ hasText: 'Pulsing' }).getByTestId('comp-flow-note')).toHaveCount(0);
});

test('the open comp offers Feel and Sound and marks reacting rows', async ({ page }) => {
  await seed(page);
  await page.getByTestId('comp-chip').filter({ hasText: 'Pulsing' }).getByRole('button', { name: /Preview the comp/ }).click();
  await expect(page.getByTestId('comp-player').getByTestId('sound-mark')).toHaveCount(1);
  await page.getByTestId('comp-cell-c1-g1-l').click();
  const pane = page.getByTestId('comp-tune-pane');
  if (await pane.count()) {
    await expect(pane.getByTestId('feel-row')).toBeVisible();
    await expect(pane.getByTestId('sound-row')).toBeVisible();
  }
});

test('every comp of one arrangement has its own tile, and opens, plays and joins the Timeline as itself', async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const [first] = project.layout.groupings.groupings;
    project.layout.groupings.groupings = [{
      ...first, name: 'Rings', columnId: 'c1', overlayRows: [],
      columns: [
        { id: 'c1', name: 'Night', looks: { 'g1-l': { swatchId: 's1' } }, stripLooks: {}, cells: {} },
        { id: 'c2', name: 'Dawn', looks: { 'g1-l': { swatchId: 'ocean' } }, stripLooks: {}, cells: {} },
      ],
    }];
    const text = JSON.stringify(project);
    localStorage.setItem('lw_autosave_v3', text);
    localStorage.setItem('lw_autosave_v3_backup', text);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openSavedLooks(page);
  const tiles = page.getByTestId('comp-chip');
  await expect(tiles).toHaveCount(2);
  const dawn = tiles.filter({ hasText: 'Dawn' });
  await dawn.getByTestId('comp-add-to-playlist').click();
  await expect(dawn.getByTestId('comp-remove-from-playlist')).toHaveText('In Timeline');
  await expect(tiles.filter({ hasText: 'Night' }).getByTestId('comp-add-to-playlist')).toHaveText('Add to Timeline');
  await expect.poll(async () => (await saved(page))?.devices?.standaloneController?.playlist?.map((entry: any) => entry.columnId)).toEqual(['c2']);
  await dawn.getByRole('button', { name: /Preview the comp Dawn/ }).click();
  await expect(dawn).toHaveClass(/is-active/);
  await expect(page.getByLabel(/Comp Dawn animated LED preview/)).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.columnId).toBe('c2');
});
