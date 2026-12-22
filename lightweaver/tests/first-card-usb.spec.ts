import { test, expect, type Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';

const cardId = 'lw-112233aabbcc';
const host = '192.168.18.70';

async function firstStart(page: Page, granted: boolean, bootId = 'boot-matrix-1') {
  const spec = { ...cardState('playing'), exactWrites: true, ownerNoTouch: true };
  const card = createCardSimulator(spec, { cardId });
  await card.install(page, [host]);
  await page.route(/^https?:\/\/(lightweaver\.local|192\.168\.4\.1)\//, route => route.abort());
  await page.addInitScript(({ cardId, host, granted, bootId, firmwareVersion, buildId, buildNumber }) => {
    const log = (window as any).__firstUsb = { chooser: 0, opens: 0, closes: 0, commands: [] as string[] };
    let sink: ReadableStreamDefaultController<Uint8Array>;
    const port: any = {
      getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
      open: async () => {
        log.opens++;
        let partial = '';
        port.readable = new ReadableStream({ start(controller) { sink = controller; } });
        port.writable = new WritableStream({ write(bytes) {
          partial += new TextDecoder().decode(bytes);
          if (!partial.includes('\n')) return;
          const request = JSON.parse(partial);
          partial = '';
          log.commands.push(request.command);
          if (request.command === 'hello') sink.enqueue(new TextEncoder().encode(JSON.stringify({
            ...request, ok: true, cardId, bootId, buildId, buildNumber, firmwareVersion,
            wifi: { transition: 'station', stationIp: host }, hasProject: true,
          }) + '\n'));
        } });
      },
      close: async () => { log.closes++; port.readable = port.writable = null; },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => granted ? [port] : [],
      requestPort: async () => { log.chooser++; return port; },
    } });
  }, { cardId, host, granted, bootId, firmwareVersion: spec.firmwareVersion, buildId: spec.buildId, buildNumber: spec.buildNumber });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('first-run-card-door')).toBeEnabled({ timeout: 20000 });
  expect(await page.evaluate(() => (window as any).__firstUsb.opens)).toBe(0);
  return card;
}

for (const [action, granted] of [['first-run-card-door', true], ['setup-connect-card', true], ['first-run-card-door', false]] as const) {
  test(action + ' pairs the verified cable in one press ' + (granted ? 'with a grant' : 'including the browser choice'), async ({ page }) => {
    const card = await firstStart(page, granted);
    await page.getByTestId(action).click();
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: granted ? 0 : 1, opens: 1, closes: 1, commands: ['hello'] });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
    await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toHaveCount(0);
    expect(card.state.bootId).toBe('boot-matrix-1');
  });
}

test('a verified cable replaces the old network search while both setup addresses are still silent', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const original = window.fetch;
    const counts = (window as any).__setupChecks = { started: 0, cancelled: 0 };
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== '/api/status' || !['192.168.4.1', 'lightweaver.local'].includes(url.hostname)) {
        return original.call(window, input, init);
      }
      counts.started++;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          counts.cancelled++;
          reject(new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      });
    };
  });
  await firstStart(page, true);
  const checks = () => page.evaluate(() => (window as any).__setupChecks);
  await expect.poll(checks).toEqual({ started: 2, cancelled: 0 });
  await page.getByTestId('first-run-card-door').click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
  await expect.poll(checks, { timeout: 1800 }).toEqual({ started: 2, cancelled: 2 });
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
});

test('a restart between USB and Wi-Fi offers recovery without pairing a stale card', async ({ page }) => {
  await firstStart(page, true, 'previous-boot');
  await page.getByTestId('first-run-card-door').click();
  await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
});

test('checking the cable keeps keyboard focus and ignores repeated Enter until Escape returns to Find', async ({ page }) => {
  await firstStart(page, true, 'previous-boot');
  await page.evaluate(() => {
    const serial = (navigator as any).serial;
    const original = serial.getPorts;
    const paused = new Promise<void>(release => { (window as any).__releasePorts = release; });
    serial.getPorts = async () => { await paused; return original(); };
  });
  const find = page.getByTestId('first-run-card-door');
  await find.focus();
  await page.keyboard.press('Enter');
  await expect(find).toBeDisabled();
  await expect(find).toBeFocused();
  await page.keyboard.press('Enter');
  await page.evaluate(() => (window as any).__releasePorts());
  await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
  await expect(page.locator('#card-connection-center')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(find).toBeFocused();
  await expect(find).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
});
