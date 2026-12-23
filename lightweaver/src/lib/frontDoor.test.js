import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ABOUT_HASH, FRONT_DOOR_SEEN_KEY, STUDIO_USE_KEYS, frontDoorSeen, hasUsedStudio, isBareEntry,
  markFrontDoorSeen, namesAbout, namesWelcome, wantsFrontDoor,
} from './frontDoor.js';

function memory(entries = {}) {
  const data = new Map(Object.entries(entries));
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}
const human = { navigator: { webdriver: false } };

test('a first visit to the bare address wants the door', () => {
  assert.equal(wantsFrontDoor({ entryHash: '', storage: memory(), win: human }), true);
  assert.equal(wantsFrontDoor({ entryHash: '#', storage: memory(), win: human }), true);
});

test('any hash, even one that names no screen, skips the door', () => {
  for (const hash of ['#screen=pieces', '#screen=card&section=setup', '#screen=about', '#v3', '#bridge-result?x=1']) {
    assert.equal(wantsFrontDoor({ entryHash: hash, storage: memory(), win: human }), false, hash);
  }
});

test('marking the door seen keeps it from coming back', () => {
  const storage = memory();
  markFrontDoorSeen(storage);
  assert.equal(frontDoorSeen(storage), true);
  assert.equal(storage.getItem(FRONT_DOOR_SEEN_KEY), '1');
  assert.equal(wantsFrontDoor({ entryHash: '', storage, win: human }), false);
});

test('every kind of existing Studio data counts as having used the Studio', () => {
  for (const key of STUDIO_USE_KEYS) {
    const storage = memory({ [key]: '{}' });
    assert.equal(hasUsedStudio(storage), true, key);
    assert.equal(wantsFrontDoor({ entryHash: '', storage, win: human }), false, key);
  }
  assert.equal(hasUsedStudio(memory({ unrelated: '1' })), false);
});

test('a development browser can isolate a screen or exercise the full welcome path', () => {
  assert.equal(wantsFrontDoor({ entryHash: '', storage: memory(), win: { navigator: { webdriver: true } } }), false);
  assert.equal(wantsFrontDoor({ entryHash: '', storage: memory(), win: { navigator: { webdriver: true }, __lwFrontDoor: 'on' } }), true);
});

test('a storage that throws is treated as a fresh browser and cannot crash', () => {
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(hasUsedStudio(broken), false);
  assert.doesNotThrow(() => markFrontDoorSeen(broken));
});

test('isBareEntry and namesAbout read hashes plainly', () => {
  assert.equal(isBareEntry(''), true);
  assert.equal(isBareEntry(undefined), true);
  assert.equal(isBareEntry('#screen=card'), false);
  assert.equal(namesAbout(ABOUT_HASH), true);
  assert.equal(namesAbout('#screen=About&x=1'), true);
  for (const hash of ['', '#about', '#screen=pieces', '#screen=aboutus', undefined]) assert.equal(namesAbout(hash), false, String(hash));
});

test('the welcome page has its own address, for someone who already uses the Studio', () => {
  assert.equal(namesWelcome('#screen=welcome'), true);
  assert.equal(namesWelcome('#screen=about'), false);
  assert.equal(namesWelcome('#screen=card'), false);
  assert.equal(namesWelcome(''), false);
  assert.equal(namesWelcome('welcome'), false);
});
