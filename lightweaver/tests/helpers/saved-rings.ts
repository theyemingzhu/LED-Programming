import { expect, type Page } from '@playwright/test';

// The starter can autosave its two preview strips before Create is pressed.
// Wait for the actual Rings edit before making a copy or reloading that tab.
export async function waitForSavedRings(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const layout = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout;
    return { starterPending: layout?.starterPending, strips: layout?.strips?.length };
  }), { message: 'Wait for the three saved Rings strips' }).toEqual({ starterPending: false, strips: 3 });
}
