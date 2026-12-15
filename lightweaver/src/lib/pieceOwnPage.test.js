import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localPieceHost, pieceOwnPageHref } from './pieceOwnPage.js';

test('the own page is built from a remembered .local name first, then a private address', () => {
  assert.equal(pieceOwnPageHref({ cardHostname: 'lw-0123456789ab.local', cardAddress: '192.168.1.20' }), 'http://lw-0123456789ab.local/');
  assert.equal(pieceOwnPageHref({ cardAddress: '192.168.1.20' }), 'http://192.168.1.20/');
  assert.equal(pieceOwnPageHref({ cardAddress: '10.0.0.7' }), 'http://10.0.0.7/');
});

test('anything that is not on the home network is refused', () => {
  for (const bad of ['example.com', '8.8.8.8', '172.32.0.1', '192.168.1.300', 'evil.local/../x', 'a.local:81', '']) assert.equal(localPieceHost(bad), '', bad);
  assert.equal(pieceOwnPageHref({ cardHostname: 'example.com', cardAddress: '8.8.8.8' }), '');
  assert.equal(pieceOwnPageHref(null), '');
});
