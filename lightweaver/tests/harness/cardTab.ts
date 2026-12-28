// The connected card's tab on the bottom bar opens its menu; the connection
// window and "Looks and brightness" are one press inside it. With no card known,
// or when the card asks for something by name, the button opens its window itself.
import type { Page } from '@playwright/test';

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
