// The connected card's tab on the bottom bar opens its menu; the connection
// window and "Looks and brightness" are one press inside it. With no card known,
// or when the card asks for something by name, the button opens its window itself.
import { expect, type Page } from '@playwright/test';

export async function openCardFromBar(page: Page) {
  const status = page.getByTestId('card-link-status');
  await status.or(page.getByTestId('card-tab')).first().waitFor();
  // Cards of the account, and none of them is this browser's own: the + finds one.
  if (!await status.count()) {
    await page.getByTestId('card-tabs-add').click();
    await page.getByTestId('card-tabs-find').click();
    return;
  }
  // A known card can have a direct setup or recovery action beside its name.
  if (await status.evaluate(node => node.matches('button.ct-card-action'))) {
    await status.click();
    return;
  }
  const hasMenu = await status.evaluate(node => Boolean(node.closest('.ct-tab[data-card]')));
  // When something else is open, a press on the tab switches to it; the arrow opens the menu.
  const arrow = page.locator('.ct-tab').filter({ has: status }).getByTestId('card-tab-menu');
  if (await arrow.count()) await arrow.click();
  else await status.click();
  if (hasMenu) await page.getByTestId('card-menu-controls').or(page.getByTestId('card-menu-connect')).first().click();
}

// In a two-card fixture the other card can be known only to the account.
// Inspect its offline entry without selecting it or starting a fresh lookup.
export async function inspectAwayCard(page: Page, cardId: string, name: string, timeout = 15_000) {
  const more = page.getByTestId('card-tabs-more');
  await expect(more).toHaveText('1 more', { timeout });
  await expect(page.locator('.ct-tab[data-card="' + cardId + '"]')).toHaveCount(0);
  await more.click();
  const row = page.getByRole('dialog', { name: 'More cards' }).getByRole('button', { name });
  await expect(row).toHaveAttribute('data-dot', 'off', { timeout });
  await expect(row.locator('strong')).toHaveText(name);
  await expect(row).toContainText('Not connected here');
  await expect(row).not.toContainText('Update');
  return row;
}
