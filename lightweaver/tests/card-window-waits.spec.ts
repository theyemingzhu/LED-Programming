// A window that shows a card's own page never shows the browser's own error
// page first. It waits on Studio's dark page until the card answers.
import { expect, test, type Page } from '@playwright/test';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';

const HOST = '192.168.18.22';
const SHOTS = process.env.LW_FIND_SHOTS || '';

async function openFromStudio(page: Page, how: 'page' | 'bridge') {
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(async ({ host, how }) => {
      const { openCardBridge, openLocalCardPage } = await import('/src/lib/cardBridge.js' as string);
      const { canAskCardFirst } = await import('/src/lib/cardWaitPage.js' as string);
      while (!canAskCardFirst()) await new Promise(resolve => setTimeout(resolve, 20));
      if (how === 'page') openLocalCardPage(host); else openCardBridge(host);
    }, { host: HOST, how }),
  ]);
  return popup;
}

for (const how of ['page', 'bridge'] as const) {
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
