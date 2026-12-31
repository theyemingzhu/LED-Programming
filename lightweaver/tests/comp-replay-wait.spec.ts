import { expect, test, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { createProjectLifecycle, lifecycleRecordFromState, markPersisted } from '../src/lib/projectLifecycle.js';
import { createDefaultCircleLayout } from '../src/lib/defaultCircleLayout.js';
import { addColumn, selectColumn } from '../src/lib/compColumns.js';
import { createDefaultPatchBoard } from '../src/lib/patchBoard.js';
import { normalizeGroupings, playWholeLook } from '../src/lib/groupings.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { LibraryFixture } from './harness/libraryFixture';
import { createCardSimulator } from './harness/cardSimulator';
import { openCardFromBar } from './harness/cardTab';
import { cardState, MATRIX_CARD_ID, MATRIX_HOST } from './harness/cardStates';
import { guardLaunchOptions, isLoopbackHost, isPrivateHost, physicalCardAllowed } from './harness/networkGuard';

async function openSeparateDraft(page: Page, restartOnSave = false, independentLayoutHead = false, online?: LibraryFixture,
  packedHttpFrames = false) {
  test.setTimeout(restartOnSave ? 140_000 : 60_000);
  if (physicalCardAllowed) throw Error('Use the isolated engineering test configuration.');
  const spec = { ...cardState('playing'), pin: 16, pixels: 12, patternBank: 3, lookZoneSets: true,
    ...(restartOnSave ? { firmwareVersion: '1.9.1', buildNumber: 3500, cardNameSupported: true,
      cardName: 'Spirit', projectName: 'Mandala Test' } : {}),
    exactWrites: true, ownerNoTouch: true, studioStreamPriority: true };
  const card = createCardSimulator(spec, { cardId: MATRIX_CARD_ID, previewPlayback: { syncZones: false, zones: [] },
    independentLayoutHead, packedHttpFrames,
    initialOutputs: [{ id: 'out16', pin: 16, pixels: 12, segments: [{ id: 'run-s16', count: 12, direction: 'forward' }] }],
  });
  if (restartOnSave) card.setRestartSilence(process.env.LW_PRACTICE_TIMING === 'real' ? 14_000 : 900);
  await page.route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await card.install(page, [MATRIX_HOST]);

  // Reopen an unsent By GPIO draft. The wiring matches the installed project
  // but there is no verified installation record for this version.
  const project = createDefaultProject();
  project.id = spec.projectId;
  project.name = spec.projectName;
  const pixels = Array.from({ length: 12 }, (_, i) => ({ x: 25 + i * 12, y: 40 + i }));
  Object.assign(project.layout, { starterPending: false, symmetryOfferDismissed: true,
    strips: [{ ...project.layout.strips[0], id: 's16', name: 'Circle', pixelCount: 12, pixels, pathData: 'M 25 40 L 157 51' }],
    wiring: { version: 1, verified: true, locked: true, outputs: [{ id: 'out16', pin: 16, name: 'GPIO 16', runIds: ['run-s16'] }],
      runs: [{ id: 'run-s16', type: 'strip', source: { stripId: 's16', from: 0, to: 11 }, verified: true,
        directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null }] },
  });
  Object.assign(project.devices.standaloneController.led, {
    type: 'WS2812B', colorOrder: 'GRB', colorOrderConfirmed: true, confirmedColorOrder: 'GRB',
  });
  project.layout.groupings = playWholeLook(normalizeGroupings({ activeId: 'g1', groupings: [
    { id: 'g1', name: 'By GPIO', layers: [{ id: 'p16', name: 'GPIO 16', children: [{ stripId: 's16' }] }] },
  ] }, project.layout.strips), 'g1', { swatchId: 'plasma' });
  // The online swap starts from a saved browser project. Seeding only its
  // recovery document makes it unsaved until Studio finishes another copy.
  // Leave every draft-only test and the card installation record alone.
  const saved = online ? lifecycleRecordFromState(markPersisted(createProjectLifecycle(), 'browser')) : null;
  await page.addInitScript(({ project, identity, saved }) => {
    if (window !== window.top) return;
    (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 900;
    // A missing autosave or pairing after reload must stay missing.
    if (sessionStorage.getItem('test.comp.seeded') || localStorage.getItem('lw_autosave_v3')) return;
    sessionStorage.setItem('test.comp.seeded', '1');
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', identity.address);
    localStorage.setItem('lw_chip_card_host', identity.address);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    if (saved) localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify(saved));
    localStorage.setItem('lw_layout_lights_down_v1', 'off');
    // Delay only one genuine 12-pixel worker response, never a card ACK.
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        const port = this.port1;
        port.addEventListener('message', event => {
          if (!(window as any).__waitOnce || !(event.data?.pixels instanceof Uint8Array) || event.data.pixels.length !== 36) return;
          (window as any).__waitOnce = false;
          const reply = port.onmessage;
          event.stopImmediatePropagation();
          setTimeout(() => reply?.call(port, event), 800);
        });
      }
    };
  }, { project, saved, identity: { version: 1, id: MATRIX_CARD_ID, address: MATRIX_HOST, exactWritesRequired: true,
    firmwareVersion: spec.firmwareVersion, buildId: spec.buildId } });

  if (online) {
    const copy = structuredClone(project);
    copy.id = 'lwproj-mandala-test-copy';
    copy.name = 'Mandala Test Copy';
    const [ring] = createDefaultCircleLayout({ sectionCount: 1, totalPixels: 12 });
    copy.layout.strips = [{ ...ring, id: 's16', name: 'Circle', generatedLayout: undefined }];
    copy.layout.patchBoard = createDefaultPatchBoard(copy.layout.strips);
    let comps = playWholeLook(copy.layout.groupings, 'g1', { swatchId: 'aurora' });
    for (const name of ['TEST', 'Comp 2']) comps = addColumn(comps, 'g1', { name }).state;
    copy.layout.groupings = selectColumn(comps, 'g1', 'c1');
    online.seed(copy.name, { revisions: [copy] });
  }
  await page.goto((online ? STUDIO_ORIGIN : '') + '/#screen=pattern', { waitUntil: 'domcontentloaded' });
  const status = page.getByTestId('piece-status');
  const menu = page.getByTestId('controller-menu');
  await expect(menu).toHaveAttribute('data-card-id', MATRIX_CARD_ID, { timeout: 20_000 });
  await expect(menu).toHaveAttribute('data-state', 'free');
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'plasma');
  await expect(status).toHaveAttribute('data-follow', 'viewing');
  expect(card.frames).toHaveLength(0);
  return { card, status, menu };
}

test.use({ launchOptions: { ...guardLaunchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] } });

for (const [refuseRead, name] of [
  [false, 'saving an online ring from Card settings returns to a painted Aurora preview in Patterns'],
  [true, 'Patterns reports a refused offline copy after the automatic return from Card'],
] as const) test(name, async ({ page, baseURL }) => {
  if (!baseURL || !isLoopbackHost(new URL(baseURL).hostname) || physicalCardAllowed) throw Error('Local practice cards only');
  await page.setViewportSize({ width: 1386, height: 1280 });
  await installHttpsStudio(page, baseURL);
  await allowLocalNetwork(page);
  const online = new LibraryFixture('owner');
  await online.install(page);
  const { card, menu } = await openSeparateDraft(page, true, true, online);
  const before = card.state.bootId;
  const posts = (path: string) => card.requests.filter(r => r.method === 'POST' && r.path === path);
  const preview = page.getByTestId('pattern-piece-preview');
  const canvas = preview.locator('canvas');
  const picture = () => canvas.evaluate((node: HTMLCanvasElement) => {
    const { width, height } = node.getBoundingClientRect();
    if (!width || !height || !node.width || !node.height) return { width, height, lit: 0 };
    const { data } = node.getContext('2d')!.getImageData(0, 0, node.width, node.height);
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      // The walnut alone has substantial color variation. Require Aurora's
      // blue or green against red so a bare wooden disk cannot pass.
      if (data[i + 3] && Math.max(g, b) - r > 20) lit++;
    }
    return { width, height, lit };
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByTestId('menu-button').click();
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open…', exact: true }).click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Online library', exact: true }).click();
  await projects.getByRole('button', { name: 'Open Mandala Test Copy', exact: true }).click();
  await expect(projects).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Replace current project?' })).toHaveCount(0);
  expect(posts('/api/config')).toHaveLength(0);
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  await expect.poll(async () => (await picture()).lit).toBeGreaterThan(12);
  await button('Card').first().click();
  // A different project can open Card directly in settings.
  const review = page.getByTestId('installed-draft-review');
  const settings = button('Card settings');
  await expect(review.or(settings).first()).toBeVisible({ timeout: 12_000 });
  if (!await review.isVisible()) await settings.click({ timeout: 5000 });
  await review.click({ timeout: 8000 });
  await expect(page.getByTestId('card-save-summary')).toBeVisible();
  const save = page.getByTestId('replace-card-project');
  await expect(save).toHaveText('Save to card');
  await expect(save).toBeEnabled();
  await menu.click({ timeout: 8000 });
  await page.getByTestId('controller-panel').getByRole('button', { name: 'Close', exact: true }).click({ timeout: 8000 });
  expect(posts('/api/config')).toHaveLength(0);
  const reads: { bootId: string }[] = [];
  page.on('response', async response => {
    const url = new URL(response.url());
    if (url.hostname !== MATRIX_HOST || url.pathname !== '/api/firmware-info' || response.request().method() !== 'GET') return;
    const report = await response.json().catch(() => null);
    if (report?.bootId && report.bootId !== before) reads.push(report);
  });
  // A first read by the writer can finish after Card has yielded to Patterns.
  // Let later ordinary reads succeed without rewriting the original receipt.
  let layoutReads = 0;
  let refusedAt = -1;
  const observed: { cardId: string; bootId: string; projectHead: string }[] = [];
  page.on('response', async response => {
    if (refusedAt < 0 || response.request().method() !== 'GET' || !response.ok()) return;
    const url = new URL(response.url());
    if (url.hostname !== MATRIX_HOST || url.pathname !== '/api/status') return;
    const report = await response.json().catch(() => null);
    if (report?.bootId) observed.push(report);
  });
  await page.route('**/api/projects/read**', async route => {
    const request = route.request();
    if (request.method() !== 'GET' || !card.state.projectStore || !posts('/api/projects/commit').length) return route.fallback();
    const headers = request.headers();
    if (headers['x-lightweaver-expected-head'] !== card.state.projectStore.head) return route.fallback();
    expect(headers['x-lightweaver-card-id']).toBe(MATRIX_CARD_ID);
    expect(headers['x-lightweaver-boot-id']).toBe(card.state.bootId);
    if (++layoutReads === 1 && refuseRead) {
      await page.waitForURL(/#screen=pattern\b/, { timeout: 10_000 });
      refusedAt = card.requests.length;
      return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' },
        json: { ok: false, error: 'owner capability rejected' } });
    }
    return route.fallback();
  });
  // This confirmation enters the replacement route and starts a single write.
  await save.click({ timeout: 8000 });
  await expect(page).toHaveURL(/#screen=pattern\b/, { timeout: 60_000 });
  // Opening Card tools can wake a blank stage. Leave the page untouched.
  await expect(preview).toHaveAttribute('data-preview-led-count', '12');
  await expect(preview).toHaveAttribute('data-preview-patterns', 'aurora');
  await expect(canvas).toBeInViewport();
  await expect.poll(async () => (await picture()).lit).toBeGreaterThan(12);
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(250);
    const frame = await picture();
    expect(frame.width).toBeGreaterThan(100);
    expect(frame.height).toBeGreaterThan(100);
    expect(frame.lit).toBeGreaterThan(12);
  }
  expect(posts('/api/config')).toHaveLength(1);
  const [write] = posts('/api/config');
  expect(write.exact).toEqual({ cardId: MATRIX_CARD_ID, bootId: before });
  const config = write.body as any;
  expect(config.piece.id).toBe('lwproj-mandala-test-copy');
  expect(config.projectFingerprint).toBeTruthy();
  await expect.poll(() => reads.find(r => r.bootId === card.state.bootId)).toMatchObject({
    cardId: MATRIX_CARD_ID, projectId: config.piece.id, projectRevision: config.projectRevision, projectFingerprint: config.projectFingerprint,
  });
  expect(card.state.explicitOutputs).toMatchObject([{ pin: 16, pixels: 12 }]);
  await expect.poll(() => card.state.projectStore?.projectId, { timeout: 20_000 }).toBe(config.piece.id);
  expect(posts('/api/projects/commit')).toHaveLength(1);
  const [commit] = posts('/api/projects/commit');
  expect(commit.exact).toEqual({ cardId: MATRIX_CARD_ID, bootId: card.state.bootId });
  expect(commit.body).toMatchObject({ contentHash: card.state.projectStore!.head });
  await expect.poll(() => layoutReads).toBeGreaterThan(0);
  expect((await picture()).lit).toBeGreaterThan(12);
  const warning = page.getByTestId('card-layout-warning');
  if (refuseRead) {
    await expect(warning).toBeVisible({ timeout: 8000 });
    await expect(warning).toContainText('Studio could not verify the offline layout copy.');
    // Learn the committed head before the next edit. The normal 20-second
    // update would otherwise restart that edit's quiet timer mid-count.
    await expect.poll(() => observed.find(r => r.projectHead === card.state.projectStore!.head),
      { timeout: 5000, message: 'The rejected check still needs an early status on this boot' }).toMatchObject({
      cardId: MATRIX_CARD_ID, bootId: card.state.bootId, projectHead: card.state.projectStore!.head,
    });
  } else await expect(warning).toHaveCount(0);
  await page.getByRole('button', { name: 'Card tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recent check' }).click();
  const recent = page.getByRole('dialog', { name: 'Recent check' });
  const result = refuseRead ? 'Playback saved. Offline layout · request refused · reading the copy back'
    : 'Playback saved. Offline layout verified.';
  await expect(recent.getByTestId('card-action-summary')).toContainText(result);
  await recent.getByRole('button', { name: 'Close', exact: true }).click();
  if (refuseRead) {
    await expect(warning).toBeInViewport();
    await expect(warning).toHaveRole('status');
  } else await expect(warning).toHaveCount(0);
  await expect(canvas).toBeInViewport();
  await expect.poll(async () => (await picture()).lit).toBeGreaterThan(12);
  if (refuseRead) {
    // The title is portaled into the room header. The layer text can spill
    // outside a shrunken target even when the two outer boxes do not overlap.
    const target = page.getByTestId('patterns-target');
    const layer = target.locator('.pl-target-layer');
    const chip = page.getByTestId('installed-project-chip');
    const tools = page.getByRole('button', { name: 'Card tools', exact: true });
    for (const [width, height] of [[390, 844], [320, 680], [760, 900], [1280, 770]]) {
      await page.setViewportSize({ width, height });
      await expect(layer).toHaveText('Whole piece');
      await expect(chip).toBeInViewport();
      await expect(tools).toBeInViewport();
      await expect.poll(async () => {
        const layerText = await layer.evaluate(node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().toJSON();
        });
        const boxes = await Promise.all([chip.boundingBox(), tools.boundingBox()]);
        return layerText.width > 0 && layerText.left >= 0 && layerText.right <= width
          && boxes.every(box => box && (layerText.right <= box.x || layerText.left >= box.x + box.width
            || layerText.bottom <= box.y || layerText.top >= box.y + box.height));
      }, { message: 'Whole piece must stay separate from the install status and tools at ' + width, timeout: 3000 }).toBe(true);
    }
    // The status cannot grant permission, re-read the refused copy or
    // remove the warning. Only the next ordinary pickup can check again.
    expect(layoutReads).toBe(1);
    expect(card.requests.slice(refusedAt).filter(r => r.method === 'POST' || r.path.startsWith('/api/projects/'))).toEqual([]);
    await expect(warning).toBeVisible();
  }
  expect(posts('/api/config')).toHaveLength(1);
  expect(posts('/api/projects/commit')).toHaveLength(1);
});

for (const proof of ['verified', 'changed revision', 'missing fingerprint'] as const) {
  test('after a deliberate comp save only a verified return permits the next quiet save · ' + proof, async ({ page }) => {
    await page.setViewportSize({ width: 1340, height: 890 });
    // Opt in on a separate run. Retain the normal quick test in CI.
    const fullClock = proof === 'verified' && process.env.LW_FULL_QUIET_TEST === '1';
    const { card, menu, status } = await openSeparateDraft(page, true, fullClock);
    if (fullClock) {
      test.setTimeout(290_000);
      card.setRestartSilence(14_000);
    }
    const { projectId, bootId } = card.state;
    const cell = page.getByTestId('comp-cell-c1-whole');
    const save = page.locator('header').getByTestId('pattern-install-on-card');
    const chip = page.getByTestId('installed-project-chip');
    const posts = () => card.requests.filter(r => r.method === 'POST');
    const configs = () => posts().filter(r => r.path === '/api/config');
    const persistent = () => posts().filter(r => /^\/api\/(config|projects|wiring|update|wifi|reboot)\b/.test(r.path));
    const reads: { cardId: string; bootId: string; projectId: string; projectRevision: number; projectFingerprint: string }[] = [];
    page.on('response', async response => {
      const url = new URL(response.url());
      if (url.hostname !== MATRIX_HOST || url.pathname !== '/api/firmware-info' || response.request().method() !== 'GET') return;
      const reply = await response.json().catch(() => null);
      if (reply?.bootId) reads.push(reply);
    });
    const choose = async (id: string) => {
      const before = card.frames.length;
      await cell.click();
      await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(id);
      await page.getByTestId('pattern-tile-' + id).click();
      await expect(cell).toHaveAttribute('data-swatch-id', id);
      await expect.poll(() => card.frames.length, { timeout: 9000 }).toBeGreaterThan(before);
    };
    const verifiedSave = async (id: string, count: number, previousBoot: string) => {
      await expect.poll(() => configs().length, { timeout: fullClock && count > 1 ? 145_000 : 15_000 }).toBe(count);
      const posted = configs()[count - 1];
      expect(posted.exact).toEqual({ cardId: MATRIX_CARD_ID, bootId: previousBoot });
      const config = posted.body as any;
      expect(config.piece.id).toBe(projectId);
      expect(config.projectFingerprint).toMatch(/^[a-f0-9]{16,64}$/);
      const identity = { cardId: MATRIX_CARD_ID, projectId, projectRevision: config.projectRevision,
        projectFingerprint: config.projectFingerprint };
      // Observe Studio's own independent GET on the new boot. The POST
      // reply and a read from the outgoing boot cannot prove a save.
      await expect.poll(() => reads.find(r => r.bootId !== previousBoot && r.bootId === card.state.bootId
        && r.projectFingerprint === identity.projectFingerprint), { timeout: 45_000 }).toMatchObject(identity);
      await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 25_000 });
      await expect(save).not.toContainText('Saving layout', { timeout: 15_000 });
      await expect(chip).toHaveText('On the card · Installed project', { timeout: 15_000 });
      expect(card.state).toMatchObject(identity);
      expect(card.state.explicitOutputs).toMatchObject([{ pin: 16, pixels: 12 }]);
      // The startup look can be named "Current sections". Check what it
      // actually plays over the whole run, not its label or the live frames.
      const startup = card.state.installedLooks?.find(look => look.id === card.state.installedStartupPatternId);
      const zone = card.state.installedZones?.[0];
      expect(card.state.installedZones).toMatchObject([{ patternId: id, ranges: [{ start: 0, count: 12 }] }]);
      expect(startup).toMatchObject({ mode: 'combo', zones: [{ id: zone?.id, patternId: id }] });
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || '{}').installation))
        .toMatchObject({ cardId: identity.cardId, projectRevision: identity.projectRevision, projectFingerprint: identity.projectFingerprint });
      expect(configs()).toHaveLength(count);
    };
    const reopen = async (id: string, matched: boolean) => {
      const writes = persistent().length;
      const initial = card.requests.length;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(menu).toHaveAttribute('data-card-id', MATRIX_CARD_ID, { timeout: 20_000 });
      await expect(menu).toHaveAttribute('data-state', 'free', { timeout: 20_000 });
      await expect(cell).toHaveAttribute('data-swatch-id', id);
      await expect(chip).toHaveText(matched ? 'On the card · Installed project' : 'Draft kept separately', { timeout: 15_000 });
      await expect(status).toHaveAttribute('data-follow', 'viewing');
      const frames = card.frames.length;
      await page.waitForTimeout(2_000); // Two shortened quiet periods. No input.
      expect(card.frames).toHaveLength(frames);
      expect(persistent()).toHaveLength(writes);
      expect(card.requests.slice(initial).filter(r => r.method === 'POST'
        && (r.path === '/api/control' || r.path === '/api/stream/frame'))).toEqual([]);
    };

    await choose('ripple');
    await expect(status).toContainText('Live preview only');
    await page.waitForTimeout(2_000);
    expect(persistent()).toEqual([]);
    await save.click();
    await verifiedSave('ripple', 1, bootId);
    const commits = () => posts().filter(r => r.path === '/api/projects/commit');
    const verifyBackup = async (count: number, oldHead?: string) => {
      await expect.poll(() => Boolean(card.state.projectStore?.head && card.state.projectStore.head !== oldHead),
        { timeout: 20_000 }).toBe(true);
      expect(commits()).toHaveLength(count);
      expect(commits()[count - 1]?.exact).toEqual({ cardId: MATRIX_CARD_ID, bootId: card.state.bootId });
      await expect.poll(() => page.evaluate(() => {
        const trail = JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}');
        const last = trail.recent?.filter((entry: any) => entry.kind === 'save').at(-1);
        return [last?.step, last?.layoutResult, last?.layoutStage];
      })).toEqual(['layout', 'verified', 'readback']);
    };
    if (fullClock) {
      console.log('Initial return', card.state.bootId, 'backup commits', commits().length);
      await verifyBackup(1);
    }
    const backupHead = card.state.projectStore?.head;
    const afterSave = card.state.bootId;
    if (proof === 'changed revision') card.state.projectRevision++;
    if (proof === 'missing fingerprint') card.state.projectFingerprint = '';
    await reopen('ripple', proof === 'verified');
    if (proof !== 'verified') {
      const beforeEdit = persistent().length;
      await choose('plasma');
      await page.waitForTimeout(3_000);
      expect(persistent()).toHaveLength(beforeEdit);
      expect(configs()).toHaveLength(1);
      await expect(chip).toHaveText('Draft kept separately');
      await expect(save).not.toHaveAttribute('data-save-state', 'on-card');
      return;
    }
    // A save stops the stream. Give this edit its full 9s frame budget
    // before quiet save can start. The init script restores 900ms on reload.
    await page.evaluate(full => {
      if (full) delete (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__;
      else (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 11_000;
    }, fullClock);
    const firstRequest = card.requests.length;
    const pickedAt = Date.now();
    try {
      await choose('plasma');
      // choose waits for an accepted frame, not merely an attempted POST.
      expect(configs().length, 'The new frame must arrive before the next config').toBe(1);
      await expect(chip).toHaveText('Save pending');
      if (fullClock) console.log('Waiting on the normal Studio clock', new Date().toISOString());
      await verifiedSave('plasma', 2, afterSave);
      if (fullClock) {
        const elapsed = configs()[1].at - pickedAt;
        console.log('Quiet config after', elapsed, 'ms, returned', card.state.bootId, 'backup commits', commits().length);
        expect(elapsed).toBeGreaterThanOrEqual(120_000);
        await verifyBackup(2, backupHead);
      }
      await reopen('plasma', true);
      expect(configs()).toHaveLength(2);
      expect(posts().filter(r => /^\/api\/(wiring|update|wifi|control)\b/.test(r.path))).toEqual([]);
    } catch (error) {
      const paths = /^\/api\/(?:status|firmware-info|owner\/capability|controller|stream\/(?:lease|frame|stop)|config|reboot|control|zones)$/;
      const order = card.requests.slice(firstRequest).filter(r => paths.test(r.path))
        .map(r => `+${r.at - pickedAt}ms ${r.path}`);
      await test.info().attach('Plasma preview and save order', {
        contentType: 'text/plain', body: order.join('\n') || 'No matching requests',
      });
      throw error;
    }
  });
}

test('playing locked By GPIO after saving TEST opens the existing comp without making a third', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, menu } = await openSeparateDraft(page, true);
  const heads = page.locator('[data-testid^="comp-head-"]');
  const first = page.getByTestId('comp-head-c1');
  const second = page.getByTestId('comp-head-c2');
  await page.getByTestId('comp-add').click();
  await second.getByRole('textbox').fill('TEST');
  await page.keyboard.press('Enter');
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('forge');
  await page.getByTestId('pattern-tile-forge').click();
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'forge');
  await page.locator('header').getByTestId('pattern-install-on-card').click();
  await expect(page.getByTestId('installed-project-chip')).toHaveText('On the card · Installed project', { timeout: 45_000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(menu).toHaveAttribute('data-state', 'free', { timeout: 20_000 });
  await expect(heads).toHaveCount(2);
  await expect(first).toHaveAttribute('data-locked', 'true');
  await expect(second).toHaveAttribute('data-playing', 'true');
  await expect(second).toContainText('TEST');
  // Replay is a new choice, eligible for its own save later. Use the
  // production interval so a slow assertion cannot race a 900 ms save.
  await page.evaluate(() => { delete (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__; });
  await page.getByTestId('comp-name-c1').click();
  await expect(first).toHaveAttribute('data-playing', 'true');
  await expect(first).toHaveAttribute('data-locked', 'true');
  await expect(heads).toHaveCount(2);
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'plasma');
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'forge');
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
});

test('quiet save reports from the saved composition press in All comps and the bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, menu } = await openSeparateDraft(page, true);
  const chip = page.getByTestId('installed-project-chip');
  const configs = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  await page.getByTestId('comp-add').click();
  await page.getByTestId('comp-head-c2').getByRole('textbox').fill('TEST');
  await page.keyboard.press('Enter');
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('forge');
  await page.getByTestId('pattern-tile-forge').click();
  await expect(page.getByTestId('comp-cell-c2-whole')).toHaveAttribute('data-swatch-id', 'forge');
  await page.locator('header').getByTestId('pattern-install-on-card').click();
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 45_000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(menu).toHaveAttribute('data-state', 'free', { timeout: 20_000 });
  await expect(chip).toHaveText('On the card · Installed project');
  await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 2200; });
  const check = page.getByRole('dialog', { name: 'Recent check' });
  for (const [index, column] of ['c1', 'c2'].entries()) {
    await page.getByTestId('comps-view-all').click();
    const before = card.frames.length;
    const oldBoot = card.state.bootId;
    if (!index) await page.getByRole('button', { name: /Preview the comp By GPIO/ }).click();
    else await page.getByTestId('comp-name-c2').click();
    await expect(page.getByTestId('comp-head-' + column)).toHaveAttribute('data-playing', 'true');
    await expect.poll(() => card.frames.length).toBeGreaterThan(before);
    await expect.poll(() => configs().length, { timeout: 25_000 }).toBe(index + 2);
    await expect(chip).toHaveText('On the card · Installed project', { timeout: 30_000 });
    expect(card.state.bootId).not.toBe(oldBoot);
    await page.getByRole('button', { name: 'Card tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Recent check' }).click();
    await expect(check.getByTestId('save-timing')).toContainText('Selection to verification');
    await expect(check.getByTestId('save-timing')).toContainText('Wait before save');
    await expect(check.getByTestId('save-timing')).toContainText('Composition');
    await expect(check.getByTestId('save-timing')).not.toContainText(/Plasma|Forge|TEST/);
    const details = await check.getByRole('textbox', { name: 'Recent check details' }).inputValue();
    expect(details.match(/composition · start/g)).toHaveLength(index + 1);
    expect(details.match(/composition · ok/g)).toHaveLength(index + 1);
    await page.keyboard.press('Escape');
    await expect(check).toHaveCount(0);
    expect(configs()).toHaveLength(index + 2);
  }
});

test('switching comps during a quiet wiring check saves only the latest choice after its own quiet interval', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, menu, status } = await openSeparateDraft(page, true);
  const save = page.locator('header').getByTestId('pattern-install-on-card');
  const chip = page.getByTestId('installed-project-chip');
  const configs = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  const choose = async (column: string, id: string) => {
    const cell = page.getByTestId(`comp-cell-${column}-whole`);
    await cell.click();
    await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(id);
    const pressed = Date.now();
    await page.getByTestId('pattern-tile-' + id).click();
    await expect(cell).toHaveAttribute('data-swatch-id', id);
    return pressed;
  };

  // Install both comps together, then let Studio verify the returning card itself.
  await page.getByTestId('comp-add').click();
  await page.keyboard.press('Escape');
  // Plus locks the original. Unlock it so an edit switches to c1 instead of copying it into c3.
  await page.getByTestId('comp-lock-c1').click();
  await choose('c2', 'ripple');
  await expect(status).toHaveAttribute('data-follow', 'follows');
  await save.click();
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 45_000 });
  await expect(save).not.toContainText('Saving layout', { timeout: 15_000 });
  expect(configs()).toHaveLength(1);
  const bootId = card.state.bootId;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(menu).toHaveAttribute('data-state', 'free', { timeout: 20_000 });
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 15_000 });
  const quietMs = 6_000;
  await page.evaluate(ms => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = ms; }, quietMs);
  await choose('c2', 'aurora');
  await expect(status).toHaveAttribute('data-follow', 'follows');
  await expect(chip).toHaveText('Save pending');

  // Only the read is in flight. The second edit must land before any config leaves Studio.
  const start = card.requests.length;
  const checks = () => card.requests.slice(start).filter(r => r.method === 'GET' && r.path === '/api/wiring/status');
  const release = card.holdNextReply('/api/wiring/status');
  let pickedAt: number;
  try {
    await expect.poll(() => checks().length, { timeout: 18_000 }).toBe(1);
    await expect(save).toHaveAttribute('aria-busy', 'true');
    pickedAt = await choose('c1', 'ocean');
    expect(checks()).toHaveLength(1);
    expect(configs()).toHaveLength(1);
  } finally {
    release();
  }
  await expect.poll(() => configs().length, { timeout: 20_000 }).toBe(2);
  const write = configs()[1];
  expect((write.body as any).zones.map((zone: any) => zone.patternId)).toEqual(['ocean']);
  expect(write.at - pickedAt).toBeGreaterThanOrEqual(quietMs);
  expect(write.exact).toEqual({ cardId: MATRIX_CARD_ID, bootId });
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 45_000 });
  const startup = card.state.installedLooks?.find(look => look.id === card.state.installedStartupPatternId);
  expect(startup).toMatchObject({ mode: 'combo', zones: [{ patternId: 'ocean' }] });
  expect(card.state.installedZones).toMatchObject([{ patternId: 'ocean', ranges: [{ start: 0, count: 12 }] }]);
  expect(configs()).toHaveLength(2);
});

test('a separate comp says Live preview only and keeps the draft when the installed look returns', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, status, menu } = await openSeparateDraft(page);
  const cell = page.getByTestId('comp-cell-c1-whole');
  const save = page.locator('header').getByTestId('pattern-install-on-card');
  const posts = () => card.requests.filter(r => r.method === 'POST');
  const persistent = () => posts().filter(r => /^\/api\/(?:exact\/v1\/)?(config|projects|wiring|update|wifi|reboot)\b/.test(r.path));
  await cell.click();
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('Ripple');
  await page.getByTestId('pattern-tile-ripple').click();
  await expect(cell).toHaveAttribute('data-swatch-id', 'ripple');
  await expect.poll(() => card.frames.length, { timeout: 9_000 }).toBeGreaterThan(3);
  await expect(status).toHaveAttribute('data-follow', 'follows');
  await expect(status.getByText('Live preview only', { exact: true })).toBeVisible();
  await expect(status.getByText('Draft won’t save automatically')).toBeVisible();
  await expect(save).toBeEnabled();
  const streaming = card.frames.length;
  await page.waitForTimeout(2_000); // Past two quiet periods with the same live edit.
  expect(card.frames.length).toBeGreaterThan(streaming);
  expect(persistent()).toEqual([]);
  expect(posts().filter(r => r.path === '/api/control')).toEqual([]);

  // Playing an installed pattern must leave the editable comp in Studio.
  const before = card.state.currentId;
  await openCardFromBar(page);
  await page.getByRole('button', { name: 'Next pattern' }).click();
  await expect.poll(() => card.state.currentId).not.toBe(before);
  await page.getByRole('button', { name: 'Close card controls' }).click();
  await expect(status).not.toHaveAttribute('data-follow', 'follows');
  await expect(cell).toHaveAttribute('data-swatch-id', 'ripple');
  await expect.poll(() => page.evaluate(() => JSON.stringify(
    JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.groupings || {},
  ).includes('ripple'))).toBe(true);
  const released = card.frames.length;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(menu).toHaveAttribute('data-state', 'free', { timeout: 20_000 });
  await expect(cell).toHaveAttribute('data-swatch-id', 'ripple');
  await expect(status).toHaveAttribute('data-follow', 'viewing');
  expect(card.frames.length).toBe(released);
  expect(persistent()).toEqual([]);
  expect(posts().filter(r => r.path === '/api/control')).toHaveLength(1);
});

test('one late acceptance on a moving 12-light preview does not strand the next picture', async ({ page }) => {
  const { card, status } = await openSeparateDraft(page, true, true, undefined, true);
  await page.getByTestId('pattern-tile-aurora').click();
  await expect(status).toHaveAttribute('data-follow', 'follows', { timeout: 9000 });
  await expect.poll(() => card.frames.length, { timeout: 6000 }).toBeGreaterThan(14);
  expect(card.frames.at(-1)).toHaveLength(12);
  const leases = card.httpLeaseLog.length;
  expect(leases).toBeGreaterThan(0);
  const before = card.frames.length;
  const frames: Array<{ at: number; sequence: number; leaseId: string; rgbBase64: string }> = [];
  let release!: () => void;
  const lost = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/stream/frame', async route => {
    if (route.request().method() !== 'POST' || frames.length >= 3) return route.fallback();
    const frame = route.request().postDataJSON();
    frames.push({ ...frame, at: Date.now() });
    if (frames.length === 1) {
      // Hold the first reply from dispatch. Adding 320 ms before the normal
      // 120 ms write can cross 500 ms under load and exercise the slow-link rule.
      setTimeout(card.holdNextReply('/api/stream/frame'), 320);
    }
    if (frames.length === 2) {
      await lost;
      return route.abort('timedout');
    }
    return route.fallback();
  });
  try {
    await expect.poll(() => frames.length, { timeout: 6000 }).toBe(3);
    const [late, held, fresh] = frames;
    expect(held.at - late.at).toBeGreaterThanOrEqual(300);
    expect(held.rgbBase64).toHaveLength(48);
    expect(fresh.rgbBase64).toHaveLength(48);
    expect(held.leaseId).toBe(late.leaseId);
    expect(held.sequence).toBe(late.sequence + 1);
    expect(fresh.sequence).toBe(held.sequence);
    expect(fresh.leaseId).toBe(held.leaseId);
    expect(fresh.rgbBase64).not.toBe(held.rgbBase64);
    expect(fresh.at - held.at).toBeLessThan(1500);
  } finally { release(); }
  await expect.poll(() => card.frames.length).toBeGreaterThan(before + 2);
  expect(card.httpLeaseLog).toHaveLength(leases);
  await expect(status).toHaveAttribute('data-follow', 'follows');
  expect(card.requests.filter(r => r.method === 'POST' && /^\/api\/(?:exact\/v1\/)?(config|projects|wiring|control|update|wifi|reboot)\b/.test(r.path))).toEqual([]);
});

test('a resumed 12-light Plasma comp keeps its grant through one 800ms renderer delay', async ({ page }) => {
  const { card, status, menu } = await openSeparateDraft(page);
  await page.getByTestId('pattern-tile-plasma').click();
  await expect.poll(() => card.frames.length, { timeout: 9_000 }).toBeGreaterThan(3);
  await expect(status).toHaveAttribute('data-follow', 'follows');
  const generation = () => page.evaluate(id => JSON.parse(localStorage.getItem('lw_card_controller_v1:' + id) || '{}').generation, MATRIX_CARD_ID);
  const grant = await generation();
  expect(grant).toBeGreaterThan(0);
  const baseline = card.requests.length;
  await page.evaluate(() => { (window as any).__waitOnce = true; });
  await expect.poll(() => card.requests.slice(baseline).some(r => r.path === '/api/stream/stop')).toBe(true);
  const paused = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 8_000 }).toBeGreaterThan(paused + 3);
  const after = () => card.frames.at(-1);
  await expect.poll(after).not.toEqual(after());
  await expect(status).toHaveAttribute('data-follow', 'follows');
  await expect(menu).toHaveAttribute('data-state', 'owned');
  expect(await generation()).toBe(grant);
  expect(card.requests.filter(r => r.method === 'POST' && /^\/api\/(config|projects|wiring|control|update|wifi|reboot)\b/.test(r.path))).toEqual([]);
});

for (const phase of ['picture', 'release'] as const) test('a quiet save must yield when a second editor takes over during ' + phase, async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, status, menu } = await openSeparateDraft(page, true, true);
  const cell = page.getByTestId('comp-cell-c1-whole');
  const chip = page.getByTestId('installed-project-chip');
  await cell.click();
  await page.getByTestId('pattern-tile-ripple').click();
  await expect(status).toContainText('Live preview only');
  await page.locator('header').getByTestId('pattern-install-on-card').click();
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 45_000 });
  await expect.poll(() => card.state.projectStore?.head, { timeout: 12_000 }).toBeTruthy();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 18_000 });
  await expect(cell).toHaveAttribute('data-swatch-id', 'ripple');
  const boot = card.state.bootId, head = card.state.projectStore!.head;
  await cell.click();
  await page.getByTestId('pattern-tile-ocean').click();
  await expect(chip).toHaveText('Save pending');
  await expect(status).toHaveAttribute('data-follow', 'follows');
  const handoff = () => {
    const lease = card.httpLeaseLog.at(-1)!;
    expect(lease.windowId).toBeTruthy();
    expect(lease.screen).toBe('pattern');
    // Even two windows with matching labels have different leases.
    card.takeLeaseAs(String(lease.windowId), String(lease.screen));
  };
  if (phase === 'picture') {
    const count = card.frames.length;
    const release = card.holdNextReply('/api/stream/frame');
    try {
      await expect.poll(() => card.frames.length).toBeGreaterThan(count);
      handoff();
      // The old receipt crosses the 900 ms test deadline inside the 1.5 s stall grace.
      await page.waitForTimeout(1050);
    } finally {
      release();
    }
  } else {
    // A final accepted frame cannot overrule a subsequent explicit refusal.
    const releasing = (url: URL) => url.hostname === MATRIX_HOST && url.pathname.endsWith('/stream/stop');
    await page.route(releasing, async route => {
      if (route.request().method() === 'POST') handoff();
      await route.fallback();
    });
    const refusal = await page.waitForResponse(r => releasing(new URL(r.url())) && r.request().method() === 'POST');
    expect(refusal.status()).toBe(409);
    expect(await refusal.json()).toMatchObject({ error: 'stream lease binding changed' });
  }
  const configs = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  await expect.poll(async () => configs().length > 1 || await menu.getAttribute('data-state') === 'view').toBe(true);
  expect(configs()).toHaveLength(1);
  await expect(menu).toHaveAttribute('data-state', 'view');
  expect(card.state.bootId).toBe(boot);
  expect(card.state.projectStore?.head).toBe(head);
  await expect(cell).toHaveAttribute('data-swatch-id', 'ocean');
});

test('a changed physical output explains a blocked quiet save without writing or opening a setup screen', async ({ page }, info) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, status } = await openSeparateDraft(page, true, true);
  const cell = page.getByTestId('comp-cell-c1-whole');
  const save = page.locator('header').getByTestId('pattern-install-on-card');
  const chip = page.getByTestId('installed-project-chip');
  const message = page.getByTestId('pattern-card-status');
  const writes = () => card.requests.filter(r => r.method === 'POST' && /^\/api\/(config|wiring|projects|update|wifi|reboot)\b/.test(r.path));
  await cell.click();
  await page.getByTestId('pattern-tile-ripple').click();
  await expect(status).toContainText('Live preview only');
  await save.click();
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 45_000 });
  await expect.poll(() => card.state.projectStore?.head, { timeout: 12_000 }).toBeTruthy();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(chip).toHaveText('On the card · Installed project', { timeout: 18_000 });
  await expect(cell).toHaveAttribute('data-swatch-id', 'ripple');
  const before = writes().length, previousBoot = card.state.bootId, previousHead = card.state.projectStore!.head;
  await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 3500; });
  await cell.click();
  await page.getByTestId('pattern-tile-ocean').click();
  await expect(chip).toHaveText('Save pending');
  // Model another operator changing the pin. This edit cannot authorize a rewire.
  expect(card.state.explicitOutputs![0].pin).toBe(16);
  card.state.explicitOutputs![0].pin = 18;
  card.state.pin = 18;
  const decisions = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}')
    .recent?.filter((x: any) => x.kind === 'save' && x.step === 'blocked' && x.saveReason === 'wiring-check')?.length || 0);
  await expect.poll(decisions, {timeout: 17_000}).toBeGreaterThan(0);
  await page.screenshot({path: info.outputPath('wiring-reason.png')});
  expect(writes()).toHaveLength(before);
  expect(card.state.bootId).toBe(previousBoot);
  expect(card.state.projectStore?.head).toBe(previousHead);
  await expect(cell).toHaveAttribute('data-swatch-id', 'ocean');
  await expect(page).toHaveURL(/#screen=pattern/);
  await expect(message).toContainText(/wiring|light test/i, { timeout: 2_500 });
  await expect(message).toBeVisible();
});

test('a restarted first Patterns save stays busy through the offline copy', async ({ page }, info) => {
  await page.setViewportSize({ width: 1340, height: 890 });
  const { card, status } = await openSeparateDraft(page, true, true);
  const header = page.locator('header').getByTestId('pattern-install-on-card');
  const chip = page.getByTestId('installed-project-chip');
  const initialBoot = card.state.bootId;
  const posts = (path: string) => card.requests.filter(r => r.method === 'POST' && r.path === path);
  await page.getByTestId('comp-cell-c1-whole').click();
  await page.getByTestId('pattern-tile-ripple').click();
  await expect(status).toContainText('Live preview only');
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  const release = card.holdNextReply('/api/projects/preflight');
  try {
    await header.click();
    await expect.poll(() => posts('/api/config').length).toBe(1);
    await expect.poll(() => posts('/api/projects/preflight').length, { timeout: 45_000 }).toBe(1);
    expect(card.state.bootId).not.toBe(initialBoot);
    expect(card.state.projectStore).toBeNull();
    expect(posts('/api/projects/commit')).toHaveLength(0);
    await expect(chip).toHaveText('Saving changes…', { timeout: 1_000 });
    await page.screenshot({ path: info.outputPath('waiting-for-backup.png') });
    await expect(header).toHaveAttribute('data-save-state', 'saving', { timeout: 1_000 });
    await expect(header).toBeDisabled({ timeout: 1_000 });
  } finally { release(); }
  await expect.poll(() => card.state.projectStore?.head, { timeout: 18_000 }).toBeTruthy();
  await expect(header).toHaveAttribute('data-save-state', 'on-card');
  expect(posts('/api/config')).toHaveLength(1);
  expect(posts('/api/projects/commit')).toHaveLength(1);
  expect(posts('/api/projects/commit')[0].exact).toEqual({ cardId: MATRIX_CARD_ID, bootId: card.state.bootId });
});
