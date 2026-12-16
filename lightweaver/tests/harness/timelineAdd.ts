import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

// Opens the Timeline (the retired Playlist address lands on it, tall) and adds
// a Moment from the plus menu by the name the menu shows.
export async function addMomentFromMenu(page: Page, name: string | RegExp, { goto = true } = {}) {
  if (goto) await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  await page.getByTestId('timeline-add').click();
  const menu = page.getByTestId('timeline-add-menu');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name }).click();
}
