import assert from 'node:assert/strict';
import test from 'node:test';
import { activeChoice, chipIsCard, chooseOtherSlot, OTADATA_BYTES, readEntry } from './bad-start-lib.mjs';

// boot_app0.bin, as every factory flash writes it: sequence 1, state undefined.
function factory() {
  const bytes = Buffer.alloc(OTADATA_BYTES, 0xff);
  Buffer.from('01000000', 'hex').copy(bytes, 0);
  Buffer.from('9a98434 7'.replace(' ', ''), 'hex').copy(bytes, 28);
  return bytes;
}

test('the check value matches the one in the factory image', () => {
  assert.deepEqual(activeChoice(factory()), { entry: 0, sequence: 1, state: 'undefined', valid: true, slot: 0 });
});

test('choosing the other slot keeps the old choice and marks the new one new', () => {
  const next = chooseOtherSlot(factory());
  assert.equal(next.slot, 1);
  assert.deepEqual(readEntry(next.otadata, 1), { sequence: 2, state: 'new', valid: true, slot: 1 });
  assert.deepEqual(readEntry(next.otadata, 0), readEntry(factory(), 0));
  const again = chooseOtherSlot(next.otadata);
  assert.equal(again.slot, 0);
  assert.equal(readEntry(again.otadata, 0).sequence, 3);
});

test('a version that was stopped or sent back is passed over', () => {
  for (const state of [3, 4]) {
    const next = Buffer.from(chooseOtherSlot(factory()).otadata);
    next.writeUInt32LE(state, 0x1000 + 24);
    assert.equal(activeChoice(next).slot, 0);
  }
});

test('only the chip that belongs to the card passes', () => {
  assert.equal(chipIsCard('MAC: b0:fe:81:f6:1b:44\n', 'lw-b0fe81f61b44'), true);
  assert.equal(chipIsCard('MAC: 40:40:2b:ad:4f:7c\n', 'lw-b0fe81f61b44'), false);
  assert.equal(chipIsCard('', 'lw-b0fe81f61b44'), false);
});
