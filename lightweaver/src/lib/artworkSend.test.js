import test from 'node:test';
import assert from 'node:assert/strict';

import {
  artworkReportBody,
  newVersionForCard,
  publishedLoadState,
  planArtworkSend,
  reachableScreenKeys,
  readOnlyArtworkFrom,
  readOnlyArtworkOrigin,
  sendActionFor,
  sendableVersion,
} from './artworkSend.js';
import { migrateProject } from './projectModel.js';
import { canManageStudio } from './studioAccess.js';

const CARD = 'lw-b0fe81f61b44';
const artwork = (extra = {}) => ({
  id: 'art-1', name: 'Lotus', projectId: 'proj-1', cardId: CARD,
  publishedRevision: null, installedRevision: null, latestRevision: 3, ...extra,
});

test('Load waits only for the exact open it requested, even when two documents have the same artwork ID and revision', () => {
  const load = {
    marker: { generation: 2, revision: 0 }, artworkId: 'art-1', version: 2, cardId: CARD,
  };
  const rendered = {
    lifecycle: { generation: 2, editedRevision: 0 },
    role: 'customer', origin: readOnlyArtworkOrigin(artwork(), 2),
    current: true,
  };
  const earlier = { ...rendered, lifecycle: { generation: 1, editedRevision: 0 } };
  assert.equal(publishedLoadState(load, earlier), 'waiting');
  assert.equal(publishedLoadState(load, { ...earlier, current: false }), 'changed');
  assert.equal(publishedLoadState(load, rendered), 'ready');
  for (const change of [
    { current: false }, { role: 'worker' }, { origin: null },
    { lifecycle: { generation: 3, editedRevision: 0 } },
    { lifecycle: { generation: 2, editedRevision: 1 } },
    { origin: { ...rendered.origin, artworkId: 'different' } },
    { origin: { ...rendered.origin, revision: 1 } },
    { origin: { ...rendered.origin, cardId: 'lw-ffffffffffff' } },
  ]) assert.equal(publishedLoadState(load, { ...rendered, ...change }), 'changed');
});

test('a version is sendable when the library is ahead of what was sent', () => {
  assert.equal(sendableVersion(artwork()), 3);
  assert.equal(sendableVersion(artwork({ publishedRevision: 2 })), 3);
  assert.equal(sendableVersion(artwork({ publishedRevision: 3 })), null);
  assert.equal(sendableVersion(artwork({ latestRevision: null })), null);
});

test('the list action is for owner and worker, when the artwork is not on the connected card', () => {
  assert.deepEqual(sendActionFor(artwork(), { role: 'owner', connectedCardId: '' }), { version: 3, label: 'Send version 3 online' });
  assert.deepEqual(sendActionFor(artwork(), { role: 'worker', connectedCardId: 'lw-000000000001' }), { version: 3, label: 'Send version 3 online' });
  assert.equal(sendActionFor(artwork(), { role: 'owner', connectedCardId: CARD }), null);
  assert.equal(sendActionFor(artwork(), { role: 'customer' }), null);
  assert.equal(sendActionFor(artwork({ publishedRevision: 3 }), { role: 'owner' }), null);
});

test('a save to the artwork card, with its project open, sends the version', () => {
  const plan = planArtworkSend({ artwork: artwork(), openRemoteProjectId: 'proj-1', writtenCardId: CARD, role: 'owner' });
  assert.deepEqual(plan, { kind: 'send', setCardId: false });
  assert.deepEqual(planArtworkSend({ artwork: artwork(), openRemoteProjectId: 'proj-1', writtenCardId: CARD, role: 'worker' }), { kind: 'send', setCardId: false });
});

test('nothing is sent when the open project or the card is not the artwork', () => {
  assert.equal(planArtworkSend({ artwork: artwork(), openRemoteProjectId: 'other', writtenCardId: CARD, role: 'owner' }).kind, 'none');
  assert.equal(planArtworkSend({ artwork: artwork(), openRemoteProjectId: '', writtenCardId: CARD, role: 'owner' }).kind, 'none');
  assert.equal(planArtworkSend({ artwork: artwork(), openRemoteProjectId: 'proj-1', writtenCardId: 'lw-000000000001', role: 'owner' }).kind, 'none');
  assert.equal(planArtworkSend({ artwork: null, openRemoteProjectId: 'proj-1', writtenCardId: CARD, role: 'owner' }).kind, 'none');
});

test('an artwork with no card can take the saved card for an Owner or Studio Admin', () => {
  const bare = artwork({ cardId: null });
  assert.deepEqual(planArtworkSend({ artwork: bare, openRemoteProjectId: 'proj-1', writtenCardId: CARD, role: 'owner' }), { kind: 'send', setCardId: true });
  assert.equal(planArtworkSend({ artwork: bare, openRemoteProjectId: 'proj-1', writtenCardId: CARD, role: 'worker' }).kind, 'none');
  const staff = { username: 'manager', role: 'worker', studioAdmin: true };
  assert.deepEqual(planArtworkSend({
    artwork: bare, openRemoteProjectId: 'proj-1', writtenCardId: CARD, role: staff.role, canManage: canManageStudio(staff),
  }), { kind: 'send', setCardId: true });
  assert.equal(canManageStudio({ ...staff, username: null }), false);
  assert.equal(canManageStudio({ ...staff, role: 'customer' }), false);
  assert.equal(canManageStudio({ ...staff, studioAdmin: 1 }), false);
});

test('a customer loading a version only reports it installed', () => {
  const readOnly = { artworkId: 'art-1', revision: 5 };
  assert.deepEqual(planArtworkSend({ artwork: artwork(), writtenCardId: CARD, role: 'customer', readOnly }), { kind: 'report', revision: 5 });
  assert.equal(planArtworkSend({ artwork: artwork(), writtenCardId: 'lw-000000000001', role: 'customer', readOnly }).kind, 'none');
  assert.equal(planArtworkSend({ artwork: artwork({ id: 'art-2' }), writtenCardId: CARD, role: 'customer', readOnly }).kind, 'none');
  assert.equal(planArtworkSend({ artwork: artwork(), writtenCardId: CARD, role: 'customer' }).kind, 'none');
});

test('the report carries only fields the server accepts', () => {
  assert.deepEqual(artworkReportBody({ installedRevision: 4, readiness: { firmwareVersion: '1.2.21', buildNumber: 1900 } }),
    { installedRevision: 4, firmwareVersion: '1.2.21', buildNumber: 1900 });
  assert.deepEqual(artworkReportBody({ readiness: { firmwareVersion: '', buildNumber: 0 } }), {});
  assert.deepEqual(artworkReportBody({ installedRevision: 0, readiness: { firmwareVersion: 'bad version!' } }), {});
});

test('the report adds where the card was reached only when that is local', () => {
  const link = (host, hostname) => ({ host, card: { hostname }, readiness: {} });
  assert.deepEqual(artworkReportBody({ installedRevision: 2, link: link('192.168.1.20', 'lw-abc.local') }),
    { installedRevision: 2, hostname: 'lw-abc.local', address: '192.168.1.20' });
  assert.deepEqual(artworkReportBody({ link: link('lw-abc.local', 'lw-abc.local') }), { hostname: 'lw-abc.local' });
  assert.deepEqual(artworkReportBody({ link: link('192.168.4.1', 'lightweaver.local') }), {});
  assert.deepEqual(artworkReportBody({ link: link('example.com', 'example.com') }), {});
  assert.deepEqual(artworkReportBody({ installedRevision: 2 }), { installedRevision: 2 });
});

test('the Send button names a different project without changing when a version can be sent', () => {
  const row = artwork({ name: 'Mandala', projectTitle: 'Tree' });
  const owner = { role: 'owner' };
  assert.equal(sendActionFor(row, owner).label, 'Send Tree version 3 online');
  assert.equal(sendActionFor(row, { role: 'worker', projectTitle: 'New Tree' }).label, 'Send New Tree version 3 online');
  assert.equal(sendActionFor(row, { ...owner, projectTitle: 'Mandala' }).label, 'Send version 3 online');
  assert.equal(sendActionFor(row, { ...owner, connectedCardId: CARD }), null);
  assert.equal(sendActionFor(row, { role: 'customer' }), null);
});

test('a newer version for the connected card is found, never one for another card', () => {
  const list = [
    artwork({ id: 'a', cardId: 'lw-000000000001', publishedRevision: 9 }),
    artwork({ id: 'b', publishedRevision: 4, installedRevision: 2 }),
  ];
  const found = newVersionForCard(list, CARD, { role: 'customer' });
  assert.equal(found.artworkId, 'b');
  assert.equal(found.version, 4);
  assert.equal(found.maker, false);
  assert.equal(found.publisher, 'the owner');
  assert.equal(newVersionForCard(list, 'lw-ffffffffffff', { role: 'customer' }), null);
  assert.equal(newVersionForCard(list, '', { role: 'customer' }), null);
});

test('nothing is ready when nothing was sent or the card already holds it', () => {
  assert.equal(newVersionForCard([artwork()], CARD), null);
  assert.equal(newVersionForCard([artwork({ publishedRevision: 4, installedRevision: 4 })], CARD), null);
  assert.equal(newVersionForCard([artwork({ publishedRevision: 4, installedRevision: 6 })], CARD), null);
  assert.equal(newVersionForCard([artwork({ publishedRevision: 4 })], CARD).version, 4);
});

test('a maker with the artwork project open is marked as such', () => {
  const found = newVersionForCard([artwork({ publishedRevision: 4 })], CARD, { role: 'owner', openProjectId: 'proj-1' });
  assert.equal(found.maker, true);
  assert.equal(found.projectOpen, true);
  assert.equal(newVersionForCard([artwork({ publishedRevision: 4 })], CARD, { role: 'owner', openProjectId: 'x' }).projectOpen, false);
});

test('a published shared project never offers Save on a different or blank installation', () => {
  const tree = artwork({ name: 'Tree', cardId: 'lw-40402bad4f7c' });
  const mandala = artwork({ id: 'art-2', name: 'Mandala', publishedRevision: 4 });
  for (const role of ['owner', 'worker']) {
    const options = { role, openProjectId: 'proj-1', openDocumentId: 'lwproj-tree' };
    const ready = (installedId, rows = [tree, mandala]) => newVersionForCard(rows, CARD, { ...options, installedId }).projectOpen;
    assert.equal(ready('lwproj-mandala'), false);
    assert.equal(ready(''), false);
    assert.equal(ready('proj-1'), false, 'the cloud id cannot stand in for the document id');
    assert.equal(ready('lwproj-tree'), true, 'both named pieces actually use this design');
    assert.equal(ready('', [mandala]), true, 'a replacement on a single row can get its first design');
    assert.equal(ready('', [{ ...tree, cardId: null }, mandala]), true);
    assert.equal(ready('', [{ ...tree, projectId: 'other' }, mandala]), true);
  }
});

test('the read-only marker survives loading a project and stops at the Card screen', () => {
  const origin = readOnlyArtworkOrigin(artwork(), 5, 1000);
  const project = migrateProject({ version: 3, id: 'proj-1', name: 'Lotus', origin });
  assert.deepEqual(readOnlyArtworkFrom(project.origin, 'customer'), { artworkId: 'art-1', revision: 5 });
  assert.deepEqual(readOnlyArtworkFrom(project.origin, null), { artworkId: 'art-1', revision: 5 });
  assert.deepEqual(reachableScreenKeys(['card', 'layout', 'pattern'], true), ['card']);
  assert.deepEqual(reachableScreenKeys(['card', 'layout', 'pattern'], false), ['card', 'layout', 'pattern']);
});

test('an owner or worker is never restricted, and any other project is not read-only', () => {
  const origin = readOnlyArtworkOrigin(artwork(), 5);
  assert.equal(readOnlyArtworkFrom(origin, 'owner'), null);
  assert.equal(readOnlyArtworkFrom(origin, 'worker'), null);
  assert.equal(readOnlyArtworkFrom(null, 'customer'), null);
  assert.equal(readOnlyArtworkFrom({ kind: 'card-copy', cardId: '' }, 'customer'), null);
  assert.equal(readOnlyArtworkFrom({ kind: 'artwork-readonly', artworkId: '' }, 'customer'), null);
});
