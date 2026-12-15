import assert from 'node:assert/strict';
import test from 'node:test';

import { pieceHostFields } from './pieceHost.js';

test('a card name ending in .local is remembered as a hostname', () => {
  assert.deepEqual(pieceHostFields('lw-abc123.local'), { hostname: 'lw-abc123.local' });
  assert.deepEqual(pieceHostFields('http://LW-ABC123.local:80/'), { hostname: 'lw-abc123.local' });
});

test('a private address is remembered as an address', () => {
  for (const host of ['192.168.1.20', '10.1.2.3', '172.16.0.9', '172.31.0.9', '169.254.7.7']) {
    assert.deepEqual(pieceHostFields(host), { address: host });
  }
});

test('nothing else is remembered: the shared setup name, the setup network, public hosts, junk', () => {
  for (const host of ['lightweaver.local', '192.168.4.1', '8.8.8.8', '172.32.0.1', 'example.com', 'localhost', '', null, undefined, '192.168.01.2', '192.168.1.0', 'a b.local']) {
    assert.deepEqual(pieceHostFields(host), {}, String(host));
  }
});
