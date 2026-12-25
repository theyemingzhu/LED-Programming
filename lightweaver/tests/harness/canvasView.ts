import type { Page } from '@playwright/test';
import { openMenu } from './menus';

// The commands that left the top bar (2026-12-23): zoom lives in the readout at the
// bottom of the canvas, Specs is File > Installation info, Preferences is in the
// File menu. Narrow windows have
// Zoom out, Zoom in and Fit board in the corner of the canvas.
const desk = (page: Page) => (page.viewportSize()?.width ?? 1280) > 900;

async function view(page: Page, item: string, button: string) {
  if (!desk(page)) { await page.getByRole('button', { name: button, exact: true }).click(); return; }
  await page.getByTestId('layout-canvas-zoom').click();
  await page.getByTestId(`zoom-menu-${item}`).click();
}
export const zoomIn = (page: Page) => view(page, 'view-zoom-in', 'Zoom in');
export const zoomOut = (page: Page) => view(page, 'view-zoom-out', 'Zoom out');
export const fitAll = (page: Page) => view(page, 'view-fit', 'Fit board');

export async function toggleSpecs(page: Page) {
  await page.getByTestId('layout-check-and-install').waitFor({ state: 'attached' });
  // Phones and the setup guide keep the Specs button beside Save to card.
  const trigger = page.getByTestId('layout-specs-trigger');
  if (await trigger.count()) { await trigger.click(); return; }
  await openMenu(page, 'file');
  await page.getByTestId('menu-item-file-info').click();
}

// Signed in, the account button opens a small menu; signed out it goes straight to signing in.
export async function openAccount(page: Page) {
  const button = page.getByTestId('topbar-account');
  await button.click();
  if (await button.getAttribute('aria-expanded') === 'true') await page.getByTestId('account-menu-account').click();
}

export async function openPreferences(page: Page) {
  await openMenu(page, 'file');
  await page.getByTestId('menu-item-file-preferences').click();
}
