import { test, expect } from '@playwright/test';
import { openFence, brightness, mean } from './harness/soundFence';

// The real Listen path, end to end, with Chromium's pretend microphone (a
// beeping fake device). Nothing in Studio is faked: getUserMedia, the audio
// context and the analyser are the browser's own.

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const meterBars = (page: any) => page.getByTestId('sound-meter').evaluate((el: HTMLElement) => ['--b', '--m', '--h'].map(name => Number(el.style.getPropertyValue(name) || 0)));

test('Listen opens the pretend microphone, the meter and the lights move, and a second press lets go', async ({ page }) => {
  // Watch the browser's own microphone streams so release can be proven.
  await page.addInitScript(() => {
    const streams: MediaStream[] = [];
    (window as any).__micStreams = streams;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { const stream = await original(constraints); streams.push(stream); return stream; };
  });
  const trackStates = () => page.evaluate(() => ((window as any).__micStreams as MediaStream[]).flatMap(stream => stream.getTracks().map(track => track.readyState)));
  await openFence(page);
  await page.getByTitle('Turn the light preview on or off').click();
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('sound-pulse').click();

  const listen = page.getByTestId('sound-listen');
  await expect(page.getByTestId('sound-meter')).toHaveCount(0);
  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sound-meter')).toBeVisible();
  await expect(page.getByTestId('sound-error')).toHaveCount(0);

  expect(await trackStates()).toEqual(['live']);

  // The pretend microphone beeps; the meter must leave zero within a few seconds.
  let peak = 0;
  const start = Date.now();
  const seen: number[] = [];
  while (Date.now() - start < 6000) {
    const bars = await meterBars(page);
    peak = Math.max(peak, ...bars);
    seen.push(...bars);
    if (peak > 0) break;
    await page.waitForTimeout(100);
  }
  test.info().annotations.push({ type: 'fake mic peak', description: String(peak) });
  expect(peak, 'the pretend microphone should move the meter').toBeGreaterThan(0);

  // The reacting layer's lights change over time while a plain layer holds still.
  await page.waitForTimeout(2000);
  const reacting: number[] = []; const plain: number[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) {
    reacting.push(mean(await brightness(page, 'strip-1')));
    plain.push(mean(await brightness(page, 'strip-5')));
    await page.waitForTimeout(60);
  }
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  test.info().annotations.push({ type: 'swing', description: `reacting ${spread(reacting).toFixed(1)} plain ${spread(plain).toFixed(1)}` });
  expect(spread(plain)).toBeLessThan(1);
  expect(spread(reacting)).toBeGreaterThan(1);

  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('sound-meter')).toHaveCount(0);
  // Released: the microphone track the browser handed out has ended.
  expect(await trackStates()).toEqual(['ended']);
});
