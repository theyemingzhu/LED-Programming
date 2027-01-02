import test from 'node:test';
import assert from 'node:assert/strict';
import { cardTabRecords } from './cardTabs.js';
import {
  deriveFirstRunGuide, firstVisitCards, markFirstRunGuideDone, readFirstRunGuideDone, startStepWords,
  MAX_HEADLINE_WORDS, MAX_LINE_WORDS, MAX_START_WORDS, START_SUCCESS,
} from './firstRunGuide.js';

function memoryStorage() {
  const data = {};
  return { getItem: key => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = String(value); } };
}

test('a first visit can offer the exact project verified on the account card’s local name or artwork address', () => {
  const id = 'lw-000000000001';
  const projectId = 'p-tree';
  const artworks = [{ cardId: id, cardAddress: '192.168.42.73', projectId: 'c-tree' }];
  const library = { session: { status: 'authenticated', role: 'worker' }, cards: [{ cardId: id, projectId }], artworks };
  const [record] = cardTabRecords([{ id, projectId, fromAccount: true }], artworks);
  const base = { id, record, piece: 'Tree', dot: 'on', projectId, saved: { projectId, item: { source: 'online', id: 'c-tree' } } };
  for (const host of ['lightweaver-0001.local', artworks[0].cardAddress]) {
    const answer = { host, cardId: id, bootId: 'live', projectId, reachable: true, exact: true };
    const tab = { ...base, answer };
    assert.deepEqual(firstVisitCards(library, [tab]), [tab]);
    assert.deepEqual(firstVisitCards(library, [{ ...tab, answer: { ...answer, cardId: 'lw-ffffffff0001' } }]), []);
    assert.deepEqual(firstVisitCards(library, [{ ...tab, answer: { ...answer, host: '192.168.42.74' } }]), []);
  }
});

test('a first visit only offers the named account project on a freshly answering Wi-Fi tab', () => {
  const id = 'lw-40402bad4f7c';
  const projectId = 'lwproj-tree';
  const answer = { cardId: id, host: '192.168.1.50', reachable: true, exact: true, bootId: 'sky', projectId };
  const saved = { projectId, item: { source: 'online', id: 'c-tree' } };
  const tab = { id, record: { id, address: answer.host }, displayName: 'Sky', piece: 'Tree', dot: 'on', projectId, answer, saved };
  const library = {
    session: { status: 'authenticated', role: 'worker' },
    cards: [{ cardId: id, projectId }],
    artworks: [{ cardId: id, projectId: 'c-tree' }],
  };
  assert.deepEqual(firstVisitCards(library, [tab]), [tab]);
  for (const change of [
    { empty: true }, { wifiPending: true }, { dot: 'off' }, { dot: 'busy' }, { linkedOnly: true },
    { answer: null }, { answer: { ...answer, reachable: false } }, { answer: { ...answer, exact: false } },
    { answer: { ...answer, cardId: 'lw-283e4e8fee68' } }, { answer: { ...answer, projectId: 'other' } },
    { answer: { ...answer, host: '192.168.1.77' } }, { answer: { ...answer, bootId: '' } },
    { saved: null }, { saved: { ...saved, partial: true } }, { saved: { ...saved, projectId: 'other' } },
  ]) assert.deepEqual(firstVisitCards(library, [{ ...tab, ...change }]), []);
  for (const change of [
    { cards: [] }, { cards: [{ cardId: id, projectId: 'other' }] }, { artworks: [{ cardId: id, projectId: 'c-other' }] },
    { session: { status: 'authenticated', role: 'customer' } }, { session: { role: 'worker', status: 'loading' } },
  ]) assert.deepEqual(firstVisitCards({ ...library, ...change }, [tab]), []);
  assert.deepEqual(firstVisitCards({ ...library, artworks: [] }, [tab]), [tab]);
});

test('three steps in order, and only the first not-done one is current', () => {
  const none = deriveFirstRunGuide({ starterPending: true });
  assert.deepEqual(none.steps.map(step => [step.id, step.done, step.current]), [['card', false, true], ['project', false, false], ['lights', false, false]]);
  const connected = deriveFirstRunGuide({ starterPending: true, cardAnswering: true });
  assert.deepEqual(connected.steps.map(step => [step.id, step.done, step.current]), [['card', true, false], ['project', false, true], ['lights', false, false]]);
  const opened = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectState: 'matches', canPlay: true });
  assert.equal(opened.currentId, 'lights');
});

test('a connected card that can already play skips the optional library step', () => {
  const input = { starterPending: true, cardAnswering: true, projectState: 'other', projectDoor: 'open' };
  assert.equal(deriveFirstRunGuide({ ...input, canPlay: true }).currentId, 'lights');
  assert.equal(deriveFirstRunGuide({ ...input, canPlay: false }).currentId, 'project');
  assert.equal(deriveFirstRunGuide({ ...input, projectState: 'blank', canPlay: true }).currentId, 'project');
  assert.equal(deriveFirstRunGuide({ ...input, cardAnswering: false, canPlay: true }).currentId, 'card');
});

test('sign-in is a quiet row, never a numbered step, and only while signed out', () => {
  assert.equal(deriveFirstRunGuide({ starterPending: true }).steps.some(step => step.id === 'sign-in'), false);
  assert.equal(deriveFirstRunGuide({ starterPending: true, signedIn: false }).showSignIn, true);
  assert.equal(deriveFirstRunGuide({ starterPending: true, signedIn: true }).showSignIn, false);
});

test('a blank card gets the setup door instead of a dead end; a card with nothing to open skips the step', () => {
  const blank = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectState: 'blank', projectDoor: 'setup' });
  assert.equal(blank.steps[1].door, 'Set it up');
  assert.equal(blank.steps[1].done, false);
  const nothing = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectDoor: 'none', canPlay: true });
  assert.equal(nothing.steps[1].done, true);
  assert.equal(nothing.currentId, 'lights');
  // With no card answering, "nothing to open" is not known yet.
  assert.equal(deriveFirstRunGuide({ starterPending: true, projectDoor: 'none' }).steps[1].done, false);
});

test('stays away from a browser that holds the owner’s own work', () => {
  assert.equal(deriveFirstRunGuide({ starterPending: false }).visible, false);
});

test('finishing does not hide it; only putting it away does', () => {
  const all = deriveFirstRunGuide({ starterPending: true, cardAnswering: true, projectState: 'matches', canPlay: true, lightsOn: true });
  assert.equal(all.complete, true);
  assert.equal(all.visible, true);
  assert.equal(deriveFirstRunGuide({ starterPending: true, done: true }).visible, false);
});

test('every headline is at most 4 words, every line at most 8, and each pair under 14', () => {
  for (const input of [{}, { cardAnswering: true, projectState: 'blank', projectDoor: 'setup' }, { cardAnswering: true, canPlay: true }]) {
    for (const step of deriveFirstRunGuide({ starterPending: true, ...input }).steps) {
      assert.ok(step.headline.split(/\s+/).length <= MAX_HEADLINE_WORDS, step.headline);
      assert.ok(step.line.split(/\s+/).length <= MAX_LINE_WORDS, step.line);
      assert.ok(startStepWords(step) < MAX_START_WORDS, `${step.headline} ${step.line}`);
      assert.ok(!/[\u2014\u2013]/.test(step.headline + step.line + step.door), 'no dashes in copy');
    }
  }
  assert.ok(Object.values(START_SUCCESS).every(text => !/[\u2014\u2013]/.test(text)));
});

test('remembers being done, and survives storage that throws', () => {
  const storage = memoryStorage();
  assert.equal(readFirstRunGuideDone(storage), false);
  markFirstRunGuideDone(storage);
  assert.equal(readFirstRunGuideDone(storage), true);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readFirstRunGuideDone(broken), false);
  assert.doesNotThrow(() => markFirstRunGuideDone(broken));
});

test('First use shows a supported connection method, not a cable diagram on Wi-Fi only browsers', () => {
  for (const canUseUsb of [true, false]) {
    const [card] = deriveFirstRunGuide({ starterPending: true, canUseUsb }).steps;
    assert.equal(card.art, canUseUsb ? 'plug' : 'wifi');
    assert.equal(card.headline, canUseUsb ? 'Connect by USB' : 'Connect by Wi-Fi');
    assert.match(card.line, canUseUsb ? /USB data cable/ : /same Wi-Fi/);
    assert.ok(startStepWords(card) < MAX_START_WORDS);
    assert.equal(card.door, 'Find my card');
  }
});
