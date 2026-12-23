// Legacy cards with no project fingerprint remain controllable. Opening their
// recoverable project is explicit; reload must preserve installed context, and
// failed adoption must remain visible without replacing the current draft.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createDefaultProject } from '../src/lib/projectModel.js';

// The real signed release this Studio ships — read, not hardcoded, so the
// assertion below stays true across releases without editing this file.
const release = JSON.parse(await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'));

const CARD_ID = 'lw-legacy-fp-card';
const PROJECT_ID = 'lwproj-legacy-piece';

function legacyStatus(overrides = {}) {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId: CARD_ID, firmwareVersion: '1.1.15', buildId: 'a'.repeat(40), buildNumber: 1306,
    bootId: 'boot-legacy-1', runtimePhase: 'ready', knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true,
    configValid: true, provisionalSetup: false, safeMode: false,
    projectId: PROJECT_ID, projectRevision: 0, projectFingerprint: '',
    currentPatternId: 'aurora', lookCount: 2,
    piece: { id: PROJECT_ID, name: 'Legacy piece' },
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

test.beforeEach(async ({ page }) => {
  const status = legacyStatus();
  await page.route('http://192.168.4.1/**', route => route.abort('connectionrefused'));
  await page.route('http://lightweaver.local/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/status' || url.pathname === '/api/firmware-info') {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ...status, bridgeVersion: 6 }),
      });
    }
    if (url.pathname === '/api/wiring/status') {
      // A missing fingerprint does not imply a missing wiring safety API.
      // Automatic adoption requires independent proof that no candidate exists.
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, state: 'known-good', hasCandidate: false, outputs: status.outputs }) });
    }
    if (url.pathname === '/api/patterns') return route.fulfill({ json: {
      currentId: 'aurora', currentIndex: 0,
      patterns: [
        { id: 'aurora', label: 'Installed Aurora', zones: [] },
        { id: 'plasma', label: 'Installed Plasma', zones: [] },
      ],
    } });
    if (url.pathname === '/api/zones') return route.fulfill({ json: {
      zones: [{ id: 'run-strip-1', label: 'Installed strip', patternId: 'aurora', brightness: 0.5, blackout: false }],
    } });
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ok":false}' });
  });
  await page.addInitScript(({ cardId, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId, firmwareVersion, buildId }));
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, status);
});

async function connectLegacyCard(page) {
  const status = legacyStatus();
  await dispatchCardLink(page, [{
    type: 'direct-status', connected: true, host: 'lightweaver.local',
    card: { id: CARD_ID, firmwareVersion: status.firmwareVersion, buildId: status.buildId },
    expectedCard: { id: CARD_ID, firmwareVersion: status.firmwareVersion, buildId: status.buildId },
    readiness: status,
  }]);
}

async function expectInstalledHome(page) {
  await expect(page.getByTestId('card-installed-home')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('installed-control-open')).toBeVisible();
  await expect(page.getByTestId('setup-todo')).toHaveCount(0);
  await expect(page.getByTestId('setup-adoption-error')).toHaveCount(0);
}

async function expectPlaybackHome(page) {
  const home = page.getByTestId('card-playback-home');
  await expect(home.getByRole('heading', { name: 'Legacy piece is connected' })).toBeVisible();
  await expect(home.getByRole('button', { name: 'Play patterns' })).toBeEnabled();
  await expect(home.getByRole('button', { name: 'Edit layout' })).toBeEnabled();
  await expect(page.getByTestId('setup-adoption-error')).toHaveCount(0);
  await expect(page.getByTestId('installed-project-open')).toBeHidden();
}

// Put this drawing in place before Studio starts. Seeding a live blank
// editor and immediately reloading it can race its first autosave.
async function openDifferentProject(page, id) {
  const project = createDefaultProject();
  project.id = id;
  project.name = 'My other piece';
  project.layout.starterPending = false;
  project.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0 L100 100" /></svg>';
  project.portRoles = [{ pin: 5, role: 'strip', pixelCount: 30, controlKind: '' }];
  await page.addInitScript(drawing => {
    if (window !== window.top || localStorage.getItem('lw_autosave_v3')) return;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(drawing));
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({ version: 2, dirty: true, installation: null }));
  }, project);
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  const diff = page.getByTestId('card-draft-difference');
  await expect(diff).toContainText('My other piece');
  await expect(diff).toContainText('The project in Studio differs from the one on the card.');
}

test('a fresh Studio offers the legacy installed project without implicit adoption, including after reload', async ({ page }) => {
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expectInstalledHome(page);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id);
  expect(before).not.toBe(PROJECT_ID);
  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await page.getByTestId('installed-project-open').click();
  await expect.poll(() => page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    return {
      id: project.id,
      labels: project.devices?.standaloneController?.looks?.map(look => look.label),
    };
  })).toEqual({ id: PROJECT_ID, labels: ['Installed Aurora', 'Installed Plasma'] });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expectPlaybackHome(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(PROJECT_ID);
});

test('unreadable legacy looks block explicit adoption and preserve the open draft', async ({ page }) => {
  await page.route('http://lightweaver.local/api/patterns', route =>
    route.fulfill({ status: 404, json: { ok: false } }));
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expectInstalledHome(page);
  const draft = () => page.evaluate(() => {
    const { id, name, layout } = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    return { id, name, strips: layout?.strips?.map(strip => strip.id) };
  });
  await expect.poll(async () => (await draft()).id).toBeTruthy();
  const before = await draft();
  expect(before.id).not.toBe(PROJECT_ID);

  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await page.getByTestId('installed-project-open').click();
  await expect(page.getByTestId('setup-adoption-error')).toContainText('Studio could not read every look on this card');
  expect(await draft()).toEqual(before);
  await expect(page.getByTestId('installed-project-open')).toBeEnabled();
});

test('an older card revision cannot automatically replace a saved same-ID Studio layout', async ({ page }) => {
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async projectId => {
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const { createProjectLibraryRecord, saveProjectLibraryRecord, writeActiveProjectLibraryRecordId } =
      await import('/src/lib/projectStorage.js');
    const project = createDefaultProject();
    project.id = projectId;
    project.name = 'Saved three sections';
    project.layout.starterPending = false;
    project.layout.strips.push({ ...project.layout.strips[0], id: 'saved-third-section', name: 'Third section' });
    const record = saveProjectLibraryRecord(createProjectLibraryRecord(project, {
      id: 'saved-three-sections', now: 1000,
    }));
    writeActiveProjectLibraryRecordId(record.id);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({
      version: 2, dirty: false, persistedDestination: 'browser', installation: null,
    }));
  }, PROJECT_ID);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);

  await page.waitForTimeout(1500);
  const openProject = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  expect(openProject.name).toBe('Saved three sections');
  expect(openProject.layout.strips).toHaveLength(3);
  expect(openProject.origin).toBeNull();
});

test('"Open installed project" explicitly opens the card copy when another project is open', async ({ page }) => {
  await openDifferentProject(page, 'my-other-piece');
  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await page.getByTestId('installed-project-open').click();
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
  await expect.poll(async () => (await draft()).id).toBe(PROJECT_ID);
  expect(await draft()).toMatchObject({
    id: PROJECT_ID,
    name: 'Legacy piece',
    origin: { kind: 'card-partial', cardId: CARD_ID },
    layout: { svgText: null },
  });
  await expectPlaybackHome(page);
  await page.getByTestId('topbar-brand').click();
  await expect(page.getByTestId('projects-association')).toContainText('Card copy (partial');
  await page.getByRole('button', { name: 'Open My other piece', exact: true }).click();
  await expect.poll(async () => (await draft()).id).toBe('my-other-piece');
  expect((await draft()).layout.svgText).toContain('M0 0 L100 100');
});

// A truly older card without this API still has an explicit adoption path;
// unknown candidate state must never silently replace the open project.
test('missing wiring safety readback requires explicit adoption even in a fresh Studio', async ({ page }) => {
  await page.route('http://lightweaver.local/api/wiring/status', route =>
    route.fulfill({ status: 404, contentType: 'application/json', body: '{"ok":false}' }));
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expect(page.getByTestId('installed-project-open')).toBeVisible();
  await expect(page.getByTestId('setup-card-ready')).toHaveCount(0);
  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await page.getByTestId('installed-project-open').click();
  await expectInstalledHome(page);
});

// legacyStatus() reports a real signed build (1306) that is genuinely older
// than this Studio's release, verified against the actual public manifest —
// not a mocked one. Ticket B2: that state is maintenance, not a blocker, and
// the banner must say so instead of reusing the "update before relying on
// it" sentence reserved for a card whose firmware cannot run the installed
// project (cardLifecycle state 'update-required').
test('the ready banner treats a compatible-but-older release as optional, not required', async ({ page }) => {
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expectInstalledHome(page);

  // The optional wording lives on the Card release row, said once; the ready
  // banner keeps only its doors.
  const banner = page.getByTestId('card-installed-home');
  await expect(banner).not.toContainText('A newer card release is available');
  await expect(banner).not.toContainText('This card’s software is behind');
  await expect(banner).not.toContainText('Update the card software before relying on it.');
  const releaseRow = page.getByTestId('fact-release');
  await expect(releaseRow).toContainText('A newer card release is available');
  await expect(releaseRow).toContainText(
    new RegExp(`Your lights keep working on 1306\\. Update to ${release.buildNumber} when convenient\\.`),
  );

  // Same one-primary rule as the rest of Card Home: the optional wording must
  // not demote Open Patterns to make room for a louder warning.
  await expect(page.getByTestId('installed-control-open')).toHaveClass(/\bprimary\b/);
  await expect(page.getByTestId('setup-update-card')).toBeVisible();
});

// F27 — an owner walk on the live site found "Use this card's project" a
// silent no-op 2 of 3 times on a fresh reload: zero network calls, zero
// status text. Root-caused by reading (not reproduced live 4/4 tries here):
// two of the card readback calls inside the 'reconstruct' strategy sat
// outside any try, so a throw there — or from building the project skeleton
// — escaped Promise.allSettled uncaught (it only catches promise REJECTIONS,
// not a synchronous throw while its argument array is being built) and the
// owner's click vanished. `cardProjectAdoption.test.js` proves that exact
// synchronous-throw shape directly, at the unit the defect lives in — a
// fetch-based network failure in a real browser is always an async
// rejection, so it cannot exercise that specific line. What these two specs
// prove instead, end to end in a real browser: (1) a genuine adoption
// failure the owner triggers is always visible, never silent, and (2) the
// button cannot be clicked into a rejection during a window where the
// journey still offers the task but the card link itself is not connected —
// the "likely real trigger" the investigator named.
test('a card project adoption failure the owner triggers is always visible, never silent', async ({ page }) => {
  await openDifferentProject(page, 'my-other-piece-f27a');

  // The click re-reads /api/status live rather than trusting the connect-time
  // snapshot. Answer that live read as if the connection dropped mid-read —
  // the card responds, but with no usable geometry — which is the one
  // adoption failure this route stub CAN produce (a network abort only ever
  // rejects a promise; it can't fake the synchronous throw the unit test
  // covers). What this proves: the failure reaches the owner as text, not as
  // nothing.
  await page.route('http://lightweaver.local/api/status', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ...legacyStatus(), outputs: [] }),
  }));

  // The card's status popover opens over the left column of the Card page; close it first.
  await page.keyboard.press('Escape');
  await page.getByTestId('installed-project-open').click();
  await expect(page.getByTestId('setup-adoption-error')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('setup-adoption-error')).toContainText('did not report any light outputs');
  // Not silent, and not stuck: the same action is still there to retry.
  await expect(page.getByTestId('installed-project-open')).toBeEnabled();
});

test('"Open installed project" cannot be activated while the card link is not connected', async ({ page }) => {
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const project = createDefaultProject();
    project.id = 'my-other-piece-f27b';
    project.name = 'My other piece';
    project.layout.starterPending = false;
    project.portRoles = [{ pin: 5, role: 'strip', pixelCount: 30, controlKind: '' }];
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expect(page.getByTestId('installed-project-open')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('installed-project-open')).toBeEnabled();

  // `connectBlockers` in setupJourney.js deliberately lets the
  // load-matching-project task through ahead of the reconnect blocker (its
  // own comment says why: the saved-match/adopt branches need it to, or the
  // escape hatch is unreachable). That is what makes the task — and this
  // button — renderable while `cardLink.state` is not one of the two
  // connected states. 'revalidating' is the one such state this screen's own
  // `cardReachable` check treats as still worth reading (same family the
  // defect names: reconnecting-bridge / revalidating), so it is the
  // deterministic way to model that window without racing React's own
  // scheduling.
  await page.route('http://lightweaver.local/api/{status,firmware-info}', route => route.abort());
  await dispatchCardLink(page, [{ type: 'operation-boundary-lost' }]);

  await expect(page.locator('[data-testid="installed-project-open"]:enabled')).toHaveCount(0);
});

test('Card Home offers Resume Layout after light discovery and leaves installed controls available', async ({ page }, testInfo) => {
  let writes = 0;
  await page.route('http://lightweaver.local/**', route => {
    if (route.request().method() === 'GET') return route.fallback();
    writes++;
    return route.abort();
  });
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('fact-artwork')).toBeVisible();
  const project = await page.evaluate(async () => {
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const project = createDefaultProject();
    project.id = 'lotus-gate';
    project.name = 'Lotus Gate';
    project.portRoles = [{ pin: 18, role: 'strip', pixelCount: 41 }];
    Object.assign(project.devices.standaloneController.led, {
      colorOrder: 'GRB', colorOrderConfirmed: true, confirmedColorOrder: 'GRB',
    });
    return project;
  });
  await page.addInitScript(draft => {
    const saved = JSON.stringify(draft);
    localStorage.setItem('lw_autosave_v3', saved);
    localStorage.setItem('lw_autosave_v3_backup', saved);
  }, project);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await connectLegacyCard(page);
  await expectInstalledHome(page);

  const artwork = page.getByTestId('fact-artwork');
  const resume = artwork.getByRole('link', { name: 'Resume Layout', exact: true });
  await expect(artwork).toContainText('Lights verified');
  await expect(resume).toBeVisible();
  const releaseRow = page.getByTestId('fact-release');
  await expect(releaseRow).toContainText('A newer card release is available');
  await expect(page.getByTestId('setup-optional-firmware')).toHaveCount(0);

  if (process.env.LW_ARRIVAL_SCREENSHOTS) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: testInfo.outputPath('card-home-readiness-desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await artwork.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('card-home-readiness-phone.png') });
  }
  await resume.click();
  await expect(page).toHaveURL(/#screen=layout&mode=draw$/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe('lotus-gate');
  expect(writes).toBe(0);
});

test('Card Home labels an explicit firmware blocker as required', async ({ page }) => {
  await page.route('http://lightweaver.local/**', route => route.abort());
  await page.goto('/#screen=setup', { waitUntil: 'domcontentloaded' });
  const releaseRow = page.getByTestId('fact-release');
  await expect(releaseRow).toBeVisible();
  await dispatchCardLink(page, [{
    type: 'direct-status', connected: false, host: 'lightweaver.local', reason: 'firmware-too-old',
  }]);
  await expect(releaseRow).toContainText('An update is required for this card to work with Studio.');
  const check = releaseRow.getByRole('link', { name: 'Check for update', exact: true });
  await expect(check).toBeVisible();
  await expect(check).toHaveAttribute('href', '#screen=card&section=install');
  await expect(releaseRow.getByRole('button', { name: 'Update card' })).toHaveCount(0);
});
