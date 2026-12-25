import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';

// Stage's Voice, Room and Breath panels, with Chromium's pretend microphone
// playing a steady hum from a file this spec writes (the built-in fake device only
// beeps). getUserMedia, the audio context and the analyser are the browser's own.

const HUM = join(tmpdir(), 'lw-stage-hum-150hz.wav');
function writeHum(path: string, rate = 48000, seconds = 10) {
  const data = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i += 1) data.writeInt16LE(Math.round(Math.sin((i / rate) * Math.PI * 2 * 150) * 0.15 * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([head, data]));
}
writeHum(HUM);

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${HUM}`] },
});

test('a hum becomes a pad, the room is followed, and Breath offers its choices', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  // Watch the microphone streams, to prove each one is let go.
  await page.addInitScript(() => {
    const streams: MediaStream[] = [];
    (window as any).__micStreams = streams;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { const stream = await original(constraints); streams.push(stream); return stream; };
  });
  const open = () => page.evaluate(() => ((window as any).__micStreams as MediaStream[])
    .flatMap(stream => stream.getTracks()).filter(track => track.readyState === 'live').length);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await page.getByTestId('layout-tool-stage').click();
  await expect(page.getByTestId('stage')).toBeVisible();
  const pads = page.locator('[data-testid^="stage-pad-"]');
  await expect(pads.first()).toBeVisible();
  const before = await pads.count();

  // Voice: hold, hum, a sentence, keep it.
  await page.getByTestId('stage-source-voice').click();
  await page.getByTestId('stage-voice-name').fill('Ada');
  const hold = (await page.getByTestId('stage-voice-hold').boundingBox())!;
  await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId('stage-voice-hold')).toHaveText('Listening…');
  await expect.poll(open).toBe(1);
  await page.waitForTimeout(2400);
  await page.mouse.up();
  await expect.poll(open).toBe(0);
  await expect(page.getByTestId('stage-voice-say')).toHaveText(/voice|laugh/i);
  await page.getByTestId('stage-voice-keep').click();
  await expect(page.getByTestId('stage-voice-say')).toHaveText('Kept. It is in the row below.');
  await expect(pads).toHaveCount(before + 1);
  await expect(pads.nth(before)).toContainText("Ada's light");
  await expect(pads.nth(before)).toHaveAttribute('aria-pressed', 'true');

  // A short press makes nothing.
  await page.getByTestId('stage-voice-hold').click();
  await expect(page.getByTestId('stage-voice-say')).toHaveText(/Hold/);
  await expect.poll(open).toBe(0);

  // From the keyboard: one press starts, the next stops. A pad puts an unkept look away.
  await page.getByTestId('stage-voice-hold').focus();
  await page.keyboard.press('Enter');
  await expect.poll(open).toBe(1);
  await page.waitForTimeout(2000);
  await page.keyboard.press('Enter');
  await expect.poll(open).toBe(0);
  await expect(page.getByTestId('stage-voice-keep')).toBeVisible();
  await pads.first().click();
  await expect(page.getByTestId('stage-voice-keep')).toHaveCount(0);

  // Room: follow, a sentence; switching the source off lets the microphone go.
  await page.getByTestId('stage-source-room').click();
  await expect(page.getByTestId('stage-voice-say')).toBeHidden();
  await page.getByTestId('stage-room-follow').click();
  await expect(page.getByTestId('stage-room-follow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('stage-room-say')).toHaveText(/^(The room is quiet|People are talking|Music is playing)/);
  await expect.poll(open).toBe(1);

  // Breath switches Room off, and offers its choices without a headband.
  await page.getByTestId('stage-source-breath').click();
  await expect.poll(open).toBe(0);
  await expect(page.getByTestId('breathe-follow')).toBeVisible();
  await expect(page.getByTestId('breathe-breath')).toBeVisible();
  await page.getByTestId('stage-breath-start').click();
  await expect(page.getByTestId('breathe-now')).toBeVisible();
  await page.getByTestId('stage-source-breath').click();
  await expect(page.getByTestId('breathe-now')).toHaveCount(0);
});

test('a clap while the room is followed answers with one ripple', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  // A microphone this test can make quiet and loud.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const gain = context.createGain();
      const out = context.createMediaStreamDestination();
      gain.gain.value = 0.001;
      tone.connect(gain).connect(out);
      tone.start();
      void context.resume();
      (window as any).__clap = () => {
        gain.gain.setValueAtTime(0.4, context.currentTime);
        gain.gain.setValueAtTime(0.001, context.currentTime + 0.25);
      };
      return out.stream;
    };
  });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const picker = page.getByTestId('layout-primitive-picker');
  await picker.getByRole('button', { name: 'Rings', exact: true }).click();
  await picker.getByRole('button', { name: /Create/ }).click();
  await page.getByTestId('mode-arrange').click();
  await page.getByTestId('layout-tool-stage').click();
  await page.getByTestId('stage-source-room').click();
  await page.getByTestId('stage-record').click();
  await page.getByTestId('stage-room-follow').click();
  await expect(page.getByTestId('stage-room-say')).toHaveText(/^The room is quiet/);
  await page.waitForTimeout(1500);
  await page.evaluate(() => (window as any).__clap());
  await page.waitForTimeout(800);
  await page.getByTestId('stage-record').click();
  // The ripple is a tap of light, so it is in the take.
  await expect.poll(() => page.evaluate(() => {
    const takes = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.groupings?.takes || {};
    return Object.values(takes).flatMap((take: any) => take.events || []).length;
  })).toBe(1);
});
