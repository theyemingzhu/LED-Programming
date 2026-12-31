import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberPlacePress, savePlaceResume } from './placeResume.js';
import { pieceFromReads } from './placeSession.js';
import { ALL_PIECES } from './placeSet.js';

const fire = { kind: 'look', name: 'Fire' };

function wall() {
  const artworks = ['a', 'b'].map((id, i) => ({ id, cardId: 'lw-1234567890a' + i, cardAddress: '192.168.1.' + (30 + i) }));
  const reads = artworks.map(({ id, cardId }, i) => ({
    status: { cardId, bootId: 'boot-' + id, projectId: 'project-' + id, projectRevision: 0, projectFingerprint: 'fp',
      projectHead: 'head', currentLookId: id + '-fire', currentPatternId: id + '-fire', streaming: false },
    patterns: { currentId: id + '-fire', patterns: [{ id: id + '-fire', label: 'Fire' }, { id: 'old', label: 'Previous' }] },
    zones: { blackout: false, zones: [{ id: 'one', brightness: i ? 0.45 : 0.3, blackout: false }] },
  }));
  const pieces = artworks.map((item, i) => ({ ...pieceFromReads(item, item.cardAddress, reads[i].status, reads[i].patterns, reads[i].zones),
    currentLookId: 'old', brightness: 0.6 }));
  const calls = [], groups = [], owners = {};
  const memory = {
    playing: { all: { look: 'Previous', brightness: 0.6 }, own: { b: { look: 'Previous', brightness: 0.2 } } },
    savePlaying: async value => { groups.push(value); },
    readOwnerSet: async () => ({ ok: true, value: { set: {}, version: 1 } }),
    saveOwnerSet: async (id, set) => { owners[id] = set.resume; return { ok: true }; },
  };
  const fetchImpl = async url => {
    const { hostname, pathname } = new URL(url);
    const i = artworks.findIndex(a => a.cardAddress === hostname);
    calls.push([i, pathname]);
    const body = reads[i]?.[pathname.slice(5)];
    return { ok: !!body, json: async () => body };
  };
  const latest = { current: { members: {}, pieces, memory, options: { fetchImpl }, artworks, linkedIds: ['a', 'b'], presses: new Map() } };
  const waiting = { current: null };
  function press(who = ALL_PIECES, action = fire) {
    rememberPlacePress(waiting, latest, who, action);
    for (const piece of pieces) if (who === ALL_PIECES || who === piece.artworkId) {
      piece.currentLookId = action.livePatternId || piece.artworkId + '-fire';
    }
  }
  function save() {
    const job = waiting.current;
    waiting.current = null;
    return savePlaceResume(job, latest);
  }
  return { reads, pieces, calls, groups, owners, press, save, latest, memory };
}

for (const [reason, change] of Object.entries({
  'missed the card': r => { delete r.status; },
  'lost its levels': r => { delete r.zones; },
  'reported mixed levels': r => { r.zones.zones.push({ id: 'two', brightness: 0.4 }); },
  'omitted one level': r => { r.zones.zones.push({ id: 'two' }); },
  'reported null brightness': r => { r.zones.zones[0].brightness = null; },
  'reported out-of-range brightness': r => { r.zones.zones[0].brightness = 1.01; },
  'lost its installed look inventory': r => { delete r.patterns; },
  'reported conflicting look ids': r => { r.patterns.currentId = 'old'; },
  'reported a live stream': r => { r.status.streaming = true; },
  'lost its project fingerprint': r => { delete r.status.projectFingerprint; },
  'changed project head': r => { r.status.projectHead = 'changed'; },
  'reported conflicting project markers': r => { r.patterns.projectRevision = 2; },
  'reported a different look on its zones': r => { r.zones.currentLookId = 'old'; },
  'reported a mix of lit and dark zones': r => { r.zones.zones.push({ id: 'two', brightness: 0.45, blackout: true }); },
  'changed boot': r => { r.status.bootId = 'new'; },
  'changed project': r => { r.status.projectRevision = 1; },
  'changed look': r => { r.status.currentPatternId = r.status.currentLookId = r.patterns.currentId = 'old'; },
  'reported conflicting zone identity': r => { r.zones.cardId = 'another'; },
  'reported conflicting look identity': r => { r.patterns.bootId = 'another'; },
})) {
  test('preserve the group and B when its delayed look read ' + reason, async () => {
    const { press, reads, save, groups, owners, calls } = wall();
    press();
    change(reads[1]);
    await save();
    assert.deepEqual(groups, []);
    assert.equal(owners.b, undefined);
    assert.equal(owners.a.look, 'a-fire');
    assert.equal(owners.a.brightness, 0.3);
    assert.equal(calls.length, 6);
  });
}

test('a confirmed look saves its own uniform levels on both cards', async () => {
  const { press, save, groups, owners, calls } = wall();
  press();
  await save();
  assert.deepEqual(groups, [{ all: { look: 'Fire', brightness: 0.3 }, own: { b: { look: 'Fire', brightness: 0.45 } } }]);
  assert.equal(owners.b.look, 'b-fire');
  assert.equal(owners.b.brightness, 0.45);
  assert.equal(calls.length, 6);
});

test('an individual or partial press saves only the confirmed piece', async () => {
  const { press, save, groups, owners, calls } = wall();
  press('b');
  await save();
  assert.deepEqual(groups, [{ all: { look: 'Previous', brightness: 0.6 }, own: { b: { look: 'Fire', brightness: 0.45 } } }]);
  assert.deepEqual(Object.keys(owners), ['b']);
  assert.equal(calls.length, 3);
});

test('an exact repeated zero level is valid and keeps a project ID reported through piece.id', async () => {
  const { press, reads, save, owners } = wall();
  press('b');
  const { status, zones } = reads[1];
  status.piece = { id: status.projectId };
  delete status.projectId;
  zones.zones = [{ id: 'one', brightness: 0 }, { id: 'two', brightness: 0 }];
  await save();
  assert.equal(owners.b.brightness, 0);
});

test('an accepted brightness press after a look needs no extra card read', async () => {
  const { press, pieces, save, calls, groups } = wall();
  press();
  press(ALL_PIECES, { kind: 'brightness', value: 0.4 });
  for (const piece of pieces) piece.brightness = 0.4;
  await save();
  assert.deepEqual(groups, [{ all: { look: 'Fire', brightness: 0.4 }, own: {} }]);
  assert.deepEqual(calls, []);
});

test('a new link cannot inherit an older group choice while the reread is in flight', async () => {
  const { press, save, groups, latest } = wall();
  press();
  const saving = save();
  latest.current.linkedIds = ['a', 'b', 'c'];
  await saving;
  assert.deepEqual(groups, []);
});

test('a newer discovery before settlement cannot replace the accepted installation or look', async () => {
  const { press, reads, pieces, save, groups, owners } = wall();
  press('b');
  pieces[1].currentLookId = reads[1].status.currentPatternId = reads[1].status.currentLookId = reads[1].patterns.currentId = 'old';
  await save();
  assert.deepEqual(groups, []);
  assert.deepEqual(owners, {});
});

test('a live-only press retires an older pending look without reading it back', async () => {
  const { press, save, groups, owners, calls } = wall();
  press();
  press(ALL_PIECES, { kind: 'look', livePatternId: 'ripple' });
  await save();
  assert.deepEqual({ groups, owners, calls }, { groups: [], owners: {}, calls: [] });
});

test('a live-only press during a delayed read invalidates just the superseded piece and the shared record', async () => {
  const { press, save, groups, owners } = wall();
  press();
  const saving = save();
  press('b', { kind: 'look', livePatternId: 'ripple' });
  await saving;
  assert.deepEqual(groups, []);
  assert.deepEqual(Object.keys(owners), ['a']);
});

test('a superseded owner save cannot overwrite a newer choice while waiting for the owner set', async () => {
  const { press, save, memory, owners } = wall();
  const read = memory.readOwnerSet;
  memory.readOwnerSet = async id => { press(id, { kind: 'look', livePatternId: 'ripple' }); return read(); };
  press('a');
  await save();
  assert.deepEqual(owners, {});
});
