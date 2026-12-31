import { test, expect, type Page } from '@playwright/test';
import { openCardFromBar } from './harness/cardTab';
import { createCardSimulator, type CardSimulator } from './harness/cardSimulator';
import { LibraryFixture } from './harness/libraryFixture';
import { cardState } from './harness/cardStates';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { currentStudioMarker } from './harness/studioUpdate';
import { testBaseURL } from './testPort.mjs';

const cardId = 'lw-112233aabbcc';
const host = '192.168.18.70';

type CableCase = '' | 'lost' | 'slow' | 'list' | 'stalled-list' | 'busy' | 'native-restart' | 'setup-open' | 'setup-hello' | 'setup-ready';
async function installCable(page: Page, granted: boolean, bootId = 'boot-matrix-1', fault: CableCase = '') {
  const spec = { ...cardState('playing'), exactWrites: true, ownerNoTouch: true };
  const card = createCardSimulator(spec, { cardId });
  await card.install(page, [host]);
  await page.route(/^https?:\/\/(lightweaver\.local|192\.168\.4\.1)\//, route => route.abort());
  await page.addInitScript(({ cardId, host, granted, bootId, fault, firmwareVersion, buildId, buildNumber, project }) => {
    const log = (window as any).__firstUsb = { chooser: 0, opens: 0, closes: 0, commands: [] as string[] };
    let sink: ReadableStreamDefaultController<Uint8Array>;
    const port: any = {
      getInfo: () => fault === 'native-restart'
        ? { usbVendorId: 0x303a, usbProductId: 0x1001 } : { usbVendorId: 0x1a86, usbProductId: 0x7523 },
      open: async () => {
        log.opens++;
        if ((fault === 'setup-open' || (window as any).__holdSwitchOpen) && log.opens === 2) {
          await new Promise<void>(resolve => { (window as any).__finishSetupOpen = resolve; });
        }
        if (fault === 'busy' && log.opens === 1) throw new DOMException('Still releasing', 'NetworkError');
        if (fault === 'slow') await new Promise(resolve => setTimeout(resolve, 2050));
        let partial = '';
        port.readable = new ReadableStream({ start(controller) { sink = controller; } });
        port.writable = new WritableStream({ write(bytes) {
          partial += new TextDecoder().decode(bytes);
          if (!partial.includes('\n')) return;
          const request = JSON.parse(partial);
          partial = '';
          log.commands.push(request.command);
          if ((window as any).__silentFirstCable && log.opens === 1) return;
          if (fault === 'lost' && log.commands.length === 1) return;
          if (fault === 'setup-hello' && log.opens === 2) return;
          if (fault.startsWith('setup-') && request.command === 'hello') {
            sink.enqueue(new TextEncoder().encode(JSON.stringify({
              ...request, ok: true, cardId, bootId, buildId, buildNumber, firmwareVersion,
              wifi: { transition: 'ap', apActive: true }, hasProject: true,
              usbWifiChange: true, usbWifiProvisioning: true,
            }) + '\n'));
            return;
          }
          if (request.command === 'hello') sink.enqueue(new TextEncoder().encode(JSON.stringify({
            ...request, ok: true, cardId, bootId, buildId, buildNumber, firmwareVersion,
            wifi: { transition: 'station', stationIp: host }, hasProject: true, ...project,
            ...(fault === 'native-restart' && log.opens === 2 ? { bootId: 'boot-matrix-1' } : {}),
            ...((window as any).__replaceUsbHello || {}),
          }) + '\n'));
        } });
      },
      close: async () => { log.closes++; port.readable = port.writable = null; },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => {
        if (fault === 'list') await new Promise(resolve => setTimeout(resolve, 2050));
        if (fault === 'stalled-list') return new Promise(() => {});
        return granted || (fault === 'native-restart' && log.chooser > 0) ? [port] : [];
      },
      requestPort: async () => {
        (window as any).__activeChoice = navigator.userActivation.isActive;
        log.chooser++;
        return port;
      },
    } });
  }, { cardId, host, granted, bootId, fault, firmwareVersion: spec.firmwareVersion, buildId: spec.buildId, buildNumber: spec.buildNumber,
    project: { projectId: spec.projectId, projectName: spec.projectName,
      projectFingerprint: spec.projectFingerprint, projectRevision: spec.projectRevision } });
  return card;
}

async function firstStart(page: Page, granted: boolean, bootId = 'boot-matrix-1', entry: 'default' | 'card' | 'welcome' = 'default') {
  const card = await installCable(page, granted, bootId);
  // Welcome offers Find beside a separate Wi-Fi or firmware menu. The
  // normal Card screen offers Set up this card. Exercise both buttons.
  if (entry === 'welcome') await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  await page.goto(entry === 'card' ? '/#screen=card' : '/', { waitUntil: 'domcontentloaded' });
  if (entry === 'welcome') await page.getByTestId('front-door-studio').click();
  await expect(page.getByTestId('first-run-card-door')).toBeEnabled({ timeout: 20000 });
  expect(await page.evaluate(() => (window as any).__firstUsb.opens)).toBe(0);
  return card;
}

async function finishHostedCheck(page: Page, card: CardSimulator) {
  // Stop new polling first. Let the last simulated card replies settle
  // before removing the routes together, with all handler errors visible.
  await page.goto('about:blank', { waitUntil: 'commit' });
  await card.drainReplies();
  await page.unrouteAll({ behavior: 'wait' });
}

for (const [fault, entry] of [
  ['dropped', 'Wi-Fi only'], ['dropped', 'authorized USB cable'], ['dropped', 'installer'],
  ['stalled', 'Wi-Fi only'], ['stalled', 'installer'],
]) {
  test('a ' + fault + ' first status reply restores a paired card without USB on ' + entry, async ({ page }) => {
    const card = await installCable(page, entry === 'authorized USB cable');
    await installHttpsStudio(page, testBaseURL);
    await page.addInitScript(({ cardId, host }) => {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, address: host, exactWritesRequired: true }));
      localStorage.setItem('lw_chip_card_host', host);
    }, { cardId, host });
    let statusReads = 0;
    let unblock!: () => void;
    const hold = new Promise<void>(resolve => { unblock = resolve; });
    await page.route('http://' + host + '/api/status*', async route => {
      if (route.request().method() === 'GET' && ++statusReads === 1) {
        if (fault === 'stalled') await hold;
        return route.abort('connectionreset');
      }
      return route.fallback();
    });
    try {
      await page.goto(STUDIO_ORIGIN + '/' + (entry === 'installer' ? '#screen=card&section=install' : ''), { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 12000 });
    } finally { unblock(); }
    await expect(page.getByTestId(entry === 'installer' ? 'preserving-update-panel' : 'card-playback-home')).toBeVisible();
    expect(statusReads).toBeGreaterThanOrEqual(2);
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 0, opens: 0, closes: 0, commands: [] });
    await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

async function serveLocalStudioScripts(page: Page) {
  // A trace normally records a second Playwright request for every Vite
  // module. On a cold HTTPS run those 1,000+ copies can exhaust the entire
  // connection deadline before Studio runs. Read just the development scripts
  // once from this checkout. Keep every document and API call on its route.
  const base = new URL(testBaseURL);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || base.protocol !== 'http:') throw Error('Local preview required');
  await page.route(url => url.origin === STUDIO_ORIGIN && /^\/(?:src|node_modules)\//.test(url.pathname), async route => {
    const request = route.request();
    if (request.method() !== 'GET' || request.resourceType() !== 'script') return route.fallback();
    const { pathname, search } = new URL(request.url());
    const response = await fetch(base.origin + pathname + search, { redirect: 'error' });
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    await route.fulfill({ status: response.status, contentType, body: Buffer.from(await response.arrayBuffer()) });
  });
}

// Model the previous document without running Studio's startup twice. The
// new document must see an actual browser reload and the same tab's storage.
async function reloadIntoStudio(page: Page, url: string, update: boolean) {
  await page.route(STUDIO_ORIGIN + '/', route => route.fulfill({
    status: 200, contentType: 'text/html', body: '<!doctype html><title>Previous document</title>',
  }), { times: 1 });
  await page.goto(url);
  await expect(page).toHaveTitle('Previous document');
  await serveLocalStudioScripts(page);
  if (update) {
    const to = currentStudioMarker().sourceRevision;
    const from = (to[0] === '0' ? '1' : '0') + to.slice(1);
    await page.evaluate(attempt => sessionStorage.setItem('lw_studio_refresh_attempt_v1', JSON.stringify(attempt)), { from, to });
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).type)).toBe('reload');
}

async function delayedWifiReturn(page: Page, native: boolean, otherSource: 'local' | 'account' | 'update' = 'local') {
  // Opening even a read-only USB port may restart its board. Counting writes
  // alone misses this. The browser has one grant, for the *other* artwork.
  await installHttpsStudio(page, testBaseURL);
  if (otherSource === 'account') {
    const library = new LibraryFixture('owner');
    library.accountCards = [{
      cardId, address: host, hostname: 'lightweaver-bbcc.local', name: 'South', firmwareVersion: '1.9.1',
      buildNumber: 3500, projectId: null, projectTitle: null, lastSeenAt: '2026-12-25T10:00:00.000Z',
      createdAt: '2026-12-01T10:00:00.000Z',
    }];
    await library.install(page);
  }
  const cable = await installCable(page, true, 'boot-matrix-1', native ? 'native-restart' : '');
  const id = 'lw-02a0b1c2d3e4';
  const address = '192.168.18.71';
  const wifi = createCardSimulator({
    ...cardState('playing'), exactWrites: true, ownerNoTouch: true, stationIp: address,
    projectId: 'lwproj-wifi-return', projectName: 'North',
  }, { cardId: id });
  await wifi.install(page, [address]);
  await page.addInitScript(({ id, address, other, host, otherSource }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, address, exactWritesRequired: true, acknowledgedAt: new Date(Date.now() - 600_000).toISOString(),
    }));
    localStorage.setItem('lw_chip_card_host', address);
    if (otherSource === 'local') localStorage.setItem('lw_card_picker_card_v1:' + other, JSON.stringify({
      id: other, host, address: host, exactWrites: true, cardName: 'South',
    }));
  }, { id, address, other: cardId, host, otherSource });
  // Use the card's own delay so drainReplies also waits for the late polls.
  // On update allow both the ordinary cable head start and the wait for
  // account discovery to elapse before the saved Wi-Fi address replies.
  wifi.answerAfter('/api/status', otherSource === 'update' ? 1100 : 680, 10);
  const url = STUDIO_ORIGIN + (native ? '/#screen=layout' : '/');
  if (otherSource === 'update') await reloadIntoStudio(page, url, true);
  else {
    await serveLocalStudioScripts(page);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
  }
  if (native) {
    await expect(page.locator('.ct-tab[data-card="' + id + '"]')).toHaveAttribute('data-dot', 'on', { timeout: 12_000 });
  } else {
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 12_000 });
  }
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', id);
  if (otherSource === 'account') {
    await expect(page.locator('.ct-tab[data-card="' + cardId + '"]')).toBeVisible();
    expect(await page.evaluate(key => localStorage.getItem(key), 'lw_card_picker_card_v1:' + cardId)).toBeNull();
  }
  expect(wifi.requests.some(r => r.method === 'GET' && r.path === '/api/status')).toBe(true);
  // The editor can still be importing chunks after the card has connected.
  // Let the intercepted reads finish before navigating away and check that
  // no late background step opened the port either.
  await page.waitForLoadState('networkidle', { timeout: 15_000 });
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 0, closes: 0, commands: [] });
  for (const card of [wifi, cable]) {
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    expect(card.frames).toHaveLength(0);
  }
  await page.goto('about:blank', { waitUntil: 'commit' });
  await Promise.all([wifi.drainReplies(), cable.drainReplies()]);
  await page.unrouteAll({ behavior: 'wait' });
}

test('a delayed Wi-Fi return leaves the other remembered card’s authorized USB port closed', async ({ page }) => {
  await delayedWifiReturn(page, false);
});

test('reopening Layout on slow Wi-Fi leaves the second card’s native USB serial port closed', async ({ page }) => {
  await delayedWifiReturn(page, true);
});

test('a card remembered only by the account also prevents a silent USB open on Wi-Fi return', async ({ page }) => {
  await delayedWifiReturn(page, true, 'account');
});

test('an unattended Studio update does not open an authorized USB cable absent from the card list', async ({ page }) => {
  await delayedWifiReturn(page, true, 'update');
});

test('a stalled port list still allows the chooser on the original Find click', async ({ page }) => {
  const card = await installCable(page, false, 'boot-matrix-1', 'stalled-list');
  await allowLocalNetwork(page);
  await installHttpsStudio(page, testBaseURL);
  await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('first-run-card-door').click();
  await expect(page.getByTestId('card-playback-home')).toBeVisible({ timeout: 12000 });
  expect(await page.evaluate(() => (window as any).__activeChoice)).toBe(true);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  await finishHostedCheck(page, card);
});

// An installation receipt must already have the right recovery copy when
// playback opens. Checking Connected alone missed the previous starter being
// saved as the project to restore after an erase.
async function expectAdoptedRecovery(page: Page) {
  const expected = cardState('playing');
  const copy = await page.evaluate(id => {
    const read = (key: string) => JSON.parse(localStorage.getItem(key) || '{}');
    const memory = read('lw_card_project_memory_v1')[id];
    const record = read('lw_project_library_v1').records?.find((item: any) => item.id === memory?.libraryRecordId);
    const saved = read('lw_autosave_v3');
    return {
      active: saved.id, starter: saved.layout?.starterPending === true,
      remembered: memory?.projectId, library: record?.project?.id,
      storedCard: saved.cardBinding?.cardId,
      receipt: read('lw_project_lifecycle_v1').installation,
    };
  }, cardId);
  expect(copy).toMatchObject({
    active: expected.projectId, starter: false,
    remembered: expected.projectId, library: expected.projectId,
    storedCard: cardId,
    receipt: { cardId, projectRevision: expected.projectRevision, projectFingerprint: expected.projectFingerprint },
  });
}

for (const fault of ['lost', 'slow', 'list', 'busy'] as const) {
  for (const paired of [true, false]) {
    const symptom = { lost: 'lost USB reply', slow: 'slow Windows port open', list: 'slow port list', busy: 'briefly busy Windows port' }[fault];
    test('one cable session handles a ' + symptom
      + (paired ? ' after the paired card moved' : ' on the first Find'), async ({ page }) => {
      const old = '192.168.18.68';
      const card = await installCable(page, true, 'boot-matrix-1', fault);
      await allowLocalNetwork(page);
      await installHttpsStudio(page, testBaseURL);
      if (paired) {
        await page.route('http://' + old + '/**', route => route.abort());
        await page.addInitScript(({ cardId, old }) => {
          if (localStorage.getItem('lw_card_identity_v1')) return;
          localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, address: old, exactWritesRequired: true }));
          localStorage.setItem('lw_chip_card_host', old);
        }, { cardId, old });
      }
      await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
      if (!paired) await page.getByTestId('first-run-card-door').click();
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 12000 });
      expect(await page.evaluate(() => (window as any).__firstUsb))
        .toEqual({ chooser: 0, opens: fault === 'busy' ? 2 : 1, closes: 1, commands: fault === 'lost' ? ['hello', 'hello'] : ['hello'] });
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}')))
        .toMatchObject({ id: cardId, address: host, exactWritesRequired: true });
      // Wait for the connected screen to use this route. The footer can
      // change while the card is still returning the first project reads.
      await expect(page.getByTestId('card-playback-home')).toBeVisible();
      if (paired && fault === 'list') await expectAdoptedRecovery(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
      await expect(page.getByTestId('card-playback-home')).toBeVisible();
      if (paired && fault === 'list') await expectAdoptedRecovery(page);
      expect(await page.evaluate(() => (window as any).__firstUsb))
        .toEqual({ chooser: 0, opens: 0, closes: 0, commands: [] });
      expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
      await finishHostedCheck(page, card);
    });
  }
}

for (const start of ['normal', 'wrong boot', 'manual reload']) {
  const sameBoot = start !== 'wrong boot';
  test('the website checks a paired cable after an address change ' + (sameBoot ? 'and remembers the new address' : 'but refuses another boot')
    + (start === 'manual reload' ? ' on a manual reload' : ''), async ({ page }) => {
    const old = '192.168.18.68';
    const card = await installCable(page, true, sameBoot ? 'boot-matrix-1' : 'previous-boot');
    await installHttpsStudio(page, testBaseURL);
    await page.route(`http://${old}/**`, route => route.abort());
    await page.addInitScript(({ cardId, old }) => {
      if (localStorage.getItem('lw_card_identity_v1')) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({
        version: 1, id: cardId, address: old, exactWritesRequired: true, pickerSelectionId: 'first',
      }));
      localStorage.setItem('lw_chip_card_host', old);
    }, { cardId, old });
    if (start === 'manual reload') await reloadIntoStudio(page, STUDIO_ORIGIN + '/', false);
    else await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
    const audit = () => page.evaluate(() => (window as any).__firstUsb);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}'));
    await expect.poll(() => card.requests.some(r => r.path === '/api/status')).toBe(true);
    await expect.poll(audit).toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
    const link = page.getByTestId('card-link-status');
    if (sameBoot) {
      await expect(link).toHaveAttribute('aria-label', /· Connected/i);
      expect(await saved()).toMatchObject({ id: cardId, address: host, exactWritesRequired: true, pickerSelectionId: 'first' });
      await expect(page.getByTestId('card-playback-home')).toBeVisible();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(link).toHaveAttribute('aria-label', /· Connected/i);
      await expect(page.getByTestId('card-playback-home')).toBeVisible();
      expect(await audit()).toEqual({ chooser: 0, opens: 0, closes: 0, commands: [] });
    } else {
      await expect(page.getByRole('button', { name: 'Find my card', exact: true })).toBeEnabled();
      await expect(link).toHaveAttribute('aria-label', /· Not connected/i);
      expect(await saved()).toMatchObject({ id: cardId, address: old, pickerSelectionId: 'first' });
    }
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

for (const action of ['play', 'change', 'cancel']) {
  test('a first pattern tap waits for the moved paired card without a popup or another tap, then ' + action, async ({ page }) => {
    const old = '192.168.18.68';
    const card = await installCable(page, true);
    await installHttpsStudio(page, testBaseURL);
    await page.route('http://' + old + '/**', route => route.abort('connectionrefused'));
    await page.addInitScript(({ cardId, old }) => {
      if (window !== window.top) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({
        version: 1, id: cardId, address: old, exactWritesRequired: true, pickerSelectionId: 'first',
      }));
      localStorage.setItem('lw_chip_card_host', old);
      (window as any).__popups = 0;
      window.open = () => { (window as any).__popups++; return null; };
    }, { cardId, old });
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let reading = false;
    await page.route('http://' + host + '/api/status*', async route => {
      reading = true;
      await hold;
      return route.fallback();
    });
    const controls = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/control');
    try {
      await page.goto(STUDIO_ORIGIN + '/#screen=pattern', { waitUntil: 'domcontentloaded' });
      await expect.poll(() => reading, { timeout: 12000 }).toBe(true);
      await page.getByTestId('pattern-tile-plasma').click();
      const pending = page.getByTestId('restart-preview');
      await expect(pending).toContainText('Connecting to preview Plasma');
      if (action === 'change') {
        await page.getByTestId('pattern-tile-aurora').click();
        await expect(pending).toContainText('Connecting to preview Aurora');
      }
      if (action === 'cancel') await pending.getByRole('button', { name: 'Cancel preview' }).click();
      expect(controls()).toHaveLength(0);
    } finally { release(); }
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    expect(await page.evaluate(() => (window as any).__popups)).toBe(0);
    await expect(page.getByTestId('restart-preview')).toHaveCount(0);
    if (action === 'cancel') {
      await page.waitForTimeout(1400);
      expect(controls()).toHaveLength(0);
    } else {
      const expected = action === 'change' ? 'aurora' : 'plasma';
      await card.waitForPlaying(expected, 8000);
      await expect(page.getByTestId('pattern-gate-notice')).toHaveCount(0);
      expect(controls().map(r => r.body?.patternId)).toEqual([expected]);
    }
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
    await finishHostedCheck(page, card);
  });
}

for (const tap of [false, true]) test('an open Studio tab follows its paired card to a new Wi-Fi address '
  + (tap ? 'and plays a tap made during reconnection' : 'without a reload'), async ({ page }) => {
  const old = '192.168.18.68';
  const card = await installCable(page, true);
  await card.install(page, [old]);
  await installHttpsStudio(page, testBaseURL);
  let moved = false;
  let checks = 0;
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  await page.route(`http://${old}/api/status*`, route => {
    if (moved) return route.abort('connectionrefused');
    const status = card.handleBridge('status', {}).response as { wifi: Record<string, unknown> };
    return route.fulfill({ json: { ...status, wifi: { ...status.wifi, ip: old, stationIp: old } },
      headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.route(`http://${host}/api/status*`, async route => {
    if (!moved) return route.abort('connectionrefused');
    checks++;
    if (tap) await ready;
    return route.fallback();
  });
  await page.addInitScript(({ cardId, old }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, address: old, exactWritesRequired: true }));
    localStorage.setItem('lw_chip_card_host', old);
  }, { cardId, old });
  await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
  const link = page.getByTestId('card-link-status');
  await expect(link).toHaveAttribute('aria-label', /· Connected/i);
  expect(await page.evaluate(() => (window as any).__firstUsb.opens)).toBe(0);
  if (tap) {
    await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
    await page.getByTestId('pattern-tile-plasma').waitFor();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id),
      { timeout: 15000 }).toBe('lwproj-matrix-piece');
    await page.route(`http://${old}/**`, route => route.abort('connectionrefused'));
  }
  moved = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  if (tap) {
    try {
      await expect.poll(() => checks, { timeout: 9000 }).toBeGreaterThan(0);
      await page.getByTestId('pattern-tile-plasma').click();
      expect(card.requests.filter(r => r.path === '/api/control')).toHaveLength(0);
    } finally { release(); }
  }
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_chip_card_host')), { timeout: 10000 }).toBe(host);
  await expect(link).toHaveAttribute('aria-label', /· Connected/i);
  expect(checks).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}')))
    .toMatchObject({ id: cardId, address: host, exactWritesRequired: true });
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
  if (tap) {
    await card.waitForPlaying('plasma', 7000);
    await expect(page.getByTestId('pattern-gate-notice')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(page.context().pages()).toHaveLength(1);
  }
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path))
    .toEqual(tap ? ['/api/control'] : []);
  await finishHostedCheck(page, card);
});

for (const [action, granted] of [['first-run-card-door', true], ['setup-connect-card', true], ['first-run-card-door', false]] as const) {
  test(action + ' pairs the verified cable in one press ' + (granted ? 'with a grant' : 'including the browser choice'), async ({ page }) => {
    const fromCard = action === 'setup-connect-card';
    const card = await firstStart(page, granted, 'boot-matrix-1', fromCard ? 'card' : 'welcome');
    if (fromCard) await expect(page.getByTestId(action)).toHaveAccessibleName('Set up this card');
    await page.getByTestId(action).click();
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: granted ? 0 : 1, opens: 1, closes: 1, commands: ['hello'] });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
    await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toHaveCount(0);
    expect(card.state.bootId).toBe('boot-matrix-1');
  });
}

for (const [entry, granted] of [['card', true], ['card', false], ['welcome', true]] as const) {
  test((entry === 'card' ? 'full Start here' : 'Welcome') + ' explains a busy ' + (granted ? 'remembered' : 'chosen') + ' cable and lets me choose a different one', async ({ page }, testInfo) => {
    if (!granted) await page.setViewportSize({ width: 390, height: 650 });
    const card = await firstStart(page, granted, 'boot-matrix-1', entry);
    await page.evaluate(granted => {
      const serial = (navigator as any).serial;
      const choose = serial.requestPort;
      const busy = {
        getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
        open: async () => {
          (window as any).__busyOpens++;
          throw new DOMException('Device busy', 'NetworkError');
        },
      };
      (window as any).__busyOpens = 0;
      serial.getPorts = async () => granted || (window as any).__busyOpens ? [busy] : [];
      serial.requestPort = async () => {
        const good = await choose();
        return (window as any).__busyOpens ? good : busy;
      };
    }, granted);
    const find = page.getByTestId('first-run-card-door');
    await find.focus();
    await page.keyboard.down('Enter');
    const problem = page.getByTestId('first-run-usb-problem');
    await expect(problem).toContainText('Close any other serial connection', { timeout: 6000 });
    await expect(problem).toBeInViewport();
    await expect(find).toHaveAccessibleName('Choose USB port');
    await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('busy.png') });
    // A key held through the failed open must not choose a second device.
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    expect(await page.evaluate(() => (window as any).__firstUsb.chooser)).toBe(granted ? 0 : 1);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(card.requests).toEqual([]);
    if (granted) await find.press('Enter');
    else await find.click();
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    await expect(problem).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__busyOpens)).toBe(1);
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: granted ? 1 : 2, opens: 1, closes: 1, commands: ['hello'] });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
    await finishHostedCheck(page, card);
  });
}

for (const fault of ['no reply', 'incomplete reply', 'cancelled picker'] as const) {
  test('full Start here distinguishes ' + fault + ' without an automatic inspection', async ({ page }, testInfo) => {
    const card = await firstStart(page, false, 'boot-matrix-1', 'card');
    await page.evaluate(fault => {
      const serial = (navigator as any).serial;
      if (fault === 'no reply') (window as any).__silentFirstCable = true;
      if (fault === 'incomplete reply') (window as any).__replaceUsbHello = { buildNumber: null };
      if (fault === 'cancelled picker') serial.requestPort = async () => {
        (window as any).__firstUsb.chooser++;
        throw new DOMException('Cancelled', 'NotFoundError');
      };
    }, fault);
    const find = page.getByTestId('first-run-card-door');
    await find.click();
    const problem = page.getByTestId('first-run-usb-problem');
    await expect.poll(() => page.evaluate(() => (window as any).__firstUsb.chooser)).toBe(1);
    if (fault === 'cancelled picker') {
      await expect(find).toHaveAccessibleName('Find my card');
      await expect(problem).toHaveCount(0);
    } else {
      await expect(problem).toContainText(fault === 'no reply' ? /No reply over USB.*Inspection may restart/ : /repl(ied|y)|answered/i, { timeout: 8000 });
      if (fault === 'incomplete reply') await expect(problem).not.toContainText(/No reply|silent|restart/i);
      await expect(find).toHaveAccessibleName('Choose USB port');
    }
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('outcome.png') });
    if (fault === 'no reply') {
      await page.getByTestId('setup-connect-card').click();
      await expect(page.getByRole('dialog').getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
      await expect(page.getByRole('dialog')).toContainText('Inspection may restart the card', { timeout: 2000 });
    }
    const log = await page.evaluate(() => (window as any).__firstUsb);
    expect(log.opens).toBe(fault === 'cancelled picker' ? 0 : 1);
    expect(log.closes).toBe(log.opens);
    if (fault === 'no reply') expect(log.commands).toEqual(['hello', 'hello']);
    expect(log.commands.every((command: string) => command === 'hello')).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(card.requests).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

test('full Start here carries a failed grant into deliberate setup only for that attempt', async ({ page }, testInfo) => {
  const card = await firstStart(page, true, 'boot-matrix-1', 'card');
  await page.evaluate(async () => {
    const serial = (navigator as any).serial;
    const [busy] = await serial.getPorts();
    busy.open = async () => {
      (window as any).__firstUsb.opens++;
      throw new DOMException('Device busy', 'NetworkError');
    };
  });
  const setup = page.getByTestId('setup-connect-card');
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await setup.click();
  await expect(dialog).toContainText('Close any other serial connection', { timeout: 5000 });
  await page.screenshot({ path: testInfo.outputPath('setup-busy.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => { (navigator as any).serial.getPorts = async () => []; });
  await setup.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText('Close any other serial connection');
  // Opening an idle CH340 can retry once in the native driver, before any hello.
  expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 0, opens: 2, closes: 0, commands: [] });
  expect(card.requests).toEqual([]);
  await finishHostedCheck(page, card);
});

test('first Find holds a changed same-boot project until a fresh USB choice agrees', async ({ page }) => {
  const card = await firstStart(page, false, 'boot-matrix-1', 'welcome');
  const opened = card.state.bootId;
  const revision = card.state.projectRevision;
  expect(Number.isSafeInteger(revision)).toBe(true);
  const choose = page.getByTestId('first-run-card-door');
  const selected = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id);
  const writes = () => card.requests.filter(request => request.method === 'POST' && request.path !== '/api/owner/capability');
  // One revision is visible over the cable and a different one on Wi-Fi.
  // The card ID, project name, fingerprint and boot all still agree.
  card.state.projectRevision = revision + 1;
  await choose.click();
  await expect(page.getByTestId('first-run-usb-problem')).toContainText('The card or installed project changed.');
  expect(await selected()).toBeUndefined();
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  expect(writes()).toEqual([]);
  // A fresh deliberate read sees the new revision, without restarting or writing.
  await page.evaluate(next => { (window as any).__replaceUsbHello = { projectRevision: next }; }, revision + 1);
  await choose.click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
  expect(await selected()).toBe(cardId);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toMatchObject({ opens: 2, closes: 2, commands: ['hello', 'hello'] });
  expect(card.state.bootId).toBe(opened);
  expect(writes()).toEqual([]);
  await finishHostedCheck(page, card);
});

test('a new boot with a verified empty card name retires the old hardware name but keeps the local label', async ({ page }) => {
  const card = await installCable(page, false);
  Object.assign(card.state, { cardNameSupported: true, cardName: 'Spirit' });
  await allowLocalNetwork(page);
  await installHttpsStudio(page, testBaseURL);
  await page.goto(STUDIO_ORIGIN + '/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('first-run-card-door').click();
  const tab = page.locator('.ct-tab[data-card="' + cardId + '"] .ct-name');
  await expect(page.getByTestId('card-playback-home')).toBeVisible({ timeout: 12000 });
  await expect(tab).toHaveText('Spirit');
  // Simulate a browser with a local rename and a prior on-device reading.
  // The same physical card then restarts with an explicitly blank name.
  await page.evaluate(({ cardId, host }) => {
    const key = 'lw_card_picker_card_v1:' + cardId;
    const earlier = JSON.parse(localStorage.getItem(key) || '{}');
    localStorage.setItem(key, JSON.stringify({ ...earlier, id: cardId, address: host, host, exactWrites: true, cardName: 'Spirit' }));
    localStorage.setItem('lw_card_picker_label_v1:' + cardId, 'Neon');
  }, { cardId, host });
  Object.assign(card.state, { bootId: 'restarted-card-2', cardName: '' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('card-playback-home')).toBeVisible({ timeout: 12000 });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect.soft(page.getByTestId('fact-card-name-value')).toHaveText('Neon');
  await expect.soft(tab).toHaveText('Neon');
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('aria-label', /^Control of Neon/);
  expect(await page.evaluate(id => localStorage.getItem('lw_card_picker_label_v1:' + id), cardId)).toBe('Neon');
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});

test('Card settings shows the first USB answer only on the verified pickup, never on a Wi-Fi-only reload', async ({ page }) => {
  const card = await installCable(page, false);
  // A stale account or discovery label must not override an explicit on-card name.
  Object.assign(card.state, { cardNameSupported: true, cardName: 'Boron' });
  await allowLocalNetwork(page);
  await installHttpsStudio(page, testBaseURL);
  await page.goto(STUDIO_ORIGIN + '/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('first-run-card-door').click();
  for (const pickup of [true, false]) {
    if (!pickup) await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('card-playback-home')).toBeVisible({ timeout: 12000 });
    await page.getByRole('button', { name: 'Card settings', exact: true }).click();
    await expect(page.getByTestId('fact-card-name-value')).toHaveText('Boron');
    await expect(page.locator('.ct-tab[data-card="' + cardId + '"] .ct-name')).toHaveText('Boron');
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('aria-label', /^Control of Boron/);
    await expect(page.getByTestId('find-card-where')).toHaveText(pickup
      ? 'This card is connected on Wi-Fi. The same card also answered on the USB cable.'
      : 'This card is connected on Wi-Fi. No USB check for this connection.');
    expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual(pickup
      ? { chooser: 1, opens: 1, closes: 1, commands: ['hello'] }
      : { chooser: 0, opens: 0, closes: 0, commands: [] });
  }
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});

for (const [entry, verified] of [
  ['Card', 'same boot'], ['Card', 'restarted'], ['Card', 'different card'], ['Welcome', 'same boot'],
] as const) {
  test('late Wi-Fi after USB discovery can be checked without reopening the cable: ' + entry + ', ' + verified, async ({ page }, info) => {
    const card = await installCable(page, false);
    await installHttpsStudio(page, testBaseURL);
    await allowLocalNetwork(page);
    let online = false;
    let delayedReads = 0;
    await page.route('http://' + host + '/api/status*', async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (!online) {
        delayedReads++;
        return route.abort('connectionrefused');
      }
      if (verified === 'different card') {
        const status = card.handleBridge('status', {}).response as any;
        return route.fulfill({ json: { ...status, cardId: 'lw-998877665544' }, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      await route.fallback();
    });
    if (entry === 'Welcome') {
      await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
      await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('front-door-studio').click();
    } else {
      await page.goto(STUDIO_ORIGIN + '/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
    }
    await page.getByTestId('first-run-card-door').click();
    const retry = page.getByTestId('first-run-wifi-retry');
    await expect(retry).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('first-run-usb-problem')).toContainText(host);
    await page.screenshot({ path: info.outputPath('wifi-hint.png') });
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
    expect(delayedReads).toBeGreaterThanOrEqual(1);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    // No silent pairing. Try the exact station only on the user's press, even after a reload.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(retry).toBeVisible();
    if (verified === 'restarted') card.reboot();
    online = true;
    await retry.click();
    if (verified === 'same boot') {
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
      await expect(page.getByTestId('play-patterns')).toBeVisible();
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
    } else {
      await expect(page.getByTestId('first-run-usb-problem')).toContainText(verified === 'restarted' ? /restart|reboot/i : /different|another|changed|other card/i);
      await expect(page.getByTestId('play-patterns')).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    }
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 0, opens: 0, closes: 0, commands: [] });
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await page.screenshot({ path: info.outputPath('wifi-rechecked.png') });
    await finishHostedCheck(page, card);
  });
}

test('one USB hello can survive a lost first GET and a station taking three seconds to answer', async ({ page }) => {
  const card = await installCable(page, false);
  await installHttpsStudio(page, testBaseURL);
  await allowLocalNetwork(page);
  let count = 0;
  await page.route('http://' + host + '/api/status*', async route => {
    if (route.request().method() === 'GET') {
      if (++count === 1) return route.abort('connectionrefused');
      if (count === 2) await new Promise(resolve => setTimeout(resolve, 3000));
    }
    return route.fallback();
  });
  await page.goto(STUDIO_ORIGIN + '/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('first-run-card-door').click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
  await expect(page.getByTestId('first-run-usb-problem')).toHaveCount(0);
  expect(count).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});

// A browser can hold a local GET while the person reads its native question.
// Model that pause on this cable alone. Never use a real network or chooser.
for (const answer of ['Allow after five seconds', 'Allow before a slow post-restart read', 'Block', 'Stop looking', 'Escape'] as const) {
  test('first USB network permission: ' + answer, async ({ page }) => {
    const restarting = answer === 'Allow before a slow post-restart read';
    const card = restarting
      ? await installCable(page, false, 'before-restart', 'native-restart')
      : await installCable(page, false);
    const closes: number[] = [];
    if (restarting) {
      card.state.stationIp = host;
      await page.route('http://' + host + '/api/status*', async route => {
        if (route.request().method() === 'GET' && closes.length < 2) {
          closes.push(await page.evaluate(() => (window as any).__firstUsb.closes));
          if (closes.length === 2) await new Promise(resolve => setTimeout(resolve, 3000));
        }
        await route.fallback();
      });
    }
    await page.addInitScript(host => {
      (window as any).__lwFrontDoor = 'on';
      const permission = Object.assign(new EventTarget(), { state: 'prompt' });
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = descriptor => String(descriptor.name).startsWith('local-network')
        ? Promise.resolve(permission as PermissionStatus) : query(descriptor);
      const reads = (window as any).__networkQuestion = { started: 0, aborted: 0 };
      const original = window.fetch;
      window.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.hostname === host && url.pathname === '/api/status' && init?.redirect === 'error') {
          if (permission.state === 'prompt') {
            reads.started++;
            await new Promise<void>((resolve, reject) => {
              permission.addEventListener('change', () => resolve(), { once: true });
              init.signal?.addEventListener('abort', () => {
                reads.aborted++;
                reject(new DOMException('Aborted', 'AbortError'));
              }, { once: true });
            });
          }
          if (permission.state === 'denied') throw new TypeError('Failed to fetch');
        }
        return original.call(window, input, init);
      };
      (window as any).__answerQuestion = (state: string) => {
        permission.state = state;
        permission.dispatchEvent(new Event('change'));
      };
    }, host);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('front-door-studio').click();
    const find = page.getByTestId('first-run-card-door');
    await find.click();
    const count = () => page.evaluate(() => (window as any).__networkQuestion);
    await expect.poll(count).toEqual({ started: 1, aborted: 0 });
    if (answer === 'Allow after five seconds') {
      // Deliberately exceed both old 1.8s reads plus the retry gap.
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 5100)));
      expect(await count()).toEqual({ started: 1, aborted: 0 });
    }
    await expect(page.getByTestId('first-run-guide')).toContainText(/Allow.*network/i);
    if (answer === 'Stop looking') await page.getByRole('button', { name: answer }).click();
    if (answer === 'Escape') await find.press('Escape');
    await page.evaluate(state => (window as any).__answerQuestion(state), answer === 'Block' ? 'denied' : 'granted');
    if (answer === 'Allow after five seconds' || restarting) {
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
      if (restarting) {
        expect(closes).toEqual([1, 2]);
        expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
      }
    } else {
      if (answer === 'Block') {
        await expect(page.getByTestId('first-run-usb-problem')).toContainText(/site settings/i);
      } else {
        await expect.poll(count).toEqual({ started: 1, aborted: 1 });
        await expect(page.getByTestId('first-run-usb-problem')).toHaveCount(0);
      }
      await expect(find).toBeEnabled();
      expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    }
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual(restarting ? { chooser: 1, opens: 2, closes: 2, commands: ['hello', 'hello'] }
        : { chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
    await finishHostedCheck(page, card);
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

test('an incomplete USB reply on the welcome screen never offers a restart as if the cable were silent', async ({ page }, testInfo) => {
  const card = await installCable(page, true);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('front-door-studio').click();
  const find = page.getByTestId('first-run-card-door');
  await expect(find).toBeFocused();
  await page.evaluate(() => { (window as any).__replaceUsbHello = { buildNumber: null }; });
  await find.click();
  const problem = page.getByTestId('first-run-usb-problem');
  await expect(problem).toBeVisible({ timeout: 8000 });
  await page.screenshot({ path: testInfo.outputPath('welcome-incomplete.png') });
  await expect.soft(problem).toContainText(/repl(ied|y)|answered/i, { timeout: 1200 });
  await expect.soft(problem).not.toContainText(/No reply|silent|restart/i, { timeout: 1200 });
  await expect.soft(page.getByRole('button', { name: 'Inspect card over USB' })).toHaveCount(0, { timeout: 1200 });
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  const log = await page.evaluate(() => (window as any).__firstUsb);
  expect(log.opens).toBe(1);
  expect(log.closes).toBe(1);
  expect(log.commands.length).toBeGreaterThan(0);
  expect(log.commands.every((s: string) => s === 'hello')).toBe(true);
  await page.evaluate(() => { (window as any).__replaceUsbHello = null; });
  await find.click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
  await expect(problem).toHaveCount(0);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});

for (const problem of ['unavailable port', 'restarted card'] as const) {
  test('the welcome screen recovers from ' + (problem === 'unavailable port' ? 'an ' : 'a ') + problem + ' in place and opens playback', async ({ page }) => {
    const card = await installCable(page, true);
    await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('front-door-studio').click();
    const find = page.getByTestId('first-run-card-door');
    await expect(find).toBeFocused();
    const portLost = problem === 'unavailable port';
    await page.evaluate(lost => {
      if (lost) {
        const unavailable = {
          getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
          open: async () => { throw new DOMException('Not attached', 'NotFoundError'); },
        };
        (navigator as any).serial.getPorts = async () => [unavailable];
      } else {
        (window as any).__replaceUsbHello = { bootId: 'old-boot' };
      }
    }, portLost);
    await find.press('Enter');
    await expect(page.getByTestId('first-run-usb-problem')).toContainText(portLost ? /no longer available/ : /restarted/);
    await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
    await expect(find).toBeFocused();
    await expect(find).toHaveAccessibleName(portLost ? 'Choose USB port' : 'Find my card');
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    await page.evaluate(() => { (window as any).__replaceUsbHello = null; });
    await find.press('Enter');
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    await expect(page.getByTestId('play-patterns')).toBeVisible();
    await expect(page.getByTestId('first-run-usb-problem')).toHaveCount(0);
    const count = portLost ? 1 : 2;
    expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({
      chooser: portLost ? 1 : 0, opens: count, closes: count, commands: Array(count).fill('hello'),
    });
    expect(card.requests.filter(r => r.method !== 'GET' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

test('a new card can switch to the COM socket after the remembered port will not open', async ({ page }) => {
  const card = await installCable(page, true);
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  const find = page.getByRole('button', { name: 'Find connected card' });
  await expect(find).toBeEnabled();
  await expect(page.locator('.install-card-check')).toContainText('plug the data cable into COM only');
  await page.evaluate(() => {
    const serial = (navigator as any).serial;
    const busy = {
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async () => {
        (window as any).__busyOpens = ((window as any).__busyOpens || 0) + 1;
        throw new DOMException('Port failed to open', 'NetworkError');
      },
    };
    serial.getPorts = async () => [busy];
  });
  await find.click();
  await expect(page.getByText(/Studio could not open this USB card/).first()).toBeVisible();
  await find.click();
  await expect.poll(() => page.evaluate(() => (window as any).__firstUsb)).toEqual({
    chooser: 1, opens: 1, closes: 1, commands: ['hello'],
  });
  expect(await page.evaluate(() => (window as any).__busyOpens)).toBe(1);
  expect(await page.evaluate(() => (window as any).__activeChoice)).toBe(true);
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  await finishHostedCheck(page, card);
});

for (const matches of [true, false]) {
  test('manual Find on an addressless pairing ' + (matches
    ? 'reconnects over the approved cable without resetting a running card'
    : 'leaves a different running card and the saved pair alone'), async ({ page }) => {
    const paired = matches ? cardId : 'lw-aabbccddeeff';
    const card = await installCable(page, false);
    await page.addInitScript(id => {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, exactWritesRequired: true }));
    }, paired);
    await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Find connected card' }).click();
    const log = () => page.evaluate(() => (window as any).__firstUsb);
    await expect.poll(log, { timeout: 5000 }).toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
    if (matches) {
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
      await expect(page.getByTestId('preserving-update-panel')).toBeVisible();
    } else {
      await expect(page.getByText(/Studio was using a different one/).first()).toBeVisible();
      expect(card.requests).toEqual([]);
    }
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}'));
    expect(saved.id).toBe(paired);
    expect(saved.address || '').toBe(matches ? host : '');
    await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    expect(await log()).toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
    await finishHostedCheck(page, card);
  });
}

const rememberedId = 'lw-aabbccddeeff';

async function openingWithOldAddress(page: Page, { waitForWifi, sameCard = false }: {
  waitForWifi?: Promise<void>, sameCard?: boolean,
} = {}) {
  const card = await installCable(page, false);
  const pairedId = waitForWifi || sameCard ? cardId : rememberedId;
  if (waitForWifi) {
    await page.route('http://' + host + '/api/status*', async route => {
      await waitForWifi;
      return route.fallback();
    });
  }
  await page.addInitScript(({ id, address }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, pickerSelectionId: 'original', exactWritesRequired: true,
    }));
    localStorage.setItem('lw_chip_card_host', address);
  }, { id: pairedId, address: waitForWifi ? host : 'lightweaver.local' });
  await page.goto('/#screen=card&section=install', { waitUntil: 'domcontentloaded' });
  const checking = page.getByTestId('install-checking-card');
  await expect(checking).toContainText(pairedId);
  const cable = checking.getByRole('button', { name: 'Check via USB' });
  await expect(cable).toBeEnabled({ timeout: 2500 });
  await expect(checking).toContainText('COM only');
  await expect(page.getByRole('button', { name: 'Factory reset and reinstall' })).toHaveCount(0);
  return { card, cable };
}

test('a slow saved address reaches the same card at its new address in one port choice', async ({ page }) => {
  const { card, cable } = await openingWithOldAddress(page, { sameCard: true });
  await cable.click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 8000 });
  await expect(page.getByTestId('install-checking-card')).toHaveCount(0);
  await expect(page.getByTestId('usb-other-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}')))
    .toMatchObject({ id: cardId, address: host });
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  expect(card.requests.filter(r => r.method !== 'GET' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});

test('a slow saved address allows immediate USB choice and dismissal without changing the pairing', async ({ page }) => {
  const { card, cable } = await openingWithOldAddress(page);
  await page.evaluate(() => {
    const serial = (navigator as any).serial;
    const choose = serial.requestPort;
    serial.requestPort = async () => {
      serial.requestPort = choose;
      throw new DOMException('Cancelled', 'NotFoundError');
    };
  });
  await cable.click();
  await expect(cable).toBeEnabled();
  await expectOriginalPairing(page);
  expect(await page.evaluate(() => (window as any).__firstUsb.opens)).toBe(0);
  if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: test.info().outputPath('saved-address.png') });
  await cable.click();
  const offer = page.getByTestId('usb-other-card');
  await expect(offer).toContainText('Matrix piece', { timeout: 8000 });
  await expect(offer).not.toContainText(/lw-/);
  await expect(offer.getByRole('alert')).toContainText('The card on the cable is Tantalum');
  await expect(offer).toContainText('Project on this card');
  const idButton = offer.getByRole('button', { name: 'Card ID' });
  await expect(idButton).toHaveAttribute('aria-expanded', 'false');
  await idButton.click();
  await expect(offer).toContainText(cardId);
  await idButton.click();
  await expect(offer).not.toContainText(/lw-/);
  await expect(page.getByTestId('install-checking-card')).toHaveCount(0);
  await expect(page.getByTestId('install-remembered-card-unreachable')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
  await expectOriginalPairing(page);
  expect(await page.evaluate(() => (window as any).__activeChoice)).toBe(true);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  await finishHostedCheck(page, card);
});

test('a slow saved address discards the USB choice when the selected card changes during release verification', async ({ page }) => {
  let unblock!: () => void;
  const hold = new Promise<void>(resolve => { unblock = resolve; });
  let requested = false;
  await page.route('**/*-factory.bin', async route => {
    requested = true;
    await hold;
    return route.fallback();
  });
  const { card, cable } = await openingWithOldAddress(page);
  try {
    expect(requested).toBe(false);
    await cable.click();
    await expect.poll(() => requested, { timeout: 5000 }).toBe(true);
    expect(await page.evaluate(() => (window as any).__firstUsb.opens)).toBe(0);
    await page.evaluate(() => {
      const before = JSON.parse(localStorage.getItem('lw_card_identity_v1')!);
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ ...before, pickerSelectionId: 'different' }));
    });
  } finally { unblock(); }
  await expect(page.getByTestId('usb-hello-result')).toContainText('connection changed', { timeout: 6500 });
  await expect(page.getByRole('button', { name: 'Choose USB port' })).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 1, opens: 0, closes: 0, commands: [] });
  await finishHostedCheck(page, card);
});

for (const end of ['Wi-Fi reconnects', 'the worker leaves the installer']) {
  test('a slow saved address ignores a late USB choice after ' + end, async ({ page }) => {
    let answer!: () => void;
    const waiting = new Promise<void>(resolve => { answer = resolve; });
    const reconnect = end === 'Wi-Fi reconnects';
    const { card, cable } = await openingWithOldAddress(page, { waitForWifi: reconnect ? waiting : undefined });
    try {
      await page.evaluate(() => {
        const serial = (navigator as any).serial;
        const choose = serial.requestPort;
        serial.requestPort = async () => {
          const port = await choose();
          return new Promise(resolve => { (window as any).__finishUsbChoice = () => resolve(port); });
        };
      });
      await cable.click();
      await page.waitForFunction(() => Boolean((window as any).__finishUsbChoice));
      if (reconnect) {
        answer();
        await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 10000 });
        await expect(page.getByTestId('preserving-update-panel')).toBeVisible();
      } else {
        await page.getByRole('button', { name: 'Back to Card', exact: true }).click();
        await expect(page.getByTestId('install-checking-card')).toHaveCount(0);
      }
      await page.evaluate(() => (window as any).__finishUsbChoice());
      await expect(page.getByTestId('install-checking-card')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
      expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 1, opens: 0, closes: 0, commands: [] });
      expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    } finally { answer(); }
    await finishHostedCheck(page, card);
  });
}

test('a slow saved address reconnecting during a silent USB hello prevents a bootloader reset', async ({ page }) => {
  let answer!: () => void;
  const waiting = new Promise<void>(resolve => { answer = resolve; });
  const { card, cable } = await openingWithOldAddress(page, { waitForWifi: waiting });
  try {
    await page.evaluate(() => {
      const w = window as any;
      w.__silentFirstCable = true;
      w.__romCalls = 0;
      w.__LW_CONNECT_ESP_FOR_TEST__ = async () => {
        w.__romCalls++;
        throw new Error('Unexpected reset after Wi-Fi reconnected');
      };
    });
    await cable.click();
    await page.waitForFunction(() => (window as any).__firstUsb.commands[0] === 'hello');
    answer();
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    await expect.poll(() => page.evaluate(() => (window as any).__firstUsb.closes)).toBe(1);
    await expect(page.getByTestId('preserving-update-panel')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__romCalls)).toBe(0);
    expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  } finally { answer(); }
  await finishHostedCheck(page, card);
});

for (const timing of ['during the chooser', 'after the USB reply']) {
  test('a slow saved address failing ' + timing + ' keeps one explicit port choice for a different card', async ({ page }) => {
    const { card, cable } = await openingWithOldAddress(page);
    await page.evaluate(async timing => {
      const { getSharedCardLink } = await import('/src/lib/cardLink.js');
      const link = getSharedCardLink();
      link.dispatch({ type: 'connecting', via: 'direct', host: 'lightweaver.local' });
      const fail = () => link.dispatch({ type: 'direct-status', transport: 'direct',
        connected: false, reason: 'no-answer', host: 'lightweaver.local' });
      if (timing === 'during the chooser') {
        const serial = (navigator as any).serial;
        const choose = serial.requestPort;
        serial.requestPort = async () => { const port = await choose(); fail(); return port; };
      } else (window as any).__endSavedSearch = fail;
    }, timing);
    await cable.click();
    const offer = page.getByTestId('usb-other-card');
    await expect(offer).toContainText('Matrix piece', { timeout: 6000 });
    if (timing === 'after the USB reply') await page.evaluate(() => (window as any).__endSavedSearch());
    await expectOriginalPairing(page);
    const use = offer.getByRole('button', { name: 'Use Tantalum' });
    await expect(use).toBeEnabled({ timeout: 2000 });
    await use.click();
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 5000 });
    expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 1, opens: 2, closes: 2, commands: ['hello', 'hello'] });
    expect(card.requests.filter(r => r.method !== 'GET' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

test('a slow saved address never opens the USB selection if release verification fails', async ({ page }) => {
  await page.route('**/*-factory.bin', route => route.abort());
  const { card, cable } = await openingWithOldAddress(page);
  await cable.click();
  await expect(page.getByRole('button', { name: 'Retry official firmware' })).toBeVisible({ timeout: 6000 });
  await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
  await page.unroute('**/*-factory.bin');
  await page.getByRole('button', { name: 'Retry official firmware' }).click();
  await expect(page.getByRole('button', { name: 'Find connected card' })).toBeEnabled();
  await expectOriginalPairing(page);
  expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 1, opens: 0, closes: 0, commands: [] });
  await finishHostedCheck(page, card);
});

async function mismatchedCable(page: Page, surface: 'installer' | 'connect' = 'installer', granted = true) {
  const card = await installCable(page, granted);
  await page.addInitScript(id => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, pickerSelectionId: 'original', exactWritesRequired: true,
    }));
  }, rememberedId);
  await page.goto(surface === 'installer' ? '/#screen=flash&mode=install' : '/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  if (surface === 'installer') {
    await page.getByRole('button', { name: 'Find connected card' }).click();
  } else {
    await openCardFromBar(page);
    if (!granted) await page.getByRole('button', { name: 'Find this card over USB' }).click();
  }
  const offer = page.getByTestId('usb-other-card');
  await expect(offer).not.toContainText(/lw-/);
  await expect(page.getByText(/Join Lightweaver-EEFF/i)).toHaveCount(0);
  await expect(offer).toContainText('Matrix piece');
  await expect(offer).toContainText('Project on this card');
  const use = offer.getByRole('button', { name: 'Use Tantalum' });
  await expect(use).toBeEnabled();
  expect(card.requests).toEqual([]);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: granted ? 0 : 1, opens: 1, closes: 1, commands: ['hello'] });
  return { card, use };
}

async function expectOriginalPairing(page: Page) {
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}'));
  expect(saved).toMatchObject({ id: rememberedId, pickerSelectionId: 'original' });
  expect(saved.address || '').toBe('');
}

test('an incomplete USB reply in Connect keeps the earlier pairing without a second port open', async ({ page }, testInfo) => {
  const card = await installCable(page, false);
  await page.addInitScript(id => {
    (window as any).__replaceUsbHello = { buildNumber: null };
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, pickerSelectionId: 'original', exactWritesRequired: true,
    }));
  }, rememberedId);
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await openCardFromBar(page);
  await page.getByRole('button', { name: 'Find this card over USB' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect.soft(dialog).toContainText(/replied|answered|USB reply/i, { timeout: 7200 });
  await page.screenshot({ path: testInfo.outputPath('connect-incomplete.png') });
  await expect(dialog).not.toContainText(/no exact installed-card record|No reply|silent/i);
  await expect(page.getByTestId('usb-other-card')).toHaveCount(0);
  await expectOriginalPairing(page);
  const log = await page.evaluate(() => (window as any).__firstUsb);
  expect(log.opens).toBe(1);
  expect(log.closes).toBe(1);
  expect(log.commands.length).toBeGreaterThan(0);
  expect(log.commands.every((s: string) => s === 'hello')).toBe(true);
  expect(card.requests).toEqual([]);
  await page.evaluate(() => { (window as any).__replaceUsbHello = null; });
  await page.getByRole('button', { name: 'Choose another USB port' }).click();
  await expect(page.getByTestId('usb-other-card')).toContainText('Matrix piece');
  await expect(dialog).not.toContainText(/cannot confirm|cannot verify|could not verify|incomplete reply/i);
  await page.getByRole('button', { name: 'Keep paired card' }).click();
  await expectOriginalPairing(page);
  expect(await page.evaluate(() => (window as any).__firstUsb)).toMatchObject({ opens: 2, closes: 2 });
  expect(card.requests).toEqual([]);
  await finishHostedCheck(page, card);
});

test('another USB card can be declined after choosing a port with no saved permission', async ({ page }) => {
  const { card } = await mismatchedCable(page, 'connect', false);
  await page.getByRole('button', { name: 'Keep paired card' }).click();
  await expect(page.getByTestId('usb-other-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find this card over USB' })).toBeEnabled();
  await expectOriginalPairing(page);
  expect(card.requests).toEqual([]);
  expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  await finishHostedCheck(page, card);
});

test('closing Connect during the second USB open discards the offer and releases the port', async ({ page }) => {
  const { card, use } = await mismatchedCable(page, 'connect');
  await page.evaluate(() => { (window as any).__holdSwitchOpen = true; });
  await use.click();
  await expect.poll(() => page.evaluate(() => typeof (window as any).__finishSetupOpen)).toBe('function');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('usb-other-card')).toHaveCount(0);
  await page.evaluate(() => (window as any).__finishSetupOpen());
  await expect.poll(() => page.evaluate(() => (window as any).__firstUsb)).toEqual({
    chooser: 0, opens: 2, closes: 2, commands: ['hello'],
  });
  await expectOriginalPairing(page);
  expect(card.requests).toEqual([]);
  await finishHostedCheck(page, card);
});

for (const change of ['project removed', 'boot changed', 'recovery pending', 'project changed on Wi-Fi', 'recovery during Wi-Fi'] as const) {
  test('a USB controls choice stops with the original pairing intact if ' + change, async ({ page }) => {
    const { card, use } = await mismatchedCable(page);
    const startRecovery = (id: string) => page.evaluate(id => {
      localStorage.setItem('lw_usb_firmware_recovery_v1:' + id + ':pending', '{}');
    }, id);
    if (change === 'recovery pending') await startRecovery(rememberedId);
    if (change === 'boot changed' || change === 'project removed') {
      await page.evaluate(override => { (window as any).__replaceUsbHello = override; },
        change === 'boot changed' ? { bootId: 'different-boot' } : { hasProject: false });
    }
    if (change.includes('Wi-Fi')) {
      await page.route('http://' + host + '/api/status*', async route => {
        if (change === 'project changed on Wi-Fi') card.state.projectRevision++;
        else await startRecovery(cardId);
        await route.fallback();
      }, { times: 1 });
    }
    await use.click();
    await expect(page.getByTestId('usb-hello-result')).toContainText(/changed|finish|check the connection/i, { timeout: 6000 });
    await expectOriginalPairing(page);
    const count = change === 'recovery pending' ? 1 : 2;
    expect(await page.evaluate(() => (window as any).__firstUsb)).toEqual({
      chooser: 0, opens: count, closes: count, commands: Array(count).fill('hello'),
    });
    expect(card.requests.map(r => r.method + ' ' + r.path)).toEqual(change.includes('Wi-Fi') ? ['GET /api/status'] : []);
    await finishHostedCheck(page, card);
  });
}

for (const surface of ['installer', 'connect'] as const) {
  test('another USB card can be selected explicitly after a fresh identity check in ' + surface, async ({ page }) => {
    const { card, use } = await mismatchedCable(page, surface);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}'));
    expect(await saved()).toMatchObject({ id: rememberedId, pickerSelectionId: 'original' });
    await use.click();
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
    expect(await saved()).toMatchObject({ id: cardId, address: host, exactWritesRequired: true });
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 0, opens: 2, closes: 2, commands: ['hello', 'hello'] });
    expect(card.requests.filter(r => r.method !== 'GET' && r.path !== '/api/owner/capability')).toEqual([]);
    expect(card.requests.filter(r => /project.*(backup|source)|pattern.*play/.test(r.path))).toEqual([]);
    await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
    await finishHostedCheck(page, card);
  });
}

test('manual Find after Disconnect resumes only the verified pairing', async ({ page }) => {
  const card = await installCable(page, false);
  await page.addInitScript(id => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, exactWritesRequired: true }));
    sessionStorage.setItem('lw_card_link_user_disconnected', '1');
  }, cardId);
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  const find = page.getByRole('button', { name: 'Find connected card' });
  await expect(find).toBeEnabled();
  expect(card.requests).toEqual([]);
  await find.click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
  const state = await page.evaluate(() => ({
    saved: JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}'),
    hold: sessionStorage.getItem('lw_card_link_user_disconnected'),
    usb: (window as any).__firstUsb,
  }));
  expect(state.saved).toMatchObject({ id: cardId, address: host, exactWritesRequired: true });
  expect(state.hold).toBeNull();
  expect(state.usb).toEqual({ chooser: 1, opens: 1, closes: 1, commands: ['hello'] });
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});

for (const retry of [false, true]) {
  test('manual Find stops if the same card was selected anew during the ' + (retry ? 'retry' : 'first') + ' chooser', async ({ page }) => {
    const card = await installCable(page, false);
    await page.addInitScript(id => {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, exactWritesRequired: true }));
    }, cardId);
    await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
    const find = page.getByRole('button', { name: 'Find connected card' });
    await expect(find).toBeEnabled();
    if (retry) {
      await page.evaluate(() => {
        (navigator as any).serial.getPorts = async () => [{
          getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
          open: async () => { throw new DOMException('Port failed to open', 'NetworkError'); },
        }];
      });
      await find.click();
      await expect(page.getByText(/Studio could not open this USB card/).first()).toBeVisible();
    }
    await page.evaluate(() => {
      const serial = (navigator as any).serial;
      const choose = serial.requestPort;
      serial.requestPort = async () => {
        const port = await choose();
        const saved = JSON.parse(localStorage.getItem('lw_card_identity_v1')!);
        localStorage.setItem('lw_card_identity_v1', JSON.stringify({ ...saved, pickerSelectionId: 'newer' }));
        return port;
      };
    });
    await find.click();
    await expect(page.getByText(/selected card changed while choosing USB/i).first()).toBeVisible();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1')!));
    expect(saved).toMatchObject({ id: cardId, pickerSelectionId: 'newer' });
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 1, opens: 0, closes: 0, commands: [] });
    expect(card.requests).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

test('leaving Find before Windows finishes listing ports cancels the pending chooser', async ({ page }) => {
  const card = await installCable(page, false);
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  const find = page.getByRole('button', { name: 'Find connected card' });
  await expect(find).toBeEnabled();
  await page.evaluate(() => {
    (navigator as any).serial.getPorts = () => new Promise(resolve => {
      (window as any).__releaseFind = () => resolve([]);
    });
  });
  await find.click();
  await page.waitForFunction(() => Boolean((window as any).__releaseFind));
  await page.evaluate(() => { location.hash = 'screen=card&section=setup'; });
  await expect(page.getByTestId('first-run-card-door')).toBeVisible();
  await page.evaluate(() => (window as any).__releaseFind());
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 0, closes: 0, commands: [] });
  await finishHostedCheck(page, card);
});

for (const end of ['Stop looking', 'Escape', 'chooser dismissed', 'before installer'] as const) {
  test('a cancelled second USB selection cannot revive a previous inspection, ' + end, async ({ page }) => {
    const card = await installCable(page, false);
    await page.addInitScript(() => {
      (window as any).__lwFrontDoor = 'on';
      (window as any).__silentFirstCable = true;
    });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open the Studio' }).click();
    await page.evaluate(() => {
      const usb = (navigator as any).serial;
      const choose = usb.requestPort;
      usb.requestPort = async () => { usb.first = await choose(); return usb.first; };
    });
    const intro = page.getByTestId('first-run-guide');
    await intro.getByRole('button', { name: 'Find my card' }).click();
    const inspect = intro.getByRole('button', { name: 'Inspect card over USB' });
    await expect(inspect).toBeVisible();
    await page.evaluate(end => {
      const usb = (navigator as any).serial;
      usb.otherOpens = 0;
      const other = { getInfo: usb.first.getInfo, open: async () => {
        usb.otherOpens++;
        await new Promise<void>(resolve => { usb.resumeOpen = resolve; });
        throw new DOMException('Second cable unplugged', 'NetworkError');
      } };
      usb.requestPort = async () => {
        usb.reselected = true;
        if (end === 'chooser dismissed') throw new DOMException('Dismissed', 'NotFoundError');
        return other;
      };
      usb.getPorts = async () => [end === 'Escape' || end === 'before installer' ? other : usb.first];
      if (end === 'before installer') {
        // A second input after the click but before React mounts the installer.
        window.addEventListener('click', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })), { once: true });
      }
    }, end);
    if (end === 'before installer') await inspect.click();
    else {
      await intro.getByRole('button', { name: 'Choose USB port' }).click();
      await page.waitForFunction(() => (navigator as any).serial.reselected);
      if (end !== 'chooser dismissed') {
        await page.waitForFunction(() => (navigator as any).serial.resumeOpen);
        if (end === 'Escape') await page.keyboard.press('Escape');
        else await intro.getByRole('button', { name: 'Stop looking' }).click();
        await page.evaluate(() => (navigator as any).serial.resumeOpen());
      }
      await expect(intro.getByRole('button', { name: 'Choose USB port' })).toBeEnabled();
      await expect(inspect).toHaveCount(0);
      await expect(intro.getByTestId('first-run-usb-problem')).toHaveCount(0);
      if (end === 'Escape') await openCardFromBar(page);
      else await intro.getByRole('button', { name: 'Wi-Fi or firmware' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Inspect card over USB' }).click();
    }
    await expect(page).toHaveURL(/#screen=flash&mode=install$/);
    await expect(page.getByRole('button', { name: 'Choose USB port', exact: true })).toBeEnabled({ timeout: 4000 });
    await expect(page.getByTestId('usb-hello-result')).toContainText('same USB port');
    expect(await page.evaluate(() => (window as any).__firstUsb.opens)).toBe(1);
    expect(await page.evaluate(() => (navigator as any).serial.otherOpens)).toBe(['Escape', 'Stop looking'].includes(end) ? 1 : 0);
    expect(card.requests).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

for (const change of ['same', 'replaced', 'missing', 'two ports', 'already granted replaced', 'via Wi-Fi or firmware', 'via status bar'] as const) {
  test('the first USB selection stays bound until Inspect, ' + change, async ({ page }) => {
    const granted = change === 'already granted replaced';
    const card = await installCable(page, granted);
    await page.addInitScript(() => {
      (window as any).__lwFrontDoor = 'on';
      (window as any).__silentFirstCable = true;
    });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open the Studio' }).click();
    await page.evaluate(async () => {
      const usb = (navigator as any).serial;
      const choose = usb.requestPort;
      const [existing] = await usb.getPorts();
      usb.selected = existing;
      usb.requestPort = async () => { usb.selected = await choose(); return usb.selected; };
    });
    const log = () => page.evaluate(() => (window as any).__firstUsb);
    const find = page.getByRole('button', { name: 'Find my card' });
    if (change === 'same') {
      await find.focus();
      await page.keyboard.down('Enter');
    } else await find.click();
    const intro = page.getByTestId('first-run-guide');
    const inspect = intro.getByRole('button', { name: 'Inspect card over USB' });
    await expect(inspect).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(intro.getByTestId('first-run-usb-problem')).toContainText('New cards');
    await expect(intro.getByRole('button', { name: 'Choose USB port' })).toBeEnabled();
    await expect(intro.locator('button.primary')).toHaveCount(1);
    await expect(inspect).toHaveClass(/primary/);
    if (change === 'same') {
      await expect(intro.getByTestId('first-run-usb-problem')).toBeFocused();
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await page.keyboard.press('Tab');
      await expect(inspect).toBeFocused();
    }
    const first = await log();
    expect(first.opens).toBe(1);
    expect(first.closes).toBe(1);
    expect(first.chooser).toBe(granted ? 0 : 1);
    await page.evaluate(change => {
      const usb = (navigator as any).serial;
      const port = usb.selected;
      const other = { ...port, open: async () => {
        usb.otherOpens++;
        throw new DOMException('Different USB fixture', 'NetworkError');
      } };
      usb.otherOpens = 0;
      usb.getPorts = async () => change === 'same' ? [port] : change === 'two ports' ? [port, other]
        : change === 'missing' ? [] : [other];
    }, change);
    if (change === 'via Wi-Fi or firmware' || change === 'via status bar') {
      if (change === 'via status bar') await openCardFromBar(page);
      else await intro.getByRole('button', { name: 'Wi-Fi or firmware' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Inspect card over USB' }).click();
    } else if (change === 'same') await inspect.press('Enter');
    else await inspect.click();
    await expect(page).toHaveURL(/#screen=flash&mode=install$/);
    if (change !== 'same') {
      const choose = page.getByRole('button', { name: 'Choose USB port', exact: true });
      await expect(choose).toBeEnabled({ timeout: 6500 });
      await expect(page.getByTestId('usb-hello-result')).toContainText('same USB port');
      expect(await log()).toEqual(first);
      expect(await page.evaluate(() => (navigator as any).serial.otherOpens)).toBe(0);
      await expect(page.getByRole('button', { name: 'Factory reset and reinstall' })).toBeHidden();
      await expect(page.getByTestId('usb-wifi-ssid')).toBeHidden();
      const recovery = page.locator('summary').filter({ hasText: 'Other recovery options' });
      await recovery.press('Enter');
      await expect(page.getByRole('button', { name: 'Factory reset and reinstall' })).toBeVisible();
      await recovery.press('Enter');
      expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
      await page.evaluate(() => {
        const usb = (navigator as any).serial;
        const choose = usb.requestPort;
        usb.requestPort = async () => {
          usb.requestPort = choose;
          usb.cancelled = true;
          throw new DOMException('No selection', 'NotFoundError');
        };
      });
      await choose.click();
      await page.waitForFunction(() => (navigator as any).serial.cancelled);
      await expect(choose).toBeEnabled();
      expect(await log()).toEqual(first);
      await choose.click();
    }
    await expect(page.getByTestId('preserving-update-panel')).toBeVisible({ timeout: 8500 });
    expect((await log()).opens).toBe(2);
    expect((await log()).chooser).toBe(first.chooser + (change === 'same' ? 0 : 1));
    expect(await page.evaluate(() => (navigator as any).serial.otherOpens)).toBe(0);
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

for (const scenario of ['same', 'changed', 'multiple', 'unapproved', 'leave', 'hide']) {
  test('Inspect over USB uses the explicit click after verification, ' + scenario, async ({ page }) => {
    const card = await firstStart(page, scenario !== 'unapproved');
    let checking = false;
    let release!: () => void;
    const held = new Promise<void>(done => { release = done; });
    await page.route(/\/firmware\/.*factory\.bin(?:\?|$)/, async route => {
      checking = true;
      await held;
      return route.continue();
    });
    const log = () => page.evaluate(() => (window as any).__firstUsb);
    const none = { chooser: 0, opens: 0, closes: 0, commands: [] };
    await openCardFromBar(page);
    const inspect = page.getByRole('button', { name: 'Inspect card over USB' });
    try {
      await inspect.click();
      await expect(page).toHaveURL(/#screen=flash&mode=install$/);
      await expect.poll(() => checking).toBe(true);
      expect(await log()).toEqual(none);
      if (scenario === 'changed' || scenario === 'multiple') await page.evaluate(async multiple => {
        const serial = (navigator as any).serial;
        const [port] = await serial.getPorts();
        const replacement = { ...port };
        serial.getPorts = async () => multiple ? [port, replacement] : [replacement];
      }, scenario === 'multiple');
      if (scenario === 'hide') await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      if (scenario === 'leave') {
        await page.evaluate(() => { location.hash = 'screen=card&section=setup'; });
        await expect(page.getByTestId('first-run-card-door')).toBeVisible();
      }
    } finally { release(); }
    if (scenario === 'same') {
      await expect.poll(log, { timeout: 5000 }).toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
      await expect(page.getByTestId('preserving-update-panel')).toBeVisible();
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
    } else {
      if (scenario === 'leave') await page.evaluate(() => { location.hash = 'screen=flash&mode=install'; });
      await expect(page.getByRole('button', { name: 'Find connected card' })).toBeEnabled();
      await page.waitForTimeout(400);
      expect(await log()).toEqual(none);
    }
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

test('one lost status reply after the USB hello needs neither another click nor another port open', async ({ page }) => {
  const card = await firstStart(page, true);
  let reads = 0;
  await page.route(`http://${host}/api/status*`, route => {
    if (++reads === 1) return route.abort('connectionreset');
    return route.fallback();
  });
  await page.getByTestId('first-run-card-door').click();
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i);
  expect(reads).toBeGreaterThanOrEqual(2);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
  expect(card.state.bootId).toBe('boot-matrix-1');
  await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toHaveCount(0);
});

for (const fault of ['setup-open', 'setup-hello', 'setup-ready'] as const) {
  test('the first USB Wi-Fi handoff releases its port on leaving during ' + fault, async ({ page }) => {
    await installCable(page, true, 'boot-matrix-1', fault);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('first-run-card-door').click();
    await expect(page).toHaveURL(/#screen=flash&mode=install/);
    await page.waitForFunction(() => (window as any).__firstUsb.opens === 2);
    if (fault === 'setup-ready') await expect(page.getByTestId('usb-wifi-ssid')).toBeVisible();
    if (fault === 'setup-hello') await page.waitForFunction(() => (window as any).__firstUsb.commands.length === 2);
    const registry = () => page.evaluate(() => localStorage.getItem('lw_card_commissioning_registry_v2'));
    const before = await registry();
    await page.evaluate(() => { location.hash = 'screen=layout'; });
    await expect(page.locator('.la:not(.la--header)').first()).toBeVisible();
    if (fault === 'setup-open') await page.evaluate(() => (window as any).__finishSetupOpen());
    await expect.poll(() => page.evaluate(() => (window as any).__firstUsb.closes), { timeout: 2000 }).toBe(2);
    const { chooser, commands } = await page.evaluate(() => (window as any).__firstUsb);
    expect(chooser).toBe(0);
    expect(commands).toEqual(fault === 'setup-open' ? ['hello'] : ['hello', 'hello']);
    expect(await registry()).toBe(before);
  });
}

for (const changedAgain of [false, true]) test('the first native cable check ' + (changedAgain
  ? 'refuses a second restart after the port closes'
  : 'matches the new Wi-Fi boot to a fresh read of the same port'), async ({ page }, info) => {
  const card = await installCable(page, false, 'before-restart', 'native-restart');
  card.state.stationIp = host;
  const checks: number[] = [];
  await page.route('http://' + host + '/api/status*', async route => {
    // Only the two handshake reads correspond to USB closes. Later status
    // polls can outlive the page when finishHostedCheck navigates away.
    if (route.request().method() === 'GET' && checks.length < 2) {
      checks.push(await page.evaluate(() => (window as any).__firstUsb.closes));
      if (changedAgain && checks.length === 2) card.state.bootId = 'after-second-close';
    }
    await route.fallback();
  });
  await allowLocalNetwork(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('front-door-studio').click();
  await page.getByTestId('first-run-card-door').click();
  if (changedAgain) {
    await expect(page.getByText(/restarted again after the USB check/)).toBeVisible({ timeout: 12_000 });
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(card.requests.every(r => r.method === 'GET')).toBe(true);
    const history = await page.evaluate(() => sessionStorage.getItem('lw_card_action_trail_v1'));
    const { frozen } = JSON.parse(history || '{}');
    expect(frozen?.at(-1)).toMatchObject({ kind: 'usb', step: 'blocked', code: 'restarted-again' });
    const action = frozen.filter((event: { click: number }) => event.click === frozen.at(-1).click);
    expect(action.map((event: { step: string }) => event.step)).toEqual([
      'start', 'port', 'identity', 'wifi', 'startup', 'return', 'verify', 'blocked',
    ]);
    for (const value of [cardId, host, 'before-restart', 'after-second-close']) expect(history).not.toContain(value);
  } else {
    await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 12_000 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  }
  expect(checks.slice(0, 2)).toEqual([1, 2]);
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 1, opens: 2, closes: 2, commands: ['hello', 'hello'] });
  await page.screenshot({ path: info.outputPath(changedAgain ? 'second-restart.png' : 'confirmed-boot.png') });
  await finishHostedCheck(page, card);
});

// A worker can reach the installer from Wi-Fi or firmware without pairing.
// Use a real timer for a slow second reply on that path, independent of the
// guided first-start path above. The simulator never contacts a physical card.
for (const answer of ['slow second read', 'HTTP refusal', 'malformed status'] as const) {
  test('manual USB inspection keeps the firmware result with ' + answer, async ({ page }) => {
    const card = await installCable(page, true);
    await installHttpsStudio(page, testBaseURL);
    await allowLocalNetwork(page);
    let reads = 0;
    await page.route('http://' + host + '/api/status*', async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      ++reads;
      if (answer !== 'slow second read') {
        return route.fulfill({
          status: answer === 'HTTP refusal' ? 503 : 200,
          headers: { 'Access-Control-Allow-Origin': '*' },
          contentType: 'application/json', body: '{',
        });
      }
      if (reads === 1) return route.abort('connectionreset');
      if (reads === 2) await new Promise(resolve => setTimeout(resolve, 3000));
      return route.fallback();
    });
    await page.goto(STUDIO_ORIGIN + '/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => { (window as any).__replaceUsbHello = { usbWifiChange: true }; });
    await page.getByRole('button', { name: 'Find connected card' }).click();
    if (answer === 'slow second read') {
      await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 10000 });
      expect(reads).toBeGreaterThanOrEqual(2);
      expect(JSON.parse((await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))) || '{}').id).toBe(cardId);
    } else {
      const hello = page.getByTestId('usb-hello-result');
      await expect(hello).toContainText(cardId);
      const receipt = page.getByTestId('install-update-plan').locator('strong').first();
      await expect.soft(receipt).toContainText(card.state.firmwareVersion, { timeout: 1200 });
      await expect.soft(receipt).toContainText('Build ' + card.state.buildNumber, { timeout: 1200 });
      await expect(hello).toContainText(answer === 'HTTP refusal' ? /HTTP error/ : /could not verify its card details/);
      await expect(page.getByRole('button', { name: 'Change Wi-Fi over USB' })).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
      expect(reads).toBe(1);
    }
    expect(await page.evaluate(() => (window as any).__firstUsb))
      .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await finishHostedCheck(page, card);
  });
}

test('a restart between USB and Wi-Fi cannot offer a network change for a stale boot', async ({ page }) => {
  const card = await installCable(page, true, 'previous-boot');
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { (window as any).__replaceUsbHello = { usbWifiChange: true }; });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('usb-hello-result')).toContainText(/restarted/);
  await expect(page.getByRole('button', { name: 'Change Wi-Fi over USB' })).toHaveCount(0, { timeout: 1500 });
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect(card.requests.map(r => r.method + ' ' + r.path)).toEqual(['GET /api/status']);
  await finishHostedCheck(page, card);
});

test('a restart between USB and Wi-Fi offers recovery without pairing a stale card', async ({ page }) => {
  await firstStart(page, true, 'previous-boot');
  await page.getByTestId('first-run-card-door').click();
  await expect(page.getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('The card restarted while connecting');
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

test('first Find releases native RTS before DTR and verifies the same boot after close', async ({ page }) => {
  const card = await installCable(page, true, 'boot-matrix-1', 'native-restart');
  card.state.stationIp = host;
  await allowLocalNetwork(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('front-door-studio').click();
  await page.evaluate(async () => {
    const [port] = await (navigator as any).serial.getPorts();
    const close = port.close;
    const log = (window as any).__nativeClose = { steps: [] as string[], reset: false };
    let rts = true, dtr = true;
    port.setSignals = async (signals: Record<string, boolean>) => {
      log.steps.push(JSON.stringify(signals) + ' after ' + (window as any).__firstUsb.commands.length);
      // A combined Windows request updates DTR first. Model the reset
      // if DTR drops with RTS high, including on an unprepared close.
      if (signals.dataTerminalReady === false) {
        if (rts) log.reset = true;
        dtr = false;
      }
      if (signals.requestToSend === false) {
        await new Promise(resolve => setTimeout(resolve, 15));
        rts = false;
      }
    };
    port.close = async () => {
      if (rts || dtr) log.reset = true;
      log.steps.push('close');
      await close();
    };
  });
  // Only the first read models the reset at close. Later status polls can
  // still be in flight when finishHostedCheck has unloaded the document.
  let sawStatus = false;
  await page.route('http://' + host + '/api/status*', async route => {
    if (!sawStatus && route.request().method() === 'GET') {
      sawStatus = true;
      const reset = await page.evaluate(() => {
        const log = (window as any).__nativeClose;
        log.steps.push('GET');
        return log.reset;
      });
      if (reset) card.state.bootId = 'reset-on-close';
    }
    return route.fallback();
  });
  await page.getByTestId('first-run-card-door').click();
  await expect.poll(() => page.evaluate(() => (window as any).__nativeClose.steps.includes('GET'))).toBe(true);
  const log = await page.evaluate(() => (window as any).__nativeClose);
  expect(log.steps.slice(0, 4)).toEqual(['{"requestToSend":false} after 1', '{"dataTerminalReady":false} after 1', 'close', 'GET']);
  expect(log.reset).toBe(false);
  await expect(page.getByTestId('card-link-status')).toHaveAttribute('aria-label', /· Connected/i, { timeout: 12_000 });
  expect(await page.evaluate(() => (window as any).__firstUsb))
    .toEqual({ chooser: 0, opens: 1, closes: 1, commands: ['hello'] });
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await finishHostedCheck(page, card);
});
