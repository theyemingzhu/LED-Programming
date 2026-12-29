// What a browser prepares for the daily check: the same config "Load version"
// writes, for the card as it described itself, and only what the website takes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeNightBuild, prepareForNight } from './nightBuild.js';
import { createDefaultProject } from './projectModel.js';
import { makeDefaultWiring } from './wiringModel.js';
import { normalizeOwnerSet } from './ownerSetShape.js';
import { configFor, evidenceKey, onlyLooksDiffer, readBuildBody, readCheckBody } from '../../functions/api/library/_shared/dailyCheck.js';

function square(lights) {
  const project = createDefaultProject();
  Object.assign(project, { id: 'square', name: 'Square' });
  const corners = [[0, 0], [900, 0], [900, 900], [0, 900], [0, 0]];
  const each = lights / 4;
  project.layout.strips = corners.slice(0, 4).map(([x, y], i) => {
    const [toX, toY] = corners[i + 1];
    const pixels = Array.from({ length: each }, (_, k) => ({ x: x + (toX - x) * k / each, y: y + (toY - y) * k / each }));
    return { id: `side-${i}`, name: `Side ${i}`, pixels, pts: pixels, pixelCount: each };
  });
  Object.assign(project.layout, { wiring: makeDefaultWiring(project.layout.strips), patchBoard: null, layerGroups: [], groupings: undefined });
  Object.assign(project.devices.standaloneController, {
    playlist: ['ocean', 'fire', 'heartwood'].map(id => ({ id, type: 'pattern', patternId: id, label: id, enabled: true, dwellSeconds: 30 })),
    defaultLook: { patternId: 'fire' },
  });
  return project;
}

const FULL = { patternBank: 4, soundMotion: 1, largeTables: 1, powerSavesDirectly: 1, directionSavesDirectly: 1, dailyCheck: 1 };

// The card's own report, with the wiring the project was saved with.
async function checkFor(project, { capabilities = FULL, outputs, documentId = project.id } = {}) {
  const info = {
    capabilities, limits: { pixels: 4096, configJsonBytes: 65536 }, ledType: 'WS2815', maxMilliamps: 1500, maxMilliampsSource: 'config',
    outputs: outputs || [{ id: 'out1', pin: 16, pixels: 1, segments: [] }], piece: { id: documentId }, projectRevision: 4, projectFingerprint: 'a'.repeat(64),
  };
  const read = readCheckBody({ v: 1, cardId: 'lw-0123456789ab', info, status: {}, staged: '', last: null });
  return { on: true, needsBuild: true, cardId: 'lw-0123456789ab', revision: 3, ownerSetVersion: 0, evidenceKey: await evidenceKey(read.evidence), evidence: read.evidence, facts: read.facts };
}

// First build without outputs known, then as the card that took that build reports.
async function settled(project, options = {}) {
  const probe = await makeNightBuild({ check: await checkFor(project, { ...options, outputs: [] }), project });
  assert.equal(probe.problem, undefined);
  return checkFor(project, { ...options, outputs: probe.config.led.outputs });
}

for (const lights of [400, 2000]) {
  test(`${lights} lights: the website takes what the browser made, with its table of positions`, async () => {
    const project = square(lights);
    const check = await settled(project);
    const made = await makeNightBuild({ check, project });
    const build = await readBuildBody(JSON.parse(JSON.stringify(made)));
    assert.equal(build.problem, null);
    assert.equal(build.documentId, 'square');
    assert.equal(build.wiring, check.facts.wiring);
    assert.equal(made.files.length, 1);
    assert.equal(made.files[0].sha256, made.config.shapeMap.sha);
    assert.equal(JSON.parse(build.files)[0].bytes, 32 + lights * 4);
    const sent = JSON.parse(configFor(build, { cardRevision: 4, ceiling: 1500 }));
    assert.equal(sent.projectRevision, 5);
    assert.equal(sent.led.maxMilliamps, 1500);
    assert.equal(sent.projectFingerprint, made.config.projectFingerprint);
    // The same thing prepared again is the same content, so nothing is fetched twice.
    assert.equal((await makeNightBuild({ check: { ...check, evidence: { ...check.evidence, projectRevision: 9 } }, project })).config.projectFingerprint, made.config.projectFingerprint);
  });
}

test('the looks an owner chose lie on top, and that is all they change', async () => {
  const project = square(400);
  const check = await settled(project);
  const maker = await readBuildBody(JSON.parse(JSON.stringify(await makeNightBuild({ check, project }))));
  const set = normalizeOwnerSet({ removed: ['fire'], added: [{ id: 'own-1', patternId: 'candle', name: 'Evening' }] });
  const made = await makeNightBuild({ check: { ...check, ownerSetVersion: 1 }, project, ownerSet: set });
  const mine = await readBuildBody(JSON.parse(JSON.stringify(made)));
  assert.notEqual(mine.fingerprint, maker.fingerprint);
  assert.equal(onlyLooksDiffer(maker, mine), true);
  assert.equal(onlyLooksDiffer(maker, { ...mine, config: JSON.stringify({ ...made.config, led: { ...made.config.led, brightnessLimit: 1.5 } }) }), false);
  assert.equal(onlyLooksDiffer(maker, { ...mine, config: JSON.stringify({ ...made.config, anything: true }) }), false);
  assert.equal(onlyLooksDiffer(null, mine), false);
});

test('what cannot go by itself is said in one word', async () => {
  const project = square(400);
  const check = await settled(project);
  const other = [{ ...check.evidence.outputs[0], pin: 21 }];
  assert.equal((await makeNightBuild({ check: await checkFor(project, { outputs: other }), project })).problem, 'wiring-changed');
  assert.equal((await makeNightBuild({ check: await checkFor(project, { outputs: check.evidence.outputs, documentId: 'someone-else' }), project })).problem, 'different-project');
  assert.equal((await makeNightBuild({ check, project: { id: 'square' } })).problem, 'invalid-project');
});

test('nothing is stored for a piece that needs nothing, or that changed meanwhile', async () => {
  const project = square(400);
  const check = await settled(project);
  const saved = [];
  const client = {
    readDailyCheck: async () => check,
    readPublishedArtwork: async () => ({ artwork: { publishedRevision: 3 }, project }),
    readOwnerSet: async () => ({ set: normalizeOwnerSet(null), version: 0 }),
    saveDailyBuild: async (id, build) => { saved.push([id, build]); },
  };
  const go = changes => prepareForNight({ client: { ...client, ...changes }, artworkId: 'piece' });
  assert.equal(await go({ readDailyCheck: async () => ({ ...check, needsBuild: false }) }), false);
  assert.equal(await go({ readPublishedArtwork: async () => ({ artwork: { publishedRevision: 4 }, project }) }), false);
  assert.equal(await go({ readOwnerSet: async () => ({ set: normalizeOwnerSet(null), version: 2 }) }), false);
  assert.equal(saved.length, 0);
  assert.equal(await go(), true);
  assert.equal(saved[0][0], 'piece');
  assert.equal(saved[0][1].revision, 3);
});
