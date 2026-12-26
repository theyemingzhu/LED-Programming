// Perform and record: press Record, click comps and a cell, press Stop, and the
// clicks are Moments and a layer change on the Timeline, undone in one step
// (docs/timeline.md, "Perform and record").
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const playlist = async (page: Page) => (await saved(page))?.devices?.standaloneController?.playlist || [];

async function seed(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  // Three comps: the first plays plasma, the second ocean, the third a copy of the second.
  await page.locator('.lyr-scroll [data-testid^="layer-row-"]:not([data-testid="layer-row-whole"])').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await page.getByTestId('comps-grid-toggle').click();
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Ocean');
  await page.keyboard.press('Enter');
  const rowId = (await page.locator('[data-grid-cell][data-cell-kind="layer"]:not([data-row-id="whole"])').first().getAttribute('data-row-id'))!;
  await page.locator(`[data-grid-cell][data-row-id="${rowId}"]`).nth(1).click();
  await page.getByTestId('pattern-swatch-ocean').click();
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Night');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-testid^="comp-head-"]')).toHaveCount(3);
  return rowId;
}

test('record: arm, click two comps and a cell, stop; the Timeline has the Moments and the change, and one undo restores it', async ({ page }) => {
  const rowId = await seed(page);
  const heads = page.locator('[data-testid^="comp-head-"]');
  const before = await playlist(page);

  // The fade chip is backed by the playlist fade; Record arms and waits for the first click.
  const chip = page.getByTestId('timeline-fade-chip');
  await expect(chip).toBeVisible();
  const chipText = await chip.innerText();
  await chip.click();
  await expect(chip).not.toHaveText(chipText);
  await expect.poll(async () => (await saved(page))?.devices?.standaloneController?.controls?.playlist?.fadeMs).toBeGreaterThan(0);
  await page.getByTestId('timeline-record').click();
  await expect(page.getByTestId('timeline-record')).toHaveAttribute('data-phase', 'armed');

  // The first click starts the clock; the second comp comes a moment later; the cell goes into the current Moment.
  await heads.nth(0).click();
  await expect(page.getByTestId('timeline-record')).toHaveAttribute('data-phase', 'recording');
  await page.waitForTimeout(1300);
  await heads.nth(1).click();
  await page.waitForTimeout(1300);
  await page.locator(`[data-grid-cell][data-row-id="${rowId}"]`).nth(0).click();
  await page.waitForTimeout(1200);
  await page.getByTestId('timeline-record').click();
  await expect(page.getByTestId('timeline-record')).toHaveAttribute('data-phase', 'idle');

  await expect.poll(async () => (await playlist(page)).length).toBeGreaterThanOrEqual(2);
  const taken = await playlist(page);
  expect(taken.map((entry: any) => entry.columnId)).toEqual(['c1', 'c2']);
  expect(taken[0].fade.kind).toBe('blend');
  expect(taken[1].changes?.length).toBe(1);
  expect(taken[1].changes[0]).toMatchObject({ layerId: rowId, swatchId: 'plasma' });

  // Open the Timeline: both Moments are there.
  await page.getByTestId('timeline-toggle').click();
  await expect(page.locator('[data-moment-id]')).toHaveCount(2);

  // Tidy snaps to 5 s (one more step); Undo goes back step by step to what was there.
  await expect(page.getByTestId('timeline-tidy')).toBeVisible();
  await page.getByTestId('timeline-take-undo').click();
  await expect.poll(async () => (await playlist(page)).length).toBe(before.length);
  expect(await playlist(page)).toEqual(before);
});

test('record: the take line marks the ruler and Tidy is offered after Stop', async ({ page }) => {
  await seed(page);
  await page.getByTestId('timeline-record').click();
  await page.locator('[data-testid^="comp-head-"]').nth(1).click();
  await page.waitForTimeout(1200);
  await page.getByTestId('timeline-toggle').click();
  await expect(page.getByTestId('timeline-take-line')).toBeVisible();
  await page.getByTestId('timeline-record').click();
  await expect(page.getByTestId('timeline-take-line')).toBeVisible();
  await page.getByTestId('timeline-tidy').click();
  await expect.poll(async () => (await playlist(page)).length).toBeGreaterThan(0);
});
