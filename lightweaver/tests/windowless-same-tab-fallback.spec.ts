import { execFileSync } from 'node:child_process';
import { openCardFromBar } from './harness/cardTab';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { createProjectEnvelope } from '../src/lib/projectRepository.js';

test.use({ serviceWorkers: 'block' });

const studio = 'https://led.mandalacodes.com';
const host = 'lantern-handoff.local';
const card = `http://${host}`;
const cardId = 'lw-a1b2c3d4e5f6';
const otherCardId = 'lw-102030405060';
const bootId = 'simulated-handoff-boot';
const handoff = `${card}/api/status?studioHandoff=1&expectedCardId=${cardId}`;
const draft = 'Unsent online lantern';
const cardTitle = 'Installed lantern';
const directory = fileURLToPath(new URL('../', import.meta.url));
const project = { ...createDefaultProject(), id: 'simulated-installed', name: cardTitle };
const envelope = createProjectEnvelope(project, { source: { kind: 'card', cardId } });

let cardBundle: string;
const clockContexts = new WeakSet<BrowserContext>();

test.beforeAll(async () => {
  test.setTimeout(120_000);
  cardBundle = await mkdtemp(join(tmpdir(), 'lw-handoff-browser-'));
  execFileSync(process.execPath, [join(directory, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'card'], {
    cwd: directory,
    env: { ...process.env, LW_CARD_STUDIO_RAW_DIR: cardBundle },
    stdio: 'pipe',
  });
});

test.afterAll(async () => {
  if (cardBundle) await rm(cardBundle, { recursive: true, force: true });
});

async function deny(route: Route) {
  try {
    await route.abort('blockedbyclient');
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('Route is already handled')) throw error;
  }
}

async function routeStudio(context: BrowserContext) {
  await context.route('**/*', deny);
  await context.route(`${studio}/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ path: join(directory, 'dist', 'index.html') });
    if (path === '/api/library/session') return route.fulfill({ status: 204 });
    if (path === '/sw.js') return route.fulfill({ status: 404 });
    if (path === '/studio-release.json'
      || (/^\/(assets|fonts)\/[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..'))) {
      return route.fulfill({ path: join(directory, 'dist', path) });
    }
    return route.fulfill({ status: 404 });
  });
  await context.addInitScript(({ origin, host, id }) => {
    if (location.origin !== origin || sessionStorage.getItem('test-pinned-card')) return;
    sessionStorage.setItem('test-pinned-card', '1');
    localStorage.setItem('lw_first_run_guide_v1', 'done');
    localStorage.setItem('lw_card_host', host);
    localStorage.setItem('lw_chip_card_host', host);
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, hostname: host, name: 'Test lantern', exactWritesRequired: true,
    }));
  }, { origin: studio, host, id: cardId });
}

async function rename(page: Page, value: string) {
  await page.getByTestId('project-name-edit').click();
  const input = page.getByRole('textbox', { name: 'Project name', exact: true });
  await input.fill(value);
  await input.press('Enter');
  await expect(page.getByTestId('project-name-edit')).toHaveText(value);
}

async function prepare(page: Page) {
  await routeStudio(page.context());
  await page.goto(`${studio}/#screen=layout`, { waitUntil: 'domcontentloaded' });
  await rename(page, draft);
}

async function requestFallback(page: Page) {
  await openCardFromBar(page);
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  const details = dialog.getByText('Connection details', { exact: true });
  if (await details.count()) await details.click();
  if (!clockContexts.has(page.context())) {
    await page.clock.install();
    clockContexts.add(page.context());
  }
  const reconnect = dialog.getByRole('button', { name: 'Reconnect at this address' });
  const request = page.waitForRequest(`${card}/api/status`);
  await reconnect.click();
  await request;
  await page.clock.fastForward(46_000);
  const fallback = dialog.getByRole('button', { name: 'Open this card in this tab' });
  await expect(fallback).toBeVisible();
  return fallback;
}

type Destination = 'old-firmware' | 'old-bundle' | 'compatible';

async function simulateCard(context: BrowserContext, destination: Destination, { blank = false, contradictory = false } = {}) {
  let entered = false;
  let currentBoot = bootId;
  let observedId = cardId;
  let consent = false;
  let readGate: { hold: Promise<void>; onRead: () => void } | null = null;
  const requests: { method: string; path: string; cardId?: string; bootId?: string; observedHead?: string }[] = [];
  await context.route(`${card}/**`, async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.isNavigationRequest() && url.href === handoff) {
      entered = true;
      if (destination === 'old-firmware') return route.fulfill({ json: { cardId, firmwareVersion: '1.4.2' } });
      if (destination === 'old-bundle') {
        return route.fulfill({
          status: 409, contentType: 'text/html',
          body: process.env.LW_HANDOFF_REFUSAL_HTML
            ? await readFile(process.env.LW_HANDOFF_REFUSAL_HTML)
            : '<!doctype html><h1>Card Studio could not open safely</h1>',
        });
      }
      return route.fulfill({ contentType: 'text/html', body: await readFile(join(cardBundle, 'card.html')) });
    }
    if (!entered || req.headers().origin === studio) return deny(route);
    const asset = url.pathname.match(/^\/studio\/((?:assets|fonts)\/[a-zA-Z0-9_.-]+)$/)?.[1];
    if (asset) return route.fulfill({ path: join(cardBundle, asset) });
    const method = req.method();
    const hdr = req.headers();
    const body = method === 'POST' ? req.postDataJSON() : {};
    requests.push({
      method, path: url.pathname,
      ...(method === 'POST' ? { cardId: hdr['x-lightweaver-card-id'], bootId: hdr['x-lightweaver-boot-id'], observedHead: body.expectedProjectHead } : {}),
    });
    switch (url.pathname) {
      case '/api/status':
        return route.fulfill({ json: {
          app: 'Lightweaver', provisioningContractVersion: 1, cardId: observedId, bootId: currentBoot,
          firmwareVersion: '1.8.0', buildId: 'a'.repeat(40), buildNumber: 3406,
          commandReady: true, runtimePhase: 'ready', knownGoodProject: true, outputReady: true,
          capabilities: { exactWrites: { version: 1 }, cardStudioHandoff: 1 },
          projectHead: blank ? '' : envelope.contentHash,
        } });
      case '/api/exact/v1/owner/capability':
        if (hdr['x-lightweaver-card-id'] !== observedId || hdr['x-lightweaver-boot-id'] !== currentBoot) {
          return route.fulfill({ status: 409, json: { reason: 'wrong-card' } });
        }
        if (!consent) return route.fulfill({ status: 403, json: { reason: 'touch-card' } });
        return route.fulfill({ json: { capability: 'synthetic-owner', cardId: observedId, bootId: currentBoot, expiresInMs: 60_000 } });
      case '/api/exact/v1/projects/preflight':
        return route.fulfill({ status: 503, json: { reason: 'storage-unavailable' } });
      case '/api/projects/list':
        return route.fulfill({ json: { projects: blank && !contradictory ? [] : [{ projectId: project.id, head: envelope.contentHash }] } });
      case '/api/projects/read':
        if (readGate) {
          const { hold, onRead } = readGate;
          readGate = null;
          onRead();
          await hold;
        }
        return route.fulfill({ json: { envelope } });
      default:
        return route.fulfill({ status: 404, json: {} });
    }
  });
  return {
    writes: () => requests.filter(request => request.method !== 'GET'),
    reads: () => requests.filter(request => request.method === 'GET'),
    swapCard() { observedId = otherCardId; },
    allowConsent() { consent = true; },
    restart() { currentBoot = 'simulated-restarted-boot'; },
    holdRead() {
      let onRead!: () => void;
      let release!: () => void;
      const requested = new Promise<void>(resolve => { onRead = resolve; });
      const hold = new Promise<void>(resolve => { release = resolve; });
      readGate = { hold, onRead };
      return { requested, release };
    },
  };
}

test.afterEach(async ({ context }) => {
  await Promise.all(context.pages().map(page => page.close()));
  await context.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const destination of ['old-firmware', 'old-bundle'] as const) {
  test(`${destination} stays read-only and Browser Back keeps the original draft apart from a peer tab`, async ({ page, context }) => {
    await prepare(page);
    const simulated = await simulateCard(context, destination);
    const fallback = await requestFallback(page);
    await fallback.click();
    await expect(page).toHaveURL(handoff);
    await expect(page.locator('body')).toContainText(destination === 'old-firmware' ? cardId : 'could not open safely');
    await expect(page.getByRole('button', { name: 'Open card project' })).toHaveCount(0);
    expect(simulated.writes()).toEqual([]);
    expect(context.pages()).toEqual([page]);
    const peer = await context.newPage();
    await peer.goto(`${studio}/#screen=layout`, { waitUntil: 'domcontentloaded' });
    await rename(peer, 'Newer peer draft');
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
    await peer.reload({ waitUntil: 'domcontentloaded' });
    await expect(peer.getByTestId('project-name-edit')).toHaveText('Newer peer draft');
  });
}

test('the exact card is verified before consent and its installed project is separate from the online draft', async ({ page, context }) => {
  await prepare(page);
  const simulated = await simulateCard(context, 'compatible');
  await (await requestFallback(page)).click();
  await expect(page).toHaveURL(handoff);
  const open = page.getByRole('button', { name: 'Open card project' });
  await expect(open).toBeVisible();
  expect(simulated.reads().some(request => request.path === '/api/status')).toBe(true);
  expect(simulated.writes()).toEqual([]);
  expect(context.pages()).toEqual([page]);

  await open.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
  simulated.allowConsent();
  await open.click();
  await expect(page.getByTestId('topbar-brand')).toBeVisible();
  expect(simulated.writes()).toHaveLength(2);
  expect(simulated.writes().at(-1)).toMatchObject({
    path: '/api/exact/v1/owner/capability', cardId, bootId, observedHead: envelope.contentHash,
  });
  expect(simulated.reads().some(request => request.path === '/api/projects/read')).toBe(true);
  await page.getByRole('button', { name: 'Return to online Studio' }).click();
  await expect.poll(() => new URL(page.url()).origin).toBe(studio);
  await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
});

test('a different card behind the address receives no owner request', async ({ page, context }) => {
  await prepare(page);
  const simulated = await simulateCard(context, 'compatible');
  simulated.swapCard();
  await (await requestFallback(page)).click();
  await expect(page).toHaveURL(handoff);
  await expect(page.getByText(/could not|different card|couldn.t verify/i).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open card project' })).toHaveCount(0);
  expect(simulated.writes()).toEqual([]);
});

test('a restart during the project read keeps editing closed and preserves the online draft', async ({ page, context }) => {
  await prepare(page);
  const simulated = await simulateCard(context, 'compatible');
  await (await requestFallback(page)).click();
  const open = page.getByRole('button', { name: 'Open card project' });
  await expect(open).toBeVisible();
  simulated.allowConsent();
  const gate = simulated.holdRead();
  try {
    await open.click();
    await gate.requested;
    simulated.restart();
  } finally {
    gate.release();
  }
  await expect(page.getByRole('button', { name: 'Recheck card' })).toBeVisible();
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
  expect(simulated.writes().map(request => request.path)).toEqual(['/api/exact/v1/owner/capability']);
  await page.getByRole('link', { name: 'Return to online Studio' }).click();
  await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
});

test('refuses the fallback when the browser cannot retain the working draft', async ({ page, context }) => {
  await prepare(page);
  const simulated = await simulateCard(context, 'old-firmware');
  const fallback = await requestFallback(page);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage && key === 'lw_online_card_handoff_draft_v1') {
        throw new DOMException('Draft storage is full', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
  });
  await fallback.click();
  await expect(page.getByRole('alert')).toContainText(/could not save|could not keep/i);
  await expect(page).toHaveURL(`${studio}/#screen=layout`);
  await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
  expect(simulated.writes()).toEqual([]);
});

for (const denyPermission of [false, true]) {
  test(`a denied Pattern preview offers the safe same-tab entry with ${denyPermission ? 'local-network permission denied' : 'its popup blocked'}`, async ({ page, context }) => {
    await routeStudio(context);
    const simulated = await simulateCard(context, 'old-firmware');
    await page.addInitScript(origin => {
      if (location.origin !== origin) return;
      window.open = () => {
        sessionStorage.setItem('test-card-popup-attempted', '1');
        return null;
      };
    }, studio);
    if (denyPermission) {
      const cdp = await context.newCDPSession(page);
      const { targetInfo } = await cdp.send('Target.getTargetInfo');
      await cdp.send('Browser.setPermission', {
        permission: { name: 'local-network-access' },
        setting: 'denied',
        origin: studio,
        browserContextId: targetInfo.browserContextId!,
      });
    }
    await page.goto(`${studio}/#screen=pattern`, { waitUntil: 'domcontentloaded' });
    await rename(page, draft);
    const tile = page.locator('.pm-cards .pmcard[data-pattern-id="plasma"]');
    await expect(tile).toBeVisible();
    await tile.click();
    const fallback = page.getByRole('button', { name: 'Open this card in this tab' });
    await expect(fallback).toBeVisible();
    if (denyPermission) {
      expect(await page.evaluate(() => sessionStorage.getItem('test-card-popup-attempted'))).toBeNull();
    }
    await fallback.click();
    await expect(page).toHaveURL(handoff);
    expect(simulated.writes()).toEqual([]);
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
    await expect(page.getByTestId('pattern-preview-meta')).toContainText('Plasma');
  });
}

for (const contradictory of [false, true]) {
  test(`blank card admission ${contradictory ? 'refuses a contradictory project' : 'starts empty and preserves the online draft'}`, async ({ page, context }) => {
    await prepare(page);
    const simulated = await simulateCard(context, 'compatible', { blank: true, contradictory });
    await (await requestFallback(page)).click();
    const open = page.getByRole('button', { name: 'Open card project' });
    await expect(open).toBeVisible();
    simulated.allowConsent();
    await open.click();
    if (contradictory) {
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
      await page.getByRole('link', { name: 'Return to online Studio' }).click();
    } else {
      await expect(page.getByTestId('topbar-brand')).toBeVisible();
      await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
      await expect(page.getByTestId('project-name-edit')).toHaveText('Untitled Project');
      await page.getByRole('button', { name: 'Return to online Studio' }).click();
    }
    await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
    expect(simulated.writes().map(request => request.path)).toEqual(['/api/exact/v1/owner/capability']);
  });
}

test('a refused card save keeps the card draft and the online draft separately recoverable', async ({ page, context }) => {
  await prepare(page);
  const simulated = await simulateCard(context, 'compatible');
  simulated.allowConsent();
  await (await requestFallback(page)).click();
  await page.getByRole('button', { name: 'Open card project' }).click();
  await expect(page.getByTestId('topbar-brand')).toBeVisible();
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await rename(page, 'Unsaved edit on the card');
  await page.getByRole('button', { name: 'Return to online Studio' }).click();
  await expect(page.getByText('Your card edits are still open. Save them before returning to online Studio.')).toBeVisible();
  expect(simulated.writes().map(request => request.path)).toContain('/api/exact/v1/projects/preflight');
  expect(simulated.writes().map(request => request.path)).not.toContain('/api/exact/v1/projects/commit');
  expect(new URL(page.url()).origin).toBe(card);

  for (let entry = 0; entry < 3 && new URL(page.url()).origin !== studio; entry += 1) {
    await page.goBack({ waitUntil: 'domcontentloaded' });
  }
  await expect.poll(() => new URL(page.url()).origin).toBe(studio);
  await expect(page.getByTestId('project-name-edit')).toHaveText(draft);
  await (await requestFallback(page)).click();
  await page.getByRole('button', { name: 'Open card project' }).click();
  await expect(page.getByRole('heading', { name: 'Resume your card draft?' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume my draft' }).click();
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Unsaved edit on the card');
});
