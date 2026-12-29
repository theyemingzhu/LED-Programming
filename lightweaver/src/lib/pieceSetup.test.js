import test from 'node:test';
import assert from 'node:assert/strict';
import {
  choosePlace, clearPieceSetup, finishPieceStep, forgetPageWifi, getPieceSetup, keepsPageWifi, namesSentence, nextPieceCard,
  otherPieceOnCard, pageWifi, pageWifiName, patchPieceSetup, piecesTogether, pieceTie, rememberPageWifi, secondName,
  makesPieces, PIECE_STEPS, pieceArtworkName, pieceStepLabel, pieceStepState, setKeepPageWifi, startPieceStep, stopPieceStep,
  checkingJoinedPieceId, suggestedPiece, wiringIsComplete,
} from './pieceSetup.js';
import { reachJoinedCard, runPieceSetup, waitForLight } from './pieceSetupRun.js';

const SECRET = 'Only-this-page-4471';

test('checking a USB join belongs only to the active setup and ends on failure or progress', () => {
  const loading = { phase: 'working', step: 'load', done: ['software', 'wifi'],
    card: { cardId: 'lw-one', bootId: 'new-boot', host: '192.168.2.20' } };
  assert.equal(checkingJoinedPieceId(loading), 'lw-one');
  for (const patch of [{ phase: 'pick' }, { step: 'lights' }, { problem: { step: 'load' } },
    { done: ['software'] }, { card: null }, { card: { ...loading.card, bootId: '' } }]) {
    assert.equal(checkingJoinedPieceId({ ...loading, ...patch }), '');
  }
});

// Every way a page can keep something, watched at once.
function watchStorage() {
  const writes = [];
  const store = name => new Proxy({}, {
    get: (_, key) => (key === 'getItem' ? () => null : key === 'length' ? 0
      : (...args) => { writes.push([name, String(key), ...args]); }),
    set: (_, key, value) => { writes.push([name, String(key), value]); return true; },
  });
  const cookie = [];
  const before = {};
  const fakes = {
    localStorage: store('localStorage'), sessionStorage: store('sessionStorage'), indexedDB: store('indexedDB'), caches: store('caches'),
    document: { get cookie() { return ''; }, set cookie(value) { cookie.push(value); } },
    fetch: async (...args) => { writes.push(['fetch', ...args]); throw new Error('no network'); },
    history: { pushState: (...args) => writes.push(['history', ...args]), replaceState: (...args) => writes.push(['history', ...args]) },
  };
  for (const [name, value] of Object.entries(fakes)) {
    before[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const said = [];
  const speak = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) { speak[level] = console[level]; console[level] = (...args) => said.push(args); }
  return {
    writes, cookie, said,
    restore() {
      for (const [name, descriptor] of Object.entries(before)) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
      }
      Object.assign(console, speak);
    },
  };
}

test.beforeEach(clearPieceSetup);

test('a partial write and a Wi-Fi join never read like success, even at the end of the write', () => {
  assert.equal(pieceStepLabel('software', { state: 'now', percent: 0.21 }), 'Installing card software… 21%');
  assert.equal(pieceStepLabel('software', { state: 'now', percent: 0.999 }), 'Installing card software… 99%');
  assert.equal(pieceStepLabel('software', { state: 'now', percent: 1 }), 'Checking card software…');
  assert.equal(pieceStepLabel('software', { state: 'now', percent: null, wifiState: 'connecting' }), 'Checking card software…');
  assert.equal(pieceStepLabel('software', { state: 'done' }), 'Card software installed');
  const details = { network: 'Art Studio', password: SECRET };
  assert.equal(pieceStepLabel('wifi', { ...details, state: 'now', wifiState: 'joining' }), 'Joining Wi-Fi…');
  assert.equal(pieceStepLabel('wifi', { ...details, state: 'now', wifiState: 'joined' }), 'Checking the Wi-Fi connection…');
  assert.equal(pieceStepLabel('wifi', { ...details, state: 'done' }), 'Joined Art Studio');
  assert.equal(pieceStepLabel('wifi', { state: 'done' }), 'Joined Wi-Fi');
});

test('the five setup steps have separate waiting, working, unconfirmed and complete messages', () => {
  for (const step of PIECE_STEPS) {
    const labels = ['later', 'now', 'stopped', 'done'].map(state =>
      pieceStepLabel(step, { state, network: 'Studio network', name: 'Mandala Test', password: SECRET }));
    assert.equal(new Set(labels).size, 4, step);
    assert.ok(labels.every(label => label && !label.includes(SECRET)));
    for (const label of labels.slice(0, 3)) {
      assert.doesNotMatch(label, /installed|joined|Studio network|^loaded|lights on|^added/i);
    }
  }
});

test('a USB failure pauses only the current line and leaves completed steps alone on retry', () => {
  startPieceStep('software');
  assert.equal(pieceStepState('software', getPieceSetup(), 'error'), 'stopped');
  assert.equal(pieceStepState('wifi', getPieceSetup(), 'error'), 'later');
  finishPieceStep('software');
  startPieceStep('wifi');
  for (const wifiState of ['failed', 'error', 'save-pending', 'configured']) {
    assert.equal(pieceStepState('software', getPieceSetup(), wifiState), 'done');
    assert.equal(pieceStepState('wifi', getPieceSetup(), wifiState), 'stopped');
  }
  assert.equal(pieceStepState('wifi', getPieceSetup(), 'joining'), 'now');
  finishPieceStep('wifi');
  stopPieceStep('load', 'Check the card.');
  assert.equal(pieceStepState('wifi', getPieceSetup(), 'joined'), 'done');
  assert.equal(pieceStepState('load', getPieceSetup(), 'joined'), 'stopped');
  assert.equal(pieceStepState('lights', getPieceSetup(), 'joined'), 'later');
});

test('the success note names only the same artwork on the same card if the project title differs', () => {
  const setup = { name: 'Mandala Test', card: { cardId: 'lw-ee68' }, artworkId: 'wall-art' };
  const artwork = { name: 'East wall', cardId: 'lw-ee68', artworkId: 'wall-art' };
  const name = change => pieceArtworkName({ ...setup, pieces: [{ ...artwork, ...change }] });
  assert.equal(name({}), 'East wall');
  assert.equal(name({ cardId: 'lw-4f7c' }), '');
  assert.equal(name({ artworkId: 'other' }), '');
  assert.equal(name({ name: 'Mandala Test' }), '');
  assert.equal(pieceArtworkName({ pieces: [{ name: 'Unrelated' }] }), '');
});

test('the Wi-Fi is kept in memory only: nothing is stored, sent or logged', () => {
  const watch = watchStorage();
  try {
    assert.equal(rememberPageWifi({ ssid: 'Art Studio', password: SECRET }), true);
    assert.deepEqual(pageWifi(), { ssid: 'Art Studio', password: SECRET, openNetwork: false });
    patchPieceSetup({ phase: 'working', network: 'Art Studio' });
    finishPieceStep('wifi');
    nextPieceCard();
    assert.equal(pageWifi().password, SECRET);
    // The setup itself, which screens and reports read, never holds it.
    assert.equal(JSON.stringify(getPieceSetup()).includes(SECRET), false);
    setKeepPageWifi(false);
  } finally { watch.restore(); }
  assert.deepEqual(watch.writes, []);
  assert.deepEqual(watch.cookie, []);
  assert.deepEqual(watch.said, []);
});

test('turning the tick off forgets the Wi-Fi at once and keeps nothing after', () => {
  rememberPageWifi({ ssid: 'Art Studio', password: SECRET });
  setKeepPageWifi(false);
  assert.equal(pageWifi(), null);
  assert.equal(pageWifiName(), '');
  assert.equal(rememberPageWifi({ ssid: 'Art Studio', password: SECRET }), false);
  assert.equal(pageWifi(), null);
  setKeepPageWifi(true);
  assert.equal(pageWifi(), null, 'turning it on again does not bring it back');
});

test('an open network needs no password; a missing one is not kept', () => {
  assert.equal(rememberPageWifi({ ssid: 'Art Studio', password: '' }), false);
  assert.equal(rememberPageWifi({ ssid: 'Guest', openNetwork: true, password: 'x' }), true);
  assert.deepEqual(pageWifi(), { ssid: 'Guest', password: '', openNetwork: true });
  forgetPageWifi();
  assert.equal(pageWifi(), null);
});

test('another person signing in starts clean', () => {
  rememberPageWifi({ ssid: 'Art Studio', password: SECRET });
  patchPieceSetup({ phase: 'lit', pieces: [{ artworkId: 'a' }] });
  setKeepPageWifi(false);
  clearPieceSetup();
  assert.equal(pageWifi(), null);
  assert.equal(keepsPageWifi(), true);
  assert.deepEqual(getPieceSetup().pieces, []);
});

test('wiring is complete only when every strip is on a pin', () => {
  const strips = [{ id: 's1' }, { id: 's2' }];
  const run = id => ({ type: 'strip', source: { stripId: id } });
  const ok = { ok: true };
  assert.equal(wiringIsComplete({ strips, wiring: { runs: [run('s1'), run('s2')] }, compiledWiring: ok }), true);
  assert.equal(wiringIsComplete({ strips, wiring: { runs: [run('s1')] }, compiledWiring: ok }), false);
  assert.equal(wiringIsComplete({ strips, wiring: { runs: [run('s1'), run('s2')] }, compiledWiring: { ok: false } }), false);
  assert.equal(wiringIsComplete({ strips, wiring: { runs: [run('s1'), run('s2')] }, compiledWiring: ok, patchBoard: { dataWireCountNeedsReview: true } }), false);
  assert.equal(wiringIsComplete({ strips: [], wiring: { runs: [] }, compiledWiring: ok }), false);
  assert.equal(wiringIsComplete({}), false);
});

test('the question is asked only when another card plays the project', () => {
  const project = { id: 'p1', title: 'Tree', embeddedProjectId: 'lwproj-tree' };
  assert.deepEqual(pieceTie(project, {}), { ask: false, name: '', artworkId: '' });
  assert.deepEqual(pieceTie(project, { artworks: [{ id: 'a', name: 'Tree by the door', projectId: 'p1', cardId: 'lw-1' }] }),
    { ask: true, name: 'Tree by the door', artworkId: 'a' });
  assert.equal(pieceTie(project, { artworks: [{ id: 'a', name: 'Tree', projectId: 'p1', cardId: 'lw-1' }], cardId: 'lw-1' }).ask, false);
  assert.deepEqual(pieceTie(project, { artworks: [{ id: 'a', name: 'Tree', projectId: 'p1', cardId: null }] }), { ask: false, name: 'Tree', artworkId: 'a' });
  assert.deepEqual(pieceTie(project, { cards: [{ cardId: 'lw-2', name: 'Hall', projectId: 'lwproj-tree' }] }), { ask: true, name: 'Hall', artworkId: '' });
});

test('a card that is another piece is named; the piece itself is not', () => {
  const artworks = [{ id: 'a', name: 'Tree', cardId: 'lw-1' }];
  assert.equal(otherPieceOnCard('lw-1', artworks)?.name, 'Tree');
  assert.equal(otherPieceOnCard('lw-1', artworks, 'a'), null);
  assert.equal(otherPieceOnCard('lw-2', artworks), null);
});

test('a second one gets the next free name', () => {
  assert.equal(secondName('Tree', ['Tree']), 'Tree 2');
  assert.equal(secondName('Tree', ['Tree', 'tree 2']), 'Tree 3');
});

test('a piece goes to the last place on the same Wi-Fi, else to one named after it', () => {
  const places = [{ id: 'x', name: 'art studio' }, { id: 'y', name: 'Gallery' }];
  assert.deepEqual(choosePlace({ network: 'Art Studio', places, pieces: [{ network: 'Art Studio', placeId: 'y' }] }), { placeId: 'y', newName: '' });
  assert.deepEqual(choosePlace({ network: 'Art Studio', places, pieces: [{ network: 'Home', placeId: 'y' }] }), { placeId: 'x', newName: '' });
  assert.deepEqual(choosePlace({ network: 'Barn', places }), { placeId: '', newName: 'Barn' });
});

test('pieces play together only on one network and in one place, in the order they were added', () => {
  const tree = { artworkId: 'a', name: 'Tree', placeId: 'x', network: 'N' };
  const mandala = { artworkId: 'b', name: 'Mandala', placeId: 'x', network: 'N' };
  assert.deepEqual(piecesTogether([tree]), []);
  assert.deepEqual(piecesTogether([tree, mandala]), [tree, mandala]);
  assert.deepEqual(piecesTogether([tree, { ...mandala, network: 'M' }]), []);
  assert.deepEqual(piecesTogether([tree, { ...mandala, placeId: 'z' }]), []);
  assert.equal(namesSentence(['Tree', 'Mandala', 'Sun']), 'Tree, Mandala and Sun');
});

const CARD = { cardId: 'lw-1', host: '192.168.1.5', buildId: 'b1', firmwareVersion: '1.5.0' };
const pendingCard = { ...CARD, bootId: 'boot-1', buildNumber: 8, handoffGeneration: 3 };
const answer = extra => ({ cardId: 'lw-1', buildId: 'b1', firmwareVersion: '1.5.0', buildNumber: 8, bootId: 'boot-1',
  wifi: { stationIp: '192.168.1.5', transition: 'station', transitionPending: false }, ...extra });
const clock = () => { let at = 0; return { now: () => at, wait: async ms => { at += ms; } }; };

test('a just joined card is acknowledged once, after it proved who it is', async () => {
  let held = true;
  const sent = [];
  const found = await reachJoinedCard(pendingCard, {
    ...clock(),
    readStatus: async () => answer(held ? { wifi: { stationIp: CARD.host, transition: 'handoff-ready', transitionPending: true, handoffGeneration: 3 } } : {}),
    acknowledge: async (host, body) => { sent.push([host, body]); held = false; return true; },
  });
  assert.equal(found.bootId, 'boot-1');
  assert.deepEqual(sent, [[CARD.host, { bootId: 'boot-1', handoffGeneration: 3 }]]);
});

test('a piece cannot load over a different USB join or restart', async () => {
  for (const changes of [{ bootId: 'other-boot' }, { buildNumber: 9 }, { handoffGeneration: 4 }, { handoffGeneration: undefined }]) {
    let sent = 0;
    await assert.rejects(reachJoinedCard({ ...pendingCard, ...changes }, {
      ...clock(),
      readStatus: async () => answer(sent ? {} : { wifi: { stationIp: CARD.host, transition: 'handoff-ready', transitionPending: true, handoffGeneration: 3 } }),
      acknowledge: async () => { sent++; return true; },
    }), /restart|software|join|connection changed/i);
    assert.equal(sent, 0);
  }
});

test('another card, other card software or silence stops with a plain sentence and sends nothing', async () => {
  const never = async () => { throw new Error('must not be sent'); };
  await assert.rejects(reachJoinedCard(CARD, { ...clock(), readStatus: async () => answer({ cardId: 'lw-9' }), acknowledge: never }), /Another card/);
  await assert.rejects(reachJoinedCard(CARD, { ...clock(), readStatus: async () => answer({ buildId: 'b0' }), acknowledge: never }), /different card software/);
  await assert.rejects(reachJoinedCard(CARD, { ...clock(), readStatus: async () => null, acknowledge: never }), /cannot reach it at 192\.168\.1\.5/);
  await assert.rejects(reachJoinedCard(CARD, { ...clock(), acknowledge: never,
    readStatus: async () => { throw Object.assign(new Error('x'), { reason: 'network-denied' }); } }), /not allowed to reach devices/);
});

function begin() {
  patchPieceSetup({ phase: 'working', name: 'Tree', network: 'N', card: CARD, done: ['software', 'wifi'] });
}

const settledCard = (overrides = {}) => answer({
  app: 'Lightweaver', bootId: 'new-boot', provisioningContractVersion: 1, knownGoodProject: false,
  mode: 'factory-flash', source: 'defaults', commandReady: false, outputReady: false,
  wifi: { ...answer().wifi, transport: 'station', ip: CARD.host, handoffGeneration: 0, apActive: false, networkBindingsPending: false },
  ...overrides,
});

test('the piece setup stops on the setup network with instructions for Try again', async () => {
  await assert.rejects(reachJoinedCard(pendingCard, {
    ...clock(), readStatus: async () => settledCard({ bootId: 'boot-1',
      wifi: { transport: 'ap', transition: 'recovery-ap', phase: 'recovery-ap', transitionPending: false, stationIp: '' } }),
  }), error => /setup network/i.test(error.message) && /try again/i.test(error.message) && !/look again/i.test(error.message));
});

test('an explicit retry can load an empty restarted card, but an occupied or uncertain card gets verification only', async () => {
  for (const held of [{}, { projectId: 'other' }, { projectHead: 'other' }, { projectRevision: 3 }, { safeMode: true },
    { knownGoodProject: true }, { knownGoodProject: undefined }, { bootId: 'boot-1', projectId: 'other' }]) {
    begin();
    patchPieceSetup({ card: pendingCard, problem: { step: 'load', sentence: 'Stopped' } });
    const decisions = [];
    const ok = await runPieceSetup({
      reach: (card, options) => reachJoinedCard(card, { ...clock(), ...options, readStatus: async () => settledCard(held) }),
      connect: async () => {},
      save: async ({ verifyOnly }) => { decisions.push(verifyOnly); throw new Error('Stop before writing'); },
      register: async () => assert.fail('not verified'),
    });
    assert.equal(ok, false);
    assert.deepEqual(decisions, [Object.keys(held).length > 0]);
  }
});

test('retrying lights is verification only, even if the card was cleared', async () => {
  begin();
  patchPieceSetup({ card: pendingCard, done: ['software', 'wifi', 'load'], problem: { step: 'lights', sentence: 'Dark' } });
  let decision;
  await runPieceSetup({
    reach: async () => ({ bootId: 'new-boot', status: settledCard() }), connect: async () => {},
    save: async ({ verifyOnly }) => { decision = verifyOnly; throw new Error('Not verified'); },
  });
  assert.equal(decision, true);
  assert.equal(getPieceSetup().problem.step, 'lights');
});

test('the list stops at the line that failed, and Try again goes on from there', async () => {
  begin();
  const calls = [];
  let refuse = true;
  const deps = {
    reach: async () => { calls.push('reach'); return { bootId: 'boot-1' }; },
    connect: async () => { calls.push('connect'); },
    save: async ({ onLoaded }) => { calls.push('save'); onLoaded(); return { cardId: 'lw-1' }; },
    register: async () => { calls.push('register'); if (refuse) throw new Error('The library did not answer.'); return { artworkId: 'a', placeId: 'x', name: 'Tree', network: 'N' }; },
  };
  assert.equal(await runPieceSetup(deps), false);
  assert.equal(getPieceSetup().phase, 'working');
  assert.deepEqual(getPieceSetup().problem, { step: 'piece', sentence: 'The library did not answer.' });
  assert.equal(getPieceSetup().done.includes('piece'), false);
  refuse = false;
  assert.equal(await runPieceSetup(deps), true);
  assert.deepEqual(calls, ['reach', 'connect', 'save', 'register', 'register'], 'the card is not written again');
  assert.equal(getPieceSetup().phase, 'lit');
  assert.equal(getPieceSetup().pieces.length, 1);
});

test('lights that never report on stop at Lights on, with Loading done', async () => {
  begin();
  await runPieceSetup({
    reach: async () => ({ bootId: 'b' }), connect: async () => {},
    save: async ({ onLoaded }) => { onLoaded(); throw new Error('The lights did not start.'); },
    register: async () => assert.fail('must not register'),
  });
  assert.equal(getPieceSetup().problem.step, 'lights');
  assert.deepEqual(getPieceSetup().done, ['software', 'wifi', 'load']);
});

test('a step that starts again clears the old sentence', () => {
  begin();
  patchPieceSetup({ problem: { step: 'load', sentence: 'x' } });
  startPieceStep('load');
  assert.equal(getPieceSetup().problem, null);
});

test('"Lights on" needs the card to say it is sending light', async () => {
  const lit = { cardId: 'lw-1', currentPatternId: 'ember', lwOutput: { brightnessByte: 90 } };
  const answers = [null, { ...lit, lwOutput: { brightnessByte: 0 } }, lit];
  assert.equal(await waitForLight(CARD, { ...clock(), readStatus: async () => answers.shift() }), lit);
  await assert.rejects(waitForLight(CARD, { ...clock(), readStatus: async () => ({ ...lit, currentPatternId: 'blackout' }) }), /its lights are off/);
  await assert.rejects(waitForLight(CARD, { ...clock(), readStatus: async () => null }), /stopped answering/);
  await assert.rejects(waitForLight(CARD, { ...clock(), readStatus: async () => ({ ...lit, cardId: 'lw-9' }) }), /stopped answering/);
});

test('light verification is tied to the loaded project on the same card', async () => {
  const project = { projectId: 'tree', projectRevision: 7, projectFingerprint: 'abc' };
  const lit = { ...project, cardId: CARD.cardId, currentPatternId: 'ember', lwOutput: { brightnessByte: 90 } };
  assert.equal(await waitForLight(CARD, { ...clock(), project, readStatus: async () => lit }), lit);
  for (const change of [{ projectId: 'other' }, { projectId: '' }, { projectRevision: 8 }, { projectFingerprint: 'xyz' },
    { projectFingerprint: undefined }, { knownGoodProject: false }, { safeMode: true }]) {
    await assert.rejects(waitForLight(CARD, { ...clock(), project, readStatus: async () => ({ ...lit, ...change }) }), /project|piece/i);
  }
});

test('the piece chosen elsewhere is picked first, then the one the card last held, and never when another was asked for', () => {
  const projects = [{ id: 'c-tree', embeddedProjectId: 'lwproj-tree' }, { id: 'c-mandala', embeddedProjectId: 'lwproj-mandala' }];
  const last = { name: 'Tree', item: { id: 'c-tree' } };
  assert.equal(suggestedPiece({ projectId: 'lwproj-mandala' }, projects, last).id, 'c-mandala');
  assert.equal(suggestedPiece({ projectId: 'c-mandala' }, projects, null).id, 'c-mandala');
  assert.equal(suggestedPiece({ projectId: 'gone' }, projects, last), null);
  assert.equal(suggestedPiece({ projectId: '' }, projects, last).id, 'c-tree');
  assert.equal(suggestedPiece({ projectId: '', another: true }, projects, last), null);
  assert.equal(suggestedPiece({ projectId: '' }, projects, { name: 'Lamp', item: null }), null);
});

test('only a signed-in owner or worker sets up pieces', () => {
  assert.equal(makesPieces({ status: 'authenticated', role: 'worker' }), true);
  assert.equal(makesPieces({ status: 'authenticated', role: 'customer' }), false);
  assert.equal(makesPieces({ status: 'authenticated', role: 'owner', mustChangePassword: true }), false);
  assert.equal(makesPieces(null), false);
});
