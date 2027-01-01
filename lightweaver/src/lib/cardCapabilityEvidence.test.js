// A card that holds exactly the open project must not read back as "differs".
//
// What Studio builds for a card depends on the capabilities the card reports: a
// playlist over several Layout arrangements compiles to zone sets only for a
// card with `lookZoneSets`. The save path passed them; the fingerprint that
// compares the open project with the card did not, so the two hashed different
// configs (THINKING.md 2026-12-01, "Open"). These tests pin both halves.
import test from 'node:test';
import assert from 'node:assert/strict';

import { prepareCardDeployment } from './cardDeployment.js';
import { prepareCardStoragePayload } from './cardStoragePayload.js';
import {
  cardProjectFingerprint,
  cardProjectFingerprintVariants,
  matchesCardProjectEvidence,
  resolveCardProject,
  reconcileCardProjectFingerprint,
} from './cardProjectResolver.js';
import { connectedCardCapabilities, connectedCardConfigLimitBytes, connectedCardEvidence, preflightCardStorage, studioFingerprintsForCard } from './cardCapabilityEvidence.js';
import { createProjectLifecycle, markInstalled, reverifyInstallation, structurallyInstalledRecord } from './projectLifecycle.js';
import { addBlankGrouping, activeGrouping, addLayer, normalizeGroupings, setLayerMirror } from './groupings.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { makeDefaultWiring } from './wiringModel.js';

const CAPABILITIES = Object.freeze({ lookZoneSets: 1, symmetrySides: 1, layerArrangements: 1, exactWrites: { version: 1 } });

const strip = (id, pixelCount) => ({
  id, name: `Strip ${id}`, pixelCount,
  pixels: Array.from({ length: pixelCount }, (_, index) => ({ x: index, y: 0 })),
});
const gid = state => activeGrouping(state).id;
const add = (state, options) => addLayer(state, gid(state), options).state;
const layerId = (state, name) => {
  const find = layers => layers.flatMap(layer => [layer, ...find(layer.children.filter(node => !node.stripId))]);
  return find(activeGrouping(state).layers).find(layer => layer.name === name).id;
};
const entry = (id, groupingId) => ({ id, type: 'pattern', patternId: 'ocean', label: id, enabled: true, groupingId });

// A Studio project whose playlist uses two Layout arrangements.
function twoArrangementProject() {
  const strips = [strip('a', 6), strip('b', 6), strip('c', 4)];
  let groupings = normalizeGroupings(null, strips);
  groupings = add(groupings, { name: 'Left', refs: ['strip:a'] });
  groupings = add(groupings, { name: 'Right', refs: ['strip:b'] });
  groupings = setLayerMirror(groupings, gid(groupings), layerId(groupings, 'Right'), layerId(groupings, 'Left'), { flip: true });
  const one = gid(groupings);
  groupings = addBlankGrouping(groupings, 'Two');
  const two = gid(groupings);
  groupings = add(groupings, { name: 'Line', refs: ['strip:c', 'strip:a'] });
  return {
    id: 'piece',
    name: 'Piece',
    layout: {
      strips,
      patchBoard: createDefaultPatchBoard(strips),
      wiring: makeDefaultWiring(strips),
      groupings,
    },
    devices: { standaloneController: { playlist: [entry('x', one), entry('y', two)] } },
  };
}

// What the save path writes: the flat card-facing shape, the card's evidence,
// and a revision (the fingerprint must not depend on it).
function savedConfig(project, evidence, projectRevision = 7) {
  const { layout } = project;
  return prepareCardDeployment({
    projectId: project.id,
    projectName: project.name,
    projectRevision,
    strips: layout.strips,
    patchBoard: layout.patchBoard,
    wiring: layout.wiring,
    groupings: layout.groupings,
    standaloneController: project.devices.standaloneController,
  }, evidence).config;
}

test('the red case: without the card\'s capabilities the fingerprint is not the one the save wrote', () => {
  const project = twoArrangementProject();
  const written = savedConfig(project, { capabilities: CAPABILITIES });
  assert.ok(Array.isArray(written.zoneSets) && written.zoneSets.length === 1, 'the capable card was written zone sets');
  // Before the fix every comparison hashed the project as for an older card.
  assert.notEqual(cardProjectFingerprint(project), written.projectFingerprint);
  assert.equal(matchesCardProjectEvidence(project, { projectId: 'piece', projectFingerprint: written.projectFingerprint }), false);
});

test('the fix: with the card\'s capabilities the fingerprint equals what the save wrote', () => {
  const project = twoArrangementProject();
  const written = savedConfig(project, { capabilities: CAPABILITIES });
  assert.equal(cardProjectFingerprint(project, CAPABILITIES), written.projectFingerprint);
  assert.equal(matchesCardProjectEvidence(project, {
    projectId: 'piece', projectFingerprint: written.projectFingerprint, capabilities: CAPABILITIES,
  }), true);
});

test('exact candidate matches skip the legacy build without skipping other copies or old writes', () => {
  const project = twoArrangementProject();
  const [modern, legacy] = cardProjectFingerprintVariants(project, CAPABILITIES);
  assert.ok(modern && legacy && modern !== legacy);
  let builds = 0;
  const counted = { ...project, get name() { builds++; return project.name; } };
  const resolve = projectFingerprint => resolveCardProject({
    evidence: { projectId: project.id, projectRevision: 7, capabilities: CAPABILITIES, projectFingerprint },
    browserProjects: [{ id: 'one', project: counted }, { id: 'two', project: counted }],
  });
  assert.equal(resolve(modern).status, 'ambiguous');
  assert.equal(builds, 2, 'one build per exact candidate');
  builds = 0;
  assert.equal(resolve(legacy).status, 'ambiguous');
  assert.equal(builds, 4, 'each candidate needs the older format too');
  assert.equal(resolve('f'.repeat(32)).status, 'none');
});

test('a card written before capabilities were passed along still reads as holding the project', () => {
  const project = twoArrangementProject();
  const oldWrite = savedConfig(project, {});
  assert.equal('zoneSets' in oldWrite, false);
  assert.equal(matchesCardProjectEvidence(project, {
    projectId: 'piece', projectFingerprint: oldWrite.projectFingerprint, capabilities: CAPABILITIES,
  }), true, 'the capability-free recomputation is an exact candidate too');
  // A different project is still different, whatever the capabilities.
  const other = twoArrangementProject();
  other.name = 'Other';
  assert.equal(matchesCardProjectEvidence(other, {
    projectId: 'piece', projectFingerprint: oldWrite.projectFingerprint, capabilities: CAPABILITIES,
  }), false);
  assert.equal(matchesCardProjectEvidence(project, {
    projectId: 'piece', projectFingerprint: 'f'.repeat(32), capabilities: CAPABILITIES,
  }), false, 'never project-id equality alone');
});

test('a project with one arrangement hashes the same with or without capabilities', () => {
  const project = twoArrangementProject();
  project.devices.standaloneController.playlist = project.devices.standaloneController.playlist.slice(0, 1);
  assert.equal(cardProjectFingerprint(project, CAPABILITIES), cardProjectFingerprint(project));
  assert.equal(cardProjectFingerprintVariants(project, CAPABILITIES).length, 1);
});

test('variants list the card-capability fingerprint first, and reconcile keeps whichever a record holds', () => {
  const project = twoArrangementProject();
  const [withCapabilities, plain] = cardProjectFingerprintVariants(project, CAPABILITIES);
  assert.notEqual(withCapabilities, plain);
  assert.equal(withCapabilities, cardProjectFingerprint(project, CAPABILITIES));
  assert.equal(reconcileCardProjectFingerprint([withCapabilities, plain]), withCapabilities);
  assert.equal(reconcileCardProjectFingerprint([withCapabilities, plain], plain.toUpperCase()), plain);
  assert.equal(reconcileCardProjectFingerprint([withCapabilities, plain], 'unrelated'), withCapabilities);
});

test('connectedCardCapabilities reads the link only while connected, and only for the named card', () => {
  assert.equal(connectedCardCapabilities({ state: 'disconnected', readiness: { capabilities: CAPABILITIES } }), undefined);
  assert.equal(connectedCardCapabilities(null), undefined);
  assert.deepEqual(connectedCardEvidence({ state: 'disconnected' }), {});
});

test('installation records written under either rule stay recognised, and a different structure never is', () => {
  const project = twoArrangementProject();
  const [withCapabilities, plain] = cardProjectFingerprintVariants(project, CAPABILITIES);
  const base = createProjectLifecycle();
  const install = studioFingerprint => markInstalled(base, {
    generation: base.generation,
    revision: base.editedRevision,
    cardId: 'lw-aabbccddeeff',
    projectRevision: 7,
    projectFingerprint: studioFingerprint,
    studioFingerprint,
    verified: true,
  });
  for (const recorded of [withCapabilities, plain]) {
    const state = install(recorded);
    assert.ok(structurallyInstalledRecord(state, [withCapabilities, plain]), 'recognised by the variant list');
    assert.equal(structurallyInstalledRecord(state, 'f'.repeat(32)), null);
    assert.equal(structurallyInstalledRecord(state, [withCapabilities, plain].map(value => value.replace(/.$/, 'x'))), null);
  }
  // A string still works exactly as before.
  assert.ok(structurallyInstalledRecord(install(plain), plain));
});

test('re-verifying a restored record accepts either variant, and still needs card id, revision and project id', () => {
  const project = twoArrangementProject();
  const [withCapabilities, plain] = cardProjectFingerprintVariants(project, CAPABILITIES);
  const base = createProjectLifecycle();
  const installed = markInstalled(base, {
    generation: base.generation, revision: base.editedRevision, cardId: 'lw-aabbccddeeff',
    projectRevision: 7, projectFingerprint: plain, studioFingerprint: plain, verified: true,
  });
  const restored = { ...installed, installation: { ...installed.installation, verified: false } };
  const evidence = {
    cardId: 'lw-aabbccddeeff', projectId: 'piece', studioProjectId: 'piece',
    projectRevision: 7, projectFingerprint: plain, studioProjectFingerprint: [withCapabilities, plain],
  };
  assert.equal(reverifyInstallation(restored, evidence).installation.verified, true);
  assert.equal(reverifyInstallation(restored, { ...evidence, cardId: 'lw-000000000000' }).installation.verified, false);
  assert.equal(reverifyInstallation(restored, { ...evidence, projectRevision: 8 }).installation.verified, false);
  assert.equal(reverifyInstallation(restored, { ...evidence, studioProjectId: 'elsewhere' }).installation.verified, false);
  assert.equal(reverifyInstallation(restored, { ...evidence, studioProjectFingerprint: ['0'.repeat(32)] }).installation.verified, false);
});

test('studioFingerprintsForCard with no connected card is the plain fingerprint', () => {
  const project = twoArrangementProject();
  assert.deepEqual(studioFingerprintsForCard(project, { state: 'disconnected' }), [cardProjectFingerprint(project)]);
});

test('repainting the editor reuses a structural comparison only for the same stable project and card snapshot', async t => {
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useStudioFingerprintReader } = await import('../hooks/useStudioFingerprints.js');
  const ownerDocument = { nodeType: 9, addEventListener() {} };
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = { HTMLIFrameElement: class {} };
  t.after(async () => {
    await act(async () => root.unmount());
    delete globalThis.window;
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  });
  let calls = 0, result, read, contributing = false;
  const project = twoArrangementProject();
  const props = {
    serialize: () => { calls++; return project; },
    link: { state: 'disconnected' },
    lifecycle: { generation: 1, editedRevision: 2 },
    current: (link, generation, revision) => !contributing && link === props.link
      && generation === props.lifecycle.generation && revision === props.lifecycle.editedRevision,
  };
  function Consumer({ serialize, link, lifecycle, reader }) {
    result = reader?.(serialize, link, lifecycle) ?? null;
    return null;
  }
  function Editor(inputs) {
    read = useStudioFingerprintReader(inputs.serialize, inputs.link, inputs.lifecycle, inputs.current);
    return React.createElement(React.Fragment, null,
      React.createElement(Consumer, { ...inputs, reader: read }), React.createElement(Consumer, { ...inputs, reader: read }));
  }
  const paint = async patch => {
    await act(async () => root.render(React.createElement(Editor, Object.assign(props, patch))));
    return result;
  };
  const first = await paint();
  assert.deepEqual(first, studioFingerprintsForCard(project, props.link));
  assert.equal(calls, 1, 'the shell and editor share one build of an identical snapshot');
  assert.ok(Object.isFrozen(first));
  assert.equal(read(() => project, props.link, props.lifecycle), null);
  assert.equal(read(props.serialize, { ...props.link }, props.lifecycle), null);
  assert.equal(read(props.serialize, props.link, { ...props.lifecycle, generation: 2 }), null);
  assert.equal(read(props.serialize, props.link, { ...props.lifecycle, editedRevision: 3 }), null);
  contributing = true;
  assert.equal(read(props.serialize, props.link, props.lifecycle), null, 'a contributor arrived before the effect');
  contributing = false;
  await paint({ lifecycle: { ...props.lifecycle } });
  assert.equal(calls, 1, 'no repeated build during a repaint');
  const oldRead = read, oldLink = props.link;
  assert.notEqual(await paint({ link: { ...props.link } }), first, 'a new card answer invalidates the comparison');
  assert.equal(oldRead(props.serialize, oldLink, props.lifecycle), null, 'the old answer cannot be used after the link advances');
  await paint({ lifecycle: { generation: 2, editedRevision: 2 } });
  await paint({ lifecycle: { generation: 2, editedRevision: 3 } });
  assert.equal(calls, 4);
  const edited = { ...project, name: 'Edited' };
  assert.deepEqual(await paint({ serialize: () => { calls++; return edited; } }), studioFingerprintsForCard(edited, props.link));
  assert.equal(calls, 5, 'the editor may render an edit before its revision increments');
  contributing = true;
  assert.equal(await paint(), null, 'a mutable contributor needs a fresh caller snapshot');
  contributing = false;
  assert.notEqual(await paint(), null);
  assert.equal(calls, 6);
  const current = props.current;
  assert.equal(await paint({ current: undefined }), null);
  assert.equal(await paint({ current, link: null }), null);
  assert.equal(await paint({ link: oldLink, serialize: () => ({
    ...project, expressionScenes: { playbackSceneId: 'scene' },
  }) }), null, 'scene playback keeps its full document comparison');
});

test('connectedCardConfigLimitBytes keeps the fixed limit without a connected card', () => {
  const readiness = { capabilities: { configFileStore: 1 }, limits: { configStorageBytes: 65536 } };
  assert.equal(connectedCardConfigLimitBytes({ state: 'disconnected', readiness }), 3968);
  assert.equal(connectedCardConfigLimitBytes(null), 3968);
});

test('the size check before a save measures the config the card would be sent, zone sets included', () => {
  const project = twoArrangementProject();
  const { layout } = project;
  const input = {
    projectId: project.id, projectName: project.name, projectRevision: 7,
    strips: layout.strips, patchBoard: layout.patchBoard, wiring: layout.wiring,
    groupings: layout.groupings, standaloneController: project.devices.standaloneController,
  };
  const evidence = { capabilities: CAPABILITIES };
  const plainBytes = prepareCardStoragePayload(prepareCardDeployment(input).runtimePackage, { maxBytes: 1e6 }).bytes;
  const capableBytes = prepareCardStoragePayload(prepareCardDeployment(input, { capabilities: CAPABILITIES }).runtimePackage, { maxBytes: 1e6 }).bytes;
  assert.ok(capableBytes > plainBytes, 'zone sets make the config larger');
  const maxBytes = Math.floor((plainBytes + capableBytes) / 2);
  assert.doesNotThrow(() => preflightCardStorage(input, { evidence: {}, maxBytes }));
  assert.throws(() => preflightCardStorage(input, { evidence, maxBytes }), /./);
});
