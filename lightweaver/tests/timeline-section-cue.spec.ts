import { test, expect } from '@playwright/test';
// The Playlist screen's "Add section cue" form is now the Timeline's Section button; Play on the card
// can be set before a card is connected.
for (const reloadOnClick of [false, true]) test('the Timeline adds a section cue and sets Play on the card with no card connected'
  + (reloadOnClick ? ' across an immediate reload' : ''), async ({ page }) => {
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
  const playlists = () => page.evaluate(() => ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(key =>
    (JSON.parse(localStorage.getItem(key) || '{}').devices?.standaloneController?.playlist || []).map((i: any) => [i.type, i.label])));
  const expected = [[['combo', first]], [['combo', first]]];
  if (reloadOnClick) {
    // Reload in each cue's own click, before the regular draft timer fires.
    // A later Play change can otherwise mask a playlist one edit behind.
    for (const index of [0, 1]) {
      if (index) {
        await page.getByTestId('timeline-section-cue').click();
        const second = await items.nth(index).innerText();
        expect(second).not.toBe(first);
        for (const copy of expected) copy.push(['combo', second]);
      }
      await page.evaluate(() => window.addEventListener('click', () => location.reload(), { once: true }));
      await Promise.all([page.waitForEvent('domcontentloaded'), items.nth(index).click()]);
      expect(await playlists()).toEqual(expected);
    }
  } else {
    await items.first().click();
    await expect.poll(playlists).toEqual(expected);
  }
  await page.getByTestId('timeline-card').click();
  await expect(page.getByTestId('timeline-card-play-on')).toBeVisible();
  await page.getByTestId('timeline-card-play-on').click();
  await expect.poll(() => page.evaluate(() => ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(key =>
    JSON.parse(localStorage.getItem(key) || '{}').devices?.standaloneController?.controls?.playlist?.enabled))).toEqual([true, true]);
  expect(await playlists()).toEqual(expected);
});
