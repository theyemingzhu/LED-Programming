// A Layout comp shows in Play's Project stacks and can be added from there.
// It writes the same { type: 'comp', groupingId } entry Layout and Looks write.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const compEntries = async (page: Page) => ((await saved(page))?.devices?.standaloneController?.playlist || [])
  .filter((entry: any) => entry.type === 'comp');

async function seedWings(page: Page) {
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
    const ids = project.layout.strips.map((strip: any) => strip.id);
    project.layout.groupings = {
      version: 3, activeId: 'g1', swatches: {},
      groupings: [{
        id: 'g1', name: 'Wings', seeded: true, stripLooks: {},
        layers: [{ id: 'l1', name: 'All', mirrorOf: null, look: { swatchId: 'ocean' }, children: ids.map((stripId: string) => ({ stripId })) }],
      }],
    };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
}

test('a Layout comp shows in Play Project stacks with count 1 and adds a Comp row', async ({ page }) => {
  await seedWings(page);
  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('playlist-source-picker');
  await picker.getByRole('tab', { name: /Project stacks/ }).click();
  await expect(picker.getByRole('tab', { name: /Project stacks \(1\)/ })).toBeVisible();
  await expect(picker.getByText('No saved looks yet')).toHaveCount(0);
  const card = picker.getByTestId('playlist-comp-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Wings');
  expect(await compEntries(page)).toHaveLength(0);
  await card.getByTestId('playlist-comp-add').click();
  await expect.poll(async () => (await compEntries(page)).map((entry: any) => entry.groupingId)).toEqual(['g1']);
  await expect(card.getByTestId('playlist-comp-in-playlist')).toBeDisabled();
  await expect(page.locator('.mixtag', { hasText: 'Comp' }).first()).toBeVisible();
});
