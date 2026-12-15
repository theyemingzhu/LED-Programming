import test from 'node:test';
import assert from 'node:assert/strict';
import { lookSwatch } from './lookSwatch.js';
import * as bank from '../lib/cardPatternBank.js';

const ids = bank.CARD_PATTERN_BANK.map(pattern => pattern.id);

test('zone patterns that live in the bank colour the swatch with their real palette', () => {
  const [a, b] = ids;
  const one = lookSwatch({ id: 'combo-x', zones: [{ patternId: a }] }, bank);
  const two = lookSwatch({ id: 'combo-y', zones: [{ patternId: b }] }, bank);
  assert.match(one, /^linear-gradient\(100deg, #/);
  for (const color of bank.getCardPatternFingerprint(a).palette) assert.ok(one.includes(color));
  assert.notEqual(one, two);
});

test('a look whose own id is a bank pattern uses it directly', () => {
  const swatch = lookSwatch({ id: ids[0], zones: [] }, bank);
  assert.ok(swatch.includes(bank.getCardPatternFingerprint(ids[0]).palette[0]));
});

test('several zone patterns share the stops', () => {
  const swatch = lookSwatch({ id: 'combo', zones: [{ patternId: ids[0] }, { patternId: ids[1] }] }, bank);
  assert.ok(swatch.includes(bank.getCardPatternFingerprint(ids[0]).palette[0]));
  assert.ok(swatch.includes(bank.getCardPatternFingerprint(ids[1]).palette[0]));
});

test('unknown ids and a missing bank fall back to the neutral gradient', () => {
  const neutral = lookSwatch({ id: 'nope', zones: [{ patternId: 'also-nope' }] }, bank);
  assert.match(neutral, /color-mix/);
  assert.equal(lookSwatch({ id: ids[0], zones: [] }, null), neutral);
  assert.equal(lookSwatch(undefined, bank), neutral);
});
