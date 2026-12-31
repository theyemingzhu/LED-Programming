import { createServer } from 'node:http';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { cardState } from './harness/cardStates';
import { addColumn, activeColumnId, columnView } from '../src/lib/compColumns.js';
import { addOverlay } from '../src/lib/overlays.js';
import { normalizeGroupings, playWholeLook } from '../src/lib/groupings.js';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';
import { LibraryFixture } from './harness/libraryFixture';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { createPracticeCard, defaultTimingName } from './harness/practiceTiming';
import { openCardFromBar } from './harness/cardTab';
import { useOwnerLayout } from './harness/ownerLayout';
import { answerFirstInstallCheck } from './ux/drivers';
import { bumpMarker, currentStudioMarker, installReleaseRoutes } from './harness/studioUpdate';

test.describe.configure({ timeout: 90_000 });
const TREE_ID = 'lw-012345667788';

// A synthetic 708-pixel tree, one live section on each output. This runs the
// real compositor, isolation service and HTTP frame protocol against a local
// practice card. For the quiet-save checks, install the original on an
// empty practice card so Studio has a real receipt for this exact drawing.
export async function tree(page: Page, groupUrl?: string, { wholePlasma = false, firstSave = false, overlays = 'none', packedHttpFrames = false } = {},
  firstLayoutCommit?: Promise<void>) {
  const id = groupUrl ? 'lw-40402bad4f7c' : TREE_ID;
  const host = groupUrl ? '192.168.18.70' : 'lightweaver.local';
  const pins = [15, 16, 17, 18];
  const perStrip = firstSave ? 12 : 177;
  const spec = {
    ...cardState('playing'), pin: 15, pixels: 708, patternBank: 3, lookZoneSets: true,
    ownerNoTouch: true, exactWrites: true, studioStreamPriority: true,
    ...(groupUrl && { projectId: 'lwproj-tree', projectName: 'Tree', stationIp: host }),
  };
  const project = createDefaultProject();
  project.id = spec.projectId;
  project.name = spec.projectName;
  project.layout.starterPending = false;
  project.layout.strips = pins.map((pin, i) => {
    const pixels = Array.from({ length: perStrip }, (_, index) => ({
      x: 90 + 110 * i + 15 * Math.sin(index / 9), y: 20 + index * 2,
    }));
    return { ...project.layout.strips[0], id: `s${pin}`, name: `Branch ${pin}`, pixelCount: pixels.length, pixels,
      pathData: `M ${pixels.map(point => `${point.x.toFixed(1)} ${point.y}`).join(' L ')}` };
  });
  project.layout.symmetryOfferDismissed = true;
  project.layout.wiring = {
    version: 1,
    outputs: firstSave ? [{ id: 'out1', name: 'GPIO 18', pin: 18, runIds: pins.map(pin => `run-s${pin}`) }]
      : pins.map(pin => ({ id: `out${pin}`, name: `GPIO ${pin}`, pin, runIds: [`run-s${pin}`] })),
    runs: pins.map(pin => ({ id: `run-s${pin}`, type: 'strip', source: { stripId: `s${pin}`, from: 0, to: perStrip - 1 },
      directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null })),
  };
  project.layout.groupings = {
    version: 3, activeId: 'g1', swatches: {},
    groupings: [{ id: 'g1', name: 'By GPIO', seeded: true, stripLooks: {},
      layers: pins.map(pin => ({ id: `p${pin}`, name: firstSave ? `Branch ${pin}` : `GPIO ${pin}`, mirrorOf: null,
        look: { swatchId: 'fire' }, children: [{ stripId: `s${pin}` }] })),
    }],
  };
  if (firstSave) {
    // Install the comp before editing it. Keep the stored wiring and the
    // set of sections identical throughout this look-only journey.
    const grouping = normalizeGroupings(project.layout.groupings, project.layout.strips);
    const testComp = addColumn(grouping, 'g1', { name: 'TEST' }).state;
    project.layout.groupings = playWholeLook(testComp, 'g1', { swatchId: 'ocean' });
  }
  if (overlays !== 'none') {
    let state = normalizeGroupings(project.layout.groupings, project.layout.strips);
    const copy = (grouping: typeof state) => addColumn(grouping, 'g1', { name: 'TEST' }).state;
    if (overlays === 'separate') state = copy(state);
    state = addOverlay(state, 'g1', { name: 'Cloud', picture: { swatchId: 'aurora' }, blend: 'add', amount: 0.4, targets: ['layer:p16'] }).state;
    state = addOverlay(state, 'g1', { name: 'Mask', picture: { swatchId: 'fire' }, blend: 'shape' }).state;
    project.layout.groupings = overlays === 'shared' ? copy(state) : state;
  }
  const startingCard = firstSave ? {
    ...spec, ...cardState('factory-blank'), frameReadback: true, symmetrySides: true,
  } : spec;
  const { card } = createPracticeCard(startingCard, {
    cardId: id,
    packedHttpFrames,
    timing: firstSave ? defaultTimingName() : 'real', overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
    restartAfterSaveMs: firstSave ? (defaultTimingName() === 'real' ? 14_200 : 600) : undefined,
    initialOutputs: firstSave ? undefined : pins.map(pin => ({ id: `out${pin}`, pin, pixels: 177,
      segments: [{ id: `run-s${pin}`, count: 177, direction: 'forward' }] })),
    previewPlayback: { syncZones: false, zones: [] },
  });
  if (firstSave) card.state.explicitOutputs = [];
  let second: typeof card | undefined;
  if (groupUrl) {
    await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
    await installHttpsStudio(page, groupUrl);
    const library = new LibraryFixture('owner');
    await library.install(page);
    const place = library.seedPlace('Art Studio');
    const other = { ...createDefaultProject(), id: 'lwproj-mandala', name: 'Mandala' };
    const otherHost = '192.168.18.22';
    const otherId = 'lw-283e4e8fee68';
    const linked = [project, other].map((piece, position) => {
      const address = position ? otherHost : host;
      const cardId = position ? otherId : id;
      const saved = library.seed(piece.name, { revisions: [piece] });
      const row = library.seedAccountCard({ cardId, address });
      Object.assign(row, { projectId: piece.id, projectTitle: piece.name });
      return library.seedArtwork({ placeId: place.id, name: piece.name, projectId: saved.id, position, cardId,
        cardAddress: address, installedRevision: 1, publishedRevision: 1 }).id;
    });
    library.placeLinks.set(place.id, linked);
    second = createPracticeCard({ ...cardState('installed-different'), projectId: other.id, projectName: other.name,
      stationIp: otherHost, exactWrites: true, ownerNoTouch: true }, {
      timing: 'real', cardId: otherId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
      previewPlayback: { syncZones: false, zones: [] },
    }).card;
    second.state.bootId = 'boot-mandala-1';
    await second.install(page, [otherHost]);
    await allowLocalNetwork(page);
  }
  await card.install(page, groupUrl ? [host] : undefined);
  await page.addInitScript(({ project, identity }) => {
    if (window.top !== window || localStorage.getItem('lw_autosave_v3')) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', identity.address);
    localStorage.setItem('lw_chip_card_host', identity.address);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_layout_lights_down_v1', 'off');
  }, { project, identity: { version: 1, id, address: host, firmwareVersion: spec.firmwareVersion,
    buildId: spec.buildId, exactWritesRequired: true } });
  let reject = false;
  let delayed: Promise<void> | null = null;
  let resumeFrames: (() => void) | null = null;
  let attempts = 0;
  await page.route('**/stream/frame', async route => {
    if (route.request().method() === 'POST') {
      attempts++;
      // Hold the delayed frame until both indicators are inspected. A fixed
      // 1800 ms alone can resume delivery between the status and label reads.
      if (delayed) await Promise.all([delayed, new Promise(resolve => setTimeout(resolve, 1_800))]);
      if (reject) return route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json', body: '{"ok":false,"error":"frame refused"}' });
    }
    return route.fallback();
  });
  if (firstSave) {
    if (firstLayoutCommit) {
      let first = true;
      await page.route(url => url.pathname.endsWith('/projects/commit'), async route => {
        if (first && route.request().method() === 'POST') {
          first = false;
          await firstLayoutCommit;
        }
        await route.fallback();
      });
    }
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(async () => {
      const { getSharedCardLink } = await import('/src/lib/cardLink.js');
      const link = getSharedCardLink().getState();
      return /^connected-/.test(link.state) && link.cardBlank === true;
    }), { timeout: 25_000 }).toBe(true);
    await page.getByTestId('layout-check-and-install').click();
    await page.getByTestId('blank-card-save').click({ timeout: 25_000 });
    await answerFirstInstallCheck(page);
    await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: 45_000 });
    card.outOfBandBlackout(false);
  }
  await page.goto((groupUrl ? STUDIO_ORIGIN : '') + '/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const status = page.getByTestId('piece-status');
  const follows = () => expect(status).toHaveAttribute('data-follow', 'follows', { timeout: 25_000 });
  // Use the identity available to a person in both dev and compiled Studio.
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', id, { timeout: 25_000 });
  if (firstSave || overlays !== 'none') await page.getByTestId('comp-cell-c2-whole').click();
  else {
    await page.getByTestId('comp-add').click();
    await page.keyboard.type('TEST');
    await page.keyboard.press('Enter');
  }
  const pick = async (name: string) => {
    await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(name);
    await page.locator('.pmcard').first().click();
  };
  await pick(wholePlasma ? 'Plasma' : 'Forge');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', wholePlasma ? 'plasma' : 'forge');
  if (!wholePlasma) {
    await page.getByTestId('comp-cell-c2-p16').click();
    await pick('Ocean');
    await expect(page.getByTestId('comp-cell-c2-p16')).toHaveAttribute('data-swatch-id', 'ocean');
  }
  await expect(page.getByTestId('pattern-piece-preview')).toHaveAttribute('data-preview-led-count', String(perStrip * pins.length));
  await follows();
  await expect.poll(() => attempts, { timeout: 10_000 }).toBeGreaterThan(4);
  const marker = page.getByTestId('comp-live-c2');
  return { card, second, follows, status, marker, pick, attempts: () => attempts,
    rejectFrames: (value: boolean) => { reject = value; },
    delayFrames: (value: boolean) => {
      if (value) delayed ??= new Promise<void>(resolve => { resumeFrames = resolve; });
      else { resumeFrames?.(); resumeFrames = null; delayed = null; }
    },
  };
}

test('another profile opening Studio during a named preview does not take the card grant', async ({ page, browser, baseURL }) => {
  await checkViewerDuringPreview(page, browser, baseURL, '/');
});

test('the direct Card link puts the active editor before starter and reset choices', async ({ page, browser, baseURL }) => {
  await checkViewerDuringPreview(page, browser, baseURL, '/#screen=card');
});

test('two clear replies during a Patterns to Layout handoff do not let a viewer take permission', async ({ page, browser, baseURL }) => {
  await checkViewerDuringPreview(page, browser, baseURL, '/', true);
});

async function checkViewerDuringPreview(page: Page, browser: Browser, baseURL: string | undefined, entry: string, checkGap = false) {
  const { card, follows } = await tree(page, undefined, { packedHttpFrames: true });
  const other = await browser.newContext({ baseURL, serviceWorkers: 'block' });
  try {
    await other.route(url => !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
    const viewer = await other.newPage();
    await allowLocalNetwork(viewer);
    await card.install(viewer, ['lightweaver.local']);
    await viewer.addInitScript(identity => {
      if (window !== top) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
      localStorage.setItem('lw_card_host', identity.address);
      localStorage.setItem('lw_chip_card_host', identity.address);
    }, { version: 1, id: TREE_ID, address: 'lightweaver.local', firmwareVersion: card.state.firmwareVersion,
      buildId: card.state.buildId, exactWritesRequired: true });

    // A firmware 3500 grant replaces the previous one even for a read.
    // Observe the viewer across an actual stop and new lease on the writer.
    const attempts: string[] = [];
    const screens = new Set<string>();
    viewer.on('request', req => {
      const url = new URL(req.url());
      if (url.hostname !== 'lightweaver.local' || req.method() === 'OPTIONS') return;
      const path = url.pathname.replace('/api/exact/v1/', '/api/');
      if (req.method() === 'POST' || path.startsWith('/api/projects/')) attempts.push(path);
    });
    viewer.on('response', async response => {
      const url = new URL(response.url());
      if (url.hostname !== 'lightweaver.local' || url.pathname !== '/api/status' || response.request().method() !== 'GET') return;
      const report = await response.json().catch(() => null);
      if (report?.studioStream && report.streamWindow && report.capabilities?.studioStreamPriority) screens.add(report.streamScreen);
    });
    await viewer.goto(entry, { waitUntil: 'domcontentloaded' });
    await expect(viewer.getByTestId('controller-menu')).toHaveAttribute('data-card-id', TREE_ID, { timeout: 15_000 });
    await expect.poll(() => screens.has('pattern'), { timeout: 15_000 }).toBe(true);
    const waiting = viewer.getByTestId('card-layout-waiting');
    await expect(waiting).toHaveText('Another Studio window is sending from Patterns. The saved layout check is waiting.');
    // The row can be mounted a full page below an unrelated setup prompt.
    // Check before clicking, scrolling, or focusing any viewer control.
    await expect(waiting).toBeInViewport({ timeout: 3_000 });
    await expect(viewer.getByTestId('installed-project-open')).toBeInViewport();
    await expect(viewer.locator('[data-testid="card-page-canvas"][aria-label="Choose a project"]')).toHaveCount(0);
    if (entry === '/#screen=card') {
      // Keep the deliberate choices available below the installed project,
      // including on tall screens that can show both at once.
      const reset = viewer.getByRole('button', { name: 'Flash card and start fresh', exact: true });
      const choices = viewer.getByRole('heading', { name: 'Choose a project', exact: true });
      const message = await waiting.boundingBox();
      expect(message).toBeTruthy();
      for (const option of [choices, reset]) {
        await expect(option).toBeVisible();
        expect((await option.boundingBox())!.y).toBeGreaterThan(message!.y + message!.height);
      }
    }
    await expect(viewer.locator('body')).not.toContainText("isn't in your library");
    await expect(viewer.getByTestId('setup-identity-row')).toContainText('708 on GPIO 15, GPIO 16, GPIO 17, GPIO 18');
    await expect(viewer.getByTestId('fact-outputs')).toHaveCount(0, { timeout: 3_000 });
    await expect(viewer.getByText('Open installed project', { exact: true })).toBeEnabled();
    await expect(viewer.getByTestId('installed-control-open')).toBeEnabled();
    const writer = card.httpLeaseLog.at(-1)?.windowId;
    expect(writer).toBeTruthy();
    // During a real screen switch the old stream is stopped before the new
    // lease starts. Let the viewer see two ordinary, non-overlapping checks
    // in that gap. Keep the simulator's actual card, boot and replies.
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    if (checkGap) await page.route('**/stream/lease', async route => {
      if (route.request().method() === 'POST') await held;
      await route.fallback();
    });
    const pending = checkGap && page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/stream/lease'));
    try {
      await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
      await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
      if (pending) {
        await pending;
        const recheck = async () => {
          const next = viewer.waitForRequest(req => req.method() === 'GET' && req.url() === 'http://lightweaver.local/api/status');
          await viewer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          const reply = await (await next).response();
          expect(await reply?.json()).toMatchObject({
            cardId: TREE_ID, bootId: card.state.bootId, studioStream: false, streamWindow: '', streamScreen: '',
          });
        };
        // An ordinary poll may already have landed while Arrange was opening.
        // Do not hold the writer for a whole UI assertion if the viewer took
        // the grant already. Both status replies must be free of a stream.
        await recheck();
        expect(attempts).toEqual([]);
        await expect(waiting).toHaveText('Waiting for the card to confirm the preview has stopped.', { timeout: 1_000 });
        await recheck();
      }
    } finally {
      release();
    }
    await follows();
    await expect.poll(() => screens.has('layout'), { timeout: 30_000 }).toBe(true);
    expect(attempts).toEqual([]);
    await expect(waiting).toHaveText('Another Studio window is sending from Layout. The saved layout check is waiting.');
    expect(card.httpLeaseLog.at(-1)).toMatchObject({ windowId: writer, screen: 'layout' });
    const frames = card.frames.length;
    await expect.poll(() => card.frames.length).toBeGreaterThan(frames);
    expect(attempts).toEqual([]);
  } finally {
    await other.close();
  }
}

test('What plays explains TEST in Patterns and Layout and can reveal, bring forward and undo', async ({ page }, info) => {
  const { card, follows } = await tree(page);
  const before = card.requests.length;
  const panel = page.getByTestId('what-plays-panel');
  const whole = panel.getByTestId('what-plays-layer-whole');
  const gpio = panel.getByTestId('what-plays-layer-p16');
  const coverage = panel.getByTestId('what-plays-coverage');
  const action = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  for (const screen of ['Patterns', 'Layout']) {
    if (screen === 'Layout') {
      await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
      await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
      await follows();
    }
    await page.getByRole('button', { name: 'What plays', exact: true }).click();
    await expect(panel).toContainText('TEST');
    await expect(panel.getByTestId('what-plays-source')).toContainText('Sending from ' + screen);
    await expect(whole).toContainText('Forge');
    await expect(gpio).toContainText(/Ocean.*Forge/i);
    await expect(coverage).toContainText('Forge · 3 strips');
    await expect(coverage).toContainText('Ocean · 1 strip');
    const group = panel.getByTestId('what-plays-group');
    await group.locator('summary').click();
    await expect(group).toContainText('Planned here');
    await expect(group).toContainText('By GPIO TEST');
    await expect(group).toContainText('replaces the project and list');
    await group.locator('summary').click();
    await panel.locator('summary').filter({ hasText: 'Individual strips' }).click();
    const branch = panel.getByTestId('what-plays-strip-s16');
    await expect(branch).toContainText('Ocean');
    await page.screenshot({ path: info.outputPath('what-plays-' + screen + '.png') });
    await gpio.getByRole('button', { name: 'Hide' }).click();
    await expect(coverage).toContainText('Forge · 4 strips');
    await expect(coverage).not.toContainText('Ocean');
    await expect(branch).toContainText('Forge');
    await expect(gpio).toContainText('Ocean');
    await gpio.getByRole('button', { name: /Show|Bring forward/ }).click();
    await expect(branch).toContainText('Ocean');
    await whole.getByRole('button', { name: 'Bring forward' }).click();
    await expect(gpio).toContainText(/Ocean waits.*Forge/);
    await expect(branch).toContainText('Forge');
    await action('Undo');
    await expect(branch).toContainText('Ocean');
    await action('Redo');
    await expect(branch).toContainText('Forge');
    await action('Undo');
    await expect(branch).toContainText('Ocean');
    if (screen === 'Layout') {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(panel).toBeVisible();
      expect(await panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath('what-plays-narrow.png') });
    }
    await action('Close What plays');
    await expect(panel).toHaveCount(0);
  }
  expect(card.requests.slice(before).filter(r => r.method === 'POST' && ['/api/config', '/api/wiring/activate'].includes(r.path))).toEqual([]);
});

for (const overlays of ['separate', 'shared'] as const) {
  test('What plays keeps overlay order and visibility scoped to TEST: ' + overlays, async ({ page }, info) => {
    const { card, follows } = await tree(page, undefined, { overlays });
    const panel = page.getByTestId('what-plays-panel');
    const rows = panel.locator('[data-testid^="what-plays-overlay-"]');
    const labels = rows.locator('b');
    const cloud = rows.filter({ hasText: 'Cloud' });
    const open = () => page.getByRole('button', { name: 'What plays', exact: true }).click();
    const close = () => panel.getByRole('button', { name: 'Close What plays' }).click();
    await open();
    await expect(labels).toHaveText(['Mask', 'Cloud']);
    await expect(cloud).toContainText('Add light · 40% · GPIO 16');
    if (overlays === 'separate') {
      await cloud.getByRole('button', { name: 'Move up' }).click();
      await expect(labels).toHaveText(['Cloud', 'Mask']);
      await panel.getByRole('button', { name: 'Undo' }).click();
      await expect(labels).toHaveText(['Mask', 'Cloud']);
      await panel.getByRole('button', { name: 'Redo' }).click();
      await expect(labels).toHaveText(['Cloud', 'Mask']);
    } else await expect(rows.getByRole('button', { name: /Move up|Move down/ })).toHaveCount(0);
    await cloud.getByRole('button', { name: 'Hide' }).click();
    await expect(cloud).toHaveAttribute('data-state', 'hidden');
    await cloud.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('overlay-' + overlays + '.png') });
    await close();
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await follows();
    await open();
    await expect(panel).toContainText('What plays · TEST');
    await expect(labels).toHaveText(overlays === 'separate' ? ['Cloud', 'Mask'] : ['Mask', 'Cloud']);
    await expect(cloud).toHaveAttribute('data-state', 'hidden');
    await close();
    // The sheet can be folded on entry to Layout. The header is always visible.
    const original = page.getByTestId('comp-head-c1');
    await original.click();
    await expect(original).toHaveAttribute('data-playing', 'true');
    await open();
    await expect(panel).toContainText('What plays · By GPIO');
    if (overlays === 'separate') await expect(rows).toHaveCount(0);
    else {
      await expect(labels).toHaveText(['Mask', 'Cloud']);
      await expect(cloud).toHaveAttribute('data-state', 'playing');
    }
    await close();
    expect(card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/projects/commit', '/api/wiring/activate'].includes(r.path))).toEqual([]);
  });
}

test('Timeline Play identifies the live Moment and keeps the comp and project list separate', async ({ page }, info) => {
  const { card, follows } = await tree(page);
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await follows();
  const before = card.requests.length;
  const toggle = page.getByTestId('timeline-toggle');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await page.getByTestId('timeline-add').click();
  await page.getByTestId('timeline-add-pattern-aurora').click();
  await page.getByTestId('timeline-play').click();
  await expect(page.getByTestId('timeline-bar')).toHaveAttribute('data-engaged', '');
  await expect(page.getByTestId('comp-live-c2')).toHaveAttribute('aria-label', 'Selected in Studio');
  await page.getByTestId('what-plays').click();
  const panel = page.getByTestId('what-plays-panel');
  await expect(panel.getByTestId('what-plays-source')).toContainText(/Sending from Timeline · Aurora.*draft/);
  await expect(panel.getByTestId('what-plays-coverage')).toContainText('Forge · 3 strips');
  const guide = panel.getByTestId('what-plays-group');
  await guide.locator('summary').click();
  await expect(guide).toContainText(/Planned here.*Aurora/);
  await page.screenshot({ path: info.outputPath('what-plays-live-timeline.png') });
  await panel.getByRole('button', { name: 'Close What plays' }).click();
  await page.getByTestId('timeline-engaged').click();
  await expect(page.getByTestId('comp-live-c2')).toHaveAttribute('aria-label', 'Playing on the piece');
  expect(card.requests.slice(before).filter(r => r.method === 'POST' && ['/api/config', '/api/wiring/activate'].includes(r.path))).toEqual([]);
});

for (const screen of ['Patterns', 'Layout']) test(screen + ' shows Following on the live card tab only while frames are arriving', async ({ page }, info) => {
  const { card, follows, status, marker, rejectFrames } = await tree(page);
  if (screen === 'Layout') {
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await follows();
  }
  const following = page.getByTestId('card-project-chip').locator('.ct-live');
  await expect(following).toHaveText('Following', { timeout: 5000 });
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
  rejectFrames(true);
  try {
    await expect(status).toHaveAttribute('data-follow', 'reconnecting', { timeout: 10_000 });
    await expect(marker).toHaveAttribute('aria-label', 'Selected in Studio', { timeout: 1600 });
    await page.screenshot({ path: info.outputPath('no-frames-' + screen + '.png') });
    await expect.soft(following).toHaveCount(0, { timeout: 1000 });
    const accepted = card.frames.length;
    await page.waitForTimeout(2500);
    await expect(status).toHaveAttribute('data-follow', 'reconnecting');
    await expect.soft(following).toHaveCount(0, { timeout: 500 });
    expect(card.frames.length).toBe(accepted);
  } finally {
    rejectFrames(false);
  }
  const before = card.frames.length;
  await follows();
  await expect.poll(() => card.frames.length).toBeGreaterThan(before);
  await expect(following).toHaveText('Following');
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
  await page.screenshot({ path: info.outputPath('resumed-' + screen + '.png') });
  expect(card.requests.some(r => r.method === 'POST' && r.path === '/api/config')).toBe(false);
});

async function checkHandoff(page: Page, setup: Awaited<ReturnType<typeof tree>>, before: number, screen: string) {
  const { card, follows, status, pick } = setup;
  const posts = card.requests.slice(before).filter(r => r.method === 'POST');
  const changes = posts.filter(r => r.path === '/api/control' && r.body?.patternId);
  expect(changes.map(r => r.body?.patternId)).toEqual(['aurora']);
  const command = posts.indexOf(changes[0]);
  expect(posts.slice(0, command).filter(r => r.path === '/api/stream/stop')).toHaveLength(1);
  expect(posts.slice(command + 1).filter(r => r.path === '/api/stream/frame').length).toBe(0);
  expect(posts.filter(r => r.path === '/api/config')).toHaveLength(0);
  const live = page.getByTestId('card-project-chip').locator('.ct-live');
  await expect(live).toHaveCount(0, { timeout: 900 });
  await expect(status).not.toHaveAttribute('data-follow', 'follows', { timeout: 900 });
  // A second look at the same unchanged draft should not take control.
  const frames = card.frames.length;
  if (screen === 'Layout') {
    await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
    await expect(page.getByTestId('comp-cell-c2-whole')).toBeVisible();
    await page.waitForTimeout(1500);
    expect(card.frames.length).toBe(frames);
  }
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'forge');
  await expect(page.getByTestId('comp-cell-c2-p16')).toHaveAttribute('data-swatch-id', 'ocean');
  await page.getByTestId('comp-cell-c2-whole').click();
  await pick('Plasma');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'plasma');
  await follows();
  await expect.poll(() => card.frames.length).toBeGreaterThan(frames + 4);
  await expect(live).toHaveText('Following');
}

for (const screen of ['Patterns', 'Layout']) test('an installed pattern chosen during a live comp takes the lights from ' + screen, async ({ page }, info) => {
  const setup = await tree(page);
  const { card, follows } = setup;
  if (screen === 'Layout') {
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await follows();
  }
  const live = page.getByTestId('card-project-chip').locator('.ct-live');
  await expect(live).toHaveText('Following', { timeout: 5000 });
  const before = card.requests.length;
  await openCardFromBar(page);
  const next = page.getByRole('button', { name: 'Next pattern' });
  await expect(next).toBeEnabled({ timeout: 8000 });
  await next.click();
  await expect.poll(() => card.state.currentId, { timeout: 7000 }).toBe('aurora');
  await expect(next).toBeEnabled();
  await page.screenshot({ path: info.outputPath('installed-over-' + screen + '.png') });
  await page.getByRole('button', { name: 'Close card controls' }).click();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: info.outputPath('installed-after-' + screen + '.png') });
  await checkHandoff(page, setup, before, screen);
});

for (const screen of ['Patterns', 'Layout', 'Patterns with stop refused']) test('All together releases only the included live comp from ' + screen, async ({ page, baseURL }, info) => {
  const setup = await tree(page, baseURL!);
  const { card, second, follows } = setup;
  if (screen === 'Layout') {
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await follows();
  }
  const live = page.getByTestId('card-project-chip').locator('.ct-live');
  await expect(live).toHaveText('Following');
  const before = card.requests.length;
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 20_000 });
  const pick = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name }).click();
  const target = (name: string) => panel.getByTestId('place-chooser').getByRole('radio', { name, exact: true }).click();
  await target('2, Right, Mandala');
  await pick('Plasma');
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on Mandala.');
  await second!.waitForPlaying('plasma', 6_000);
  const stillMoving = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 4_000 }).toBeGreaterThan(stillMoving + 4);
  expect(card.requests.slice(before).filter(r => r.path === '/api/stream/stop' || r.body?.patternId)).toHaveLength(0);
  await target('All');
  if (screen.includes('refused')) {
    card.refuse('/api/stream/stop', { status: 409, body: { ok: false, error: 'stop refused' }, times: 1 });
    await pick('Aurora');
    await second!.waitForPlaying('aurora', 6_000);
    await expect.soft(panel.getByTestId('place-sentence')).toContainText('Changed on 1 of 2.', { timeout: 5_000 });
    await page.screenshot({ path: info.outputPath('all-release-failed.png') });
    await expect.soft(panel.getByTestId('place-sentence')).toContainText(/Tree/);
    await expect.soft(panel.getByTestId('place-playing')).not.toContainText('every piece');
    expect(card.requests.slice(before).filter(r => r.method === 'POST' && r.body?.patternId)).toHaveLength(0);
    // A refusal from an answering piece must not send the worker off
    // searching for a missing board. Looking again cannot replay Aurora.
    await expect.soft(panel.getByTestId('place-row').filter({ hasText: 'Tree' }))
      .not.toContainText('not found on this network', { timeout: 1_000 });
    await panel.getByRole('button', { name: 'Look again' }).click();
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 12_000 });
    await page.waitForTimeout(1_500);
    expect(card.requests.slice(before).filter(r => r.method === 'POST' && r.body?.patternId)).toHaveLength(0);
    const others = second!.requests.length;
    await target('1, Left, Tree');
    await pick('Fire');
    await expect.soft(panel.getByTestId('place-sentence')).toContainText('Changed on Tree.', { timeout: 6_000 });
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: info.outputPath('released-after-look-again.png') });
    const after = card.requests.slice(before).filter(r => r.method === 'POST');
    const chosen = after.findIndex(r => r.body?.patternId === 'fire');
    expect.soft(after.filter(r => r.body?.patternId).map(r => r.body.patternId)).toEqual(['fire']);
    expect.soft(after.slice(chosen + 1).filter(r => r.path === '/api/stream/frame')).toHaveLength(0);
    expect(second!.requests.slice(others).filter(r => r.method === 'POST' && r.body?.patternId)).toHaveLength(0);
    expect([card.state.currentId, second!.state.currentId]).toEqual(['fire', 'aurora']);
    return;
  }
  await pick('Aurora');
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  expect([card.state.currentId, second!.state.currentId]).toEqual(['aurora', 'aurora']);
  await page.screenshot({ path: info.outputPath('all-over-' + screen + '.png') });
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await projects.getByRole('button', { name: 'Close Projects' }).click();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: info.outputPath('all-after-' + screen + '.png') });
  await checkHandoff(page, setup, before, screen);
  expect(second!.state.currentId).toBe('aurora');
});

test('a refused stream stop blocks an installed pattern and names the recovery', async ({ page }, info) => {
  const { card } = await tree(page);
  const from = card.requests.length;
  card.refuse('/api/stream/stop', { status: 409, body: { ok: false, error: 'stop refused' }, times: 2 });
  await openCardFromBar(page);
  const next = page.getByRole('button', { name: 'Next pattern' });
  await expect(next).toBeEnabled();
  await next.click();
  const error = page.locator('#card-control-drawer').getByRole('alert');
  await expect.soft(error).toContainText(/stop|preview|stream|release|lights/i, { timeout: 6_000 });
  await page.screenshot({ path: info.outputPath('release-failed.png') });
  const posts = card.requests.slice(from).filter(r => r.method === 'POST');
  expect.soft(posts.filter(r => r.path === '/api/stream/stop')).toHaveLength(1);
  expect.soft(posts.filter(r => r.path === '/api/control' && r.body?.patternId)).toHaveLength(0);
  expect(posts.filter(r => r.path === '/api/config')).toHaveLength(0);
});

for (const restart of [false, true]) test('a slow preview release is checked before the next pattern ' + (restart ? 'across a restart' : 'on the same boot'), async ({ page }, info) => {
  const { card } = await tree(page);
  await openCardFromBar(page);
  const next = page.getByRole('button', { name: 'Next pattern' });
  await expect(next).toBeEnabled();
  const from = card.requests.length;
  const posted = () => card.requests.slice(from).filter(r => r.method === 'POST');
  const commands = () => posted().filter(r => r.path === '/api/control' && r.body?.patternId);
  const release = card.holdNextReply('/api/stream/stop');
  try {
    await next.click();
    await expect.poll(() => posted().filter(r => r.path === '/api/stream/stop').length, { timeout: 5_000 }).toBe(1);
    await expect(next).toBeDisabled({ timeout: 900 });
    await page.waitForTimeout(350);
    expect(commands()).toHaveLength(0);
    if (restart) card.state.bootId = 'boot-after-stopping';
  } finally {
    release();
  }
  if (restart) {
    await page.waitForTimeout(4500);
    await page.screenshot({ path: info.outputPath('restarted-during-stop.png') });
    expect(commands()).toHaveLength(0);
    expect(card.state.currentId).not.toBe('aurora');
  } else {
    await card.waitForPlaying('aurora', 7_000);
    await expect(next).toBeEnabled();
    await page.waitForTimeout(1_000);
    expect(commands().map(r => r.body.patternId)).toEqual(['aurora']);
    const stop = posted().findIndex(r => r.path === '/api/stream/stop');
    expect(posted().slice(stop + 1).filter(r => r.path === '/api/stream/frame')).toHaveLength(0);
  }
  expect(posted().filter(r => r.path === '/api/config')).toHaveLength(0);
});

test('another computer taking the stream during release prevents a pattern write', async ({ page }, info) => {
  const { card } = await tree(page);
  await openCardFromBar(page);
  const next = page.getByRole('button', { name: 'Next pattern' });
  await expect(next).toBeEnabled();
  const from = card.requests.length;
  const posted = () => card.requests.slice(from).filter(r => r.method === 'POST');
  const release = card.holdNextReply('/api/stream/stop');
  try {
    await next.click();
    await expect.poll(() => posted().filter(r => r.path === '/api/stream/stop').length, { timeout: 5000 }).toBe(1);
    // The stop itself has landed. Another writer starts before the editor
    // sees the acknowledgement. Only a fresh read can detect this change.
    await expect.poll(async () => ((await card.handleBridge('status', {})).response as { streaming: boolean }).streaming).toBe(false);
    card.takeLeaseAs('other-computer', 'Layout');
  } finally {
    release();
  }
  const alert = page.locator('#card-control-drawer').getByRole('alert');
  await expect.soft(alert).toContainText(/live stream|another stream/i, { timeout: 4500 });
  await page.waitForTimeout(1100);
  await page.screenshot({ path: info.outputPath('another-screen.png') });
  expect(posted().filter(r => r.path === '/api/stream/stop')).toHaveLength(1);
  const stop = posted().findIndex(r => r.path === '/api/stream/stop');
  expect(posted().slice(stop + 1).filter(r => ['/api/stream/frame', '/api/stream/lease', '/api/config', '/api/control'].includes(r.path))).toEqual([]);
  expect(((await card.handleBridge('status', {})).response as { streaming: boolean }).streaming).toBe(true);
});

test('a stalled or rejected stream never claims the selected comp is playing on the card', async ({ page }) => {
  const { card, status, marker, follows, delayFrames, rejectFrames } = await tree(page);
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
  for (const interrupt of [delayFrames, rejectFrames]) {
    interrupt(true);
    let before = card.frames.length;
    try {
      await expect(status).toHaveAttribute('data-follow', 'reconnecting', { timeout: 10_000 });
      before = card.frames.length;
      await expect(marker).toHaveAttribute('aria-label', 'Selected in Studio', { timeout: 1_000 });
      if (interrupt === rejectFrames) {
        // Outlast the session's failure grace, forcing a fresh permission and
        // stream lease while the same card continues to answer status reads.
        await page.waitForTimeout(6_000);
      }
      await expect(status).toHaveAttribute('data-follow', 'reconnecting');
      await expect(marker).toHaveAttribute('data-live', 'false');
      expect(card.frames.length, 'no delivery while the test is interrupting frames').toBe(before);
    } finally {
      interrupt(false);
    }
    await follows();
    await expect.poll(() => card.frames.length).toBeGreaterThan(before);
    await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
  }
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(0);
});

test('a 700ms first reply after adding a built-in layer succeeds, but a missing one still stops', async ({ page }) => {
  // The old renderer must paint before we arm the probe. Only the first
  // authentic reply from a newly created channel is held in each phase.
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        const probe = (window as any).__firstLayerReply;
        if (!probe) return;
        const port = this.port1;
        port.addEventListener('message', event => {
          if (!(event.data?.pixels instanceof Uint8Array) || event.data.pixels.length !== 708 * 3) return;
          if (++probe.received !== 1) return;
          event.stopImmediatePropagation();
          const reply = port.onmessage;
          if (!probe.drop) setTimeout(() => reply?.call(port, event), 700);
        });
      }
    };
  });
  const { card, follows, pick, status, attempts } = await tree(page, undefined, { wholePlasma: true });
  const branch = page.getByTestId('comp-cell-c2-p16');
  const arm = (drop: boolean) => page.evaluate(drop => {
    (window as any).__firstLayerReply = { received: 0, drop };
  }, drop);
  const received = () => page.evaluate(() => (window as any).__firstLayerReply.received);
  await branch.click();
  await arm(false);
  await pick('Ocean');
  await expect(branch).toHaveAttribute('data-swatch-id', 'ocean');
  await expect.poll(received).toBeGreaterThan(4);
  await follows();
  const before = attempts();
  await expect.poll(attempts).toBeGreaterThan(before + 3);

  // With only fixed stock kernels in the mix, the attached sandbox's
  // deadline must switch to a fresh local render, never freeze the old one.
  await arm(true);
  await pick('Fire');
  await expect(branch).toHaveAttribute('data-swatch-id', 'fire');
  await expect.poll(received).toBe(1);
  const heldAt = Date.now();
  await expect.poll(() => Date.now() - heldAt).toBeGreaterThan(2_200);
  await follows();
  const start = card.frames.length;
  const picture = () => latestPicture(card.frames.slice(start));
  await expect.poll(picture).toHaveLength(708);
  const first = picture();
  await expect.poll(picture).not.toEqual(first);
  expect(await received()).toBe(1);
  await expect(branch).toHaveAttribute('data-swatch-id', 'fire');

  // Forge has no fixed kernel. The same missing reply must leave preview
  // stopped until the user presses that same tile again.
  await arm(true);
  await pick('Forge');
  await expect(branch).toHaveAttribute('data-swatch-id', 'forge');
  await expect(status).toContainText('Preview stopped', { timeout: 5_000 });
  expect(await received()).toBe(1);

  const stopped = attempts();
  await pick('Forge');
  await expect(branch).toHaveAttribute('data-swatch-id', 'forge');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'plasma');
  await expect(status).not.toContainText('Preview stopped', { timeout: 5_000 });
  await follows();
  await expect.poll(attempts).toBeGreaterThan(stopped + 3);
});

for (const delayMs of [750, 1_400]) test(`two delayed Plasma replies after painting do not kill a healthy 708-pixel preview (${delayMs}ms)`, async ({ page }, info) => {
  // Only delay authentic pixel replies on the page side of the isolation
  // boundary. Neither the worker, its source nor the card ACKs are mocked.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        const port = this.port1;
        port.addEventListener('message', event => {
          const probe = (window as any).__plasmaProbe;
          if (!probe || !(event.data?.pixels instanceof Uint8Array) || event.data.pixels.length !== 708 * 3) return;
          if (![1, 7].includes(++probe.received)) return;
          const reply = port.onmessage;
          event.stopImmediatePropagation();
          setTimeout(() => {
            reply?.call(port, event);
            probe.delivered++;
          }, probe.delayMs);
        });
      }
    };
  });
  const { card, follows, marker } = await tree(page, undefined, { wholePlasma: true });
  const latest = () => latestPicture(card.frames);
  await expect.poll(latest).toHaveLength(708);
  const first = latest();
  await expect.poll(latest).not.toEqual(first);
  await page.evaluate(delayMs => { (window as any).__plasmaProbe = { received: 0, delivered: 0, delayMs }; }, delayMs);
  await expect.poll(() => page.evaluate(() => (window as any).__plasmaProbe.delivered), { timeout: 8_000 }).toBe(2);
  await page.screenshot({ path: info.outputPath('plasma-after-delayed-replies.png') });
  await expect(page.getByText('Pattern preview stopped:', { exact: false })).toHaveCount(0);
  const afterDelays = latest();
  await expect.poll(latest).not.toEqual(afterDelays);
  await expect.poll(() => page.evaluate(() => (window as any).__plasmaProbe.received)).toBeGreaterThan(12);
  await follows();
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(0);
});

test('one lost permission reply does not restart a healthy preview before its quiet save', async ({ page }, info) => {
  test.setTimeout(155_000);
  const { card, follows, pick } = await tree(page, undefined, { wholePlasma: true, firstSave: true });
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config').length;
  const checks: number[] = [];
  const opening = Date.now();
  let countWhenLate = 0;
  let missed = false;
  await page.route('**/api/exact/v1/owner/capability', async route => {
    if (route.request().method() === 'POST') {
      const elapsed = Date.now() - opening;
      checks.push(elapsed);
      if (elapsed > 28_000 && !missed) {
        missed = true;
        countWhenLate = card.frames.length;
        await new Promise(resolve => setTimeout(resolve, 3_000));
        return route.abort('timedout').catch(() => {});
      }
    }
    return route.fallback();
  });
  expect(writes()).toBe(1);
  await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 68_000; });
  await pick('Aurora');
  await follows();
  const bindingCount = card.httpLeaseLog.length;
  expect(bindingCount).toBeGreaterThan(0);
  await expect.poll(() => missed, { timeout: 50_000 }).toBe(true);
  await expect.poll(() => card.frames.length).toBeGreaterThan(countWhenLate + 2);
  await expect.poll(() => checks.filter(t => t > 28_000).length, { timeout: 9_000 }).toBe(2);
  await expect.poll(() => Date.now() - opening, { timeout: 29_000 }).toBeGreaterThan(64_000);
  await follows();
  expect(card.httpLeaseLog).toHaveLength(bindingCount);
  expect(writes()).toBe(1);
  await expect.poll(writes, { timeout: 14_000 }).toBe(2);
  await expect(page.getByText('Saved to card', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: info.outputPath('saved-after-renewal.png') });
  expect(writes()).toBe(2);
});

test('a live stream keeps a fresh reply per picture without a preflight per picture', async ({ page, baseURL }) => {
  if (!baseURL || !isLoopbackHost(new URL(baseURL).hostname)) throw new Error('Local preview test only');
  // Intercepting fetch or routing the request can disable Chromium's preflight
  // cache. Count real OPTIONS and POSTs at an independent loopback origin.
  const origin = new URL(baseURL).origin;
  const cardId = 'lw-000000000001', bootId = 'practice-boot';
  const frames: number[] = [];
  let checks = 0;
  const server = createServer((req, res) => {
    const path = req.url;
    if (req.headers.origin !== origin) return res.writeHead(403).end();
    const headers = {
      'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Cache-Control': 'no-store',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-Lightweaver-Card-Id,X-Lightweaver-Boot-Id',
      'Access-Control-Allow-Private-Network': 'true', 'Content-Type': 'application/json',
    };
    const frame = path === '/api/exact/v1/stream/frame';
    if (req.method === 'OPTIONS') {
      if (frame) checks++;
      return res.writeHead(204, { ...headers, Connection: 'close' }).end();
    }
    const reply = (result: object) => res.writeHead(200, headers).end(JSON.stringify(result));
    if (req.method === 'GET' && path === '/api/status') return reply({ cardId, bootId,
      capabilities: { studioStreamPriority: 1, physicalFrameOrder: { version: 1 } } });
    if (req.method !== 'POST' || req.headers['x-lightweaver-card-id'] !== cardId
      || req.headers['x-lightweaver-boot-id'] !== bootId) return res.writeHead(409, headers).end();
    let data = '';
    req.setEncoding('utf8').on('data', text => { data += text; }).on('end', () => {
      let body;
      try { body = JSON.parse(data); } catch { return res.writeHead(400, headers).end(); }
      if (path === '/api/exact/v1/owner/capability') return reply({ cardId, bootId, capability: 'practice' });
      if (path === '/api/exact/v1/stream/lease') return reply({ leaseId: 'local', nextSequence: 1,
        maxRgbBase64Pixels: 640, expiresInMs: 6000 });
      if (frame && body.leaseId === 'local' && body.sequence === frames.length + 1
        && body.lwPhysical === 1 && typeof body.rgbBase64 === 'string'
        && Buffer.from(body.rgbBase64, 'base64')[2] === body.sequence) {
        frames.push(body.sequence);
        return reply({ ok: true, acceptedSequence: body.sequence, nextSequence: frames.length + 1, expiresInMs: 6000 });
      }
      res.writeHead(409, headers).end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback fixture');
    await page.goto('/404.html');
    const sent = await page.evaluate(async ({ cardId, bootId, host }) => {
      const { createTransportAuthority } = await import('/src/lib/cardTransport.js');
      const { createHttpFrameTransport } = await import('/src/lib/cardFrameStream.js');
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, address: host, exactWritesRequired: true }));
      const authority = createTransportAuthority({ host, transport: 'direct-lna', card: { id: cardId },
        status: { cardId, bootId, capabilities: { exactWrites: { version: 1 } } },
        fetchImpl: (url: string, init: RequestInit & { targetAddressSpace?: string }) => {
          if (new URL(url).origin !== 'http://' + host || init.targetAddressSpace !== 'local') throw new Error('Unexpected target');
          // A fixture on this machine belongs to the loopback address space.
          return fetch(url, { ...init, targetAddressSpace: 'loopback' } as RequestInit);
        } });
      await authority.issueOwnerCapability({ commissioningProof: 'practice' });
      const stream = createHttpFrameTransport(host, { authority });
      const replies = [];
      for (let i = 1; i <= 12; i++) {
        const result = await stream.sendFrame(Array(12).fill(i.toString(16).padStart(6, '0')), undefined,
          { physicalOrder: true, newerFrame: () => false });
        replies.push(result.acceptedSequence);
      }
      stream.close();
      return replies;
    }, { cardId, bootId, host: '127.0.0.1:' + address.port });
    expect(frames).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(sent).toEqual(frames);
    expect(checks).toBeGreaterThan(0);
    expect(checks).toBeLessThan(frames.length / 2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('a partial frame receipt in Chromium distinguishes a deadline from Stop without changing the rejection', async ({ page }) => {
  let requests = 0;
  const server = createServer((_req, reply) => {
    requests++;
    reply.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
    reply.write('{"ok":');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing loopback fixture');
    // Use a static, script-free page served by the local test server. A
    // fulfilled navigation has no loopback address space in Chromium.
    await page.goto('/404.html');
    const replies = await page.evaluate(async url => {
      const { createTransportAuthority, CARD_TRANSPORTS } = await import('/src/lib/cardTransport.js');
      const { frameTimeoutDetails } = await import('/src/lib/previewRequestTiming.js');
      const results = [];
      for (const stop of [false, true]) {
        const controller = new AbortController();
        const signal = stop ? controller.signal : AbortSignal.timeout(1500);
        const authority = createTransportAuthority({
          transport: CARD_TRANSPORTS.LOCAL, host: '127.0.0.1', status: { cardId: 'lw-preview', bootId: 'one' },
          fetchImpl: async (_: string, init: RequestInit) => {
            const response = await fetch(url, init);
            if (stop) controller.abort();
            return response;
          },
        });
        try {
          await authority.request('/api/stream/frame', { method: 'POST', signal });
        } catch (error) {
          results.push({ reason: signal.reason?.name, name: (error as Error).name, detail: frameTimeoutDetails(error) ?? null });
        }
      }
      return results;
    }, `http://127.0.0.1:${address.port}/partial`);
    expect(requests).toBe(2);
    expect(replies).toEqual([
      { reason: 'TimeoutError', name: 'AbortError', detail: { afterHeaders: true, withStatus: false, withPermission: false } },
      { reason: 'AbortError', name: 'AbortError', detail: null },
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('Undo on the selected Layout tab returns both playback and the editable copy to the previous look', async ({ page }) => {
  await undoStoredLook(page, 'tab');
});

test('Layout Undo after closing Control following Check colors resumes only the intended edit', async ({ page }) => {
  await useOwnerLayout(page);
  await undoStoredLook(page, 'control');
});

test('Layout history cannot change the drawing behind an open Control dialog', async ({ page }) => {
  await useOwnerLayout(page);
  await tree(page, undefined, { wholePlasma: true });
  await page.getByTestId('room-switch').getByRole('button', { name: 'Layout' }).click();
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  const before = await undo.getAttribute('title');
  await page.getByTestId('controller-menu').click();
  const panel = page.getByTestId('controller-panel');
  await expect(panel).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(panel).toBeFocused();
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  expect(await undo.getAttribute('title')).toEqual(before);
});

async function undoStoredLook(page: Page, focus: 'tab' | 'control') {
  test.setTimeout(defaultTimingName() === 'real' ? 200_000 : 100_000);
  await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 4000; });
  const { card, status } = await tree(page, undefined, { wholePlasma: true, firstSave: true });
  const posts = (path: string) => card.requests.filter(r => r.method === 'POST' && r.path === path);
  const writes = () => posts('/api/config');
  const storedLook = () => {
    const copy = card.state.projectStore;
    if (!copy) return null;
    const groupings = JSON.parse(copy.text).project.layout.groupings;
    const grouping = groupings.groupings.find((item: { id: string }) => item.id === groupings.activeId);
    const comp = columnView(groupings, grouping.id, activeColumnId(grouping));
    return [copy.projectId, comp.columnName, comp.whole?.look?.swatchId];
  };
  await expect(page.getByText('Saved to card', { exact: true }).first()).toBeVisible({ timeout: 45_000 });
  await expect.poll(storedLook, { timeout: 15_000 }).toEqual([card.state.projectId, 'TEST', 'plasma']);
  const previous = card.state.bootId;
  const copies = posts('/api/projects/commit').length;
  expect(writes()).toHaveLength(2);
  const layout = page.getByTestId('room-switch').getByRole('button', { name: 'Layout' });
  await layout.click();
  await expect(layout).toBeFocused();
  const control = page.getByTestId('controller-menu');
  await expect(control).toHaveAttribute('data-card-id', TREE_ID);
  const wiring = posts('/api/wiring/activate').length;
  const whole = page.getByTestId('comp-cell-c2-whole');
  if (focus === 'control') {
    await page.getByTestId('mode-wiring').click();
    const colors = page.getByTestId('wire-colors-check');
    await colors.click();
    await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
    await colors.click();
    await expect(page.getByTestId('wire-colors')).toHaveCount(0);
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    const unfold = page.getByRole('button', { name: 'Unfold the Comps sheet' });
    if (await unfold.isVisible()) await unfold.click();
    await expect(whole).toHaveAttribute('data-swatch-id', 'plasma');
    await expect(status).toHaveAttribute('data-follow', 'viewing');
    await expect(control).toHaveAttribute('data-state', 'owned');
    const before = card.frames.length;
    await control.click();
    const panel = page.getByTestId('controller-panel');
    await expect(panel).toBeFocused();
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(control).toBeFocused();
    await expect(control).toHaveAttribute('aria-expanded', 'false');
    // The user checked the owner, closed the panel and paused to read the
    // canvas. Do not let a previous input in Arrange authorize this key.
    await page.waitForTimeout(2_100);
    await expect(control).toBeFocused();
    await expect(status).toHaveAttribute('data-follow', 'viewing');
    expect(card.frames).toHaveLength(before);
    expect(writes()).toHaveLength(2);
  }
  const frames = card.frames.length;
  await page.keyboard.press('ControlOrMeta+z');
  if (focus === 'control') {
    await expect(whole).toHaveAttribute('data-swatch-id', 'ocean');
    await expect(status).toHaveAttribute('data-follow', 'follows', { timeout: 5_000 });
    await expect.poll(() => card.frames.length).toBeGreaterThan(frames);
  }
  await expect.poll(() => writes().length, { timeout: 20_000 }).toBe(3);
  expect(writes()[2].exact).toEqual({ cardId: TREE_ID, bootId: previous });
  const restored = writes()[2].body as any;
  expect(restored.piece.id).toBe(card.state.projectId);
  expect(restored.zones).toEqual((writes()[0].body as any).zones);
  await expect.poll(storedLook, { timeout: 45_000 }).toEqual([card.state.projectId, 'TEST', 'ocean']);
  await expect(page.locator('[data-save-state="on-card"]').first()).toBeVisible();
  expect(card.state.bootId).not.toBe(previous);
  expect(card.state.projectFingerprint).toBe(restored.projectFingerprint);
  expect(posts('/api/projects/commit')).toHaveLength(copies + 1);
  expect(posts('/api/projects/commit')[copies].exact).toEqual({ cardId: TREE_ID, bootId: card.state.bootId });
  expect(posts('/api/wiring/activate')).toHaveLength(wiring);
  expect(writes()).toHaveLength(3);
}

test('Layout Undo keeps the elapsed quiet time across a brief frame gap and explains the wait', async ({ page }, info) => {
  const { card, follows, status, delayFrames } = await tree(page, undefined, { wholePlasma: true, firstSave: true });
  const posts = (path: string) => card.requests.filter(r => r.method === 'POST' && r.path === path);
  const writes = () => posts('/api/config');
  const copies = posts('/api/projects/commit').length;
  const wiring = posts('/api/wiring/activate').length;
  const before = card.state.bootId;
  const projectId = card.state.projectId;
  expect(writes()).toHaveLength(1);
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  const unfold = page.getByRole('button', { name: 'Unfold the Comps sheet' });
  if (await unfold.isVisible()) await unfold.click();
  await follows();
  const whole = page.getByTestId('comp-cell-c2-whole');
  await whole.click();
  await expect(whole).toHaveAttribute('data-swatch-id', 'plasma');
  await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 12_000; });
  await page.getByTestId('pattern-swatch-fire').click();
  await expect(whole).toHaveAttribute('data-swatch-id', 'fire');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(whole).toHaveAttribute('data-swatch-id', 'plasma');
  await follows();
  await page.waitForTimeout(9_500);
  delayFrames(true);
  const start = Date.now();
  try {
    await expect(status).toHaveAttribute('data-follow', 'reconnecting', { timeout: 4_000 });
    await page.waitForTimeout(Math.max(0, 2_900 - (Date.now() - start)));
    expect(writes()).toHaveLength(1);
  } finally { delayFrames(false); }
  const released = Date.now();
  const count = card.frames.length;
  await follows();
  await expect.poll(() => card.frames.length).toBeGreaterThan(count + 1);
  await expect.poll(() => writes().length, { timeout: 8_000 }).toBe(2);
  expect(Date.now() - released).toBeGreaterThanOrEqual(3_000);
  expect(writes()[1].exact).toEqual({ cardId: TREE_ID, bootId: before });
  const saved = writes()[1].body as any;
  expect(saved.piece.id).toBe(projectId);
  expect(saved.startupPatternId).toBe('lightweaver-section-layout');
  expect(saved.zones).toEqual([
    expect.objectContaining({ id: 'layer-whole', patternId: 'plasma', ranges: [{ start: 0, count: 48 }] }),
  ]);
  await expect.poll(() => posts('/api/projects/commit').length, { timeout: 30_000 }).toBe(copies + 1);
  expect(card.state.bootId).not.toBe(before);
  expect(posts('/api/projects/commit')[copies].exact).toEqual({ cardId: TREE_ID, bootId: card.state.bootId });
  await expect.poll(() => {
    if (!card.state.projectStore) return null;
    const { project } = JSON.parse(card.state.projectStore.text);
    const groupings = project.layout.groupings;
    const group = groupings.groupings.find((g: { id: string }) => g.id === groupings.activeId);
    const view = columnView(groupings, group.id, activeColumnId(group));
    return [project.id, project.backup.kind, view.columnName, view.whole?.look?.swatchId];
  }).toEqual([projectId, 'layout-only', 'TEST', 'plasma']);
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', card.state.cardId);
  await page.getByTestId('controller-menu').click();
  await page.getByTestId('controller-panel').getByRole('button', { name: 'Recent check' }).click({ timeout: 3_000 });
  const report = page.getByTestId('save-timing');
  await expect(report).toContainText('Layout edit to verification');
  await expect(report).toContainText('Final preview');
  await expect(report).toContainText('Paused');
  await expect(report).not.toContainText('First frame');
  const history = page.getByTestId('card-action-text');
  await expect(history).toHaveValue(/Save paused while waiting for a frame to reach the card/);
  await expect(history).toHaveValue(/Save countdown resumed after the frame arrived/);
  await page.screenshot({ path: info.outputPath('layout-undo-save.png') });
  expect(writes()).toHaveLength(2);
  expect(posts('/api/wiring/activate')).toHaveLength(wiring);
  expect(posts('/api/projects/commit')).toHaveLength(copies + 1);
});

for (const [overlap, title] of [
  [false, 'Recent check separates two unconfirmed preview attempts without a timeout'],
  [true, 'Recent check retains earlier unconfirmed attempts when the first layout commit restarts the preview'],
] as const) test(title, async ({ page }) => {
  test.setTimeout(defaultTimingName() === 'real' ? 160_000 : 90_000);
  // The install can already be playing while its editable backup is pending.
  // Exercise both orders explicitly, without changing any product deadline.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { card, pick, follows } = await tree(page, undefined, {
    firstSave: true, wholePlasma: true, packedHttpFrames: true,
  }, overlap ? gate : undefined);
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  const copies = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/projects/commit');
  const boot = card.state.bootId;
  const installed = async () => {
    await expect.poll(async () => {
      const head = card.state.projectStore?.head;
      if (!head) return false;
      return page.evaluate(async expected => {
        const { getSharedCardLink } = await import('/src/lib/cardLink.js');
        const link = getSharedCardLink().getState();
        return link.readiness?.cardId === expected.card && link.validatedBootId === expected.boot
          && link.readiness?.projectHead === expected.head;
      }, { card: TREE_ID, boot, head });
    }, { timeout: 12_000 }).toBe(true);
    expect(copies()).toHaveLength(1);
    expect(copies()[0].exact).toEqual({ cardId: TREE_ID, bootId: boot });
    expect(copies()[0].body).toMatchObject({ contentHash: card.state.projectStore!.head });
  };
  expect(writes()).toHaveLength(1);
  if (!overlap) await installed();
  await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 8000; });
  await pick('Aurora');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await follows();
  const start = card.frames.length;
  await expect.poll(() => card.frames.length, { intervals: [50], timeout: 6000 }).toBeGreaterThan(start + 8);
  const attempts: Array<{ sequence: number; leaseId: string }> = [];
  await page.route('**/stream/frame', route => {
    if (route.request().method() !== 'POST' || attempts.length >= 4) return route.fallback();
    attempts.push(route.request().postDataJSON());
    // Neither request reaches the practice card. The first has no HTTP
    // response and the second returns HTTP 200 with incomplete JSON.
    if (attempts.length === 1) return route.abort('connectionreset');
    if (attempts.length === 3) return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json', body: '{"ok":' });
    return route.fallback();
  });
  try {
    await expect.poll(() => attempts.length, { intervals: [50] }).toBe(4);
    if (overlap) {
      const frames = card.frames.length;
      await expect.poll(() => card.frames.length, { intervals: [50] }).toBeGreaterThan(frames);
      expect(copies()).toHaveLength(0);
      expect(writes()).toHaveLength(1);
    }
  } finally {
    release();
  }
  const seq = attempts[0].sequence;
  expect(attempts.map(frame => frame.sequence)).toEqual([seq, seq, seq + 1, seq + 1]);
  expect(new Set(attempts.map(a => a.leaseId)).size).toBe(1);
  if (overlap) await installed();
  await expect.poll(() => writes().length, { timeout: 20_000 }).toBe(2);
  expect(writes()[1].exact).toEqual({ cardId: TREE_ID, bootId: boot });
  expect(JSON.stringify(writes()[1].body)).toContain('aurora');
  await expect(page.getByText('Saved to card', { exact: true }).first()).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Card tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recent check' }).click();
  const timing = page.getByTestId('save-timing');
  const history = page.getByTestId('card-action-text');
  if (overlap) {
    await expect(timing).toContainText('Save countdown restarted');
    await expect(timing).toContainText(/Final preview · \d+ frames accepted · 0 unconfirmed/);
    await expect(timing).toContainText(/Earlier preview · .*2 unconfirmed/);
    await expect(history).toHaveValue(/Earlier preview · .*2 unconfirmed/);
  } else {
    await expect(timing).toContainText(/Final preview · \d+ frames accepted · 2 unconfirmed · 0 timed out · 0 HTTP errors/);
    await expect(timing).not.toContainText('Earlier preview');
  }
  await expect(timing).toContainText('0 long gaps');
  for (const detail of ['1 before a reply', '1 unreadable reply']) {
    await expect(timing).toContainText(detail);
    await expect(history).toHaveValue(new RegExp(detail));
  }
  expect(copies()).toHaveLength(2);
  expect(copies()[1].exact).toEqual({ cardId: TREE_ID, bootId: card.state.bootId });
  expect(copies()[1].body).toMatchObject({ contentHash: card.state.projectStore!.head });
  expect(writes()).toHaveLength(2);
});

for (const [secondLoss, title] of [
  [0, 'Recent check keeps an unanswered packed preview visible after a newer picture and one quiet save'],
  [3, 'Recent check distinguishes a lost reply while the same preview is warming up again'],
  [2, 'Recent check reports two missed replies with no confirmed picture in between'],
] as const) test(title, async ({ page }, info) => {
  test.setTimeout(defaultTimingName() === 'real' ? 160_000 : 90_000);
  const { card, pick, follows } = await tree(page, undefined, { firstSave: true, wholePlasma: true, packedHttpFrames: true });
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  const boot = card.state.bootId;
  expect(writes()).toHaveLength(1);
  await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 12_000; });
  await pick('Aurora');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await follows();
  const start = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 6000 }).toBeGreaterThan(start + 8);
  expect(card.frames.at(-1)).toHaveLength(48);
  const attempts: Array<{ sequence: number; leaseId: string; rgbBase64: string }> = [];
  // One attempt after the last withheld reply must reach the same stream.
  const expectedAttempts = (secondLoss || 1) + 1;
  let release!: () => void;
  const lost = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/stream/frame', async route => {
    if (route.request().method() !== 'POST' || attempts.length >= expectedAttempts) return route.fallback();
    attempts.push(route.request().postDataJSON());
    // When the third reply is lost, the second proves the current stream
    // but is not enough to treat the connection as fast again.
    if (attempts.length === 1 || attempts.length === secondLoss) {
      await lost;
      return route.abort('timedout');
    }
    return route.fallback();
  });
  try {
    await expect.poll(() => attempts.length).toBe(expectedAttempts);
    expect(attempts[1].sequence).toBe(attempts[0].sequence);
    expect(attempts[1].leaseId).toBe(attempts[0].leaseId);
    expect(attempts[1].rgbBase64).not.toBe(attempts[0].rgbBase64);
    if (secondLoss) {
      if (secondLoss === 3) expect(attempts[2].sequence).toBe(attempts[1].sequence + 1);
      expect(attempts[secondLoss].sequence).toBe(attempts[secondLoss - 1].sequence);
      expect(new Set(attempts.map(a => a.leaseId)).size).toBe(1);
      expect(writes()).toHaveLength(1);
    }
  } finally { release(); }
  await expect.poll(() => writes().length, { timeout: 20_000 }).toBe(2);
  expect(writes()[1].exact).toEqual({ cardId: TREE_ID, bootId: boot });
  expect(JSON.stringify(writes()[1].body)).toContain('aurora');
  await expect(page.getByText('Saved to card', { exact: true }).first()).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Card tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recent check' }).click();
  const timing = page.getByTestId('save-timing');
  await expect(timing).toContainText('1 timed out early with a newer picture ready');
  await expect(timing).toContainText(secondLoss ? '2 unconfirmed' : '1 unconfirmed');
  if (secondLoss) {
    await expect(timing).toContainText('1 long gap');
    if (secondLoss === 3) {
      await expect(timing).toContainText('1 while waiting for four quick replies');
      await expect(page.getByTestId('card-action-text')).toHaveValue(/1 while waiting for four quick replies/);
    }
    const confirmation = secondLoss === 2 ? /No frame was confirmed between those two timeouts\./
      : /At least one frame was confirmed between those two timeouts\./;
    await expect(timing).toContainText(confirmation);
    await expect(page.getByTestId('card-action-text')).toHaveValue(confirmation);
  } else {
    await expect(timing).not.toContainText('waiting for four quick replies');
    await expect(timing).not.toContainText('between those two timeouts');
    await expect(page.getByTestId('card-action-text')).not.toHaveValue(/between those two timeouts/);
  }
  await expect(timing).toContainText('Aurora');
  expect(writes()).toHaveLength(2);
  await page.screenshot({ path: info.outputPath('unanswered-picture.png') });
});

for (const screen of ['Patterns', 'Layout']) test(screen + ' defers a Studio update through the quiet save and its editable readback', async ({ page }) => {
  const realTiming = defaultTimingName() === 'real';
  test.setTimeout(realTiming ? 240_000 : 90_000);
  const release = currentStudioMarker();
  await installReleaseRoutes(page, release);
  const { card, pick, follows } = await tree(page, undefined, { wholePlasma: true, firstSave: true });
  const boot = card.state.bootId;
  const baseline = card.requests.length;
  const posts = (path: string) => card.requests.slice(baseline).filter(r => r.method === 'POST' && r.path === path);
  const layout = screen === 'Layout';
  if (layout) {
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    const unfold = page.getByRole('button', { name: 'Unfold the Comps sheet' });
    if (await unfold.isVisible()) await unfold.click();
    await follows();
  }
  const whole = page.getByTestId('comp-cell-c2-whole');
  await whole.click();
  const freshness = page.getByTestId('studio-freshness');
  await expect(freshness).toHaveClass(/is-current/);
  // An automatic refresh loses the window's authority for this specific edit.
  // Count the actual reload calls without tearing down the failing document.
  await page.evaluate(shortClock => {
    const tab = window as any;
    if (shortClock) tab.__LW_KEEP_QUIET_MS_FOR_TEST__ = 13_000;
    tab.reloads = 0;
    tab.__LW_STUDIO_RELOAD_FOR_TEST__ = () => { tab.reloads++; };
  }, !realTiming);
  const reloads = () => page.evaluate(() => (window as any).reloads);
  if (layout) await page.getByTestId('pattern-swatch-fire').click();
  else await pick('Fire');
  await expect(whole).toHaveAttribute('data-swatch-id', 'fire');
  await follows();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_keep_on_piece_v1') || '[]'))).toContain(card.state.projectId);
  // Hold only the independent read after the new commit, not the earlier
  // check of the old copy. Its reply is the last step of the save.
  let reading = false;
  let unblock!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  await page.route('**/api/projects/read?**', async route => {
    if (posts('/api/projects/commit').length) {
      reading = true;
      await gate;
    }
    await route.fallback();
  });
  try {
    bumpMarker(release);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(freshness).toHaveClass(/is-update-ready/);
    // Past the ordinary 5s edit idle window and its 2s recheck.
    await page.waitForTimeout(realTiming ? 110_000 : 7_500);
    expect(posts('/api/config')).toHaveLength(0);
    expect(await reloads(), 'the automatic save is still counting down').toBe(0);
    await expect.poll(() => reading, { timeout: realTiming ? 70_000 : 40_000 }).toBe(true);
    expect(posts('/api/projects/commit')).toHaveLength(1);
    expect(posts('/api/config')).toHaveLength(1);
    expect(posts('/api/config')[0].exact).toEqual({ cardId: TREE_ID, bootId: boot });
    expect((posts('/api/config')[0].body as any).zones).toContainEqual(expect.objectContaining({ patternId: 'fire' }));
    expect(card.state.bootId).not.toBe(boot);
    expect(posts('/api/projects/commit')[0].exact).toEqual({ cardId: TREE_ID, bootId: card.state.bootId });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(2_200);
    expect(await reloads(), 'the editable copy has not been verified yet').toBe(0);
    const reply = page.waitForResponse(res => res.request().method() === 'GET'
      && new URL(res.url()).pathname === '/api/projects/read');
    unblock();
    const response = await reply;
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual(JSON.parse(card.state.projectStore!.text));
  } finally {
    unblock();
  }
  await expect.poll(reloads, { timeout: 16_000 }).toBe(1);
  const { project } = JSON.parse(card.state.projectStore!.text);
  const { groupings } = project.layout;
  const group = groupings.groupings.find((item: { id: string }) => item.id === groupings.activeId);
  const view = columnView(groupings, group.id, activeColumnId(group));
  expect([project.id, project.backup.kind, view.columnName, view.whole?.look?.swatchId])
    .toEqual([card.state.projectId, 'layout-only', 'TEST', 'fire']);
  expect(posts('/api/config')).toHaveLength(1);
  expect(posts('/api/projects/commit')).toHaveLength(1);
  expect(posts('/api/wiring/activate')).toHaveLength(0);
});

test('a short late frame pauses a confirmed pattern save without losing the elapsed quiet time', async ({ page }, info) => {
  const { card, follows, status, pick, delayFrames } = await tree(page, undefined, { wholePlasma: true, firstSave: true });
  const quietMs = 12_000;
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  expect(writes()).toHaveLength(1);
  await page.evaluate(ms => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = ms; }, quietMs);
  await pick('Aurora');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await follows();
  // The nominal save time falls inside a gap in replies on the same live stream.
  const chip = page.getByTestId('installed-project-chip');
  await expect(chip).toHaveText('Save pending');
  const inspecting = Date.now();
  const tools = page.getByRole('button', { name: 'Card tools', exact: true });
  await tools.click();
  await page.getByRole('menuitem', { name: 'Recent check' }).click();
  const check = page.getByRole('dialog', { name: 'Recent check' });
  await expect(check.getByTestId('check-current')).toContainText(card.state.cardId);
  const streaming = card.frames.length;
  await expect.poll(() => card.frames.length).toBeGreaterThan(streaming);
  await check.getByRole('button', { name: 'Close' }).click();
  await expect(chip).toHaveText('Save pending');
  await page.waitForTimeout(Math.max(0, 9_500 - (Date.now() - inspecting)));
  delayFrames(true);
  const started = Date.now();
  try {
    await expect(status).toHaveAttribute('data-follow', 'reconnecting', { timeout: 4_000 });
    await expect.soft(chip).toHaveText('Save waits for card', { timeout: 700 });
    await expect.soft(status).toContainText('Waiting for the card', { timeout: 600 });
    await expect.soft(status).not.toContainText('Reconnecting', { timeout: 200 });
    await page.waitForTimeout(Math.max(0, 2_900 - (Date.now() - started)));
    expect(writes(), 'nothing is written while delivery is uncertain').toHaveLength(1);
  } finally {
    delayFrames(false);
  }
  const released = Date.now();
  const before = card.frames.length;
  await follows();
  await expect(chip).toHaveText('Save pending');
  await expect.poll(() => card.frames.length).toBeGreaterThan(before);
  await expect.poll(() => writes().length, { timeout: 8_000 }).toBe(2);
  expect(Date.now() - released).toBeGreaterThanOrEqual(3_000);
  expect(JSON.stringify(writes()[1].body)).toContain('aurora');
  await expect(page.getByText('Saved to card', { exact: true }).first()).toBeVisible({ timeout: 30000 });
  await tools.click();
  await page.getByRole('menuitem', { name: 'Recent check' }).click({ timeout: 3000 });
  await expect(check).toBeVisible();
  await expect(check.getByTestId('save-timing')).toContainText('Selection to verification');
  await expect(check.getByTestId('save-timing')).toContainText('Paused');
  await expect(check.getByTestId('save-timing')).toContainText('Aurora');
  await expect(check.getByTestId('save-timing')).toContainText('First frame');
  await expect(check.getByTestId('save-timing')).toContainText('Final preview');
  await expect(check.getByTestId('save-timing')).toContainText(/pauses? since selection · First at/);
  await expect(check.getByTestId('save-timing')).toContainText(/gaps? with a timeout · Longest gap/);
  await expect(check.getByTestId('save-timing').getByText(/^[1-9]\d* frame timeouts? · 0 after headers/)).toBeVisible();
  await expect(check.getByTestId('save-timing')).toContainText(/\b[1-9]\d* long gap/);
  await expect(check.getByTestId('card-action-text')).not.toHaveValue(new RegExp(card.state.cardId));
  await expect(check.getByRole('button', { name: 'Clear recent check' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('recent-save.png') });
  await page.keyboard.press('Escape');
  await expect(check).toHaveCount(0);
  await expect(tools).toBeFocused();
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await page.goto('/#screen=card&section=support&tool=connection-log', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('save-timing')).toContainText('Selection to verification');
  await expect(page.getByTestId('save-timing')).toContainText('Longest gap');
  await expect(page.getByTestId('save-timing')).toContainText('overlapped a permission request');
  const recent = page.getByTestId('card-action-text');
  await expect(recent).toBeVisible();
  const receipts = (await recent.inputValue()).split('\n');
  const picked = receipts.find(line => line.includes(' · aurora · frame-accepted'));
  const action = picked?.match(/#\d+ ·/)?.[0];
  expect(action).toBeTruthy();
  const history = receipts.filter(line => action && line.includes(action)).join('\n');
  expect(history).toContain('Save paused while waiting for a frame to reach the card');
  expect(history).toContain('Save countdown resumed after the frame arrived');
  expect(history).toContain('Save countdown reached its deadline');
  expect(history).toMatch(/Save countdown reached its deadline · [0-9]+\.[0-9] s paused/);
  expect(history).not.toContain(card.state.cardId);
  expect(writes()).toHaveLength(2);
});

for (const screen of ['Patterns', 'Layout']) test(screen + ' stopped preview holds the quiet save until rendering resumes', async ({ page }, info) => {
  test.setTimeout(defaultTimingName() === 'real' ? 210_000 : 115_000);
  const { card, follows, status, marker, pick, attempts } = await tree(page, undefined, { wholePlasma: true, firstSave: true });
  const layout = screen === 'Layout';
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  expect(writes(), 'the original design was installed once').toHaveLength(1);
  const baseline = card.requests.length;
  if (layout) {
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    const unfold = page.getByRole('button', { name: 'Unfold the Comps sheet' });
    if (await unfold.isVisible()) await unfold.click();
    await follows();
  }
  const whole = page.getByTestId('comp-cell-c2-whole');
  if (layout) {
    // One selection: the cell chosen in the grid is the row chosen in Layers.
    const layer = page.getByTestId('layers-whole-piece');
    await whole.click();
    await expect(layer).toHaveAttribute('aria-pressed', 'true');
    await expect(whole).toHaveAttribute('data-swatch-id', 'plasma');
    await expect(page.getByTestId('pattern-focus-hint')).toHaveCount(0);
  } else await whole.click();
  const quietMs = 6_500;
  await page.evaluate(ms => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = ms; }, quietMs);
  if (layout) await page.getByTestId('pattern-swatch-fire').click();
  else await pick('Fire');
  await expect(whole).toHaveAttribute('data-swatch-id', 'fire');
  const owed = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_keep_on_piece_v1') || '[]'));
  await expect.poll(owed).toContain(card.state.projectId);
  const renderer = page.locator('iframe[data-pattern-isolation]');
  const error = layout ? page.getByTestId('layout-preview-error') : page.getByText('Pattern preview stopped:', { exact: false });
  for (let stall = 0; stall < 2; stall++) {
    await expect(renderer).toHaveCount(1);
    await follows();
    const before = card.frames.length;
    await expect.poll(() => card.frames.length).toBeGreaterThan(before + 5);
    await renderer.evaluate(frame => frame.remove());
  }
  await expect(error).toBeVisible({ timeout: 5_000 });
  await expect(status).toContainText('Preview stopped');
  await expect(marker).toHaveAttribute('aria-label', 'Selected in Studio');
  await expect.poll(() => card.requests.slice(baseline).some(r => r.path === '/api/stream/stop')).toBe(true);
  const stopped = attempts();
  await page.waitForTimeout(quietMs + 1_800);
  await page.screenshot({ path: info.outputPath('stopped-past-quiet-' + screen + '.png') });
  const stored = card.requests.slice(baseline).filter(r => r.method === 'POST'
    && ['/api/config', '/api/projects/commit', '/api/wiring/activate'].includes(r.path));
  expect(stored.map(r => r.path), 'a broken preview must not overwrite the installed design').toEqual([]);
  expect(attempts()).toBe(stopped);
  await expect(status).toContainText('Preview stopped');
  expect(await owed()).toContain(card.state.projectId);
  // A positive control: the same installation, following an explicit repair,
  // must still be eligible to save itself without a manual save.
  if (layout) await error.getByRole('button', { name: 'Retry' }).click();
  else await pick('Aurora');
  await follows();
  await expect.poll(attempts).toBeGreaterThan(stopped + 3);
  await expect.poll(() => writes().length, { timeout: quietMs + 15_000 }).toBe(2);
  expect(JSON.stringify(writes()[1].body)).toContain(layout ? 'fire' : 'aurora');
});

test('two attached Plasma renderer stalls keep the comp moving without another worker or save', async ({ page }) => {
  const { card, follows, pick } = await tree(page, undefined, { wholePlasma: true });
  await page.evaluate(() => {
    const post = MessagePort.prototype.postMessage;
    const state = (window as any).__plasmaStall = { armed: false, dropped: 0, sent: 0 };
    Object.defineProperty(MessagePort.prototype, 'postMessage', { configurable: true,
      value(this: MessagePort, ...args: any[]) {
        const job = args[0]?.type === 'render' && args[0].job;
        if (job && job.sources.some((code: string) => code.includes('Overlapping sine waves on x/y position'))) {
          if (state.armed) { state.armed = false; state.dropped++; return; }
          state.sent++;
        }
        return Reflect.apply(post, this, args);
      },
    });
  });
  const renderer = page.locator('iframe[data-pattern-isolation]');
  const sent = () => page.evaluate(() => (window as any).__plasmaStall.sent);
  const baseline = card.requests.length;
  for (const n of [1, 2]) {
    await expect(renderer).toHaveCount(1);
    await page.evaluate(() => { (window as any).__plasmaStall.armed = true; });
    await expect.poll(() => page.evaluate(() => (window as any).__plasmaStall.dropped)).toBe(n);
    await expect(renderer).toHaveCount(n === 1 ? 1 : 0);
    if (n === 1) {
      const before = await sent();
      await expect.poll(sent, { timeout: 8_000 }).toBeGreaterThan(before + 2);
    }
    await follows();
    const picture = latestPicture(card.frames);
    expect(picture).toHaveLength(708);
    await expect.poll(() => latestPicture(card.frames)).not.toEqual(picture);
  }
  const last = await sent();
  const before = card.frames.length;
  await expect.poll(() => card.frames.length).toBeGreaterThan(before + 12);
  expect(await sent()).toBe(last);
  await expect(page.getByText('Pattern preview stopped:', { exact: false })).toHaveCount(0);
  expect(card.requests.slice(baseline).filter(r => r.method === 'POST'
    && ['/api/config', '/api/projects/commit', '/api/wiring/activate'].includes(r.path))).toEqual([]);
  await pick('Ocean');
  await expect(renderer).toHaveCount(1);
  await follows();
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'ocean');
});

test('three late Aurora replies give way to a fresh comp picture without a new command', async ({ page }) => {
  const { card, follows, pick } = await tree(page, undefined, { wholePlasma: true });
  await pick('Aurora');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await follows();
  const first = card.frames.length;
  await expect.poll(() => card.frames.length).toBeGreaterThan(first + 12);
  const before = card.requests.length;
  await page.evaluate(() => {
    const post = MessagePort.prototype.postMessage;
    (window as any).__auroraDelays = 0;
    Object.defineProperty(MessagePort.prototype, 'postMessage', { configurable: true,
      value(this: MessagePort, ...args: any[]) {
        const job = args[0]?.type === 'render' && args[0].job;
        if (job && (window as any).__auroraDelays < 3
          && job.sources.some((code: string) => code.includes('const curtain = fbm('))) {
          (window as any).__auroraDelays++;
          setTimeout(() => Reflect.apply(post, this, args), 800);
          return;
        }
        return Reflect.apply(post, this, args);
      },
    });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__auroraDelays), { timeout: 8_000 }).toBe(3);
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(0);
  await follows();
  const after = card.frames.length;
  const picture = latestPicture(card.frames);
  await expect.poll(() => card.frames.length).toBeGreaterThan(after + 12);
  expect(latestPicture(card.frames)).not.toEqual(picture);
  await expect(page.getByText('Pattern preview stopped:', { exact: false })).toHaveCount(0);
  expect(card.requests.slice(before).filter(r => r.method === 'POST'
    && ['/api/control', '/api/config', '/api/projects/commit', '/api/wiring/activate'].includes(r.path))).toEqual([]);
});

test('spaced Ripple delays retire the late renderer and label previous frames while waiting', async ({ page }) => {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const { card, follows } = await tree(page, undefined, { wholePlasma: true });
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('Ripple');
  await page.getByTestId('pattern-tile-ripple').click();
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'ripple');
  await follows();
  const before = card.requests.length;
  const panel = page.getByTestId('controller-panel');
  await page.getByTestId('controller-menu').click();
  await expect(panel).toContainText('Ripple');
  await expect(panel).toContainText('Last frame accepted');
  await page.evaluate(() => {
    const post = MessagePort.prototype.postMessage;
    const probe = (window as any).__ripple = { sent: 0, delays: 0, waiting: false, previous: false };
    // Observe short labels in the same paint, even on a loaded test computer.
    new MutationObserver(() => {
      if (!document.querySelector('[data-testid="piece-status"][data-follow="preview-waiting"]')) return;
      probe.waiting = true;
      if (document.querySelector('[data-testid="controller-panel"]')?.textContent?.includes('Previous picture')) probe.previous = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-follow'] });
    Object.defineProperty(MessagePort.prototype, 'postMessage', { configurable: true,
      value(this: MessagePort, ...args: any[]) {
        const job = args[0]?.type === 'render' && args[0].job;
        if (job && job.sources.some((code: string) => code.includes('params.freq * TAU - t * params.speed * TAU'))
          && [1, 14, 27].includes(++probe.sent)) {
          probe.delays++;
          setTimeout(() => Reflect.apply(post, this, args), 800);
          return;
        }
        return Reflect.apply(post, this, args);
      },
    });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__ripple.delays), { timeout: 12000 }).toBe(3);
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__ripple)).toMatchObject({ waiting: true, previous: true });
  await follows();
  await expect(panel).not.toContainText('Previous picture');
  const count = card.frames.length;
  const picture = latestPicture(card.frames);
  await expect.poll(() => card.frames.length).toBeGreaterThan(count + 12);
  expect(latestPicture(card.frames)).not.toEqual(picture);
  expect(card.requests.slice(before).filter(r => r.method === 'POST'
    && ['/api/control', '/api/config', '/api/projects/commit', '/api/wiring/activate'].includes(r.path))).toEqual([]);
});

test('a stopped preview releases the stream and a new pattern restores delivery', async ({ page }) => {
  const { card, follows, status, marker, pick, attempts } = await tree(page);
  const renderer = page.locator('iframe[data-pattern-isolation]');
  const error = page.getByText('Pattern preview stopped:', { exact: false });
  await expect(renderer).toHaveCount(1);
  await renderer.evaluate(frame => frame.remove());
  await expect(renderer).toHaveCount(1);
  const before = card.frames.length;
  await expect.poll(() => card.frames.length).toBeGreaterThan(before + 3);
  await expect(error).toHaveCount(0);
  await follows();
  // Two stalls in succession must stop the failed renderer. There must
  // be no continuing stream of the last successful picture.
  await renderer.evaluate(frame => frame.remove());
  await expect(error).toBeVisible({ timeout: 5_000 });
  await expect(status).toContainText('Preview stopped', { timeout: 2_000 });
  await expect(marker).not.toHaveAttribute('aria-label', 'Playing on the piece');
  await expect.poll(() => card.requests.filter(r => r.path === '/api/stream/stop').length).toBeGreaterThan(0);
  const stopped = attempts();
  await page.waitForTimeout(1_700);
  expect(attempts()).toBe(stopped);
  await pick('Aurora');
  await follows();
  await expect.poll(attempts).toBeGreaterThan(stopped + 3);
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
});

test('Layout recovers a lost renderer once, stops sending stale frames and honors Retry', async ({ page }) => {
  const { card, follows, status, marker, attempts } = await tree(page);
  await page.evaluate(() => { location.hash = '#screen=layout'; });
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await expect(page.getByTestId('comp-head-c2')).toContainText('TEST');
  await follows();
  const start = attempts();
  await expect.poll(attempts).toBeGreaterThan(start + 3);
  const renderer = page.locator('iframe[data-pattern-isolation]');
  const error = page.getByTestId('layout-preview-error');
  await expect(renderer).toHaveCount(1);
  await renderer.evaluate(frame => frame.remove());
  await expect(renderer).toHaveCount(1, { timeout: 4_000 });
  await expect(error).toHaveCount(0);
  await follows();
  const resumed = card.frames.length;
  await expect.poll(() => card.frames.length).toBeGreaterThan(resumed + 3);
  await renderer.evaluate(frame => frame.remove());
  await expect(error).toContainText('Light preview stopped.');
  await expect(status).toContainText('Preview stopped', { timeout: 2_000 });
  await expect(marker).toHaveAttribute('aria-label', 'Selected in Studio');
  await page.waitForTimeout(1_000);
  const stopped = attempts();
  await page.waitForTimeout(1_500);
  expect(attempts()).toBe(stopped);
  await error.getByRole('button', { name: 'Retry' }).click();
  await follows();
  await expect.poll(attempts).toBeGreaterThan(stopped + 3);
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
});

// Sample the composited screenshot, including any old glow under the markers.
// This uses the same fixed strip positions as tree() but never reads the
// renderer or the controller's choice of colors.
async function wiringBands(page: Page) {
  const stage = page.getByTestId('layout-stage');
  const png = await stage.screenshot({ scale: 'css' });
  return stage.evaluate(async (area, encoded) => {
    const root = area.querySelector('.lw-viewport > svg') as SVGSVGElement;
    const matrix = root.getScreenCTM()!;
    const box = area.getBoundingClientRect();
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], { type: 'image/png' }));
    const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = surface.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return [0, 1, 2, 3].map(strip => [29, 88, 147].map(i => {
      const xy = new DOMPoint(90 + 110 * strip + 15 * Math.sin(i / 9), 20 + i * 2).matrixTransform(matrix);
      const rgb = [0, 0, 0];
      const sample = ctx.getImageData(Math.round(xy.x - box.left) - 6, Math.round(xy.y - box.top) - 6, 13, 13).data;
      for (let p = 0; p < sample.length; p += 4) for (let c = 0; c < 3; c++) rgb[c] += sample[p + c] / 169;
      const high = Math.max(...rgb);
      if (high < 50) return 'dark';
      if (high - Math.min(...rgb) < 38) return 'white';
      return ['red', 'green', 'blue'][rgb.indexOf(high)];
    }));
  }, png.toString('base64'));
}

for (const path of ['direct', 'after Test lights', 'after stopped preview and Test lights']) {
  test(`Wiring Check colors ${path} keeps the editor and its undo history`, async ({ page }, info) => {
    test.setTimeout(100_000);
    const errors: string[] = [];
    page.on('pageerror', error => {
      // Playwright's service worker blocker runs in the opaque pattern sandbox too.
      if (!error.message.includes('Service worker is disabled because the context is sandboxed')) errors.push(error.stack || error.message);
    });
    page.on('console', message => {
      if (message.type() === 'error' && /Error:|The above error/.test(message.text())) errors.push(message.text());
    });
    const { card, follows } = await tree(page);
    await page.evaluate(() => { location.hash = '#screen=layout'; });
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await follows();
    await page.getByTestId('layers-clear-patterns').click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('layers-clear-patterns')).toBeEnabled();
    if (path.includes('stopped preview')) {
      const renderer = page.locator('iframe[data-pattern-isolation]');
      for (let i = 0; i < 2; i++) {
        const before = card.frames.length;
        await expect.poll(() => card.frames.length).toBeGreaterThan(before + 5);
        await renderer.evaluate(frame => frame.remove());
      }
      await expect(page.getByTestId('layout-preview-error')).toContainText('Light preview stopped.');
    }
    await page.getByTestId('mode-wiring').click();
    await follows();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    await expect(undo).toBeEnabled();
    await expect(redo).toBeEnabled();
    const history = async () => [await undo.getAttribute('title'), await redo.getAttribute('title')];
    const before = await history();
    const art = page.getByTestId('layout-stage').locator('.lw-viewport > svg');
    if (path.includes('Test lights')) {
      const lights = page.getByTestId('wire-check');
      await lights.click();
      await expect(lights).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'light-test');
      await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
      await expect.poll(() => new Set(latestPicture(card.frames))).toEqual(new Set(['404040', '000040', '400000']));
      await page.screenshot({ path: info.outputPath('white-test.png') });
      await expect(art).toHaveAttribute('data-light-source', 'wire-test');
      await expect.configure({ soft: true }).poll(() => wiringBands(page), { timeout: 4_000 })
        .toEqual(Array(4).fill(['white', 'white', 'white']));
      await lights.click();
      await expect(lights).toHaveAttribute('aria-pressed', 'false');
    }
    const colors = page.getByTestId('wire-colors-check');
    await colors.click();
    await expect(page.getByTestId('wire-colors')).toContainText('Does the piece look the same?');
    await expect.poll(() => new Set(latestPicture(card.frames))).toEqual(new Set(['400000', '004000', '000040']));
    await expect(page.getByTestId('wire-colors-yes')).toBeEnabled();
    await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'light-test');
    await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
    await page.screenshot({ path: info.outputPath('rgb-test.png') });
    await expect(art).toHaveAttribute('data-light-source', 'wire-colors');
    await expect.configure({ soft: true }).poll(() => wiringBands(page), { timeout: 4_000 })
      .toEqual(Array(4).fill(['red', 'green', 'blue']));
    expect(await history()).toEqual(before);
    expect(errors).toEqual([]);
    await colors.click();
    await expect(page.getByTestId('wire-colors')).toHaveCount(0);
    await follows();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await expect(art).not.toHaveAttribute('data-light-source', /wire-/);
    if (!path.includes('stopped preview')) {
      await follows();
      await expect.poll(() => new Set(latestPicture(card.frames)).size).toBeGreaterThan(5);
      await page.getByTestId('what-plays').click();
      await expect(page.getByTestId('what-plays-source')).toContainText('Sending from Layout');
      const rows = page.getByTestId('what-plays-coverage');
      await expect(rows).toContainText('Forge · 3 strips');
      await expect(rows).toContainText('Ocean · 1 strip');
      await page.screenshot({ path: info.outputPath('comp-after-light-test.png') });
    }
    expect(errors).toEqual([]);
  });
}

test('Wiring requires fresh answers after an interrupted color check recovers', async ({ page }, info) => {
  const { card, follows, status, delayFrames } = await tree(page);
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-wiring').click();
  await follows();
  const toggle = page.getByTestId('wire-colors-check');
  const yes = page.getByTestId('wire-colors-yes');
  const retry = page.getByTestId('wire-colors-retry');
  await toggle.click();
  await expect(yes).toBeEnabled();
  const start = card.requests.length;
  const first = card.frames.length;
  delayFrames(true);
  try {
    await expect(yes).toHaveCount(0, { timeout: 4_000 });
    await expect(page.getByTestId('wire-colors')).toContainText('Color check interrupted.');
  } finally {
    delayFrames(false);
  }
  await expect.poll(() => card.frames.length).toBeGreaterThan(first);
  await expect(retry).toBeEnabled();
  await expect(yes).toHaveCount(0);
  await expect(page.getByTestId('wire-colors-no')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('ask-colors-again.png') });
  await retry.click();
  await expect(yes).toBeEnabled();
  await expect(retry).toHaveCount(0);
  await expect(status).toHaveAttribute('data-follow', 'light-test');
  await expect.poll(() => new Set(latestPicture(card.frames))).toEqual(new Set(['400000', '004000', '000040']));
  expect(card.requests.slice(start).filter(r => r.method === 'POST'
    && ['/api/control', '/api/config', '/api/stream/stop'].includes(r.path))).toEqual([]);
  await toggle.click();
  await follows();
});

test('Wiring Check colors on GPIO 16 leaves the other three strips dark in the preview and the stream', async ({ page }, info) => {
  test.setTimeout(95_000);
  const { card, follows, status } = await tree(page);
  const colorChanges = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/control'
    && (r.body as { colorOrder?: string })?.colorOrder);
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-wiring').click();
  await follows();
  const row = page.getByTestId('wire-pin-16');
  await row.locator('.lyr-wire-pinname').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('wire-colors-check').click();
  await expect(status).toHaveAttribute('data-follow', 'light-test');
  await expect(page.getByTestId('wire-check-lights-state')).toHaveAttribute('data-lights-state', 'live');
  const dark = ['dark', 'dark', 'dark'];
  await expect.poll(() => {
    const picture = latestPicture(card.frames);
    return picture.length === 708 && picture.every((pixel, index) => {
      if (index < 177 || index >= 354) return pixel === '000000';
      return pixel === ['400000', '004000', '000040'][Math.floor((index - 177) / 59)];
    });
  }, { timeout: 10_000 }).toBe(true);
  await page.screenshot({ path: info.outputPath('rgb-single-output.png') });
  expect.soft(colorChanges()).toEqual([]);
  await expect.soft(page.getByTestId('wire-colors')).toContainText('GPIO 16', { timeout: 3000 });
  await expect.soft(page.getByTestId('wire-colors-no')).toHaveCount(0, { timeout: 1000 });
  await expect.poll(() => wiringBands(page), { timeout: 5_000 })
    .toEqual([dark, ['red', 'green', 'blue'], dark, dark]);
  await page.getByTestId('wire-colors').getByRole('button', { name: 'Done', exact: true }).click({ timeout: 3000 });
  await expect(page.getByTestId('wire-colors')).toHaveCount(0);
  await page.getByTestId('mode-arrange').click();
  await follows();
  expect(colorChanges()).toEqual([]);
  await expect.poll(() => new Set(latestPicture(card.frames)).size).toBeGreaterThan(5);
});

// The practice card takes 320 + 320 + 68 pixels per complete picture. Exclude
// partial pictures so successive reads always refer to the same strip offsets.
function latestPicture(frames: string[][]) {
  for (let i = frames.length - 1; i >= 2; i--) {
    if (frames[i].length === 68 && frames[i - 1].length === 320 && frames[i - 2].length === 320) {
      return frames.slice(i - 2, i + 1).flat();
    }
  }
  return [];
}

for (const layout of [false, true]) {
  test(`${layout ? 'Layout' : 'Patterns'} Clear all sends a blank TEST picture until Undo`, async ({ page }) => {
    const { card, follows } = await tree(page);
    if (layout) {
      await page.evaluate(() => { location.hash = '#screen=layout'; });
      await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
      await follows();
    }
    const litCount = () => latestPicture(card.frames).filter(pixel => pixel !== '000000').length;
    await expect.poll(litCount).toBeGreaterThan(0);
    const erase = page.getByTestId(layout ? 'layers-clear-patterns' : 'comp-clear-all');
    const before = card.frames.length;
    await erase.click();
    await expect.poll(() => card.frames.length).toBeGreaterThan(before + 6);
    await expect.poll(litCount, { timeout: 3_000 }).toBe(0);
    expect(latestPicture(card.frames)).toHaveLength(708);
    await expect(erase).toBeDisabled();
    if (layout) await expect(page.getByTestId('layers-parts')).toContainText('playing 0 of');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(litCount).toBeGreaterThan(0);
    await expect(erase).toBeEnabled();
    if (layout) await expect(page.getByTestId('layers-parts')).not.toContainText('playing 0 of');
    await expect(page.getByTestId('comp-head-c1')).toContainText('By GPIO');
    await expect(page.getByTestId('comp-head-c2')).toContainText('TEST');
  });
}

test('Layout hover previews a comp locally until the operator selects it', async ({ page }, info) => {
  const { card, follows, marker } = await tree(page);
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await follows();
  const current = page.getByTestId('comp-head-c2');
  const other = page.getByTestId('comp-head-c1');
  // Leave TEST intentionally blank. Even a single packet of the other
  // comp's Fire would be visible despite the active comp still saying TEST.
  const clear = page.getByTestId('layers-clear-patterns');
  await clear.click();
  await expect(clear).toBeDisabled();
  const lit = (pixels: string[]) => pixels.some(pixel => pixel !== '000000');
  await expect.poll(() => {
    const picture = latestPicture(card.frames);
    return picture.length === 708 && !lit(picture);
  }).toBe(true);
  const checkHover = async (expectedLit: boolean) => {
    const start = card.frames.length;
    await expect.poll(() => card.frames.length, { timeout: 12_000 }).toBeGreaterThanOrEqual(start + 18);
    const frames = card.frames.slice(start);
    if (expectedLit) {
      expect(latestPicture(frames).some(pixel => pixel !== '000000')).toBe(true);
    } else {
      expect(frames.filter(lit).length, 'No hovered pixels may reach the card').toBe(0);
    }
  };
  const posts = card.requests.length;
  await other.hover();
  await expect(current).toHaveAttribute('data-playing', 'true');
  await expect(marker).toHaveAttribute('aria-label', 'Playing on the piece');
  await page.screenshot({ path: info.outputPath('hover-while-playing.png') });
  await checkHover(false);
  await page.mouse.move(5, 5);
  await checkHover(false);
  await other.click();
  await expect(other).toHaveAttribute('data-playing', 'true');
  await expect.poll(() => lit(latestPicture(card.frames))).toBe(true);
  await checkHover(true);
  expect(card.requests.slice(posts).filter(r => r.method === 'POST'
    && ['/api/config', '/api/projects/commit', '/api/wiring/activate'].includes(r.path))).toEqual([]);
});

test('A picture trial and Before stay in Layout while a chosen overlay reaches the card', async ({ page }) => {
  const { card, follows } = await tree(page);
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
  await follows();
  await page.getByTestId('layers-clear-patterns').click();
  const blank = (p: string) => p === '000000';
  const hasBlue = (pixels: string[]) => pixels.some(p => parseInt(p.slice(4, 6), 16) > parseInt(p.slice(0, 2), 16));
  const onScreen = () => page.locator('[data-testid^="strip-led-"] circle').evaluateAll(elements =>
    elements.some(node => {
      const [r, , b] = (node.getAttribute('fill')?.match(/\d+/g) ?? []).map(Number);
      return b > r;
    }));
  const readFrames = async () => {
    const start = card.frames.length;
    await expect.poll(() => card.frames.length, { timeout: 12_000 }).toBeGreaterThanOrEqual(start + 18);
    return card.frames.slice(start).flat();
  };
  await expect.poll(() => latestPicture(card.frames).filter(blank).length).toBe(708);
  await page.getByTestId('dock-tab-overlays').click();
  const clouds = page.getByTestId('placed-swatch-loop-clouds');
  await clouds.hover();
  await expect.poll(onScreen).toBe(true);
  expect.soft((await readFrames()).every(blank), 'A pointer preview is local').toBe(true);
  await clouds.click();
  await expect.poll(() => hasBlue(latestPicture(card.frames))).toBe(true);
  await page.getByTestId('overlay-colour').click();
  await page.getByTestId('overlay-look-gold').click();
  await expect.poll(onScreen).toBe(false);
  await expect.poll(() => hasBlue(latestPicture(card.frames))).toBe(false);
  const before = page.getByTestId('overlay-before');
  await before.focus();
  await page.keyboard.down('Space');
  try {
    await expect.poll(onScreen).toBe(true);
    const outgoing = await readFrames();
    expect(outgoing.every(blank), 'Keep the placed picture playing').toBe(false);
    expect(hasBlue(outgoing), 'Holding Before only changes the screen').toBe(false);
  } finally {
    await page.keyboard.up('Space');
  }
  await expect.poll(onScreen).toBe(false);
  await follows();
});

test('the 708-pixel comp keeps moving after a lost renderer and a quiet period', async ({ page }) => {
  const holdMs = defaultTimingName() === 'real' ? 300_000 : 5_000;
  test.setTimeout(holdMs + 60_000);
  // Keep the code under test fixed during the hold, even on a shared Vite
  // instance. This only quiets the dev server's hot-reload socket.
  await page.routeWebSocket(url => isLoopbackHost(url.hostname) && url.pathname === '/' && url.searchParams.has('token'),
    socket => socket.send('{"type":"connected"}'));
  const { card, follows, marker } = await tree(page);
  const renderer = page.locator('iframe[data-pattern-isolation]');
  const latest = () => latestPicture(card.frames);
  const start = Date.now();
  let interrupted = false;
  while (Date.now() - start < holdMs) {
    if (!interrupted && Date.now() - start > holdMs / 2) {
      await renderer.evaluate(frame => frame.remove());
      interrupted = true;
    }
    const before = card.frames.length;
    const lastPicture = latest();
    await page.waitForTimeout(2_500);
    expect(card.frames.length).toBeGreaterThan(before + 3);
    expect(latest()).toHaveLength(708);
    expect(latest().slice(0, 177)).not.toEqual(lastPicture.slice(0, 177));
    expect(latest().slice(177, 354)).not.toEqual(lastPicture.slice(177, 354));
    await expect(page.getByText('Pattern preview stopped:', { exact: false })).toHaveCount(0);
    await expect(marker).toHaveAttribute('data-live', 'true');
  }
  expect(interrupted).toBe(true);
  await follows();
  const posts = card.requests.filter(r => r.method === 'POST' && r.path === '/api/stream/frame');
  expect(posts.length).toBeGreaterThan(6);
  expect(posts.every(r => r.exact?.cardId === TREE_ID && r.exact?.bootId === card.state.bootId)).toBe(true);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(0);
});
