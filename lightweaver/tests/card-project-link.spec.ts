// How the project open in Studio and the project the card plays are named to
// each other on Card Home (card-project-link row) and in the footer chip.
// Practice card, Fast timing: this is wording and routing, not timing.
import { test, expect } from '@playwright/test';
import { createCardSimulator, readyInstallProject } from './harness/cardSimulator';
import { BENCH_DISCOVERY_STATE, BENCH_DISCOVERY_OUTPUTS } from './harness/benchDiscoveryCard';
import { LAYOUT_BACKUP_CARD_STATE } from './harness/cardStates';
import { openCardHome } from './harness/cardHomeSetup';
import { browserRecordIds, openProjectsPanel } from './harness/projectActions';
import { useOwnerLayout } from './harness/ownerLayout';
import { LibraryFixture, portable } from './harness/libraryFixture';
import { MATRIX_CARD_ID, MATRIX_PROJECT_ID, cardState } from './harness/cardStates';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { migrateProject } from '../src/lib/projectModel.js';
import { cardProjectFingerprint } from '../src/lib/cardProjectResolver.js';

test.describe.configure({ timeout: 120000 });

// The strip-finding setup as the incident card held it: 41 lights on GPIO 18.
function strip41Card() {
  const outputs = [{ id: 'bench-18', pin: 18, pixels: 41, segments: [{ id: 'bench-18-full', count: 41, direction: 'forward' }] }];
  void BENCH_DISCOVERY_OUTPUTS;
  return createCardSimulator({ ...BENCH_DISCOVERY_STATE, pixels: 41 }, { initialOutputs: outputs });
}

async function seedTestStrip(page: any) {
  return readyInstallProject(page, project => {
    project.id = 'lwproj-test-strip';
    project.name = 'Test Strip';
    project.layout.strips[0].pixelCount = 21;
    project.layout.strips[1].pixelCount = 20;
  });
}

const libraryNames = (page: any) => page.evaluate(() => {
  const found: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    if (!/lw_/.test(key)) continue;
    const value = localStorage.getItem(key) || '';
    for (const m of value.matchAll(/"name":"([^"]+)"/g)) found.push(m[1]);
  }
  return found;
});

async function savedDrawingReadyToInstall(page: any) {
  const card = createCardSimulator(cardState('factory-blank'));
  const library = new LibraryFixture('owner');
  const source = portable('First Lantern');
  source.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg"><circle id="source-circle" r="4"/></svg>';
  source.layout.starterPending = false;
  const wiring = source.layout.wiring;
  wiring.verified = true;
  wiring.locked = true;
  wiring.runs.forEach((run: any) => { run.verified = true; });
  const led = source.devices.standaloneController.led;
  led.colorOrder = 'GRB';
  led.colorOrderConfirmed = true;
  led.confirmedColorOrder = 'GRB';
  const record = library.seed(source.name, { revisions: [source] });
  await useOwnerLayout(page);
  await library.install(page);
  await card.install(page);
  await openCardHome(page, card);
  const panel = await openProjectsPanel(page);
  await panel.getByRole('button', { name: 'Online library', exact: true }).click();
  await panel.getByRole('button', { name: 'Open First Lantern', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue First Lantern', exact: true })).toBeVisible();
  const save = page.getByTestId('blank-card-save');
  await expect(save).toBeVisible({ timeout: 20000 });
  return { card, library, source, record, save };
}

test('a newer online edit during first install keeps both copies and offers conflict review', async ({ page }) => {
  const { card, library, source, record, save } = await savedDrawingReadyToInstall(page);
  library.forceNextConflict = true;
  await save.click();
  await expect.poll(() => card.state.projectId, { timeout: 30000 }).toBe(source.id);
  await expect.poll(() => record.title, { timeout: 30000 }).toBe('Latest online version');
  const notice = page.getByTestId('workspace-notice');
  await expect(notice).toContainText('Online conflict');
  // A stream receipt cannot prove that anyone can see the lights. Leave
  // without guessing a colour or confirming the strip length.
  const check = page.getByRole('dialog', { name: 'Check the lights' });
  await expect(check.getByRole('button', { name: 'red, green, blue' })).toBeEnabled({ timeout: 15000 });
  await expect(check.getByRole('button', { name: 'Return to Card' })).toBeVisible({ timeout: 3000 });
  await check.getByRole('button', { name: 'Return to Card' }).click();
  await expect(check).toBeHidden();
  await notice.getByRole('button', { name: 'Review' }).click({ timeout: 5000 });
  await expect(page.getByTestId('cloud-sync-status')).toHaveText('Online conflict');
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  expect(local.name).toBe(source.name);
  expect(local.layout.svgText).toContain('source-circle');
  expect(local.cardBinding.cardId).toBe(card.state.cardId);
  expect(record.revision).toBe(2);
  expect(record.document.name).toBe('Latest online version');
  await expect(page.getByText('Lights checked.', { exact: true })).toHaveCount(0);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
});

test('a first install of a saved drawing links it online for another browser after a simulated reset', async ({ page, browser }) => {
  const { card, library, source, record, save } = await savedDrawingReadyToInstall(page);
  await save.click();
  await expect.poll(() => card.state.projectId, { timeout: 30000 }).toBe(source.id);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').cardBinding?.cardId),
    { timeout: 30000 }).toBe(card.state.cardId);
  await expect.poll(() => (record.document as any).cardBinding?.cardId,
    { timeout: 10000 }).toBe(card.state.cardId);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
  expect(library.projects.size).toBe(1);
  expect(record.revision).toBe(2);
  await page.getByRole('dialog', { name: 'Check the lights' }).getByRole('button', { name: 'Return to Card' }).click({ timeout: 15000 });
  await expect(page.getByTestId('first-install-check-sheet')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('setup-identity-connection')).toContainText('Connected', { timeout: 20000 });
  await expect(page.getByTestId('card-draft-difference')).toContainText('Studio and the card match.');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.svgText))
    .toContain('source-circle');
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
  expect(record.revision).toBe(2);
  const next = await browser.newPage();
  try {
    const reset = createCardSimulator({ ...cardState('factory-blank'), cardId: card.state.cardId });
    await library.install(next);
    await reset.install(next);
    await openCardHome(next, reset);
    await next.getByRole('button', { name: 'Open First Lantern', exact: true }).click();
    await expect(next).toHaveURL(/screen=layout/);
    await expect.poll(() => next.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.svgText))
      .toContain('source-circle');
    expect(reset.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    expect(record.revision).toBe(2);
  } finally {
    await next.close();
  }
});

async function emptyCardWithDrawing(page: any, hasWork = false) {
  const card = createCardSimulator(cardState('factory-blank'));
  const library = new LibraryFixture('owner');
  const source = portable('Library Lantern');
  source.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg"><path id="full-artwork" d="M0 0L10 10"/></svg>';
  const saved = { ...source, cardBinding: { cardId: card.state.cardId, projectRevision: 3, at: 10 } };
  const record = library.seed(source.name, { revisions: [saved] });
  await library.install(page);
  await card.install(page);
  if (hasWork) await seedTestStrip(page);
  await openCardHome(page, card);
  const option = page.getByRole('button', { name: 'Open Library Lantern', exact: true });
  await expect(option).toHaveCount(1, { timeout: 30000 });
  return { card, library, record, option, saved };
}

test('a paired simulated empty card in a browser without project memory offers its exact drawing without writing it', async ({ page }) => {
  const { card, option, library } = await emptyCardWithDrawing(page);
  await option.click();
  await expect(page).toHaveURL(/screen=layout/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.svgText))
    .toContain('full-artwork');
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  expect(page.url()).not.toContain('task=install-project');
  expect(library.projects.size).toBe(1);
});

test('the empty card offer refuses a second online match and a drawing removed before open', async ({ page }) => {
  const { card, library, record, option, saved } = await emptyCardWithDrawing(page);
  const rival = library.seed('Other project', { revisions: [{ ...saved, id: 'lwproj-other' }] });
  const rejected = page.getByRole('alert').filter({ hasText: 'drawing is missing' });
  await option.click();
  await expect(rejected).toBeVisible();
  library.projects.delete(rival.id);
  library.holdRead(record.id);
  await option.click();
  await library.delayedReadStarted;
  record.document.layout.svgText = '';
  library.releaseRead();
  await expect(rejected).toBeVisible();
  await expect(page).toHaveURL(/screen=card/);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('a failed drawing download leaves a visible retry and keeps the open project', async ({ page }) => {
  const { library, option, card } = await emptyCardWithDrawing(page, true);
  const keep = page.getByRole('button', { name: 'Continue Test Strip', exact: true });
  await expect(keep).toBeVisible();
  library.projectReadFailures.push(503, 503, 503);
  await option.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not confirm this drawing' })).toBeVisible();
  await expect(keep).toBeVisible();
  await expect(option).toBeEnabled();
  library.projectReadFailures.length = 0;
  await option.click();
  await expect(page).toHaveURL(/screen=layout/);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Library Lantern');
  expect(await libraryNames(page)).toContain('Test Strip');
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('the empty card offer never replaces the workspace if a different card answers during the download', async ({ page }) => {
  const { card, library, record, option } = await emptyCardWithDrawing(page);
  library.holdRead(record.id);
  await option.click();
  await library.delayedReadStarted;
  card.state.cardId = 'lw-different-112233';
  const wrongCard = page.getByRole('button', { name: 'Connection Wrong card' });
  const read = page.waitForResponse(r => r.url().endsWith('/projects/' + record.id));
  try {
    await expect(wrongCard).toBeVisible({ timeout: 30000 });
  } finally {
    library.releaseRead();
  }
  await (await read).finished();
  await expect(wrongCard).toBeVisible();
  await expect(page).toHaveURL(/screen=card/);
  expect(await page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).not.toContain('full-artwork');
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('incident replay: Test Strip open, card holds the strip-finding setup', async ({ page }) => {
  const card = strip41Card();
  await card.install(page);
  const project = await seedTestStrip(page);
  expect(project.layout.strips.length).toBe(2);
  await openCardHome(page, card);

  const row = page.getByTestId('card-project-link');
  await expect(row).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-project-link-line')).toHaveText('This card has the strip-finding setup: 41 lights on one output');
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Save Test Strip to card');
  await expect(page.getByTestId('card-project-link-secondary')).toHaveText('Make a project from these strips');

  await page.getByTestId('card-project-link-secondary').click();
  await expect.poll(async () => (await libraryNames(page)).some(n => /^(Card \S+|[A-Z][a-z]+) strips$/.test(n)), { timeout: 30000 }).toBe(true);
  const autosave = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  expect(autosave.name).toMatch(/^(Card \S+|[A-Z][a-z]+) strips$/);
  const pixels = (autosave.layout.strips as any[]).reduce((s, x) => s + (x.pixelCount || 0), 0);
  expect(pixels).toBe(41);
  // Test Strip is still in the browser library.
  expect(await libraryNames(page)).toContain('Test Strip');
});

test('a full browser library keeps all originals when opening a card setup', async ({ page }) => {
  const card = strip41Card();
  await card.install(page);
  await seedTestStrip(page);
  await openCardHome(page, card);
  const make = page.getByTestId('card-project-link-secondary');
  await expect(make).toHaveText('Make a project from these strips', { timeout: 40_000 });
  const originals = await browserRecordIds(page, { fill: true });
  await make.click();
  await expect(page.getByTestId('card-project-link')).toContainText(/browser library is full.*On this device/i, { timeout: 10_000 });
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Save Test Strip to card');
  expect(await browserRecordIds(page)).toEqual(originals);
  expect(card.requests.filter(request => request.method === 'POST' && request.path === '/api/config')).toEqual([]);
});

test('incident replay: the card tab names the strip-finding setup, not Test Strip', async ({ page }) => {
  const card = strip41Card();
  await card.install(page);
  await seedTestStrip(page);
  await openCardHome(page, card);
  await expect(page.getByTestId('card-project-link')).toBeVisible({ timeout: 40000 });
  const chip = page.getByTestId('card-project-chip');
  await expect(chip).toBeVisible();
  await expect(chip).not.toContainText('Test Strip');
  await expect(page.locator('.ct-tab[data-edited]')).toHaveCount(0);
});

test('signed out, card holds Gallery Lotus with the layout backup: open the offline copy', async ({ page }) => {
  const card = createCardSimulator(LAYOUT_BACKUP_CARD_STATE);
  await card.install(page);
  await seedTestStrip(page);
  await openCardHome(page, card);

  await expect(page.getByTestId('card-project-link')).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-project-link-line')).toContainText('Gallery Lotus');
  const primary = page.getByTestId('card-project-link-primary');
  await expect(primary).toHaveText('Open the offline copy');

  const chip = page.getByTestId('card-project-chip');
  await expect(chip).toContainText('Gallery Lotus');
  // Another layout is open, so this card is not the one being edited.
  await expect(page.locator('.ct-tab[data-edited]')).toHaveCount(0);

  await primary.click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').name), { timeout: 30000 }).toBe('Gallery Lotus');
  const autosave = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  expect(autosave.layout.strips.length).toBeGreaterThan(0);
});

// The open project is the one the card holds. Whether the account's library
// has it decides if Card Home offers to save it online.
async function openMatchingProject(page: any, library: LibraryFixture, afterInstall?: () => Promise<void>, partial = false) {
  const card = createCardSimulator(cardState('installed-match'));
  await library.install(page);
  await afterInstall?.();
  await card.install(page);
  await readyInstallProject(page, project => {
    project.id = MATRIX_PROJECT_ID;
    project.name = 'Innerstellar';
    project.layout.svgText = partial ? '' : '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>';
    if (partial) project.origin = { kind: 'card-partial', cardId: card.state.cardId, at: Date.now() };
  });
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  return card;
}

test('only the installed project gets the card badge when two projects were saved to the same card', async ({ page }) => {
  const library = new LibraryFixture('owner');
  for (const [title, id] of [['Innerstellar', MATRIX_PROJECT_ID], ['Earlier copy', 'lwproj-earlier']]) {
    const doc = { ...portable(title, id), cardBinding: { cardId: MATRIX_CARD_ID, projectRevision: 4, at: 10 } };
    library.seed(title, { revisions: [doc] });
  }
  await openMatchingProject(page, library);
  await expect(page.getByTestId('setup-card-project-title').locator('strong')).toHaveText('Matrix piece');
  const panel = await openProjectsPanel(page);
  const rows = panel.getByTestId('cloud-project-row');
  await expect(rows).toHaveCount(2);
  const installed = rows.filter({ hasText: 'On this card' });
  await expect(installed).toHaveCount(1);
  await expect(installed).toContainText('Innerstellar');
  await panel.getByRole('checkbox', { name: 'On this card' }).check();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Innerstellar');
});

test('signed in, project not in the library: one click saves it online under the card\'s project id', async ({ page }) => {
  const library = new LibraryFixture('owner');
  await openMatchingProject(page, library);

  const row = page.getByTestId('card-project-link');
  await expect(row).toBeVisible({ timeout: 40000 });
  // The fixture has one project ID and two names. The card reports
  // Matrix piece. Saving online must keep the local Innerstellar title.
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Innerstellar');
  await expect(page.getByTestId('setup-card-project-title').locator('strong')).toHaveText('Matrix piece');
  await expect(page.getByTestId('card-project-link-line')).toHaveText('Matrix piece is on this card');
  const primary = page.getByTestId('card-project-link-primary');
  await expect(primary).toHaveText('Save this project online');
  expect(library.projects.size).toBe(0);

  await primary.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved online with artwork.' })).toBeVisible({ timeout: 30000 });
  expect(library.projects.size).toBe(1);
  const saved = [...library.projects.values()][0];
  expect(saved.title).toBe('Innerstellar');
  expect(saved.document.id).toBe(MATRIX_PROJECT_ID);
  // Now in the library: no second offer.
  await expect(primary).toHaveCount(0);
});

test('saving a partial copy online never claims the missing artwork was recovered', async ({ page }) => {
  const library = new LibraryFixture('owner');
  await openMatchingProject(page, library, undefined, true);
  const row = page.getByTestId('card-project-link');
  await expect(row).toContainText('missing the original artwork');
  await page.getByTestId('card-project-link-primary').click();
  await expect(page.getByRole('status').filter({ hasText: 'Partial copy saved online' })).toBeVisible();
  expect(library.projects.size).toBe(1);
  expect([...library.projects.values()][0].document.layout.svgText).toBeFalsy();
});

test('signed out, project not in a library: offers to sign in to save it online', async ({ page }) => {
  const library = new LibraryFixture(null);
  await openMatchingProject(page, library);

  await expect(page.getByTestId('card-project-link')).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Sign in to save this project online');
  expect(library.projects.size).toBe(0);
});

test('signed in, project already in the library: nothing new is offered', async ({ page }) => {
  const library = new LibraryFixture('owner');
  const open: any = (await import('../src/lib/projectModel.js')).createDefaultProject();
  open.id = MATRIX_PROJECT_ID;
  open.name = 'Innerstellar';
  library.seed('Innerstellar', { revisions: [open] });
  await openMatchingProject(page, library);

  // The row stays quiet for a matching card; give the library list time to arrive.
  await expect(page.getByTestId('card-project-chip')).toBeVisible({ timeout: 40000 });
  await page.waitForTimeout(2000);
  await expect(page.getByTestId('card-project-link')).toHaveCount(0);
  await expect(page.getByText('Save this project online')).toHaveCount(0);
});

test('signed in, library list still loading: nothing is offered until it arrives', async ({ page }) => {
  const library = new LibraryFixture('owner');
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  // Registered after the fixture's own handler, so it runs first and holds the list.
  await openMatchingProject(page, library, async () => {
    await page.route('**/api/library/projects?*', async route => {
      if (route.request().method() === 'GET') await gate;
      await route.fallback();
    });
  });

  await expect(page.getByTestId('card-project-chip')).toBeVisible({ timeout: 40000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('card-project-link')).toHaveCount(0);
  release();
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Save this project online', { timeout: 30000 });
});

test('the count editor keeps 553 addresses when a 155-light branch is wired in parallel', async ({ page }) => {
  const card = createCardSimulator(cardState('installed-match'));
  await new LibraryFixture('owner').install(page);
  await card.install(page);
  await readyInstallProject(page, project => {
    project.id = MATRIX_PROJECT_ID;
    project.name = 'Matrix piece';
    const strips = [155, 127, 126, 145].map((pixelCount, i) => ({
      ...project.layout.strips[0], id: 'segment-' + i, pixelCount,
      pixels: Array.from({ length: pixelCount }, (_, x) => ({ x, y: i * 20 })),
    }));
    const mirror = { ...strips[0], id: 'reflection', twinOf: strips[0].id,
      pixels: strips[0].pixels.map(({ x }: { x: number }) => ({ x: -x, y: 0 })) };
    project.layout.strips = [...strips, mirror];
  });
  await openCardHome(page, card);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  const count = page.getByTestId('fact-lights');
  await expect(count).toContainText('Lights in Studio');
  const field = count.getByLabel('Light count');
  if (await field.isVisible()) await expect(field).toHaveValue('553');
  else await expect(count).toContainText('553');
  await expect(page.getByTestId('fact-artwork')).toContainText('4 strips + 1 parallel');
  await expect(page.getByTestId('fact-power')).toContainText('Includes 155 extra lights wired in parallel.');
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

for (const fromMenu of [false, true, 'preview'] as const) test(fromMenu === 'preview'
  ? 'opening the matching drawing during an active preview pauses it until a deliberate edit'
  : fromMenu
  ? 'opening the library copy from Patterns after taking control does not send it to the card'
  : 'a partial playback copy can open its full saved drawing without rewriting either copy', async ({ page }) => {
  const preview = fromMenu === 'preview';
  const screenFailures: string[] = [];
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('Lightweaver screen failed safely')) {
      screenFailures.push(message.text());
    }
  });
  if (preview) await useOwnerLayout(page);
  const library = new LibraryFixture('owner');
  const project = portable('Matrix piece', MATRIX_PROJECT_ID);
  project.layout.starterPending = false;
  project.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg"><circle id="full-drawing" r="4"/></svg>';
  const saved = library.seed('Matrix piece', { revisions: [project] });
  const before = structuredClone(saved.document);
  const spec = cardState('installed-match');
  const original = structuredClone(spec);
  const partial = structuredClone(project);
  partial.layout.svgText = '';
  const config = prepareCardDeployment({
    projectId: partial.id, projectName: partial.name, projectRevision: spec.projectRevision,
    strips: partial.layout.strips, patchBoard: partial.layout.patchBoard, wiring: partial.layout.wiring,
    standaloneController: partial.devices.standaloneController,
  }).config;
  spec.projectFingerprint = config.projectFingerprint;
  spec.pin = config.led.outputs[0].pin;
  spec.pixels = config.led.pixels;
  expect(cardState('installed-match'), 'later tests must start from the original card').toEqual(original);
  const card = createCardSimulator(spec, { initialOutputs: config.led.outputs });
  partial.origin = { kind: 'card-partial', cardId: card.state.cardId, at: Date.now() };
  await library.install(page);
  await card.install(page);
  const installation = { cardId: card.state.cardId, projectRevision: spec.projectRevision,
    projectFingerprint: spec.projectFingerprint, studioFingerprint: cardProjectFingerprint(migrateProject(partial)) };
  await page.addInitScript(({ partial, installation }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(partial));
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({
      version: 2, dirty: false, persistedDestination: null, installation,
    }));
  }, { partial, installation });
  await openCardHome(page, card);
  await expect(page.getByRole('button', { name: 'Card settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  const primary = page.getByTestId('card-project-link-primary');
  await expect(primary).toHaveText('Open library version');
  await expect(page.getByTestId('card-project-link-line')).toContainText('Opening it leaves the card unchanged.');
  await expect(page.getByTestId('card-draft-difference')).toHaveText('Playback matches. This copy lacks the original artwork.');
  if (fromMenu) {
    await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
    const control = page.getByTestId('controller-menu');
    await expect(control).toHaveAttribute('data-card-id', card.state.cardId);
    await control.click();
    await page.getByTestId('controller-claim').click();
    await expect(control).toHaveAttribute('data-state', 'owned');
    if (await page.getByTestId('controller-panel').isVisible()) await control.click();
    // On the current Layout, explicitly taking control can preview the old
    // design. Make that condition real before opening the illustrated copy.
    if (preview) await expect.poll(() => card.frames.length).toBeGreaterThan(2);
    const tab = page.locator(`.ct-tab[data-card="${card.state.cardId}"]`);
    await tab.click({ button: 'right' });
    const open = page.getByTestId('card-summary-project-primary');
    await expect(open).toHaveText(/^(Edit Matrix piece|Open library version)$/);
    await open.click();
  } else await primary.click();
  await expect.poll(() => page.evaluate(() => {
    const opened = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    return [opened.id, opened.layout?.svgText?.includes('full-drawing')];
  }), { timeout: 30000 }).toEqual([MATRIX_PROJECT_ID, true]);
  if (fromMenu) {
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', card.state.cardId);
    await expect(page.getByText('Matrix piece', { exact: true }).first()).toBeVisible();
    if (preview) {
      await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-state', 'owned');
      await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'paused');
    }
    const sent = preview ? card.frames.length : 0;
    await page.waitForTimeout(1_500);
    expect(card.frames).toHaveLength(sent);
  }
  await expect(primary.filter({ hasText: 'Open library version' })).toHaveCount(0);
  expect(library.projects.get(saved.id)!.document).toEqual(before);
  expect(library.projects.get(saved.id)!.revision).toBe(1);
  const writes = card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability');
  // Only a preview that was already running must explicitly stop.
  expect(writes.map(({ path, body }) => ({ path, body }))).toEqual(preview
    ? [{ path: '/api/control', body: { cancelStream: true } }] : []);
  if (preview) {
    const beforeEdit = card.frames.length;
    await page.getByTestId('pattern-tile-ocean').click();
    await expect.poll(() => card.frames.length).toBeGreaterThan(beforeEdit + 2);
    await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows');
  }
  expect(screenFailures).toEqual([]);
});
