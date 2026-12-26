import { test, expect } from '@playwright/test';
import { openMenu } from './harness/menus';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { guardRealCard } from './ux/journeyRecorder';

// Visual upgrades, round three: four interface brightness levels, a search in
// the Help menu that runs any command, and the card as a live object in the
// top bar (Practice card only, never the physical card).

async function openLine(page: any) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
}

test('View offers four interface brightness levels and keeps the one picked', async ({ page }) => {
  await openLine(page);
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  const html = page.locator('html');
  const panel = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-panel').trim());

  await openMenu(page, 'view');
  await page.getByTestId('menu-item-view-theme-medium-dark').click();
  await expect(html).toHaveAttribute('data-shade', 'medium');
  await expect(html).toHaveAttribute('data-theme', 'studio');
  const mediumDark = await panel();

  await openMenu(page, 'view');
  await page.getByTestId('menu-item-view-theme-dark').click();
  await expect(html).not.toHaveAttribute('data-shade', 'medium');
  expect(await panel()).not.toBe(mediumDark);

  await openMenu(page, 'view');
  await page.getByTestId('menu-item-view-theme-medium-light').click();
  await expect(html).toHaveAttribute('data-theme', 'daylight');
  await expect(html).toHaveAttribute('data-shade', 'medium');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(html).toHaveAttribute('data-theme', 'daylight');
  await expect(html).toHaveAttribute('data-shade', 'medium');
  await openMenu(page, 'view');
  await expect(page.getByTestId('menu-item-view-theme-medium-light')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('menu-item-view-theme-light').click();
  await expect(html).not.toHaveAttribute('data-shade', 'medium');
});

test('Help search finds a command by name and runs it with Enter', async ({ page }) => {
  await openLine(page);
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await expect(page.getByTestId('canvas-ruler-top')).toHaveCount(1);
  await openMenu(page, 'help');
  const search = page.getByTestId('menu-search');
  await expect(search).toBeFocused();
  await search.fill('zzqx');
  await expect(page.getByTestId('menu-search-none')).toBeVisible();
  await search.fill('rulers');
  await expect(page.getByTestId('menu-found-view-rulers')).toContainText('View');
  await search.press('Enter');
  await expect(page.getByTestId('canvas-ruler-top')).toHaveCount(0);
  await expect(page.getByTestId('menu-help-list')).toHaveCount(0);
});

test('a connected card is a tab on the bottom bar, by name, and its press opens its menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await guardRealCard(page);
  const { card } = createPracticeCard(cardState('factory-blank'), { timing: 'fast', seed: 3 });
  await card.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('card-project-chip')).toHaveCount(0);
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect this card', exact: true }).click({ timeout: 45_000 });
  const chip = page.getByTestId('card-project-chip');
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.ct-live')).toHaveCount(0);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await chip.click();
  await expect(page.getByTestId('card-summary')).toBeVisible();
  await expect(page).toHaveURL(/screen=layout/);
});
