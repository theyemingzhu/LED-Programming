import test from 'node:test';
import assert from 'node:assert/strict';
import { nameFromFile } from './nameFromFile.js';

test('a piece is named after its file, in words', () => {
  assert.equal(nameFromFile('Moon mandala.svg'), 'Moon mandala');
  assert.equal(nameFromFile('moon_mandala-final (1).svg'), 'Moon mandala final');
  for (const name of ['Untitled-1.svg', 'artwork.svg', '.svg', '', undefined]) assert.equal(nameFromFile(name), '');
});
