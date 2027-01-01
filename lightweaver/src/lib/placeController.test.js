import test from 'node:test';
import assert from 'node:assert/strict';
import { displayedPieceAfter, linkedLookClock } from '../components/projects/usePlaceSession.js';
import { pieceFromReads, placeFeedback, reservePlace, sendSentence, sendToAll } from './placeSession.js';
import { groupControlSummary, placeMemberAvailable } from './placeController.js';
import { groupControlLine, groupLookReport, pieceLookLine, reportedOff } from './placePlaying.js';
import { sharedLook } from './placeSet.js';
import { wallPreviews } from '../components/projects/useWallPicture.js';
import { clockPlan, sendClock } from './placeClock.js';
import { controllerLink, controllerRows, createCardController, getCardController, noteSeenCard, observeCardController, releaseCardControl } from './cardController.js';

const action = { kind: 'look', name: 'Fire' };
function room(n, { held = false, rejectSecond = false, dropped = '', busy = false } = {}) {
  const id = 'lw-' + String(n).padStart(10, '0');
  const records = ['Tree', 'Mandala'].map((name, index) => {
    const cardId = id + (index === 0 ? '02' : '01');
    const host = '192.168.1.' + (70 + index);
    const controller = { active: held && index === 0, busy: busy && index === 0,
      generation: 1, expiresInMs: 11000, label: 'Stage PC', screen: 'Layout' };
    const status = { cardId, bootId: 'b1', projectId: 'project-' + name, projectHead: 'a'.repeat(64), controller,
      capabilities: { controllerLease: 1, exactWrites: { version: 1 } }, currentLookId: 'other' };
    const piece = pieceFromReads({ cardId, id: 'a-' + index, name }, host, status,
      { patterns: [{ id: 'fire-' + index, label: 'Fire' }] });
    return { host, piece, status };
  });
  const calls = [];
  const fetchImpl = async (url, init) => {
    const { host, pathname } = new URL(url);
    const { piece, status } = records.find(row => row.host === host);
    const { cardId, bootId } = status;
    const body = JSON.parse(init.body || '{}');
    const json = (payload, ok = true) => ({ ok, status: ok ? 200 : 409, json: async () => structuredClone(payload) });
    const event = pathname.endsWith('status') ? 'read' : body.action || 'write';
    calls.push({ event, piece, headers: new Headers(init.headers), body });
    if (event === 'read') return json(status);
    if (pathname === '/api/controller') {
      if (rejectSecond && piece.name === 'Tree' && event === 'claim') return json({ ok: false, reason: 'controller-busy' }, false);
      status.controller = { active: event !== 'release', busy: false, generation: status.controller.generation + 1,
        expiresInMs: 15000, label: body.label, screen: body.screen };
      return json({ ok: true, cardId, bootId, controller: status.controller });
    }
    assert.equal(pathname, '/api/exact/v1/control');
    status.currentLookId = body.patternId;
    if (piece.name === dropped) throw new TypeError('Reply lost');
    return json({ ok: true, cardId, bootId, appliedPatternId: body.patternId });
  };
  const pieces = records.map(row => row.piece);
  const send = opts => sendToAll(pieces, action, { fetchImpl, ...opts });
  return { records, pieces, calls, send, fetchImpl };
}

test('room controls use the wall order, with only one row per reachable card', async () => {
  const { orderedPlaceControllers } = await import('./placeController.js');
  const { pieces: [tree, mandala] } = room(245);
  const rows = [{ id: mandala.cardId }, { id: 'another' }, { id: tree.cardId }];
  const ordered = orderedPlaceControllers([tree, mandala, { ...tree, name: 'duplicate' }], rows);
  assert.deepEqual(ordered.map(({ piece, row }) => [piece.name, row.id]), [['Tree', tree.cardId], ['Mandala', mandala.cardId]]);
  assert.equal(ordered[0].duplicate, true);
  assert.deepEqual(orderedPlaceControllers([{ ...tree, reachable: false }, mandala], rows).map(({ row }) => row.id), [mandala.cardId]);
});

async function releasedRoom(id) {
  const r = room(id);
  const piece = r.pieces[1];
  assert.equal((await r.send()).summary.accepted, 2);
  const row = () => controllerRows().find(entry => entry.id === piece.cardId);
  assert.equal((await releaseCardControl(controllerLink(piece.cardId), { generation: row().generation })).ok, true);
  const blocked = await r.send();
  assert.equal(blocked.results[1].reason, 'controller-required');
  assert.equal(blocked.summary.accepted, 0);
  r.calls.length = 0;
  const { rejoin } = row();
  assert.ok(rejoin, 'a released free member needs a way back');
  const join = options => reservePlace([piece], { fetchImpl: r.fetchImpl, guardControllers: true, rejoin, ...options });
  return { ...r, join, piece, status: r.records[1].status };
}

async function peerLook(id, rejoin, change, previous = {}) {
  const r = await releasedRoom(id);
  const readPiece = ({ host, piece, status }, index) => pieceFromReads(
    { cardId: piece.cardId, id: piece.artworkId, name: piece.name }, host, status,
    { currentId: status.currentLookId, patterns: [
      { id: 'aurora', label: 'Aurora' }, { id: 'plasma', label: 'Plasma' }, { id: 'fire-' + index, label: 'Fire' },
    ] }, { blackout: status.blackout },
  );
  for (const [index, record] of r.records.entries()) {
    const { piece, status } = record;
    Object.assign(status, { currentLookId: 'aurora', currentPatternId: 'aurora', streaming: false, buildNumber: 3500 });
    if (index === 1) Object.assign(status, previous);
    Object.assign(piece, readPiece(record, index));
  }
  if (!previous.streaming && !previous.blackout) assert.equal(groupLookReport(r.pieces).playing, 'Aurora');
  r.status.controller = { ...r.status.controller, active: true, generation: r.status.controller.generation + 1,
    label: 'Stage PC', screen: 'Patterns' };
  Object.assign(r.status, change);
  for (const key of Object.keys(change)) if (change[key] === undefined) delete r.status[key];
  const result = rejoin ? await r.join() : await r.send();
  assert.equal(result.stopped, true);
  const failure = (result.reservation || result).failures.get(r.piece.artworkId);
  assert.equal(failure.reason, 'controller-held');
  assert.equal(failure.label, 'Stage PC');
  if (!rejoin) assert.deepEqual(result.summary, { discovered: 2, available: 1, accepted: 0, verified: 0 });
  assert.deepEqual(r.calls.map(item => item.event), rejoin ? ['read'] : ['read', 'read']);
  const pieces = [r.pieces[0], displayedPieceAfter(r.piece, rejoin ? failure : result.results[1])];
  return { pieces, original: r.pieces, readAgain: () => r.records.map(readPiece) };
}

for (const rejoin of [true, false]) {
  test(`a peer changing a look before ${rejoin ? 'rejoin' : 'All'} retires the old shared display`, async () => {
    const { pieces, readAgain } = await peerLook(rejoin ? 430 : 431, rejoin, { currentLookId: 'plasma', currentPatternId: 'plasma' });
    assert.equal(groupLookReport(pieces).playing, null);
    assert.equal(pieceLookLine(pieces[0]), 'Aurora');
    assert.equal(pieceLookLine(pieces[1]), 'Look not confirmed');
    assert.equal(pieces[1].currentLookId, 'aurora', 'never adopt a different look as our own action');
    assert.equal(pieceLookLine(readAgain()[1]), 'Plasma', 'Look again reports the freshly checked selection');
  });
}

for (const [index, previous] of [{ streaming: true, studioStream: true }, { blackout: true }].entries()) {
  test(`a new look with ${index ? 'blackout' : 'streaming'} omitted cannot confirm the old output`, async () => {
    // Build 3500 reports blackout on /zones. The refusal checks only /status.
    const omitted = index ? { blackout: undefined } : { streaming: undefined, studioStream: undefined };
    const change = { currentLookId: 'plasma', currentPatternId: 'plasma' };
    const { original, pieces } = await peerLook(480 + index, !index, { ...omitted, ...change }, previous);
    assert.equal(groupLookReport(pieces).line, 'Mandala · Look not confirmed');
    assert.equal(pieceLookLine(pieces[1]), 'Look not confirmed');
    assert.equal(reportedOff(pieces[1]), false);
    assert.equal(pieces[1].blackout, original[1].blackout);
    assert.equal(pieces[1].stream, original[1].stream);
    const neighbor = { ...pieces[0], stream: 'Live stream' };
    assert.equal(groupLookReport([neighbor, pieces[1]]).line, 'Some looks are not confirmed.');
    const matching = await peerLook(482 + index, !index, omitted, previous);
    assert.equal(pieceLookLine(matching.pieces[1]), index ? 'off' : 'Studio stream');
    const confirmed = await peerLook(484 + index, !index, change, previous);
    assert.equal(pieceLookLine(confirmed.pieces[1]), index ? 'off' : 'Studio stream');
  });

  test(`a refused press retires the cached ${index ? 'blackout' : 'stream'} label when the card contradicts it`, async () => {
    const { original, pieces, readAgain } = await peerLook(470 + index, !index, {
      streaming: false, blackout: false, currentLookId: 'plasma', currentPatternId: 'plasma',
    }, previous);
    assert.equal(pieceLookLine(original[1]), index ? 'off' : 'Studio stream · card look Aurora');
    assert.equal(pieceLookLine(pieces[1]), 'Look not confirmed');
    assert.equal(groupLookReport(pieces).line, 'Mandala · Look not confirmed');
    assert.equal(pieces[1].blackout, original[1].blackout, 'a refusal cannot change the power toggle');
    assert.equal(reportedOff(pieces[1]), false);
    const dimmed = displayedPieceAfter(pieces[1], { status: 'changed' }, { kind: 'brightness', value: 0.15 });
    assert.equal(pieceLookLine(dimmed), 'Look not confirmed');
    assert.equal(dimmed.brightness, 0.15);
    const off = displayedPieceAfter(dimmed, { status: 'changed' }, { kind: 'power', on: false });
    assert.equal(reportedOff(off), true);
    assert.equal(pieceLookLine(off), 'off');
    assert.equal(pieceLookLine(readAgain()[1]), 'Plasma');
    const unchanged = await peerLook(472 + index, !index, {}, previous);
    assert.equal(pieceLookLine(unchanged.pieces[1]), index ? 'off' : 'Studio stream');
  });
}

test('a piece with a conflicting report cannot inherit its neighbor’s animation', async () => {
  const { pieces, original } = await peerLook(433, true, { currentLookId: 'plasma', currentPatternId: 'plasma' });
  const check = list => wallPreviews(list.map(piece => ({ id: piece.artworkId })), list, new Map(), 'one');
  const before = check(original);
  assert.ok(before.shared);
  const after = check(pieces);
  assert.equal(after.shared, null);
  assert.deepEqual(after.pictures[0], before.pictures[0]);
  assert.equal(after.pictures[1], null);
  assert.equal(sharedLook(pieces), 'Aurora', 'the previous selections remain available for memory');
});

test('a blocked press preserves an identical report but never clears a previous warning', async () => {
  let id = 440;
  for (const rejoin of [true, false]) {
    const same = await peerLook(id++, rejoin, {});
    assert.equal(groupLookReport(same.pieces).playing, 'Aurora');
    for (const evidence of [{ currentLookId: '' }, { currentPatternId: undefined }, { currentLookId: 'plasma' },
      { currentPatternId: 'plasma' }, { streaming: true }, { streaming: undefined }, { blackout: true },
      { commandReady: false }, { outputReady: false }, { outputSourceClass: 'artnet' }]) {
      const { pieces } = await peerLook(id++, rejoin, evidence);
      assert.equal(groupLookReport(pieces).playing, null, JSON.stringify(evidence));
      const [left, right] = pieces;
      const later = displayedPieceAfter(right, { status: 'failed', reason: 'controller-held' }, { kind: 'brightness', value: 0.3 });
      assert.equal(pieceLookLine(later), 'Look not confirmed');
      const confirmed = displayedPieceAfter(later, { status: 'changed' }, { kind: 'look-id', lookId: 'aurora' });
      assert.equal(groupLookReport([left, confirmed]).playing, 'Aurora');
    }
  }
});

test('rejoining checks only the released card and claims without playing or taking over', async () => {
  const r = await releasedRoom(246);
  const result = await r.join();
  assert.equal(result.stopped, false);
  assert.deepEqual(r.calls.map(item => [item.event, item.piece.name]), [['read', 'Mandala'], ['claim', 'Mandala']]);
  assert.equal(getCardController(r.piece.cardId).reason, 'group');
  assert.equal(getCardController(r.piece.cardId).source, '');
  assert.equal((await r.send()).summary.accepted, 2);
  assert.deepEqual(r.calls.filter(item => item.event !== 'read').map(item => item.event), ['claim', 'write', 'write']);
});

test('Look again can rejoin the same exact installation on its newly verified local address', async () => {
  const cases = ['same', 'unseen', 'boot', 'revision', 'owner', 'generation', 'route', 'selection', 'late reply', 'missed', 'address'];
  for (const [index, change] of cases.entries()) {
    const r = await releasedRoom(310 + index);
    const record = r.records[1];
    const host = r.piece.cardId + '.local';
    record.host = host;
    const piece = { ...r.piece, host, controller: { ...r.status.controller } };
    if (change !== 'unseen') noteSeenCard(piece);
    const row = controllerRows().find(item => item.id === piece.cardId);
    assert.ok(row.rejoin);
    let current = true;
    const result = await reservePlace([piece], { guardControllers: true, rejoin: row.rejoin, current: () => current,
      fetchImpl: async (url, init) => {
        assert.equal(new URL(url).host, host);
        if (url.endsWith('/status')) {
          if (change === 'boot') r.status.bootId = 'other';
          if (change === 'revision') r.status.projectRevision = 7;
          if (change === 'owner') Object.assign(r.status.controller, { active: true, label: 'Other PC', expiresInMs: 5000 });
          if (change === 'generation') r.status.controller.generation++;
          if (change === 'selection') current = false;
          if (change === 'address') piece.host = 'different.local';
          if (change === 'missed') noteSeenCard({ ...piece, reachable: false });
          if (change === 'late reply') noteSeenCard({ ...piece, controller: {
            ...piece.controller, active: true, label: 'Another window', generation: piece.controller.generation + 1,
            expiresInMs: 5000,
          } });
          if (change === 'route') observeCardController({ card: { id: piece.cardId }, host: 'different.local',
            transport: 'direct', readiness: structuredClone(r.status) });
        }
        return r.fetchImpl(url, init);
      } });
    assert.equal(result.stopped, change !== 'same', change);
    assert.deepEqual(r.calls.map(item => item.event), change === 'same' ? ['read', 'claim'] : change === 'unseen' ? [] : ['read'], change);
    assert.equal(getCardController(piece.cardId).state === 'owned', change === 'same', change);
    if (change === 'address') assert.equal(controllerLink(piece.cardId).host, r.piece.host);
    if (change === 'late reply') assert.equal(controllerRows().find(item => item.id === piece.cardId).label, 'Another window');
  }
});

test('a room that lost its card lease can explicitly claim the newly free generation without replaying', async () => {
  const r = room(271);
  const panel = new AbortController();
  const options = { assignment: panel.signal, fetchImpl: r.fetchImpl, guardControllers: true };
  assert.equal((await r.send(options)).summary.accepted, 2);
  const { piece, status, host } = r.records[1];
  const row = () => controllerRows().find(item => item.id === piece.cardId);
  const editor = createCardController({ schedule: false });
  const link = { host, transport: 'direct', card: { id: piece.cardId }, validatedBootId: status.bootId, readiness: structuredClone(status) };
  editor.select(link);
  assert.ok((await editor.request(link, { take: true, screen: 'Patterns', fetchImpl: r.fetchImpl })).ok);
  assert.equal((await r.send(options)).results[1].reason, 'controller-held');
  assert.equal(row().rejoin, undefined);
  assert.ok((await editor.release(link)).ok);
  r.calls.length = 0;
  assert.equal((await r.send(options)).results[1].reason, 'controller-required');
  assert.deepEqual(r.calls.map(call => call.event), ['read', 'read']);
  const { rejoin } = row();
  assert.equal(rejoin?.wireGeneration, status.controller.generation);
  const result = await reservePlace([piece], { ...options, rejoin });
  assert.equal(result.stopped, false);
  assert.deepEqual(r.calls.slice(2).map(call => [call.piece.name, call.event]), [['Mandala', 'read'], ['Mandala', 'claim']]);
  assert.equal(r.calls.at(-1).body.expectedGeneration, rejoin.wireGeneration);
  assert.equal(row().owned, true);
  assert.equal(row().source, '');
  assert.equal(editor.canControl(link), false);
  panel.abort();
  editor.close();
});

// Two distinct installations of one shared look, on independently verified grants.
function clockRoom(id) {
  const r = room(id);
  for (const [i, { piece, status, host }] of r.records.entries()) {
    Object.assign(status, {
      app: 'Lightweaver', ok: true, buildId: 'a'.repeat(40), runtimePhase: 'ready', commandReady: true,
      knownGoodProject: true, playbackReady: true, outputReady: true, streaming: false,
      capabilities: { ...status.capabilities, sharedClock: 1, lookWithClock: 1 },
      lookWithClockIds: ['fire-' + i], outputs: [{ id: 'out-' + i }], projectRevision: 2,
      projectHead: String(i + 1).repeat(64), projectFingerprint: String(i + 3).repeat(64),
    });
    Object.assign(piece, pieceFromReads({ id: piece.artworkId, name: piece.name, cardId: piece.cardId },
      host, structuredClone(status), { patterns: [{ id: 'fire-' + i, label: 'Fire' }] }));
  }
  const fetchImpl = async (url, init) => {
    const result = await r.fetchImpl(url, init);
    if (!url.endsWith('/control')) return result;
    const row = r.records.find(record => new URL(url).host === record.host);
    const { status } = row;
    const { patternId, clockMs } = JSON.parse(init.body);
    status.currentPatternId = status.currentLookId = patternId;
    if (clockMs === undefined) return result;
    const reply = { ...await result.json(), patternId, clockMs, appliedAtUptimeMs: 34, stateRevision: 2,
      projectHead: status.projectHead, projectFingerprint: status.projectFingerprint, blackout: false, outputCalibrationActive: false,
      affectedOutputScope: 'all-active-outputs', affectedOutputCount: 1, affectedOutputs: [status.outputs[0].id],
      confirmedLook: { patternId, zone: '', syncZones: true } };
    if (row.respond) return row.respond(reply);
    return Response.json(reply);
  };
  const options = { guardControllers: true, fetchImpl, selectingLook: () => true };
  const play = async (overrides = {}, mode = {}) => {
    const linkedLook = linkedLookClock(r.pieces, action, mode);
    const reservation = await reservePlace(r.pieces, { ...options, ...overrides, linkedLook });
    return sendToAll(r.pieces, action, { ...options, ...overrides, reservation });
  };
  return { ...r, options, play, writes: () => r.calls.filter(c => c.event === 'write') };
}

test('a full linked press sends one immediate look and clock per card, with fresh status before and after', async () => {
  const r = clockRoom(882);
  for (const mode of [{}, { wall: true, play: 'one' }, { wall: true, play: 'same' }]) {
    r.calls.length = 0;
    const sent = await r.play({ now: () => 0 }, mode);
    assert.deepEqual(sent.summary, { discovered: 2, available: 2, accepted: 2, verified: 2 });
    assert.equal(sent.spreadMs, 0);
    assert.deepEqual(r.calls.filter(call => call.event !== 'claim').map(call => call.event),
      ['read', 'read', 'write', 'write', 'read', 'read']);
    for (const [i, { piece, body, headers }] of r.writes().entries()) {
      assert.deepEqual(body, { patternId: 'fire-' + i, syncZones: true,
        clockMs: mode.play === 'one' && i ? 599400 : 600000,
        projectFingerprint: piece.projectFingerprint, expectedHead: piece.projectHead });
      assert.equal(headers.get('X-Lightweaver-Card-Id'), piece.cardId);
      assert.equal(headers.get('X-Lightweaver-Boot-Id'), piece.bootId);
      assert.ok(headers.get('X-Lightweaver-Controller-Generation'));
    }
    assert.equal(sent.combinedClock, true);
  }
});

test('no new clock for a solo, missing member, subset, ripple, live-only, scene or non-look press', () => {
  const { pieces } = clockRoom(883);
  const [a, b] = pieces;
  for (const mode of [{ ripple: true }, { subset: new Map() }]) assert.equal(linkedLookClock(pieces, action, mode), null);
  for (const send of [{ kind: 'power' }, { kind: 'look-id', lookId: 'fire-0' }, { ...action, livePatternId: 'fire' }]) {
    assert.equal(linkedLookClock(pieces, send), null);
  }
  assert.equal(linkedLookClock([a], action), null);
  for (const change of [{ reachable: false }, { sharedClock: false }, { capabilities: {} }, { exact: false }, { looks: [] }]) {
    assert.equal(linkedLookClock([a, { ...b, ...change }], action), null);
  }
});

test('one missing fresh clock capability or look keeps both commands on the original path', async () => {
  const r = clockRoom(884);
  const last = r.records[1].status;
  const original = structuredClone(last);
  for (const patch of [{ lookWithClockIds: [] }, { lookWithClockIds: ['other'] }, { lookWithClockIds: ['fire-1', 'fire-1'] },
    { outputs: [] }, { capabilities: { ...last.capabilities, lookWithClock: '1' } },
    { capabilities: { ...last.capabilities, sharedClock: 0 } }]) {
    Object.assign(last, original, patch, { controller: last.controller });
    r.calls.length = 0;
    const sent = await r.play();
    assert.equal(sent.combinedClock, undefined);
    assert.equal(sent.summary.verified, 2);
    assert.deepEqual(r.writes().map(write => write.body), [
      { patternId: 'fire-0', syncZones: true }, { patternId: 'fire-1', syncZones: true },
    ]);
  }
});

test('one member changing installation or membership cannot start a clock or reuse a previous reservation', async () => {
  const r = clockRoom(885);
  const last = r.records[1].status;
  const original = structuredClone(last);
  for (const patch of [{ projectHead: 'e'.repeat(64) }, { projectFingerprint: 'a'.repeat(64) },
    { bootId: 'new-boot' }, { cardId: r.pieces[0].cardId }, { streaming: true }]) {
    Object.assign(last, original, patch);
    assert.equal((await r.play()).stopped, true);
    assert.equal(r.writes().length, 0);
  }
  Object.assign(last, original);
  const hold = () => reservePlace(r.pieces, { ...r.options, linkedLook: linkedLookClock(r.pieces, action) });
  const send = (reservation, pieces = r.pieces) => sendToAll(pieces, action, { ...r.options, reservation });
  const earlier = await hold();
  await send(earlier, [...r.pieces].reverse());
  assert.equal(r.writes().length, 0);
  const smaller = await hold();
  await send(smaller, [r.pieces[0]]);
  assert.equal(r.writes().length, 0);
  const changed = await hold();
  r.pieces[1].projectHead = 'e'.repeat(64);
  await send(changed);
  assert.equal(r.writes().length, 0);
  r.pieces[1].projectHead = original.projectHead;
  const once = await hold();
  await send(once);
  await send(once);
  assert.equal(r.writes().length, 2);
});

test('a late refusal, uncertain clock or changed readback never confirms the whole group or repeats a command', async () => {
  const r = clockRoom(886);
  const last = r.records[1];
  for (const patch of [{ clockMs: 0 }, { clockMs: undefined }, { bootId: undefined }, { appliedAtUptimeMs: null },
    { affectedOutputScope: 'selected-zones' }, { affectedOutputCount: 0 }, { affectedOutputs: ['other'] },
    { projectHead: 'd'.repeat(64) }, { projectFingerprint: 'wrong' }, { outputCalibrationActive: true },
    { stateRevision: 0 }, { confirmedLook: { patternId: 'fire-1', zone: 'a', syncZones: true } },
    { blackout: true }, { patternId: 'wrong' }, { appliedPatternId: 'wrong' },
    () => { throw new TypeError('Lost reply'); },
    () => Response.json({ ok: false, reason: 'controller-held' }, { status: 409 }),
    reply => { last.status.streaming = true; return Response.json(reply); },
    reply => { last.status.playbackReady = false; return Response.json(reply); }]) {
    last.status.streaming = false;
    last.status.playbackReady = true;
    r.calls.length = 0;
    last.respond = typeof patch === 'function' ? patch : reply => Response.json({ ...reply, ...patch });
    const sent = await r.play();
    assert.deepEqual(sent.results.map(row => row.status), ['changed', 'failed'], JSON.stringify(patch));
    assert.equal(sent.combinedClock, true);
    assert.equal(sent.summary.verified, 1);
    if (last.status.streaming) assert.equal(sent.results[1].reason, 'stream-active');
    assert.equal(r.writes().length, 2);
    assert.equal(r.calls.filter(row => row.event === 'read' && row.piece === r.pieces[0]).length, 2);
  }
});

test('an exact clock press cannot downgrade during an editor handoff or bypass a changed assignment', async () => {
  const r = clockRoom(887);
  const last = r.pieces[1];
  const sent = await r.play({ withLook: (piece, write) => {
    if (piece === last) piece.exact = false;
    return write();
  } });
  assert.deepEqual(sent.results.map(result => result.status), ['changed', 'failed']);
  assert.equal(r.calls.filter(call => call.piece === last && call.event === 'read').length, 1);
  last.exact = true;
  r.calls.length = 0;
  const assignment = new AbortController();
  const reservation = await reservePlace(r.pieces, { ...r.options, assignment: assignment.signal,
    linkedLook: linkedLookClock(r.pieces, action) });
  assignment.abort();
  const aborted = await sendToAll(r.pieces, action, { ...r.options, reservation });
  assert.equal(aborted.summary.accepted, 0);
  assert.equal(r.writes().length, 0);
});

test('one shared clock removes one round of replies without delaying the second piece or sharing old status', async () => {
  const r = clockRoom(888);
  await r.play(); // The same two grants remain in place for each measured press.
  for (const fast of [true, false, true]) {
    r.records[1].status.lookWithClockIds = fast ? ['fire-1'] : [];
    const starts = [];
    let elapsed = 0;
    const options = { now: () => elapsed, fetchImpl: async (url, init) => {
      const start = elapsed;
      const write = url.endsWith('/control');
      if (write) starts.push(start);
      const response = await r.options.fetchImpl(url, init);
      // A deterministic link model with concurrent 20 ms reads and 120 ms writes.
      elapsed = Math.max(elapsed, start + (write ? 120 : 20));
      return response;
    } };
    const sent = await r.play(options);
    assert.equal(sent.summary.verified, 2);
    assert.equal(sent.spreadMs, 0);
    if (!sent.combinedClock) {
      const clocks = await sendClock(r.pieces, clockPlan(r.pieces), { ...options, reservation: sent.reservation });
      assert.ok(clocks.results.every(row => row.status === 'changed'));
    }
    assert.deepEqual(starts, fast ? [20, 20] : [20, 20, 160, 160]);
    assert.equal(elapsed, fast ? 160 : 280);
  }
});

test('the final All receipt waits until both shared-clock requests settle', async () => {
  const r = room(296);
  const panel = new AbortController();
  for (const piece of r.pieces) piece.sharedClock = true;
  const report = await r.send({ assignment: panel.signal });
  const replies = Promise.withResolvers();
  const started = Promise.withResolvers();
  let pending = true;
  let clocks = 0;
  const line = () => groupControlLine(groupControlSummary(report, r.pieces, pending));
  const clock = sendClock(r.pieces, clockPlan(r.pieces), {
    reservation: report.reservation,
    fetchImpl: async (url, init) => {
      assert.equal(JSON.parse(init.body).clockMs, 0);
      if (++clocks === 2) started.resolve();
      await replies.promise;
      return r.fetchImpl(url, init);
    },
  }).finally(() => { pending = false; });
  await started.promise;
  const during = line();
  replies.resolve();
  const { results } = await clock;
  panel.abort();
  assert.deepEqual(results.map(result => result.status), ['changed', 'changed']);
  assert.equal(during, '2 discovered · 2 available');
  assert.equal(line(), '2 discovered · 2 available · 2 accepted · 2 verified');
});

test('a takeover retires the in-step claim, keeps the last receipt and never replays it after release', async () => {
  const r = room(281);
  const panel = new AbortController();
  const sent = await r.send({ assignment: panel.signal });
  const choice = { target: 'all' };
  const report = { choice, controls: sent.reservation.controls, summary: sent.summary };
  const message = { choice, text: 'Changed on 2 of 2. 2 pieces are in step.', spread: 7, controls: report.controls };
  const show = () => placeFeedback(choice, message, report);
  assert.equal(show().sentence, message.text);
  assert.equal(show().report.summary.available, 2);
  r.calls.length = 0;
  const update = (index, active) => {
    const { host, piece, status } = r.records[index];
    status.controller = { ...status.controller, generation: status.controller.generation + 1,
      label: active ? 'Second window' : '', screen: active ? 'Layout' : '', active };
    observeCardController({ card: { id: piece.cardId }, host, transport: 'direct', readiness: structuredClone(status) });
  };
  update(1, true);
  assert.equal(show().report.summary.available, 1);
  assert.equal(show().report.summary.historical, true);
  assert.match(show().sentence, /Control changed/);
  assert.doesNotMatch(show().sentence, /in step/);
  assert.equal(show().spread, null);
  update(1, false);
  assert.equal(show().report.summary.available, 1, 'a released member remains parked until rejoined');
  update(0, false);
  assert.equal(show().report.summary.available, 0);
  assert.equal(show().report.summary.accepted, 2);
  assert.equal(show().report.summary.verified, 2);
  assert.doesNotMatch(show().sentence, /in step/);
  assert.equal(placeFeedback({ ...choice }, message, report).report, null);
  assert.equal(sent.summary.available, 2, 'the original result is immutable');
  assert.deepEqual(r.calls, []);
  panel.abort();
});

test('a peer release updates only eligible members and retires the old partial offer', async () => {
  const r = room(282, { held: true });
  const choice = { target: 'all' };
  const sent = await r.send();
  const report = { choice, controls: sent.reservation.controls, summary: sent.summary, retry: assert.fail };
  const message = { choice, text: sendSentence(sent.results), controls: report.controls };
  const { piece, status, host } = r.records[0];
  assert.equal(placeMemberAvailable(piece), false);
  assert.equal(placeFeedback(choice, message, report).report.retry, assert.fail);
  r.calls.length = 0;
  observeCardController({ card: { id: piece.cardId }, host, transport: 'direct', readiness: {
    ...status, controller: { generation: 2, active: false, busy: false },
  } });
  const after = placeFeedback(choice, message, report);
  assert.equal(placeMemberAvailable(piece), true, 'a new release supersedes the active discovery snapshot');
  assert.equal(after.report.summary.available, 2);
  assert.equal(after.report.summary.accepted, 0);
  assert.equal(after.report.retry, null);
  assert.doesNotMatch(after.sentence, /Stage PC/);
  assert.deepEqual(r.calls, []);
});

test('a fresh discovery showing a new owner takes precedence over an old free entry', () => {
  const r = room(284);
  const { piece, host, status } = r.records[0];
  observeCardController({ card: { id: piece.cardId }, host, transport: 'direct', readiness: status });
  assert.equal(placeMemberAvailable(piece), true);
  const fresh = { ...piece, controller: { ...status.controller, generation: 2, active: true, label: 'Stage PC' } };
  noteSeenCard(fresh);
  assert.equal(placeMemberAvailable(fresh), false);
  assert.deepEqual(r.calls, []);
});

test('a routine renewal keeps the clock result, while a new boot preserves distinct acceptance and verification counts', async () => {
  const r = room(283, { dropped: 'Mandala' });
  const choice = { target: 'all' };
  const sent = await r.send();
  const report = { choice, controls: sent.reservation.controls, summary: sent.summary };
  const message = { choice, text: sendSentence(sent.results), controls: report.controls };
  const { piece, status, host } = r.records[1];
  const observe = values => observeCardController({ card: { id: piece.cardId }, host, transport: 'direct',
    readiness: { ...structuredClone(status), ...values } });
  r.calls.length = 0;
  observe({});
  assert.equal(placeFeedback(choice, message, report).report, report);
  observe({ bootId: 'changed' });
  const stale = placeFeedback(choice, message, report);
  assert.equal(stale.report.summary.available, 1);
  assert.equal(stale.report.summary.accepted, 1);
  assert.equal(stale.report.summary.verified, 2);
  assert.equal(placeFeedback(choice, { choice, text: 'A mood is saved.' }, report).sentence, 'A mood is saved.');
  assert.deepEqual(r.calls, []);
});

test('a stale room rejoin never claims a different boot, generation, project, busy or held card', async () => {
  for (const [i, patch] of [{ bootId: 'other' }, { cardId: 'lw-111111111111' }, { projectHead: 'e'.repeat(64) },
    { projectId: 'other' }, { projectRevision: 4 }, { controller: { busy: true } },
    { wifi: { transitionPending: true } }, { capabilities: { exactWrites: { version: 1 } } },
    { controller: { active: true, label: 'Other PC' } }, { controller: { generation: 42 } }].entries()) {
    const r = await releasedRoom(251 + i);
    if (patch.controller) Object.assign(r.status.controller, patch.controller);
    else Object.assign(r.status, patch);
    const result = await r.join();
    assert.equal(result.stopped, true);
    assert.deepEqual(r.calls.map(item => item.event), ['read']);
    assert.notEqual(getCardController(r.piece.cardId).state, 'owned');
  }
});

test('closing a group during a rejoin releases its late provisional claim only', async () => {
  const r = await releasedRoom(249);
  const scope = new AbortController();
  const result = await r.join({ assignment: scope.signal, fetchImpl: async (url, init) => {
    const answer = await r.fetchImpl(url, init);
    if (r.calls.at(-1).event === 'claim') scope.abort();
    return answer;
  } });
  assert.equal(result.stopped, true);
  assert.deepEqual(r.calls.map(item => item.event), ['read', 'claim', 'release']);
  assert.equal(getCardController(r.pieces[0].cardId).state, 'owned');
  assert.equal(getCardController(r.piece.cardId).state, 'view');
});

test('a peer winning the rejoin race is shown by name without another request', async () => {
  const r = await releasedRoom(262);
  const actions = [];
  const result = await r.join({ fetchImpl: async (url, init) => {
    if (!url.endsWith('/controller')) return r.fetchImpl(url, init);
    const { action, expectedGeneration, cardId, bootId } = JSON.parse(init.body);
    actions.push(action);
    return Response.json({ ok: false, reason: 'controller-held', cardId, bootId, controller: {
      generation: expectedGeneration + 1, active: true, expiresInMs: 15000, busy: false, label: 'Other PC',
    } }, { status: 409 });
  } });
  assert.equal(result.stopped, true);
  assert.deepEqual(actions, ['claim']);
  const row = controllerRows().find(item => item.id === r.piece.cardId);
  assert.equal(row.owned, false);
  assert.equal(row.label, 'Other PC');
  assert.equal(row.rejoin, undefined);
});

test('a stale claim reply cannot authorize or release a newly selected route or boot', async () => {
  for (const [i, change] of ['host', 'boot'].entries()) {
    const r = await releasedRoom(263 + i);
    const prior = structuredClone(r.status);
    const result = await r.join({ fetchImpl: async (url, init) => {
      const answer = await r.fetchImpl(url, init);
      if (r.calls.at(-1).event === 'claim') {
        const moved = change === 'boot' ? { ...prior, bootId: 'new-boot' } : prior;
        observeCardController({ card: { id: r.piece.cardId }, transport: 'direct', readiness: moved,
          host: change === 'host' ? 'another.local' : r.piece.host, validatedBootId: moved.bootId });
      }
      return answer;
    } });
    assert.equal(result.stopped, true, change);
    assert.notEqual(getCardController(r.piece.cardId).state, 'owned');
    assert.deepEqual(r.calls.map(item => item.event), ['read', 'claim']);
  }
});

test('All refuses another owner and allows only the explicit available subset', async () => {
  const r = room(61, { held: true });
  const blocked = await r.send();
  assert.equal(blocked.stopped, true);
  assert.equal(blocked.summary.available, 1);
  assert.equal(blocked.results[0].reason, 'controller-held');
  assert.equal(blocked.results[0].label, 'Stage PC');
  assert.equal(r.calls.some(item => item.event !== 'read'), false);
  const partial = await r.send({ allowPartial: true });
  assert.deepEqual(partial.summary, { discovered: 2, available: 1, accepted: 1, verified: 1 });
  assert.deepEqual(r.calls.filter(item => item.event === 'write').map(item => item.piece.name), ['Mandala']);
});
test('a reassigned group stops an outstanding claim and releases the original provisional grant', async () => {
  const r = room(231);
  const assignment = new AbortController();
  const fetchImpl = async (url, init) => {
    const reply = await r.fetchImpl(url, init);
    if (r.calls.at(-1).event === 'claim') assignment.abort();
    return reply;
  };
  const result = await r.send({ fetchImpl, assignment: assignment.signal });
  assert.equal(result.stopped, true);
  assert.deepEqual(r.calls.filter(call => call.event !== 'read').map(call => call.event), ['claim', 'release']);
  assert.equal(getCardController(r.pieces[1].cardId).state, 'free');
});

test('a reassigned group cannot use a dispatched receipt as fresh feedback or controller source', async () => {
  const r = room(232);
  const assignment = new AbortController();
  const receipts = [];
  const fetchImpl = async (url, init) => {
    const reply = await r.fetchImpl(url, init);
    if (url.endsWith('/control')) assignment.abort();
    return reply;
  };
  const result = await r.send({ fetchImpl, assignment: assignment.signal, onLateReceipt: piece => receipts.push(piece) });
  assert.equal(result.summary.accepted, 0);
  assert.deepEqual(receipts, []);
  for (const piece of r.pieces) assert.notEqual(getCardController(piece.cardId).source, 'Fire');
});
test('All reserves by full ID in order before sending distinct fenced requests', async () => {
  const r = room(62);
  const all = await r.send();
  assert.deepEqual(all.summary, { discovered: 2, available: 2, accepted: 2, verified: 2 });
  const active = r.calls.filter(item => item.event !== 'read');
  assert.deepEqual(active.map(item => item.event), ['claim', 'claim', 'write', 'write']);
  assert.deepEqual(active.slice(0, 2).map(item => item.piece.name), ['Mandala', 'Tree']);
  for (const event of active.slice(2)) {
    assert.equal(event.headers.get('X-Lightweaver-Controller-Generation'), '2');
    assert.equal(event.headers.get('X-Lightweaver-Controller'), active[0].body.controllerId);
    assert.equal(event.headers.get('X-Lightweaver-Card-Id'), event.piece.cardId);
    assert.equal(event.headers.get('X-Lightweaver-Boot-Id'), 'b1');
  }
});
test('All releases only its reservations if the second card goes busy before dispatch', async () => {
  const r = room(63, { rejectSecond: true });
  const all = await r.send();
  assert.equal(all.stopped, true);
  assert.deepEqual(r.calls.filter(item => item.event !== 'read').map(item => item.event), ['claim', 'claim', 'release']);
  assert.equal(getCardController(r.pieces[1].cardId).state, 'free');
  const subset = await r.send({ excluded: all.reservation.failures });
  assert.equal(subset.summary.accepted, 1);
  assert.deepEqual(r.calls.filter(item => item.event === 'write').map(item => item.piece.name), ['Mandala']);
});
test('All checks just the uncertain member after a lost reply without repeating its write', async () => {
  const r = room(64, { dropped: 'Mandala' });
  const all = await r.send();
  assert.equal(all.results[0].status, 'changed');
  assert.equal(all.results[1].status, 'failed');
  assert.equal(all.results[1].readback, 'matches');
  assert.equal(all.results[1].reportedLookId, 'fire-1');
  assert.equal(all.summary.verified, 2);
  assert.equal(all.summary.accepted, 1);
  assert.equal(r.calls.filter(item => item.event === 'write').length, 2);
  assert.deepEqual(r.calls.filter(item => item.event === 'read').map(item => item.piece.name), ['Tree', 'Mandala', 'Mandala']);
});

test('a readback must not confirm a competing source or a changed controller after an incomplete reply', async () => {
  for (const [i, changed] of [{ streaming: true }, { blackout: true }, { safeMode: true },
    { currentPatternId: 'another' }, { lwOutput: { sourceClass: 'external' } },
    { controller: { active: true, busy: false, generation: 77, expiresInMs: 15000 } }].entries()) {
    const r = room(200 + i, { dropped: 'Mandala' });
    const fetchImpl = async (url, init) => {
      try { return await r.fetchImpl(url, init); }
      catch (error) { Object.assign(r.records[1].status, changed); throw error; }
    };
    const result = await r.send({ fetchImpl });
    assert.equal(result.summary.verified, 1);
    assert.equal(result.results[1].reportedLookId, undefined);
    assert.equal(r.calls.filter(call => call.event === 'write').length, 2);
  }
});

test('a late receipt can update only the previous member’s exact look or power state', async () => {
  for (const [index, kind] of ['look', 'power', 'bad echo', 'missing echo', 'closed'].entries()) {
    const r = room(210 + index);
    const original = r.pieces[0];
    const receipts = [];
    let current = true;
    const controller = new AbortController();
    const fetchImpl = async (url, init) => {
      const reply = await r.fetchImpl(url, init);
      if (!url.endsWith('/control')) return reply;
      current = false;
      if (kind === 'closed') controller.abort();
      const ack = await reply.json();
      if (kind !== 'missing echo') ack.blackout = kind === 'bad echo';
      return Response.json(ack);
    };
    const pressed = kind === 'look' ? action : { kind: 'power', on: true };
    const result = await sendToAll([original], pressed, { fetchImpl, signal: controller.signal,
      current: () => current, onLateReceipt: piece => { receipts.push(piece); return true; } });
    assert.deepEqual(receipts, ['look', 'power'].includes(kind) ? [original] : []);
    assert.equal(result.summary.accepted, 0);
    assert.equal(r.calls.filter(call => call.event === 'write').length, 1);
  }
});
test('no commands after a selection round-trip, a boot change, foreign backup or duplicate target', async () => {
  for (let n = 65; n <= 68; n++) {
    const r = room(n);
    if (n === 65) r.records[0].status.projectHead = 'e'.repeat(64);
    if (n === 66) r.records[1].status.bootId = 'b2';
    if (n === 67) r.pieces[1] = { ...r.pieces[0], artworkId: 'other' };
    const all = await r.send({ current: () => n !== 68 });
    assert.equal(all.stopped, true);
    assert.equal(r.calls.some(item => item.event !== 'read'), false);
  }
});

test('a failed recheck retires the old discovery and an explicit subset retains its original refusal', async () => {
  for (const [n, change, reason] of [[69, { bootId: 'b2' }, 'card-restarted'],
    [70, { cardId: 'lw-121212121212' }, 'wrong-card'], [71, { wifi: { transitionPending: true } }, 'wifi-pending']]) {
    const r = room(n);
    Object.assign(r.records[0].status, change);
    const blocked = await r.send();
    assert.equal(blocked.summary.discovered, 1);
    assert.equal(blocked.stopped, true);
    assert.equal(blocked.results[0].reason, reason);
    const subset = await r.send({ excluded: blocked.reservation.failures });
    assert.equal(subset.summary.accepted, 1);
    assert.equal(subset.results[0].reason, reason);
    assert.equal(r.calls.filter(c => c.piece.name === 'Tree').length, 1);
    assert.doesNotMatch(sendSentence(subset.results), /does not have that look/);
  }
});
test('a held member stays excluded and named even if it becomes free before explicit partial play', async () => {
  const r = room(72, { held: true });
  const blocked = await r.send();
  r.records[0].status.controller = { active: false, generation: 2, busy: false, expiresInMs: 0 };
  const subset = await r.send({ excluded: blocked.reservation.failures });
  assert.equal(subset.summary.accepted, 1);
  assert.match(sendSentence(subset.results), /Stage PC controls Tree/);
  assert.equal(r.calls.filter(c => c.piece.name === 'Tree').length, 1);
});
