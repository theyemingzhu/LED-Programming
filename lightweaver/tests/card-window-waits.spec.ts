// A window that shows a card's own page never shows the browser's own error
// page first. It waits on Studio's dark page until the card answers.
import { expect, test, type Page } from '@playwright/test';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';

const HOST = '192.168.18.22';
const SHOTS = process.env.LW_FIND_SHOTS || '';

async function openFromStudio(page: Page, how: 'page' | 'bridge' | 'search' | 'setup') {
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(async ({ host, how }) => {
      const { openCardBridge, openLocalCardPage, startCardBridgeSearch } = await import('/src/lib/cardBridge.js' as string);
      const { canAskCardFirst } = await import('/src/lib/cardWaitPage.js' as string);
      while (!canAskCardFirst()) await new Promise(resolve => setTimeout(resolve, 20));
      if (how === 'setup') openLocalCardPage(host, { path: '/?wifiSetup=1', reason: 'setup-wifi' });
      else if (how === 'page') openLocalCardPage(host);
      else if (how === 'search') startCardBridgeSearch({ openHost: host });
      else openCardBridge(host);
    }, { host: how === 'setup' ? '192.168.4.1' : HOST, how }),
  ]);
  return popup;
}

// The installed Studio has a worker that serves the waiting document. Keep
// the real navigation under the fixture's control so it can also be stalled.
async function withWaitingPage(page: Page) {
  await page.addInitScript(() => Object.defineProperty(navigator.serviceWorker, 'controller', {
    value: { state: 'activated', postMessage(message: { type: string }, ports: MessagePort[]) {
      if (message.type === 'CHECK_CARD_WAIT_PAGE') ports[0].postMessage('/card-wait.html');
    } }, configurable: true,
  }));
}

for (const how of ['setup', 'bridge', 'search'] as const) test(`a new ${how} window is styled immediately, even while the waiting page is stalled`, async ({ page, baseURL }) => {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), r => r.abort());
  await installHttpsStudio(page, baseURL!);
  await allowLocalNetwork(page);
  await withWaitingPage(page);
  await page.goto(`${STUDIO_ORIGIN}/#screen=card`, { waitUntil: 'domcontentloaded' });
  let release!: () => void;
  let requested!: () => void;
  const request = new Promise<void>(resolve => { requested = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.context().route(`${STUDIO_ORIGIN}/card-wait.html`, async route => {
    requested();
    await gate;
    await route.fallback();
  });
  try {
    // A locator in a navigating popup waits for its pending document. Read
    // the initial document from the opener in the same task as window.open.
    const opening = page.waitForEvent('popup');
    const first = await page.evaluate(async ({ host, how }) => {
      const { startCardBridgeSearch, openCardBridge, openLocalCardPage } = await import('/src/lib/cardBridge.js' as string);
      const { canAskCardFirst } = await import('/src/lib/cardWaitPage.js' as string);
      while (!canAskCardFirst()) await new Promise(resolve => setTimeout(resolve, 20));
      const open = window.open;
      let target: Window | null = null;
      window.open = (...args) => (target = open.apply(window, args));
      try {
        if (how === 'setup') openLocalCardPage(host, { path: '/?wifiSetup=1', reason: 'setup-wifi' });
        else if (how === 'bridge') openCardBridge(host);
        else startCardBridgeSearch({ openHost: host });
        const child = target as Window | null;
        if (!child) throw new Error('missing popup');
        const style = child.getComputedStyle(child.document.body);
        return { url: child.location.href, color: style.backgroundColor, font: style.fontFamily,
          title: child.document.getElementById('title')?.textContent };
      } finally { window.open = open; }
    }, { host: how === 'setup' ? '192.168.4.1' : HOST, how });
    await request;
    release();
    const popup = await opening;
    expect(first.url).toBe('about:blank');
    expect(first.color).toBe('rgb(15, 13, 10)');
    expect(first.title).toBe('Looking for your card…');
    expect(first.font).toContain('system-ui');
    await expect(popup).toHaveURL(`${STUDIO_ORIGIN}/card-wait.html`);
    await expect(popup.locator('#title')).toHaveText('Looking for your card…');
  } finally {
    release();
  }
});

test('a restored Wi-Fi handoff paints its first document and keeps its one exact station navigation', async ({ page, baseURL }) => {
  const visits: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), async route => {
    if (!route.request().isNavigationRequest()) return route.abort();
    visits.push(new URL(route.request().url()).host);
    await gate;
    return route.fulfill({ contentType: 'text/html', body: '<p>Station</p>' });
  });
  await installHttpsStudio(page, baseURL!);
  await allowLocalNetwork(page);
  await page.goto(`${STUDIO_ORIGIN}/#screen=card`, { waitUntil: 'domcontentloaded' });
  try {
    const opening = page.waitForEvent('popup');
    const state = await page.evaluate(async host => {
      const { restoreCardBridgeHandoff, getCardBridgeState } = await import('/src/lib/cardBridge.js' as string);
      const { writeWifiHandoffRecovery } = await import('/src/lib/cardWifiHandoff.js' as string);
      const { writeStoredCardHost } = await import('/src/lib/cardConnection.js' as string);
      const flowId = 'flow-restore-document-1234';
      const correlation = { host, expectedCardId: 'lw-navigation-recovery', expectedFirmwareVersion: '2.0.0',
        expectedBuildId: 'build-navigation-recovery', expectedBootId: 'boot-navigation-recovery', handoffGeneration: 11 };
      writeStoredCardHost(host);
      if (!writeWifiHandoffRecovery({ flowId, correlation })) throw new Error('missing fixture');
      const result = restoreCardBridgeHandoff(flowId);
      if (!result.ok) throw new Error(result.reason);
      const popup = result.window;
      return { state: result.state, connected: getCardBridgeState().connected, first: popup.location.href,
        title: popup.document.getElementById('title')?.textContent, color: popup.getComputedStyle(popup.document.body).backgroundColor };
    }, HOST);
    await expect.poll(() => visits).toEqual([HOST]);
    release();
    const popup = await opening;
    await expect(popup.locator('body')).toHaveText('Station');
    expect(state).toEqual({ state: 'restored', connected: false, first: 'about:blank',
      title: 'Looking for your card…', color: 'rgb(15, 13, 10)' });
    const params = new URLSearchParams(new URL(popup.url()).hash.slice(1));
    expect(params.get('expectedBootId')).toBe('boot-navigation-recovery');
    expect(params.get('expectedCardId')).toBe('lw-navigation-recovery');
    expect(params.get('wifiHandoff')).toBe('11');
    expect(visits).toEqual([HOST]);
  } finally { release(); }
});

for (const how of ['page', 'bridge', 'search'] as const) {
  test(`a card window (${how}) stays dark until the card answers, and never loads a dead address`, async ({ page, baseURL }) => {
    let up = false;
    const loads: string[] = [];
    await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => {
      if (route.request().isNavigationRequest()) loads.push(up ? 'answered' : 'dead');
      return up ? route.fulfill({ contentType: 'text/html', body: '<title>Tree</title><p>The card page</p>' }) : route.abort('namenotresolved');
    });
    await installHttpsStudio(page, baseURL!);
    await allowLocalNetwork(page);
    await withWaitingPage(page);
    await page.goto(`${STUDIO_ORIGIN}/#screen=card`, { waitUntil: 'domcontentloaded' });
    const popup = await openFromStudio(page, how);
    await expect(popup.locator('#title')).toHaveText('Looking for your card…');
    await expect(popup.locator('body')).toHaveCSS('background-color', 'rgb(15, 13, 10)');
    if (SHOTS && how === 'bridge') await popup.screenshot({ path: `${SHOTS}/window-waiting.png` });
    await expect(popup.locator('#title')).toHaveText('No answer yet.', { timeout: 20_000 });
    if (SHOTS && how === 'bridge') await popup.screenshot({ path: `${SHOTS}/window-no-answer.png` });
    expect(popup.url()).toBe(`${STUDIO_ORIGIN}/card-wait.html`);
    expect(loads).toEqual([]);
    up = true;
    await expect(popup).toHaveURL(url => url.origin === `http://${HOST}`, { timeout: 15_000 });
    await expect(popup.locator('body')).toContainText('The card page');
    expect(loads).toEqual(['answered']);
  });
}

for (const how of ['setup', 'bridge', 'search'] as const) {
  test(`a fresh ${how} window without a service worker can wait offline until its card answers`, async ({ page, baseURL }) => {
    const host = how === 'setup' ? '192.168.4.1' : HOST;
    let up = false;
    let waits = 0;
    const loads: string[] = [];
    await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => {
      const url = new URL(route.request().url());
      if (route.request().isNavigationRequest()) loads.push(up ? url.host + url.search : 'dead');
      return up && url.hostname === host
        ? route.fulfill({ contentType: 'text/html', body: '<title>Card</title><p>The card page</p>' })
        : route.abort('internetdisconnected');
    });
    await installHttpsStudio(page, baseURL!);
    await allowLocalNetwork(page);
    await page.context().route(`${STUDIO_ORIGIN}/card-wait.html`, route => {
      waits++;
      return route.abort('internetdisconnected');
    });
    await page.goto(`${STUDIO_ORIGIN}/#screen=card`, { waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker?.controller))).toBe(false);
    const popup = await openFromStudio(page, how);
    await expect(popup.locator('#title')).toHaveText('Looking for your card…');
    await expect(popup.locator('body')).toHaveCSS('background-color', 'rgb(15, 13, 10)');
    await expect(popup.locator('#title')).toHaveText('No answer yet.', { timeout: 20_000 });
    expect(waits).toBe(0);
    expect(popup.url()).toBe('about:blank');
    expect(loads).toEqual([]);
    up = true;
    await expect(popup.locator('body')).toContainText('The card page');
    const destination = new URL(popup.url());
    expect(destination.origin).toBe(`http://${host}`);
    if (how === 'setup') expect(destination.search).toBe('?wifiSetup=1');
    else expect(destination.search).toMatch(/^\?lwBridgeAttempt=[A-Za-z0-9_-]+$/);
    expect(loads).toEqual([host + destination.search]);
  });
}

test('an older worker must not replace an offline Wi-Fi wait with a second Studio', async ({ page, baseURL }) => {
  let up = false;
  const loads: string[] = [];
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => {
    if (route.request().isNavigationRequest()) loads.push(route.request().url());
    return up ? route.fulfill({ contentType: 'text/html', body: '<p>Wi-Fi setup</p>' }) : route.abort('internetdisconnected');
  });
  await installHttpsStudio(page, baseURL!);
  await allowLocalNetwork(page);
  await page.addInitScript(() => Object.defineProperty(navigator.serviceWorker, 'controller', {
    value: { state: 'activated', postMessage() {} }, configurable: true,
  }));
  let requests = 0;
  await page.context().route(`${STUDIO_ORIGIN}/card-wait.html`, route => {
    requests++;
    return route.fulfill({ contentType: 'text/html', body: '<h1>Previous Studio</h1>' });
  });
  await page.goto(`${STUDIO_ORIGIN}/#screen=card`, { waitUntil: 'domcontentloaded' });
  const popup = await openFromStudio(page, 'setup');
  await expect(popup.locator('body')).toContainText('Looking for your card…');
  await expect(popup.locator('body')).toHaveCSS('background-color', 'rgb(15, 13, 10)');
  expect(requests).toBe(0);
  expect(loads).toEqual([]);
  up = true;
  await expect(popup.locator('body')).toHaveText('Wi-Fi setup');
  expect(loads).toEqual(['http://192.168.4.1/?wifiSetup=1']);
});

test('an offline wait in a reused named window hides the previous card controls', async ({ page, baseURL }) => {
  const oldHost = '192.168.18.21';
  let ready = false;
  const loads: string[] = [];
  const writes: string[] = [];
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => {
    const request = route.request();
    const { hostname } = new URL(request.url());
    if (request.method() !== 'GET') writes.push(request.method());
    if (request.isNavigationRequest()) loads.push(hostname);
    if (hostname === oldHost) return route.fulfill({ contentType: 'text/html', body: '<button>Old card action</button>' });
    if (hostname === HOST && ready) return route.fulfill({ contentType: 'text/html', body: '<p>New card</p>' });
    return route.abort('internetdisconnected');
  });
  await installHttpsStudio(page, baseURL!);
  await allowLocalNetwork(page);
  await page.context().route(`${STUDIO_ORIGIN}/card-wait.html`, route => route.abort('internetdisconnected'));
  await page.goto(`${STUDIO_ORIGIN}/#screen=card`, { waitUntil: 'domcontentloaded' });
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(async host => {
      const { CARD_BRIDGE_WINDOW_NAME } = await import('/src/lib/cardBridge.js' as string);
      window.open(`http://${host}/`, CARD_BRIDGE_WINDOW_NAME);
    }, oldHost),
  ]);
  await expect(popup.getByText('Old card action')).toBeVisible();
  const connection = await page.evaluate(async host => {
    const { openLocalCardPage, getCardBridgeState } = await import('/src/lib/cardBridge.js' as string);
    const { canAskCardFirst } = await import('/src/lib/cardWaitPage.js' as string);
    while (!canAskCardFirst()) await new Promise(resolve => setTimeout(resolve, 20));
    const opened = openLocalCardPage(host);
    return { ok: opened.ok, connected: getCardBridgeState().connected };
  }, HOST);
  expect(connection).toEqual({ ok: true, connected: false });
  await expect(popup.locator('#title')).toHaveText('Looking for your card…', { timeout: 5_000 });
  await expect(popup.locator('body')).toHaveCSS('background-color', 'rgb(15, 13, 10)');
  await expect(popup.getByText('Old card action')).toHaveCount(0);
  await expect(popup.locator('#title')).toHaveText('No answer yet.', { timeout: 20_000 });
  expect(loads).toEqual([oldHost]);
  ready = true;
  await expect(popup.locator('body')).toHaveText('New card');
  expect(loads).toEqual([oldHost, HOST]);
  expect(writes).toEqual([]);
  expect(page.context().pages()).toHaveLength(2);
});
