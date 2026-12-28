import { test, expect, type Route } from '@playwright/test';

const CARD_ID = 'lw-setup-count';
const CARD_HOST = 'lightweaver.local';
const CARD_STATION_IP = '192.168.250.41';
const BUILD_ID = 'b'.repeat(40);
const COUNTED_BOOT_ID = 'boot-setup-count-after-save';
let countWrites: any[] = [];
let recoveryWrites: any[] = [];
let rebootWrites = 0;
let oldBootReadsAfterReboot = 0;
let releaseReboot: () => void;

function benchStatus() {
  return {
    app: 'Lightweaver',
    provisioningContractVersion: 1,
    cardId: CARD_ID,
    firmwareVersion: '1.4.0',
    buildId: BUILD_ID,
    buildNumber: 1446,
    bootId: 'boot-setup-count',
    runtimePhase: 'ready',
    knownGoodProject: true,
    commandReady: true,
    playbackReady: true,
    outputReady: true,
    provisionalSetup: true,
    projectId: 'lightweaver-bench-discovery-v1',
    projectRevision: 1,
    projectFingerprint: 'd93ebe18ab7780b1',
    maxMilliamps: 2000,
    piece: { id: 'lightweaver-bench-discovery-v1', name: 'Lightweaver Bench Discovery' },
    led: { pixels: 256, type: 'WS2812B', colorOrder: 'GRB', maxMilliamps: 2000 },
    outputs: [{
      id: 'bench-18', pin: 18, gpio: 18, pixels: 256, count: 256,
      segments: [{ id: 'bench-18-full', count: 256, direction: 'forward' }],
    }],
    wifi: {
      transport: 'station', transition: 'station', transitionPending: false,
      stationIp: CARD_STATION_IP, ip: CARD_STATION_IP,
    },
  };
}

test.beforeEach(async ({ page }) => {
  const status = benchStatus();
  const firmwareInfo = {
    ...status,
    ledType: status.led.type,
    outputColor: { colorOrder: status.led.colorOrder },
    controls: {
      encoder: { a: 4, b: 5, press: 0, configuredAlternatePress: 6,
        rotateDirection: 'clockwise-brighter', brightnessStep: 18 },
      previous: 7, next: 8, blackout: 9, brightnessAnalog: -1, statusLed: 2,
    },
    led: { brightnessLimit: 0.65 },
  };
  countWrites = [];
  recoveryWrites = [];
  rebootWrites = 0;
  oldBootReadsAfterReboot = 0;
  releaseReboot = () => {
    const [config] = countWrites;
    status.bootId = COUNTED_BOOT_ID;
    status.led = { ...status.led, ...config.led };
    status.outputs = config.led.outputs;
    status.projectFingerprint = config.projectFingerprint;
    firmwareInfo.bootId = status.bootId;
    firmwareInfo.outputs = status.outputs;
    firmwareInfo.projectFingerprint = status.projectFingerprint;
  };
  const fulfillCard = (route: Route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/status' || pathname === '/api/firmware-info') {
      if (pathname === '/api/status' && rebootWrites > 0 && status.bootId !== COUNTED_BOOT_ID) {
        oldBootReadsAfterReboot += 1;
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(pathname === '/api/status' ? status : firmwareInfo),
      });
    }
    if (pathname === '/api/wiring/status') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        app: 'Lightweaver', ok: true, state: 'known-good', hasCandidate: false,
        cardId: CARD_ID, outputs: status.outputs,
      }) });
    }
    if (pathname === '/api/recover-lights') {
      recoveryWrites.push(route.request().postDataJSON());
      if (status.bootId !== COUNTED_BOOT_ID) return route.fulfill({ status: 503, body: 'Card restarting' });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          accepted: true,
          recovered: true,
          patternId: 'warm-white',
          appliedPatternId: 'warm-white',
          diagnostics: { rendered: true, frameSubmitted: true, nonBlackPixels: 41, brightnessByte: 140 },
        }),
      });
    }
    if (pathname === '/api/config') {
      const config = route.request().postDataJSON();
      countWrites.push(config);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, saved: true, requiresReboot: true }),
      });
    }
    if (pathname === '/api/reboot') {
      rebootWrites += 1;
      return route.fulfill({ status: 200, json: { ok: true } });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  };
  await page.route(`http://${CARD_HOST}/**`, fulfillCard);
  await page.route(`http://${CARD_STATION_IP}/**`, fulfillCard);
  await page.route('http://192.168.4.1/**', route => route.abort());
  await page.route('http://192.168.18.70/**', route => route.abort());
  await page.addInitScript(({ cardId, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id: cardId, firmwareVersion, buildId,
    }));
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, status);

  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('card-workspace-heading')).toBeVisible();

  await page.evaluate(async ({ cardId, host, readiness }) => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const link = getSharedCardLink();
    const card = {
      id: cardId,
      firmwareVersion: readiness.firmwareVersion,
      buildId: readiness.buildId,
    };
    const event = {
      type: 'card-verified',
      via: 'direct',
      host,
      card,
      expectedCard: card,
      readiness,
    };
    link.dispatch(event);
    link.dispatch(event);
  }, { cardId: CARD_ID, host: CARD_HOST, readiness: status });
});

test('Setup offers an empty LED count field on a find-my-strips card', async ({ page }) => {
  const count = page.getByTestId('setup-led-count');
  await expect(count).toBeVisible();
  await expect(count).toHaveValue('');
  await expect(page.getByTestId('setup-active-task')).not.toContainText('256');
  await expect(page.getByRole('button', { name: 'Use this count' })).toBeVisible();
});

test('typed LED count lights the strip and tells the owner to look', async ({ page }) => {
  await expect(page.getByTestId('setup-led-count')).toBeVisible();
  await page.getByTestId('setup-led-count').fill('41');
  await page.getByRole('button', { name: 'Use this count' }).click();
  const status = page.getByTestId('setup-led-count-status');
  await expect(status).toBeVisible();
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText('Restarting the card…');
  expect(countWrites).toHaveLength(1);
  expect(countWrites[0].led.outputs).toEqual([expect.objectContaining({ pin: 18, pixels: 41 })]);
  expect(rebootWrites).toBe(1);
  await expect.poll(() => oldBootReadsAfterReboot).toBeGreaterThan(0);
  expect(recoveryWrites).toHaveLength(0);
  releaseReboot();
  await expect(status).toContainText(/41 lights are set.*Look at the strip/i);
  expect(recoveryWrites).toHaveLength(1);
  expect(recoveryWrites[0]).toEqual(expect.objectContaining({ patternId: 'warm-white' }));
  // The status stays on the current row; there is no other phase to browse
  // to and back from any more.
  await expect(page.getByTestId('setup-led-count-status')).toBeVisible();
  await expect(page.getByTestId('setup-led-count-status')).toHaveCount(1);
});

test('the setup count keeps its verified route while a Wi-Fi status refresh sees the old boot', async ({ page }) => {
  test.setTimeout(65_000);
  const readHost = () => page.evaluate(async () => (await import('/src/lib/cardLink.js')).getSharedCardLink().getState().host);
  const sent: string[] = [];
  page.on('request', request => {
    const { host, pathname } = new URL(request.url());
    if (request.method() === 'POST' && ['/api/config', '/api/reboot', '/api/recover-lights'].includes(pathname)) {
      sent.push(host + pathname);
    }
  });
  await page.getByTestId('setup-led-count').fill('41');
  const initialHost = await readHost();
  expect(initialHost).toBe(CARD_HOST);
  await page.getByRole('button', { name: 'Use this count' }).click();
  const status = page.getByTestId('setup-led-count-status');
  await expect(status).toHaveText('Restarting the card…');
  await expect.poll(() => oldBootReadsAfterReboot).toBeGreaterThan(0);
  // The old boot still replies on .local and advertises its station IP.
  // Rejoining Wi-Fi and returning to Studio both refresh the card status.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => oldBootReadsAfterReboot).toBeGreaterThan(3);
  expect.soft(await readHost()).toBe(initialHost);
  expect(recoveryWrites).toHaveLength(0);
  releaseReboot();
  await expect(status).toContainText(/41 lights are set.*Look at the strip/i);
  expect(countWrites).toHaveLength(1);
  expect(rebootWrites).toBe(1);
  expect(recoveryWrites).toEqual([expect.objectContaining({ patternId: 'warm-white' })]);
  expect(sent).toEqual(['/api/config', '/api/reboot', '/api/recover-lights'].map(path => initialHost + path));
});
