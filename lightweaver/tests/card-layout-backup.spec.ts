// The card keeps the SVG and layers alongside the strips and wiring
// in its existing project store. Save to card writes it as a quiet
// second stage, and readCardLayoutBackup brings it back for an install with no
// internet or sign-in. No firmware change: this is the /api/projects/* store.
import { test, expect, type Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { bumpMarker, currentStudioMarker, installReleaseRoutes } from './harness/studioUpdate';
import { readyInstallProject } from './harness/cardSimulator';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { canonicalProjectJson, createProjectEnvelope } from '../src/lib/projectRepository.js';
import { layoutBackupFromProject } from '../src/lib/cardLayoutBackup.js';
import { cardState, LAYOUT_BACKUP_CARD_STATE, MATRIX_PROJECT_ID, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION } from './harness/cardStates';

test.beforeEach(async ({ page }) => {
  // Only the local Studio and the simulator's intercepted routes may respond.
  await page.context().route(url => url.hostname !== 'localhost', route => route.abort('connectionrefused'));
});

async function openStudioOn(page: Page, card: ReturnType<typeof createCardSimulator>, readback?: Promise<void>) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => [], requestPort: async () => { throw new Error('No physical ports in this fixture'); },
    } });
  });
  await card.install(page);
  if (readback) {
    await page.route('**/api/{status,firmware-info}', async route => {
      await readback;
      await route.fallback();
    });
  }
  await page.addInitScript(({ id, firmwareVersion, buildId }: Record<string, string>) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
}

const readBackup = (page: any) => page.evaluate(async () => {
  const { getActiveCardTransportAuthority } = await import('/src/lib/cardTransport.js');
  const { readCardLayoutBackup } = await import('/src/lib/cardLayoutBackup.js');
  const authority = getActiveCardTransportAuthority('lightweaver.local');
  return authority ? readCardLayoutBackup({ authority, card: { capabilities: { ownerNoTouch: 1 } } }) : 'no-authority';
});

function curvedLayout() {
  const card = createCardSimulator(LAYOUT_BACKUP_CARD_STATE);
  const backup = createDefaultProject();
  backup.layout.starterPending = false;
  backup.id = card.state.projectId;
  backup.name = 'Saved curves';
  const envelope = createProjectEnvelope(layoutBackupFromProject(backup), { source: { kind: 'card', cardId: MATRIX_CARD_ID } });
  card.state.projectStore = { projectId: envelope.projectId, head: envelope.contentHash, text: canonicalProjectJson(envelope) };
  return { card, backup };
}

test('Card Home opens the stored layout once before reconstructing straight strips', async ({ page }) => {
  const { card, backup } = curvedLayout();
  await openStudioOn(page, card);
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  await expect.poll(async () => (await draft()).name, { timeout: 17000 }).toBe(backup.name);
  await page.getByRole('button', { name: 'Patterns', exact: true }).click();
  await expect(page.getByTestId('pattern-install-on-card')).toBeVisible();
  const opened = await draft();
  expect(opened.id).toBe(backup.id);
  expect(opened.layout.strips.length).toBe(backup.layout.strips.length);
  expect(opened.origin.kind).toBe('card-partial');
  expect(card.requests.filter(r => r.path === '/api/projects/read')).toHaveLength(1);
  expect(card.requests.some(r => r.method === 'POST' && r.path === '/api/config')).toBe(false);
});

function observeFreshBoot(page: Page, card: ReturnType<typeof createCardSimulator>, resetReason = 3, firstUptime = 4000) {
  Object.assign(card.state, { exactWrites: true, firmwareVersion: '1.9.1', buildNumber: 3500,
    independentLayoutHead: true, resetReason });
  let bootAt = 0;
  const asks: number[] = [];
  const projectHosts: string[] = [];
  page.on('request', request => {
    const { hostname, pathname: path } = new URL(request.url());
    if (!bootAt && path.endsWith('/api/status')) {
      bootAt = Date.now() - firstUptime;
      Object.assign(card.state, { bootedAt: bootAt });
    }
    if (request.method() === 'POST' && path.endsWith('/owner/capability')) asks.push(Date.now() - bootAt);
    if ((request.method() === 'POST' && path.endsWith('/owner/capability'))
      || (request.method() === 'GET' && /\/projects\/(list|read)$/.test(path))) projectHosts.push(hostname);
  });
  const readings: number[] = [];
  page.on('response', async response => {
    if (new URL(response.url()).pathname.endsWith('/api/status') && response.request().method() === 'GET') {
      const status = await response.json().catch(() => null);
      if (status?.cardId === card.state.cardId) readings.push(status.uptimeMs);
    }
  });
  return { asks, readings, projectHosts };
}

// A second profile can first see a software-restarted 3500 while the
// original editor is still writing its layout. A list lookup also asks
// for the one owner permission, even if the viewer never clicks anything.
for (const { previous, firstUptime, station, suffix } of [
  { previous: 'older', firstUptime: 4000, station: undefined, suffix: '' },
  { previous: 'empty', firstUptime: 4000, station: undefined, suffix: '' },
  // The card runs while Wi-Fi reconnects. Its writer still has chunks left
  // when a second profile arrives near, or even after, 12 seconds of uptime.
  { previous: 'empty', firstUptime: 10860, station: undefined, suffix: ' after a late first reading' },
  { previous: 'older', firstUptime: 13200, station: 10000, suffix: ' after a late Wi-Fi join' },
] as const) {
  test('a passive opening after a software restart leaves the layout writer alone with an ' + previous + ' store' + suffix, async ({ page }) => {
    const { card, backup } = curvedLayout();
    const saved = card.state.projectStore!;
    const prior = createCardSimulator(LAYOUT_BACKUP_CARD_STATE);
    card.state.projectStore = previous === 'older' ? prior.state.projectStore : null;
    card.state.stationStartedMs = station;
    const { asks, readings, projectHosts } = observeFreshBoot(page, card, 3, firstUptime);
    const visits = () => card.requests.filter(r => r.method === 'POST' || r.path.startsWith('/api/projects/'));
    await openStudioOn(page, card);
    await expect.poll(() => readings.length).toBeGreaterThan(0);
    expect(readings[0]).toBeGreaterThanOrEqual(firstUptime);
    if (station === undefined) expect(readings[0]).toBeLessThan(12_000);
    const earliest = station !== undefined ? station + 9000 : Math.max(12_000, readings[0] + 6000);
    // Cross the normal pickup retry. This includes both the Card page and
    // the background layout check that runs without user interaction.
    await page.waitForTimeout(1800);
    expect(visits().map(r => r.path)).toEqual([]);
    const wait = page.getByTestId('card-layout-waiting');
    await expect(wait).toHaveText('The card just restarted. The saved layout will be checked shortly.');
    await expect(page.getByTestId('installed-project-open')).toBeEnabled();
    await expect(page.getByTestId('fact-outputs')).toHaveCount(0);
    // The other profile finishes with a different head on the same boot.
    card.state.projectStore = saved;
    await expect.poll(() => visits().map(r => r.path), { timeout: 11_000 }).toEqual([
      '/api/owner/capability', '/api/projects/list', '/api/projects/read',
    ]);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toBeGreaterThanOrEqual(earliest);
    expect(readings.some(age => age >= earliest)).toBe(true);
    // The established name still answers. A station IP in its reply
    // cannot silently move the reader to a different address.
    expect(projectHosts).toEqual(Array(3).fill('lightweaver.local'));
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').name))
      .toBe(backup.name);
    await expect(wait).toHaveCount(0);
    expect(card.frames).toHaveLength(0);
  });
}

for (const entry of ['manual open', 'power-on'] as const) {
  test('an early ' + entry + ' still loads the correct installed copy', async ({ page }) => {
    const { card, backup } = curvedLayout();
    const { asks } = observeFreshBoot(page, card, entry === 'manual open' ? 3 : 1);
    await openStudioOn(page, card);
    if (entry === 'manual open') {
      const open = page.getByTestId('installed-project-open');
      await expect(open).toBeVisible({ timeout: 5000 });
      expect(asks).toEqual([]);
      await open.click();
    }
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').name),
      { timeout: 6000 }).toBe(backup.name);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toBeLessThan(12_000);
    expect(card.requests.filter(r => r.path === '/api/projects/read')).toHaveLength(1);
    expect(card.requests.some(r => r.path === '/api/config' && r.method === 'POST')).toBe(false);
    expect(card.frames).toHaveLength(0);
  });
}

for (const mode of ['hidden', 'prerender'] as const) {
  test('a ' + mode + ' opening waits for visibility before asking for the card layout', async ({ page }) => {
    const { card, backup } = curvedLayout();
    Object.assign(card.state, { exactWrites: true, firmwareVersion: '1.9.1', buildNumber: 3500 });
    await page.addInitScript(mode => {
      if (window !== top) return;
      Object.defineProperties(document, {
        hidden: { configurable: true, value: true },
        visibilityState: { configurable: true, value: 'hidden' },
        prerendering: { configurable: true, value: mode === 'prerender' },
      });
    }, mode);
    await openStudioOn(page, card);
    await expect.poll(() => card.requests.some(r => r.path === '/api/status')).toBe(true);
    // A project permission on 3500 replaces the other window's permission.
    // Stay hidden past the ordinary 1.5 s pickup retry, even on a new boot.
    await page.waitForTimeout(1800);
    const visits = () => card.requests.filter(r => r.method === 'POST' || r.path.startsWith('/api/projects/'));
    expect(visits().map(r => r.path)).toEqual([]);
    await page.evaluate(() => {
      for (const key of ['hidden', 'visibilityState', 'prerendering']) Reflect.deleteProperty(document, key);
      document.dispatchEvent(new Event('prerenderingchange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const loaded = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
    await expect.poll(loaded, { timeout: 12000 }).toMatchObject({
      id: backup.id, name: backup.name, origin: { kind: 'card-partial' },
    });
    expect(visits().map(r => r.path)).toEqual(['/api/owner/capability', '/api/projects/list', '/api/projects/read']);
    expect(card.frames).toHaveLength(0);
  });
}

test('Card Home shows one opening message while reading the project without a sign-in step', async ({ page }) => {
  const { card, backup } = curvedLayout();
  const pins = [15, 17, 18, 21];
  card.state.explicitOutputs = pins.map((pin, index) => ({
    id: 'out' + index, pin, pixels: index === 0 ? card.state.pixels - 30 : 10, segments: [],
  }));
  card.state.pin = pins[0];
  const release = card.holdNextReply('/api/projects/read');
  try {
    await openStudioOn(page, card);
    await expect.poll(() => card.requests.some(r => r.path === '/api/projects/read')).toBe(true);
    await expect(page.getByTestId('installed-project-opening')).toHaveText('Opening the project on this card…', { timeout: 1800 });
    const lights = page.getByTestId('setup-identity-lights');
    await expect(lights).toContainText(String(card.state.pixels));
    for (const pin of pins) await expect(lights).toContainText('GPIO ' + pin);
    for (const id of ['first-run-guide', 'card-project-link-primary', 'installed-project-open', 'board-setup-connect', 'fact-lights', 'fact-outputs']) {
      await expect(page.getByTestId(id)).toHaveCount(0, { timeout: 500 });
    }
  } finally { release(); }
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').name), { timeout: 12000 }).toBe(backup.name);
  await expect(page.getByTestId('installed-project-opening')).toHaveCount(0);
  expect(card.requests.filter(r => r.path === '/api/projects/read')).toHaveLength(1);
});

async function whileCheckingSavedCard(page: Page, card: ReturnType<typeof createCardSimulator>, check?: () => Promise<void>) {
  const backup = createDefaultProject();
  backup.layout.starterPending = false;
  backup.id = card.state.projectId;
  backup.name = 'Saved curves';
  await page.addInitScript(({ project, id, revision, fingerprint }) => {
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({
      version: 2, dirty: false, installation: {
        cardId: id, projectRevision: revision, projectFingerprint: fingerprint, studioFingerprint: fingerprint,
      },
    }));
    localStorage.setItem('lw_card_resume_place_v1:' + id, '#screen=layout');
  }, { project: backup, id: MATRIX_CARD_ID, revision: card.state.projectRevision, fingerprint: card.state.projectFingerprint });
  let release!: () => void;
  const readback = new Promise<void>(resolve => { release = resolve; });
  try {
    await openStudioOn(page, card, readback);
    await expect(page.getByTestId('card-workspace-heading')).toBeVisible();
    await expect(page.getByTestId('card-link-status')).toHaveAccessibleName(/Connecting|Checking card/i);
    await expect(page).toHaveURL(/#screen=card&section=overview$/);
    await expect(page.getByTestId('card-resuming')).toBeVisible();
    await check?.();
  } finally { release(); }
}

test('bare return to Layout keeps USB available without flashing setup or reset during verification', async ({ page }) => {
  const card = createCardSimulator(cardState('installed-match'));
  // The final URL alone missed the one-frame reset invitation during resume.
  await page.addInitScript(() => {
    const watch = () => {
      const transient = document.querySelectorAll('[data-testid="card-page-canvas"], [data-testid="fact-health-offline"], .card-reset-review');
      if (Array.from(transient).some(el => el.getClientRects().length)) (window as any).__resumeFlash = true;
      if (!location.hash.startsWith('#screen=layout')) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await whileCheckingSavedCard(page, card, async () => {
    await expect(page.getByRole('heading', { name: 'Choose a project' })).toHaveCount(0, { timeout: 500 });
    await expect(page.getByRole('button', { name: 'Flash card and start fresh' })).toHaveCount(0);
    await expect(page.getByText('Not connected', { exact: true })).not.toBeVisible();
    await page.getByRole('button', { name: 'USB or another card' }).click({ timeout: 1200 });
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Find this card over USB' })).toBeEnabled();
    await page.keyboard.press('Escape');
  });
  await expect(page).toHaveURL(/#screen=layout$/);
  await expect(page.getByTestId('project-name-edit')).toContainText('Saved curves');
  expect(await page.evaluate(() => Boolean((window as any).__resumeFlash))).toBe(false);
  expect(card.requests.filter(r => !['GET', 'OPTIONS'].includes(r.method))).toEqual([]);
});

test('bare return to Layout clears progress and keeps the project when the saved card is offline', async ({ page }) => {
  const card = createCardSimulator(cardState('installed-match'));
  card.goOffline();
  await whileCheckingSavedCard(page, card);
  await expect(page.getByTestId('card-resuming')).toHaveCount(0);
  await expect(page.getByTestId('setup-identity-connection')).toContainText(/Disconnected|Not connected|Not reachable|Offline/i);
  await expect(page.getByRole('button', { name: 'Continue Saved curves' })).toBeEnabled();
  await expect(page.getByTestId('installed-control-open')).toHaveCount(0);
  expect(card.requests.filter(r => !['GET', 'OPTIONS'].includes(r.method))).toEqual([]);
});

test('bare return to Layout never resumes or issues commands for a different card', async ({ page }) => {
  const card = createCardSimulator(cardState('installed-match'), { cardId: 'lw-other-matrix-card' });
  await whileCheckingSavedCard(page, card);
  await expect(page.getByTestId('card-resuming')).toHaveCount(0);
  await expect(page.getByTestId('setup-identity-connection')).toBeEnabled();
  await expect(page).toHaveURL(/#screen=card&section=overview$/);
  await expect(page.getByTestId('installed-control-open')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1')!).id)).toBe(MATRIX_CARD_ID);
  expect(card.requests.filter(r => !['GET', 'OPTIONS'].includes(r.method))).toEqual([]);
});

test('Patterns keeps the saved layout when the first backup read is lost during opening', async ({ page }) => {
  const { card, backup } = curvedLayout();
  const release = card.holdNextReply('/api/projects/list');
  card.respondThenDrop('/api/projects/read');
  try {
    await openStudioOn(page, card);
    await expect(page.getByTestId('installed-project-opening')).toBeVisible();
    await page.getByRole('button', { name: 'Patterns', exact: true }).click();
  } finally { release(); }
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').name), { timeout: 12000 }).toBe(backup.name);
  await expect(page.getByTestId('pattern-install-on-card')).toBeVisible();
  expect(card.requests.filter(r => r.path === '/api/projects/list')).toHaveLength(1);
  expect(card.requests.filter(r => r.path === '/api/projects/read')).toHaveLength(2);
  expect(card.requests.some(r => r.method === 'POST' && r.path === '/api/config')).toBe(false);
});

test('leaving Card Home mid-read keeps a later browser edit', async ({ page }) => {
  const { card } = curvedLayout();
  const release = card.holdNextReply('/api/projects/read');
  try {
    await openStudioOn(page, card);
    await expect.poll(() => card.requests.some(r => r.path === '/api/projects/read')).toBe(true);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    await page.getByTestId('project-name-edit').click({ timeout: 2100 });
    const name = page.getByTestId('project-name-input');
    await name.fill('New sketch');
    await name.press('Enter');
  } finally { release(); }
  await page.waitForTimeout(1300);
  await expect(page.getByTestId('project-name-edit')).toContainText('New sketch');
});

test('a clear empty reply is shared until the backup changes', async ({ page }) => {
  const card = createCardSimulator({ ...cardState('installed-match'), ownerNoTouch: true });
  await openStudioOn(page, card);
  const count = () => card.requests.filter(request => request.path === '/api/projects/list').length;
  await expect.poll(count, { timeout: 15000 }).toBe(1);
  // Cover two of the old 1.5 s polling intervals and another explicit reader.
  await page.waitForTimeout(3200);
  const readAgain = (invalidate: boolean) => page.evaluate(async refresh => {
    const { readCardBackupOnce, forgetCardBackupReads } = await import('/src/v3/CardPickup.jsx');
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    if (refresh) forgetCardBackupReads();
    return readCardBackupOnce(getCardLinkState());
  }, invalidate);
  expect(await readAgain(false)).toBeNull();
  expect(count()).toBe(1);
  expect(await readAgain(true)).toBeNull();
  expect(count()).toBe(2);
});

const installedDrawing = {
  svgText: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L6 8"/></svg>',
  layers: [{ layerId: 'art', name: 'Diagonal', pathData: 'M0 0L6 8', svgLength: 10 }],
  layerOrder: [{ type: 'layer', id: 'art' }],
};

async function readyManualInstall(page: Page, exact = false) {
  // Firmware 3500 starts with an empty project store even when a pattern
  // is installed. Its playback fingerprint is never the saved layout head.
  const card = createCardSimulator({ ...cardState('installed-match'), ownerNoTouch: true }, { independentLayoutHead: exact });
  if (exact) Object.assign(card.state, { exactWrites: true, firmwareVersion: '1.9.1', buildNumber: 3500 });
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId, exact }) => {
    if (window !== window.top) return;
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId, ...(exact && { exactWritesRequired: true }) }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: exact ? '1.9.1' : MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID, exact });
  const project = await readyInstallProject(page, edited => {
    edited.id = MATRIX_PROJECT_ID;
    edited.name = 'Matrix piece';
    Object.assign(edited.layout, structuredClone(installedDrawing));
    edited.devices.standaloneController.led.type = 'WS2812B';
    edited.devices.standaloneController.led.maxMilliamps = 2000;
  });
  // Match the card's installed topology to this project so Save to card is a plain write.
  const prepared = prepareCardDeployment({
    projectId: project.id, projectName: project.name, projectRevision: 0, strips: project.layout.strips,
    patchBoard: project.layout.patchBoard, wiring: project.layout.wiring, standaloneController: project.devices.standaloneController,
  });
  card.state.explicitOutputs = prepared.config.led.outputs;
  card.state.pin = prepared.config.led.outputs[0].pin;
  card.state.pixels = prepared.config.led.pixels;
  expect(card.state.projectStore).toBeNull();
  return card;
}

test('Save to card writes a layout-only backup including the SVG and reads it back', async ({ page }) => {
  const card = await readyManualInstall(page);
  await page.getByTestId('layout-send-to-card').click();
  await expect(page.getByText(/Installed revision .* on card/)).toBeVisible({ timeout: 30000 });
  await expect.poll(() => card.state.projectStore?.projectId, { timeout: 30000 }).toBe(MATRIX_PROJECT_ID);
  const stored = JSON.parse(card.state.projectStore!.text);
  expect(stored.project.backup.kind).toBe('layout-only');
  expect(stored.project.layout).toMatchObject(installedDrawing);
  expect(stored.project.layout.strips.length).toBeGreaterThan(0);
  expect(card.state.projectStore!.text.length).toBeLessThan(768 * 1024);

  await expect.poll(async () => (await readBackup(page))?.projectId, { timeout: 15000 }).toBe(MATRIX_PROJECT_ID);
  const found = await readBackup(page);
  expect(found.project.backup.kind).toBe('layout-only');
  expect(found.project.layout).toMatchObject(installedDrawing);
  expect(found.owner).toBeNull();
  expect(found.head).toBe(card.state.projectStore!.head);
});

for (const [route, button] of [
  ['direct Card install', 'layout-send-to-card'],
  ['editable project in Settings', 'save-project-to-card'],
] as const) test(route + ' defers a new Studio release through the copy readback', async ({ page }) => {
  test.setTimeout(90000);
  const marker = currentStudioMarker();
  await installReleaseRoutes(page, marker);
  const card = await readyManualInstall(page, true);
  const posts = (path: string) => card.requests.filter(row => row.method === 'POST' && row.path === path);
  if (button === 'save-project-to-card') {
    await page.evaluate(() => { window.location.hash = '#screen=card&section=settings'; });
    await expect(page.getByTestId(button)).toBeEnabled();
  }
  const chip = page.getByTestId('studio-freshness');
  await expect(chip).toHaveClass(/is-current/);
  // Record an attempted navigation without losing the running save on a regression.
  await page.evaluate(() => {
    const tab = window as any;
    tab.reloads = 0;
    tab.__LW_STUDIO_RELOAD_FOR_TEST__ = () => { tab.reloads++; };
  });
  const reloads = () => page.evaluate(() => (window as any).reloads);
  const releaseCommit = card.holdNextReply('/api/projects/commit');
  let readStarted = false;
  let releaseRead!: () => void;
  const gate = new Promise<void>(resolve => { releaseRead = resolve; });
  await page.route('**/api/projects/read?**', async route => {
    if (route.request().method() === 'GET' && posts('/api/projects/commit').length) {
      readStarted = true;
      await gate;
    }
    return route.fallback();
  });
  try {
    await page.getByTestId(button).click();
    await expect.poll(() => card.state.projectStore?.projectId, { timeout: 30000 }).toBe(MATRIX_PROJECT_ID);
    expect(posts('/api/projects/commit')).toHaveLength(1);
    bumpMarker(marker);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    // The card publishes its first layout head before the delayed response.
    // Seeing our upload in status is neither proof of the commit nor a takeover.
    await Promise.all([
      page.waitForTimeout(7600), // 5 s idle plus a 2 s check
      expect.poll(() => page.evaluate(async () => {
        const { getCardLinkState } = await import('/src/lib/cardLink.js');
        return getCardLinkState().readiness?.projectHead;
      }), { timeout: 12000 }).toBe(card.state.projectStore!.head),
    ]);
    expect(await reloads(), 'the upload has not returned its commit receipt').toBe(0);
    releaseCommit();
    await expect.poll(() => readStarted, { timeout: 5000 }).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(2200);
    expect(await reloads(), 'the independent readback is still outstanding').toBe(0);
    const reply = page.waitForResponse(response => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/projects/read');
    releaseRead();
    const response = await reply;
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual(JSON.parse(card.state.projectStore!.text));
  } finally {
    releaseCommit();
    releaseRead();
  }
  await expect.poll(reloads, { timeout: 16000 }).toBe(1);
  if (button === 'save-project-to-card') {
    await expect(page.getByTestId('settings-card-status')).toContainText('Editable project saved and verified.');
  } else {
    await expect(page.getByText(/Studio could not verify the offline layout copy\./)).toHaveCount(0);
    await page.goto('/#screen=card&section=support&tool=connection-log', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('card-action-summary')).toContainText('Playback saved. Offline layout verified.');
  }
  expect(posts('/api/config')).toHaveLength(button === 'layout-send-to-card' ? 1 : 0);
  expect(posts('/api/projects/commit')).toHaveLength(1);
});

for (const refused of [false, true]) {
  test(`manual Card save reports one playback and its own ${refused ? 'refused' : 'verified'} layout readback`, async ({ page }) => {
    const card = await readyManualInstall(page, true);
    const writes = (path: string) => card.requests.filter(r => r.method === 'POST' && r.path === path);
    // The install has committed the layout. Only the writer's own final GET
    // counts as proof. A later menu refresh must never repair that receipt.
    let reads = 0;
    await page.route('**/api/projects/read**', async route => {
      const request = route.request();
      if (request.method() !== 'GET' || !card.state.projectStore || !writes('/api/projects/commit').length) return route.fallback();
      const headers = request.headers();
      if (headers['x-lightweaver-expected-head'] !== card.state.projectStore.head) return route.fallback();
      expect(headers['x-lightweaver-card-id']).toBe(MATRIX_CARD_ID);
      expect(headers['x-lightweaver-boot-id']).toBe(card.state.bootId);
      expect(new URL(request.url()).searchParams.get('id')).toBe(MATRIX_PROJECT_ID);
      if (++reads === 1 && refused) {
        return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' },
          json: { ok: false, error: 'owner capability rejected' } });
      }
      return route.fallback();
    });
    await page.getByTestId('layout-send-to-card').click();
    await expect.poll(() => reads, { timeout: 30000 }).toBeGreaterThan(0);
    const install = page.getByText(/Installed revision .* on card/);
    await expect(install).toBeVisible();
    const warning = page.getByText(/Studio could not verify the offline layout copy\./);
    const caution = page.getByTestId('card-layout-warning');
    if (refused) {
      await expect(warning).toBeVisible();
      await expect(install).not.toContainText('Studio could not verify');
      await expect(caution).toHaveRole('status');
      await expect(caution.locator('.lwui-card-warning')).toHaveText('Studio could not verify the offline layout copy.');
      await expect(caution).toBeVisible();
      // A verified playback install cannot also vouch for a refused layout.
      const identity = page.getByTestId('setup-identity-installed');
      await expect(identity).toBeVisible();
      await expect(identity).toContainText('Playback matches. Keep the original project until the layout is verified.');
    } else {
      await expect(warning).toHaveCount(0);
      await expect(caution).toHaveCount(0);
      await expect(page.getByTestId('setup-identity-installed')).toHaveText('The open project matches the card.');
    }
    await page.goto('/#screen=card&section=support&tool=connection-log', { waitUntil: 'domcontentloaded' });
    const result = refused ? 'Playback saved. Offline layout · request refused · reading the copy back'
      : 'Playback saved. Offline layout verified.';
    await expect(page.getByTestId('card-action-summary')).toContainText(result, { timeout: 6000 });
    const report = await page.getByTestId('card-action-text').inputValue();
    const receipts = report.split('\n').filter(line => line.includes(' · save · '));
    const saved = receipts.filter(line => line.includes(' · ok · ') && line.endsWith(' · stored'));
    expect(saved).toHaveLength(1);
    const click = saved[0].match(/#\d+ ·/)?.[0];
    expect(click).toBeTruthy();
    const layout = receipts.filter(line => line.includes(' · layout · '));
    expect(layout).toHaveLength(1);
    expect(layout[0]).toContain(click!);
    expect(layout[0]).toContain(result);
    for (const key of [MATRIX_CARD_ID, MATRIX_PROJECT_ID, card.state.bootId, card.state.projectStore!.head]) {
      expect(report).not.toContain(key);
    }
    expect(writes('/api/config')).toHaveLength(1);
    expect(writes('/api/projects/commit')).toHaveLength(1);
    expect(card.frames).toHaveLength(0);
  });
}

for (const [mode, name] of [
  ['normal', 'saving in Patterns updates the offline layout for the next browser with one config write'],
  ['edit', 'edits while saving the offline layout stay unsaved'],
  ['lost', 'one lost final layout read recovers after saving in Patterns without rewriting'],
  ['warming', 'a verified restart can report the new project before it is ready to save the offline copy'],
  ['stalled', 'a stalled verification GET recovers the exact offline copy before the save expires'],
  ['refused', 'a refused final read warns about the unverified offline layout without rewriting'],
  ['status', 'a status poll sees the new layout before the exact commit reply in Patterns'],
] as const) test(name, async ({ page }) => {
  const editWhileSaving = mode === 'edit';
  const card = createCardSimulator({ ...cardState('installed-match'), ownerNoTouch: true });
  const earlyStatus = mode === 'status';
  const exact = earlyStatus || mode === 'lost' || mode === 'warming' || mode === 'stalled' || mode === 'refused';
  if (exact) Object.assign(card.state, { exactWrites: true, firmwareVersion: '1.9.1', buildNumber: 3500 });
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId, exact }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId, ...(exact && { exactWritesRequired: true }) }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: exact ? '1.9.1' : MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID, exact });
  const project = await readyInstallProject(page, edited => {
    edited.id = MATRIX_PROJECT_ID;
    edited.name = 'Matrix piece';
    if (mode === 'normal' || mode === 'lost') Object.assign(edited.layout, structuredClone(installedDrawing));
    edited.devices.standaloneController.led.type = 'WS2812B';
    edited.devices.standaloneController.led.maxMilliamps = 2000;
  });
  const prepared = prepareCardDeployment({
    projectId: project.id, projectName: project.name, strips: project.layout.strips,
    patchBoard: project.layout.patchBoard, wiring: project.layout.wiring, standaloneController: project.devices.standaloneController,
  });
  card.state.explicitOutputs = prepared.config.led.outputs;
  card.state.pin = prepared.config.led.outputs[0].pin;
  card.state.pixels = prepared.config.led.pixels;
  await page.getByTestId('layout-send-to-card').click();
  await expect.poll(() => card.state.projectStore?.projectId, { timeout: 30000 }).toBe(MATRIX_PROJECT_ID);
  const firstHead = card.state.projectStore!.head;
  // The simulator sets its head before the browser gets the commit reply.
  // Open Patterns only after Studio has verified this exact first installation.
  await expect.poll(() => page.evaluate(async () => {
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    const link = getCardLinkState();
    return { id: link.card?.id, boot: link.validatedBootId, head: link.layoutBackup?.verifiedHead,
      fingerprint: link.readiness?.projectFingerprint, revision: link.readiness?.projectRevision };
  })).toEqual({ id: MATRIX_CARD_ID, boot: card.state.bootId, head: firstHead,
    fingerprint: card.state.projectFingerprint, revision: card.state.projectRevision });
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config').length;
  const before = writes();
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await page.getByTestId('pattern-tile-plasma').click();
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeEnabled({ timeout: 15000 });
  const commits = () => card.requests.filter(r => r.path === '/api/projects/commit').length;
  const beforeCommits = commits();
  const firstBoot = card.state.bootId;
  const start = card.requests.length;
  const readiness: boolean[] = [];
  if (mode === 'warming') {
    // Pin the existing 1.5 s startup phase to the first returned firmware
    // report. Slower runners can otherwise miss that whole interval.
    let returned = false;
    page.on('response', async response => {
      const path = new URL(response.url()).pathname;
      if (!response.ok() || !['/api/status', '/api/firmware-info'].includes(path)) return;
      const state = await response.json().catch(() => null);
      if (!state?.bootId || state.bootId === firstBoot || state.bootId !== card.state.bootId) return;
      if (path === '/api/firmware-info' && !returned) {
        returned = true;
        Object.assign(card.state, { bootingUntil: Date.now() + 1_500 });
      }
      if (returned && path === '/api/status') readiness.push(state.commandReady);
    });
  }
  let committedHead = '';
  const checks: string[] = [];
  let releaseRefresh: (() => void) | undefined;
  if (exact) {
    card.setRestartSilence(process.env.LW_PRACTICE_TIMING === 'real' ? 14_000 : 900);
    await page.evaluate(() => {
      let warned = false;
      const observer = new MutationObserver(() => {
        const text = document.querySelector('[data-testid="pattern-card-status"]')?.textContent;
        if (text?.includes('The offline layout copy was not refreshed.')) warned = true;
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      (window as any).__sawLayoutWarning = () => warned;
    });
    // Observe only the writer's verification of this head. A later Card
    // screen read through another permission cannot stand in for it.
    await page.route('**/api/projects/read**', async route => {
      const req = route.request(), h = req.headers();
      const generation = h['x-lightweaver-operation-generation'];
      if (!committedHead || req.method() !== 'GET' || h['x-lightweaver-expected-head'] !== committedHead
        || (checks.length && generation !== checks[0])) return route.fallback();
      expect(new URL(req.url()).searchParams.get('id')).toBe(MATRIX_PROJECT_ID);
      expect(h['x-lightweaver-card-id']).toBe(MATRIX_CARD_ID);
      expect(h['x-lightweaver-boot-id']).toBe(card.state.bootId);
      expect(Number(generation)).toBeGreaterThan(0);
      checks.push(generation);
      if (mode === 'stalled' && checks.length === 1) {
        // Keep the first verification unanswered. Only Studio's own
        // deadline may start a second read, never another write.
        return;
      }
      if (mode === 'refused') return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: false } });
      return route.fallback();
    });
  }
  const release = card.holdNextReply('/api/projects/commit');
  try {
    await save.click();
    await expect.poll(() => writes(), { timeout: 20000 }).toBe(before + 1);
    await expect.poll(() => card.state.projectStore?.head, { timeout: 30000 }).not.toBe(firstHead);
    await expect(save).toBeDisabled();
    await expect(save).toHaveAttribute('data-save-state', 'saving');
    // Menu refreshes can share the writer's generation and ask for the
    // same head repeatedly while the first GET stalls. Hold every new list
    // until verification finishes. The writer goes straight to read.
    if (exact) {
      const refresh = new Promise<void>(resolve => { releaseRefresh = resolve; });
      page.once('close', releaseRefresh!);
      await page.route('**/api/projects/list**', async route => {
        if (route.request().method() === 'GET') await refresh;
        await route.fallback();
      });
    }
    if (earlyStatus) {
      // Wait for a real Studio poll. The practice card has already advanced
      // the saved head, but Chrome still has no receipt for the upload.
      await expect.poll(() => page.evaluate(async () => {
        const { getCardLinkState } = await import('/src/lib/cardLink.js');
        return getCardLinkState().readiness?.projectHead;
      }), { timeout: 11000 }).toBe(card.state.projectStore!.head);
      await expect(save).toHaveAttribute('data-save-state', 'saving');
    }
    committedHead = card.state.projectStore!.head;
    if (mode === 'normal' || mode === 'lost') {
      expect(JSON.parse(card.state.projectStore!.text).project.layout).toMatchObject(installedDrawing);
    }
    if (mode === 'lost') card.respondThenDrop('/api/projects/read');
    if (editWhileSaving) await page.getByTestId('pattern-tile-ocean').click({ timeout: 2000 });
  } finally { release(); }
  await expect(save).toBeEnabled(mode === 'stalled' ? { timeout: 14_000 } : {});
  // When the card can store automatically the control reports live
  // playback. Its save state (and the readback below) proves persistence.
  await expect(save).toHaveAttribute('data-save-state', editWhileSaving ? 'differs' : 'on-card', { timeout: 2_000 });
  if (mode === 'normal') {
    // A save can complete while an earlier status poll still describes
    // the prior installation. A false project warning must not survive.
    await expect(page.getByRole('alert').filter({ hasText: 'Open Card and verify that this exact Studio project' })).toHaveCount(0);
  }
  if (exact) {
    const warned = () => page.evaluate(() => (window as any).__sawLayoutWarning());
    const verified = () => page.evaluate(async () => {
      const { getCardLinkState } = await import('/src/lib/cardLink.js');
      return getCardLinkState().layoutBackup?.verifiedHead;
    });
    if (mode === 'refused') {
      await expect.poll(warned).toBe(true);
      expect(await verified()).not.toBe(committedHead);
    } else {
      await expect.poll(verified).toBe(committedHead);
      expect(await warned()).toBe(false);
    }
    expect(card.state.bootId).not.toBe(firstBoot);
    if (mode === 'warming') {
      expect(readiness).toContain(false);
      expect(readiness.slice(readiness.indexOf(false) + 1)).toContain(true);
    }
    const posts = card.requests.slice(start).filter(r => r.method === 'POST');
    expect(posts.filter(r => r.path === '/api/reboot')).toHaveLength(1);
    expect(posts.find(r => r.path === '/api/projects/commit')?.exact).toEqual({ cardId: MATRIX_CARD_ID, bootId: card.state.bootId });
    releaseRefresh?.();
    expect(checks).toHaveLength(mode === 'lost' || mode === 'stalled' ? 2 : 1);
    expect(commits() - beforeCommits).toBe(1);
    if (mode === 'refused') {
      await page.goto('/#screen=card&section=support&tool=connection-log', { waitUntil: 'domcontentloaded' });
      const log = page.getByTestId('card-action-text');
      await expect(log).toBeVisible();
      const receipts = (await log.inputValue()).split('\n');
      const stored = receipts.filter(line => line.includes(' · save · ok · ') && line.endsWith(' · stored')).at(-1);
      const number = stored?.match(/#\d+ ·/)?.[0];
      expect(number).toBeTruthy();
      const copy = receipts.filter(line => number && line.includes(number) && line.includes(' · save · layout · '));
      expect(copy).toHaveLength(1);
      expect(copy[0]).toContain('Playback saved. Offline layout · request refused · reading the copy back');
      expect(copy[0]).toMatch(/Studio [1-9]\d*/);
      expect(receipts).toContain('Last issue · preceding 30 seconds');
      await expect(page.getByTestId('card-action-summary')).toContainText('Playback saved. Offline layout · request refused · reading the copy back');
      for (const secret of [MATRIX_CARD_ID, MATRIX_PROJECT_ID, firstBoot, committedHead]) expect(copy[0]).not.toContain(secret);
      expect(commits() - beforeCommits).toBe(1);
      expect(writes()).toBe(before + 1);
      return;
    }
  }
  if (editWhileSaving) {
    // Live playback can return before the previous write is acknowledged.
    // The new look must remain selected without claiming it was stored.
    await expect(page.getByTestId('pattern-tile-ocean')).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toHaveText(/^(Save to card|The piece follows your screen)$/);
    if (await save.innerText() === 'The piece follows your screen') {
      await expect(save).toHaveAttribute('title', /after two quiet minutes/);
    }
  }
  if (!editWhileSaving) {
    await page.getByTestId('pattern-tile-ocean').click();
    await expect(save).toHaveAttribute('data-save-state', 'differs', { timeout: 2000 });
  }
  const updated = await readBackup(page);
  expect(updated.projectId).toBe(MATRIX_PROJECT_ID);
  expect(updated.project.backup.kind).toBe('layout-only');
  expect(updated.project.devices.standaloneController.defaultLook.patternId).toBe('plasma');
  expect(writes()).toBe(before + 1);
});

test('a card that already holds a backup hands it back with its owner', async ({ page }) => {
  const card = createCardSimulator(LAYOUT_BACKUP_CARD_STATE);
  await openStudioOn(page, card);
  await expect.poll(() => page.evaluate(async () => {
    const { getActiveCardTransportAuthority } = await import('/src/lib/cardTransport.js');
    return !!getActiveCardTransportAuthority('lightweaver.local');
  }), { timeout: 30000 }).toBe(true);
  const found = await readBackup(page);
  expect(found.project.name).toBe('Gallery Lotus');
  expect(found.owner).toEqual({ accountId: 'adrian', name: 'Adrian' });
});
