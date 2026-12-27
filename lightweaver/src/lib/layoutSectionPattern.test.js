import assert from 'node:assert/strict';
import test from 'node:test';
import { playLayoutSectionPattern } from './layoutSectionPattern.js';

const id = 'lw-5ec710000001';
const projectId = 'sections';
const readiness = { cardId: id, bootId: 'one', projectId, projectRevision: 3, playbackReady: true };
const link = { host: 'layout.local', transport: 'direct', state: 'connected-direct', validatedBootId: 'one',
  card: { id }, expectedCard: { id, pickerSelectionId: 'first' }, operationGeneration: 5, readiness };
const target = { id: 'strip', zoneId: 'inner', look: { patternId: 'ocean' }, ranges: [{ start: 12, count: 8 }] };

function card({ denied, changed, ranges, during, bootId = 'one' } = {}) {
  const calls = [], writes = [];
  let selected = link, current = true, generation = 0;
  const authority = {
    cardId: id, bootId,
    async request(path, { body }) {
      calls.push(path);
      if (during === path) current = false;
      if (path === '/api/zones') {
        if (during === 'takeover') generation++;
        return { zones: [{ id: 'inner', ranges: ranges || target.ranges }] };
      }
      writes.push(body);
      return { ok: true, cardId: id, patternId: body.patternId, revision: body.revision };
    },
  };
  const tap = (options = {}) => playLayoutSectionPattern({
    link, projectId, target, patternId: 'plasma', revision: writes.length + 1, current: () => current, ...options,
  }, {
    getLink: () => selected, authorityFor: () => authority,
    claim: async (...args) => {
      assert.deepEqual(args, [id, projectId, 'layout']);
      calls.push('claim');
      if (changed) selected = changed;
      if (denied) return null;
      return ++generation;
    },
    maySend: (card, project, screen, grant) => card === id && project === projectId && screen === 'layout' && grant === generation,
  });
  return { calls, writes, tap };
}

test('each explicit Layout tap, including reselect, claims before sending exactly one section command', async () => {
  const { calls, writes, tap } = card();
  await tap();
  await tap({ target: { ...target, look: { patternId: 'plasma' } } });
  assert.deepEqual(calls, ['claim', '/api/zones', '/api/control', 'claim', '/api/zones', '/api/control']);
  assert.deepEqual(writes.map(({ patternId, zone, syncZones, revision }) => [patternId, zone, syncZones, revision]),
    [['plasma', 'inner', false, 1], ['plasma', 'inner', false, 2]]);
});

test('a refused Layout claim never reaches the card and a different project never requests control', async () => {
  const busy = card({ denied: true });
  await assert.rejects(busy.tap(), /control/i);
  assert.deepEqual(busy.calls, ['claim']);
  const mismatch = card();
  await assert.rejects(mismatch.tap({ projectId: 'elsewhere' }), /Install this exact Studio project/);
  assert.deepEqual(mismatch.calls, []);
});

test('a switch, reboot, different project revision or stale transport cannot inherit a Layout tap', async () => {
  for (const changed of [
    { ...link, card: { id: 'lw-5ec710000002' } },
    { ...link, operationGeneration: 6 },
    { ...link, expectedCard: { id, pickerSelectionId: 'later' } },
    { ...link, validatedBootId: 'two', readiness: { ...readiness, bootId: 'two' } },
    { ...link, readiness: { ...readiness, projectRevision: 4 } },
    { ...link, host: 'elsewhere.local' },
  ]) {
    const stale = card({ changed });
    await assert.rejects(stale.tap(), { reason: 'superseded' });
    assert.deepEqual(stale.calls, ['claim']);
  }
  const wrongBoot = card({ bootId: 'two' });
  await assert.rejects(wrongBoot.tap(), { reason: 'superseded' });
  assert.deepEqual(wrongBoot.writes, []);
});

test('a stale section, a closed gallery or lost control during the range read blocks the write and late success', async () => {
  const mismatch = card({ ranges: [{ start: 0, count: 1 }] });
  await assert.rejects(mismatch.tap(), /different section layout/);
  assert.deepEqual(mismatch.writes, []);
  for (const during of ['/api/zones', 'takeover', '/api/control']) {
    const stale = card({ during });
    await assert.rejects(stale.tap(), { reason: 'superseded' });
    assert.equal(stale.writes.length, during === '/api/control' ? 1 : 0);
  }
});
