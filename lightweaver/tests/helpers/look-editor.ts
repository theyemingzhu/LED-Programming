import { openSavedLooks } from './saved-looks';
import { expect, type Page } from '@playwright/test';

/** The look's name and save button are in its editor, which "+ New look" opens. */
export async function openNewLook(page: Page) {
  if (!await page.getByTestId('look-name').isVisible()) await page.getByTestId('stack-new').click();
  await expect(page.getByTestId('look-name')).toBeVisible();
}

/** Saved looks › Edit opens the same editor on a look already in the project. */
export async function editSavedLook(page: Page, label: string) {
  if (!await page.getByTestId('look-name').isVisible()) {
    await openSavedLooks(page);
    await page.getByTestId('project-stack-card').getByRole('button', { name: `Edit ${label}`, exact: true }).click();
  }
  await expect(page.getByTestId('look-name')).toHaveValue(label);
}
