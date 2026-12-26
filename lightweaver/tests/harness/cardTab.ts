// The connected card's tab on the bottom bar opens its menu; the connection
// window and "Looks and brightness" are one press inside it. With no card known,
// or when the card asks for something by name, the button opens its window itself.
import type { Page } from '@playwright/test';

export async function openCardFromBar(page: Page) {
  const status = page.getByTestId('card-link-status');
  const hasMenu = await status.evaluate(node => Boolean(node.closest('.ct-tab[data-card]')));
  await status.click();
  if (hasMenu) await page.getByTestId('card-menu-controls').or(page.getByTestId('card-menu-connect')).first().click();
}
