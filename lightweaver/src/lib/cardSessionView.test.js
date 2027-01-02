import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveCardSessionView } from './cardSessionView.js';
import { deriveCardLifecycle } from './cardLifecycle.js';
import { normalizeCardReadiness } from './cardReadiness.js';
import { beginEditorSave, manualLayoutIssue, storedByCard } from './editorTrail.js';
import { clearCardActionTrail, readCardActionTrail, subscribeCardActionTrail } from './cardActionTrail.js';
import { createProjectLifecycle, currentInstallation, markInstalled } from './projectLifecycle.js';
const link = {state:'connected-direct',card:{id:'lw-one'},expectedCard:{id:'lw-one'},readiness:{cardId:'lw-one',bootId:'boot1',runtimePhase:'ready',knownGoodProject:true,commandReady:true,outputReady:true,playbackReady:true,projectId:'art',projectRevision:1,projectFingerprint:'aaa'}};
test('installed authority is independent from a differing draft',()=>{const v=deriveCardSessionView({link,project:{id:'art',revision:2,fingerprint:'bbb'}}); assert.equal(v.summaryCode,'INSTALLED_READY'); assert.equal(v.draft.relationship,'differs'); assert.deepEqual(v.draft.changedDomains,[]); assert.equal(v.capabilities.installedControl,true); assert.equal(v.capabilities.draftEdit,false); assert.equal(v.playback.state,'unknown');});
test('stale, wrong card, old boot, provisional and safe mode never grant installed controls',()=>{for(const l of [{...link,state:'reconnecting'},{...link,expectedCard:{id:'lw-other'}},{...link,validatedBootId:'old'},{...link,readiness:{...link.readiness,provisionalSetup:true}},{...link,readiness:{...link.readiness,safeMode:true}}]) assert.equal(deriveCardSessionView({link:l}).capabilities.installedControl,false);});
test('missing fingerprints are unknown and readiness is not playing',()=>{const v=deriveCardSessionView({link:{...link,readiness:{...link.readiness,projectFingerprint:''}},project:{id:'art'}}); assert.equal(v.draft.relationship,'unknown'); assert.equal(v.playback.state,'unknown');});
test('explicit playlist evidence reports playing',()=>assert.equal(deriveCardSessionView({link:{...link,readiness:{...link.readiness,playlist:{playing:true,patternId:'sun'}}}}).playback.state,'playing'));

const output = sourceClass => ({ ...link.readiness, currentPatternId: 'fire', lwOutput: { sourceClass } });

test('Setup and Card Home describe only matching playback after a manual layout refusal', t => {
  clearCardActionTrail();
  t.after(clearCardActionTrail);
  const setup = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const relationship = Function(setup.slice(setup.indexOf('function installRelationship('), setup.indexOf('// Why a card operation'))
    + 'return installRelationship;')();
  const status = { ...link.readiness, projectRevision: 0, projectFingerprint: 'a'.repeat(16) };
  const connected = { ...link, readiness: status, validatedBootId: status.bootId };
  const project = { id: 'art', name: 'Tree', revision: 0, fingerprint: status.projectFingerprint };
  const lifecycle = markInstalled(createProjectLifecycle({ generation: 4 }), { ...status, generation: 4, revision: 0 });
  const save = () => storedByCard(beginEditorSave(connected, 'card', false), status.cardId, status, status.bootId, 4);
  const issue = (current = connected, state = lifecycle) => manualLayoutIssue(current, project.id, currentInstallation(state), state.generation);
  const source = setup.slice(setup.indexOf('  const layoutIssue = useSyncExternalStore('), setup.indexOf('  const lastInstalledSession ='));
  const view = (copy = project, current = connected, overrides = {}) => {
    const deps = {
      cardLink: current, currentProject: copy, projectLifecycle: lifecycle, switchingCard: false,
      cardState: { status: current.readiness }, identityLifecycle: deriveCardLifecycle({ link: current, project: copy }),
      isProjectLifecycleMarkerCurrent: marker => marker.generation === 4 && marker.revision === 0,
      deriveCardSessionView, currentInstallation, manualLayoutIssue, subscribeCardActionTrail,
      useSyncExternalStore: (subscribe, read) => { assert.equal(subscribe, subscribeCardActionTrail); return read(); },
      ...overrides,
    };
    return Function(...Object.keys(deps), source + 'return session;')(...Object.values(deps));
  };
  const install = session => relationship(session, { kind: 'matches-current' }, true, project.id, session.installation.state === 'provisional', true);
  const ordinary = view();
  assert.equal(install(ordinary), 'The open project matches the card.');
  assert.equal(ordinary.differenceCopy, 'Studio and the card match.');
  let latest;
  t.after(subscribeCardActionTrail(() => { latest = view(); }));
  for (const stage of ['chunk', 'readback']) {
    const writer = save();
    Object.assign(writer.check, { issue: 'refused', stage });
    writer.finish({ ok: false, reason: 'failed' });
    assert.equal(issue(), 'refused');
    assert.equal(install(latest), 'Playback matches. Keep the original project until the layout is verified.');
    assert.equal(latest.differenceCopy, install(latest));
    assert.deepEqual(latest.capabilities, ordinary.capabilities);
    assert.equal(view(project, connected, { switchingCard: true }).layoutNotice, undefined);
    assert.equal(view(project, connected, { isProjectLifecycleMarkerCurrent: () => false }).layoutNotice, undefined);
    assert.equal(view(project, { ...connected, readiness: { ...status, projectHead: 'observed' } }).layoutNotice, latest.layoutNotice);
    assert.equal(issue(connected, { ...lifecycle, generation: 5 }), '');
    assert.equal(issue(connected, { ...lifecycle, editedRevision: 1 }), '');
    assert.equal(view({ ...project, origin: { kind: 'card-partial', cardId: status.cardId } }).differenceCopy,
      'Playback matches. This copy lacks the original artwork.');
    assert.equal(view(project, { ...connected, readiness: { ...status, projectName: 'Other' } }).differenceCopy, 'The project names differ.');
    assert.equal(install(view(project, { ...connected, state: 'reconnecting' })), '');
    assert.equal(install(view(project, { ...connected, readiness: { ...status, provisionalSetup: true } })), 'This card has a temporary light setup.');
    for (const change of [
      { reason: 'found-unpaired' }, { validatedBootId: 'other' }, { expectedCard: { id: 'lw-other' } },
      { readiness: { ...status, projectId: 'other' } }, { readiness: { ...status, identityValid: false } },
      { readiness: { ...status, projectFingerprint: 'b'.repeat(16) } }, { readiness: { ...status, projectRevision: 1 } },
    ]) assert.equal(view(project, { ...connected, ...change }).layoutNotice, undefined);
  }
  save().finish({ ok: false, reason: 'too-big' });
  assert.match(install(latest), /Playback matches.*did not fit/);
  save().finish({ ok: false, reason: 'svg-protected' });
  assert.equal(issue(), 'svg-protected');
  const partial = view({ ...project, origin: { kind: 'card-partial', cardId: status.cardId } });
  assert.match(install(partial), /Playback saved.*previous layout.*SVG/);
  assert.equal(partial.differenceCopy, install(partial));
  assert.deepEqual(partial.capabilities, ordinary.capabilities);
  save().finish({ ok: true, verifiedHead: 'b'.repeat(64) });
  assert.deepEqual(latest, ordinary);
  assert.doesNotMatch(JSON.stringify(readCardActionTrail()), /generation/i);
});

test('matching playback from the card is still missing the original drawing', () => {
  const project = { id: 'art', revision: 1, fingerprint: 'aaa', origin: { kind: 'card-partial', cardId: 'lw-one' },
    layout: { strips: [{ name: 'Strip 1', pathData: 'M 80 100 L 600 100' }] } };
  const view = deriveCardSessionView({ link, project });
  assert.equal(view.draft.relationship, 'matches');
  assert.equal(view.capabilities.installedControl, true);
  assert.equal(view.differenceCopy, 'Playback matches. This copy lacks the original artwork.');
  assert.equal(view.draft.partial, true);
  const complete = deriveCardSessionView({ link, project: { ...project, layout: { svgText: '<svg/>' } } });
  assert.equal(complete.differenceCopy, 'Studio and the card match.');
  assert.equal(deriveCardSessionView({ link, project: { ...project, fingerprint: 'bbb' } }).draft.relationship, 'differs');
});

test('the installed status line stays in place when the card reports the open title late', () => {
  const setup = readFileSync(new URL('../v3/lw-setup.jsx', import.meta.url), 'utf8');
  const start = setup.indexOf('const cardOnly =');
  const title = new Function('displaySession', 'installedHome', 'installedProjectOpen', 'rememberedInstalled',
    'projectDisplayName', 'openProjectName', setup.slice(start, setup.indexOf('const studioCount =', start))
      + '\nreturn separateTitle ? cardTitle : "";');
  const project = { id: 'art', name: 'Mandala Test', fingerprint: 'bbb' };
  const row = (name, { open = true, remembered = false, installed = true } = {}) => {
    const session = deriveCardSessionView({ link, project, status: { ...link.readiness, projectName: name } });
    assert.equal(session.draft.relationship, 'differs');
    return title(session, installed, open, remembered, project.name, project.name);
  };
  assert.equal(row(''), 'Installed project');
  assert.equal(row('Mandala Test'), 'Mandala Test');
  assert.equal(row('Original Mandala'), 'Original Mandala');
  assert.equal(row('Other', { open: false }), '');
  assert.equal(row('Remembered', { remembered: true }), '');
  assert.equal(row('Missing', { installed: false }), '');
});

test('a matching title never establishes a match or carries across an installation on the same boot', () => {
  const project = { id: 'art', name: 'Mandala Test' };
  const live = { ...link, readiness: { ...link.readiness, projectHead: 'latest' } };
  const view = change => deriveCardSessionView({
    link: live, project, status: { ...live.readiness, projectName: 'Mandala Test', ...change },
  });
  assert.equal(view({}).installation.name, 'Mandala Test');
  assert.equal(view({}).differenceCopy, 'Studio can’t confirm that these copies match.');
  assert.equal(view({}).capabilities.draftEdit, false);
  for (const change of [
    { cardId: 'lw-other' }, { bootId: 'another' }, { projectId: 'other' }, { projectId: '' },
    { piece: { id: 'other' } }, { projectRevision: 2 }, { projectFingerprint: 'bbb' }, { projectHead: 'old' },
  ]) assert.equal(view(change).installation.name, 'Installed project', JSON.stringify(change));
});

test('saving reviews current installed output counts, never stale discovery counts', async () => {
  const { reviewCardOutputs } = await import('./cardSessionView.js');
  const outputs = [[16, 155], [15, 127], [18, 126], [17, 145]].map(([pin, pixels]) => ({ pin, pixels }));
  const project = { id: 'art', portRoles: [{ pin: 15, pixelCount: 127, role: 'strip' }] };
  const live = { ...link, readiness: { ...link.readiness, outputs } };
  const session = deriveCardSessionView({ link: live, project });
  const reviewed = reviewCardOutputs(session, 'install-project');
  assert.deepEqual(reviewed, outputs);
  assert.equal(reviewed.reduce((sum, output) => sum + output.pixels, 0), 553);
  assert.equal(reviewCardOutputs(session, 'discover'), null);
  for (const change of [{ validatedBootId: 'old' }, { state: 'reconnecting' }, { expectedCard: { id: 'lw-other' } }]) {
    const stale = deriveCardSessionView({ link: { ...live, ...change }, project });
    assert.equal(reviewCardOutputs(stale, 'install-project'), null);
  }
});

for (const state of ['connected-direct', 'connected-bridge']) {
  test(`${state} follows same-boot output changes in both directions without a Card page reload`, () => {
    const view = (latest, cached) => deriveCardSessionView({
      link: { ...link, state, validatedBootId: 'boot1', readiness: output(latest) },
      status: output(cached),
    });
    const local = view('local', 'external');
    // A selected local look does not establish that it is playing on the LEDs.
    assert.deepEqual(local.playback, { source: 'local', state: 'unknown', patternId: 'fire' });
    const external = view('external', 'local');
    assert.equal(external.playback.source, 'external');
    assert.equal(external.playback.state, 'externally-driven');
    assert.deepEqual(local.capabilities, external.capabilities);
    assert.equal(local.capabilities.installedControl, true);
  });
}

test('normalized readiness and raw readiness report genuine external output before playlist state', () => {
  for (const source of ['external', 'artnet', 'e131', 'local']) {
    const raw = { ...output(source), app: 'Lightweaver', firmwareVersion: '1.0', buildId: 'build1',
      playlist: { configured: true, playing: true, patternId: 'ocean' } };
    const normalized = normalizeCardReadiness(raw);
    assert.equal(normalized.identityValid, true);
    for (const readiness of [raw, normalized]) {
      const { playback } = deriveCardSessionView({ link: { ...link, readiness } });
      assert.equal(playback.source, source);
      assert.equal(playback.state, source === 'local' ? 'playing' : 'externally-driven');
    }
  }
});

test('the Card page status can fill a missing source only for this card and boot', () => {
  const status = output('external');
  assert.equal(deriveCardSessionView({ link, status }).playback.state, 'externally-driven');
  for (const old of [{ ...status, cardId: 'lw-other' }, { ...status, bootId: 'previous' }]) {
    assert.equal(deriveCardSessionView({ link, status: old }).playback.state, 'unknown');
  }
});

test('stale or unverified output cannot claim playback from a ping or a cached status', () => {
  const status = { ...output('external'), playlist: { playing: true, patternId: 'ocean' } };
  const live = { ...link, readiness: status };
  for (const observation of [
    { ...live, state: 'reconnecting' },
    { ...live, state: 'revalidating' },
    { ...live, validatedBootId: 'previous' },
    { ...live, expectedCard: { id: 'lw-other' } },
    { ...live, readiness: { ...status, bootId: '' } },
    { ...live, readiness: { ...status, cardId: 'lw-other' } },
    { ...live, readiness: { ...status, identityValid: false } },
  ]) {
    const view = deriveCardSessionView({ link: observation, status });
    assert.deepEqual(view.playback, { source: '', state: 'unknown', patternId: '' });
  }
});

test('safe mode reports a fault even when the last source was external', () => {
  const readiness = { ...output('external'), safeMode: true, playlist: { playing: true } };
  const view = deriveCardSessionView({ link: { ...link, readiness }, status: output('external') });
  assert.equal(view.playback.state, 'fault');
  assert.equal(view.capabilities.installedControl, false);
  assert.equal(view.summaryCode, 'RECOVERY_REQUIRED');
});

test('missing boot and stale status never grant authority or playback claims',()=>{assert.equal(deriveCardSessionView({link:{...link,readiness:{...link.readiness,bootId:''}}}).capabilities.installedControl,false); assert.equal(deriveCardSessionView({link,status:{cardId:'lw-other',bootId:'old',playlist:{playing:true}}}).playback.state,'unknown');});
test('an adapter name, a new local title and a stale card never stand in for the installed name', () => {
  const project = { id: 'art', name: 'New studio title', revision: 1, fingerprint: 'aaa' };
  const namedCard = { ...link, card: { ...link.card, name: 'Workshop controller' } };
  assert.equal(deriveCardSessionView({ link: namedCard, project }).installation.name, 'Installed project');
  const namedProject = { ...namedCard, readiness: { ...link.readiness, projectName: 'Old card title' } };
  const renamed = deriveCardSessionView({ link: namedProject, project });
  assert.equal(renamed.installation.name, 'Old card title');
  assert.equal(renamed.differenceCopy, 'The project names differ.');
  assert.equal(deriveCardSessionView({ link: { ...namedProject, state: 'reconnecting' }, project }).differenceCopy, '');
});

test('a change to the open project takes precedence over the last installed fingerprint', () => {
  const observed = { ...link, readiness: { ...link.readiness, requestedPixels: 5 } };
  const snapshot = { id: 'art', revision: 1, fingerprint: 'aaa', totalPixels: 5 };
  for (const project of [
    { ...snapshot, totalPixels: 6 },
    { ...snapshot, syncedFingerprint: 'aaa', liveFingerprint: 'bbb' },
  ]) {
    const view = deriveCardSessionView({ link: observed, project });
    assert.equal(view.capabilities.installedControl, true);
    assert.equal(view.draft.relationship, 'differs');
    assert.equal(view.capabilities.draftEdit, false);
  }
});

test('a later count from this exact installation prevents a contradictory match', () => {
  const project = { id: 'art', revision: 4, fingerprint: 'f'.repeat(32),
    layout: { strips: [{ pixelCount: 27 }, { pixelCount: 17 }] } };
  const readiness = { ...link.readiness, projectRevision: 4, projectFingerprint: project.fingerprint, projectHead: 'latest' };
  const status = { ...readiness, outputs: [{ pin: 18, pixels: 41 }], led: { pixels: 41 } };
  for (const state of ['connected-direct', 'connected-bridge']) {
    const live = { ...link, state, readiness };
    const view = deriveCardSessionView({ link: live, project, status });
    assert.match(view.differenceCopy, /light counts/i);
    assert.equal(view.draft.relationship, 'differs');
    assert.deepEqual(view.draft.changedDomains, ['wiring']);
    assert.equal(view.capabilities.draftEdit, false);
    assert.equal(view.capabilities.installedControl, true);
    assert.deepEqual(view.installation.outputs, status.outputs);
    assert.equal(view.installation.pixels, 41);
    for (const change of [{ cardId: 'other' }, { bootId: 'old' }, { projectId: 'other' },
      { projectRevision: 3 }, { projectFingerprint: 'a'.repeat(32) }, { projectHead: 'old' },
      { identityValid: false }, { piece: { id: 'other' } }, { projectFingerprint: '' }]) {
      const stale = deriveCardSessionView({ link: live, project, status: { ...status, ...change } });
      assert.deepEqual(stale.draft.changedDomains, [], JSON.stringify(change));
      assert.deepEqual(stale.installation.outputs, [], JSON.stringify(change));
      assert.equal(stale.installation.pixels, 0, JSON.stringify(change));
    }
    const newer = deriveCardSessionView({ link: { ...live, readiness: { ...readiness, led: { pixels: 44 } } },
      project, status });
    assert.equal(newer.draft.relationship, 'matches', 'a newer count on the link supersedes a cached one');
    assert.equal(newer.installation.pixels, 44);
    assert.deepEqual(newer.installation.outputs, []);
  }
  const normalized = normalizeCardReadiness({ ...readiness, app: 'Lightweaver', buildId: 'release', firmwareVersion: '1.9.1' });
  const normalizedView = change => deriveCardSessionView({ link: { ...link, readiness: normalized }, project, status: { ...status, ...change } });
  assert.equal(normalizedView({}).installation.pixels, 41);
  assert.equal(normalizedView({ projectRevision: 3 }).installation.pixels, 0);
  assert.equal(normalizedView({ projectFingerprint: '' }).installation.pixels, 0);
  const latest = { ...link, readiness: status };
  const lifecycle = deriveCardLifecycle({ link: latest, project: { ...project, totalPixels: 41 } });
  assert.equal(lifecycle.state, 'ready');
  assert.match(deriveCardSessionView({ link: latest, project, lifecycle }).differenceCopy, /light counts/i);
});

test('the card summary compares 553 addressed lights, excluding the 155 mirrored positions', () => {
  const strips = [155, 127, 126, 145].map((pixelCount, index) => ({ id: 's' + index, pixelCount }));
  strips.push({ id: 'twin', twinOf: 's0', pixelCount: 155 });
  const project = { id: 'art', revision: 1, fingerprint: 'a'.repeat(32), layout: { strips } };
  const live = { ...link, readiness: { ...link.readiness, projectFingerprint: project.fingerprint } };
  const status = { ...live.readiness, led: { pixels: 553 } };
  const mirrored = deriveCardSessionView({ link: live, project, status });
  assert.equal(mirrored.draft.relationship, 'matches');
  assert.equal(mirrored.installation.pixels, 553);
  const more = { ...status, led: { pixels: 708 } };
  assert.match(deriveCardSessionView({ link: live, project, status: more }).differenceCopy, /light counts/i);
});
test('installed facts carry exact observation outputs and never take stale status outputs',()=>{
  const observed = {...link,readiness:{...link.readiness,outputs:[{pin:18,pixels:41}],projectName:'Installed art'}};
  const view = deriveCardSessionView({link:observed,project:{id:'draft',totalPixels:55},status:{cardId:'lw-other',bootId:'old',outputs:[{pin:18,pixels:99}]}});
  assert.equal(view.installation.name,'Installed art');
  assert.equal(view.installation.outputs[0].pixels,41);
  assert.deepEqual(deriveCardSessionView({link,status:{cardId:'lw-other',bootId:'old',outputs:[{pixels:99}]}}).installation.outputs,[]);
});
test('an untouched starter draft is not "a draft that differs"', () => {
  // A phone that remembers the card but never opened a design holds only the
  // starter. Telling a client "Your draft differs" about work they never made
  // is a false alarm on a healthy card.
  const v = deriveCardSessionView({ link, project: { id: 'starter', fingerprint: 'bbb', layout: { starterPending: true } } });
  assert.equal(v.draft.relationship, 'none');
  assert.equal(v.differenceCopy, '');
});
test('a renamed or edited starter is owner work, not an untouched starter', async () => {
  const { createProjectLifecycle, markEdited } = await import('./projectLifecycle.js');
  const project = { id: 'starter', fingerprint: 'bbb', layout: { starterPending: true } };
  const fresh = deriveCardSessionView({ link, project, projectLifecycle: createProjectLifecycle() });
  assert.equal(fresh.draft.relationship, 'none');
  const edited = deriveCardSessionView({ link, project, projectLifecycle: markEdited(createProjectLifecycle()) });
  assert.equal(edited.draft.relationship, 'differs');
  assert.notEqual(edited.differenceCopy, '');
});

// L1 (bench card, 2026-11-23): Card Home said "Your draft matches the
// installed project" about a draft opened with one of the card's six looks.
test('never says the draft matches while the card\'s look list could not be read whole', async () => {
  const { noteCardLooksUnreadable, noteCardLooksReadWhole, resetCardLookReadState } = await import('./cardLookReadState.js');
  const project = { id: 'art', revision: 1, fingerprint: 'aaa' };
  const before = deriveCardSessionView({ link, project });
  assert.equal(before.draft.relationship, 'matches', 'fixture: the draft matches by fingerprint');
  noteCardLooksUnreadable('lw-one');
  const after = deriveCardSessionView({ link, project });
  assert.notEqual(after.draft.relationship, 'matches');
  assert.doesNotMatch(after.differenceCopy, /Studio and the card match/);
  noteCardLooksReadWhole('lw-one');
  assert.equal(deriveCardSessionView({ link, project }).draft.relationship, 'matches', 'a whole read restores it');
  resetCardLookReadState();
});
