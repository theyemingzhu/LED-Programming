import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyCardProjectOffer, needsCardBindingSave, verifyEmptyCardProject } from './emptyCardProject.js';
import { markInstalled, markPersisted } from './projectLifecycle.js';

const id = 'lw-123456abcdef';
const other = 'lw-554433abcdef'; // same last four digits
const card = { id };
const readiness = {
  app: 'Lightweaver', provisioningContractVersion: 1, cardId: id,
  firmwareVersion: '1.0.0', buildId: 'b'.repeat(40), bootId: 'boot-1',
  runtimePhase: 'factory', knownGoodProject: false, outputReady: false,
  commandReady: false, source: 'defaults', mode: 'factory-flash',
};
const link = { state: 'connected-direct', card, expectedCard: card, cardBlank: true, validatedBootId: 'boot-1', readiness };
const record = {
  id: 'remote-1', title: 'Lantern', revision: 3, archived: false, embeddedProjectId: 'lwproj-lantern',
  boundCardId: id, boundCardRevision: 0, summary: { art: true },
};
const doc = {
  id: record.embeddedProjectId, layout: { svgText: '<svg><circle r="2"/></svg>' },
  cardBinding: { cardId: id, projectRevision: 0, at: 100 },
};
const remote = { ...record, document: doc };
const session = { status: 'authenticated', role: 'owner', username: 'maker' };
const library = { session, activeProjects: [record], archivedProjects: [], librarySettled: true, syncState: { online: true } };

test('the same connected, factory-blank board can identify a unique online drawing even at install revision zero', () => {
  const offer = emptyCardProjectOffer(link, library);
  assert.equal(offer.record.id, remote.id);
  assert.equal(verifyEmptyCardProject(offer.record, remote, [[record], []]), true);
  for (const changed of [{ state: 'connected-bridge' }, { disconnectGeneration: 1 },
    { validatedBootId: 'boot-2', readiness: { ...readiness, bootId: 'boot-2' } }]) {
    assert.notEqual(emptyCardProjectOffer({ ...link, ...changed }, library).key, offer.key);
  }
  assert.notEqual(emptyCardProjectOffer(link, { ...library, session: { ...session, username: 'someone-else' } }).key, offer.key);
});

test('a remembered address, a matching suffix, a restart or recovery cannot substitute for current card evidence', () => {
  for (const change of [
    { state: 'revalidating' }, { state: 'disconnected' }, { cardBlank: false }, { card: { id: other } },
    { expectedCard: { id: other } }, { validatedBootId: 'other-boot' }, { missedPings: 1 }, { candidateBootId: 'new' },
    { requiresStableRevalidation: true }, { readiness: { ...readiness, safeMode: true } },
    { readiness: { ...readiness, knownGoodProject: true, projectId: 'installed' } },
  ]) assert.equal(emptyCardProjectOffer({ ...link, ...change }, library), null);
});

test('no drawing suggestion during a conflict or when the account lacks a single active source', () => {
  for (const change of [
    { session: { ...session, role: 'customer' } }, { session: { status: 'loading' } },
    { session: { ...session, projectListUnavailable: true } }, { librarySettled: false },
    { restoringOnlineProject: true }, { differentDraftAccount: true }, { syncState: { online: true, conflict: {} } },
    { activeRemoteProject: remote }, { firstSave: { pending: true } }, { archivedProjects: [record] },
    { activeProjects: [record, { ...record, id: 'other-record' }] },
  ]) assert.equal(emptyCardProjectOffer(link, { ...library, ...change }), null);
  for (const change of [{ draftOfProjectId: 'main' }, { boundCardId: other }, { archived: true },
    { summary: { art: false } }, { boundCardRevision: null }, { revision: 0 }]) {
    assert.equal(emptyCardProjectOffer(link, { ...library, activeProjects: [{ ...record, ...change }] }), null);
  }
});

test('the fresh list and downloaded drawing must still agree with the offered project', () => {
  for (const change of [
    { id: 'different' }, { revision: 4 }, { archived: true }, { missingRecordingNotice: 'Missing' },
    { document: { ...doc, id: 'different' } }, { document: { ...doc, layout: { svgText: ' ' } } },
    { document: { ...doc, cardBinding: { cardId: other, projectRevision: 0 } } },
    { document: { ...doc, cardBinding: { cardId: id } } }, { boundCardRevision: 1 },
  ]) assert.equal(verifyEmptyCardProject(record, { ...remote, ...change }, [[record], []]), false);
  for (const lists of [[[], []], [[record], [record]], [[record, { ...record, id: 'second' }], []],
    [[{ ...record, revision: 4 }], []]]) assert.equal(verifyEmptyCardProject(record, remote, lists), false);
});

test('a verified install requests one binding save only for the matching shared project', () => {
  const original = { ...record, boundCardId: null, boundCardRevision: null };
  const installation = { verified: true, cardId: id, projectRevision: 0 };
  const life = { installation, editedRevision: 0, installedRevision: 0 };
  assert.equal(needsCardBindingSave(original, doc, life, session), true);
  assert.equal(needsCardBindingSave(original, doc, life, session, doc.cardBinding), false);
  assert.equal(needsCardBindingSave(record, doc, life, session), false);
  for (const change of [{ witnessedByCard: true }, { verified: false }, { cardId: other }, { projectRevision: 1 }]) {
    assert.equal(needsCardBindingSave(original, doc, { ...life, installation: { ...installation, ...change } }, session), false);
  }
  for (const change of [{ archived: true }, { draftOfProjectId: 'main' }, { embeddedProjectId: 'different' }]) {
    assert.equal(needsCardBindingSave({ ...original, ...change }, doc, life, session), false);
  }
  assert.equal(needsCardBindingSave(original, doc, life, { ...session, role: 'customer' }), false);
  assert.equal(needsCardBindingSave(original, { ...doc, layout: {} }, life, session), false);
  assert.equal(needsCardBindingSave(original, doc, { ...life, editedRevision: 1 }, session), false);
});

test('a second installation at revision one can save the confirmed playback once despite the same card binding', () => {
  const bound = { ...record, boundCardRevision: 1 };
  const binding = { ...doc.cardBinding, projectRevision: 1 };
  const plasma = { ...doc, cardBinding: binding, devices: { standaloneController: { defaultLook: { patternId: 'plasma' } } } };
  const life = markInstalled({ generation: 3, editedRevision: 1 }, {
    ...binding, generation: 3, revision: 1, projectFingerprint: 'a'.repeat(64),
  });
  const { installation } = life;
  const pending = (receipt, state = life, project = plasma, target = bound, account = session) =>
    needsCardBindingSave(target, project, state, account, binding, receipt);
  // The earlier online acknowledgement includes the selection, but still
  // contains Ocean in the installed controller and section settings.
  assert.equal(pending(installation), true);
  assert.equal(pending(installation, markPersisted(life, 'cloud', 1)), true, 'an older response has the same revision');
  assert.equal(pending(null), false, 'acknowledged, or observed without an active install');
  assert.equal(pending({ ...installation }), false, 'a different receipt cannot replay this save');
  assert.equal(pending(installation, { ...life, editedRevision: 2 }), false);
  assert.equal(pending(installation, life, { ...plasma, layout: {} }), false);
  const partial = { ...plasma, layout: {}, origin: { kind: 'card-partial' } };
  assert.equal(pending(installation, life, partial, { ...bound, summary: { art: false } }), false);
  assert.equal(pending(installation, life, plasma, { ...bound, embeddedProjectId: 'other' }), false);
  assert.equal(pending(installation, life, plasma, bound, { ...session, role: 'customer' }), false);
  for (const change of [{ verified: false }, { cardId: other }, { witnessedByCard: true }]) {
    const rejected = { ...installation, ...change };
    assert.equal(pending(rejected, { ...life, installation: rejected }), false);
  }
});
