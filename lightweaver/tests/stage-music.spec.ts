import { test, expect } from '@playwright/test';

// Stage's Music source (components/stage/): the four places a sound lights, and
// a whole song turned into a planned show.

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});

/** A mono WAV: quiet, loud, quiet, long enough for each to be a part. */
function wav() {
  const rate = 8000;
  const samples = rate * 44;
  const out = Buffer.alloc(44 + samples * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + samples * 2, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) {
    const loud = i >= rate * 14 && i < rate * 30;
    out.writeInt16LE(Math.round(Math.sin(i * 0.3) * (loud ? 26000 : 1500)), 44 + i * 2);
  }
  return out;
}

const saved = (page: any) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

test('Music shows its four places, and a song becomes a show that switches looks', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('Enter');

  await page.getByTestId('layout-tool-stage').click();
  await page.getByTestId('stage-source-music').click();
  for (const id of ['drums', 'bass', 'melody', 'highs']) await expect(page.getByTestId(`stage-music-${id}`)).toBeVisible();
  await expect(page.getByTestId('stage-music-input')).toHaveValue('mic');
  await expect(page.getByTestId('stage-music-error')).toHaveCount(0);
  // The fake microphone beeps, so the bass meter moves.
  await expect.poll(() => page.getByTestId('stage-music-bass').locator('.stg-meter').evaluate(node => Number((node as HTMLElement).style.getPropertyValue('--v'))), { timeout: 20_000 }).toBeGreaterThan(0);

  // Pad 2 is playing; the first part takes the first pad's look.
  await expect(page.getByTestId('stage-pad-2')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('stage-song-file').setInputFiles({ name: 'evening.wav', mimeType: 'audio/wav', buffer: wav() });
  const strip = page.getByTestId('stage-song');
  await expect(strip).toContainText('evening.wav');
  await expect(page.getByTestId('stage-song-part-1')).toContainText('Quiet · ');
  await expect(strip).toContainText('Peak · ');
  await expect(page.getByTestId('stage-song-time')).toHaveText('0:00 / 0:44');
  await page.getByTestId('stage-song-play').click();
  await expect(page.getByTestId('stage-song-play')).toHaveText('Pause');
  await expect(page.getByTestId('stage-pad-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stage-song-time')).not.toHaveText('0:00 / 0:44');
  await page.getByTestId('stage-song-play').click();

  // Give the first part the second look, then keep the show.
  await page.getByTestId('stage-song-part-1').click();
  await expect(strip).toContainText('Tap a look below to give it to this part.');
  const second = (await page.getByTestId('stage-pad-2').locator('.stg-pad-name').textContent())!;
  await page.getByTestId('stage-pad-2').click();
  await expect(page.getByTestId('stage-song-part-1')).toHaveText(`Quiet · ${second}`);
  const parts = await page.locator('.stg-song-part').count();
  await page.getByTestId('stage-song-keep').click();
  await expect(strip).toContainText('to the Timeline');
  await expect.poll(async () => JSON.stringify(await saved(page)).match(/"type":"comp"/g)?.length || 0).toBeGreaterThanOrEqual(parts);

  if (process.env.LW_SHOT) {
    await page.getByTestId('stage-song-play').click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: process.env.LW_SHOT });
  }

  // Closing the strip, and Music off, leave nothing behind.
  await page.getByTestId('stage-song-close').click();
  await expect(strip).toHaveCount(0);
  await page.getByTestId('stage-source-music').click();
  await expect(page.getByTestId('stage-panel')).toBeHidden();
  await page.getByTestId('stage-done').click();
  await expect(page.getByTestId('stage')).toHaveCount(0);
});
