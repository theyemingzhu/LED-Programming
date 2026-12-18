import { test, expect } from '@playwright/test';
import { openFence } from './harness/soundFence';

// "Listens to": every input fills the same three levels the sound reactions
// read. The camera is Chromium's pretend camera (a moving test picture), the
// file is a real WAV played by the browser, and the headband is a stand-in
// Bluetooth device that sends real Muse packets of a 10 Hz (alpha) wave.

test.use({
  permissions: ['microphone', 'camera'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});

const meterBars = (page: any) => page.getByTestId('sound-meter').evaluate((el: HTMLElement) => ['--b', '--m', '--h'].map(name => Number(el.style.getPropertyValue(name) || 0)));

async function peakBars(page: any, ms = 4000) {
  const peak = [0, 0, 0];
  const start = Date.now();
  while (Date.now() - start < ms) {
    const bars = await meterBars(page);
    bars.forEach((value: number, index: number) => { peak[index] = Math.max(peak[index], value); });
    await page.waitForTimeout(100);
  }
  return peak;
}

async function openSound(page: any) {
  await openFence(page);
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('sound-pulse').click();
}

test('Listens to: the menu offers every input, and Drift moves the levels until stopped', async ({ page }) => {
  await openSound(page);
  await page.getByTestId('sound-input').click();
  for (const id of ['mic', 'file', 'picture', 'camera', 'brain', 'drift']) await expect(page.getByTestId(`sound-input-${id}`)).toBeVisible();
  await page.getByTestId('sound-input-drift').click();
  const listen = page.getByTestId('sound-listen');
  await expect(listen).toHaveAttribute('aria-pressed', 'true');
  await expect(listen).toHaveAttribute('data-input', 'drift');
  await expect(listen).toHaveAttribute('title', 'Following Drift: Slow, Middle, Quick. Press to stop.');
  const peak = await peakBars(page, 1500);
  expect(peak[0] + peak[1]).toBeGreaterThan(0.2);
  // The button stops it; pressed again it starts the last input chosen.
  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('sound-meter')).toHaveCount(0);
  await listen.click();
  await expect(listen).toHaveAttribute('data-input', 'drift');
  await page.getByTestId('sound-input').click();
  await page.getByTestId('sound-input-stop').click();
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
});

test('Listens to: the camera picture moves the levels, and stopping lets the camera go', async ({ page }) => {
  await page.addInitScript(() => {
    const streams: MediaStream[] = [];
    (window as any).__streams = streams;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { const stream = await original(constraints); streams.push(stream); return stream; };
  });
  await openSound(page);
  await page.getByTestId('sound-input').click();
  await page.getByTestId('sound-input-camera').click();
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('title', 'Following Camera: Light, Movement, Change. Press to stop.');
  const peak = await peakBars(page);
  expect(peak[0]).toBeGreaterThan(0.05); // the test picture has light
  expect(peak[1]).toBeGreaterThan(0.05); // and it moves
  await page.getByTestId('sound-listen').click();
  await expect.poll(() => page.evaluate(() => ((window as any).__streams as MediaStream[]).flatMap(stream => stream.getTracks().map(track => track.readyState)))).toEqual(['ended']);
});

function wav(seconds = 3, rate = 22050) {
  const samples = seconds * rate;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + samples * 2, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) {
    const t = i / rate;
    const beat = Math.exp(-8 * ((t * 2) % 1)); // a kick twice a second
    const value = 0.8 * beat * Math.sin(2 * Math.PI * 70 * t) + 0.2 * Math.sin(2 * Math.PI * 880 * t);
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32000), 44 + i * 2);
  }
  return buffer;
}

test('Listens to: a music file plays and its beat moves the levels', async ({ page }) => {
  await openSound(page);
  await page.getByTestId('sound-input').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('sound-input-file').click();
  await (await chooser).setFiles({ name: 'Kick.wav', mimeType: 'audio/wav', buffer: wav() });
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('title', 'Following File: Kick.wav: Bass, Mids, Highs. Press to stop.');
  await expect(page.getByTestId('sound-error')).toHaveCount(0);
  const peak = await peakBars(page);
  expect(peak[0]).toBeGreaterThan(0.1);
  await page.getByTestId('sound-listen').click();
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('aria-pressed', 'false');
});

test('Listens to: a brainwave headband with more alpha lifts Calm', async ({ page }) => {
  await page.addInitScript(() => {
    // A stand-in Muse: four EEG channels sending real 12-bit packets of a 10 Hz wave.
    const listeners: Record<string, Function[]> = {};
    const written: number[][] = [];
    (window as any).__museWritten = written;
    let timer: any = null;
    let sample = 0;
    const packet = () => {
      const bytes = new Uint8Array(20);
      const values = Array.from({ length: 12 }, (_, i) => {
        const t = (sample + i) / 256;
        const uv = 30 * Math.sin(2 * Math.PI * 10 * t) + 5 * Math.sin(2 * Math.PI * 21 * t);
        return Math.max(0, Math.min(4095, Math.round(uv / 0.48828125 + 2048)));
      });
      for (let i = 0; i < 6; i += 1) {
        const a = values[i * 2]; const b = values[i * 2 + 1];
        bytes[2 + i * 3] = a >> 4; bytes[3 + i * 3] = ((a & 15) << 4) | (b >> 8); bytes[4 + i * 3] = b & 255;
      }
      return bytes;
    };
    const characteristic = (uuid: string) => ({
      uuid,
      addEventListener: (_: string, fn: Function) => { (listeners[uuid] ||= []).push(fn); },
      startNotifications: async () => {},
      writeValue: async (value: Uint8Array) => { written.push([...value]); },
    });
    const service = { getCharacteristic: async (uuid: string) => characteristic(uuid) };
    const device = {
      gatt: { connect: async () => ({ getPrimaryService: async () => service }), disconnect: () => { clearInterval(timer); } },
      addEventListener: () => {}, removeEventListener: () => {},
    };
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async () => {
      timer = setInterval(() => {
        for (let n = 0; n < 4; n += 1) { // 4 packets of 12 = about 1/5 s of EEG, every 1/5 s
          const bytes = packet();
          for (const uuid of Object.keys(listeners)) for (const fn of listeners[uuid]) fn({ target: { value: new DataView(bytes.buffer) } });
          sample += 12;
        }
      }, 188);
      return device;
    } } });
  });
  await openSound(page);
  await page.getByTestId('sound-input').click();
  await page.getByTestId('sound-input-brain').click();
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('title', 'Following Brainwaves: Deep, Calm, Focus. Press to stop.');
  // Halt, preset, start, resume, as the headband expects.
  await expect.poll(() => page.evaluate(() => (window as any).__museWritten.map((bytes: number[]) => String.fromCharCode(...bytes.slice(1, -1))))).toEqual(['h', 'p21', 's', 'd']);
  const peak = await peakBars(page, 5000);
  expect(peak[1]).toBeGreaterThan(0.2); // Calm
  await page.getByTestId('sound-listen').click();
  await expect(page.getByTestId('sound-listen')).toHaveAttribute('aria-pressed', 'false');
});
