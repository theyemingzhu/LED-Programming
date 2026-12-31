import assert from 'node:assert/strict';
import test from 'node:test';
import { CARD_HARDWARE_CAPABILITIES } from './cardRuntimeContract.js';
import { compileWiring } from './wiringCompiler.js';
import { prepareCardDeployment } from './cardDeployment.js';
import { normalizePatchBoard } from './patchBoard.js';
import { layoutInstallController } from './installController.js';
import { cardSaveProject, cardSaveProjectFromSnapshot } from './cardSaveProject.js';
import { saveProjectToBlankCard } from './blankCardSave.js';
import { cardSaveHoldsUpdate } from './keepOnPiece.js';
import { hasStudioHardwareOperation } from './studioHardwareOperation.js';
import { getSharedCardLink, reportCardStatusEnvelope } from './cardLink.js';
import { revokeActiveCardTransportAuthority } from './cardTransport.js';
import { createDefaultProject } from './projectModel.js';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { createProjectLifecycle, lifecycleForRestoredProject, lifecycleRecordFromState, markInstalled, reverifyInstallation } from './projectLifecycle.js';

const strips = ['Ring 1', 'Ring 2', 'Ring 3'].map((name, index) => ({
  id: `strip-${index + 1}`, name, pixelCount: 10, pixels: Array.from({ length: 10 }, (_, i) => ({ x: i, y: index })),
}));
const run = id => ({ id, type: 'strip', source: { stripId: id, from: 0, to: 9 }, directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null });
const wiring = {
  version: 1, locked: false, verified: false,
  outputs: [{ id: 'o1', name: 'One', pin: 18, runIds: ['strip-1', 'strip-2'] }, { id: 'o2', name: 'Two', pin: 17, runIds: ['strip-3'] }],
  runs: strips.map(strip => run(strip.id)),
};
const compiledWiring = compileWiring({ wiring, strips, capabilities: CARD_HARDWARE_CAPABILITIES });
const patchBoard = { version: 1, dataWireCount: 2 };
const symSettings = { speed: 0.7 };
const palette = ['#ff0000', '#00ff00'];
const standaloneController = { defaultLook: { patternId: 'aurora' }, looks: [] };

const snapshot = {
  id: 'ring-piece',
  name: 'Ring piece',
  layout: { strips, patchBoard, wiring },
  pattern: { palette, symSettings, sidesMirrored: true },
  devices: { standaloneController },
};

test('the footer save and Layout save build the same config for the same project', () => {
  assert.equal(compiledWiring.ok, true);
  // What Layout does: CardInstallAction prepares the board and the controller,
  // CardPushControl assembles the project from its props.
  const layout = prepareCardDeployment(cardSaveProject({
    projectId: 'ring-piece',
    projectName: 'Ring piece',
    projectRevision: 4,
    strips,
    patchBoard: normalizePatchBoard(patchBoard, strips),
    wiring,
    compiledWiring,
    symSettings,
    standaloneController: layoutInstallController(standaloneController, compiledWiring.outputs),
    palette,
  }), { cardId: 'lw-aabbccddeeff' });
  const footer = prepareCardDeployment(cardSaveProjectFromSnapshot(snapshot, { compiledWiring, projectRevision: 4 }), { cardId: 'lw-aabbccddeeff' });
  assert.deepEqual(footer.config, layout.config);
  assert.equal(footer.fingerprint, layout.fingerprint);
  // The compiled wiring is what carries the sections: the footer used to leave it out.
  assert.ok(footer.config.zones.length >= 2);
});

test('the footer input carries compiled wiring, tuning and palette', () => {
  const project = cardSaveProjectFromSnapshot(snapshot, { compiledWiring, projectRevision: 4, projectFingerprint: 'abc' });
  assert.equal(project.compiledWiring, compiledWiring);
  assert.deepEqual(project.symSettings, symSettings);
  assert.deepEqual(project.palette, palette);
  assert.equal(project.projectFingerprint, 'abc');
  assert.equal(project.standaloneController.outputs.length, compiledWiring.outputs.length);
});

test('a first-save readback keeps the Studio playlist separate from the card startup order', async t => {
  const cardId = 'lw-aabbccddeeff';
  const original = {
    ...standaloneController,
    looks: ['fire', 'aurora'].map(patternId => ({ id: 'saved-' + patternId, label: patternId, defaultLook: { patternId }, sectionLooks: {} })),
    playlist: ['fire', 'aurora'].map(id => ({ id: 'combo-' + id, type: 'combo', lookId: 'saved-' + id, enabled: true })),
  };
  const source = { ...snapshot, devices: { standaloneController: original } };
  const studioFingerprint = cardProjectFingerprint(source);
  const controller = layoutInstallController(original, compiledWiring.outputs);
  const board = normalizePatchBoard(patchBoard, strips);
  const { config } = prepareCardDeployment({
    projectId: source.id, projectName: source.name, projectRevision: 0, strips, patchBoard: board, wiring, compiledWiring,
    standaloneController: controller,
  }, { cardId });
  assert.equal(config.startupPatternId, 'aurora');
  assert.notEqual(config.projectFingerprint, studioFingerprint);
  assert.equal(original.playlist[0].lookId, 'saved-fire');
  const status = {
    app: 'Lightweaver', cardId, firmwareVersion: '1.0.0', buildId: 'a'.repeat(40), bootId: 'boot-a',
    projectId: source.id, projectRevision: 0, projectFingerprint: config.projectFingerprint,
    commandReady: true, outputReady: true, playbackReady: true, knownGoodProject: true, runtimePhase: 'ready',
  };
  const previous = globalThis.window;
  globalThis.window = Object.assign(new EventTarget(), { localStorage: {
    getItem: key => key === 'lw_card_identity_v1' ? JSON.stringify({ version: 1, id: cardId }) : null,
  } });
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window; });
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    methods.push(init.method);
    // This editor change happened after preparation. It must not be
    // recorded as the version which earned the card's answer.
    source.devices = snapshot.devices;
    return Response.json(status);
  });
  const projectLifecycle = createProjectLifecycle();
  let installed;
  const verify = () => saveProjectToBlankCard({
    projectId: source.id, projectName: source.name, studioProject: source, strips, wiring, compiledWiring, controller, board,
    host: 'practice.invalid', transport: 'direct', projectLifecycle, verifyOnly: true,
    markProjectInstalled: receipt => { installed = markInstalled(projectLifecycle, receipt); },
  });
  const saved = await verify();
  assert.equal(saved.project.projectFingerprint, config.projectFingerprint);
  assert.equal(installed.installation.projectFingerprint, config.projectFingerprint);
  assert.equal(installed.installation.studioFingerprint, studioFingerprint);
  const restored = lifecycleForRestoredProject(lifecycleRecordFromState(installed));
  const evidence = { ...status, studioProjectId: source.id, studioProjectFingerprint: studioFingerprint };
  assert.equal(reverifyInstallation(restored, evidence).installation.verified, true);
  for (const change of [{ cardId: 'other' }, { projectRevision: 1 }, { studioProjectFingerprint: cardProjectFingerprint(source) }]) {
    assert.equal(reverifyInstallation(restored, { ...evidence, ...change }).installation.verified, false);
  }
  status.projectFingerprint = studioFingerprint;
  source.devices = { standaloneController: original };
  await assert.rejects(verify(), /could not confirm/);
  assert.deepEqual(methods, ['GET', 'GET', 'GET', 'GET']);
});

test('a first install publishes its confirmed status and saves one offline layout, a retry only reads', async t => {
  const host = 'lightweaver.local';
  const cardId = 'lw-aabbccddeeff';
  const bootId = 'first-boot';
  const storage = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: cardId })]]);
  const previous = globalThis.window;
  globalThis.window = Object.assign(new EventTarget(), { localStorage: {
    getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value),
  } });
  const link = getSharedCardLink();
  t.after(() => {
    revokeActiveCardTransportAuthority();
    link.destroy();
    if (previous) globalThis.window = previous; else delete globalThis.window;
  });
  const status = {
    app: 'Lightweaver', provisioningContractVersion: 1, cardId, bootId,
    firmwareVersion: '1.2.19', buildId: 'a'.repeat(40), capabilities: { ownerNoTouch: 1 },
    mode: 'factory-flash', runtimePhase: 'factory', knownGoodProject: false, commandReady: true,
    playbackReady: false, outputReady: false, projectHead: '', projectId: '', projectRevision: 0, projectFingerprint: '',
  };
  const writes = [];
  const chunks = [];
  let returnCopy;
  let layout;
  const source = { ...createDefaultProject(), ...structuredClone(snapshot) };
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const path = new URL(url).pathname;
    const body = init.body && JSON.parse(init.body);
    if (init.method === 'POST') writes.push(path);
    if (path === '/api/status' || path === '/api/firmware-info') return Response.json(status);
    if (path === '/api/config') {
      Object.assign(status, { mode: 'normal', runtimePhase: 'ready', knownGoodProject: true,
        outputReady: true, playbackReady: true, projectId: source.id,
        projectFingerprint: body.projectFingerprint, projectHead: body.projectFingerprint });
      source.name = 'A later edit';
    }
    if (path === '/api/owner/capability') return Response.json({ capability: 'owner', cardId, bootId });
    if (path === '/api/projects/list') return Response.json({ projects: [] });
    if (path === '/api/projects/chunk') chunks.push(Buffer.from(body.data, 'base64'));
    if (path === '/api/projects/commit') {
      layout = JSON.parse(Buffer.concat(chunks).toString());
      status.projectHead = layout.contentHash;
      return Response.json({ ok: true, head: status.projectHead });
    }
    if (path === '/api/projects/read') return new Promise(resolve => {
      returnCopy = () => resolve(Response.json(layout));
    });
    return Response.json({ ok: true });
  });
  reportCardStatusEnvelope({ host, status: { ...status } });
  assert.equal(link.getState().cardBlank, true);
  const options = {
    projectId: snapshot.id, projectName: snapshot.name, strips, wiring, compiledWiring, studioProject: source,
    controller: layoutInstallController(standaloneController, compiledWiring.outputs),
    board: normalizePatchBoard(patchBoard, strips), projectLifecycle: createProjectLifecycle(),
    markProjectInstalled: () => {}, host, transport: 'direct',
    session: { status: 'authenticated', username: 'worker', displayName: 'Worker' },
  };
  const saved = await saveProjectToBlankCard(options);
  assert.equal(saved.cardId, cardId);
  const onReturn = link.getState().cardBlank;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof returnCopy, 'function');
  assert.equal(hasStudioHardwareOperation(), false, 'playback has already been verified');
  const heldDuringReadback = cardSaveHoldsUpdate();
  returnCopy();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(heldDuringReadback, true, 'Studio must not reload while the offline copy is returning');
  assert.equal(cardSaveHoldsUpdate(), false);
  assert.equal(writes.filter(path => path === '/api/config').length, 1);
  assert.equal(writes.filter(path => path === '/api/projects/commit').length, 1);
  assert.equal(onReturn, false);
  assert.equal(layout.project.name, snapshot.name);
  assert.equal(layout.project.backup.kind, 'layout-only');
  assert.deepEqual(layout.project.backup.owner, { accountId: 'worker', name: 'Worker' });
  assert.equal(link.getState().readiness.projectHead, layout.contentHash);
  const count = writes.length;
  await saveProjectToBlankCard({ ...options, verifyOnly: true });
  await saveProjectToBlankCard({ ...options, resume: true });
  assert.equal(writes.length, count);
  assert.equal(cardSaveHoldsUpdate(), false);
});
