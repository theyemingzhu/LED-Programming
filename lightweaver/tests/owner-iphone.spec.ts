// An owner on an iPhone: the website cannot reach the piece, so a press opens
// the piece's own page, sends through it and closes it (docs/owner-looks.md).
// The app runs at its real https address and the piece's page is a real second
// tab, so the messages between them are real too.
import { type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { test, expect } from './studioTest';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { cardPage } from './harness/cardPage.mjs';
import { ControllerGuard } from './harness/controllerGuard';
import { STUDIO_ORIGIN, installHttpsStudio, installPracticeCardPopup } from './harness/bridgeTransport';
import { testBaseURL } from './testPort.mjs';

test.describe.configure({ timeout: 150000 });
test.use({
  viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, ...(process.env.LW_SHOT_DIR ? { deviceScaleFactor: 2 } : {}),
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
});

const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const ADDRESS = '192.168.1.20';
const PROJECT = JSON.parse(readFileSync(new URL('./fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const MAKER = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));

// Model the controller-capable relay separately from the shipping card page.
// It forwards only what the opener actually supplied. The simulator's HTTP
// ControllerGuard independently checks the card, boot, grant and generation.
const controllerPage = `<!doctype html><meta charset="utf-8"><script>
  const studio = ${JSON.stringify(STUDIO_ORIGIN)};
  const send = data => window.opener?.postMessage({ app: 'LightweaverCardBridge', version: 9, ...data }, studio);
  window.addEventListener('message', async event => {
    const message = event.data;
    if (event.source !== window.opener || event.origin !== studio || message?.app !== 'LightweaverStudioBridge') return;
    const { id, type, payload, controller } = message;
    if (type === 'release-bridge') { window.close(); return; }
    const write = type === 'control' || type === 'controller';
    if (!write && !['status', 'patterns', 'zones', 'client-playlist'].includes(type)) {
      send({ id, type, ok: false, reason: 'forbidden' });
      return;
    }
    const headers = { 'Content-Type': 'application/json' };
    if (controller) Object.assign(headers, {
      'X-Lightweaver-Card-Id': controller.cardId, 'X-Lightweaver-Boot-Id': controller.bootId,
      'X-Lightweaver-Controller': controller.controllerId,
      'X-Lightweaver-Controller-Generation': String(controller.generation),
    });
    const response = await fetch('/api/' + type, write ? { method: 'POST', headers, body: JSON.stringify(payload) } : {});
    const answer = await response.json();
    send({ id, type, ok: response.ok, reason: answer.reason, response: answer });
  });
  send({ type: 'ready' });
</script>`;

async function iphone(page: Page, { card: extra = {}, restart = 600, serve = () => true, cardId = CARD_ID, realPage = false, guarded = false }: { realPage?: boolean; guarded?: boolean; card?: Record<string, unknown>; restart?: number; serve?: (at: { host: string }) => boolean; cardId?: string } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus', { revisions: [PROJECT] });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: ADDRESS });
  const { card } = createPracticeCard({
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, layerFlow: true, largeTables: true, configFileStore: true, patternBank: 3,
    patterns: MAKER, currentIndex: 0, currentId: MAKER[0].id, ...extra,
  } as any, { cardId, restartAfterSaveMs: restart });
  const held = prepareCardDeployment({
    projectId: PROJECT.id, projectName: PROJECT.name, projectRevision: 1, strips: PROJECT.layout.strips, patchBoard: PROJECT.layout.patchBoard,
    wiring: PROJECT.layout.wiring, standaloneController: PROJECT.devices.standaloneController,
  }).config;
  Object.assign(card.state, {
    projectId: PROJECT.id, explicitOutputs: held.led.outputs, pin: held.led.outputs[0].pin, pixels: held.led.pixels,
    ledType: held.led.type, maxMilliamps: held.led.maxMilliamps, maxMilliampsSource: 'config',
  });
  // The website may never ask the piece anything itself.
  const direct: string[] = [];
  page.on('request', request => { if (/^http:\/\/(lw-|192\.168|lightweaver\.local)/.test(request.url())) direct.push(request.url()); });
  await installHttpsStudio(page, testBaseURL);
  await fixture.install(page);
  const popup = { navigations: [] as { host: string }[] };
  if (realPage || guarded) {
    if (guarded) card.state.controllerGuard = new ControllerGuard();
    await card.install(page.context() as any, [HOST]);
    await page.context().route(url => url.host === HOST && url.pathname === '/', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: guarded ? controllerPage : cardPage(),
    }));
  } else {
    popup.navigations = (await installPracticeCardPopup(page, card, { hosts: [HOST, ADDRESS, 'lightweaver.local'], shouldServe: serve })).navigations;
  }
  await page.goto(`${STUDIO_ORIGIN}/#screen=pieces`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  return { card, popup, direct, artwork, stored: () => fixture.ownerSets.get(artwork.id)?.set as any };
}
const posts = (card: any, path: string) => card.requests.filter((request: any) => request.path === path && request.method === 'POST');
const foot = (page: Page) => page.getByTestId('owner-away');
const shot = async (page: Page, name: string) => {
  if (!process.env.LW_SHOT_DIR) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/${name}.png` });
};
const noSideways = async (page: Page) => expect(await page.getByTestId('piece-remote').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

test('a slow phone handoff paints immediately, then accepts the ready message from its own page', async ({ page }) => {
  const { card, direct } = await iphone(page);
  const visits: string[] = [];
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.context().route(url => url.host === HOST, async route => {
    const request = route.request();
    visits.push(request.method() + ' ' + new URL(request.url()).pathname);
    if (request.method() !== 'GET' || !request.isNavigationRequest()) return route.abort();
    await gate;
    await route.fulfill({ contentType: 'text/html', body: `<p>Waiting for a command</p><script>
      opener.postMessage({ app: 'LightweaverCardBridge', type: 'ready' }, '${STUDIO_ORIGIN}');
    </script>` });
  });
  const opened = page.waitForEvent('popup');
  try {
    const first = await page.evaluate(async host => {
      const { openPieceWindow } = await import('/src/lib/pieceWindow.js' as string);
      const open = window.open;
      let child: Window | null = null;
      window.open = (...args) => (child = open.apply(window, args));
      try {
        const held = openPieceWindow([host]);
        (window as any).finishPhone = async () => {
          const result = await held.ready;
          await held.close();
          return result.host;
        };
        const tab = child as Window | null;
        if (!tab) throw new Error('missing popup');
        const bounds = tab.document.getElementById('title')?.getBoundingClientRect();
        return { first: tab.location.href, title: tab.document.getElementById('title')?.textContent,
          width: tab.innerWidth, visible: tab.visualViewport?.width, scale: tab.visualViewport?.scale,
          left: bounds?.left, right: bounds?.right,
          color: tab.getComputedStyle(tab.document.body).backgroundColor, font: tab.getComputedStyle(tab.document.body).fontFamily };
      } finally { window.open = open; }
    }, HOST);
    await expect.poll(() => visits).toEqual(['GET /']);
    resume();
    const popup = await opened;
    await expect(popup.locator('p')).toHaveText('Waiting for a command');
    const url = new URL(popup.url());
    expect(url.host).toBe(HOST);
    expect(url.searchParams.get('lwBridgeAttempt')).toBeTruthy();
    expect(new URLSearchParams(url.hash.slice(1)).get('studioBridge')).toBe('1');
    expect(await page.evaluate(() => (window as any).finishPhone())).toBe(HOST);
    expect(first).toMatchObject({ first: 'about:blank', title: 'Looking for your card…', color: 'rgb(15, 13, 10)' });
    expect(first.font).toContain('system-ui');
    expect(first).toMatchObject({ width: 393, visible: 393, scale: 1 });
    expect(first.left).toBeGreaterThanOrEqual(0);
    expect(first.right).toBeLessThanOrEqual(first.visible!);
    expect(visits).toEqual(['GET /']);
    expect(direct).toEqual([]);
    expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
  } finally { resume(); }
});

async function checkDirectPhoneControls(page: Page, viaHelp: boolean) {
  const { card, direct } = await iphone(page, { realPage: true });
  const link = page.getByTestId('piece-open-card');
  await expect(link).toHaveAttribute('rel', 'noopener');
  await expect(link).toHaveAttribute('target', '_blank');
  const href = (await link.getAttribute('href'))!;
  expect([`http://${HOST}/`, `http://${ADDRESS}/`]).toContain(href);
  if (viaHelp) {
    await page.getByTestId('piece-is-dark').click();
    await page.getByTestId('dark-cords-lit').click();
    await expect(page.getByTestId('dark-choose')).toHaveText('Open Lotus');
  }
  const visits: string[] = [];
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.context().route(url => url.host === new URL(href).host, async route => {
    const request = route.request();
    visits.push(request.method() + ' ' + request.url());
    if (request.method() !== 'GET' || !request.isNavigationRequest()) return route.abort();
    await gate;
    await route.fulfill({ contentType: 'text/html', body: '<p>Card controls</p>' });
  });
  await page.evaluate(() => {
    const open = window.open;
    let tab: Window | null = null;
    window.open = (...args) => (tab = open.apply(window, args));
    (window as any).waiting = () => tab && ({
      first: tab.location.href, text: tab.document.getElementById('title')?.textContent, detached: tab.opener === null,
      width: tab.innerWidth, scale: tab.visualViewport?.scale,
      color: tab.getComputedStyle(tab.document.body).backgroundColor,
    });
  });
  const opened = page.waitForEvent('popup');
  try {
    await (viaHelp ? page.getByTestId('dark-choose') : link).click({ noWaitAfter: true });
    await expect.poll(() => visits).toEqual(['GET ' + href]);
    const first = await page.evaluate(() => (window as any).waiting());
    resume();
    const popup = await opened;
    await expect(popup.locator('p')).toHaveText('Card controls');
    expect(popup.url()).toBe(href);
    expect(await popup.evaluate(() => window.opener === null)).toBe(true);
    expect(visits).toEqual(['GET ' + href]);
    expect(direct).toEqual([]);
    expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
    expect(first).toEqual({ first: 'about:blank', text: 'Looking for your card…', detached: true, color: 'rgb(15, 13, 10)',
      width: 393, scale: 1 });
  } finally { resume(); }
}

test('direct phone controls paint while waiting and the card has no opener', async ({ page }) => {
  await checkDirectPhoneControls(page, false);
});

test('phone recovery opens the same controls with a painted wait and no opener', async ({ page }) => {
  await checkDirectPhoneControls(page, true);
});

test('a look is made on an iPhone and one press plays it on the piece', async ({ page }) => {
  // A real card is off the air for about 14 seconds after a save.
  const { card, direct, stored } = await iphone(page, { restart: 14_200, realPage: true });
  await shot(page, '1-looks');
  await noSideways(page);
  await page.getByTestId('owner-tab-make').click();
  await page.getByTestId('make-colors-peacock').click();
  await page.getByTestId('make-movement-mist').click();
  await expect(page.getByTestId('piece-stage-name')).toContainText('Peacock mist');
  await expect(page.getByTestId('make-try')).toHaveCount(0);
  await noSideways(page);
  await shot(page, '2-make');
  await page.getByTestId('make-keep').click();
  await expect.poll(() => stored()?.added.length).toBe(1);
  await expect(page.getByTestId('piece-stage-name')).toContainText('Peacock mist');
  expect(posts(card, '/api/config')).toHaveLength(0);
  await shot(page, '3-made');

  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Play on Lotus' }).click();
  const tab = await opened;
  await expect(foot(page)).toContainText('restarting', { timeout: 20000 });
  await expect(foot(page)).toContainText('Peacock mist is playing on Lotus.', { timeout: 60000 });
  await expect.poll(() => tab.isClosed()).toBe(true);
  expect(posts(card, '/api/config')).toHaveLength(1);
  expect(card.state.currentId).toBe(stored().added[0].id);
  expect(card.state.patterns.map((look: any) => look.id)).toEqual([...MAKER.map((look: any) => look.id), stored().added[0].id]);
  await shot(page, '4-playing');

  // It is on the piece now: another look plays without a save.
  await page.getByTestId(`piece-look-${MAKER[1].id}`).click();
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText(`${MAKER[1].label} is playing on Lotus.`, { timeout: 30000 });
  expect(card.state.currentId).toBe(MAKER[1].id);
  expect(posts(card, '/api/config')).toHaveLength(1);
  expect(direct).toEqual([]);
});

test('a playlist made on an iPhone plays on the piece', async ({ page }) => {
  const { card } = await iphone(page, { realPage: true });
  await page.getByTestId('owner-tab-playlists').click();
  await page.getByTestId('playlist-new').click();
  await page.getByTestId('playlist-play').click();
  await expect(foot(page)).toContainText('is playing on Lotus.', { timeout: 40000 });
  expect(card.state.playlistEntries.map((entry: any) => entry.patternId)).toEqual(MAKER.slice(0, 5).map((look: any) => look.id));
  expect(card.state.playlistPlaying).toBe(true);
  expect(posts(card, '/api/config')).toHaveLength(0);
});

test('an iPhone claims only for Play and sends one look with the current card grant', async ({ page }) => {
  const { card, direct } = await iphone(page, { guarded: true });
  const guard = card.state.controllerGuard!;
  await page.getByTestId(`piece-look-${MAKER[1].id}`).click();
  expect(guard.visits).toEqual([]);
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText(`${MAKER[1].label} is playing on Lotus.`, { timeout: 30000 });
  expect(card.state.currentId).toBe(MAKER[1].id);
  expect(posts(card, '/api/control')).toHaveLength(1);
  expect(guard.visits.map(visit => [visit.action || visit.path, visit.status])).toEqual([
    ['claim', 200], ['/api/control', 200], ['release', 200],
  ]);
  expect(guard.status(card.state).active).toBe(false);
  expect(direct).toEqual([]);
});

test('an iPhone cannot take an installed look from another window', async ({ page }) => {
  const { card, direct } = await iphone(page, { guarded: true });
  const guard = card.state.controllerGuard!;
  const board = card.state;
  const held = guard.handle(board, '/api/controller', { action: 'claim', cardId: board.cardId, bootId: board.bootId,
    expectedProjectHead: board.projectStore?.head || board.projectFingerprint || '', expectedGeneration: guard.status(board).generation,
    controllerId: 'other-practice-controller', label: 'Stage PC', screen: 'Patterns' }, {},
  () => { throw new Error('A controller message must not play a look'); }, () => {});
  expect(held.status).toBe(200);
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText('Another window has control', { timeout: 10000 });
  expect(guard.visits.map(visit => visit.action)).toEqual(['claim']);
  expect(posts(card, '/api/control')).toHaveLength(0);
  expect(posts(card, '/api/config')).toHaveLength(0);
  expect(direct).toEqual([]);
});

test('a name that does not open is followed by the address, in the same tab', async ({ page }) => {
  const { card, popup } = await iphone(page, { serve: ({ host }) => host === ADDRESS });
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText('is playing on Lotus.', { timeout: 40000 });
  expect(popup.navigations.map(item => item.host)).toEqual([HOST, ADDRESS]);
  expect(posts(card, '/api/control')).toHaveLength(1);
});

test('closing the piece\'s page early, another card, and a piece that is not there each say so', async ({ page }) => {
  const { popup } = await iphone(page, { serve: () => false });
  const opened = page.waitForEvent('popup');
  await page.getByTestId('owner-away-send').click();
  await (await opened).close();
  await expect(foot(page)).toContainText('was closed before it was done', { timeout: 10000 });
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText('Your piece did not answer.', { timeout: 60000 });
  expect(popup.navigations.length).toBeGreaterThanOrEqual(3);
});

test('another card at that address changes nothing', async ({ page }) => {
  const { card } = await iphone(page, { cardId: 'lw-ffffffffffff' });
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText('A different card answered. Your piece has not been changed.', { timeout: 30000 });
  expect(card.requests.filter((request: any) => request.method === 'POST')).toEqual([]);
});

test('an older card is told to need an update, and is sent nothing', async ({ page }) => {
  const { card } = await iphone(page, { card: { layerRecipes: false, patternBank: 0 } });
  await page.getByTestId('owner-tab-make').click();
  await page.getByTestId('make-keep').click();
  await page.getByTestId('owner-away-send').click();
  await expect(foot(page)).toContainText('needs a card update', { timeout: 30000 });
  expect(posts(card, '/api/config')).toHaveLength(0);
});

test('the Breathe tab is not offered where the light cannot be streamed, and its address opens Looks', async ({ page }) => {
  await iphone(page);
  await expect(page.getByTestId('owner-tab-playlists')).toBeVisible();
  await expect(page.getByTestId('owner-tab-breathe')).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = '#screen=piece&tab=breathe'; });
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();
  await expect(page.getByTestId('owner-breathe')).toHaveCount(0);
});
