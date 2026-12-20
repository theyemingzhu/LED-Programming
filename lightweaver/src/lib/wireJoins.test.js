import test from 'node:test';
import assert from 'node:assert/strict';
import { wireJoins } from './wireJoins.js';

test('rows on one output join their neighbours; none or several outputs never join', () => {
  assert.deepEqual(wireJoins(['1', '1', null, '2', '2', '2', '1']), [
    { up: false, down: true }, { up: true, down: false }, { up: false, down: false },
    { up: false, down: true }, { up: true, down: true }, { up: true, down: false }, { up: false, down: false },
  ]);
  assert.deepEqual(wireJoins([null, null]), [{ up: false, down: false }, { up: false, down: false }]);
  assert.deepEqual(wireJoins([]), []);
});
