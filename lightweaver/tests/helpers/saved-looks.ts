import { type Page } from '@playwright/test';

/** Saved looks: a tab when the project has no layers, the view of all comps when it has. */
export async function openSavedLooks(page: Page) {
  const tab = page.getByRole('tab', { name: /Saved looks/ });
  const all = page.getByTestId('comps-view-all');
  await tab.or(all).first().waitFor();
  if (await tab.isVisible()) await tab.click();
  else if (await all.getAttribute('aria-pressed') !== 'true') await all.click();
}

/** Back to the pattern tiles from Saved looks or from the view of all comps. */
export async function openPatternTiles(page: Page) {
  const tab = page.getByRole('tab', { name: 'Patterns', exact: true });
  const all = page.getByTestId('comps-view-all');
  await tab.or(all).first().waitFor();
  if (await tab.isVisible()) await tab.click();
  else if (await all.getAttribute('aria-pressed') === 'true') await all.click();
}
