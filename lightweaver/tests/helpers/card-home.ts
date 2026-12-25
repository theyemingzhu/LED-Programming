import type { Page } from '@playwright/test';

/** A set-up card opens on its short home. Its facts, name and checks are one press further in. */
export async function openCardSettings(page: Page, timeout = 20_000) {
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout });
}
