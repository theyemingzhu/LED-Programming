import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeOwnerSet, normalizeResume } from './ownerSetShape.js';
import { resetLooks } from './ownerSet.js';
import { keepBrightness, resumeAfterWrite, resumeOf, resumePlan, resumeSentence, saveResume, sendResume, sendStart, startedFresh } from './pieceResume.js';
import { groupLookReport, pieceLookLine, playingAfter, playingAsMood, playsSomethingElse, rememberedLooks } from './placePlaying.js';

const AT = '2026-12-26T10:00:00.000Z';
const RECORD = { look: 'moss', brightness: 0.4, on: true, mode: 'look', updatedAt: AT };
const LOOKS = [{ id: 'ember', name: 'Ember' }, { id: 'moss', name: 'Moss' }, { id: 'tide', name: 'Tide' }];
const piece = (more = {}) => ({
  artworkId: 'a', name: 'Tree', reachable: true, looks: LOOKS, currentLookId: 'ember', brightness: 0.65, ceiling: null, playing: false, blackout: false, bootId: 'b1', ...more,
});
const taken = () => { const sent = []; return { sent, send: async (_, action) => { sent.push(action); return { status: 'changed' }; } }; };

test('a record is kept exactly or not at all', () => {
  assert.deepEqual(normalizeResume(RECORD), RECORD);
  for (const bad of [null, [], 'moss', { ...RECORD, look: '' }, { ...RECORD, look: 'a b' }, { ...RECORD, look: 'x'.repeat(97) }, { ...RECORD, brightness: '0.4' }, { ...RECORD, brightness: 1.01 },
    { ...RECORD, brightness: -0.1 }, { ...RECORD, brightness: NaN }, { ...RECORD, on: 1 }, { ...RECORD, mode: 'sleep' }, { ...RECORD, updatedAt: 'today' }, { ...RECORD, updatedAt: '2026-13-40T10:00:00Z' }, { ...RECORD, wiring: 1 }]) {
    assert.equal(normalizeResume(bad), null, JSON.stringify(bad));
  }
  // An untouched set has no such field, and "as it arrived" forgets it.
  assert.equal('resume' in normalizeOwnerSet({}), false);
  assert.deepEqual(normalizeOwnerSet({ resume: RECORD }).resume, RECORD);
  assert.equal('resume' in resetLooks({}, normalizeOwnerSet({ resume: RECORD })), false);
});

test('what a piece plays is read from the piece; one that is off keeps the look it had', () => {
  const now = Date.parse(AT);
  assert.deepEqual(resumeOf(piece({ currentLookId: 'moss', brightness: 0.4 }), { now }), RECORD);
  assert.deepEqual(resumeOf(piece({ currentLookId: 'blackout', blackout: true, playing: true }), { now, lookId: 'moss' }), { ...RECORD, brightness: 0.65, on: false, mode: 'playlist' });
  for (const [unknown, options] of [[piece({ reachable: false })], [piece({ brightness: null })], [piece({ currentLookId: 'gone' })], [piece({ currentLookId: 'gone' }), { lookId: 'also-gone' }]]) assert.equal(resumeOf(unknown, options), null);
  assert.equal(keepBrightness(0.4), 0.4);
  assert.equal(keepBrightness(0.40591), 0.405);
});

test('it never raises brightness above what was remembered, nor above the card’s own limit', () => {
  for (const remembered of [0, 0.123, 0.4, 0.8, 1]) {
    for (const ceiling of [null, 0.2, 0.65, 1]) {
      for (const brightness of [0.1, 0.65, 1]) {
        const { actions } = resumePlan({ ...RECORD, brightness: remembered }, piece({ ceiling, brightness }));
        const level = actions.find(action => action.kind === 'brightness').value;
        assert.ok(level <= remembered && level <= (ceiling ?? 1));
        // The look first: a card gives a look its own brightness when it starts.
        assert.deepEqual(actions.map(action => action.kind), ['look-id', 'brightness']);
      }
    }
  }
});

test('on or off, a playlist, a light check, and a look that is gone', async () => {
  const kinds = (record, how, now = piece()) => resumePlan({ ...RECORD, ...record }, now, how).actions.map(action => action.kind);
  assert.deepEqual(kinds({ on: false }), ['look-id', 'brightness', 'power']);
  assert.deepEqual(kinds({ on: false }, { keepOn: true }), ['look-id', 'brightness']);
  assert.deepEqual(kinds({ mode: 'playlist' }), ['look-id', 'brightness', 'playlist']);
  assert.deepEqual(kinds({ mode: 'playlist', on: false }), ['look-id', 'brightness', 'power']);
  assert.deepEqual(kinds({ look: 'gone' }), ['brightness']);
  assert.deepEqual(kinds({}, {}, piece({ currentLookId: 'moss' })), ['brightness']);

  const { sent, send } = taken();
  const done = await sendResume(piece(), RECORD, { send });
  assert.equal(resumeSentence('Tree', done), 'Tree picked up where it left off: Moss, 40%');
  await sendStart(done, { send });
  assert.deepEqual(sent, [{ kind: 'look-id', lookId: 'moss' }, { kind: 'brightness', value: 0.4 }, { kind: 'look-id', lookId: 'ember' }, { kind: 'brightness', value: 0.65 }]);
  assert.match(resumeSentence('Tree', await sendResume(piece(), { ...RECORD, look: 'gone' }, taken())), /^The look Tree played before is not on it any more, so it plays its first look, 40%$/);
  assert.match(resumeSentence('Tree', await sendResume(piece(), { ...RECORD, on: false }, { ...taken(), keepOn: true })), /stays on so you can check the lights/);
  assert.equal(await sendResume(piece(), RECORD, { send: async () => ({ status: 'failed' }) }), null);
  // A card without a playlist of its own keeps the look.
  assert.ok(await sendResume(piece(), { ...RECORD, mode: 'playlist' }, { send: async (_, action) => ({ status: action.kind === 'playlist' ? 'failed' : 'changed' }) }));
});

test('a piece is put back on opening only when its card started again since, and nobody chose anything', () => {
  const later = Date.parse(AT) + 60000;
  assert.equal(startedFresh(RECORD, piece(), later), true);
  assert.equal(startedFresh({ ...RECORD, look: 'ember' }, piece(), later), true, 'same look, other brightness');
  for (const [record, now, at] of [
    [RECORD, piece(), Date.parse(AT) - 1], [RECORD, piece(), null], [undefined, piece(), later], [{ ...RECORD, on: false }, piece(), later],
    [RECORD, piece({ currentLookId: 'tide' }), later], [RECORD, piece({ playing: true }), later], [RECORD, piece({ blackout: true }), later], [RECORD, piece({ day: { on: true } }), later],
    [{ ...RECORD, look: 'gone' }, piece(), later], [{ ...RECORD, look: 'ember', brightness: 0.65 }, piece(), later],
  ]) assert.equal(startedFresh(record, now, at), false);
});

test('after a write it waits for the card, and stops for another card or another piece', async () => {
  const library = { readOwnerSet: async () => ({ ok: true, value: { set: { resume: RECORD }, version: 3 } }) };
  const artwork = { id: 'a', name: 'Tree', cardId: 'lw-1' };
  const answers = [{ reachable: false }, piece({ looks: [] }), piece()];
  const { sent, send } = taken();
  const run = more => resumeAfterWrite({ library, artwork, send, wait: async () => {}, find: async () => answers.shift() || piece(), ...more });
  assert.equal((await run()).sentence, 'Tree picked up where it left off: Moss, 40%');
  assert.equal(sent.length, 2);
  assert.equal(await run({ find: async () => ({ reachable: false, reason: 'wrong-card' }) }), null);
  assert.equal(await run({ current: () => false }), null);
  assert.equal(await run({ busy: () => true }), null);
  assert.equal(await run({ library: { readOwnerSet: async () => ({ ok: true, value: { set: {}, version: 0 } }) } }), null);
  assert.equal(await run({ library: { readOwnerSet: async () => { throw new Error('offline'); } } }), null);
  assert.equal(sent.length, 2);
});

function takeover() {
  const artwork = { id: 'a', name: 'Mandala', cardId: 'lw-0123456789ab' };
  const project = { projectId: 'mandala-test', projectRevision: 0, projectFingerprint: 'a'.repeat(16) };
  const installed = piece({ ...project, cardId: artwork.cardId, projectName: 'Mandala Test',
    looks: [{ id: 'ripple', name: 'Ripple' }, { id: 'fire', name: 'Fire' }], currentLookId: 'ripple' });
  const setup = { ...project, cardId: artwork.cardId, bootId: installed.bootId, initialLookId: 'ripple', hasComposition: true };
  const record = { ...RECORD, look: 'fire', brightness: 1 };
  const library = { readOwnerSet: async () => ({ ok: true, value: { set: { resume: record } } }) };
  const { sent, send } = taken();
  const run = options => resumeAfterWrite({ library, artwork, setup, keepOn: true, wait: async () => {},
    find: async () => installed, send, ...options });
  return { installed, setup, record, sent, run };
}

test('taking over restores the live choice separately from the verified composition', async () => {
  const { run, sent, installed, record, setup } = takeover();
  const done = await run();
  assert.equal(done.sentence, 'Live look for Mandala · Fire, 100%. Your saved composition stays the same.');
  assert.deepEqual(sent, [{ kind: 'look-id', lookId: 'fire' }, { kind: 'brightness', value: 1 }]);
  assert.equal(done.start.look, 'ripple');
  assert.equal(installed.currentLookId, 'ripple');
  record.on = false;
  assert.match((await run()).sentence, /stays on so you can check the lights/);
  assert.match((await run({ setup: { ...setup, hasComposition: false } })).sentence, /picked up where it left off/);
});

test('a late rediscovery cannot resume over another boot, project, or more recent choice', async () => {
  for (const change of [{ projectRevision: 1 }, { cardId: 'lw-0123456789ac' }, { artworkId: 'b' }, { bootId: 'new' },
    { projectId: 'other' }, { projectFingerprint: 'b'.repeat(16) }, { projectFingerprint: '' },
    { currentLookId: 'ocean' }, { lookConflict: true }, { stream: 'Studio stream' }, { blackout: true }]) {
    const { run, installed, sent } = takeover();
    const result = await run({ find: async () => ({ ...installed, ...change }) });
    assert.deepEqual(sent, [], JSON.stringify(change));
    assert.match(result.sentence, /could not confirm the remembered look/i);
    assert.equal(result.piece, undefined);
  }
});

test('a selection change while the setup read is pending cancels the whole restore', async () => {
  const { run, installed, sent } = takeover();
  let answer;
  let reading;
  const started = new Promise(resolve => { reading = resolve; });
  let current = true;
  const result = run({ current: () => current, find: () => new Promise(resolve => { answer = resolve; reading(); }) });
  await started;
  current = false;
  answer(installed);
  assert.match((await result).sentence, /could not confirm the remembered look/i);
  assert.deepEqual(sent, []);
});

test('setup never repeats an unconfirmed command or sends the next one after a switch', async () => {
  for (const failure of ['reply', 'throw', 'selection', 'unreachable']) {
    const { run, installed, sent } = takeover();
    let current = true;
    const result = await run({
      current: () => current,
      find: async () => failure === 'unreachable' ? { reachable: false } : installed,
      send: async (_, action) => {
        sent.push(action);
        if (failure === 'throw') throw new Error('Reply lost');
        if (failure === 'selection') current = false;
        return { status: failure === 'reply' ? 'failed' : 'changed' };
      },
    });
    assert.deepEqual(sent, failure === 'unreachable' ? [] : [{ kind: 'look-id', lookId: 'fire' }]);
    assert.match(result.sentence, /could not confirm the remembered look/i);
    assert.equal(result.piece, undefined);
  }
});

test('Start fresh after setup cannot forget a newer choice or continue after a rejected look', async () => {
  const { run, record } = takeover();
  const done = await run();
  let clears = 0;
  const library = {
    readOwnerSet: async () => ({ ok: true, value: { set: { resume: { ...record, look: 'other' } }, version: 7 } }),
    saveOwnerSet: async () => { clears++; return { ok: true }; },
  };
  assert.equal(await saveResume(library, 'a', null, { current: () => true, expected: done.record }), false);
  assert.equal(clears, 0);
  const attempts = [];
  const options = { current: () => true };
  assert.equal(await sendStart(done, { options, setup: true, send: async (_, action) => {
    attempts.push(action.kind);
    return { status: 'failed' };
  } }), false);
  assert.deepEqual(attempts, ['look-id']);
});

test('keeping it touches nothing else in the set, tries once more after another device, and never throws', async () => {
  let stored = { set: normalizeOwnerSet({ removed: ['fire'] }), version: 2 };
  let clash = true;
  const api = {
    readOwnerSet: async () => ({ ok: true, value: stored }),
    saveOwnerSet: async (_, set, version) => {
      if (clash) { clash = false; stored = { set: normalizeOwnerSet({ removed: ['fire', 'ice'] }), version: 3 }; return { ok: false, error: { code: 'set_changed' } }; }
      assert.equal(version, stored.version);
      stored = { set, version: version + 1 };
      return { ok: true };
    },
  };
  assert.equal(await saveResume(api, 'a', RECORD), true);
  assert.deepEqual([stored.set.removed, stored.set.resume], [['fire', 'ice'], RECORD]);
  assert.equal(await saveResume(api, 'a', null), true);
  assert.deepEqual([stored.set.removed, 'resume' in stored.set], [['fire', 'ice'], false]);
  assert.equal(await saveResume({ readOwnerSet: async () => { throw new Error('offline'); } }, 'a', RECORD), false);
});

test('returning to a group separates the two card reports from the last shared or individual choices', () => {
  const tree = piece({ cardId: 'sky' });
  const mandala = piece({ cardId: 'spirit', artworkId: 'b', name: 'Mandala', currentLookId: 'second',
    looks: [{ id: 'second', name: 'Ember' }, { id: 'different', name: 'Moss' }, { id: 'third', name: 'Tide' }] });
  const memory = { all: { look: 'Moss', brightness: 0.4 }, own: {} };
  const group = [tree, mandala];
  assert.equal(rememberedLooks(memory, group), 'The cards report Ember. Last group choice was Moss.');
  const own = { ...memory, own: { b: { look: 'Tide', brightness: 0.4 } } };
  assert.equal(rememberedLooks(own, group), 'The cards report Ember. Last choices were Moss on Tree and Tide on Mandala.');
  // Another brightness can offer Put back without a different look.
  assert.equal(rememberedLooks({ all: { look: 'Ember', brightness: 0.2 }, own: {} }, group), '');
  for (const changed of [{ reachable: false }, { currentLookId: 'absent' }, { lookConflict: true }, { blackout: true },
    { cardId: 'sky' }, { cardId: '' }, { looks: [...mandala.looks, { id: 'extra', name: 'Moss' }] },
    { stream: 'Live stream' }, { looks: [mandala.looks[0]] }, { looks: [...mandala.looks, mandala.looks[0]] }]) {
    assert.equal(rememberedLooks(memory, [tree, { ...mandala, ...changed }]), '');
  }
  assert.equal(rememberedLooks(null, group), '');
});

test('a live stream cannot light up the installed look button or claim the whole group plays it', () => {
  const tree = piece({ stream: 'Studio stream' });
  const mandala = piece({ artworkId: 'b', name: 'Mandala' });
  assert.equal(pieceLookLine(tree), 'Studio stream · card look Ember');
  assert.equal(pieceLookLine({ ...tree, lookConflict: true }), 'Studio stream');
  assert.equal(pieceLookLine({ ...tree, blackout: true }), 'off');
  assert.deepEqual(groupLookReport([tree, mandala]), { playing: null, line: 'Tree · Studio stream · card look Ember' });
  assert.deepEqual(groupLookReport([mandala]), { playing: 'Ember', line: '' });
  assert.equal(groupLookReport([{ ...mandala, lookConflict: true }]).playing, null);
  assert.equal(groupLookReport([{ ...mandala, blackout: true }]).playing, null);
});

test('a group: a look for all, one piece with its own, and back again', () => {
  const both = (first, second) => [piece(first), piece({ artworkId: 'b', name: 'Mandala', ...second })];
  const moss = { currentLookId: 'moss', brightness: 0.4 };
  const all = playingAfter(null, { who: 'all', pieces: both(moss, moss) });
  assert.deepEqual(all, { all: { look: 'Moss', brightness: 0.4 }, own: {} });
  const own = playingAfter(all, { who: 'b', pieces: both(moss, { currentLookId: 'tide', brightness: 0.4 }) });
  assert.deepEqual(own, { all: { look: 'Moss', brightness: 0.4 }, own: { b: { look: 'Tide', brightness: 0.4 } } });
  assert.deepEqual(playingAfter(own, { who: 'b', pieces: both(moss, moss) }), all);
  // A mood with two looks has no look of the group.
  assert.deepEqual(playingAfter(all, { who: 'all', pieces: both(moss, { currentLookId: 'tide', brightness: 0.3 }) }), { all: null, own: { a: { look: 'Moss', brightness: 0.4 }, b: { look: 'Tide', brightness: 0.3 } } });
  // Brightness for all, while the piece with its own look is away: it keeps its look.
  assert.deepEqual(playingAfter(own, { who: 'all', pieces: both({ ...moss, brightness: 0.2 }, { reachable: false }) }).own, own.own);
  assert.deepEqual(playingAfter(own, { who: 'all', pieces: both({ currentLookId: 'tide', brightness: 0.4 }, { reachable: false }) }).own, {});
  assert.equal(playingAfter(own, { who: 'all', pieces: both({ reachable: false }, { reachable: false }) }), own);

  assert.equal(playsSomethingElse(own, both(moss, { currentLookId: 'tide', brightness: 0.4 })), false);
  assert.equal(playsSomethingElse(own, both(moss, moss)), true);
  assert.equal(playsSomethingElse(own, both(moss, { reachable: false })), false);
  assert.equal(playsSomethingElse(all, both({ ...moss, blackout: true }, moss)), true);
  assert.equal(playsSomethingElse(all, both({ ...moss, brightness: 0.3, ceiling: 0.3 }, moss)), false, 'its own limit is lower');
  assert.equal(playsSomethingElse(null, both({}, {})), false);
  assert.deepEqual(playingAsMood(own, both(moss, moss)).payload.pieces, [
    { artworkId: 'a', lookId: null, lookName: 'Moss', brightness: 0.4 }, { artworkId: 'b', lookId: null, lookName: 'Tide', brightness: 0.4 },
  ]);
});
