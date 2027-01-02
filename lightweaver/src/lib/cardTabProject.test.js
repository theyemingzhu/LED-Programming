import assert from 'node:assert/strict';
import test from 'node:test';
import { cardProjectFingerprint } from './cardProjectResolver.js';
import { openVerifiedTabCopy } from './cardTabProject.js';
import { createDefaultProject } from './projectModel.js';
import { layoutBackupFromProject } from './cardLayoutBackup.js';
import { createProjectEnvelope, validateProjectEnvelope } from './projectRepository.js';

function tab() {
  const project = createDefaultProject();
  project.id = 'lwproj-tree';
  project.name = 'Tree';
  project.layout.starterPending = false;
  const remote = { id: 'online-tree', embeddedProjectId: project.id, document: structuredClone(project) };
  const cardId = 'lw-aabbccddeeff';
  project.devices.standaloneController.defaultLook.patternId = 'ocean';
  project.origin = { kind: 'card-partial', cardId };
  project.cardBinding = { cardId, projectRevision: 7 };
  const readiness = {
    app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.0.0', buildId: 'a'.repeat(40),
    cardId, bootId: 'sky', runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true,
    projectId: project.id, projectHead: 'b'.repeat(40), projectRevision: 7, projectFingerprint: cardProjectFingerprint(project),
  };
  const link = { state: 'connected-direct', card: { id: cardId }, validatedBootId: readiness.bootId, readiness };
  const records = [{ id: 'local-tree', project }];
  const calls = [];
  const marker = { generation: 3, revision: 0 };
  const options = {
    remote, link, readBrowserProjects: () => structuredClone(records),
    canApply: () => true, stillCurrent: () => true, verifyTarget: async () => true,
    openPieceItem: async (item, checks) => {
      if (!checks.canApply()) return { ok: false, reason: 'cancelled' };
      calls.push(item);
      return { ok: true, project: item.raw.project, marker };
    },
    onMatchedProjectVerified: ({ evidence, expectedMarker }) => {
      assert.equal(expectedMarker, marker);
      assert.equal(evidence.projectFingerprint, readiness.projectFingerprint);
      calls.push('verified');
      return { ok: true };
    },
  };
  return { options, records, calls };
}

test('a tab opens the exact local Ocean copy instead of a different same-ID online Tree', async () => {
  const { options, records, calls } = tab();
  const before = structuredClone(options.remote);
  const result = await openVerifiedTabCopy(options);
  assert.equal(result.source, 'browser');
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ source: 'device', raw: records[0] }, 'verified']);
  assert.deepEqual(options.remote, before);
});

test('a tab leaves the library path intact for identical, unproved, ambiguous or unrelated copies', async () => {
  for (const change of [
    ({ remote }, [local]) => { remote.document = local.project; },
    ({ remote }) => { remote.document.id = 'other'; },
    ({ link }) => { link.validatedBootId = 'prior'; },
    ({ link }) => { link.readiness.projectRevision = null; },
    ({ link }) => { link.readiness.projectHead = ''; },
    ({ link }) => { link.readiness.projectFingerprint = 'c'.repeat(64); },
    ({ link }) => { link.readiness.outputReady = false; },
    (_, records) => records.push({ ...records[0], id: 'second' }),
    (_, records) => records.splice(0),
    (_, [local]) => { local.project.cardBinding.cardId = 'lw-112233445566'; },
    (_, [local]) => { local.project.origin.cardId = 'lw-112233445566'; },
    (_, [local]) => { local.project.origin = { kind: 'artwork-readonly' }; },
  ]) {
    const { options, records, calls } = tab();
    change(options, records);
    assert.equal(await openVerifiedTabCopy(options), null, String(change));
    assert.deepEqual(calls, []);
  }
});

function withLayout() {
  const { options, records, calls } = tab();
  const status = options.link.readiness;
  status.projectHead = 'b'.repeat(64);
  const project = structuredClone(records[0].project);
  project.backup = { kind: 'layout-only' };
  const copy = { project, projectId: status.projectId, head: status.projectHead };
  records[0].project.devices.standaloneController.defaultLook.patternId = 'fire';
  options.saved = { ok: true, snapshot: { project: { id: 'another' } } };
  options.readLayout = async () => copy;
  options.openLayout = async (found, selected, current) => {
    assert.equal(selected, options.link);
    if (!current()) return { ok: false, reason: 'card-project-mismatch' };
    calls.push(found);
    return { ok: true, source: 'backup' };
  };
  return { options, records, calls, copy };
}

test('a deliberate switch may open an exact verified layout without associating the same-ID cloud drawing', async () => {
  const { options, calls, copy } = withLayout();
  const original = structuredClone(options.remote);
  assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
  assert.deepEqual(calls, [copy]);
  assert.deepEqual(options.remote, original);
});

test('the card store is not a substitute for unsaved work, an ambiguous library or unverified playback', async () => {
  for (const change of [
    ({ options }) => { options.saved.ok = false; },
    ({ options }) => { options.saved.snapshot.project.id = options.link.readiness.projectId; },
    ({ options }) => { options.link.validatedBootId = 'old'; },
    ({ options }) => { options.link.readiness.projectHead = ''; },
    ({ options }) => { options.link.readiness.projectRevision = null; },
    ({ options }) => { options.link.readiness.commandReady = false; },
    ({ options }) => { options.link.readiness.safeMode = true; },
    ({ options }) => { options.link.readiness.wifi = { transitionPending: true }; },
    ({ copy }) => { copy.head = 'c'.repeat(64); },
    ({ copy }) => { copy.projectId = 'other'; },
    ({ copy }) => { copy.project.origin.cardId = 'other'; },
    ({ copy }) => { copy.project.cardBinding.cardId = 'other'; },
    ({ copy }) => { copy.project.backup.kind = 'full'; },
    ({ copy }) => { copy.project.devices.standaloneController.defaultLook.patternId = 'fire'; },
    ({ records, copy }) => { records.splice(0, 1, ...['one', 'two'].map(id => ({ id, project: copy.project }))); },
  ]) {
    const fixture = withLayout();
    change(fixture);
    assert.equal(await openVerifiedTabCopy(fixture.options), null, String(change));
    assert.deepEqual(fixture.calls, []);
  }
});

function twoReceipts() {
  const fixture = withLayout();
  const bound = structuredClone(fixture.copy.project);
  delete bound.backup;
  const original = structuredClone(bound);
  delete original.cardBinding;
  fixture.records.splice(0, 1, { id: 'bound', project: bound }, { id: 'original', project: original });
  return fixture;
}

test('two partial copies differing only by the verified binding use the independent card layout, never either record', async () => {
  for (const reverse of [false, true]) {
    const { records, calls, copy, options } = twoReceipts();
    if (reverse) records.reverse();
    const originals = structuredClone(records);
    assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
    assert.deepEqual(calls, [copy]);
    assert.deepEqual(records, originals);
  }
});

test('two receipts never disambiguate different artwork, another revision or a changed browser record', async () => {
  for (const change of [
    rows => { rows[1].project.layout.svgText = '<svg/>'; },
    rows => { rows[1].project.origin = null; },
    rows => { rows[1].project.origin.cardId = 'other'; },
    rows => { rows[0].project.cardBinding.projectRevision++; },
    rows => { rows[0].project.cardBinding.cardId = 'other'; },
    rows => { rows[1].id = rows[0].id; },
    rows => { rows.push({ id: 'third', project: rows[1].project }); },
  ]) {
    const { options, records, calls } = twoReceipts();
    change(records);
    assert.equal(await openVerifiedTabCopy(options), null, String(change));
    assert.deepEqual(calls, []);
  }
  // A rename changes the runtime fingerprint, leaving one exact local record.
  {
    const { options, records, calls } = twoReceipts();
    records[1].project.name = 'Different name';
    assert.equal((await openVerifiedTabCopy(options)).source, 'browser');
    assert.equal(calls[0].raw.id, 'bound');
  }
  for (const change of [rows => rows.pop(), rows => { rows[0].updatedAt = 123; }]) {
    const { options, records, calls, copy } = twoReceipts();
    options.readLayout = async () => { change(records); return copy; };
    assert.equal((await openVerifiedTabCopy(options))?.reason, 'card-project-mismatch');
    assert.deepEqual(calls, []);
  }
});

function repeatedPartials() {
  const fixture = withLayout();
  const { options, records, copy } = fixture;
  const status = options.link.readiness;
  Object.assign(status, { bootId: 'power-return', resetReason: 1, projectRevision: 20 });
  Object.assign(options.link, { host: 'lightweaver-eeff.local', validatedBootId: status.bootId });
  options.remote.document.layout.svgText = '<svg/>';
  options.remote.document.devices.standaloneController.led.brightnessLimit = 0.45;
  const original = structuredClone(copy.project);
  delete original.backup;
  delete original.cardBinding;
  original.layout.svgText = '';
  original.origin.at = 1;
  original.devices.standaloneController.defaultLook.patternId = 'plasma';
  original.devices.standaloneController.led.brightnessLimit = 0.53;
  copy.project = layoutBackupFromProject(original, { at: 2 });
  status.projectFingerprint = cardProjectFingerprint(original);
  for (const at of [10, 20, 30]) {
    const project = structuredClone(original);
    project.origin.at = at;
    project.cardBinding = { cardId: status.cardId, projectRevision: 20, at: at + 1 };
    records.push({ id: 'partial-' + at, createdAt: at, updatedAt: at, project });
  }
  return fixture;
}

function illustratedBackup() {
  const fixture = repeatedPartials();
  const { options, records, copy } = fixture;
  options.tabView = {};
  records.shift();
  for (const row of records) row.project.cardBinding.projectRevision = 18;
  const project = structuredClone(copy.project);
  delete project.origin;
  project.cardBinding = { cardId: options.link.card.id, projectRevision: 18 };
  project.layout.svgText = '<svg viewBox="0 0 3 4"><path d="M0 0L3 4"/></svg>';
  project.layout.layers = [{ layerId: 'leaf', name: 'Leaf', pathData: 'M0 0L3 4', svgLength: 5 }];
  project.layout.layerOrder = [{ type: 'layer', id: 'leaf' }];
  const saved = validateProjectEnvelope(createProjectEnvelope(layoutBackupFromProject(project)));
  copy.project = structuredClone(saved.project);
  copy.head = options.link.readiness.projectHead = saved.contentHash;
  return fixture;
}

test('a tab opens the exact illustrated card layout independently of older unillustrated partials', async () => {
  const { options, records, copy, calls } = illustratedBackup();
  const before = structuredClone({ records, copy, remote: options.remote });
  const open = options.openLayout;
  options.openLayout = (...args) => {
    assert.deepEqual(args[4], { passiveView: true });
    return open(...args);
  };
  assert.equal(cardProjectFingerprint(copy.project), options.link.readiness.projectFingerprint);
  assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].head, copy.head);
  assert.equal(calls[0].project.cardBinding, undefined);
  assert.deepEqual(calls[0].project.layout, copy.project.layout);
  assert.deepEqual({ records, copy, remote: options.remote }, before);
});

test('an illustrated tab still rejects local artwork, another card, a stale head or different playback', async () => {
  for (const change of [
    ({ records }) => { records[0].project.layout.svgText = '<svg/>'; },
    ({ records }) => { records[1].project.layout.layers = [{ layerId: 'draft' }]; },
    ({ records }) => { records[1].project.origin.cardId = 'other'; },
    ({ records }) => { records[1].project.cardBinding.cardId = 'other'; },
    ({ copy }) => { copy.project.cardBinding.cardId = 'other'; },
    ({ copy }) => { copy.head = 'c'.repeat(64); },
    ({ copy }) => { copy.project.devices.standaloneController.led.brightnessLimit = 0.45; },
    ({ options }) => { options.link.validatedBootId = 'prior'; },
    ({ options }) => { options.saved.ok = false; },
    ({ options }) => { delete options.tabView; },
  ]) {
    const { options, records, copy, calls } = illustratedBackup();
    change({ options, records, copy });
    const before = structuredClone(records);
    assert.equal(await openVerifiedTabCopy(options), null, String(change));
    assert.deepEqual(calls, []);
    assert.deepEqual(records, before);
  }
});

function editedCopies() {
  const fixture = repeatedPartials();
  const { options, records } = fixture;
  options.tabView = {};
  records[1].project.layout.svgText = '<svg width="100"/>';
  records[2].project.layout.svgText = '<svg width="200"/>';
  records[1].updatedAt++;
  records[2].updatedAt++;
  records[3].project.cardBinding.projectRevision = 18;
  records[3].project.devices.standaloneController.defaultLook.patternId = 'fire';
  return fixture;
}

test('a pressed tab can view the exact independent layout despite conflicting local edits', async () => {
  for (const receipt of [null, 18, 20]) {
    const { options, records, calls, copy } = editedCopies();
    if (receipt !== null) copy.project.cardBinding = { cardId: options.link.card.id, projectRevision: receipt, at: 1 };
    const before = structuredClone({ records, remote: options.remote, copy });
    assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].head, copy.head);
    assert.equal(calls[0].project.cardBinding, undefined);
    assert.deepEqual({ records, remote: options.remote, copy }, before);
  }
});

test('an exact installed layout can omit a binding or predate a revision reset and shared local metadata', async () => {
  for (const rows of ['none', 'pair', 'repeated']) {
    const { options, records, copy, calls } = repeatedPartials();
    options.tabView = {};
    options.link.readiness.projectRevision = 0;
    copy.project.cardBinding = { cardId: options.link.card.id, projectRevision: 18, at: 1 };
    delete copy.project.origin;
    if (rows === 'none') records.splice(1);
    if (rows === 'pair') {
      records.splice(3);
      records[2].project.origin.at = records[1].project.origin.at;
      delete records[2].project.cardBinding;
    }
    for (const { project } of records.slice(1)) {
      project.layout.migrationWarnings = ['browser only'];
      if (project.cardBinding) project.cardBinding.projectRevision = 0;
    }
    const before = structuredClone({ records, copy });
    assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
    assert.equal(calls[0].project.cardBinding, undefined);
    assert.deepEqual(calls[0].project.layout.migrationWarnings, copy.project.layout.migrationWarnings);
    assert.deepEqual({ records, copy }, before);
  }
});

test('a passive layout cannot contradict the present light count or other installed evidence', async () => {
  for (const change of [
    ({ options }) => { options.link.readiness.requestedPixels = 41; },
    ({ copy }) => { copy.project.cardBinding = { cardId: 'other', projectRevision: 20 }; },
    ({ copy }) => { copy.project.devices.standaloneController.led.brightnessLimit = 0.45; },
    ({ copy }) => { copy.head = 'f'.repeat(64); },
    ({ copy }) => { copy.project.id = 'other'; },
    ({ copy }) => { copy.project.layout.svgText = '<svg/>'; },
    ({ options }) => { options.readLayout = async () => null; },
    ({ options }) => { options.link.readiness.projectRevision = null; },
    ({ options }) => { options.link.validatedBootId = 'prior'; },
    ({ options }) => { options.link.readiness.projectHead = ''; },
    ({ options }) => { options.saved.ok = false; },
    ({ options }) => { options.readBrowserProjects = () => null; },
  ]) {
    const fixture = editedCopies();
    change(fixture);
    assert.equal(await openVerifiedTabCopy(fixture.options), null, String(change));
    assert.deepEqual(fixture.calls, []);
  }
});

test('a rival controller stops the passive view before reading', async () => {
  const { options, calls } = editedCopies();
  options.link.readiness.controller = { active: true };
  options.readLayout = () => assert.fail('must not start a layout read');
  assert.deepEqual(await openVerifiedTabCopy(options), { ok: false, reason: 'card-project-mismatch' });
  assert.deepEqual(calls, []);
});

test('a change even in a stale local row stops a pending passive view', async () => {
  const { options, records, copy, calls } = editedCopies();
  options.readLayout = async () => { records[3].updatedAt++; return copy; };
  assert.equal((await openVerifiedTabCopy(options))?.reason, 'card-project-mismatch');
  assert.deepEqual(calls, []);
});

test('repeated clean partials open only the independently verified layout on a new boot', async () => {
  for (const reverse of [false, true]) {
    const { options, records, calls, copy } = repeatedPartials();
    if (reverse) records.reverse();
    const before = structuredClone({ records, remote: options.remote });
    assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
    assert.deepEqual(calls, [copy]);
    assert.deepEqual({ records, remote: options.remote }, before);
  }
});

test('a fresh pickup adds an unbound partial with empty starter fields, never a destination', async () => {
  for (const noOrigin of [false, true]) {
    const { options, records, calls, copy } = repeatedPartials();
    if (noOrigin) delete copy.project.origin;
    delete records[1].project.cardBinding;
    delete records[3].project.cardBinding;
    Object.assign(records[1].project.layout, { svgText: null, stripCountOverrides: {}, stripDensities: {}, sectionFamilies: [] });
    const before = structuredClone(records);
    assert.deepEqual(await openVerifiedTabCopy(options), { ok: true, source: 'backup' });
    assert.deepEqual(calls, [copy]);
    assert.deepEqual(records, before);
  }
});

test('a changed, edited or unrelated partial never justifies a layout read', async () => {
  for (const change of [
    row => { row.updatedAt++; },
    row => { row.id = 'partial-10'; },
    row => { row.project.origin.cardId = 'other'; },
    row => { row.project.cardBinding.cardId = 'other'; },
    row => { row.project.cardBinding.projectRevision = 18; },
    (_, rows) => { for (const row of rows) delete row.project.cardBinding; },
    row => { row.project.layout.sectionFamilies = [{ id: 'family' }]; },
    row => { row.project.layout.svgText = '<svg/>'; },
    row => { row.project.layout.backgroundImage = 'drawing'; },
    row => { row.project.layout.layers = [{ id: 'other' }]; },
    row => { row.project.layout.viewBox = '0 0 9 18'; },
  ]) {
    const { options, records, calls } = repeatedPartials();
    change(records[2], records);
    options.readLayout = () => assert.fail(String(change));
    assert.equal(await openVerifiedTabCopy(options), null, String(change));
    assert.deepEqual(calls, []);
  }
});

test('even identical partials require a matching, independently readable head and full layout', async () => {
  for (const change of [
    ({ options }) => { options.readLayout = async () => null; },
    ({ options }) => { options.readBrowserProjects = () => null; },
    ({ options }) => { options.link.validatedBootId = 'previous'; },
    ({ copy }) => { copy.head = 'd'.repeat(64); },
    ({ copy }) => { copy.project.id = 'another'; },
    ({ copy }) => { copy.project.layout.viewBox = '0 0 9 18'; },
    ({ copy }) => { copy.project.layout.svgText = '<svg/>'; },
    ({ copy }) => { copy.project.origin.cardId = 'other'; },
    ({ copy, options }) => { copy.project.cardBinding = { cardId: options.link.card.id, projectRevision: 18 }; },
    ({ copy }) => { copy.project.devices.standaloneController.led.brightnessLimit = 0.45; },
  ]) {
    const fixture = repeatedPartials();
    change(fixture);
    assert.equal(await openVerifiedTabCopy(fixture.options), null, String(change));
    assert.deepEqual(fixture.calls, []);
  }
});

test('a switch must stay current, unowned and unchanged through the layout read and replacement', async () => {
  for (const change of [
    fixture => { fixture.edited = true; },
    fixture => { fixture.switched = true; },
    fixture => { fixture.storageMissing = true; },
    ({ options }) => { options.link.readiness.controller = { active: true }; },
    ({ options }) => { options.link.readiness.controller = { busy: true }; },
    ({ options }) => { options.link.readiness.bootId = options.link.validatedBootId = 'different'; },
    ({ options }) => { options.link.readiness.projectRevision++; },
    ({ options }) => { options.link.readiness.projectHead = 'c'.repeat(64); },
    ({ records }) => { records.pop(); },
    ({ records }) => { records[1].updatedAt++; },
    ({ records }) => { records[1].project.layout.svgText = '<svg/>'; },
  ]) {
    for (const step of ['readLayout', 'openLayout']) {
      const fixture = repeatedPartials();
      fixture.options.canApply = () => !fixture.edited;
      fixture.options.stillCurrent = () => !fixture.switched;
      fixture.options.readBrowserProjects = () => fixture.storageMissing ? null : structuredClone(fixture.records);
      const original = fixture.options[step];
      fixture.options[step] = (...args) => { change(fixture); return original(...args); };
      assert.equal((await openVerifiedTabCopy(fixture.options))?.reason, 'card-project-mismatch', String(change));
      assert.deepEqual(fixture.calls, []);
    }
  }
});

test('a pending edit of the installed design never opens its older card copy', async () => {
  const { options, calls } = withLayout();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const getItem = key => key === 'lw_keep_on_piece_v1' ? JSON.stringify([options.link.readiness.projectId]) : null;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem } });
  try {
    options.readLayout = () => assert.fail('a pending local edit cannot start a fallback read');
    assert.equal(await openVerifiedTabCopy(options), null);
    assert.deepEqual(calls, []);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});

test('a new switch, edit or browser match during the card store read blocks the replacement', async () => {
  for (const change of [
    options => { options.changed = true; },
    (_, records, copy) => { records[0].project = copy.project; },
  ]) {
    const { options, records, calls, copy } = withLayout();
    options.canApply = () => !options.changed;
    options.readLayout = async () => { change(options, records, copy); return copy; };
    assert.equal((await openVerifiedTabCopy(options))?.ok, false);
    assert.deepEqual(calls, []);
  }
});

test('edits to the browser record or the workspace during a tab open cancel before replacement', async () => {
  for (const mutate of [
    (_, [local]) => { local.project.layout.backgroundImage = 'new drawing'; },
    (_, records) => records.push({ ...records[0], id: 'another-copy' }),
    (guard) => { guard.current = false; },
  ]) {
    const { options, records, calls } = tab();
    const guard = { current: true };
    options.canApply = () => guard.current;
    const open = options.openPieceItem;
    options.openPieceItem = (...args) => {
      mutate(guard, records);
      return open(...args);
    };
    const result = await openVerifiedTabCopy(options);
    assert.equal(result.ok, false);
    assert.deepEqual(calls, []);
  }
});

test('a late card or session change cannot certify the replacement or restore the old target', async () => {
  for (const failure of [{ verifyTarget: async () => false }, { stillCurrent: () => false }]) {
    const { options, calls } = tab();
    const result = await openVerifiedTabCopy({ ...options, ...failure });
    assert.equal(result.ok, false);
    assert.equal(result.replacementCommitted, true);
    assert.equal(calls.length, 1);
  }
});

function sharedTab() {
  const { options, calls } = tab();
  const remote = options.remote;
  Object.assign(remote, { revision: 9, createdBy: 'maker', archived: false });
  remote.document.layout.groupings = {
    activeId: 'g1', groupings: [{ id: 'g1', name: 'Tree', columns: [{ id: 'c1', name: 'Original' }, { id: 'c2', name: 'Winter' }] }],
  };
  const { document, ...metadata } = remote;
  const snapshot = { remoteId: remote.id, project: structuredClone(document), marker: { generation: 4, revision: 3 } };
  options.saved = { ok: true, destination: 'cloud', snapshot };
  options.online = { active: { ...metadata }, projects: [{ ...metadata }] };
  return { options, calls };
}

test('an active shared online composition survives both an exact install and an older installed browser copy', async () => {
  for (const matches of [false, true]) {
    const { options, calls } = sharedTab();
    const document = options.saved.snapshot.project;
    const fingerprint = cardProjectFingerprint(document);
    assert.ok(fingerprint);
    assert.notEqual(fingerprint, options.link.readiness.projectFingerprint);
    if (matches) options.link.readiness.projectFingerprint = fingerprint;
    const before = structuredClone(document);
    const result = await openVerifiedTabCopy(options);
    assert.equal(result?.source, 'current');
    assert.equal(result.ok, true);
    assert.equal(result.project.document, document);
    assert.deepEqual(document, before);
    assert.deepEqual(calls, [], 'neither open an offline copy nor certify an installation from an ID');
  }
});

test('a competing project, changed owner, unresolved save or superseded switch cannot detach the open design', async () => {
  for (const change of [
    o => { o.online = null; },
    o => { o.online.active.createdBy = 'other'; },
    o => { o.online.active.id = 'other-cloud-copy'; },
    o => { o.online.projects.push({ ...o.online.active, id: 'other-cloud-copy' }); },
    o => { o.saved.snapshot.remoteId = 'other-cloud-copy'; },
    o => { o.remote.id = 'other-cloud-copy'; },
    o => { o.remote.revision++; },
    o => { o.remote.draftOfProjectId = 'official'; },
    o => { o.remote.archived = true; },
    o => { o.saved.ok = false; },
    o => { o.saved.snapshot.project.origin = { kind: 'card-partial', cardId: 'lw-123456789abc' }; },
    o => { o.link.validatedBootId = 'another-boot'; },
    o => { o.canApply = () => false; },
    o => { o.stillCurrent = () => false; },
  ]) {
    const { options, calls } = sharedTab();
    change(options);
    assert.equal((await openVerifiedTabCopy(options))?.ok, false, String(change));
    assert.deepEqual(calls, [], String(change));
  }
});
