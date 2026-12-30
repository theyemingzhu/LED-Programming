// Breathe with the piece (docs/breathe.md): from Layout with a pretend headband and with a stand-in
// Muse, and on an owner's piece, where the light reaches the card and lets go of it again.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { openFence, saved } from './harness/soundFence';
import { openOwnerPiece } from './harness/ownerPiece';

const shot = async (page: Page, name: string) => { if (process.env.LW_SHOT_DIR) await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/${name}.png` }); };
const share = (page: Page, mind: string) => page.getByTestId(`breathe-mind-${mind}`).locator('i').evaluate(el => Number((el as HTMLElement).style.getPropertyValue('--share')));
// The colour most of the picture has: the piece is the only light in it.
const colour = (page: Page) => page.getByTestId('breathe-picture').evaluate((canvas: HTMLCanvasElement) => {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 16) for (let c = 0; c < 3; c += 1) sum[c] += data[i + c];
  return ['red', 'green', 'blue'][sum.indexOf(Math.max(...sum))];
});

const choose = (page: Page, group: string, value: string) => page.locator(`[data-testid="breathe-${group}"] [data-value="${value}"]`).click();

test('a pretend headband turns the piece from gold to green to violet, and nothing in the project changes', async ({ page }) => {
  test.setTimeout(120000);
  await openFence(page);
  // The fixture replaces a single line with eight bars. Wait for the
  // matching patch board to be saved before measuring Breathe's effects.
  await expect.poll(async () => {
    const { wiring, patchBoard } = (await saved(page)).layout;
    return {
      outputs: wiring.outputs.map(({ pin, runIds }) => [pin, runIds.length]),
      wires: patchBoard.dataWireCount,
      patches: patchBoard.patches.map(({ source }) => [source.stripId, source.startLed, source.endLed]),
    };
  }).toEqual({
    outputs: [[16, 4], [17, 4]], wires: 2,
    patches: Array.from({ length: 8 }, (_, i) => [`strip-${i + 1}`, 0, 19]),
  });
  const before = JSON.stringify((await saved(page)).layout);
  await page.evaluate(() => { window.location.hash = '#screen=layout&breathe=open'; });
  await expect(page.getByTestId('breathe-window')).toBeVisible();
  await choose(page, 'follow', 'practice');
  await choose(page, 'breath', 'none');
  await shot(page, 'layout-1-choices');
  await page.getByTestId('breathe-start').click();
  await expect(page.getByTestId('breathe-learning')).toBeVisible();
  // The headband learns its own baseline. A steady Focus during learning
  // and during the first observation measures noise, not a change of state.
  // Include Calm in the same learning period before the first transition.
  await choose(page, 'pretend', 'calm');
  await expect(page.getByTestId('breathe-learning')).toHaveText(/(?:[2-9]\d|100)%$/);
  for (const [mind, is] of [['focus', 'red'], ['calm', 'green'], ['deep', 'blue']]) {
    await choose(page, 'pretend', mind);
    await expect(page.getByTestId(`breathe-mind-${mind}`)).toHaveAttribute('data-lead', 'true', { timeout: 30000 });
    await expect.poll(() => share(page, mind)).toBeGreaterThan(0.8);
    await expect.poll(() => colour(page), { timeout: 15000 }).toBe(is);
    await shot(page, `layout-2-${mind}`);
  }
  await page.getByTestId('breathe-end').click();
  await expect(page.getByTestId('breathe-start')).toBeVisible({ timeout: 10000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('breathe-window')).toHaveCount(0);
  expect(page.url()).not.toContain('breathe=');
  expect(JSON.stringify((await saved(page)).layout)).toBe(before);
});

test('a Muse headband is asked for, heard, and let go of; a bad fit is said', async ({ page }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => {
    // A stand-in Muse: real packets of a 10 Hz wave, or of a headband that is not touching.
    const listeners: Function[] = [];
    let timer: any = 0; let sample = 0;
    const send = () => {
      for (const listener of listeners) {
        const bytes = new Uint8Array(20);
        for (let i = 0; i < 6; i += 1) {
          const [a, b] = [0, 1].map(j => {
            const t = (sample + i * 2 + j) / 256;
            const uv = (window as any).__loose ? 950 : 20 * Math.sin(63 * t) + 20 * Math.sin(19 * t) + 8 * Math.sin(126 * t);
            return Math.round(uv / 0.48828125 + 2048);
          });
          bytes.set([a >> 4, ((a & 15) << 4) | (b >> 8), b & 255], 2 + i * 3);
        }
        listener({ target: { value: new DataView(bytes.buffer) } });
      }
      sample += 12;
    };
    const device = {
      addEventListener() {}, removeEventListener() {},
      gatt: {
        connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => ({
          addEventListener: (_: string, listener: Function) => listeners.push(listener), startNotifications: async () => { timer ||= setInterval(send, 47); }, writeValue: async () => {},
        }) }) }),
        disconnect: () => { clearInterval(timer); (window as any).__gone = true; },
      },
    };
    Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => device } });
  });
  await openFence(page);
  await page.getByTestId('menu-button').click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Breathe with the piece…' }).click();
  await choose(page, 'follow', 'muse');
  await page.getByTestId('breathe-start').click();
  await expect(page.getByTestId('breathe-learning')).toBeVisible();
  await expect(page.getByTestId('breathe-word')).toContainText('Breathe in');
  await expect(page.getByTestId('breathe-word')).toContainText('Breathe out', { timeout: 8000 });
  await expect(page.getByTestId('breathe-mind-focus')).toHaveAttribute('data-lead', 'true', { timeout: 30000 });
  await page.evaluate(() => { (window as any).__loose = true; });
  await expect(page.getByTestId('breathe-quiet')).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => { (window as any).__loose = false; });
  await expect(page.getByTestId('breathe-quiet')).toHaveCount(0, { timeout: 10000 });
  await page.getByTestId('breathe-close').click();
  await expect.poll(() => page.evaluate(() => (window as any).__gone)).toBe(true);
});

for (const [device, size] of [['phone', { width: 393, height: 852 }], ['desktop', { width: 1280, height: 860 }]] as const) {
  test(`${device}: an owner breathes with their piece, never brighter than it is set, and it goes back`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize(size);
    const { card } = await openOwnerPiece(page);
    await page.getByTestId('owner-tab-breathe').click();
    await expect(page.getByTestId('owner-breathe')).toBeVisible();
    await expect(page.locator('[data-testid="breathe-follow"] [data-value="practice"]')).toHaveCount(0);
    await shot(page, `${device}-1-choices`);
    await page.getByTestId('breathe-start').click();
    await expect(page.getByTestId('piece-stage-name')).toContainText('On your piece', { timeout: 20000 });
    await page.waitForTimeout(3500);
    await shot(page, `${device}-2-breathing`);
    await expect.poll(() => card.frames.length).toBeGreaterThan(5);
    expect(card.frames.some((frame: string[]) => frame.some(hex => /[1-9a-f]/i.test(hex)))).toBe(true);
    const room = await page.getByTestId('piece-remote').evaluate(el => ({ s: el.scrollWidth, c: el.clientWidth }));
    expect(room.s).toBeLessThanOrEqual(room.c);
    // Turning the brightness down dims the session too.
    const top = () => Math.max(...(card.frames.at(-1) as string[]).map(hex => parseInt(hex.slice(0, 2), 16)));
    await page.getByTestId('piece-brightness').fill('10');
    await expect.poll(top).toBeLessThanOrEqual(26);
    // Leaving the tab lets go of the piece at once.
    await page.getByTestId('owner-tab-looks').click();
    await page.waitForTimeout(800);
    const count = card.frames.length;
    await page.waitForTimeout(1500);
    expect(card.frames.length).toBe(count);
    expect(card.requests.filter((request: any) => request.path === '/api/config' && request.method === 'POST')).toHaveLength(0);
  });
}
