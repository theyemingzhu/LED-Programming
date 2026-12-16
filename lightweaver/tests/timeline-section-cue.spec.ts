import { test, expect } from '@playwright/test';
// The Playlist screen's "Add section cue" form is now the Timeline's Section button; Play on the card
// can be set before a card is connected.
test('the Timeline adds a section cue and sets Play on the card with no card connected', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  await page.getByTestId('timeline-section-cue').click();
  const menu = page.getByTestId('timeline-section-cue-menu');
  await expect(menu).toBeVisible();
  const items = menu.getByRole('menuitem');
  const first = (await items.allInnerTexts())[0];
  await items.first().click();
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').devices?.standaloneController?.playlist || []).map((i: any) => [i.type, i.label]))).toEqual([['combo', first]]);
  await page.getByTestId('timeline-card').click();
  await expect(page.getByTestId('timeline-card-play-on')).toBeVisible();
  await page.getByTestId('timeline-card-play-on').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').devices?.standaloneController?.controls?.playlist?.enabled)).toBe(true);
});
