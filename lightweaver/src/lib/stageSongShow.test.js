import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSongTime, partIndexAt, partText, songMoments } from './stageSongShow.js';

const plan = { durationS: 30.5, parts: [
  { kind: 'quiet', startS: 0, endS: 10.5 }, { kind: 'peak', startS: 10.5, endS: 20.5 }, { kind: 'rest', startS: 20.5, endS: 30.5 },
] };
const grouping = { id: 'g1', name: 'Canopy', columns: [{ id: 'c1', name: 'Ember' }, { id: 'c2', name: 'Moon' }] };

test('the time, the part playing and its words', () => {
  assert.equal(formatSongTime(118.9), '1:58');
  assert.equal(formatSongTime(-1), '0:00');
  assert.equal(partIndexAt(plan, 0), 0);
  assert.equal(partIndexAt(plan, 10.5), 1);
  assert.equal(partIndexAt(plan, 99), 2);
  assert.equal(partIndexAt({ parts: [] }, 0), -1);
  assert.equal(partText(plan.parts[1], 'Ember'), 'Peak · Ember');
});

test('a plan becomes one Moment a part, with ids that do not collide and no drift in length', () => {
  const made = songMoments({ grouping, plan, looks: { 0: 'c2', 1: 'c1', 2: 'c2' }, taken: ['comp-g1-c2'] });
  assert.deepEqual(made.map(item => item.columnId), ['c2', 'c1', 'c2']);
  assert.equal(new Set(made.map(item => item.id)).size, 3);
  assert.ok(made.every(item => item.type === 'comp' && item.id !== 'comp-g1-c2'));
  assert.equal(made.reduce((sum, item) => sum + item.dwellSeconds, 0), Math.round(plan.durationS));
});
