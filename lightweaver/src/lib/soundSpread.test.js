import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { swatchOf } from './groupings.js';
import { sameReact, normalizeReact } from './soundReaction.js';
import { bandOfReact, bandReaction, spreadBands, spreadSoundAcrossLayers, soundOffForLayers, spreadPlayers, groupingReactsToSound } from './soundSpread.js';

const layer = (id, swatchId, extra = {}) => ({ id, name: id, mirrorOf: null, look: swatchId ? { swatchId } : null, children: [{ stripId: `strip-${id}` }], ...extra });
const make = (layers, swatches = {}, extra = []) => ({
  version: 3, activeId: 'g1', swatches,
  groupings: [{ id: 'g1', name: 'A', seeded: true, stripLooks: {}, layers }, ...extra],
});
const reactOf = (state, layerId) => {
  const found = state.groupings[0].layers.find(item => item.id === layerId);
  return found.look ? normalizeReact(swatchOf(state, found.look.swatchId).react) : null;
};
const bandOf = react => {
  const recipe = typeof react === 'string' ? { bass: { to: 'glow' }, mid: { to: 'none' }, high: { to: 'none' } } : react;
  return ['bass', 'mid', 'high'].filter(key => recipe[key].to === 'glow');
};

describe('spreadBands', () => {
  it('splits into three runs as evenly as possible', () => {
    assert.deepEqual(spreadBands(0), []);
    assert.deepEqual(spreadBands(1), ['bass']);
    assert.deepEqual(spreadBands(2), ['bass', 'high']);
    assert.deepEqual(spreadBands(3), ['bass', 'mid', 'high']);
    assert.deepEqual(spreadBands(4), ['bass', 'bass', 'mid', 'high']);
    assert.deepEqual(spreadBands(5), ['bass', 'bass', 'mid', 'mid', 'high']);
    assert.deepEqual(spreadBands(7), ['bass', 'bass', 'bass', 'mid', 'mid', 'high', 'high']);
  });
});

describe('spreadSoundAcrossLayers', () => {
  it('gives three layers sharing one pattern three different bands, using copies', () => {
    const state = make([layer('a', 'ocean'), layer('b', 'ocean'), layer('c', 'ocean')]);
    const next = spreadSoundAcrossLayers(state);
    assert.deepEqual(['a', 'b', 'c'].map(id => bandOf(reactOf(next, id))), [['bass'], ['mid'], ['high']]);
    const ids = next.groupings[0].layers.map(item => item.look.swatchId);
    assert.equal(new Set(ids).size, 3);
    for (const id of ids) assert.equal(swatchOf(next, id).patternId, 'ocean');
    // The recipe is the contract's: quiet 55, quick, one band glowing at 100.
    const mid = reactOf(next, 'b');
    assert.equal(mid.quiet, 55); assert.equal(mid.slow, false); assert.deepEqual(mid.mid, { to: 'glow', amount: 100 });
    assert.equal(mid.bass.to, 'none'); assert.equal(mid.high.to, 'none');
    assert.equal(swatchOf(next, 'ocean').react, undefined, 'the shared swatch is left alone');
  });

  it('is idempotent and returns the same object when nothing changes', () => {
    const state = make([layer('a', 'ocean'), layer('b', 'fire'), layer('c', 'ocean'), layer('d', 'aurora')]);
    const once = spreadSoundAcrossLayers(state);
    assert.notEqual(once, state);
    assert.equal(spreadSoundAcrossLayers(once), once);
    assert.deepEqual(['a', 'b', 'c', 'd'].map(id => bandOf(reactOf(once, id))), [['bass'], ['bass'], ['mid'], ['high']]);
  });

  it('reuses an existing swatch with the same pattern, settings and reaction', () => {
    const state = make([layer('a', 'ocean'), layer('b', 'ocean'), layer('c', 'ocean'), layer('d', 'ocean'), layer('e', 'ocean'), layer('f', 'ocean')]);
    const next = spreadSoundAcrossLayers(state);
    // Six layers, two per band: three copies, not six.
    const ids = new Set(next.groupings[0].layers.map(item => item.look.swatchId));
    assert.equal(ids.size, 3);
  });

  it('leaves layers that already react the right way, skips mirrors and layers with no look', () => {
    let state = make([layer('a', 'ocean'), layer('b', null), layer('c', 'fire', { mirrorOf: 'a' }), layer('d', 'aurora')], { fire: { patternId: 'fire', react: 'full' } });
    state = { ...state, groupings: [{ ...state.groupings[0], layers: state.groupings[0].layers.map(item => (item.id === 'c' ? { ...item, look: null } : item)) }] };
    const next = spreadSoundAcrossLayers(state);
    assert.deepEqual(spreadPlayers(next.groupings[0]).map(item => item.id), ['a', 'd']);
    assert.deepEqual(bandOf(reactOf(next, 'a')), ['bass']);
    assert.deepEqual(bandOf(reactOf(next, 'd')), ['high']);
    assert.equal(next.groupings[0].layers.find(item => item.id === 'b').look, null);
    // An already-right reaction is left on its swatch.
    const right = make([layer('a', 'ocean')], { ocean: { patternId: 'ocean', react: 'pulse' } });
    assert.equal(spreadSoundAcrossLayers(right), right);
  });

  it('does not touch another grouping that uses the same swatch', () => {
    const other = { id: 'g2', name: 'B', seeded: true, stripLooks: {}, layers: [layer('z', 'ocean')] };
    const state = make([layer('a', 'ocean'), layer('b', 'ocean')], {}, [other]);
    const next = spreadSoundAcrossLayers(state);
    assert.equal(next.groupings[1], other);
  });

  it('hands back the same state for a missing grouping or no players', () => {
    const state = make([layer('a', null)]);
    assert.equal(spreadSoundAcrossLayers(state), state);
    assert.equal(spreadSoundAcrossLayers(state, 'nope'), state);
  });
});

describe('soundOffForLayers', () => {
  it('turns every reaction off in place when the swatches are only used here', () => {
    const state = make([layer('a', 'ocean'), layer('b', 'ocean'), layer('c', 'ocean')]);
    const on = spreadSoundAcrossLayers(state);
    const off = soundOffForLayers(on);
    for (const id of ['a', 'b', 'c']) assert.equal(reactOf(off, id), null);
    assert.equal(groupingReactsToSound(off), false);
    assert.equal(soundOffForLayers(off), off);
    assert.equal(off.groupings[0].layers.length, 3);
  });

  it('gives a layer its own quiet copy when its swatch is used outside the grouping', () => {
    const other = { id: 'g2', name: 'B', seeded: true, stripLooks: {}, layers: [layer('z', 'ocean')] };
    const state = make([layer('a', 'ocean')], { ocean: { patternId: 'ocean', react: 'pulse' } }, [other]);
    const off = soundOffForLayers(state);
    assert.equal(reactOf(off, 'a'), null);
    assert.equal(sameReact(swatchOf(off, 'ocean').react, 'pulse'), true, 'the other grouping still reacts');
    assert.equal(off.groupings[1], other);
    assert.equal(soundOffForLayers(off), off);
  });
});

describe('bandOfReact', () => {
  it('names the one band a reaction answers', () => {
    assert.equal(bandOfReact('pulse'), 'bass');
    assert.equal(bandOfReact(bandReaction('mid')), 'mid');
    assert.equal(bandOfReact(bandReaction('high')), 'high');
    assert.equal(bandOfReact('swell'), null);
    assert.equal(bandOfReact(null), null);
  });
});

describe('copy names', () => {
  it('names spread and still copies from the pattern label, not its id', () => {
    const state = make([layer('a', 'plasma'), layer('b', 'plasma'), layer('c', 'plasma')]);
    const spread = spreadSoundAcrossLayers(state);
    const names = spread.groupings[0].layers.map(item => swatchOf(spread, item.look.swatchId).name);
    assert.deepEqual(names, ['Plasma bass', 'Plasma mid', 'Plasma high']);
    const off = soundOffForLayers(make([layer('a', 'plasma', {}), layer('b', 'plasma')], {}, []));
    assert.ok(off);
  });
});
