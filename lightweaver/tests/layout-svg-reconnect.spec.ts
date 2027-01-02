import { expect, test, type Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { REMEMBER_CARD } from './harness/cardHomeSetup';
import { MATRIX_CARD_ID, MATRIX_PROJECT_ID, cardState } from './harness/cardStates';
import { LibraryFixture, portable } from './harness/libraryFixture';
import { useOwnerLayout } from './harness/ownerLayout';
import { projectSkeletonFromCardStatus } from '../src/lib/discoveryCommit.js';
import { cardProjectConfig, cardProjectFingerprint } from '../src/lib/cardProjectResolver.js';
import { layoutBackupFromProject } from '../src/lib/cardLayoutBackup.js';
import { createProjectPreviewStrip } from '../src/lib/previewVisuals.js';
import { canonicalProjectJson, createProjectEnvelope } from '../src/lib/projectRepository.js';
import { migrateProject } from '../src/lib/projectModel.js';

const paths = ['M 50 150 L 240 40', 'M 50 220 L 290 340', 'M 590 150 L 400 40'];
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><g id="Canopy">${paths.map(d => `<path d="${d}"/>`).join('')}</g></svg>`;
const file = (svg: string) => ({ name: 'Branch.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
const read = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));

async function openPartial(page: Page, options: {
  hold?: boolean, screen?: 'layout' | 'pattern' | 'card', placed?: 'exact' | 'moved', quietSave?: boolean,
} = {}) {
  await useOwnerLayout(page);
  const spec = cardState('installed-match');
  const partial = portable('Matrix piece', MATRIX_PROJECT_ID);
  const skeleton = projectSkeletonFromCardStatus({
    cardId: MATRIX_CARD_ID, projectId: partial.id, outputReady: true, knownGoodProject: true,
    outputs: [{ id: 'out1', pin: 16, pixels: 44, segments: [
      { id: 'run-strip-1', count: 27, direction: 'forward' },
      { id: 'run-strip-2', count: 17, direction: 'reverse' },
    ] }],
  });
  const { strips, patchBoard, wiring } = skeleton;
  partial.origin = skeleton.origin;
  partial.cardBinding = { cardId: MATRIX_CARD_ID, projectRevision: spec.projectRevision, at: 100 };
  Object.assign(partial.layout, { starterPending: false, strips, wiring, patchBoard, svgText: '', layers: [],
    stripCountOverrides: {}, stripDensities: {}, sectionFamilies: [] });
  const source = structuredClone(partial);
  source.cardBinding = { ...partial.cardBinding, projectRevision: spec.projectRevision - 2, at: 50 };
  source.layout.svgText = drawing;
  // The drawing was calibrated in Layout. Its SVG has no physical-unit attributes.
  source.layout.pxPerMm = 2.5;
  const placed = (strip: any, index: number) => {
    const [x, y, endX, endY] = paths[index].match(/\d+/g)!.map(Number);
    const pixels = Array.from({ length: strip.pixelCount }, (_, i) => ({
      index: i, x: x + (endX - x) * i / (strip.pixelCount - 1), y: y + (endY - y) * i / (strip.pixelCount - 1),
    }));
    return { ...strip, pathData: paths[index], pixels, svgLength: Math.hypot(x - endX, y - endY),
      calibratedFromArtwork: true, reversed: false };
  };
  source.layout.strips = source.layout.strips.map(placed);
  source.layout.strips.push({ ...placed(strips[0], 2), id: 'strip-3', twinOf: strips[0].id });
  if (options.placed) {
    const subPaths = paths.map((pathData, index) => ({ pathId: 'Canopy-p' + index, pathData }));
    source.layout.layers = [{ layerId: 'Canopy', name: 'Canopy', pathData: paths.join(' '), subPaths }];
    source.layout.layerOrder = [{ type: 'layer', id: 'Canopy' }];
    source.layout.strips.forEach((strip: any, i: number) => {
      strip.sourceLayerId = 'Canopy';
      strip.sourcePathId = subPaths[i].pathId;
    });
    partial.layout.strips = structuredClone(source.layout.strips);
    if (options.placed === 'moved') partial.layout.strips[1].pixels[0].x += 15;
  }
  source.layout.wiring.outputs.push({ id: 'spare', pin: 21, name: 'Unused', runIds: [] });
  source.devices.standaloneController.led.brightnessLimit = 0.29;
  source.devices.standaloneController.defaultLook.patternId = 'fire';
  const library = new LibraryFixture('owner');
  const saved = library.seed(source.name, { revisions: [source] });
  if (options.hold) library.holdRead(saved.id);
  const initial = structuredClone(saved.document);
  const current = migrateProject(partial);
  const config = cardProjectConfig(current);
  if (options.quietSave) Object.assign(spec, {
    firmwareVersion: '1.9.1', buildNumber: 3500, ownerNoTouch: true, exactWrites: true,
    patternBank: 4, lookZoneSets: true, studioStreamPriority: true, segmentsSaveDirectly: true,
    ledType: config.led.type, maxMilliamps: config.led.maxMilliamps,
  });
  const card = createCardSimulator({ ...spec, projectFingerprint: config.projectFingerprint,
    pixels: config.led.pixels, pin: config.led.outputs[0].pin }, { initialOutputs: config.led.outputs,
    ...(options.quietSave && { independentLayoutHead: true, resumeStartupOnSave: true,
      previewPlayback: { syncZones: false, zones: [] }, compiledPatternIds: ['aurora', 'plasma', 'fire', 'ocean'] }),
  });
  if (options.quietSave) {
    const old = createProjectEnvelope(layoutBackupFromProject(current), { source: { kind: 'browser' } });
    card.state.projectStore = { projectId: old.projectId, head: old.contentHash, text: canonicalProjectJson(old) };
    await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 2500; });
  }
  await library.install(page);
  await card.install(page);
  await page.addInitScript(REMEMBER_CARD, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  const installation = { cardId: card.state.cardId, projectRevision: spec.projectRevision,
    projectFingerprint: config.projectFingerprint, studioFingerprint: cardProjectFingerprint(current) };
  await page.addInitScript(({ project, installation }) => {
    if (window !== window.top || localStorage.getItem('lw_autosave_v3')) return;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({
      version: 2, dirty: false, persistedDestination: null, installation,
    }));
  }, { project: current, installation });
  await page.goto('/#screen=' + (options.screen || 'layout'), { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', MATRIX_CARD_ID, { timeout: 15_000 });
  return { library, saved, initial, card, before: current };
}

function noCardChange(card: ReturnType<typeof createCardSimulator>) {
  expect(card.frames.length).toBe(0);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path)).toEqual([]);
}

for (const width of [1440, 390]) test.describe('drawing fit at ' + width, () => {
  test.use({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
  test('late SVG recovery frames all measured paths at their saved scale', async ({ page }, info) => {
    const { card, library, initial, saved } = await openPartial(page, { hold: true });
    await library.delayedReadStarted;
    const first = page.locator('[data-strip-hit="strip-1"]').first();
    await expect(first).toBeAttached();
    await expect(first).not.toHaveAttribute('d', paths[0]);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    library.releaseRead();
    await expect(first).toHaveAttribute('d', paths[0]);
    await expect.poll(async () => (await read(page)).layout.svgText).toBe(drawing);
    await page.screenshot({ path: info.outputPath('late-artwork.png') });
    const measure = () => page.getByTestId('layout-stage').evaluate(stage => {
      const box = stage.getBoundingClientRect();
      const hits = [...stage.querySelectorAll('[data-strip-hit]')].map(p => p.getBoundingClientRect());
      const left = Math.min(...hits.map(r => r.left));
      const right = Math.max(...hits.map(r => r.right));
      const top = Math.min(...hits.map(r => r.top));
      const bottom = Math.max(...hits.map(r => r.bottom));
      return {
        inView: left >= box.left && right <= box.right && top >= box.top && bottom <= box.bottom,
        fraction: Math.max((right - left) / box.width, (bottom - top) / box.height),
      };
    });
    await expect.poll(measure).toMatchObject({ inView: true });
    await expect.poll(async () => (await measure()).fraction).toBeGreaterThan(0.53);
    expect((await read(page)).layout.pxPerMm).toBe(2.5);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(first).toHaveAttribute('d', paths[0]);
    await expect.poll(async () => (await measure()).fraction).toBeGreaterThan(0.53);
    expect((await read(page)).layout.pxPerMm).toBe(2.5);
    expect(saved.document).toEqual(initial);
    noCardChange(card);
  });
});

test('older installed copies that retained their placed SVG strips regain the drawing in place', async ({ page }) => {
  const { card, before, saved, initial } = await openPartial(page, { placed: 'exact' });
  await expect.poll(async () => (await read(page)).layout.svgText, { timeout: 12_000 }).toBe(drawing);
  const opened = await read(page);
  expect(opened.layout.strips).toEqual(before.layout.strips);
  expect(opened.layout.wiring).toEqual(before.layout.wiring);
  expect(opened.devices.standaloneController).toEqual(before.devices.standaloneController);
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  expect(saved.document).toEqual(initial);
  noCardChange(card);
});

test('a moved strip in an old card copy is never reset to an earlier placement', async ({ page }) => {
  const { card, before } = await openPartial(page, { placed: 'moved' });
  await page.getByTestId('room-switch').getByRole('button', { name: 'Card', exact: true }).click();
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Open library version');
  const opened = await read(page);
  expect(opened.layout.svgText).toBeFalsy();
  expect(opened.layout.strips).toEqual(before.layout.strips);
  noCardChange(card);
});

for (const screen of ['layout', 'pattern'] as const) test('automatic artwork on ' + screen + ' brings back the drawing and strips without replacing playback', async ({ page }, info) => {
  const { saved, initial, card, before, library } = await openPartial(page, { screen });
  await expect.poll(async () => (await read(page)).layout.svgText, { timeout: 12_000 }).toBe(drawing);
  const result = await read(page);
  expect(result.layout.strips.map((s: any) => s.pathData)).toEqual(paths);
  expect(result.layout.wiring).toEqual(before.layout.wiring);
  expect(result.layout.patchBoard).toEqual(before.layout.patchBoard);
  expect(result.cardBinding).toEqual(before.cardBinding);
  expect(result.devices.standaloneController).toEqual(before.devices.standaloneController);
  await expect(page.getByRole('button', { name: 'Restore SVG' })).toHaveCount(0);
  if (screen === 'pattern') await page.getByTestId('room-switch').getByRole('button', { name: 'Layout', exact: true }).click();
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  await page.screenshot({ path: info.outputPath('drawing-returned.png') });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', MATRIX_CARD_ID, { timeout: 15_000 });
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  expect((await read(page)).layout.svgText).toBe(drawing);
  expect(library.updateCount).toBe(0);
  expect(saved.document).toEqual(initial);
  expect(saved.revision).toBe(1);
  noCardChange(card);
});

test('one pattern edit automatically keeps the recovered SVG with the verified card layout', async ({ page }) => {
  const { card } = await openPartial(page, { screen: 'pattern', quietSave: true });
  const initial = card.state.projectStore!;
  expect(JSON.parse(initial.text).project.layout.svgText).toBeFalsy();
  await expect.poll(async () => (await read(page)).layout.svgText, { timeout: 12_000 }).toBe(drawing);
  const recovered = (await read(page)).layout;
  expect(recovered.strips.map((s: any) => s.pathData)).toEqual(paths);
  noCardChange(card);
  const bootId = card.state.bootId;
  const reads: string[] = [];
  page.on('response', async response => {
    if (response.ok() && new URL(response.url()).pathname === '/api/projects/read') {
      const reply = await response.json().catch(() => null);
      if (reply?.project?.layout?.svgText === drawing) reads.push(reply.contentHash);
    }
  });
  await page.getByTestId('comp-cell-c1-whole').click();
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.getByTestId('pattern-tile-ocean').click();
  await expect(page.getByTestId('installed-project-chip')).toHaveText('Save pending');
  await expect(page.locator('header').getByTestId('pattern-install-on-card'))
    .toHaveAttribute('data-save-state', 'on-card', { timeout: 28_000 });
  await expect.poll(() => card.state.projectStore?.head).not.toBe(initial.head);
  const stored = card.state.projectStore!;
  await expect.poll(() => reads).toContain(stored.head);
  const { project } = JSON.parse(stored.text);
  expect(project.layout.svgText).toBe(drawing);
  for (const field of ['layers', 'layerOrder', 'wiring', 'pxPerMm', 'viewBox']) {
    expect(project.layout[field], field).toEqual(recovered[field]);
  }
  expect(project.layout.strips.map((s: any) => s.pixels)).toEqual(recovered.strips.map((s: any) => s.pixels));
  // Saving both outlines is insufficient if the parallel strip loses its source or plays backwards.
  expect(project.layout.strips[2]).toMatchObject({ id: 'strip-3', twinOf: 'strip-1' });
  const preview = createProjectPreviewStrip(project.layout);
  expect(preview.pts).toHaveLength(44);
  expect(preview.twins.map(({ of }) => preview.order[of])).toEqual(
    Array.from({ length: 27 }, (_, i) => 'strip-1:' + i),
  );
  const groups = project.layout.groupings;
  expect(groups.groupings.find((g: any) => g.id === groups.activeId).whole.look.swatchId).toBe('ocean');
  const sends = card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/projects/commit'].includes(r.path));
  expect(sends.map(r => r.path)).toEqual(['/api/config', '/api/projects/commit']);
  expect(sends[0].exact).toEqual({ cardId: MATRIX_CARD_ID, bootId });
});

test('a late drawing read cannot change the layout after the user takes control', async ({ page }) => {
  const { card, library, saved } = await openPartial(page, { hold: true });
  const control = page.getByTestId('controller-menu');
  const before = await read(page);
  const readResult = page.waitForResponse(r => new URL(r.url()).pathname === '/api/library/projects/' + saved.id);
  try {
    await library.delayedReadStarted;
    await control.click();
    await page.getByTestId('controller-claim').click();
    await expect(control).toHaveAttribute('data-state', 'owned');
  } finally {
    library.releaseRead();
  }
  await (await readResult).finished();
  // Allow the automatic recovery and the debounced browser copy to settle.
  await page.waitForTimeout(1_200);
  await expect(control).toHaveAttribute('data-state', 'owned');
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', /^M 80 100 L /);
  const after = await read(page);
  expect(after.layout).toEqual(before.layout);
  expect(after.devices).toEqual(before.devices);
  expect(library.updateCount).toBe(0);
  expect(card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/projects/commit'].includes(r.path))).toEqual([]);
});

test('a newer drawing during automatic recovery leaves the open card copy untouched', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { library, saved, card } = await openPartial(page, { hold: true });
  await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', /^M 80 100 L /);
  await expect(page.locator('button.la-import-svg:visible').first()).toBeInViewport();
  const before = await read(page);
  const readResult = page.waitForResponse(r => new URL(r.url()).pathname === '/api/library/projects/' + saved.id);
  try {
    await library.delayedReadStarted;
    saved.revision++;
  } finally {
    library.releaseRead();
  }
  await (await readResult).finished();
  await expect(page.locator('button.la-import-svg:visible').first()).toBeEnabled();
  await page.screenshot({ path: info.outputPath('partial-phone.png') });
  const after = await read(page);
  expect(after.layout).toEqual(before.layout);
  expect(after.devices).toEqual(before.devices);
  noCardChange(card);
});

for (const same of [true, false]) test(same
  ? 'Import SVG reconnects exact saved strip positions without replacing the card setup'
  : 'a different SVG keeps card strips waiting for manual placement', async ({ page }, info) => {
  const { saved, initial, card, library } = await openPartial(page, { hold: true });
  // Delay the background lookup. The owner's explicit import must take precedence.
  await library.delayedReadStarted;
  const before = await read(page);
  expect(card.frames.length, 'before file selection').toBe(0);
  const svg = same ? drawing : drawing.replace('240 40', '340 40');
  const importSvg = async () => {
    const event = page.waitForEvent('filechooser');
    await page.locator('button.la-import-svg:visible').first().click();
    await (await event).setFiles(file(svg));
  };
  await importSvg();
  await expect.poll(async () => (await read(page)).layout.svgText).toBe(svg);
  library.releaseRead();
  const expected = same ? paths : before.layout.strips.map((strip: any) => strip.pathData);
  await expect.poll(async () => (await read(page)).layout.strips.map((strip: any) => strip.pathData)).toEqual(expected);
  const after = await read(page);
  expect(after.layout.wiring).toEqual(before.layout.wiring);
  expect(after.layout.patchBoard).toEqual(before.layout.patchBoard);
  expect(after.devices.standaloneController).toEqual(before.devices.standaloneController);
  expect(after.layout.strips[1].reversed).toBe(true);
  if (same) {
    expect(after.layout.pxPerMm).toBe(2.5);
    expect(after.layout.strips[2].twinOf).toBe('strip-1');
    await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
    await page.screenshot({ path: info.outputPath('reconnected.png') });
    await importSvg();
    await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', paths[0]);
  }
  noCardChange(card);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await read(page)).layout.svgText).toBe(before.layout.svgText);
  const undo = await read(page);
  expect(undo.layout.strips).toEqual(before.layout.strips);
  expect(undo.layout.wiring).toEqual(before.layout.wiring);
  expect(saved.document).toEqual(initial);
  expect(saved.revision).toBe(1);
  // A real Undo is an explicit editor action and may start live preview.
  // It must never install a change just to remove the drawing again.
  expect(card.requests.filter(r => r.method === 'POST' && /config|projects|activate|install|reboot|update/.test(r.path))).toEqual([]);
});
