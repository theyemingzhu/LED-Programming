import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';

import { encodeQr, qrVersionFor } from './qrCode.js';

// Draw a matrix as RGBA with a quiet zone and a scale, as a camera would see it.
function raster({ modules, size }, scale = 4, quiet = 4) {
  const side = (size + quiet * 2) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      if (mx >= 0 && my >= 0 && mx < size && my < size && modules[my][mx]) {
        const i = (y * side + x) * 4;
        data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
      }
    }
  }
  return { data, side };
}

function decode(text) {
  const { data, side } = raster(encodeQr(text));
  return jsQR(data, side, side)?.data;
}

describe('QR encoder', () => {
  it('picks the smallest version that holds the bytes (level M)', () => {
    assert.equal(qrVersionFor(14), 1);
    assert.equal(qrVersionFor(15), 2);
    assert.equal(qrVersionFor(213), 10);
    assert.equal(qrVersionFor(214), 11);
    assert.equal(qrVersionFor(2331), 40);
    assert.equal(qrVersionFor(2332), null);
  });

  it('makes a square matrix of the standard size with finder patterns', () => {
    const { version, size, modules } = encodeQr('HELLO');
    assert.equal(version, 1);
    assert.equal(size, 21);
    assert.equal(modules.length, 21);
    assert.equal(modules[0][0], true);
    assert.equal(modules[0][20], true);
    assert.equal(modules[20][0], true);
    assert.equal(modules[13][8], true);
  });

  it('is deterministic', () => {
    const text = 'https://light.mandalacodes.com/#link=abc';
    assert.deepEqual(encodeQr(text).modules, encodeQr(text).modules);
  });

  it('decodes back to the exact text at many lengths and versions', () => {
    for (const length of [1, 14, 15, 60, 106, 107, 150, 200, 214, 400, 900, 1500]) {
      const text = Array.from({ length }, (_, i) => String.fromCharCode(97 + ((i * 7) % 26))).join('');
      assert.equal(decode(text), text, `length ${length}`);
    }
  });

  it('decodes a player link with a private token and non-ASCII text', () => {
    const link = 'https://light.mandalacodes.com/#host=192.168.18.70&cardId=lw-b0fe81f61b44&name=Lotus+%E2%80%94+caf%C3%A9&link=lwl_AbCdEfGh0123456789_-AbCdEfGh0123456789';
    assert.equal(decode(link), link);
    assert.equal(decode('Café ☀'), 'Café ☀');
  });

  it('refuses text that cannot fit', () => {
    assert.throws(() => encodeQr('x'.repeat(2400)), /too long/);
  });
});
