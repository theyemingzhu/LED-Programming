import { test, expect } from '@playwright/test';

// Explore: a wall of generated variations over the canvas. Trying a tile plays
// it on the selected layer; only a starred tile stays, and closing is one Undo step.

async function openExplore(page: any) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  // Which panel Layout opens on differs between owners and the legacy test server.
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.locator('.lyr-row', { hasText: 'GPIO 16' }).first().click();
  await expect(page.getByTestId('pattern-explore')).toBeVisible();
}

const undoTitle = (page: any) => page.getByRole('button', { name: 'Undo', exact: true }).getAttribute('title');

test('a tile that is tried and starred stays as a swatch the layer uses, in one Undo step', async ({ page }) => {
  await openExplore(page);
  const before = await undoTitle(page);
  await page.getByTestId('pattern-explore').click();
  await expect(page.getByTestId('explore')).toBeVisible();
  await expect(page.getByTestId('explore-scope')).toHaveText('GPIO 16');
  await expect(page.getByTestId('explore-tile')).toHaveCount(15);

  const tile = page.getByTestId('explore-tile').nth(3);
  const name = (await tile.getByTestId('explore-name').innerText()).trim();
  await tile.getByTestId('explore-try').click();
  await expect(tile).toHaveAttribute('data-tried', 'true');
  await tile.getByTestId('explore-star').click();
  await expect(tile.getByTestId('explore-star')).toHaveAttribute('aria-pressed', 'true');
  expect(await undoTitle(page), 'a visit makes no Undo step until it closes').toBe(before);

  await page.getByTestId('explore-back').click();
  await expect(page.getByTestId('explore')).toHaveCount(0);
  const swatch = page.locator('[data-testid^="swatch-s"]');
  await expect(swatch).toHaveCount(1);
  await expect(swatch).toHaveAttribute('aria-label', name);
  await expect(page.getByTestId('pattern-name')).toHaveText(name);
  expect(await undoTitle(page)).not.toBe(before);

  // One Undo puts the whole visit back.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(0);
  await expect(page.getByTestId('pattern-swatch-none')).toHaveAttribute('aria-pressed', 'true');
});

test('a tile that is tried and not starred leaves nothing behind', async ({ page }) => {
  await openExplore(page);
  const before = await undoTitle(page);
  await page.getByTestId('pattern-explore').click();
  const tile = page.getByTestId('explore-tile').first();
  await tile.getByTestId('explore-try').click();
  await page.getByTestId('explore-tile').nth(5).getByTestId('explore-try').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('explore')).toHaveCount(0);
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(0);
  await expect(page.getByTestId('pattern-swatch-none')).toHaveAttribute('aria-pressed', 'true');
  expect(await undoTitle(page)).toBe(before);
  const saved = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')));
  expect(saved).not.toContain('built:');
});

test('Use this keeps the tried tile playing, in one Undo step, and Back still puts it back', async ({ page }) => {
  await openExplore(page);
  const before = await undoTitle(page);
  await page.getByTestId('pattern-explore').click();
  await expect(page.getByTestId('explore-use'), 'nothing to use until a tile is tried').toHaveCount(0);
  const tile = page.getByTestId('explore-tile').nth(2);
  const name = (await tile.getByTestId('explore-name').innerText()).trim();
  await tile.getByTestId('explore-try').click();
  const use = page.getByTestId('explore-use');
  await expect(use).toHaveAttribute('aria-label', `Use ${name}`);
  await use.click();
  await expect(page.getByTestId('explore')).toHaveCount(0);
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(1);
  await expect(page.getByTestId('pattern-name')).toHaveText(name);
  expect(await undoTitle(page)).not.toBe(before);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(0);
  await expect(page.getByTestId('pattern-swatch-none')).toHaveAttribute('aria-pressed', 'true');

  // Back after a try still puts everything back.
  await page.getByTestId('pattern-explore').click();
  await page.getByTestId('explore-tile').nth(4).getByTestId('explore-try').click();
  await expect(page.getByTestId('explore-use')).toBeVisible();
  await page.getByTestId('explore-back').click();
  await expect(page.getByTestId('explore')).toHaveCount(0);
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(0);
  await expect(page.getByTestId('pattern-swatch-none')).toHaveAttribute('aria-pressed', 'true');
});

test('more like this makes a new wall, and the locks and slider are there', async ({ page }) => {
  await openExplore(page);
  await page.getByTestId('pattern-explore').click();
  const names = async () => page.getByTestId('explore-name').allInnerTexts();
  const first = await names();
  await page.getByTestId('explore-tile').nth(2).getByTestId('explore-similar').click();
  await expect.poll(async () => JSON.stringify(await names())).not.toBe(JSON.stringify(first));
  await expect(page.getByTestId('explore-tile')).toHaveCount(15);
  const lock = page.getByTestId('explore-lock-colour');
  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('explore-wild')).toBeVisible();
  await page.getByTestId('explore-new').click();
  await expect(page.getByTestId('explore-tile')).toHaveCount(15);
});

test('Edit in Builder keeps the tile as a swatch, closes the wall, and one Undo puts the visit back', async ({ page }) => {
  await openExplore(page);
  const before = await undoTitle(page);
  await page.getByTestId('pattern-explore').click();
  const tile = page.getByTestId('explore-tile').nth(4);
  const name = (await tile.getByTestId('explore-name').innerText()).trim();
  await tile.getByTestId('explore-open-builder').click();
  await expect(page.getByTestId('explore')).toHaveCount(0);
  await expect(page.getByTestId('pattern-builder')).toBeVisible();
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveAttribute('aria-label', name);
  expect(await undoTitle(page)).not.toBe(before);
  await page.getByTestId('swatch-done').click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('[data-testid^="swatch-s"]')).toHaveCount(0);
});
