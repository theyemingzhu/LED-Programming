import type { Page } from '@playwright/test';

// The header has one Menu button; File, Edit, Object, Select, View, Window and Help are its submenus.
// Opens the menu if it is closed, then the named submenu (`id` is file, edit, object, select, view, window or help).
export async function openMenu(page: Page, id: string) {
  const entry = page.getByTestId(`menu-${id}`);
  if (!(await entry.isVisible())) await page.getByTestId('menu-button').click();
  await entry.click();
  return page.getByTestId(`menu-${id}-list`);
}
