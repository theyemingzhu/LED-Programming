// The card keeps a small offline backup of the layout (strips and wiring, no
// artwork) in its existing project store. Save to card writes it as a quiet
// second stage, and readCardLayoutBackup brings it back for an install with no
// internet or sign-in. No firmware change: this is the /api/projects/* store.
import { test, expect, type Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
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

test('Save to card writes a layout-only backup to the card, and it reads back', async ({ page }) => {
  const card = createCardSimulator({ ...cardState('installed-match'), ownerNoTouch: true });
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId }: Record<string, string>) => {
    if (window !== window.top) return;
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
  const project = await readyInstallProject(page, edited => {
    edited.id = MATRIX_PROJECT_ID;
    edited.name = 'Matrix piece';
    edited.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>';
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

  await page.getByTestId('layout-send-to-card').click();
  await expect(page.getByText(/Installed revision .* on card/)).toBeVisible({ timeout: 30000 });
  await expect.poll(() => card.state.projectStore?.projectId, { timeout: 30000 }).toBe(MATRIX_PROJECT_ID);
  const stored = JSON.parse(card.state.projectStore!.text);
  expect(stored.project.backup.kind).toBe('layout-only');
  expect(stored.project.layout.svgText).toBeNull();
  expect(stored.project.layout.strips.length).toBeGreaterThan(0);
  expect(card.state.projectStore!.text.length).toBeLessThan(768 * 1024);

  await expect.poll(async () => (await readBackup(page))?.projectId, { timeout: 15000 }).toBe(MATRIX_PROJECT_ID);
  const found = await readBackup(page);
  expect(found.project.backup.kind).toBe('layout-only');
  expect(found.owner).toBeNull();
  expect(found.head).toBe(card.state.projectStore!.head);
});

for (const editWhileSaving of [false, true]) test(editWhileSaving
  ? 'edits while saving the offline layout stay unsaved'
  : 'saving in Patterns updates the offline layout for the next browser with one config write', async ({ page }) => {
  const card = createCardSimulator({ ...cardState('installed-match'), ownerNoTouch: true });
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
  const project = await readyInstallProject(page, edited => {
    edited.id = MATRIX_PROJECT_ID;
    edited.name = 'Matrix piece';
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
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config').length;
  const before = writes();
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await page.getByTestId('pattern-tile-plasma').click();
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeEnabled({ timeout: 15000 });
  const release = card.holdNextReply('/api/projects/commit');
  try {
    await save.click();
    await expect.poll(() => writes(), { timeout: 20000 }).toBe(before + 1);
    await expect.poll(() => card.state.projectStore?.head, { timeout: 30000 }).not.toBe(firstHead);
    await expect(save).toBeDisabled();
    await expect(save).toHaveAttribute('data-save-state', 'saving');
    if (editWhileSaving) await page.getByTestId('pattern-tile-ocean').click({ timeout: 2000 });
  } finally { release(); }
  await expect(save).toBeEnabled();
  // When the card can store automatically the control reports live
  // playback. Its save state (and the readback below) proves persistence.
  await expect(save).toHaveAttribute('data-save-state', editWhileSaving ? 'differs' : 'on-card', { timeout: 2_000 });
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
