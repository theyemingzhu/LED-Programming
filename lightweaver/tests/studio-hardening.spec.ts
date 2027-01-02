import { test, expect } from '@playwright/test';
import { createDefaultProject, migrateProject } from '../src/lib/projectModel.js';
import { buildCardRuntimePackageFromProject } from '../src/lib/cardRuntimeProject.js';
import { compileWiring } from '../src/lib/wiringCompiler.js';
import { projectAction } from './harness/projectActions';
import { openStudioPlace } from './harness/rooms';

const DEFAULT_PROJECT = migrateProject(createDefaultProject());
const DEFAULT_RUNTIME = buildCardRuntimePackageFromProject({
  projectId: DEFAULT_PROJECT.id,
  projectName: DEFAULT_PROJECT.name,
  strips: DEFAULT_PROJECT.layout.strips,
  patchBoard: DEFAULT_PROJECT.layout.patchBoard,
  standaloneController: DEFAULT_PROJECT.devices.standaloneController,
}).config;
const CURRENT_TEST_OUTPUTS = [{
  id: 'out1',
  pin: 16,
  pixels: 44,
  direction: 'forward',
  segments: [{ id: 'out1-full', count: 44, direction: 'forward' }],
}];

// The card's own identity, published by both status envelopes. Studio reads
// the installed-project identity off `/api/status` (see
// installedProjectIdFromCardStatus) and the readiness contract off the same
// payload, so a fixture that answers only `{ ok, cardId }` describes a card
// that can never classify as ready — every install-shaped control stays
// disabled and every acknowledgement assertion below times out on a button
// that was never enabled. Keep this envelope canonical: contract version,
// identity, boot id, the three readiness booleans, and the installed project.
const HARDENING_FIRMWARE_VERSION = '1.0.0';
const HARDENING_BUILD_ID = 'studio-hardening-build';

function expectOceanInStartup(config: any) {
  const startup = config?.looks?.find((look: any) => look.id === config.startupPatternId);
  expect(startup, 'the installed startup look must exist').toBeDefined();
  const patterns = startup.mode === 'combo'
    ? startup.zones.map((zone: any) => zone.patternId)
    : [startup.preset || startup.id];
  expect(patterns).toContain('ocean');
}

// The fixture card already holds a project, so "installation recorded" is true
// before Save is pressed. Wait for the save itself: the card's config plays Ocean.
async function waitForOceanOnCard(card: any) {
  await expect.poll(() => {
    const config = card.installedConfig();
    const startup = config?.looks?.find((look: any) => look.id === config.startupPatternId);
    if (!startup) return [];
    return startup.mode === 'combo' ? startup.zones.map((zone: any) => zone.patternId) : [startup.preset || startup.id];
  }, { timeout: 15000 }).toContain('ocean');
}

// A live control grant is keyed by a chip ID. A descriptive alias here would
// leave the fixture in viewing mode before the simulated save even starts.
async function mockConnectedCard(page: any, cardId = 'lw-57ad10c0de01', options: any = {}) {
  const firmwareVersion = options.firmwareVersion || HARDENING_FIRMWARE_VERSION;
  const buildId = options.buildId || HARDENING_BUILD_ID;
  // The fixture represents an already wired card by default. A synthetic
  // full-strip output changes physical wiring and correctly enters the staged
  // light test, which is unrelated to the look-only install cases below.
  const initialOutputs = options.matchingStudioWiring !== false
    ? compileWiring({
      wiring: DEFAULT_PROJECT.layout.wiring,
      strips: DEFAULT_PROJECT.layout.strips,
      groups: DEFAULT_PROJECT.layout.layerGroups,
    }).outputs
    : CURRENT_TEST_OUTPUTS;
  let installedConfig: any = {
    ...structuredClone(DEFAULT_RUNTIME),
    led: { ...structuredClone(DEFAULT_RUNTIME.led), outputs: structuredClone(initialOutputs) },
  };
  let candidateConfig: any = null;
  let wiringState = 'known-good';
  const activationId = 'studio-hardening-activation';
  const wiringOperations: string[] = [];
  let bootId = `${cardId}-boot`;
  // An activation whose response was lost can still boot the candidate.
  // Both probes must describe the running setup. Keep the confirmed copy
  // separate until an explicit confirmation so rollback can restore it.
  const testing = () => wiringState === 'testing' && !!candidateConfig;
  const running = () => testing() ? candidateConfig : installedConfig;
  // Filled in after the first reload so the fixture uses the actual project.
  const cardProject: { id: string; fingerprint: string } = { id: '', fingerprint: '' };
  const runtimeIdentity = () => {
    const config = running();
    return {
      app: 'Lightweaver',
      cardId,
      firmwareVersion,
      buildId,
      bootId,
      projectId: config.projectId || cardProject.id,
      projectRevision: config.projectRevision ?? 0,
      projectFingerprint: config.projectFingerprint || cardProject.fingerprint,
      wiringRevision: config.wiringRevision,
      wiringDigest: config.wiringDigest,
      outputs: config.led.outputs,
      lookCount: config.looks.length,
    };
  };
  await page.route('**/api/firmware-info', route => route.fulfill({ json: runtimeIdentity() }));
  // The save comparison must see this card's actual running list, including
  // any staged candidate. A refused network request is a different failure.
  await page.route('**/api/patterns', route => {
    const config = running();
    return route.fulfill({ json: {
      currentId: config.startupPatternId,
      patterns: config.looks.map((look: any) => ({
        ...look, mode: look.mode || 'procedural', runtimePatternId: look.preset || look.id,
      })),
    } });
  });
  await page.route('**/api/status', route => route.fulfill({
    json: {
      ...runtimeIdentity(),
      ok: true,
      provisioningContractVersion: 1,
      runtimePhase: testing() ? 'recovering' : 'ready',
      configValid: true,
      wiringProbation: { active: testing(), remainingMs: testing() ? 84_000 : 0 },
      knownGoodProject: !testing(),
      commandReady: !testing(),
      outputReady: true,
      playbackReady: !testing(),
      capabilities: { physicalFrameOrder: { version: 1 } },
      piece: { id: running().projectId || cardProject.id },
      led: { pixels: running().led.pixels },
    },
  }));
  await page.route('**/api/zones', route => route.fulfill({
    json: { ok: true, zones: DEFAULT_RUNTIME.zones },
  }));
  await page.route('**/api/config', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: installedConfig });
      return;
    }
    const incomingConfig = JSON.parse(route.request().postData() || '{}');
    options.onConfigRequest?.(structuredClone(incomingConfig));
    if (options.configGate) await options.configGate();
    if (options.configDelayMs) await new Promise(resolve => setTimeout(resolve, options.configDelayMs));
    if (options.forceStagedConfig) {
      candidateConfig = incomingConfig;
      wiringState = 'staged';
      await route.fulfill({ json: {
        ok: true,
        state: wiringState,
        activationId,
        currentOutputs: candidateConfig?.led?.outputs || [],
      } });
      return;
    }
    installedConfig = incomingConfig;
    await route.fulfill({ json: { ok: true, requiresReboot: false } });
  });
  await page.route('**/api/wiring/candidate', async route => {
    wiringOperations.push('candidate');
    candidateConfig = JSON.parse(route.request().postData() || '{}').candidate;
    options.onConfigRequest?.(structuredClone(candidateConfig));
    if (options.configGate) await options.configGate();
    if (options.configDelayMs) await new Promise(resolve => setTimeout(resolve, options.configDelayMs));
    wiringState = 'staged';
    await route.fulfill({ json: {
      ok: true,
      state: wiringState,
      activationId,
      currentOutputs: installedConfig?.led?.outputs || [],
    } });
  });
  await page.route('**/api/wiring/activate', async route => {
    wiringOperations.push('activate');
    bootId += '-activate';
    wiringState = 'testing';
    if (options.ambiguousActivate && !options.activationDropped) {
      options.activationDropped = true;
      await route.abort('connectionrefused');
      return;
    }
    await route.fulfill({ json: { ok: true, state: wiringState, activationId, remainingProbationMs: 90000, currentOutputs: candidateConfig?.led?.outputs || [] } });
  });
  await page.route('**/api/wiring/status', async route => {
    wiringOperations.push('status');
    const hasCandidate = Boolean(candidateConfig);
    const identity = candidateConfig || installedConfig;
    await route.fulfill({ json: {
      app: 'Lightweaver',
      ok: true,
      state: wiringState,
      candidateState: hasCandidate ? (wiringState === 'testing' ? 'awaiting-confirmation' : 'staged') : 'none',
      hasCandidate,
      cardId,
      firmwareVersion,
      buildId,
      ...(hasCandidate ? { activationId } : {}),
      projectRevision: identity?.projectRevision ?? 0,
      projectFingerprint: identity?.projectFingerprint ?? '',
      productionJobId: identity?.productionJobId ?? '',
      productionJobDigest: identity?.productionJobDigest ?? '',
      wiringRevision: identity?.wiringRevision ?? 0,
      wiringDigest: identity?.wiringDigest ?? '',
      ledType: identity?.led?.type || 'WS2812B',
      colorOrder: identity?.led?.colorOrder || 'RGB',
      maxMilliamps: identity?.led?.maxMilliamps ?? 1500,
      nextStep: hasCandidate ? (wiringState === 'testing' ? 'confirm-or-rollback' : 'activate') : 'stage-candidate',
      bootedCandidate: testing(),
      remainingProbationMs: testing() ? 84_000 : 0,
      currentOutputs: running().led.outputs,
      ...(hasCandidate ? { candidateOutputs: candidateConfig?.led?.outputs || [] } : {}),
    } });
  });
  await page.route('**/api/wiring/confirm', async route => {
    wiringOperations.push('confirm');
    if (candidateConfig) installedConfig = candidateConfig;
    candidateConfig = null;
    wiringState = 'known-good';
    await route.fulfill({ json: { ok: true, state: wiringState, activationId, currentOutputs: installedConfig?.led?.outputs || [] } });
  });
  await page.route('**/api/wiring/rollback', async route => {
    wiringOperations.push('rollback');
    bootId += '-rollback';
    candidateConfig = null;
    wiringState = 'known-good';
    await route.fulfill({ json: { ok: true, state: wiringState, activationId, currentOutputs: installedConfig?.led?.outputs || [] } });
  });
  await page.route('**/api/control', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ json: { ok: true, cardId, patternId: body.patternId, revision: body.revision } });
  });
  await page.evaluate(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, firmwareVersion, buildId,
    }));
  }, { id: cardId, firmwareVersion, buildId });
  await page.reload({ waitUntil: 'domcontentloaded' });
  // The project this card holds is the one the app just created, so learn it
  // from the app rather than inventing an id the open project can never match.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).not.toBeNull();
  const installedProject = await page.evaluate(async previewOnly => {
    const { cardProjectFingerprint } = await import('/src/lib/cardProjectResolver.js');
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    // A card with a finished drawing is different from the 44-pixel
    // illustration in a new, empty workspace.
    if (!previewOnly) {
      project.layout.starterPending = false;
      localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    }
    return { id: project.id, fingerprint: cardProjectFingerprint(project) };
  }, options.previewOnly === true);
  cardProject.id = installedProject.id;
  // A card that already holds this exact project at this exact revision has
  // nothing left to receive (CardPushControl's redundant-install gate,
  // F5), so a test whose subject is the WRITE must seed a card that holds an
  // earlier state of the same project: same id, drifted fingerprint.
  cardProject.fingerprint = options.seedStaleInstall
    ? `${installedProject.fingerprint[0] === '0' ? '1' : '0'}${installedProject.fingerprint.slice(1)}`
    : installedProject.fingerprint;
  // Reload so the card now answers as holding that exact project, then issue
  // the edit authorization the install controls require. The grant lives in
  // module memory, so it has to be issued after the last reload.
  await page.reload({ waitUntil: 'domcontentloaded' });
  // Re-issuable on purpose. The grant lives in module memory, and EVERY card
  // project resolution run clears it up front before trying to re-derive one
  // (src/lib/cardProjectAdoption.js). Opening the Card workspace — which the
  // legacy `#screen=installer` hash now does, via studioRoute's
  // LEGACY_CARD_SCREENS mapping — arms that background probe, and against
  // these fixtures the probe finds no library project to resolve, so it clears
  // the grant and issues nothing back. A real Studio re-derives it from the
  // project's verified installation record; a fixture whose grant was injected
  // has to re-inject. Tests that visit the Card workspace between the fixture
  // and an install call this again.
  const authorize = async () => {
    const authorized = await page.evaluate(async binding => {
      const { issueCardEditAuthorization } = await import('/src/lib/cardEditAuthorization.js');
      return issueCardEditAuthorization(binding);
    }, {
      cardId,
      firmwareVersion,
      buildId,
      bootId,
      installedProjectId: cardProject.id,
      installedProjectFingerprint: cardProject.fingerprint,
      studioProjectId: cardProject.id,
      studioProjectFingerprint: cardProject.fingerprint,
      projectGeneration: 0,
    });
    expect(authorized).toBe(true);
  };
  await authorize();
  return {
    authorize,
    wiringOperations,
    installedConfig: () => structuredClone(installedConfig),
    restoreSnapshot: (receipt: { projectId: string, projectRevision: number, projectFingerprint: string }) => {
      expect(receipt.projectId).toBe(cardProject.id);
      Object.assign(installedConfig, receipt);
    },
  };
}

async function seedBrowserProjectLibrary(page: any) {
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).not.toBeNull();
  await page.evaluate(() => {
    const current = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    current.id = 'current-project';
    current.name = 'Current Mandala';
    const incoming = structuredClone(current);
    incoming.id = 'incoming-project';
    incoming.name = 'Incoming Lotus';
    const records = [
      { id: 'incoming-record', name: incoming.name, createdAt: 2, updatedAt: 2, projectVersion: incoming.version, project: incoming },
      { id: 'current-record', name: current.name, createdAt: 1, updatedAt: 1, projectVersion: current.version, project: current },
    ];
    const envelope = JSON.stringify({ version: 1, records });
    localStorage.setItem('lw_autosave_v3', JSON.stringify(current));
    localStorage.setItem('lw_project_library_v1', envelope);
    localStorage.setItem('lw_project_library_v1_backup', envelope);
    localStorage.setItem('lw_project_active_record_v1', 'current-record');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
}

async function importSeededProjectFileThroughTopBar(page: any, recordId: string) {
  const project = await page.evaluate(id => {
    const records = JSON.parse(localStorage.getItem('lw_project_library_v1') || '{}').records || [];
    return records.find((record: any) => record.id === id)?.project;
  }, recordId);
  await page.getByTestId('topbar-brand').click();
  const loadDialog = page.getByRole('dialog', { name: 'Projects' });
  // Headless Chromium has the open picker it cannot answer; use the file input path.
  await page.evaluate(() => { (window as any).showOpenFilePicker = undefined; });
  const chooserPromise = page.waitForEvent('filechooser');
  await loadDialog.getByRole('button', { name: 'Open file…' }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: `${recordId}.lw.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
}

async function readBrowserFallbackStorage(page: any) {
  return page.evaluate(() => ({
    activeRecordId: localStorage.getItem('lw_project_active_record_v1'),
    library: localStorage.getItem('lw_project_library_v1'),
    backup: localStorage.getItem('lw_project_library_v1_backup'),
  }));
}

// The old standalone Settings and Installer rail entries were consolidated
// into the Hardware workspace (Settings → Hardware > Preferences, Installer → Hardware >
// Support > GPIO & install guide). The legacy hash screens still
// deep-link to the consolidated sections, so these navigation shims keep the
// original assertions unchanged.
async function openPreferences(page: any) {
  await page.evaluate(() => { window.location.hash = '#screen=settings'; });
  await expect(page.getByRole('textbox', { name: 'Project name' })).toBeVisible();
}

async function ensureVerifiedWiring(page: any) {
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    if (!project.layout?.wiring) return;
    project.layout.wiring.verified = true;
    project.layout.wiring.locked = true;
    project.layout.wiring.runs?.forEach((run: any) => { run.verified = true; });
    const led = project.devices?.standaloneController?.led || {};
    led.colorOrder = led.colorOrder || 'RGB';
    led.colorOrderConfirmed = true;
    led.confirmedColorOrder = led.colorOrder;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
}

async function openCardInstall(page: any) {
  await ensureVerifiedWiring(page);
  await page.evaluate(() => { window.location.hash = '#screen=card&section=setup&task=install-project'; });
  await expect(page.getByTestId('commissioning-step')).toBeVisible();
  await expect(page.getByTestId('layout-send-to-card')).toBeEnabled();
}

async function clickInstallOnCard(page: any) {
  await openCardInstall(page);
  await page.getByTestId('layout-send-to-card').click();
}

async function openInstallerGuide(page: any) {
  await page.evaluate(() => { window.location.hash = '#screen=installer'; });
  await expect(page.locator('.inst-signoff input[type="checkbox"]').first()).toBeVisible();
}

async function markInstallerReady(page: any) {
  await openInstallerGuide(page);
  const checks = page.locator('.inst-signoff input[type="checkbox"]');
  for (let index = 0; index < 6; index += 1) await checks.nth(index).check();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByText('Ready to ship', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (
    localStorage.getItem('lw_installer_ready_v1') === '1' ||
    localStorage.getItem('lw_installer_signoff_v2') !== null
  ))).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/#screen=patterns', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
});

test('pattern cards are native selected buttons and load in exact batches of 24', async ({ page }) => {
  // This case measures the button's increment. Playwright scrolls it into view
  // before clicking, which also crosses the separate 600px sentinel and adds
  // another 24. The next test covers that observer path with its exact count.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'IntersectionObserver', { value: undefined, configurable: true });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const cards = page.locator('.pm-cards .pmcard');
  await expect(cards).toHaveCount(24);
  await expect(cards.first()).toHaveJSProperty('tagName', 'BUTTON');
  await expect(cards.first().locator('button, [role="button"], a, input, select, textarea')).toHaveCount(0);
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('patterns-show-more').click();
  await expect(cards).toHaveCount(48);
});

test('search uses the full catalog, resets the batch, and the 600px sentinel loads 24 more', async ({ page }) => {
  const cards = page.locator('.pm-cards .pmcard');
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await expect(page.locator('[data-pattern-id="ocean"]')).toBeVisible();
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('');
  await expect(cards).toHaveCount(24);
  await page.getByTestId('patterns-sentinel').scrollIntoViewIfNeeded();
  await expect(cards).toHaveCount(48);
});

test('pattern preview uses project LED geometry and active symmetry', async ({ page }) => {
  const preview = page.getByTestId('pattern-project-preview');
  await expect(preview).toHaveAttribute('data-preview-led-count', '44');
  await expect(preview).toHaveAttribute('data-preview-order', /default-(outer|inner)-circle/);
  await expect(preview).toHaveAttribute('data-preview-symmetry', 'none');
  await page.locator('.geo-seg').getByRole('button', { name: 'Fold' }).click();
  await expect(preview).toHaveAttribute('data-preview-symmetry', 'mirror-hv');
});

test('pattern preview follows canonical reordered and reversed physical addresses', async ({ page }) => {
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).not.toBeNull();
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const [outer, inner] = project.layout.strips;
    outer.pixels = outer.pixels.slice(0, 3); outer.pixelCount = 3;
    inner.pixels = inner.pixels.slice(0, 2); inner.pixelCount = 2;
    project.layout.wiring = {
      version: 1, locked: false, verified: false, controllerAnchor: null,
      outputs: [{ id: 'out1', name: 'Output 1', pin: 16, runIds: ['inner-reverse', 'inactive-gap', 'outer-reverse'] }],
      runs: [
        { id: 'inner-reverse', type: 'strip', source: { stripId: inner.id, from: 0, to: 1 }, directionPolicy: 'flexible', physicalDirection: 'source-reverse', seamLed: null, verified: false },
        { id: 'inactive-gap', type: 'inactive', count: 1, verified: false },
        { id: 'outer-reverse', type: 'strip', source: { stripId: outer.id, from: 0, to: 2 }, directionPolicy: 'flexible', physicalDirection: 'source-reverse', seamLed: null, verified: false },
      ], migrationWarnings: [],
    };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const preview = page.getByTestId('pattern-project-preview');
  await expect(preview).toHaveAttribute('data-preview-led-count', '6');
  await expect(preview).toHaveAttribute('data-preview-order', 'default-inner-circle:1,default-inner-circle:0,inactive,default-outer-circle:2,default-outer-circle:1,default-outer-circle:0');
});

test('Settings installs the exact requested revision when an edit happens during the write', async ({ page }) => {
  let configRequested = false;
  let releaseConfig: (() => void) | null = null;
  const configGate = new Promise<void>(resolve => { releaseConfig = resolve; });
  await mockConnectedCard(page, 'lw-57ad10c0de01', {
    onConfigRequest: () => { configRequested = true; },
    configGate: () => configGate,
    // The subject is the WRITE, so the card must not already hold this exact
    // project (the redundant-install gate would truthfully send nothing).
    seedStaleInstall: true,
  });
  await openPreferences(page);
  const name = page.locator('.set-row', { hasText: 'Project name' }).locator('input');
  await name.fill('Revision one');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  await clickInstallOnCard(page);
  await expect.poll(() => configRequested).toBe(true);
  // Stay on Card Home so CardPushControl keeps the in-flight write alive.
  await page.evaluate(async () => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    project.name = 'Revision two';
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    const { readProjectLifecycleRecord, writeProjectLifecycleRecord } = await import('/src/lib/projectStorage.js');
    const record = readProjectLifecycleRecord();
    if (record) {
      writeProjectLifecycleRecord({
        ...record,
        dirty: true,
        editedRevision: (record.editedRevision ?? 0) + 1,
      });
    }
  });
  releaseConfig?.();
  await expect(page.locator('.la-card-push-banner')).toContainText(/Installed revision \d+ on card/, { timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
});

test('Settings records a current install only after exact card read-back', async ({ page }) => {
  // A card that already holds this exact project would make Install a
  // truthful no-op (redundant-install gate); this test is about the write.
  await mockConnectedCard(page, 'lw-57ad10c0de01', { seedStaleInstall: true });
  await openPreferences(page);
  const name = page.locator('.set-row', { hasText: 'Project name' }).locator('input');
  await name.fill('Exact settings install');
  await clickInstallOnCard(page);

  await expect(page.locator('.la-card-push-banner')).toContainText(/Installed revision \d+ on card/);
  await expect.poll(() => page.evaluate(() => Boolean(JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').installation))).toBe(true);
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
});

test('a stale revision-zero install acknowledgement cannot label a replacement project installed', async ({ page }) => {
  let configRequested = false;
  let releaseConfig: (() => void) | null = null;
  const configGate = new Promise<void>(resolve => { releaseConfig = resolve; });
  await mockConnectedCard(page, 'lw-57ad10c0de01', {
    onConfigRequest: () => { configRequested = true; },
    configGate: () => configGate,
    // Nothing is edited before Install here, so the card must not already
    // hold this exact project or there is genuinely nothing to send.
    seedStaleInstall: true,
  });
  await openPreferences(page);
  await clickInstallOnCard(page);
  await expect.poll(() => configRequested).toBe(true);

  await projectAction(page, 'New project');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(false);
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
  releaseConfig?.();

  await expect.poll(() => page.evaluate(() => Boolean(JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').installation))).toBe(false);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(false);
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
});

test('a pattern on the starter illustration cannot install preview pixels on the card', async ({ page }) => {
  const installs: string[] = [];
  await mockConnectedCard(page, 'lw-57ad10c0de08', { previewOnly: true, onConfigRequest: () => installs.push('write') });
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.getByTestId('section-target-all').and(page.getByRole('button', { name: 'All sections' })).click();
  await page.locator('[data-pattern-id="ocean"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeDisabled();
  await expect(save).toHaveText(/Add lights first/);
  expect(installs).toEqual([]);
});

test('Pattern card write is pending, disables conflicts, and exposes retry after failure', async ({ page }) => {
  await mockConnectedCard(page);
  let compared = false;
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/patterns' && response.ok()) compared = true;
  });
  // The same card can answer under two names. After its server error let
  // the other address answer a discovery first. Losing that race must
  // neither replay the write nor turn the 503 into a wait for a reboot.
  let answeredHost = '';
  let writes = 0;
  await page.route('**/api/status', async route => {
    if (new URL(route.request().url()).host === answeredHost) {
      await new Promise(resolve => setTimeout(resolve, 535));
    }
    await route.fallback();
  });
  let answer!: () => void;
  const pending = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/api/config', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes++;
    await pending;
    answeredHost = new URL(route.request().url()).host;
    await route.fulfill({ status: 503, json: { ok: false } });
  });
  // A visit alone cannot take control. Make the intended edit before
  // exercising the refused write.
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.getByTestId('section-target-all').and(page.getByRole('button', { name: 'All sections' })).click();
  await page.locator('[data-pattern-id="ocean"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeEnabled();
  await save.click();
  try {
    await expect.poll(() => writes).toBe(1);
    expect(compared, 'the practice card answered the look comparison before the write').toBe(true);
    await expect(save).toBeDisabled();
    await expect(page.getByRole('button', { name: /Card tools/ })).toBeDisabled();
  } finally {
    answer();
  }
  await expect(save).toHaveText(/Retry card save/);
  await expect(save).toBeEnabled();
  await expect(page.getByRole('alert')).toContainText('The card could not confirm the save (code 503).');
  expect(writes).toBe(1);
});

test('Pattern confirms the exact draft revision installed on the card', async ({ page }) => {
  let installedConfig: any = null;
  await mockConnectedCard(page, 'lw-57ad10c0de01', {
    onConfigRequest: (config: any) => { installedConfig = config; },
  });
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.getByTestId('section-target-all').and(page.getByRole('button', { name: 'All sections' })).click();
  await page.locator('[data-pattern-id="ocean"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  // The card already holds this project before Save, so "installation is
  // recorded" is true from the start. Wait for the save itself: the posted
  // project and the installation moving to the new fingerprint.
  await page.getByTestId('pattern-install-on-card').click();
  await expect.poll(() => installedConfig?.projectFingerprint || null).not.toBeNull();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').installation?.projectFingerprint || null)).toBe(installedConfig.projectFingerprint);
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
  expect(installedConfig?.startupPatternId).toBe('ocean');
  // The storage compactor omits a redundant preset when it equals the look id;
  // firmware restores that as the same exact Ocean preset.
  expect(installedConfig?.looks?.[0]).toMatchObject({ id: 'ocean' });
  expect(installedConfig?.looks?.[0]?.preset ?? installedConfig?.looks?.[0]?.id).toBe('ocean');
  expect(installedConfig?.zones?.[0]?.patternId).toBe('ocean');
});

test('Pattern acknowledgement does not install an unrelated edit made while pending', async ({ page }) => {
  await mockConnectedCard(page);
  await page.route('**/api/config', async route => {
    await new Promise(resolve => setTimeout(resolve, 1200));
    await route.fulfill({ json: { ok: true, requiresReboot: false } });
  });
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.locator('[data-pattern-id="ocean"]').click();
  const acknowledged = page.waitForResponse(response => response.url().endsWith('/api/config'));
  await page.getByTestId('pattern-install-on-card').click();
  await page.evaluate(() => { window.location.hash = 'screen=settings'; });
  const name = page.locator('.set-row', { hasText: 'Project name' }).locator('input');
  await name.fill('Edited during card write');
  await acknowledged;
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
});

test('staged light test restores the last Studio-confirmed look after a lost activation response', async ({ page }) => {
  const cardId = 'lw-57ad10c0de02';
  // The initial Ocean-only edit must start from the same physical segments as
  // Studio. A single full-strip segment is a structural wiring change and
  // correctly stages a light test before this test's later wiring edit.
  const options = { forceStagedConfig: false, ambiguousActivate: true, activationDropped: false, matchingStudioWiring: true };
  const card = await mockConnectedCard(page, cardId, options);

  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.locator('[data-pattern-id="ocean"]').press('Enter');
  // The checking-preview button is briefly disabled. Pressing Enter then
  // leaves focus on Ocean and chooses the tile a second time.
  const storeLook = page.getByTestId('pattern-install-on-card');
  await expect(storeLook).toBeEnabled();
  await storeLook.focus();
  await expect(storeLook).toBeFocused();
  await storeLook.press('Enter');
  await waitForOceanOnCard(card);
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
  const confirmedConfig = card.installedConfig();
  expectOceanInStartup(confirmedConfig);

  // A later wiring edit enters the current staged safety transaction. Simulate
  // the card accepting activation while its HTTP response is lost: Studio must
  // recover the card-owned state, ask for the physical verdict, and preserve
  // the last confirmed Ocean config when the owner rejects the candidate.
  await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    project.layout.wiring.outputs[0].pin = 17;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  options.forceStagedConfig = true;
  await openCardInstall(page);
  await card.authorize();
  await page.getByTestId('layout-send-to-card').click();
  // The owner's own Save starts the light test (simpler-journeys C2); the
  // activation response is still the one that is lost, so Studio must read
  // the card's state to reach the verdict below.
  await expect(page.getByRole('button', { name: 'The lights look correct' })).toBeVisible();
  expect(card.wiringOperations).toEqual(expect.arrayContaining(['activate', 'status']));
  await page.getByRole('button', { name: 'No, restore working setup' }).click();

  await expect(page.locator('.la-card-push-banner')).toContainText('Restored the last working setup');
  expect(card.wiringOperations).toEqual(expect.arrayContaining(['activate', 'status', 'rollback']));
  expect(card.installedConfig()).toEqual(confirmedConfig);
});

for (const stopConfirmed of [true, false]) test(stopConfirmed
  ? 'bounded marker failure releases the stream back to the last Studio-confirmed look'
  : 'a refused stop after marker failure never says the working look was restored', async ({ page }) => {
  const controls: any[] = [];
  const cardId = 'lw-a1b2c3d4e5f6';
  const firmwareVersion = HARDENING_FIRMWARE_VERSION;
  const buildId = 'a'.repeat(40);
  let installedConfig: any = null;
  const card = await mockConnectedCard(page, cardId, {
    firmwareVersion,
    buildId,
    onConfigRequest: (config: any) => { installedConfig = config; },
  });
  await page.route('**/api/control', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    controls.push(body);
    if (body.cancelStream && Object.keys(body).length === 1 && !stopConfirmed) {
      await route.fulfill({ status: 409, json: { ok: false, cardId } });
      return;
    }
    await route.fulfill({ json: { ok: true, cardId, patternId: body.patternId, revision: body.revision } });
  });

  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.locator('[data-pattern-id="ocean"]').click();
  await page.getByTestId('pattern-install-on-card').click();
  await waitForOceanOnCard({ installedConfig: () => installedConfig });
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
  await expect.poll(() => controls.length).toBeGreaterThan(0);
  expectOceanInStartup(installedConfig);
  // End the old project grant before simulating a separate setup session.
  await page.getByTestId('controller-menu').click();
  await page.getByTestId('controller-release').click();
  await expect(page.getByTestId('controller-claim')).toBeEnabled();
  await page.getByTestId('controller-panel').getByRole('button', { name: 'Close' }).click();
  controls.length = 0;

  // The old Layout Wire surface owned this check. Card's consolidated setup
  // now owns it as the bounded marker test for an installed project.
  const receipt = await page.evaluate(async ({ id, firmwareVersion, buildId }) => {
    const api = await import('/src/lib/cardCommissioningFlow.js');
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    const lifecycle = JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || 'null');
    const now = Date.now();
    let flow = api.beginCardCommissioning({
      source: 'web-serial',
      operation: 'install-current-release',
      strategy: 'clean-recovery',
      projectRecord: { id: project.id, updatedAt: now, project },
      projectRevision: lifecycle.editedRevision,
      projectGeneration: lifecycle.generation,
      installTarget: { id, firmwareVersion, buildId },
      now,
    });
    flow = api.completeCardInstall(flow, {
      operation: 'install-current-release',
      cardId: id,
      firmwareVersion,
      buildId,
      postFlashNetwork: { state: 'lan', stationIp: 'lightweaver.local' },
    }, { now: now + 1 });
    flow = api.acknowledgeCommissionedCard(flow, { id, firmwareVersion, buildId }, { now: now + 2 }).flow;
    flow = {
      ...flow,
      stage: 'check-lights',
      updatedAt: now + 3,
      project: {
        ...flow.project,
        restoredAt: now + 3,
        restoredFingerprint: flow.project.fingerprint,
      },
    };
    await api.writeCardCommissioning(flow, { locks: null });
    return {
      projectId: flow.project.snapshot.id,
      projectRevision: flow.project.revision,
      projectFingerprint: flow.project.restoredFingerprint,
    };
  }, { id: cardId, firmwareVersion, buildId });

  // Setup restores the saved snapshot, whose fingerprint differs from the
  // earlier Patterns install. The simulated card and the shared status must
  // agree before the button makes its own independent request.
  card.restoreSnapshot(receipt);
  expectOceanInStartup(card.installedConfig());
  const installed = await page.evaluate(async () => {
    const api = await import('/src/lib/cardLink.js');
    const { host, transport } = api.getCardLinkState();
    const status = await (await fetch('/api/status')).json();
    return api.reportCardStatusEnvelope({ host, transport, status }).readiness;
  });
  expect(installed).toMatchObject({ cardId, ...receipt });
  await page.evaluate(() => {
    class FailedSocket {
      static OPEN = 1;
      readyState = 0;
      bufferedAmount = 0;
      onopen = null;
      onclose = null;
      onerror = null;
      constructor() { setTimeout(() => { this.onerror?.(); this.onclose?.(); }, 0); }
      send() {}
      close() {}
    }
    window.WebSocket = FailedSocket as any;
    window.location.hash = 'screen=card&section=install';
  });
  const start = page.getByRole('button', { name: 'Start bounded marker test', exact: true });
  await expect(start).toBeEnabled();
  await page.getByTestId('controller-menu').click();
  await page.getByTestId('controller-claim').click();
  await expect(page.getByTestId('controller-owner')).toContainText('This window');
  await page.getByTestId('controller-panel').getByRole('button', { name: 'Close' }).click();
  await start.click();
  // The stop must be checked before either message. Never replay a refused stop.
  const notice = stopConfirmed
    ? 'Frame delivery failed.'
    : 'Studio could not confirm that the marker test stopped. Check the card before testing again.';
  await expect(page.getByText(notice, { exact: true })).toBeVisible();
  await expect(page.getByText(/working look is restored/i)).toHaveCount(0);
  // Ordinary previews include cancelStream alongside the requested pattern.
  // Count only the explicit release from the marker session.
  expect(controls.filter(body => body.cancelStream === true && Object.keys(body).length === 1))
    .toEqual([{ cancelStream: true }]);
  expectOceanInStartup(card.installedConfig());
});

test('Show reports live only after the first frame acknowledgement', async ({ page }) => {
  await mockConnectedCard(page, 'lw-57ad10c0de03');
  await page.addInitScript(() => {
    (window as any).__showFrames = [];
    class DelayedWebSocket {
      static OPEN = 1;
      readyState = 0;
      bufferedAmount = 0;
      onopen: null | (() => void) = null;
      onclose: null | (() => void) = null;
      constructor() { setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 350); }
      send(payload: string) { (window as any).__showFrames.push(JSON.parse(payload)); }
      close() { this.readyState = 3; this.onclose?.(); }
    }
    window.WebSocket = DelayedWebSocket as any;
  });
  await page.goto('/?show-ack=1#screen=show', { waitUntil: 'domcontentloaded' });
  const play = page.getByRole('button', { name: 'Play on the lights' });
  await play.click();
  await expect(page.getByText('Keep this Studio tab visible during playback')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__showFrames.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__showFrames.every((frame: any) => frame.lwPhysical === 1))).toBe(true);
  await expect(page.getByText('Streaming from Studio · keep this tab visible')).toBeVisible();
});

test('Show delivery failure is visible and leaves playback retryable', async ({ page }) => {
  // Same paired card as the acknowledgement test above: Show refuses to open a
  // stream at all without one ("Connect this Lightweaver card before sending
  // live control"), so without this the delivery-failure path is unreachable.
  await mockConnectedCard(page, 'lw-57ad10c0de04');
  await page.addInitScript(() => {
    class FailedWebSocket {
      static OPEN = 1; readyState = 0; bufferedAmount = 0; onopen = null; onclose = null; onerror = null;
      constructor() { setTimeout(() => { this.onerror?.(); this.onclose?.(); }, 0); }
      send() {} close() {}
    }
    window.WebSocket = FailedWebSocket as any;
  });
  await page.goto('/?show-failure=1#screen=show', { waitUntil: 'domcontentloaded' });
  const play = page.getByRole('button', { name: 'Play on the lights' });
  await play.click();
  // A quiet card is first a wait, not a failure (todo/plans/false-failures.md,
  // F-B4): Show says it is waiting, and the lights director keeps trying by
  // itself (the same rule as Layout) instead of giving up after 20 s. The owner
  // can stop at any time, and playback is retryable.
  await expect(page.getByText(/Waiting for the lights to answer/i)).toBeVisible({ timeout: 8_000 });
  const stop = page.getByRole('button', { name: 'Stop playing on the lights' });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(play).toBeEnabled({ timeout: 10_000 });
});

test('lazy route shows its fallback while the screen module loads', async ({ page }) => {
  // Hold the module until this test actually sees the loading indicator.
  // A fixed delay can expire between two browser observations on a busy host.
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  let requested = false;
  await page.route('**/src/v3/lw-show.jsx*', async route => {
    requested = true;
    await held;
    await route.continue();
  });
  try {
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await openStudioPlace(page, 'Show');
    await expect.poll(() => requested).toBe(true);
    await expect(page.locator('.route-loading')).toHaveText('Loading Studio screen…');
  } finally {
    resume();
  }
  await expect(page.getByTestId('show-stage')).toBeVisible();
  await expect(page.locator('.route-loading')).toHaveCount(0);
});

test('opening the USB installer leaves the Layout editor unloaded until it is needed', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', request => requested.push(new URL(request.url()).pathname));
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Install Lightweaver', level: 1 })).toBeVisible();
  expect(requested).toContain('/src/v3/lw-flash.jsx');
  expect(requested).not.toContain('/src/components/LayoutScreen.jsx');
  await openStudioPlace(page, 'Layout');
  await expect.poll(() => requested.includes('/src/components/LayoutScreen.jsx')).toBe(true);
  await expect(page.locator('.route-loading')).toHaveCount(0);
});

test('initial Layout route excludes lazy Studio screen modules', async ({ page }) => {
  // Asked through the browser's own resource log, this question cannot be
  // answered here. That log holds 250 entries and the Studio dev server serves
  // more than that before Layout has finished, so everything loaded afterwards
  // is dropped: the screen module genuinely arrives and the log still says it
  // did not. Worse, the same overflow makes the "was NOT loaded" half pass for
  // no reason. Counting the requests as they are made has neither problem.
  const requested = [];
  page.on('request', request => requested.push(request.url()));
  await page.goto('/?lazy-initial=1#screen=layout', { waitUntil: 'networkidle' });
  const initial = [...requested];
  for (const moduleName of ['lw-pattern.jsx', 'lw-show.jsx', 'lw-settings.jsx', 'lw-flash.jsx', 'lw-installer.jsx']) {
    expect(initial.some(url => url.includes(moduleName))).toBe(false);
  }
  await openStudioPlace(page, 'Patterns');
  await expect(page.locator('.pm')).toBeVisible();
  await expect.poll(() => requested.some(url => url.includes('lw-pattern.jsx'))).toBe(true);
});

test('Studio stylesheet declares coarse targets and reduced motion', async ({ page }) => {
  const css = await page.evaluate(() => fetch('/src/v3/v3-styles.css').then(response => response.text()));
  // Touch targets read the --lw-tap token, which must fall back to 44px.
  // Only the phone sheet (≤640px) lowers it, to 36px. Removing the coarse
  // rule, its minimum, or the 44px fallback all fail here.
  const coarse = css.match(/@media \(pointer: coarse\) \{\s*([^\n]*)/);
  expect(coarse, 'coarse-pointer block').not.toBeNull();
  expect(coarse![1]).toMatch(/\bbutton\b/);
  expect(coarse![1]).toContain('min-height: var(--lw-tap, 44px)');
  expect(coarse![1]).toContain('min-width: var(--lw-tap, 44px)');
  const phone = await page.evaluate(() => fetch('/src/styles/lw-phone.css').then(response => response.text()));
  const lowered = [...phone.matchAll(/--lw-tap:\s*(\d+)px/g)].map(m => Number(m[1]));
  expect(lowered.length).toBeGreaterThan(0);
  for (const px of lowered) expect(px).toBeGreaterThanOrEqual(36);
  expect(css).not.toMatch(/--lw-tap:\s*\d+px/);
  expect(css).toContain('@media (prefers-reduced-motion: reduce)');
});

test('reduced motion disables status and preview animation names', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const motion = await page.evaluate(() => {
    const stream = document.createElement('span');
    stream.className = 'sb-stream';
    const pulse = document.createElement('span');
    pulse.className = 'pulse';
    stream.appendChild(pulse);
    const wave = document.createElement('span');
    wave.className = 'led wave';
    const preview = document.createElement('span');
    preview.className = 'pm-led-stage';
    const sheen = document.createElement('span');
    sheen.className = 'sheen';
    preview.appendChild(sheen);
    document.body.appendChild(stream);
    document.body.appendChild(wave);
    document.body.appendChild(preview);
    const result = {
      pulse: getComputedStyle(pulse).animationName,
      wave: getComputedStyle(wave).animationName,
      sheen: getComputedStyle(sheen).animationName,
    };
    stream.remove();
    wave.remove();
    preview.remove();
    return result;
  });
  expect(motion).toEqual({ pulse: 'none', wave: 'none', sheen: 'none' });
});

test('installer signoff persists and exposes a ready state', async ({ page }) => {
  await openStudioPlace(page, 'Card');
  await page.getByRole('navigation', { name: 'Card tools' }).getByRole('button', { name: 'Support' }).click();
  await page.getByRole('button', { name: 'GPIO & install guide' }).click();
  const checks = page.locator('.inst-signoff input[type="checkbox"]');
  await expect(checks).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Reset bench signoff' })).toBeVisible();
  for (let index = 0; index < 6; index += 1) await checks.nth(index).check();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByText('Ready to ship', { exact: true })).toBeVisible();
  await expect(page.getByTestId('installer-ready-summary')).toContainText(/firmware/i);
  await expect(page.getByTestId('installer-ready-summary')).toContainText(/project/i);
  await expect(page.getByTestId('installer-ready-summary')).toContainText(/card/i);
  await expect(page.getByTestId('installer-ready-summary')).toContainText(/physical/i);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/#screen=card&section=support&tool=guide$/);
  await expect(page.locator('.inst-signoff input[type="checkbox"]:checked')).toHaveCount(6);
  await expect(page.getByText('Ready to ship', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reset bench signoff' }).click();
  await expect(page.locator('.inst-signoff input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(page.getByText('Ready to ship', { exact: true })).toHaveCount(0);
});

test('installer invalidates signoff when the current project changes', async ({ page }) => {
  await markInstallerReady(page);
  await projectAction(page, 'New project');
  const replacement = page.getByRole('dialog', { name: 'Replace current project?' });
  if (await replacement.count()) await replacement.getByRole('button', { name: 'Replace project' }).click();
  await expect(page.locator('.inst-signoff input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(page.getByText('Ready to ship', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('installer-ready-summary')).toContainText('Untitled Project');
});

test('installer invalidates signoff when the edited revision changes', async ({ page }) => {
  await markInstallerReady(page);
  await openPreferences(page);
  await page.getByRole('textbox', { name: 'Project name' }).fill('Revised Mandala');
  await openInstallerGuide(page);
  await expect(page.locator('.inst-signoff input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(page.getByText('Ready to ship', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('installer-ready-summary')).toContainText('Revised Mandala');
});

test('installer invalidates signoff when the installed revision changes', async ({ page }) => {
  const card = await mockConnectedCard(page, 'lw-57ad10c0de05');
  const { authorize } = card;
  await markInstallerReady(page);
  // The signoff is valid here, taken against whatever the card held before
  // (the fixture card arrives already holding a project) — so the
  // invalidation asserted below can only be the install, never the trip
  // through the Card workspace and Patterns.
  const signedOff = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_installer_signoff_v2') || 'null'));
  expect(signedOff?.ready).toBe(true);
  const revisionAtSignoff = signedOff?.identity?.installedRevision ?? null;
  const fingerprintBefore = card.installedConfig()?.projectFingerprint || null;
  // Reading the guide arms the Card workspace's project probe, which clears
  // the fixture's injected card-edit grant (see `authorize`). Re-issue it so
  // the install below is a real card write and not a disabled button.
  await authorize();
  await openStudioPlace(page, 'Patterns');
  // An edit, so the save installs a NEW revision: re-saving the unchanged
  // revision the signoff was taken against rightly leaves it valid.
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.locator('[data-pattern-id="ocean"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  await page.getByTestId('pattern-install-on-card').click();
  await expect.poll(() => card.installedConfig()?.projectFingerprint || null).not.toBe(fingerprintBefore);
  await waitForOceanOnCard(card);
  await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
  await openInstallerGuide(page);
  // The stored signoff must now name a real installed revision that differs
  // from the one it was taken against, and must no longer read as ready.
  // The guide renders the new revision before its effect replaces the
  // stored signoff. Do not read revision zero between those two steps.
  await expect.poll(() => page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem('lw_installer_signoff_v2') || 'null');
    return record?.identity?.installedRevision ?? null;
  })).not.toBe(revisionAtSignoff);
  const afterInstall = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_installer_signoff_v2') || 'null'));
  expect(Number.isInteger(afterInstall?.identity?.installedRevision)).toBe(true);
  expect(afterInstall?.identity?.installedRevision).not.toBe(revisionAtSignoff);
  expect(afterInstall?.ready).not.toBe(true);
  await expect(page.locator('.inst-signoff input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(page.getByText('Ready to ship', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('installer-ready-summary')).toContainText(/Revision \d+/);
});

test('installer invalidates signoff when a different card is paired', async ({ page }) => {
  await mockConnectedCard(page, 'lw-57ad10c0de06');
  await markInstallerReady(page);
  await expect(page.getByTestId('installer-ready-summary')).toContainText('lw-57ad10c0de06');
  await expect.poll(() => page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('lw_installer_signoff_v2') || 'null')?.identity?.cardId || null; }
    catch { return null; }
  })).toBe('lw-57ad10c0de06');
  await mockConnectedCard(page, 'lw-57ad10c0de07');
  await expect(page.locator('.inst-signoff input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(page.getByText('Ready to ship', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('installer-ready-summary')).toContainText('lw-57ad10c0de07');
});

test('Settings controls expose stable accessible names', async ({ page }) => {
  await openPreferences(page);
  await expect(page.getByRole('slider', { name: 'Master brightness' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gamma correction' })).toHaveAttribute('aria-pressed');
  await expect(page.getByRole('group', { name: 'Theme' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Remove palette color 1/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add palette color' })).toBeVisible();
  // The designer config JSON now lives in Card > Support > Designer JSON.
  await openStudioPlace(page, 'Card');
  await page.getByRole('navigation', { name: 'Card tools' }).getByRole('button', { name: 'Support' }).click();
  await page.getByRole('button', { name: 'Designer JSON' }).click();
  await expect(page.getByRole('textbox', { name: 'Designer config JSON' })).toBeVisible();

  const unlabeledInputs = await page.locator('.set input, .set textarea').evaluateAll(elements => elements
    .filter(element => {
      const control = element as HTMLInputElement | HTMLTextAreaElement;
      return !control.getAttribute('aria-label') &&
        !control.getAttribute('aria-labelledby') &&
        !(control.id && document.querySelector(`label[for="${CSS.escape(control.id)}"]`)) &&
        !control.closest('label');
    })
    .map(element => `${element.tagName.toLowerCase()}.${element.className}`));
  expect(unlabeledInputs).toEqual([]);
});

test('Daylight is a complete supported theme', async ({ page }) => {
  await openPreferences(page);
  await page.getByRole('button', { name: 'Daylight', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'daylight');
  const oklch = (value: string) => {
    const match = value.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
    if (!match) throw new Error(`Expected OKLCH token, received ${value}`);
    return { lightness: Number(match[1]), chroma: Number(match[2]), hue: Number(match[3]) };
  };
  const luminance = (value: string) => {
    const { lightness: l, chroma: c, hue } = oklch(value);
    const angle = hue * Math.PI / 180;
    const a = c * Math.cos(angle);
    const b = c * Math.sin(angle);
    const lPrime = l + 0.3963377774 * a + 0.2158037573 * b;
    const mPrime = l - 0.1055613458 * a - 0.0638541728 * b;
    const sPrime = l - 0.0894841775 * a - 1.291485548 * b;
    const ll = lPrime ** 3;
    const mm = mPrime ** 3;
    const ss = sPrime ** 3;
    const red = Math.max(0, Math.min(1, 4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss));
    const green = Math.max(0, Math.min(1, -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss));
    const blue = Math.max(0, Math.min(1, -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };

  for (const screen of ['Layout', 'Patterns', 'Show', 'Settings', 'Installer']) {
    if (screen === 'Settings') await openPreferences(page);
    else if (screen === 'Installer') await openInstallerGuide(page);
    else await openStudioPlace(page, screen);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'daylight');
    const tokens = await page.locator('.app').evaluate(node => {
      const style = getComputedStyle(node);
      return {
        app: style.getPropertyValue('--bg-app').trim(),
        canvas: style.getPropertyValue('--bg-canvas').trim(),
        panel: style.getPropertyValue('--bg-panel').trim(),
        text: style.getPropertyValue('--text-hi').trim(),
      };
    });
    for (const surface of [tokens.app, tokens.canvas, tokens.panel]) {
      expect(oklch(surface).hue, `${screen} ${surface}`).toBeGreaterThanOrEqual(55);
      expect(oklch(surface).hue, `${screen} ${surface}`).toBeLessThanOrEqual(90);
    }
    const light = luminance(tokens.text);
    const dark = luminance(tokens.panel);
    const contrast = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
    expect(contrast, `${screen} text contrast`).toBeGreaterThanOrEqual(4.5);
  }
});

test('replacement guard names both projects and keeps editing until explicitly replaced', async ({ page }) => {
  await openPreferences(page);
  const projectName = page.locator('.set-row', { hasText: 'Project name' }).locator('input');
  await projectName.fill('Current Mandala');

  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).not.toBeNull();
  const incoming = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  incoming.name = 'Incoming Lotus';
  const projectFile = {
    name: 'incoming-lotus.lw.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(incoming)),
  };

  const fileInput = page.getByTestId('project-file-input');
  await fileInput.setInputFiles(projectFile);
  const dialog = page.getByRole('dialog', { name: 'Replace current project?' });
  await expect(dialog).toContainText('Current Mandala');
  await expect(dialog).toContainText('Incoming Lotus');
  await expect(dialog.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(projectName).toHaveValue('Current Mandala');

  await fileInput.setInputFiles(projectFile);
  await expect(dialog.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(projectName).toHaveValue('Current Mandala');

  await fileInput.setInputFiles(projectFile);
  await dialog.getByRole('button', { name: 'Replace project' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(projectName).toHaveValue('Incoming Lotus');
});

test('top-bar file import Keep editing preserves the active browser-library record', async ({ page }) => {
  await seedBrowserProjectLibrary(page);
  const browserFallbackBefore = await readBrowserFallbackStorage(page);
  await openPreferences(page);
  await page.getByRole('textbox', { name: 'Project name' }).fill('Current Mandala edited');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  await importSeededProjectFileThroughTopBar(page, 'incoming-record');
  await page.getByRole('dialog', { name: 'Replace current project?' }).getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Current Mandala edited');
  await expect(page.locator('.crumb .proj')).toHaveText('Current Mandala edited');
  expect(await readBrowserFallbackStorage(page)).toEqual(browserFallbackBefore);
});

test('top-bar file import Escape preserves the active browser-library record', async ({ page }) => {
  await seedBrowserProjectLibrary(page);
  const browserFallbackBefore = await readBrowserFallbackStorage(page);
  await openPreferences(page);
  await page.getByRole('textbox', { name: 'Project name' }).fill('Current Mandala edited');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').dirty)).toBe(true);
  // Capture the first committed dialog, before waiting for any later focus change.
  await page.evaluate(() => {
    const observe = new MutationObserver(() => {
      const dialog = document.querySelector('.project-replacement-dialog');
      if (!dialog) return;
      observe.disconnect();
      (window as any).firstReplacement = {
        keepEditing: dialog.querySelector('button') === document.activeElement,
        backgroundInert: document.querySelector<HTMLElement>('.app')?.inert,
      };
    });
    observe.observe(document.body, { childList: true, subtree: true });
  });
  await importSeededProjectFileThroughTopBar(page, 'incoming-record');
  // The import helper returns as soon as the file is handed over; the app then
  // reads it and raises the replacement dialog a tick later. The sibling test
  // above never races because a locator click auto-waits for the dialog — this
  // one pressed a raw key with nothing to wait on. Escape arriving early does
  // nothing, the dialog opens afterwards and stays, and it holds the app inert,
  // so the project-name field disappears from the accessibility tree and the
  // assertion below fails with "element(s) not found". Wait for the dialog, and
  // assert it actually closed.
  const replacement = page.getByRole('dialog', { name: 'Replace current project?' });
  await expect(replacement).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(replacement).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).firstReplacement)).toEqual({
    keepEditing: true, backgroundInert: true,
  });
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Current Mandala edited');
  await expect(page.locator('.crumb .proj')).toHaveText('Current Mandala edited');
  expect(await readBrowserFallbackStorage(page)).toEqual(browserFallbackBefore);
});

test('replacement dialog traps keyboard focus and restores its trigger', async ({ page }) => {
  await openPreferences(page);
  await page.getByRole('textbox', { name: 'Project name' }).fill('Current Mandala');
  await page.getByTestId('topbar-brand').click();
  const trigger = page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'New project', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Replace current project?' });
  const keepEditing = dialog.getByRole('button', { name: 'Keep editing' });
  const replaceProject = dialog.getByRole('button', { name: 'Replace project' });
  await expect(keepEditing).toBeFocused();
  await expect(page.locator('.app')).toHaveJSProperty('inert', true);
  await page.keyboard.press('Shift+Tab');
  await expect(replaceProject).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(keepEditing).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(replaceProject).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(keepEditing).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.locator('.app')).toHaveJSProperty('inert', false);
});

test('flash erase requires a final confirmation before starting', async ({ page }) => {
  await openStudioPlace(page, 'Card');
  await page.getByRole('navigation', { name: 'Card tools' }).getByRole('button', { name: 'Support' }).click();
  await page.getByRole('button', { name: 'Technician firmware & logs' }).click();
  await page.getByRole('checkbox', { name: /Wipes the chip first/i }).check();
  await expect(page.getByText(/final confirmation/i)).toBeVisible();
});
