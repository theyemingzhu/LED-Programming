import { test, expect } from '@playwright/test';
import { openFence, saved } from './harness/soundFence';
import { guardLaunchOptions } from './harness/networkGuard';

// A shared browser tab as light and sound (lib/tabCapture.js), and the kick
// found in any sound (lib/beatDetector.js). The tab is a stand-in made in the
// page: an animated canvas and a 120 beats-a-minute bass drum made with the
// browser's own audio, handed to Studio through getDisplayMedia the way the
// browser's tab chooser would. Studio's analyser, capture and overlay are real.

const args = ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
test.use({
  permissions: ['microphone'],
  launchOptions: { ...guardLaunchOptions, ...(process.env.LW_CHROMIUM ? { executablePath: process.env.LW_CHROMIUM } : {}), args: [...((guardLaunchOptions as any)?.args || []), ...args] },
});

const shots = process.env.LW_SHOT_DIR || '';

async function standInTab(page: any) {
  await page.addInitScript(() => {
    (navigator.mediaDevices as any).getDisplayMedia = async () => {
      // The picture: warm bands that sweep across, like a Hydra sketch.
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 180;
      const g = canvas.getContext('2d')!;
      const draw = () => {
        const t = performance.now() / 1000;
        for (let x = 0; x < 320; x += 8) {
          const hue = (x / 320) * 120 + t * 80;
          g.fillStyle = `hsl(${hue % 360} 85% ${45 + 20 * Math.sin(x / 30 - t * 3)}%)`;
          g.fillRect(x, 0, 8, 180);
        }
        requestAnimationFrame(draw);
      };
      draw();
      const video = canvas.captureStream(30);
      // The sound: a bass drum on every beat at 120 a minute.
      const context = new AudioContext();
      await context.resume();
      const out = context.createMediaStreamDestination();
      const hit = (at: number) => {
        const osc = context.createOscillator();
        const gain = context.createGain();
        osc.frequency.setValueAtTime(110, at);
        osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(1, at + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
        osc.connect(gain).connect(out);
        osc.start(at); osc.stop(at + 0.3);
      };
      let next = context.currentTime + 0.1;
      setInterval(() => { while (next < context.currentTime + 0.5) { hit(next); next += 0.5; } }, 100);
      return new MediaStream([...video.getVideoTracks(), ...out.stream.getAudioTracks()]);
    };
  });
}

const ledFill = (page: any, id: string) => page.evaluate((testId: string) => document.querySelector(`[data-testid="${testId}"] circle`)?.getAttribute('fill') || '', id);

test('a shared tab paints the lights live, follows its sound, and finds the beat', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await standInTab(page);
  await openFence(page);
  await page.getByTitle('Turn the light preview on or off').click();

  // A new overlay, then its picture becomes the live tab.
  await page.getByTestId('dock-tab-overlays').click();
  await page.getByTestId('placed-swatch-rings-tide').click();
  await expect.poll(async () => ((await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays || []).length).toBe(1);
  await page.getByTestId('overlay-row-o1').dblclick();
  await expect(page.getByTestId('overlay-options-dialog')).toBeVisible();
  await page.getByTestId('overlay-opt-live-share').click();
  await expect(page.getByTestId('overlay-opt-live-info')).toHaveText(/Shared tab, with sound/);
  await expect(page.getByTestId('overlay-opt-live-note')).toBeVisible();
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays?.[0]?.picture?.mode).toBe('live');
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.overlays?.[0]?.name).toBe('Live tab');
  if (shots) await page.getByTestId('overlay-options-dialog').screenshot({ path: `${shots}/live-tab-options.png` });

  // The lights move with the tab's picture.
  const first = await ledFill(page, 'strip-led-strip-1-10');
  await expect.poll(() => ledFill(page, 'strip-led-strip-1-10'), { timeout: 5000 }).not.toBe(first);

  // Sharing started following the tab's sound, since nothing else was listening.
  await page.getByTestId('overlay-opt-done').click();
  await page.getByTestId('dock-tab-layers').click().catch(() => {});
  await page.getByTestId('layer-row-l1').click();
  const listen = page.getByTestId('sound-listen');
  await expect(listen).toHaveAttribute('data-input', 'tab');
  await expect(listen).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('sound-kick').click();

  // The beat: learned within a few seconds, close to 120.
  await expect.poll(async () => Number(await page.getByTestId('sound-beat').getAttribute('data-bpm')), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(112);
  const bpm = Number(await page.getByTestId('sound-beat').getAttribute('data-bpm'));
  expect(bpm).toBeLessThanOrEqual(128);
  test.info().annotations.push({ type: 'tab bpm', description: String(bpm) });
  if (shots) await page.screenshot({ path: `${shots}/live-tab-layout.png` });

  // Stopping the share lets go of the tab everywhere.
  await page.evaluate(async () => (await import('/src/lib/tabCapture.js')).tabCapture.stop());
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
});

test('the Kick reaction finds the beat off the microphone', async ({ page }) => {
  test.setTimeout(90_000);
  // The microphone hears a bass drum: Chromium's pretend microphone is swapped
  // for the same 120 a minute drum, made by the browser's own audio.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const out = context.createMediaStreamDestination();
      let next = context.currentTime + 0.1;
      setInterval(() => {
        while (next < context.currentTime + 0.5) {
          const osc = context.createOscillator(); const gain = context.createGain();
          osc.frequency.setValueAtTime(100, next); osc.frequency.exponentialRampToValueAtTime(45, next + 0.12);
          gain.gain.setValueAtTime(0.0001, next); gain.gain.exponentialRampToValueAtTime(1, next + 0.005); gain.gain.exponentialRampToValueAtTime(0.001, next + 0.25);
          osc.connect(gain).connect(out); osc.start(next); osc.stop(next + 0.3);
          next += 0.5;
        }
      }, 100);
      return out.stream;
    };
  });
  await openFence(page);
  await page.getByTitle('Turn the light preview on or off').click();
  await page.getByTestId('layer-row-l2').click();
  // Choose the Kick reaction for the right bars, then Listen.
  await page.getByTestId('sound-kick').click();
  await expect.poll(async () => JSON.stringify((await saved(page))?.layout?.groupings || {})).toContain('"react":"kick"');
  await page.getByTestId('sound-listen').click();
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Number(await page.getByTestId('sound-beat').getAttribute('data-bpm')), { timeout: 30_000 }).toBeGreaterThanOrEqual(112);

  // The kicking bars flash on the beat: their brightness swings far more than the plain bars'.
  // Sampled inside the page on every frame, so short flashes are not missed.
  const { reacting, plain } = await page.evaluate(() => new Promise<{ reacting: number[]; plain: number[] }>(resolve => {
    const read = (id: string) => {
      let total = 0;
      for (let index = 0; index < 20; index += 1) {
        const parts = (document.querySelector(`[data-testid="strip-led-${id}-${index}"] circle`)?.getAttribute('fill')?.match(/[\d.]+/g) || []).map(Number);
        total += parts.length >= 3 ? parts[0] + parts[1] + parts[2] : 0;
      }
      return total / 20;
    };
    const out = { reacting: [] as number[], plain: [] as number[] };
    const start = performance.now();
    const tick = () => {
      out.reacting.push(read('strip-5')); out.plain.push(read('strip-1'));
      if (performance.now() - start < 3000) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
  }));
  const swing = (values: number[]) => Math.max(...values) - Math.min(...values);
  test.info().annotations.push({ type: 'swing', description: `${swing(reacting)} vs ${swing(plain)}` });
  expect(swing(plain)).toBeLessThan(1);
  expect(swing(reacting)).toBeGreaterThan(40);
});
