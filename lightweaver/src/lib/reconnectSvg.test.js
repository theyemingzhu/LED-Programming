import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { projectSkeletonFromCardStatus } from './discoveryCommit.js';
import { isCardPlaceholderStrip } from './cardPlaceholderStrip.js';
import { getSharedCardLink } from './cardLink.js';
import { getCardController, observeCardController, requestCardControl, releaseCardControl } from './cardController.js';
import { hasEditorInput, layoutArtworkInput, registerEditorInput } from './editorControl.js';
import { physicalStrips } from './stripTwins.js';
import { createDefaultProject, migrateProject } from './projectModel.js';
import { cardProjectConfig, cardProjectFingerprint } from './cardProjectResolver.js';
import { FakeDOMParser, FakeDocument } from './svgDomStub.js';
import { createDefaultCircleLayout } from './defaultCircleLayout.js';
import { parseLayoutSvg } from './parseLayoutSvg.js';
import { artboardLabel } from './canvasChrome.js';
import { canRecoverSvg, chooseSvgFile, connectedSvgArtwork, readSvgConnection, reconnectSvgStrips,
  recoveredSvgOrder, sameSvg, svgImportTarget, svgRecoveryControl } from './reconnectSvg.js';

const artwork = '<svg viewBox="0 0 100 50">\n<path d="M10 10L30 30"/>\n</svg>';
const cardId = 'lw-000000000123';

function copies() {
  const { strips, wiring, origin } = projectSkeletonFromCardStatus({
    cardId, knownGoodProject: true, outputReady: true,
    outputs: [
      { id: 'out1', pin: 16, pixels: 5, segments: [
        { id: 'run-strip-2', count: 3, direction: 'reverse' },
        { id: 'run-strip-1', count: 2, direction: 'forward' },
      ] },
      { id: 'out2', pin: 17, pixels: 2, segments: [{ id: 'run-strip-3', count: 2, direction: 'forward' }] },
    ],
  });
  const partial = {
    id: 'fixture', origin, layout: { strips, wiring }, cardBinding: { cardId, projectRevision: 4 },
    devices: { standaloneController: { brightness: 30, maxMilliamps: 750 } },
  };
  const saved = {
    id: partial.id, cardBinding: { cardId, projectRevision: 1 },
    devices: { standaloneController: { brightness: 90, maxMilliamps: 3000 } },
    layout: {
      svgText: artwork, wiring: structuredClone(wiring),
      strips: strips.map((strip, i) => ({
        ...strip, name: 'Old name', reversed: false, calibratedFromArtwork: true,
        pathData: 'M10 10L30 30', svgLength: 28, x: i, y: i,
        pixels: strip.pixels.map((_, j) => ({ x: 10 + i + j, y: 10 + j, index: 99, stripId: 'other' })),
        patternId: 'other', brightness: 0.1, speed: 3, color: 'old', emit: 'dir', angle: 90,
        kaleidoscope: { enabled: true }, svgWiringLayerId: 'old', custom: true,
      })),
    },
  };
  saved.layout.wiring.locked = false;
  saved.layout.wiring.outputs.unshift({ id: 'empty', pin: 21, runIds: [] });
  saved.layout.wiring.runs.reverse();
  saved.layout.strips.reverse();
  saved.layout.strips.push({ ...structuredClone(saved.layout.strips[1]), id: 'reflected', twinOf: 'strip-1' });
  return { partial, saved };
}

test('the same SVG keeps its connection across ordinary file encodings, never by name or size', () => {
  assert.ok(sameSvg(artwork, '\ufeff' + artwork.replaceAll('\n', '\r\n')));
  assert.ok(!sameSvg(artwork, artwork.replace('30', '31')));
  assert.ok(!sameSvg('', ''));
  assert.ok(!sameSvg(null, null));
});

test('the opened SVG supplies its own paths, drawing scale and layer order', t => {
  const doc = globalThis.document;
  const parser = globalThis.DOMParser;
  globalThis.document = new FakeDocument(null);
  globalThis.DOMParser = FakeDOMParser;
  t.after(() => {
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
    if (parser === undefined) delete globalThis.DOMParser;
    else globalThis.DOMParser = parser;
  });
  const text = artwork.replace('<svg ', '<svg width="20mm" ');
  const result = parseLayoutSvg(text);
  assert.equal(result.svgText, text);
  assert.equal(result.viewBox, '0 0 100 50');
  assert.equal(result.pxPerMm, 5);
  assert.equal(result.layers.length, 1);
  assert.deepEqual(result.layerOrder, [{ type: 'layer', id: result.layers[0].layerId }]);
  assert.match(result.layers[0].pathData, /30/);
  assert.ok(parseLayoutSvg('not a drawing').error);
});

test('a late drawing replaces the strip-only fit once and ordinary edits keep manual zoom', () => {
  const source = readFileSync(new URL('../components/layout/hooks/useLayoutCanvasInteraction.js', import.meta.url), 'utf8');
  const effect = new Function('svgText', 'fitRequest', 'useRef', 'useLayoutEffect', 'measureFitAll',
    'fitGlideRef', 'glideTo', 'cancelGlide', 'applyView',
    source.slice(source.indexOf('const fitViewRef ='), source.indexOf('// Stage borrows')));
  const refs = [];
  let last, zoom = 1, fits = 0;
  const render = (svg, request = 1) => {
    let index = 0;
    const useRef = value => refs[index++] ||= { current: value };
    const useLayoutEffect = (run, deps) => {
      if (!last || deps.some((value, i) => value !== last[i])) run();
      last = deps;
    };
    effect(svg, request, useRef, useLayoutEffect, () => ({ zoom: svg ? 0.86 : 0.04 }),
      { current: false }, assert.fail, () => {}, fit => { zoom = fit.zoom; fits++; });
  };
  render(null, 0);
  render(null);
  assert.equal(zoom, 0.04);
  render(artwork);
  assert.equal(zoom, 0.86);
  zoom = 1.7;
  render(artwork);
  render(artwork.replace('30', '35'));
  assert.equal(zoom, 1.7);
  assert.equal(fits, 2);
  render(artwork, 2);
  assert.equal(zoom, 0.86);
});

test('an import can only read one listed version for the account, card and boot that started it', () => {
  const { partial } = copies();
  const record = { id: 'one', revision: 2, title: 'Drawing', hash: 'a'.repeat(64), embeddedProjectId: partial.id };
  const library = {
    librarySettled: true, syncState: { online: true }, activeProjects: [record],
    session: { status: 'authenticated', role: 'owner', accountId: 'first' },
  };
  const readiness = {
    app: 'Lightweaver', provisioningContractVersion: 1, cardId, firmwareVersion: '1.0.0', buildId: 'a'.repeat(40),
    bootId: 'boot-1', runtimePhase: 'ready', knownGoodProject: true, outputReady: true, commandReady: true,
    projectId: partial.id, projectRevision: 4, projectHead: 'c'.repeat(64),
  };
  const link = { state: 'connected-direct', card: { id: cardId }, readiness, validatedBootId: readiness.bootId };
  const target = svgImportTarget(library, link, partial);
  assert.equal(target.record, record);
  for (const change of [
    { activeProjects: [record, { ...record, id: 'other' }] },
    { session: { ...library.session, status: 'unauthenticated' } },
    { session: { ...library.session, role: 'customer' } },
    { activeRemoteProject: record },
    { syncState: { online: false } },
  ]) assert.equal(svgImportTarget({ ...library, ...change }, link, partial).record, null);
  for (const change of [
    { validatedBootId: 'other' }, { card: { id: 'other' } }, { state: 'disconnected' }, { missedPings: 1 },
    { readiness: { ...readiness, projectId: 'other' } }, { readiness: { ...readiness, wifi: { transitionPending: true } } },
  ]) assert.equal(svgImportTarget(library, { ...link, ...change }, partial).record, null);
  for (const change of [
    { session: { ...library.session, accountId: 'next' } },
    { activeProjects: [{ ...record, revision: 3 }] }, { activeProjects: [{ ...record, hash: 'b'.repeat(64) }] },
  ]) assert.notEqual(svgImportTarget({ ...library, ...change }, link, partial).key, target.key);
  for (const change of [
    { readiness: { ...readiness, bootId: 'boot-2' }, validatedBootId: 'boot-2' },
    { readiness: { ...readiness, projectHead: 'd'.repeat(64) } },
    { operationGeneration: 3 }, { disconnectGeneration: 1 },
  ]) assert.notEqual(svgImportTarget(library, { ...link, ...change }, partial).key, target.key);
  assert.equal(svgImportTarget(library, { ...link, readiness: { ...readiness, uptimeMs: 9000 } }, partial).key, target.key);
});

test('only the matching drawing positions return, in the current physical order, plus an unaddressed twin', () => {
  const { partial, saved } = copies();
  const before = structuredClone({ partial, saved });
  const placed = reconnectSvgStrips(partial, saved, artwork);
  assert.ok(placed);
  assert.deepEqual(physicalStrips(placed).map(s => s.id), partial.layout.strips.map(s => s.id));
  assert.deepEqual(physicalStrips(placed).map(s => s.pixelCount), [3, 2, 2]);
  assert.equal(placed[0].reversed, true);
  assert.equal(placed[3].twinOf, 'strip-1');
  assert.equal(placed[3].id, 'reflected');
  assert.equal(placed[3].pixelCount, 2);
  for (const strip of placed) {
    const drawing = saved.layout.strips.find(s => s.id === strip.id);
    assert.equal(strip.pathData, drawing.pathData);
    assert.equal(strip.x, drawing.x);
    assert.equal(strip.y, drawing.y);
    assert.equal(strip.svgLength, drawing.svgLength);
    assert.deepEqual(strip.pixels.map(({ x, y }) => [x, y]), drawing.pixels.map(({ x, y }) => [x, y]));
    assert.ok(!isCardPlaceholderStrip(strip));
    assert.equal(strip.pixels[0].stripId, undefined);
    assert.notEqual(strip.pixels[0].index, 99);
    for (const key of ['custom', 'svgWiringLayerId', 'kaleidoscope']) assert.equal(strip[key], undefined);
    if (strip.twinOf) continue;
    const current = partial.layout.strips.find(s => s.id === strip.id);
    for (const key of ['name', 'patternId', 'brightness', 'speed', 'reversed', 'color', 'emit', 'angle']) {
      assert.equal(strip[key], current[key], key);
    }
  }
  assert.deepEqual({ partial, saved }, before);
});

test('a different document, card, SVG or already placed strip cannot be reconnected', () => {
  const { partial, saved } = copies();
  assert.equal(reconnectSvgStrips(partial, saved, artwork.replace('30', '31')), null);
  assert.equal(reconnectSvgStrips(partial, { ...saved, id: 'different' }, artwork), null);
  assert.equal(reconnectSvgStrips(partial, { ...saved, cardBinding: { cardId: 'other' } }, artwork), null);
  assert.equal(reconnectSvgStrips({ ...partial, origin: null }, saved, artwork), null);
  partial.layout.strips[0].calibratedFromArtwork = true;
  assert.equal(reconnectSvgStrips(partial, saved, artwork), null);
});

test('a previous layout-only backup can regain its SVG underneath every unchanged placed strip and twin', () => {
  const { partial, saved } = copies();
  saved.layout.strips[1].sourceLayerId = 'one';
  saved.layout.strips[1].sourcePathId = 'one-p0';
  const current = structuredClone(saved.layout.strips);
  current[1].name = 'Retained';
  current[1].patternId = 'ocean';
  current[1].brightness = 0.04;
  partial.layout.strips = current.reverse();
  assert.equal(reconnectSvgStrips(partial, saved, artwork), current);
  for (const change of [
    layout => { layout.strips[1].sourceLayerId = 'another'; },
    layout => { layout.strips[1].sourcePathId = 'one-p1'; },
    layout => { layout.strips[1].calibratedFromArtwork = false; },
    layout => { layout.strips[1].pathData = 'M10 10L40 40'; },
    layout => { layout.strips[1].svgLength++; },
    layout => { layout.strips[1].x++; },
    layout => { layout.strips[1].pixels[0].y++; },
    layout => { layout.strips[1].reversed = true; },
    layout => { layout.strips[3].pixels[1].x++; },
    layout => { layout.strips[3].twinOf = 'strip-3'; },
    layout => { layout.strips[3].id = 'switched'; },
    layout => { layout.strips.pop(); },
    layout => { layout.wiring.outputs[1].pin = 18; },
  ]) {
    const other = structuredClone(saved);
    change(other.layout);
    assert.equal(reconnectSvgStrips(partial, other, artwork), null, String(change));
  }
});

test('an old drawing order can only name existing groups, existing strips and measured SVG layers', () => {
  const layout = { layerGroups: [{ groupId: 'current' }], strips: [{ id: 'a' }] };
  const front = { type: 'layer', id: 'front' };
  const back = { type: 'layer', id: 'back' };
  const group = { type: 'group', id: 'current' };
  const strip = { type: 'strip', id: 'a' };
  const saved = [{ ...back, name: 'other' }, group, strip, { type: 'layer', id: 'not-here' },
    { type: 'group', id: 'gone' }, { type: 'strip', id: 'other' }, { type: 'unknown', id: 'a' }, back];
  assert.deepEqual(recoveredSvgOrder(layout, [front, back], saved), [back, group, strip, front]);
  assert.deepEqual(recoveredSvgOrder({ ...layout, layerOrder: [group] }, [front, back], saved), [group, front, back]);
});

test('an unrelated SVG never attaches to matching default circles or freehand paths without artwork evidence', () => {
  const { partial, saved } = copies();
  const circle = createDefaultCircleLayout({ sectionCount: 1, totalPixels: 7 })[0];
  for (const geometry of [circle, { ...circle, generatedLayout: null }, { ...circle, calibratedFromArtwork: true }]) {
    const { strips, wiring } = projectSkeletonFromCardStatus({ cardId, outputReady: true, knownGoodProject: true,
      outputs: [{ pin: 16, pixels: 7 }] });
    const layout = { strips: [{ ...geometry, id: strips[0].id }], wiring };
    assert.equal(reconnectSvgStrips({ ...partial, layout }, { ...saved, layout: { ...layout, svgText: artwork } }, artwork), null);
  }
});

test('automatic recovery requires the exact current untouched installation and leaves its playback unchanged', () => {
  const { partial, saved } = copies();
  const starter = createDefaultProject();
  const project = migrateProject({ ...starter, id: partial.id, origin: partial.origin, cardBinding: partial.cardBinding,
    layout: { ...starter.layout, ...partial.layout, starterPending: false } });
  const projectFingerprint = cardProjectFingerprint(project);
  assert.ok(projectFingerprint);
  const readiness = { cardId, projectId: project.id, projectRevision: 4, projectFingerprint, bootId: 'local',
    knownGoodProject: true, outputReady: true, commandReady: true };
  const link = { readiness, host: 'practice.local', card: { id: cardId } };
  const installation = { verified: true, cardId, projectRevision: 4, projectFingerprint, studioFingerprint: projectFingerprint };
  const lifecycle = { generation: 1, editedRevision: 0, installedRevision: 0, installation };
  assert.equal(canRecoverSvg(project, link, lifecycle), true);
  const strips = reconnectSvgStrips(project, saved, artwork);
  const next = { ...project, layout: { ...project.layout, strips, svgText: artwork } };
  assert.equal(strips.length, 4);
  assert.deepEqual(cardProjectConfig(next), cardProjectConfig(project));
  assert.equal(canRecoverSvg(next, link, lifecycle), false);
  for (const change of [
    { editedRevision: 1 }, { restored: true }, { installedRevision: null },
    { installation: { ...installation, verified: false } },
    { installation: { ...installation, studioFingerprint: 'b'.repeat(64) } },
    { installation: { ...installation, projectFingerprint: 'b'.repeat(64) } },
    { installation: { ...installation, projectRevision: 3 } },
  ]) assert.equal(canRecoverSvg(project, link, { ...lifecycle, ...change }), false);
  for (const change of [
    { projectRevision: 5 }, { projectId: 'other' }, { projectFingerprint: 'a'.repeat(64) },
    { safeMode: true }, { provisionalSetup: true }, { commandReady: false }, { outputReady: false },
    { controller: { active: true } }, { controller: { busy: true } },
  ]) assert.equal(canRecoverSvg(project, { ...link, readiness: { ...readiness, ...change } }, lifecycle), false);
  assert.equal(canRecoverSvg({ ...project, cardBinding: { cardId, projectRevision: 1 } }, link, lifecycle), false);
  assert.equal(canRecoverSvg({ ...project, layout: { ...project.layout, layers: [{ layerId: 'a' }] } }, link, lifecycle), false);
  const reopened = structuredClone(project);
  chooseSvgFile(project);
  assert.equal(canRecoverSvg(project, link, lifecycle), false);
  assert.equal(canRecoverSvg(reopened, link, lifecycle), true);
  assert.ok(reconnectSvgStrips(project, saved, artwork));
});

test('a held automatic drawing cannot cross Take control or Release, but a fresh passive open can recover', async t => {
  const { partial, saved } = copies();
  const project = migrateProject({ ...createDefaultProject(), ...partial });
  const projectFingerprint = cardProjectFingerprint(project);
  const installation = { verified: true, cardId, projectRevision: 4, projectFingerprint, studioFingerprint: projectFingerprint };
  const lifecycle = { generation: 1, editedRevision: 0, installedRevision: 0, installation };
  const controller = { active: false, busy: false, generation: 0, expiresInMs: 0, label: '', screen: '' };
  const readiness = { cardId, projectId: project.id, projectRevision: 4, projectFingerprint, bootId: 'first',
    knownGoodProject: true, outputReady: true, commandReady: true, controller, capabilities: { controllerLease: 1 } };
  const link = { card: { id: cardId }, readiness, host: 'practice.local' };
  observeCardController(link);
  const actions = [];
  const fetchImpl = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { action, expectedGeneration, label, screen } = JSON.parse(body);
    actions.push(action);
    const active = action !== 'release';
    return Response.json({ ok: true, cardId, bootId: 'first', controller: { ...controller, active,
      generation: expectedGeneration + 1, label: active ? label : '', screen: active ? screen : '', expiresInMs: active ? 15000 : 0 } });
  });
  const control = svgRecoveryControl(link);
  const current = () => canRecoverSvg(project, link, lifecycle, control);
  const fresh = () => canRecoverSvg(project, link, lifecycle);
  assert.equal(current(), true);
  const later = { ...link, readiness: { ...readiness, controller: { ...controller, generation: 2 } } };
  assert.equal(canRecoverSvg(project, later, lifecycle, control), false, 'another controller took and released between reads');
  const record = { id: 'saved', embeddedProjectId: project.id, revision: 8, boundCardId: cardId, boundCardRevision: 1 };
  let settle;
  const library = { readCardProjectCandidate: () => new Promise(resolve => { settle = () => resolve({ ...record, document: saved }); }) };
  const request = { target: { cardId, record }, partial: project, library, current };
  const held = readSvgConnection(request);
  const take = requestCardControl(link, { take: true, screen: 'Patterns', fetchImpl });
  assert.equal(getCardController(cardId).state, 'checking');
  assert.equal(current(), false, 'a pending grant is enough to stop the read');
  assert.equal(fresh(), false);
  assert.equal((await take).ok, true);
  assert.equal(current(), false);
  assert.equal(fresh(), false, 'no new lookup while this editor owns the lights');
  assert.equal(getCardController(cardId).reason, 'take');
  assert.equal((await releaseCardControl(link)).ok, true);
  settle();
  assert.equal(await held, null);
  assert.equal(current(), false, 'an intervening release does not revive an earlier lookup');
  const reopened = readSvgConnection({ ...request, current: fresh });
  settle();
  assert.equal((await reopened)?.text, artwork);
  assert.deepEqual(actions, ['claim', 'release']);
});

test('recovery reads only the approved SVG and rejects a changed record, delayed reply or missing file', async () => {
  const { partial, saved } = copies();
  const record = { id: 'saved', embeddedProjectId: partial.id, revision: 8, boundCardId: cardId,
    boundCardRevision: 1, summary: { art: true } };
  let current = true;
  let reads = 0;
  const remote = { ...record, document: saved };
  const request = { partial, target: { cardId, record }, current: () => current,
    library: { readCardProjectCandidate: async id => { reads++; assert.equal(id, record.id); return remote; } } };
  assert.deepEqual(await readSvgConnection(request), { text: artwork, strips: reconnectSvgStrips(partial, saved, artwork) });
  assert.equal(reads, 1);
  assert.equal(await readSvgConnection(request, artwork.replace('30', '31')), null);
  const late = readSvgConnection(request);
  current = false;
  assert.equal(await late, null);
  assert.equal(await readSvgConnection(request), null);
  assert.equal(reads, 3);
  current = true;
  // Cancelled chooser stops the in-flight automatic selection, but the next
  // explicit file can still match the same current document in one read.
  chooseSvgFile(partial);
  assert.deepEqual(await readSvgConnection(request, artwork), { text: artwork, strips: reconnectSvgStrips(partial, saved, artwork) });
  assert.equal(reads, 4);
  remote.revision++;
  assert.equal(await readSvgConnection(request), null);
  request.library.readCardProjectCandidate = async () => { throw new Error('offline'); };
  assert.equal(await readSvgConnection(request), null);
});

test('the exact connection keeps the calibrated artboard for automatic and matching file opens', async () => {
  const { partial, saved } = copies();
  const record = { id: 'saved', embeddedProjectId: partial.id, revision: 8, boundCardId: cardId, boundCardRevision: 1 };
  const request = { target: { cardId, record }, partial, current: () => true,
    library: { readCardProjectCandidate: async () => ({ ...record, document: saved }) } };
  const back = { type: 'layer', id: 'back' };
  const front = { type: 'layer', id: 'front' };
  const parsed = { svgText: artwork, viewBox: '0 0 100 50', pxPerMm: 3.7795, layerOrder: [front, back],
    layers: [{ layerId: 'front', pathData: 'M10 10L30 30' }, { layerId: 'back', pathData: 'M20 20L40 40' }] };
  assert.equal(connectedSvgArtwork(parsed, partial.layout, null), parsed);
  Object.assign(saved.layout, { pxPerMm: 2.5, viewBox: '-10 2 111.25 55.625', density: 144,
    layers: [{ layerId: 'back', pathData: 'M0 0L1 1' }], layerOrder: [{ ...back, hidden: true }] });
  for (const text of [undefined, artwork]) {
    const connection = await readSvgConnection(request, text);
    assert.equal(connection.pxPerMm, 2.5);
    assert.equal(connection.viewBox, '-10 2 111.25 55.625');
    assert.deepEqual(connection.order, [{ type: 'layer', id: 'back' }]);
    assert.equal(connection.density, undefined);
    assert.equal(connection.wiring, undefined);
    const applied = connectedSvgArtwork(parsed, partial.layout, connection);
    assert.equal(artboardLabel(applied.viewBox, applied.pxPerMm), '45 × 22 mm');
    assert.deepEqual(applied.layerOrder, [back, front]);
    assert.equal(applied.layers, parsed.layers);
  }
  for (const [pxPerMm, viewBox] of [[-1, '0 0 0 1'], [0, '0 NaN 10 10'], [Infinity, '0 0 -5 5'], ['4', '10 10 10']]) {
    Object.assign(saved.layout, { pxPerMm, viewBox });
    const connection = await readSvgConnection(request);
    assert.equal(connection.pxPerMm, undefined);
    assert.equal(connection.viewBox, undefined);
    const applied = connectedSvgArtwork(parsed, partial.layout, connection);
    assert.equal(applied.pxPerMm, parsed.pxPerMm);
    assert.equal(applied.viewBox, parsed.viewBox);
  }
});

test('a drawing-only input cannot claim the lights or dismiss a later edit', t => {
  const link = { card: { id: cardId }, readiness: { cardId, projectId: 'fixture', bootId: 'first' } };
  t.mock.method(getSharedCardLink(), 'getState', () => link);
  const prior = globalThis.document;
  const events = new Map();
  globalThis.document = { addEventListener: (name, fn) => events.set(name, fn), removeEventListener() {} };
  const unregister = registerEditorInput('layout');
  t.after(() => {
    unregister();
    if (prior === undefined) delete globalThis.document;
    else globalThis.document = prior;
  });
  const hasInput = () => hasEditorInput(cardId, 'fixture', 'layout');
  const press = type => events.get(type)({ type, isTrusted: true, target: {
    closest: query => query === '[data-room-pane]' ? { dataset: { roomPane: 'layout' } } : null,
  } });
  for (const type of ['click', 'input']) {
    press(type);
    assert.equal(hasInput(), true);
    const drawing = layoutArtworkInput();
    assert.equal(drawing(), true);
    assert.equal(hasInput(), false);
  }
  press('click');
  const delayed = layoutArtworkInput();
  press('keydown');
  assert.equal(delayed(), false);
  assert.equal(hasInput(), true);
});

test('any differing run, direction, range or pin leaves all placement manual', () => {
  for (const change of [
    layout => { layout.strips[0].pixelCount++; },
    layout => { layout.strips[0].id = 'other'; },
    layout => { layout.wiring.runs[0].physicalDirection = 'source-reverse'; },
    layout => { layout.wiring.runs[0].source.to--; },
    layout => { layout.wiring.runs[0].seamLed = 1; },
    layout => { layout.wiring.outputs[1].pin = 18; },
    layout => { layout.wiring.outputs.reverse(); },
    layout => { layout.wiring.outputs[1].runIds.reverse(); },
    layout => { layout.wiring.outputs[1].runIds.push('missing'); },
    layout => { layout.wiring.runs[0].id = 'new'; layout.wiring.outputs[2].runIds[0] = 'new'; },
    layout => { layout.wiring.runs[0].source.stripId = 'strip-1'; layout.wiring.runs[1].source.stripId = 'strip-3'; },
    layout => { delete layout.wiring; },
  ]) {
    const { partial, saved } = copies();
    change(saved.layout);
    assert.equal(reconnectSvgStrips(partial, saved, artwork), null, String(change));
  }
});

test('a malformed coordinate, placeholder, duplicate ID or orphan twin cannot partially place a drawing', () => {
  for (const change of [
    strips => { strips[0].pixels[1].x = NaN; },
    strips => { strips[1].y = '10'; },
    strips => { strips[1].pixels.pop(); },
    strips => { strips[1].pathData = ''; },
    strips => { strips[1].pathData = 'M 80 100 L 150 100'; strips[1].calibratedFromArtwork = false; },
    strips => { strips[3].id = 'strip-1'; },
    strips => { strips[3].twinOf = 'missing'; },
    strips => { strips[3].twinOf = 'strip-2'; },
    strips => { strips.push({ ...strips[3], id: 'twice', twinOf: 'reflected' }); },
  ]) {
    const { partial, saved } = copies();
    change(saved.layout.strips);
    assert.equal(reconnectSvgStrips(partial, saved, artwork), null, String(change));
  }
});
