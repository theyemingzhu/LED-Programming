import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClientPlayerLink, parseClientPlayerLink, readClientTarget, saveClientPairing, CLIENT_PAIRING_KEY } from './clientPairing.js';
const pairing = { host: '192.168.1.44', cardId: 'lw-gallery123', name: 'Moon garden' };
test('Studio player link carries exact installation identity only in its fragment', () => {
  const url = new URL(buildClientPlayerLink(pairing));
  assert.equal(url.origin, 'https://light.mandalacodes.com'); assert.equal(url.search, '');
  assert.deepEqual(parseClientPlayerLink(url.href), pairing);
  assert.throws(() => parseClientPlayerLink('https://light.mandalacodes.com/#host=192.168.1.44'));
  assert.throws(() => buildClientPlayerLink({ ...pairing, host: 'evil.example' }));
});
test('saved pairing reconnects; exact shared link takes precedence', () => {
  const values = new Map(); const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.equal(readClientTarget('https://light.mandalacodes.com/', storage).source, 'discovery');
  saveClientPairing(pairing, storage);
  assert.ok(values.get(CLIENT_PAIRING_KEY));
  assert.deepEqual(readClientTarget('https://light.mandalacodes.com/', storage), { ...pairing, source: 'saved' });
  const shared = { ...pairing, cardId: 'lw-another' };
  assert.deepEqual(readClientTarget(buildClientPlayerLink(shared), storage), { ...shared, source: 'shared' });
});

const TOKEN = 'abcDEF0123456789-_abcDEF0123456789-_abcDEF012345'.slice(0, 43);
test('a private link rides in the fragment only, and a pairing without one keeps its three fields', () => {
  assert.equal(TOKEN.length, 43);
  const url = new URL(buildClientPlayerLink({ ...pairing, link: TOKEN }));
  assert.equal(url.search, '');
  assert.equal(url.pathname, '/');
  assert.equal(new URLSearchParams(url.hash.slice(1)).get('link'), TOKEN);
  assert.deepEqual(parseClientPlayerLink(url.href), { ...pairing, link: TOKEN });
  assert.deepEqual(Object.keys(parseClientPlayerLink(buildClientPlayerLink(pairing))), ['host', 'cardId', 'name']);
  assert.throws(() => buildClientPlayerLink({ ...pairing, link: 'short' }));
  assert.throws(() => parseClientPlayerLink(`https://light.mandalacodes.com/#host=192.168.1.44&cardId=lw-gallery123&link=short`));
  assert.throws(() => parseClientPlayerLink('https://light.mandalacodes.com/#link='));
});

test('a link with only the private link is built and parsed, and adds to what the phone already holds', () => {
  const only = buildClientPlayerLink({ link: TOKEN });
  assert.equal(only, `https://light.mandalacodes.com/#link=${TOKEN}`);
  assert.deepEqual(parseClientPlayerLink(only), { link: TOKEN });
  const values = new Map(); const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.deepEqual(readClientTarget(only, storage), { host: 'lightweaver.local', cardId: '', name: '', link: TOKEN, source: 'discovery' });
  saveClientPairing(pairing, storage);
  assert.deepEqual(readClientTarget(only, storage), { ...pairing, link: TOKEN, source: 'saved' });
});

test('the saved pairing keeps the private link and reads it back, without changing anything else', () => {
  const values = new Map(); const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  saveClientPairing({ ...pairing, link: TOKEN }, storage);
  assert.equal(JSON.parse(values.get(CLIENT_PAIRING_KEY)).link, TOKEN);
  assert.deepEqual(readClientTarget('https://light.mandalacodes.com/', storage), { ...pairing, link: TOKEN, source: 'saved' });
  // A saved value with a damaged link is ignored for the link, not for the card.
  values.set(CLIENT_PAIRING_KEY, JSON.stringify({ ...pairing, link: 'nope' }));
  assert.deepEqual(readClientTarget('https://light.mandalacodes.com/', storage), { ...pairing, source: 'saved' });
  // A full shared link replaces the saved one, token included.
  const other = 'ZYXwvu9876543210-_ZYXwvu9876543210-_ZYXwvu9876543'.slice(0, 43);
  assert.deepEqual(readClientTarget(buildClientPlayerLink({ ...pairing, cardId: 'lw-another', link: other }), storage), { ...pairing, cardId: 'lw-another', link: other, source: 'shared' });
});
