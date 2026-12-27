import { expect, test, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';

test.beforeEach(async ({ page }) => {
  // The simulated card routes below are the only allowed sources of card data.
  await page.context().route(url => url.hostname !== 'localhost', route => route.abort('connectionrefused'));
});

test('card reconstruction preserves installed playlist and startup look', async ({ page }) => {
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });

  const reconstructed = await page.evaluate(async () => {
    const setup = await import('/src/v3/lw-setup.jsx');
    return setup.reconstructInstalledCardState({
      skeleton: {
        outputs: [{ id: 'out1', name: 'Output 1', pin: 18, pixels: 41 }],
        led: { type: 'WS2815', colorOrder: 'RGB' },
        strips: [{ id: 'strip-1', name: 'Output 1', pixelCount: 41 }],
        portRoles: [{ portId: '18', role: 'strip', pixelCount: 41 }],
      },
      patterns: {
        currentId: 'fire',
        currentIndex: 1,
        patterns: [
          { id: 'aurora', label: 'Aurora', mode: 'procedural', zones: [{ id: 'strip-1', label: 'Output 1', patternId: 'aurora' }] },
          { id: 'fire', label: 'Fire', mode: 'procedural', zones: [{ id: 'strip-1', label: 'Output 1', patternId: 'fire' }] },
          { id: 'ocean', label: 'Ocean', mode: 'procedural', zones: [{ id: 'strip-1', label: 'Output 1', patternId: 'ocean' }] },
        ],
      },
      zones: {
        startupPatternId: 'aurora',
        zones: [{
          id: 'strip-1', label: 'Output 1', patternId: 'aurora',
          brightness: 0.72, speed: 1.15, hueShift: 12,
          customHue: 34, customSaturation: 210,
          customBreathe: true, breatheLowerPct: 30,
          breatheUpperPct: 90, breatheCycleSeconds: 6,
          customDrift: false,
        }],
      },
      cardId: 'lw-recon-fixture',
    });
  });

  expect(reconstructed.devices.standaloneController.looks).toHaveLength(3);
  expect(reconstructed.devices.standaloneController.looks).toEqual([
    expect.objectContaining({ id: 'card-aurora', label: 'Aurora', defaultLook: expect.objectContaining({ patternId: 'aurora' }) }),
    expect.objectContaining({ id: 'card-fire', label: 'Fire', defaultLook: expect.objectContaining({ patternId: 'fire' }) }),
    expect.objectContaining({ id: 'card-ocean', label: 'Ocean', defaultLook: expect.objectContaining({ patternId: 'ocean' }) }),
  ]);
  expect(reconstructed.devices.standaloneController.playlist).toEqual([
    expect.objectContaining({ id: 'aurora', type: 'combo', lookId: 'card-aurora', label: 'Aurora', enabled: true }),
    expect.objectContaining({ id: 'fire', type: 'combo', lookId: 'card-fire', label: 'Fire', enabled: true }),
    expect.objectContaining({ id: 'ocean', type: 'combo', lookId: 'card-ocean', label: 'Ocean', enabled: true }),
  ]);
  expect(reconstructed.devices.standaloneController.defaultLook).toEqual(expect.objectContaining({
    patternId: 'aurora', brightness: 0.72, speed: 1.15, hueShift: 12,
    customHue: 34, customSaturation: 210, customBreathe: true,
    breatheLowerPct: 30, breatheUpperPct: 90, breatheCycleSeconds: 6,
    customDrift: false,
  }));
  expect(reconstructed.devices.standaloneController.activeLookId).toBe('card-fire');

  // Defect C1b: the reconstruction marks itself so it is never described as
  // a complete editable backup — see projectCopyLabel.js's projectCopyKind,
  // the one place `origin` is read back into a display label.
  expect(reconstructed.origin.kind).toBe('card-partial');
  expect(reconstructed.origin.cardId).toBe('lw-recon-fixture');
  expect(typeof reconstructed.origin.at).toBe('number');
});

// ── the label a reconstruction gets in Projects (defect C1c) ───────────────
//
// C1b wired `origin` into `reconstructInstalledCardState`, `migrateProject`,
// and `projectCopyKind`/`ProjectsPanel.describeAssociation`. It could not yet
// reach the screen: `ProjectContext.jsx`'s `applyProject` reads a migrated
// project into a large set of individually-tracked React state variables — an
// explicit allow-list with no slot for `origin` — and `serializeProject`
// (what ProjectsPanel reads to build the association label) reconstructs the
// live project from those same state variables, so `origin` was dropped the
// instant it passed through `applyProject`, from ANY source. And
// `lw-setup.jsx`'s `applyCardParts` built its replacement project from its
// own explicit allow-list off `parts` — strips, portRoles, patchBoard,
// wiring, devices.standaloneController — without threading `parts.origin`
// through either. C1c threads both.

const CARD_ID = 'lw-recon-legacy-card';
const PROJECT_ID = 'lwproj-recon-legacy-piece';

function legacyReconstructStatus(overrides = {}) {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId: CARD_ID, firmwareVersion: '1.1.15', buildId: 'a'.repeat(40), buildNumber: 1306,
    bootId: 'boot-recon-1', runtimePhase: 'ready', knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true,
    configValid: true, provisionalSetup: false, safeMode: false,
    projectId: PROJECT_ID, projectRevision: 0, projectFingerprint: '',
    piece: { id: PROJECT_ID, name: 'Reconstructed piece' },
    outputs: [{
      id: 'out1', pin: 18, pixels: 41, gpio: 18, count: 41,
      segments: [{ id: 'run-strip-1', count: 41, direction: 'forward' }],
    }],
    ...overrides,
  };
}

async function dispatchCardLink(page, events) {
  await page.evaluate(async (nextEvents) => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const link = getSharedCardLink();
    for (const event of nextEvents) link.dispatch(event);
  }, events);
}

// Seed the previous worker's project before Studio opens. Writing it into
// storage underneath a running empty editor races its own startup recovery.
// Only seed once, so reloads must keep the project's real recovery copy.
async function startWithExistingDraft(page: Page) {
  const project = createDefaultProject();
  project.id = 'my-other-piece';
  project.name = 'My other piece';
  project.layout.starterPending = false;
  project.portRoles = [{ pin: 5, role: 'strip', pixelCount: 30, controlKind: '' }];
  await page.addInitScript(draft => {
    if (window !== window.top || sessionStorage.getItem('reconstruction-started')) return;
    sessionStorage.setItem('reconstruction-started', '1');
    localStorage.setItem('lw_autosave_v3', JSON.stringify(draft));
  }, project);
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  const name = page.getByTestId('card-draft-difference');
  await expect(name).toContainText(project.name);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(name).toContainText(project.name);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(project.id);
}

async function exerciseInstalledProjectReconstruction(page: Page, looksReadable: boolean) {
  const status = legacyReconstructStatus({ lookCount: 2 });
  const cardRequests: string[] = [];
  let cardOnline = true;
  await page.route('http://lightweaver.local/**', route => {
    cardRequests.push(route.request().method());
    if (!cardOnline) return route.abort('connectionrefused');
    const url = new URL(route.request().url());
    if (url.pathname === '/api/status' || url.pathname === '/api/firmware-info') {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ...status, bridgeVersion: 6 }),
      });
    }
    if (url.pathname === '/api/wiring/status') {
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, state: 'known-good', hasCandidate: false, outputs: status.outputs }) });
    }
    if (url.pathname === '/api/patterns' && looksReadable) {
      return route.fulfill({ json: {
        currentId: 'fire', currentIndex: 1,
        patterns: [
          { id: 'aurora', label: 'Aurora', mode: 'procedural', zones: [{ id: 'strip-1', label: 'Output 1', patternId: 'aurora' }] },
          { id: 'fire', label: 'Fire', mode: 'procedural', zones: [{ id: 'strip-1', label: 'Output 1', patternId: 'fire' }] },
        ],
      } });
    }
    // Older cards can lack the optional zones endpoint. A missing look list
    // is different: opening it could drop installed looks on the next save.
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ok":false}' });
  });
  await page.addInitScript(({ cardId, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, firmwareVersion, buildId }));
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, status);

  await startWithExistingDraft(page);
  await dispatchCardLink(page, [{
    type: 'direct-status', connected: true, host: 'lightweaver.local',
    card: { id: CARD_ID, firmwareVersion: status.firmwareVersion, buildId: status.buildId },
    expectedCard: { id: CARD_ID, firmwareVersion: status.firmwareVersion, buildId: status.buildId },
    readiness: status,
  }]);

  const adopt = page.getByRole('button', { name: 'Open installed project', exact: true });
  await expect(adopt).toBeVisible({ timeout: 10000 });
  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await adopt.click();

  if (!looksReadable) {
    await expect(page.getByRole('alert').filter({ hasText: 'Studio could not read every look on this card' })).toBeVisible();
    await expect(page.getByTestId('card-draft-difference')).toContainText('My other piece');
    await expect(adopt).toBeEnabled();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id))
      .toBe('my-other-piece');
    expect(cardRequests.every(method => method === 'GET')).toBe(true);
    return;
  }

  await expect.poll(() => page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const library = JSON.parse(localStorage.getItem('lw_project_library_v1') || '{}');
    return {
      id: project.id,
      origin: project.origin,
      looks: project.devices?.standaloneController?.looks?.map(look => look.label),
      previousDraftSaved: library.records?.some(record => record.project?.id === 'my-other-piece'),
    };
  })).toMatchObject({
    id: PROJECT_ID,
    origin: { kind: 'card-partial', cardId: CARD_ID, at: expect.any(Number) },
    looks: ['Aurora', 'Fire'],
    previousDraftSaved: true,
  });
  await page.getByTestId('topbar-brand').click();
  await expect(page.getByTestId('projects-panel')).toBeVisible();
  await expect(page.getByTestId('projects-association')).toHaveText('Card copy (partial, no artwork)');

  cardOnline = false;
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Reconstructed piece');
  await page.getByTestId('topbar-brand').click();
  await expect(page.getByTestId('projects-association')).toHaveText('Card copy (partial, no artwork)');
  expect(cardRequests.every(method => method === 'GET')).toBe(true);
}

test('Open installed project saves a partial copy whose label survives an offline reload', async ({ page }) => {
  await exerciseInstalledProjectReconstruction(page, true);
});

test('Open installed project preserves the draft when the installed look list cannot be read', async ({ page }) => {
  await exerciseInstalledProjectReconstruction(page, false);
});

test('delayed reconstruction keeps a newer project edit and remains retryable', async ({ page }, testInfo) => {
  const status = legacyReconstructStatus();
  let delayReadbacks = true;
  let pendingReadbackCount = 0;
  let releaseReadbacks;
  const heldReadbacks = new Promise(resolve => { releaseReadbacks = resolve; });
  let signalReadbacksStarted;
  const readbacksStarted = new Promise(resolve => { signalReadbacksStarted = resolve; });
  await page.route('http://lightweaver.local/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/status' || url.pathname === '/api/firmware-info') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(status) });
    }
    if (url.pathname === '/api/wiring/status') {
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, state: 'known-good', hasCandidate: false, outputs: status.outputs }) });
    }
    if (['/api/patterns', '/api/zones'].includes(url.pathname)) {
      if (delayReadbacks) {
        pendingReadbackCount += 1;
        if (pendingReadbackCount === 2) signalReadbacksStarted();
        await heldReadbacks;
      }
      if (url.pathname === '/api/patterns') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          currentId: 'aurora', currentIndex: 0,
          patterns: [{ id: 'aurora', label: 'Aurora', mode: 'procedural', zones: [
            { id: 'strip-1', label: 'Output 1', patternId: 'aurora' },
          ] }],
        }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        startupPatternId: 'aurora', zones: [{ id: 'strip-1', label: 'Output 1', patternId: 'aurora', brightness: 1 }],
      }) });
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ok":false}' });
  });
  await page.addInitScript(({ cardId, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, firmwareVersion, buildId }));
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, status);

  await startWithExistingDraft(page);
  await dispatchCardLink(page, [{
    type: 'direct-status', connected: true, host: 'lightweaver.local',
    card: { id: CARD_ID, firmwareVersion: status.firmwareVersion, buildId: status.buildId },
    expectedCard: { id: CARD_ID, firmwareVersion: status.firmwareVersion, buildId: status.buildId },
    readiness: status,
  }]);

  const adopt = page.getByTestId('installed-project-open');
  await expect(adopt).toBeVisible({ timeout: 10000 });
  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await adopt.click();
  await readbacksStarted;
  // Card Home labels the installed project. Edit the draft in its workspace.
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await page.getByTestId('project-name-edit').click();
  const nameInput = page.getByTestId('project-name-input');
  await nameInput.fill('Work edited during readback');
  await nameInput.press('Enter');
  await expect(page.getByTestId('project-name-edit')).toContainText('Work edited during readback');

  releaseReadbacks();
  await expect.poll(() => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    return { id: draft.id, name: draft.name };
  })).toEqual({ id: 'my-other-piece', name: 'Work edited during readback' });
  await page.getByRole('button', { name: 'Card', exact: true }).click();
  await expect(page.getByTestId('card-draft-difference')).toContainText('Work edited during readback');
  await page.screenshot({ path: testInfo.outputPath('adoption-stale-edit-preserved.png'), fullPage: true });

  // A fresh explicit retry captures the edited workspace's current lifecycle
  // marker. Starting dirty is still an intentional adoption choice.
  delayReadbacks = false;
  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await adopt.click();
  await expect(page.getByTestId('card-playback-home')).toBeVisible({ timeout: 10000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id))
    .toBe(PROJECT_ID);
});

test('an autosaved project carrying a card-partial origin still shows the partial label after reload', async ({ page }) => {
  const seeded = JSON.stringify({
    version: 3,
    id: 'lwproj-seeded-partial',
    name: 'Seeded partial copy',
    origin: { kind: 'card-partial', cardId: 'x', at: 1 },
  });
  await page.addInitScript((project) => {
    localStorage.clear();
    localStorage.setItem('lw_autosave_v3', project);
  }, seeded);

  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.crumb .proj')).toHaveText('Seeded partial copy');

  await page.getByTestId('topbar-brand').click();
  await expect(page.getByTestId('projects-panel')).toBeVisible();
  await expect(page.getByTestId('projects-association')).toHaveText('Card copy (partial, no artwork)');
});
