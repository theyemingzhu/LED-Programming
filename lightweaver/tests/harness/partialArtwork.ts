import { expect, type Page } from '@playwright/test';
import { createCardSimulator } from './cardSimulator';
import { REMEMBER_CARD } from './cardHomeSetup';
import { MATRIX_CARD_ID, MATRIX_PROJECT_ID, cardState } from './cardStates';
import { LibraryFixture, portable } from './libraryFixture';
import { useOwnerLayout } from './ownerLayout';
import { projectSkeletonFromCardStatus } from '../../src/lib/discoveryCommit.js';
import { cardProjectConfig, cardProjectFingerprint } from '../../src/lib/cardProjectResolver.js';
import { layoutBackupFromProject } from '../../src/lib/cardLayoutBackup.js';
import { canonicalProjectJson, createProjectEnvelope } from '../../src/lib/projectRepository.js';
import { migrateProject } from '../../src/lib/projectModel.js';

// Legacy card with straight placeholders and an older, exactly matching
// library drawing. The third path shares the first strip's addresses.
export const paths = ['M 50 150 L 240 40', 'M 50 220 L 290 340', 'M 590 150 L 400 40'];
export const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><g id="Canopy">${paths.map(d => `<path d="${d}"/>`).join('')}</g></svg>`;
export const readBrowserProject = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));

export async function openPartialArtwork(page: Page, options: {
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

export function expectNoCardChange(card: ReturnType<typeof createCardSimulator>) {
  expect(card.frames.length).toBe(0);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path)).toEqual([]);
}
