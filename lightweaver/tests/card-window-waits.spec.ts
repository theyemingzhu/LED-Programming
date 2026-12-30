// A window that shows a card's own page never shows the browser's own error
// page first. It waits on Studio's dark page until the card answers.
import { expect, test, type Page } from '@playwright/test';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';

const HOST = '192.168.18.22';
const SHOTS = process.env.LW_FIND_SHOTS || '';

async function openFromStudio(page: Page, how: 'page' | 'bridge' | 'search') {
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(async ({ host, how }) => {
      const { openCardBridge, openLocalCardPage, startCardBridgeSearch } = await import('/src/lib/cardBridge.js' as string);
      const { canAskCardFirst } = await import('/src/lib/cardWaitPage.js' as string);
      while (!canAskCardFirst()) await new Promise(resolve => setTimeout(resolve, 20));
      if (how === 'page') openLocalCardPage(host);
      else if (how === 'search') startCardBridgeSearch({ openHost: host });
      else openCardBridge(host);
    }, { host: HOST, how }),
  ]);
  return popup;
}

for (const how of ['setup', 'bridge', 'search'] as const) test(`a new ${how} window is styled immediately, even while the waiting page is stalled`, async ({ page, baseURL }) => {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), r => r.abort());
  await installHttpsStudio(page, baseURL!);
  await allowLocalNetwork(page);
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
