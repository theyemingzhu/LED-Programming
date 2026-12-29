import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { testBaseURL } from './testPort.mjs';
import { MIN_TAP } from './harness/tapSize';
import { timingProfile } from './harness/practiceTiming';
import { projectAction } from './harness/projectActions';

const CARD_ID = 'lw-aabbccddeeff';
const SSID = 'Gallery USB privacy sentinel';
const PASSWORD = 'Only-USB-secret-2819';
type Outcome = 'connected' | 'ssid-not-found' | 'authentication-failed' | 'unknown' | 'wrong-card' | 'wrong-status-card' | 'wrong-bridge-card' | 'lost-response' | 'already-configured' | 'already-configured-early' | 'already-handoff-ready' | 'uart-silent' | 'uart-ready';

test.afterEach(async ({ page }) => {
  // A navigation can still be loading a Studio module when the test's final
  // assertion completes. Drain the HTTPS proxy routes before Playwright closes
  // the page; `wait` keeps real route errors visible instead of ignoring them.
  await page.unrouteAll({ behavior: 'wait' });
});

// Exercise the production HTTPS app and real newline USB transport. Only the
// physical ESP loader/port is replaced; signed firmware verification and
// commissioning/project persistence stay real.
async function openFreshInstaller(page: Page, request: any, outcome: Outcome = 'connected', { currentInstalled = false, preservingSameBuild = false, skipFind = false, inspectionReadError = false, lanReplyMs = 0, nativeHandoff = '' } = {}) {
  const manifest = await (await request.get('/firmware/release-manifest.json')).json();
  await installHttpsStudio(page, testBaseURL);
  await page.route(/http:\/\/(?:lightweaver\.local|192\.168\.)/, route => route.abort());
  await page.addInitScript(({ cardId, release, selectedOutcome, currentInstalled, preservingSameBuild, inspectionReadError, lanReplyMs, nativeHandoff }) => {
    if (!sessionStorage.getItem('__LW_USB_WIFI_FIXTURE_READY__')) {
      localStorage.clear();
      sessionStorage.clear();
      sessionStorage.setItem('__LW_USB_WIFI_FIXTURE_READY__', '1');
    }
    (window as any).showSaveFilePicker = undefined;
    if (preservingSameBuild) {
      (window as any).__LW_PRESERVING_UPDATE_FIXTURE__ = {
        card: { id: cardId, cardId, firmwareVersion: release.firmwareVersion,
          buildId: release.buildId, buildNumber: release.buildNumber },
        readiness: { cardId, bootId: 'usb-wifi-boot-1', firmwareVersion: release.firmwareVersion,
          buildId: release.buildId, buildNumber: release.buildNumber,
          capabilities: { firmwareUpdate: { version: 1, network: true, softwareGrant: true } } },
      };
      (window as any).__LW_LOAD_UPDATE_RELEASE_FOR_TEST__ = async () => ({ manifest: release });
    }
    const state = { outcome: (sessionStorage.getItem('__LW_USB_WIFI_OUTCOME__') || selectedOutcome) as Outcome, commands: [] as any[], flashWrites: [] as any[], opens: 0, closes: 0, disconnects: 0, provisionCount: 0, generation: 0, resetCount: 0 };
    (window as any).__usbWifiFixture = state;
    let controller: ReadableStreamDefaultController<Uint8Array>;
    let pending = '';
    let attemptId = sessionStorage.getItem('__LW_USB_WIFI_FIXTURE_ATTEMPT__') || '';
    let provisioned = Boolean(attemptId);
    const port: any = {
      readable: null, writable: null,
      open: async () => {
        state.opens += 1;
        port.readable = new ReadableStream({ start(value) { controller = value; } });
        if (state.outcome === 'uart-ready') setTimeout(() => {
          controller.enqueue(new TextEncoder().encode('\nLW_USB_WIFI_READY_1\r\n'));
        }, 120);
        port.writable = new WritableStream({ write(bytes) {
          pending += new TextDecoder().decode(bytes);
          while (pending.includes('\n')) {
            const index = pending.indexOf('\n');
            const line = pending.slice(0, index).trim();
            pending = pending.slice(index + 1);
            if (!line) continue;
            const message = JSON.parse(line);
            state.commands.push(message);
            if (state.outcome === 'uart-silent') continue;
            if (message.command === 'provision') { provisioned = true; attemptId = message.id; sessionStorage.setItem('__LW_USB_WIFI_FIXTURE_ATTEMPT__', attemptId); state.provisionCount += 1; state.generation += 1; }
            const connected = ['already-configured', 'already-configured-early', 'already-handoff-ready'].includes(state.outcome)
              || (provisioned && message.command === 'status' && ['connected', 'lost-response', 'wrong-bridge-card'].includes(state.outcome));
            const failure = provisioned && message.command === 'status' && !connected ? state.outcome : '';
            const response = {
              protocol: 'lightweaver-usb-wifi', version: 1, id: message.id, command: message.command, ok: true,
              cardId: (state.outcome === 'wrong-card' || (state.outcome === 'wrong-status-card' && message.command === 'status')) ? 'lw-112233445566' : cardId,
              bootId: nativeHandoff && !state.flashWrites.length ? 'before-install' : 'usb-wifi-boot-1',
              ...(nativeHandoff ? { hasProject: !state.flashWrites.length } : {}),
              firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber,
              usbWifiProvisioning: true, freshInstallEligible: !connected || state.outcome === 'already-handoff-ready', attemptId,
              wifi: { transition: state.outcome === 'already-configured' ? 'station' : connected ? 'handoff-ready' : failure ? 'failed' : 'setup-ap', transitionPending: state.outcome !== 'already-configured', stationIp: connected && state.outcome !== 'already-configured-early' ? '192.168.18.70' : '', handoffGeneration: attemptId || state.outcome === 'already-handoff-ready' ? Math.max(state.generation, 1) : 0,
                joinFailed: Boolean(failure), lastError: failure, failureReason: failure === 'unknown' ? 'connection_failed' : failure.replaceAll('-', '_'), driverReason: failure === 'ssid-not-found' ? 201 : failure === 'authentication-failed' ? 202 : 0, apActive: true },
              ...(message.command === 'scan' ? { scanning: false, networks: [{ ssid: 'Gallery scanned network', rssi: -42, secure: true }] } : {}),
            };
            if (nativeHandoff && connected) response.wifi.stationIp = '192.168.250.70';
            if (nativeHandoff === 'missed read' && connected
              && state.commands.filter(item => item.command === 'status').length === 1) continue;
            if (message.command === 'provision' && state.outcome === 'lost-response') continue;
            controller.enqueue(new TextEncoder().encode(`${JSON.stringify(response)}\n`));
          }
        } });
      },
      close: async () => {
        state.closes += 1;
        if (nativeHandoff) port.readable = port.writable = null;
      },
      getInfo: () => selectedOutcome.startsWith('uart-')
        ? { usbVendorId: 0x1a86, usbProductId: 0x7523 }
        : { usbVendorId: 0x303a, usbProductId: 0x1001 },
    };
    let activeHost = '192.168.18.70';
    let acked = false;
    const bridgeStats = { allowed: false, captureAttempts: sessionStorage.getItem('__LW_CAPTURE_WINDOW_ATTEMPTS__') === '1',
      types: [] as string[], opens: [] as string[], openUrls: [] as string[], attempts: [] as string[], acked: false,
      holdInspectReadback: false, heldResponses: [] as any[], candidate: false };
    (window as any).__usbWifiBridge = bridgeStats;
    const bridgeStatus = () => {
      const station = acked || state.outcome === 'already-configured';
      const handoffGeneration = state.outcome === 'already-handoff-ready' ? 1 : state.generation;
      return {
        app: 'Lightweaver', provisioningContractVersion: 1,
        cardId: state.outcome === 'wrong-bridge-card' ? 'lw-112233445566' : cardId,
        firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber,
        bootId: 'usb-wifi-boot-1', runtimePhase: 'factory', mode: 'factory-flash', source: 'defaults',
        knownGoodProject: false, commandReady: false, outputReady: false,
        configValid: false, outputs: [], projectId: '', projectFingerprint: '', projectRevision: 0,
        wifi: { transport: 'station', transition: station ? 'station' : 'handoff-ready', transitionPending: !station,
          apActive: !station, stationIp: '192.168.18.70', ip: '192.168.18.70', handoffGeneration },
      };
    };
    const emit = (data: any) => {
      const event = new Event('message');
      Object.defineProperties(event, { data: { value: data }, origin: { value: `http://${activeHost}` }, source: { value: cardTab } });
      window.dispatchEvent(event);
    };
    (bridgeStats as any).releaseHeldResponses = () => {
      bridgeStats.holdInspectReadback = false;
      for (const response of bridgeStats.heldResponses.splice(0)) emit(response);
    };
    const ready = () => emit({ app: 'LightweaverCardBridge', type: 'ready', version: 6, host: activeHost });
    const cardTab = {
      closed: false, focus() {},
      postMessage(message: any) {
        bridgeStats.types.push(message.type);
        let response: any = { ok: true };
        if (message.type === 'status') response = bridgeStatus();
        if (message.type === 'firmware-info') response = { app: 'Lightweaver', cardId, firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber, outputs: [] };
        if (message.type === 'wiring-status') response = {
          app: 'Lightweaver', cardId, firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber,
          state: bridgeStats.candidate ? 'staged' : 'factory', hasCandidate: bridgeStats.candidate,
          activationId: bridgeStats.candidate ? 'fixture_candidate_123456' : '', outputs: [],
        };
        if (message.type === 'wifi-handoff-ack') { acked = true; bridgeStats.acked = true; response = { ok: true, handoffGeneration: bridgeStatus().wifi.handoffGeneration }; }
        if (message.type === 'status' && bridgeStats.holdInspectReadback
          && Object.values(JSON.parse(localStorage.getItem('lw_card_commissioning_registry_v2') || '{}').flows || {})
            .some((entry: any) => Boolean(entry.flow.cardAcknowledgedAt))) {
          bridgeStats.heldResponses.push({ app: 'LightweaverCardBridge', version: 6, id: message.id, ok: true, response });
          return;
        }
        setTimeout(() => emit({ app: 'LightweaverCardBridge', version: 6, id: message.id, ok: true, response }), lanReplyMs);
      },
      location: { set href(value: string) { activeHost = new URL(value).hostname; setTimeout(ready, 0); } },
    };
    window.open = ((url: string) => { bridgeStats.openUrls.push(String(url)); if (!bridgeStats.allowed) { if (bridgeStats.captureAttempts) bridgeStats.attempts.push(String(url)); return null; } activeHost = new URL(url).hostname; if (bridgeStats.captureAttempts) bridgeStats.attempts.push(activeHost); bridgeStats.opens.push(activeHost); setTimeout(ready, 0); return cardTab; }) as any;
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { getPorts: async () => [port], requestPort: async () => port } });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      probeCurrentRuntime: currentInstalled,
      connection: {
        loader: {
          ...(inspectionReadError ? { readFlash: async () => { throw new Error('simulated USB read failure'); } } : {}),
          writeFlash: async (options: any) => {
            state.flashWrites.push({ eraseAll: options.eraseAll, addresses: options.fileArray.map((file: any) => file.address) });
            options.reportProgress(0, 1, 1);
          },
          after: async () => { state.resetCount += 1; },
        },
        transport: { device: port, disconnect: async () => { state.disconnects += 1; return true; } },
      },
      hardware: { cardId, chipName: 'ESP32-S3', chipDescription: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
    });
  }, { cardId: CARD_ID, release: manifest, selectedOutcome: outcome, currentInstalled, preservingSameBuild, inspectionReadError, lanReplyMs, nativeHandoff });
  const route = nativeHandoff ? 'screen=card&section=install&intent=new-card' : 'screen=flash&mode=install';
  await page.goto(`${STUDIO_ORIGIN}/#${route}`, { waitUntil: 'domcontentloaded' });
  if (skipFind) return;
  await page.getByRole('button', { name: nativeHandoff ? 'Find the card on USB' : 'Find connected card', exact: true }).click();
  if (currentInstalled) {
    await expect(page.getByRole('heading', { name: /Connect to Wi-Fi|Set up/i })).toBeVisible();
  } else await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  return manifest;
}
async function fillWifi(page: Page) {
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
}
async function install(page: Page) {
  await page.getByRole('checkbox', { name: 'I understand this will erase everything currently stored on this card.' }).check();
  await page.getByRole('button', { name: 'Erase card and install Lightweaver', exact: true }).click();
}
async function serialCommands(page: Page) { return page.evaluate(() => (window as any).__usbWifiFixture.commands); }

for (const scenario of ['same boot', 'missed read', 'real restart'] as const) test('native post-flash USB close: ' + scenario, async ({ page, request }) => {
  const release = await openFreshInstaller(page, request, 'connected', { nativeHandoff: scenario });
  const closes: { steps: string[], reset: boolean }[] = [];
  await page.exposeFunction('__nativeClosed', (report: typeof closes[number]) => { closes.push(report); });
  // Only the application port after the firmware write has this Windows
  // behaviour. The pre-install hello and the loader have already been checked.
  await page.evaluate(async () => {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor: any) => String(descriptor?.name).startsWith('local-network')
      ? Promise.resolve(Object.assign(new EventTarget(), { state: 'granted' }) as any) : query(descriptor);
    const [port] = await (navigator as any).serial.getPorts();
    const close = port.close;
    const steps: string[] = [];
    let rts = true, dtr = true, reset = false;
    port.setSignals = async (signals: Record<string, boolean>) => {
      // Windows applies DTR first on a combined call. Awaiting RTS matters.
      if (signals.dataTerminalReady === false) {
        if (rts) reset = true;
        steps.push('DTR');
        dtr = false;
      }
      if (signals.requestToSend === false) {
        await new Promise(resolve => setTimeout(resolve, 15));
        steps.push('RTS');
        rts = false;
      }
    };
    port.close = async () => {
      await close();
      steps.push('close');
      await (window as any).__nativeClosed({ steps, reset: reset || rts || dtr });
    };
  });
  const acks: unknown[] = [];
  const reports: string[] = [];
  const host = '192.168.250.70';
  // Answer only this practice host. All other private requests stay blocked.
  await page.route('http://' + host + '/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const headers = { 'access-control-allow-origin': STUDIO_ORIGIN, 'access-control-allow-private-network': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (req.method() === 'POST' && path === '/api/wifi/handoff-ack') {
      acks.push(req.postDataJSON());
      return route.fulfill({ headers, json: { ok: true, handoffGeneration: 1 } });
    }
    if (req.method() !== 'GET' || path !== '/api/status' || !closes.length) return route.abort();
    const bootId = closes[0].reset ? 'reset-on-close' : scenario === 'real restart' ? 'later-boot' : 'usb-wifi-boot-1';
    const station = acks.length > 0;
    reports.push(bootId + (station ? ' settled' : ' pending'));
    return route.fulfill({ headers, json: {
      app: 'Lightweaver', provisioningContractVersion: 1, cardId: CARD_ID, bootId,
      firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber,
      runtimePhase: 'factory', mode: 'factory-flash', source: 'defaults', knownGoodProject: false, configValid: false,
      projectId: '', projectRevision: 0, projectFingerprint: '', commandReady: false, outputReady: false, outputs: [],
      wifi: { transport: 'station', stationIp: host, ip: host, transition: station ? 'station' : 'handoff-ready',
        transitionPending: !station, apActive: !station, handoffGeneration: station ? 0 : 1 },
    } });
  });
  await fillWifi(page);
  await install(page);
  const ready = page.getByTestId('new-card-ready');
  await expect(ready).toBeVisible({ timeout: 30_000 });
  await expect(ready.getByRole('alert').or(ready.getByTestId('found-card'))).toBeVisible({ timeout: 12_000 });
  expect(closes).toEqual([{ steps: ['RTS', 'DTR', 'close'], reset: false }]);
  const sent = await page.evaluate(() => {
    const fixture = (window as any).__usbWifiFixture;
    return { flashes: fixture.flashWrites.length, commands: fixture.commands.map((item: any) => item.command) };
  });
  expect(sent).toEqual({ flashes: 1, commands: ['hello', 'hello', 'provision', 'status',
    ...(scenario === 'missed read' ? ['status'] : [])] });
  if (scenario === 'real restart') {
    await expect(ready.getByRole('alert')).toContainText('The card may have restarted since it joined Wi-Fi.');
    await expect(ready.getByTestId('found-card')).toHaveCount(0);
    expect(reports).toContain('later-boot pending');
    expect(acks).toEqual([]);
  } else {
    await expect(ready.getByTestId('found-card')).toBeVisible();
    expect(reports).toContain('usb-wifi-boot-1 pending');
    expect(reports).toContain('usb-wifi-boot-1 settled');
    expect(acks).toEqual([{ bootId: 'usb-wifi-boot-1', handoffGeneration: 1 }]);
  }
});

for (const outcome of ['USB release refused', 'late native port', 'stale native handle'] as const) {
  test('the first return after the factory write handles ' + outcome + ' without another erase', async ({ page, request }) => {
    await openFreshInstaller(page, request, 'connected', { skipFind: true });
    await page.evaluate(outcome => {
      const w = window as any;
      const find = w.__LW_FIND_INSTALL_CARD_FOR_TEST__;
      const log = w.__usbWifiFixture;
      Object.assign(log, { emptyChecks: 0, staleOpens: 0, replacementOpens: 0, extraChoosers: 0 });
      w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
        const found = await find();
        const transport = found.connection.transport;
        const port = transport.device;
        const disconnect = transport.disconnect;
        transport.disconnect = async () => {
          await disconnect();
          if (!log.flashWrites.length) return true;
          if (outcome === 'USB release refused') throw new DOMException('Release refused', 'NetworkError');
          // A native S3 can get a new handle before the old one receives a
          // disconnect event. Chromium then rejects open with NetworkError.
          const open = port.open.bind(port);
          port.connected = outcome === 'stale native handle';
          if (port.connected) port.open = async () => {
            log.staleOpens++;
            throw new DOMException('Failed to open serial port.', 'NetworkError');
          };
          const back = {
            connected: true, getInfo: port.getInfo,
            get readable() { return port.readable; }, get writable() { return port.writable; },
            async open() { log.replacementOpens++; await open(); },
            close: port.close,
          };
          let absentAt = 0;
          (navigator as any).serial.getPorts = async () => {
            absentAt ||= performance.now();
            if (outcome === 'late native port' && performance.now() - absentAt < 650) { log.emptyChecks++; return []; }
            return [back];
          };
          (navigator as any).serial.requestPort = async () => {
            log.extraChoosers++;
            throw new DOMException('Unexpected chooser', 'NotFoundError');
          };
          return true;
        };
        return found;
      };
    }, outcome);
    await page.getByRole('button', { name: 'Find connected card', exact: true }).click();
    await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
    await install(page);
    if (outcome === 'USB release refused') {
      const alert = page.getByRole('alert').filter({ hasText: 'USB release could not be confirmed' }).first();
      await expect(alert).toBeVisible({ timeout: 15_000 });
      await expect(alert).not.toContainText('USB was released.');
      await expect(alert).toContainText('The firmware write finished.');
      await expect(alert).toContainText('Do not erase it again.');
    } else {
      await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB' })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/Studio lost USB|erase it again|USB connection is in use/)).toHaveCount(0);
    }
    const log = await page.evaluate(() => (window as any).__usbWifiFixture);
    expect(log.flashWrites).toEqual([{ eraseAll: true, addresses: [0] }]);
    expect(log.disconnects).toBe(1);
    expect(log.provisionCount).toBe(0);
    expect(log.extraChoosers).toBe(0);
    expect(log.replacementOpens).toBe(outcome === 'USB release refused' ? 0 : 1);
    if (outcome === 'stale native handle') {
      expect(log.staleOpens).toBeGreaterThan(0);
      expect(log.staleOpens).toBeLessThan(4);
    }
    if (outcome === 'late native port') expect(log.emptyChecks).toBeGreaterThan(0);
    expect(log.commands.map((entry: any) => entry.command)).toEqual(outcome === 'USB release refused' ? [] : ['hello']);
  });
}

test('CH340 waits for the rebooted parser and asks once without another chooser', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'uart-ready');
  await install(page);
  await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB' })).toBeVisible();
  expect((await serialCommands(page)).map((c: any) => c.command)).toEqual(['hello']);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.opens)).toBe(1);
});

test('a silent CH340 after a verified factory write shows a single setup action without another erase', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'uart-silent');
  await fillWifi(page);
  await install(page);
  await expect(page.getByRole('heading', { name: 'Finish Wi-Fi setup', level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Install or update' })).toHaveCount(0);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('firmware write passed verification');
  await expect(page.getByTestId('usb-wifi-status')).toContainText('without erasing again');
  await expect(page.getByRole('button', { name: 'Open card setup' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry USB setup' })).toBeHidden();
  await expect(page.getByTestId('usb-wifi-password')).toHaveCount(0);
  await expect(page.locator('.usb-wifi-form button:visible')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('ch340-setup.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText('Other connection options').click();
  await expect(page.getByRole('button', { name: 'Retry USB setup' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await serialCommands(page)).every((c: any) => c.command === 'hello')).toBe(true);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
});

test('factory install stops before erase when its setup recovery step cannot be saved, then retries', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected');
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    const storage = window.localStorage;
    (window as any).__blockCommissioningStorage = true;
    (window as any).__commissioningStorageReads = 0;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        if ((window as any).__blockCommissioningStorage && new Error().stack?.includes('writeCardCommissioning')) {
          (window as any).__commissioningStorageReads += 1;
          return null;
        }
        return original.get?.call(window) || storage;
      },
    });
  });
  await install(page);
  await expect(page.getByRole('alert')).toContainText('could not save the card setup recovery step');
  expect(await page.evaluate(() => (window as any).__commissioningStorageReads)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.disconnects)).toBeGreaterThan(0);
  await page.screenshot({ path: '/tmp/lightweaver-install-recovery-storage-blocker.png', fullPage: true });

  await page.evaluate(() => { (window as any).__blockCommissioningStorage = false; });
  await page.getByRole('button', { name: 'Find connected card', exact: true }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await install(page);
  await expect.poll(() => page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
});

for (const failureMode of ['unavailable', 'quota'] as const) test(`a joined card waits for durable setup progress after ${failureMode} storage failure and retries without resending Wi-Fi`, async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected');
  await fillWifi(page);
  await page.evaluate((failureMode) => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    const storage = window.localStorage;
    (window as any).__blockCompletedSetupSave = true;
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if ((window as any).__throwOnRecoveryRead && key === 'lw_card_commissioning_registry_v2'
        && new Error().stack?.includes('completeWifiSetup')) throw new DOMException('Read failed', 'UnknownError');
      return originalGetItem.call(this, key);
    };
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (failureMode === 'quota' && (window as any).__blockCompletedSetupSave
        && (window as any).__usbWifiFixture.provisionCount > 0
        && key === 'lw_card_commissioning_registry_v2') throw new DOMException('Storage full', 'QuotaExceededError');
      return originalSetItem.call(this, key, value);
    };
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        if (failureMode === 'unavailable' && (window as any).__blockCompletedSetupSave
          && (window as any).__usbWifiFixture.provisionCount > 0
          && new Error().stack?.includes('writeCardCommissioning')) return null;
        return original.get?.call(window) || storage;
      },
    });
  }, failureMode);
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('joined');
  await expect(page.getByRole('heading', { name: 'Save card setup progress' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry saving setup progress' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use card setup page instead' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Set up card' })).toHaveCount(0);
  if (failureMode === 'unavailable') await page.screenshot({ path: '/tmp/lightweaver-poststation-save-blocker.png', fullPage: true });
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.provisionCount)).toBe(1);
  if (failureMode === 'unavailable') {
    await page.evaluate(() => { (window as any).__throwOnRecoveryRead = true; });
    await page.getByRole('button', { name: 'Retry saving setup progress' }).click();
    await expect(page.getByTestId('usb-wifi-status')).toContainText('could not confirm and save');
    await expect(page.getByRole('button', { name: 'Retry saving setup progress' })).toBeEnabled();
    await page.evaluate(() => { (window as any).__throwOnRecoveryRead = false; });
  }
  await page.evaluate(() => { (window as any).__blockCompletedSetupSave = false; });
  await page.getByRole('button', { name: 'Retry saving setup progress' }).click();
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.provisionCount)).toBe(1);
  const saved = await page.evaluate(() => localStorage.getItem('lw_card_commissioning_registry_v2') || '');
  expect(saved).toContain('station-detected');
  expect(saved).not.toContain(PASSWORD);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
});

test('Find confirms a current blank card by runtime hello and opens USB Wi-Fi without reinstalling', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected', { currentInstalled: true });
  await expect(page.getByTestId('usb-wifi-setup')).toBeVisible();
  await expect(page.getByTestId('usb-wifi-status')).toContainText('already running the official firmware');
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.provisionCount)).toBe(1);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('a current factory-blank card enters strip discovery after exact LAN verification without restoring an empty project', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected', { currentInstalled: true });
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await page.evaluate(() => { (window as any).__usbWifiBridge.allowed = true; });
  await page.getByRole('button', { name: 'Open the card at 192.168.18.70', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__usbWifiBridge.acked)).toBe(true);
  await expect(page).toHaveURL(/#screen=discovery/);
  await expect(page.getByRole('button', { name: 'Restore saved project' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.types.filter((type: string) => type === 'config'))).toEqual([]);
});

for (const candidate of [false, true]) test(candidate
  ? 'a staged candidate keeps the inspect restore claim and blocks strip discovery'
  : 'a rolled-back inspect candidate yields to fresh exact blank readback without resending', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected', { currentInstalled: true });
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await page.evaluate(() => {
    (window as any).__usbWifiBridge.allowed = true;
    (window as any).__usbWifiBridge.holdInspectReadback = true;
  });
  await page.evaluate((hasCandidate) => { (window as any).__usbWifiBridge.candidate = hasCandidate; }, candidate);
  await page.getByRole('button', { name: 'Open the card at 192.168.18.70', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const registry = JSON.parse(localStorage.getItem('lw_card_commissioning_registry_v2') || '{}');
    return Object.values(registry.flows || {}).some((entry: any) => Boolean(entry.flow.cardAcknowledgedAt));
  })).toBe(true);
  await page.evaluate(() => {
    const registry = JSON.parse(localStorage.getItem('lw_card_commissioning_registry_v2') || '{}');
    const entry = Object.values(registry.flows)[0] as any;
    const flow = entry.flow;
    entry.restoreAttempt = {
      id: 'prior_restore_claim_123456', fencingToken: 'prior_restore_fence_123456',
      flowId: flow.flowId, flowGeneration: flow.registryGeneration,
      cardId: flow.expectedCard.id, projectFingerprint: flow.project.fingerprint,
      phase: 'post-started', startedAt: Date.now(), activationId: 'fixture_candidate_123456',
    };
    registry.revision += 1;
    localStorage.setItem('lw_card_commissioning_registry_v2', JSON.stringify(registry));
    (window as any).__usbWifiBridge.releaseHeldResponses();
  });
  if (candidate) {
    await expect(page.getByRole('alert')).toContainText('unconfirmed wiring change from the last restore');
    await expect(page).toHaveURL(/#screen=flash&mode=install/);
    expect(await page.evaluate(() => {
      const registry = JSON.parse(localStorage.getItem('lw_card_commissioning_registry_v2') || '{}');
      return Object.values(registry.flows).some((entry: any) => entry.restoreAttempt && entry.flow.operation === 'inspect-card');
    })).toBe(true);
    await expect(page.getByRole('button', { name: 'Check this card again' })).toBeVisible();
  } else await expect(page).toHaveURL(/#screen=discovery/);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.types.filter((type: string) => type === 'config'))).toEqual([]);
});

test('an unfinished inspect-card setup offers an exact check rather than restoring the old project', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected', { currentInstalled: true });
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await page.evaluate(() => { window.location.hash = '#screen=card&section=setup&task=install-project'; });
  const resume = page.getByTestId('setup-resume-commissioning');
  await expect(resume).toHaveText('Finish checking this card');
  await resume.click();
  await expect(page).toHaveURL(/#screen=card&section=install/);
  await expect(page.getByRole('button', { name: 'Restore saved project' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.types.filter((type: string) => type === 'config'))).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a different LAN card cannot clear an inspect flow or enter strip discovery', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'wrong-bridge-card', { currentInstalled: true });
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await page.evaluate(() => { (window as any).__usbWifiBridge.allowed = true; });
  await page.getByRole('button', { name: 'Open the card at 192.168.18.70', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__usbWifiBridge.types.includes('status'))).toBe(true);
  await expect(page).toHaveURL(/#screen=flash&mode=install/);
  expect(await page.evaluate(() => {
    const registry = JSON.parse(localStorage.getItem('lw_card_commissioning_registry_v2') || '{}');
    return Object.values(registry.flows).some((entry: any) => entry.flow.operation === 'inspect-card');
  })).toBe(true);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.types.filter((type: string) => type === 'config'))).toEqual([]);
});

test('USB install with a settled station connection skips entering Wi-Fi credentials', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'already-configured');
  await fillWifi(page);
  await install(page);
  await expect(page.getByRole('heading', { name: 'Set up card', exact: true })).toBeVisible();
  await expect(page.getByTestId('usb-wifi-setup')).toHaveCount(0);
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
});

test('USB finds a card already on Wi-Fi with a pending handoff and skips entering the password', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'already-handoff-ready');
  await install(page);
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await expect(page.getByTestId('usb-wifi-password')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__usbWifiBridge.allowed = true; });
  await page.getByRole('button', { name: 'Open the card at 192.168.18.70', exact: true }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    return getCardLinkState().handoffStationVerified;
  })).toBe(true);
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
});

test('Find never offers USB credential writes to a configured current card', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'already-configured', { currentInstalled: true });
  await expect(page.getByTestId('usb-wifi-setup')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.provisionCount)).toBe(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('same-build preserving USB choice keeps the exact inspected card on the preserving route', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'already-configured', { currentInstalled: true, preservingSameBuild: true, skipFind: true });
  await expect(page.getByTestId('preserving-update-current-build')).toBeVisible();
  await page.getByText('Need another way?').click();
  await page.getByRole('button', { name: 'Reinstall this build over USB while keeping card data' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await expect(page.getByTestId('preserving-update-panel')).toBeVisible();
  await expect(page.getByTestId('preserving-usb-inspection-required')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update once over USB' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Set up card' })).toHaveCount(0);
  await expect(page.getByText('I’ve joined the card’s Wi-Fi')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('a failed USB firmware read keeps the explicit preserving route and requires exact-card reselection', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'already-configured', { currentInstalled: true,
    preservingSameBuild: true, skipFind: true, inspectionReadError: true });
  await expect(page.getByTestId('preserving-update-current-build')).toBeVisible();
  await page.getByText('Need another way?').click();
  await page.getByRole('button', { name: 'Reinstall this build over USB while keeping card data' }).click();
  await expect(page.getByTestId('preserving-usb-inspection-required')).toContainText('USB firmware inspection stopped after a read error');
  await expect(page.getByRole('heading', { name: 'Update Lightweaver' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find connected card', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update once over USB' })).toHaveCount(0);
  await expect(page.getByText('Erase card and install Lightweaver')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('configured card inspected before station reconnect does not claim its setup hotspot is active', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'already-configured-early', { currentInstalled: true });
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  await expect(page.getByText('Checking this card’s Wi-Fi connection')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconnect installed card' })).toBeVisible();
  await expect(page.getByText('Join the card’s Wi-Fi.')).toHaveCount(0);
  await expect(page.getByText('I’ve joined the card’s Wi-Fi')).toHaveCount(0);
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
});

test('a new blank inspection supersedes interrupted USB setup without consuming its saved attempt', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response', { currentInstalled: true });
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect.poll(async () => (await serialCommands(page)).filter((c: any) => c.command === 'provision').length).toBe(1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const recovery = page.getByTestId('interrupted-usb-recovery');
  await expect(recovery.getByRole('button', { name: 'Resume with USB' })).toBeVisible();
  const saved = await page.evaluate(async () => (await import('/src/lib/cardCommissioningFlow.js')).readCardCommissioning());
  await page.getByRole('button', { name: 'Connect card', exact: true }).click();
  await page.evaluate(() => {
    const w = window as any;
    const find = w.__LW_FIND_INSTALL_CARD_FOR_TEST__;
    w.__freshReads = [];
    w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
      const found = await find();
      found.connection.loader.readFlash = async (address: number, bytes: number) => {
        w.__freshReads.push(address);
        return new Uint8Array(bytes).fill(0xff);
      };
      return found;
    };
  });
  await page.getByRole('button', { name: 'Find connected card', exact: true }).click({ timeout: 6000 });
  await expect.poll(() => page.evaluate(() => (window as any).__freshReads), { timeout: 4000 }).toEqual([0, 0x8000, 0x10000]);
  await expect(page.getByTestId('install-update-plan')).toContainText('No boot firmware detected', { timeout: 2000 });
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await expect(recovery).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Set up card', exact: true })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /I understand this will erase/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: /Erase card/ })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__usbWifiFixture)).toMatchObject({
    opens: 0, disconnects: 0, flashWrites: [], commands: [],
  });
  const retained = await page.evaluate(async () => (await import('/src/lib/cardCommissioningFlow.js')).readCardCommissioning());
  expect(retained).toEqual(saved);
});

test('current-card USB setup resumes a saved attempt after reload without another Wi-Fi write', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response', { currentInstalled: true });
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect.poll(async () => (await serialCommands(page)).filter((command: any) => command.command === 'provision').length).toBe(1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const recovery = page.getByTestId('interrupted-usb-recovery');
  await expect(recovery.getByRole('button', { name: 'Resume with USB' })).toBeVisible();
  await recovery.getByRole('button', { name: 'Resume with USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect((await serialCommands(page)).filter((command: any) => command.command === 'provision')).toHaveLength(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

for (const step of ['boot read', 'runtime check'] as const) {
  test('a pairing change during the USB ' + step + ' stops setup before it can continue', async ({ page, request }) => {
    await openFreshInstaller(page, request, 'connected', { skipFind: true, currentInstalled: true });
    const newId = 'lw-112233445566';
    await page.evaluate(({ step, newId }) => {
      const w = window as any;
      const setNewPair = () => localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: newId, exactWritesRequired: true }));
      const original = w.__LW_FIND_INSTALL_CARD_FOR_TEST__;
      w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
        const result = await original();
        if (step === 'boot read') {
          result.connection.loader.readFlash = async () => { setNewPair(); return new Uint8Array(4096).fill(255); };
        } else {
          const port = result.connection.transport.device;
          const open = port.open;
          port.open = async () => { await open(); setNewPair(); };
        }
        return result;
      };
    }, { step, newId });
    await page.getByRole('button', { name: 'Find connected card', exact: true }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(newId);
    await expect(page.getByTestId('usb-hello-result')).toContainText('changed', { timeout: 3500 });
    await expect(page.getByRole('button', { name: 'Choose USB port', exact: true })).toBeEnabled();
    await expect(page.getByTestId('install-card-identity')).toHaveCount(0);
    await expect(page.getByTestId('usb-wifi-setup')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /I understand this will erase/ })).toHaveCount(0);
    const state = await page.evaluate(() => (window as any).__usbWifiFixture);
    expect(state.flashWrites).toEqual([]);
    expect(state.provisionCount).toBe(0);
    expect(state.opens).toBe(step === 'boot read' ? 0 : 1);
    expect(state.closes).toBe(state.opens);
  });
}

for (const next of ['same cable', 'changed hardware', 'changed port', 'changed pairing', 'cancel', 'already paired', 'lost grant', 'failed reopen'] as const) {
  test('a silent USB card different from the remembered card needs an explicit choice, ' + next, async ({ page, request }) => {
    const original = 'lw-112233445566';
    await openFreshInstaller(page, request, 'connected', { skipFind: true });
    await page.evaluate(id => {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, exactWritesRequired: true }));
    }, original);
    if (next === 'already paired') await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Find connected card', exact: true }).click();
    const review = page.getByTestId('different-setup-card');
    await expect(review).toContainText(original, { timeout: 3500 });
    await expect(review).toContainText(CARD_ID);
    const identity = page.getByTestId('install-card-identity');
    const erase = page.getByRole('checkbox', { name: /I understand this will erase/ });
    await expect(erase).toHaveCount(0);
    await expect(identity).toHaveCount(0);
    await expect(page.getByTestId('usb-wifi-ssid')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__usbWifiFixture.disconnects)).toBe(1);
    await page.evaluate(next => {
      const w = window as any;
      const other = 'lw-223344556677';
      const original = w.__LW_FIND_INSTALL_CARD_FOR_TEST__;
      w.__checks = 0;
      w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
        w.__checks++;
        if (next === 'lost grant') throw new DOMException('USB port gone', 'NotFoundError');
        if (next === 'failed reopen') throw new DOMException('USB unavailable', 'NetworkError');
        const result = await original();
        if (next === 'changed hardware') result.hardware.cardId = other;
        if (next === 'changed port') result.connection.transport.device = { ...result.connection.transport.device };
        return result;
      };
      if (next === 'changed pairing') localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: other, exactWritesRequired: true }));
      (navigator as any).serial.requestPort = async () => {
        w.__dismissed = true;
        throw new DOMException('No selection', 'NotFoundError');
      };
    }, next);
    const sameTarget = next === 'same cable' || next === 'already paired';
    if (next === 'cancel') {
      await page.getByRole('button', { name: 'Choose another USB port' }).click();
      await page.waitForFunction(() => (window as any).__dismissed);
      await expect(review).toBeVisible();
    } else {
      await review.getByRole('button', { name: 'Check this card for setup' }).click();
      if (sameTarget) {
        await expect(identity).toContainText(CARD_ID);
        await expect(erase).not.toBeChecked();
        await expect(page.getByTestId('usb-wifi-ssid')).toHaveValue('');
      } else if (next === 'lost grant' || next === 'failed reopen') {
        const choose = page.getByRole('button', { name: 'Choose USB port', exact: true });
        await expect(choose).toBeEnabled({ timeout: 3000 });
        await choose.click();
        await page.waitForFunction(() => (window as any).__dismissed);
        await expect(choose).toBeEnabled();
      } else {
        await expect(page.getByTestId('usb-hello-result')).toContainText('changed');
      }
    }
    if (!sameTarget) {
      await expect(identity).toHaveCount(0);
      await expect(erase).toHaveCount(0);
    }
    const info = await page.evaluate(() => ({
      checks: (window as any).__checks, state: (window as any).__usbWifiFixture,
      paired: JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id,
    }));
    expect(info.state.flashWrites).toEqual([]);
    expect(info.state.provisionCount).toBe(0);
    expect(info.paired).toBe(next === 'changed pairing' ? 'lw-223344556677' : original);
    expect(info.checks).toBe(['changed pairing', 'cancel'].includes(next) ? 0 : 1);
  });
}

test('a new card keeps identification, optional Wi-Fi and the erase warning together on a laptop', async ({ page, request }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await openFreshInstaller(page, request, 'connected', { skipFind: true });
  const find = page.getByRole('button', { name: 'Find connected card', exact: true });
  await expect(find).toBeEnabled();
  const ssid = page.getByTestId('usb-wifi-ssid');
  await expect(ssid).toBeHidden();
  const earlyWifi = page.locator('summary').filter({ hasText: 'Enter Wi-Fi now' });
  await earlyWifi.press('Enter');
  await ssid.fill(SSID);
  await page.getByRole('checkbox', { name: /This is an open network/ }).check();
  await find.click();
  const identity = page.getByTestId('install-card-identity');
  await expect(identity).toContainText(CARD_ID);
  await expect(ssid).toHaveValue(SSID);
  await expect(page.getByRole('button', { name: 'Change connected card' })).not.toHaveClass(/btn-lg/);
  await expect(page.getByRole('heading', { name: /Wi-Fi after installation.*optional/ })).toBeVisible();
  const consent = page.getByRole('checkbox', { name: /I understand this will erase/ });
  const erase = page.getByRole('button', { name: 'Erase card and install Lightweaver' });
  await expect(consent).not.toBeChecked();
  await expect(erase).toBeDisabled();
  const steps = page.getByRole('list', { name: 'Card setup progress' });
  const checkStepTargets = async () => {
    const controls = steps.getByRole('button');
    await expect(controls).toHaveCount(4);
    // A two-line label needs to be clickable all the way down. A grid row
    // tall enough for just the number left text hanging over the next panel.
    const clipped = await controls.evaluateAll(items => items.filter(button =>
      button.clientHeight < 44 || button.scrollHeight > button.clientHeight + 1
      || button.scrollWidth > button.clientWidth + 1
    ).map(button => button.getAttribute('aria-label')));
    expect(clipped).toEqual([]);
  };
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: width === 1024 ? 720 : 800 });
    await checkStepTargets();
    for (const part of [identity, ssid, page.getByRole('heading', { name: 'Confirm the reset' }), consent, erase]) {
      await expect(part).toBeInViewport({ ratio: 1 });
      expect(await part.evaluate(element => element.getBoundingClientRect().bottom < innerHeight - 28)).toBe(true);
    }
  }
  await page.setViewportSize({ width: 320, height: 650 });
  await checkStepTargets();
  await expect(ssid).toHaveValue(SSID);
  await expect(erase).toBeDisabled();
  await expect(consent).not.toBeChecked();
  expect(await page.locator('.install-task').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  expect(await serialCommands(page)).toEqual([]);
});

test('fresh installer accepts Wi-Fi locally before any erase and keeps the setup-page fallback', async ({ page, request }) => {
  await openFreshInstaller(page, request);
  await expect(page.getByTestId('usb-wifi-setup')).toBeVisible();
  await expect(page.getByLabel('Wi-Fi network name')).toBeVisible();
  await expect(page.getByLabel('Wi-Fi password', { exact: true })).toHaveAttribute('type', 'password');
  await fillWifi(page);
  expect(await serialCommands(page)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  const help = page.locator('.usb-wifi-help');
  await expect(help).not.toHaveAttribute('open');
  await help.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(help).toHaveAttribute('open');
  await expect(help).toContainText('set up Wi-Fi later on the card setup page');
  await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-before-install.png', fullPage: true });
});

test('USB Wi-Fi password visibility is keyboard controlled and resets after sending', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'unknown');
  await fillWifi(page);
  const password = page.getByTestId('usb-wifi-password');
  const toggle = page.getByRole('button', { name: 'Show Wi-Fi password' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(password).toHaveAttribute('type', 'text');
  const hide = page.getByRole('button', { name: 'Hide Wi-Fi password' });
  await expect(hide).toHaveAttribute('aria-pressed', 'true');
  expect((await hide.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP);
  await page.keyboard.press('Space');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show Wi-Fi password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await install(page);
  await expect(password).toHaveValue('');
  await expect(password).toHaveAttribute('type', 'password');
  await expect(page.getByRole('button', { name: 'Show Wi-Fi password' })).toHaveAttribute('aria-pressed', 'false');
});

test('USB setup distinguishes gallery Wi-Fi from the card hotspot and explains cleared-password retry', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'unknown');
  const form = page.getByTestId('usb-wifi-setup');
  await expect(form.locator('.install-action-copy > p')).toContainText('home or gallery 2.4 GHz Wi-Fi');
  await expect(form.locator('.usb-wifi-help')).not.toHaveAttribute('open');
  await form.locator('.usb-wifi-help summary').click();
  await expect(form.locator('.usb-wifi-help')).toContainText('not the Lightweaver setup hotspot');
  await expect(form.locator('.usb-wifi-help')).toContainText('leave the fields blank and scan nearby networks from this card');
  await expect(form.locator('.usb-wifi-help')).toContainText('Studio never saves them');
  await expect(page.getByRole('button', { name: 'Scan nearby networks', exact: true })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-guidance-desktop.png', fullPage: true });

  await fillWifi(page);
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('did not report a specific cause');
  await expect(page.getByTestId('usb-wifi-password')).toHaveValue('');
  const guidance = page.getByTestId('usb-wifi-retry-guidance');
  await expect(guidance).toContainText('re-enter its password');
  await expect(guidance).toContainText('You do not need to reinstall firmware');
  await page.setViewportSize({ width: 390, height: 844 });
  await guidance.scrollIntoViewIfNeeded();
  expect(await form.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-guidance-narrow.png' });
  await page.getByTestId('usb-wifi-password').fill('corrected-password');
  await expect(guidance).toHaveCount(0);
  const retry = page.getByRole('button', { name: 'Join Wi-Fi over USB', exact: true });
  await expect(retry).toBeEnabled();
  await retry.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-retry-narrow.png' });
});

test('Wi-Fi credentials never enter browser storage, exported projects, HTTP requests, or console output', async ({ page, request }) => {
  const requests: string[] = [];
  const logs: string[] = [];
  page.on('request', value => requests.push(`${value.url()} ${value.postData() || ''}`));
  page.on('console', value => logs.push(value.text()));
  page.on('pageerror', value => logs.push(value.message));
  await openFreshInstaller(page, request);
  await fillWifi(page);
  const exported = page.waitForEvent('download');
  await projectAction(page, 'Export project');
  const file = await exported;
  const filePath = await file.path();
  expect(filePath).toBeTruthy();
  const project = await readFile(filePath!, 'utf8');
  await install(page);
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  const saved = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  for (const sensitive of [SSID, PASSWORD]) {
    expect(saved).not.toContain(sensitive);
    expect(project).not.toContain(sensitive);
    expect(requests.join('\n')).not.toContain(sensitive);
    expect(logs.join('\n')).not.toContain(sensitive);
  }
  const commands = await serialCommands(page);
  const provision = commands.filter((value: any) => value.command === 'provision');
  expect(provision).toHaveLength(1);
  expect(provision[0]).toMatchObject({ ssid: SSID, password: PASSWORD, expectedCardId: CARD_ID, expectedBootId: 'usb-wifi-boot-1' });
  expect(commands[0].command).toBe('hello');
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
});

for (const [outcome, explanation] of [
  ['ssid-not-found', /not found|could not find/i],
  ['authentication-failed', /authentication/i],
  ['unknown', /unknown|did not report|could not determine/i],
] as const) {
  test(`USB stays available to correct ${outcome} without another firmware erase`, async ({ page, request }) => {
    await openFreshInstaller(page, request, outcome);
    await fillWifi(page);
    await install(page);
    await expect(page.getByTestId('usb-wifi-status')).toContainText(explanation);
    if (outcome === 'ssid-not-found') await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-failure.png', fullPage: true });
    if (outcome !== 'authentication-failed') await expect(page.getByTestId('usb-wifi-status')).not.toContainText(/wrong password/i);
    expect(await page.evaluate(() => (window as any).__usbWifiFixture.closes)).toBe(0);
    await expect(page.getByTestId('usb-wifi-password')).toHaveValue('');
    await page.evaluate(() => { (window as any).__usbWifiFixture.outcome = 'connected'; });
    await fillWifi(page);
    await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Join Wi-Fi over USB', exact: true }).click();
    await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
    expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites.length)).toBe(1);
    expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toHaveLength(2);
  });
}

test('a different runtime card receives no credentials and cannot claim Wi-Fi setup success', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'wrong-card');
  await fillWifi(page);
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText(/different|identity|match/i);
  expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toEqual([]);
  await expect(page.getByTestId('usb-wifi-status')).not.toContainText(/joined.*verified|verified.*joined/i);
});

test('USB handoff-ready reaches final exact-card station proof through the local card page', async ({ page, request }) => {
  await openFreshInstaller(page, request);
  await fillWifi(page);
  await install(page);
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await expect(page.getByRole('heading', { name: 'Check lights' })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-station.png', fullPage: true });
  await page.evaluate(() => { (window as any).__usbWifiBridge.allowed = true; });
  await page.getByRole('button', { name: 'Open the card at 192.168.18.70', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__usbWifiBridge.acked)).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    const link = await import('/src/lib/cardLink.js');
    const state = link.getCardLinkState();
    return { verified: state.handoffStationVerified, cardId: state.card?.id, host: state.host, bootId: state.validatedBootId };
  })).toEqual({ verified: true, cardId: CARD_ID, host: '192.168.18.70', bootId: 'usb-wifi-boot-1' });
  await expect(page.getByRole('button', { name: 'Restore saved project', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.opens)).toEqual(['192.168.18.70']);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.types.filter((type: string) => type === 'wifi-handoff-ack').length)).toBe(1);
  await page.screenshot({ path: '/tmp/lightweaver-usb-wifi-verified.png', fullPage: true });
});

test('Step 3 after a fresh USB inspection does not auto-open a saved station route without runtime proof', async ({ page, request }) => {
  await openFreshInstaller(page, request);
  await fillWifi(page);
  await install(page);
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');

  await page.getByRole('button', { name: 'Install safely', exact: true }).click();
  await page.getByRole('button', { name: 'Find connected card', exact: true }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await page.evaluate(() => {
    sessionStorage.setItem('__LW_CAPTURE_WINDOW_ATTEMPTS__', '1');
    (window as any).__usbWifiBridge.captureAttempts = true;
    (window as any).__usbWifiBridge.attempts.length = 0;
  });
  await page.getByRole('button', { name: 'Set up card', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  // The old flow remembers a station address, but this USB read identified
  // hardware only. The card might now be on a different boot/setup AP.
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.attempts)).toEqual([]);
  await page.goto(`${STUDIO_ORIGIN}/#screen=studio`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Set up card' })).toHaveCount(0);
  await page.goto(`${STUDIO_ORIGIN}/#screen=flash&mode=install`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.attempts)).toEqual([]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  expect(await page.evaluate(async () => {
    const commissioning = await import('/src/lib/cardCommissioningFlow.js');
    const flow = commissioning.readCardCommissioning();
    return { stage: flow?.stage, networkState: flow?.networkState, stationHost: flow?.stationHost };
  })).toEqual({ stage: 'set-up-card', networkState: 'station-detected', stationHost: '192.168.18.70' });
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => (window as any).__usbWifiBridge.attempts)).toEqual([]);
});

test('network scan selects a card-observed SSID and fallback opens the card Wi-Fi page without provisioning', async ({ page, request }) => {
  await openFreshInstaller(page, request);
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('Exact card and firmware verified');
  await page.getByRole('button', { name: 'Scan nearby networks', exact: true }).click();
  await page.getByLabel('Nearby Wi-Fi networks').selectOption('0');
  await expect(page.getByTestId('usb-wifi-ssid')).toHaveValue('Gallery scanned network');
  await page.evaluate(() => { (window as any).__usbWifiBridge.allowed = true; });
  await page.getByTestId('usb-wifi-other-options').locator('summary').click();
  await page.getByRole('button', { name: 'Use card setup page instead', exact: true }).click();
  const opened = await page.evaluate(() => (window as any).__usbWifiBridge.openUrls as string[]);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toContain('http://192.168.4.1/?wifiSetup=1');
  expect(opened[0]).not.toContain('bridgeUtility=1');
  await expect(page.getByTestId('usb-wifi-setup')).toBeVisible();
  await expect(page.getByTestId('usb-wifi-ssid')).toHaveValue('Gallery scanned network');
  await expect(page.locator('[data-post-flash="inconclusive"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.closes)).toBe(0);
  expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toEqual([]);
});

test('a swapped card status cannot turn an accepted USB credential write into a completed setup', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'wrong-status-card');
  await fillWifi(page);
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('different card or firmware build');
  expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toHaveLength(1);
  await expect(page.locator('[data-post-flash="station"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore saved project', exact: true })).toHaveCount(0);
});

test('reload after a lost USB provision reply resumes the same card attempt without another credential write', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response');
  await fillWifi(page);
  await install(page);
  await expect.poll(async () => (await serialCommands(page)).filter((value: any) => value.command === 'provision').length).toBe(1);
  const before = await serialCommands(page);
  expect(before.filter((value: any) => value.command === 'provision')).toHaveLength(1);
  const original = before.find((value: any) => value.command === 'provision').id;
  expect(original).toBeTruthy();
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites))
    .toEqual([{ eraseAll: true, addresses: [0] }]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  // The local HTTPS bridge still has to load Studio's module graph after
  // DOMContentLoaded. Fail separately at the startup warning threshold.
  // Keep the five-second recovery budget once the app has mounted.
  await expect(page.locator('#studio-startup')).toHaveCount(0, { timeout: 12_000 });
  const recovery = page.getByTestId('interrupted-usb-recovery');
  // The whole Studio loads again here, which takes over 5 s on a busy runner.
  await expect(recovery).toBeVisible({ timeout: 20_000 });
  await expect(recovery.getByRole('button', { name: 'Resume with USB' })).toBeVisible();
  await expect(recovery.getByRole('button', { name: 'Reconnect over Wi-Fi' })).toBeVisible();
  await expect(recovery.locator('button.btn.primary')).toHaveCount(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await recovery.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/lightweaver-interrupted-usb-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await recovery.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/lightweaver-interrupted-usb-narrow.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await recovery.getByRole('button', { name: 'Resume with USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toHaveLength(0);
  expect(await page.evaluate(() => sessionStorage.getItem('__LW_USB_WIFI_FIXTURE_ATTEMPT__'))).toBe(original);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  const check = await page.evaluate(() => sessionStorage.getItem('lw_card_action_trail_v1'));
  expect(check).toBeTruthy();
  for (const value of [CARD_ID, SSID, PASSWORD, original, '192.168.18.70']) expect(check).not.toContain(value);
  const persisted = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(persisted).not.toContain(SSID);
  expect(persisted).not.toContain(PASSWORD);
});

for (const packet of ['complete', 'short', 'failed'] as const) {
  test(`install pressed during a firmware read waits for a ${packet} packet without repeating the write`, async ({ page, request }) => {
    await openFreshInstaller(page, request, 'connected', { skipFind: true });
    await page.evaluate(packet => {
      const w = window as any;
      const find = w.__LW_FIND_INSTALL_CARD_FOR_TEST__;
      w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
        const result = await find();
        const fixture = w.__usbWifiFixture;
        fixture.reads = 0;
        result.connection.loader.readFlash = async (_address: number, length: number) => {
          fixture.reads++;
          await new Promise<void>(resolve => { w.__finishRead = resolve; });
          if (packet === 'failed') throw new Error('read stopped');
          return new Uint8Array(packet === 'short' ? length - 1 : length).fill(0xff);
        };
        return result;
      };
    }, packet);
    await page.getByRole('button', { name: 'Find connected card' }).click();
    await page.waitForFunction(() => !!(window as any).__finishRead);
    await install(page);
    await expect(page.getByRole('button', { name: 'Finishing USB check…' })).toBeDisabled({ timeout: 1500 });
    await expect(page.getByRole('checkbox', { name: /I understand this will erase/ })).toBeDisabled();
    await expect(page.getByTestId('usb-wifi-password')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Change connected card' })).toBeDisabled();
    const audit = () => page.evaluate(() => {
      const { reads, flashWrites } = (window as any).__usbWifiFixture;
      return { reads, flashWrites };
    });
    expect(await audit()).toEqual({ reads: 1, flashWrites: [] });
    await page.evaluate(() => (window as any).__finishRead());
    if (packet === 'complete') {
      await expect.poll(audit, { timeout: 4000 }).toEqual({ reads: 1, flashWrites: [{ eraseAll: true, addresses: [0] }] });
      await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB' })).toBeVisible();
    } else {
      await expect(page.getByRole('alert')).toContainText('Nothing was written');
      await expect(page.getByRole('button', { name: 'Find connected card' })).toBeEnabled();
      expect(await audit()).toEqual({ reads: 1, flashWrites: [] });
    }
  });
}

test('invalid Wi-Fi is caught before erasing, with a way to set it up later', async ({ page, request }) => {
  await openFreshInstaller(page, request);
  const erase = page.getByRole('button', { name: 'Erase card and install Lightweaver' });
  const network = page.getByTestId('usb-wifi-ssid');
  const password = page.getByTestId('usb-wifi-password');
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await expect(erase).toBeEnabled();
  await network.fill('é'.repeat(17));
  await password.fill(PASSWORD);
  await expect(erase).toBeDisabled({ timeout: 2000 });
  await expect(network).toHaveAccessibleDescription(/32 bytes/);
  await network.fill(SSID);
  await expect(erase).toBeEnabled();
  for (const value of ['short', 'a'.repeat(64), 'café-1234', '']) {
    await password.fill(value);
    await expect(erase).toBeDisabled();
    await expect(password).toHaveAccessibleDescription(/8 to 63/);
  }
  await page.getByRole('checkbox', { name: /open network/ }).check();
  await expect(erase).toBeEnabled();
  await page.getByRole('checkbox', { name: /open network/ }).uncheck();
  await page.getByRole('button', { name: 'Set up Wi-Fi later', exact: true }).click();
  await expect(network).toHaveValue('');
  await expect(password).toHaveValue('');
  await expect(erase).toBeEnabled();
  expect(await serialCommands(page)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('USB Wi-Fi setup keeps a correctable password in the form until it is valid', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected', { currentInstalled: true });
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  const password = page.getByTestId('usb-wifi-password');
  await password.fill('short');
  await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB' })).toBeDisabled({ timeout: 2000 });
  await password.press('Enter');
  await expect(password).toHaveValue('short');
  await expect(password).toHaveAccessibleDescription(/8 to 63/);
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
  await password.fill(PASSWORD);
  await password.press('Enter');
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect((await serialCommands(page)).filter((command: any) => command.command === 'provision')).toHaveLength(1);
});

test('a deliberate reformat can join Wi-Fi on the first boot without waiting to enter it again', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'connected', { skipFind: true });
  await page.getByRole('button', { name: 'Factory reset and reinstall' }).click();
  await expect(page.getByTestId('usb-wifi-password')).toHaveCount(0);
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await expect(page.getByTestId('usb-wifi-ssid')).toBeVisible({ timeout: 4000 });
  await fillWifi(page);
  await page.getByTestId('usb-wifi-password').press('Enter');
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  expect(await serialCommands(page)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  await install(page);
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  const commands = await serialCommands(page);
  expect(commands[0].command).toBe('hello');
  expect(commands.filter((c: any) => c.command === 'provision')).toHaveLength(1);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
  const saved = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(saved).not.toContain(SSID);
  expect(saved).not.toContain(PASSWORD);
});

test('choosing a different cable clears the pending Wi-Fi details and erase consent', async ({ page, request }) => {
  await openFreshInstaller(page, request);
  await fillWifi(page);
  await page.getByRole('button', { name: 'Show Wi-Fi password' }).click();
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await page.getByRole('button', { name: 'Change connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await expect(page.getByTestId('usb-wifi-ssid')).toHaveValue('', { timeout: 2500 });
  await expect(page.getByTestId('usb-wifi-password')).toHaveValue('');
  await expect(page.getByTestId('usb-wifi-password')).toHaveAttribute('type', 'password');
  await expect(page.getByRole('checkbox', { name: /I understand this will erase/ })).not.toBeChecked();
  expect(await serialCommands(page)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('interrupted setup lets the owner deliberately reformat a card running the current firmware', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response', { currentInstalled: true, skipFind: true });
  await expect(page.getByRole('button', { name: 'Factory reset and reinstall' })).toBeVisible();
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await fillWifi(page);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect.poll(async () => (await serialCommands(page)).map((command: any) => command.command)).toContain('provision');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Factory reset and reinstall' }).click();
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
  await page.evaluate(() => { (window as any).__usbWifiFixture.outcome = 'connected'; });
  await install(page);
  await expect(page.getByRole('button', { name: 'Join Wi-Fi over USB' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([{ eraseAll: true, addresses: [0] }]);
});

test('interrupted reformat explains failed USB verification and reconnects over Wi-Fi without a password', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'wrong-card', {
    lanReplyMs: timingProfile('real').replyMs['GET /api/status'],
  });
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('different card or firmware build');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Resume with USB' }).click();

  await expect(page.getByRole('heading', { name: 'Could not verify the card over USB' })).toBeVisible();
  await expect(page.getByTestId('usb-wifi-status')).toContainText('different card or firmware build');
  await expect(page.getByTestId('usb-wifi-password')).toHaveCount(0);
  await expect(page.getByText(/connect this computer to the same Wi-Fi/i)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.evaluate(() => {
    (window as any).__usbWifiFixture.outcome = 'already-configured';
    (window as any).__usbWifiBridge.allowed = true;
  });
  await page.getByRole('button', { name: 'Reconnect over Wi-Fi' }).click();
  await expect(page.getByRole('heading', { name: 'Set up card', exact: true })).toBeVisible();
  await expect(page.getByText('Join the card’s Wi-Fi.')).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { readCardCommissioning } = await import('/src/lib/cardCommissioningFlow.js');
    return readCardCommissioning()?.stationHost;
  })).toBe('192.168.18.70');
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
  expect(await page.evaluate(() => (window as any).__usbWifiFixture.flashWrites)).toEqual([]);
});

test('a settled Wi-Fi connection supersedes a saved USB attempt after an interrupted reformat', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response');
  await fillWifi(page);
  await install(page);
  await expect.poll(async () => (await serialCommands(page)).map((command: any) => command.command)).toContain('provision');
  await page.evaluate(() => {
    sessionStorage.setItem('__LW_USB_WIFI_OUTCOME__', 'already-configured');
    sessionStorage.removeItem('__LW_USB_WIFI_FIXTURE_ATTEMPT__');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Resume with USB' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  await expect(page.getByTestId('usb-wifi-password')).toHaveCount(0);
  expect((await serialCommands(page)).map((command: any) => command.command)).toEqual(['hello']);
});

test('USB timeout reopens the exact card and reconciles the accepted attempt', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response');
  await fillWifi(page);
  await install(page);
  await expect(page.getByTestId('usb-wifi-status')).toContainText('did not answer over USB');
  await page.getByRole('button', { name: 'Retry USB setup' }).click();
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toHaveLength(1);
});

test('leaving fresh USB recovery ignores a late port choice before opening the adapter', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response');
  await fillWifi(page);
  await install(page);
  await expect.poll(async () => (await serialCommands(page)).filter((value: any) => value.command === 'provision').length).toBe(1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const resume = page.getByTestId('interrupted-usb-recovery').getByRole('button', { name: 'Resume with USB' });
  await expect(resume).toBeVisible();
  await page.evaluate(async () => {
    const serial = (navigator as any).serial;
    const port = (await serial.getPorts())[0];
    (window as any).__resumeOpens = 0;
    port.open = async () => { (window as any).__resumeOpens++; throw new Error('Late open'); };
    serial.getPorts = async () => [];
    serial.requestPort = () => new Promise(resolve => {
      (window as any).__finishResumeChoice = () => resolve(port);
    });
  });
  await resume.click();
  await page.waitForFunction(() => Boolean((window as any).__finishResumeChoice));
  await page.evaluate(() => { location.hash = 'screen=layout'; });
  await expect(resume).toHaveCount(0);
  await page.evaluate(() => (window as any).__finishResumeChoice());
  expect(await page.evaluate(() => (window as any).__resumeOpens)).toBe(0);
  // Removing the recovery panel starts the lazy Layout import. Keep the
  // HTTPS proxy alive until the destination mounts, and check again that
  // the late choice never opened the port during that transition.
  await expect(page.locator('.la:not(.la--header)').first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).__resumeOpens)).toBe(0);
  expect(await serialCommands(page)).toEqual([]);
});

test('interrupted USB resume serializes card selection and recovers after chooser cancellation', async ({ page, request }) => {
  await openFreshInstaller(page, request, 'lost-response');
  await fillWifi(page);
  await install(page);
  await expect.poll(async () => (await serialCommands(page)).filter((value: any) => value.command === 'provision').length).toBe(1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const resume = page.getByTestId('interrupted-usb-recovery').getByRole('button', { name: 'Resume with USB' });
  await expect(resume).toBeVisible();
  await page.evaluate(async () => {
    const serial = (navigator as any).serial;
    const port = (await serial.getPorts())[0];
    const state: any = { requests: 0, release: null, cancel: null };
    serial.getPorts = async () => [];
    serial.requestPort = () => {
      state.requests += 1;
      return new Promise((resolve, reject) => {
        state.release = () => resolve(port);
        state.cancel = () => reject(new DOMException('Selection cancelled', 'NotFoundError'));
      });
    };
    (window as any).__resumeChooser = state;
  });
  await resume.click();
  await expect.poll(() => page.evaluate(() => (window as any).__resumeChooser.requests)).toBe(1);
  await resume.evaluate(button => (button as HTMLButtonElement).click());
  await expect.poll(() => page.evaluate(() => (window as any).__resumeChooser.requests)).toBe(1);
  await expect(resume).toBeDisabled();
  await page.evaluate(() => (window as any).__resumeChooser.cancel());
  await expect(resume).toBeEnabled();
  await expect(page.locator('[data-post-flash="station"]')).toHaveCount(0);
  await resume.click();
  await expect.poll(() => page.evaluate(() => (window as any).__resumeChooser.requests)).toBe(2);
  await expect(resume).toBeDisabled();
  await page.evaluate(() => (window as any).__resumeChooser.release());
  await expect(page.locator('[data-post-flash="station"]')).toContainText('192.168.18.70');
  expect(await page.evaluate(() => (window as any).__resumeChooser.requests)).toBe(2);
  expect((await serialCommands(page)).filter((value: any) => value.command === 'provision')).toHaveLength(0);
});

test('USB Wi-Fi form stays usable on a narrow browser viewport', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFreshInstaller(page, request);
  await fillWifi(page);
  const form = page.getByTestId('usb-wifi-setup');
  await expect(form).toBeVisible();
  expect(await form.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  const input = await page.getByTestId('usb-wifi-password').boundingBox();
  expect(input!.height).toBeGreaterThanOrEqual(MIN_TAP);
  expect(input!.x + input!.width).toBeLessThanOrEqual(390);
  await form.screenshot({ path: '/tmp/lightweaver-usb-wifi-narrow.png' });
});

for (const resetFirst of [true, false]) {
  test(resetFirst ? 'HTTPS Studio proxy recovers a reset read without changing its response' : 'HTTPS Studio proxy preserves HTTP failure without retrying', async ({ page }) => {
    let requests = 0;
    const server = createServer((request, response) => {
      requests += 1;
      if (resetFirst && requests === 1) {
        request.socket.destroy();
        return;
      }
      response.writeHead(resetFirst ? 200 : 503, { 'content-type': 'text/plain' });
      response.end(resetFirst ? 'exact local response' : 'upstream unavailable');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server address');
    try {
      await installHttpsStudio(page, `http://127.0.0.1:${address.port}`);
      const response = await page.goto(`${STUDIO_ORIGIN}/proxy-fixture`);
      expect(response?.status()).toBe(resetFirst ? 200 : 503);
      await expect(page.locator('body')).toHaveText(resetFirst ? 'exact local response' : 'upstream unavailable');
      expect(requests).toBe(resetFirst ? 2 : 1);
    } finally {
      await page.unrouteAll({ behavior: 'wait' });
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
}
