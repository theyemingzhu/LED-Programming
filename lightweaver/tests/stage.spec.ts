import { test, expect } from '@playwright/test';

// Stage: Layout's full-screen performance view (components/stage/). It paints
// with Paint live's own store, so a take lands on the comp like any other.

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

test('Stage opens from Layout, plays comps and paint, and Done puts Layout back', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('Enter');

  const light = page.getByTestId('layout-light');
  const play = page.locator('.la-preview-play').first();
  if (await light.getAttribute('aria-pressed') === 'true') await light.click();
  while (await light.getAttribute('aria-pressed') === 'true') await light.click();
  const playing = await play.getAttribute('aria-pressed');

  // In by the tool strip.
  await page.getByTestId('layout-tool-stage').click();
  await expect(page).toHaveURL(/stage=open/);
  await expect(page.getByTestId('stage')).toBeVisible();
  await expect(page.getByTestId('stage-tools')).toBeVisible();
  await expect(page.getByTestId('paint-live-surface')).toBeVisible();
  await expect(page.getByTestId('layers-panel')).toBeHidden();
  await expect(page.getByTestId('layout-tool-strip')).toBeHidden();
  const bar = (await page.getByTestId('stage').boundingBox())!;
  expect(bar.y).toBe(0);
  expect(bar.width).toBe(1180);

  // A source chip shows its panel; a second tap turns it off.
  await page.getByTestId('stage-source-music').click();
  await expect(page.getByTestId('stage-panel')).toBeVisible();
  await expect(page.getByTestId('stage-panel')).toContainText('This part is being built.');
  await page.getByTestId('stage-source-room').click();
  await expect(page.getByTestId('stage-say')).toHaveText('Music was switched off, because Room listens to the same microphone.');
  await expect(page.getByTestId('stage-source-music')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('stage-source-room').click();
  await expect(page.getByTestId('stage-panel')).toBeHidden();

  // Brush, and the comp pads.
  await page.getByTestId('stage-brush-glow').click();
  await expect(page.getByTestId('stage-brush-glow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stage-pad-2')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('stage-pad-1').click();
  await expect(page.getByTestId('stage-pad-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stage-pad-2')).toHaveAttribute('aria-pressed', 'false');

  // Record a tap, and leave while still recording: the take is kept.
  await page.getByTestId('stage-record').click();
  await expect(page.getByTestId('stage-record')).toHaveAttribute('aria-pressed', 'true');
  const surface = (await page.getByTestId('layout-stage').boundingBox())!;
  await page.mouse.click(surface.x + surface.width / 2 + 60, surface.y + surface.height / 2);
  await page.getByTestId('stage-done').click();

  await expect(page).not.toHaveURL(/stage=open/);
  await expect(page.getByTestId('stage')).toHaveCount(0);
  await expect(page.getByTestId('paint-live-touch')).toHaveCount(0);
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('layout-tool-strip')).toBeVisible();
  // The light and play switches are as they were before Stage.
  await expect(light).toHaveAttribute('aria-pressed', 'false');
  await expect(play).toHaveAttribute('aria-pressed', String(playing));
  await expect.poll(async () => Object.keys((await saved(page))?.layout?.groupings?.takes || {})).toEqual(['take1']);

  // Paint live's own bar still records a take (it shares the stop with Stage).
  await page.getByTestId('layout-tool-paint').click();
  await page.getByTestId('paint-live-rec').click();
  const canvas = (await page.getByTestId('layout-stage').boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width / 2 + 40, canvas.y + canvas.height / 2);
  await page.getByTestId('paint-live-rec').click();
  await page.getByTestId('paint-live-done').click();
  await expect.poll(async () => Object.keys((await saved(page))?.layout?.groupings?.takes || {})).toEqual(['take1', 'take2']);

  // In by the View menu, and out by Escape.
  await page.getByTestId('menu-button').click();
  await page.getByTestId('menu-view').click();
  await page.getByTestId('menu-item-view-stage').click();
  await expect(page.getByTestId('stage')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('stage')).toHaveCount(0);
  await expect(page.getByTestId('layers-panel')).toBeVisible();
});

test('#screen=layout&stage=open opens Stage on a fresh load', async ({ page }) => {
  await page.goto('/#screen=layout&stage=open', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('stage')).toBeVisible();
  await page.getByTestId('stage-done').click();
  await expect(page.getByTestId('stage')).toHaveCount(0);
});
