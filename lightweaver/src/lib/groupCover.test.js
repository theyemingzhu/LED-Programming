import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WHOLE_PIECE, addGrouping, clearPatterns, findLayer, groupRows, groupingLines, groupingsAreEmpty, hasPatternInside, layerRef, normalizeGroupings, patternClickOf, patternStateOf,
  playLayerLook, playStripLook, playWholeLook, playedGrouping, setLayerLook, setLayerMirror, setPatternShown, setWholeShown, stripIdsIn, stripRef, ungroupLayer,
} from './groupings.js';
import { addColumn, columnView, selectColumn, setCellLook } from './compColumns.js';
import { layerCell } from './compGrid.js';
import { arrangementCardZonesForGrouping } from './cardArrangement.js';
import { applyGroupingToPreviewSegments } from './groupingPreview.js';
import { layoutFrameInputs } from './layoutFrameInputs.js';
import { normalizeMomentChanges } from './cardPlaylist.js';
import { captureOriginals, closeExplore, tryTile } from './exploreSession.js';
import { CARD_BANK_PATTERN_BY_ID } from './cardBankPatterns.js';
import { resolveGrouping } from './groupings.js';

const look = swatchId => ({ swatchId });
const layer = (id, strips, extra = {}) => ({ id, name: id, mirrorOf: null, look: null, children: strips.map(stripId => ({ stripId })), ...extra });
const make = (layers, stripLooks = {}, extra = {}) => normalizeGroupings({ version: 3, activeId: 'g1', groupings: [{ id: 'g1', name: 'Comp 1', layers, stripLooks, ...extra }] });
const open = state => state.groupings[0];
// GPIO 15 with two strips that have patterns, GPIO 18 beside it.
const tree = () => make([layer('p15', ['a', 'b', 'c']), layer('p18', ['d', 'e'], { look: look('ocean') })], { a: look('fire'), b: look('aurora') });
const plays = state => {
  const { players, strips, mirrors } = groupingLines(open(state));
  return { players: players.map(item => [item.layer.id, item.layer.look?.swatchId || null, item.stripIds]), strips: strips.map(item => [item.stripId, item.look.swatchId]), mirrors: mirrors.map(item => [item.layer.id, item.source.id]) };
};

test('a pattern put on a group plays on everything inside, and hiding it brings the strips back', () => {
  const start = tree();
  const covered = playLayerLook(start, 'g1', 'p15', look('plasma'));
  assert.deepEqual(plays(covered), { players: [['p15', 'plasma', ['a', 'b', 'c']], ['p18', 'ocean', ['d', 'e']]], strips: [], mirrors: [] });
  assert.deepEqual(open(covered).stripLooks, open(start).stripLooks);
  assert.equal(patternStateOf(open(covered), layerRef('p15')), 'playing');
  assert.equal(patternStateOf(open(covered), stripRef('a')), 'waiting');
  assert.equal(patternStateOf(open(covered), stripRef('c')), 'none');
  assert.equal(patternClickOf(open(covered), layerRef('p15')), 'hide');

  const hidden = setPatternShown(covered, 'g1', layerRef('p15'), false);
  assert.deepEqual(plays(hidden).strips, [['a', 'fire'], ['b', 'aurora']]);
  assert.equal(findLayer(open(hidden), 'p15').look.swatchId, 'plasma');
  assert.equal(patternStateOf(open(hidden), layerRef('p15')), 'hidden');
  assert.equal(patternClickOf(open(hidden), layerRef('p15')), 'show');
  assert.deepEqual(plays(setPatternShown(hidden, 'g1', layerRef('p15'), true)), plays(covered));
});

test('a hidden group pattern that no strip falls back to says so', () => {
  const state = setPatternShown(playLayerLook(make([layer('p15', ['a'])], { a: look('fire') }), 'g1', 'p15', look('plasma')), 'g1', layerRef('p15'), false);
  assert.equal(patternStateOf(open(state), layerRef('p15')), 'hidden');
  assert.equal(patternStateOf(open(state), stripRef('a')), 'playing');
});

test('a layer with nothing of its own inside switches off and on', () => {
  const off = setPatternShown(tree(), 'g1', layerRef('p18'), false);
  assert.equal(findLayer(open(off), 'p18').lookOn, false);
  assert.equal(patternStateOf(open(off), layerRef('p18')), 'hidden');
  assert.equal(patternStateOf(open(setPatternShown(off, 'g1', layerRef('p18'), true)), layerRef('p18')), 'playing');
});

test('a pattern put on one covered strip always shows, and the covering pattern is kept', () => {
  const covered = playLayerLook(tree(), 'g1', 'p15', look('plasma'));
  const next = playStripLook(covered, 'g1', 'c', look('ocean'));
  assert.equal(patternStateOf(open(next), stripRef('c')), 'playing');
  assert.equal(findLayer(open(next), 'p15').look.swatchId, 'plasma');
  assert.equal(patternStateOf(open(next), layerRef('p15')), 'hidden');
});

test('clicking a waiting strip brings it forward', () => {
  const covered = playLayerLook(tree(), 'g1', 'p15', look('plasma'));
  assert.equal(patternClickOf(open(covered), stripRef('a')), 'show');
  assert.equal(patternStateOf(open(setPatternShown(covered, 'g1', stripRef('a'), true)), stripRef('a')), 'playing');
});

test('projects saved before play exactly as they did', () => {
  const state = make([layer('p15', ['a', 'b', 'c'], { look: look('plasma') })], { a: look('fire') });
  assert.equal(playedGrouping(open(state)), open(state));
  assert.deepEqual(plays(state), { players: [['p15', 'plasma', ['b', 'c']]], strips: [['a', 'fire']], mirrors: [] });
  assert.equal(JSON.stringify(state).includes('covers'), false);
  // Changing a look from the Timeline or a spread does not change what covers.
  assert.equal(findLayer(open(setLayerLook(state, 'g1', 'p15', look('ocean'))), 'p15').covers, undefined);
});

test('a covering group reaches sublayers, and keeps a mirror whose source is inside', () => {
  const inner = make([layer('g', [], { children: [layer('left', ['a']), layer('right', ['b'], { mirrorOf: 'left' }), layer('own', ['c'], { look: look('ocean') })] })], { a: look('fire') });
  const covered = playLayerLook(inner, 'g1', 'g', look('plasma'));
  assert.deepEqual(plays(covered), { players: [['g', 'plasma', ['a', 'c']]], strips: [], mirrors: [['right', 'left']] });
  assert.equal(patternStateOf(open(covered), layerRef('own')), 'waiting');
});

test('a mirror of something outside the group plays the group pattern', () => {
  const state = make([layer('src', ['a'], { look: look('fire') }), layer('g', ['c'], { children: [{ stripId: 'c' }, layer('copy', ['b'], { mirrorOf: 'src' })] })]);
  assert.equal(hasPatternInside(open(state), findLayer(open(state), 'g')), true);
  assert.deepEqual(plays(playLayerLook(state, 'g1', 'g', look('plasma'))).players, [['src', 'fire', ['a']], ['g', 'plasma', ['c', 'b']]]);
});

test('one pattern over the whole piece covers layers and loose strips, and hides again', () => {
  const start = tree();
  const whole = playWholeLook(start, 'g1', look('forge'));
  const lines = groupingLines(open(whole), ['d', 'e', 'a', 'b', 'c', 'loose']);
  assert.deepEqual(lines.players.map(item => [item.layer.id, item.stripIds]), [[WHOLE_PIECE, ['d', 'e', 'a', 'b', 'c', 'loose']]]);
  assert.equal(lines.strips.length, 0);
  assert.equal(patternStateOf(open(whole), layerRef('p18')), 'waiting');
  assert.equal(patternStateOf(open(whole), stripRef('a')), 'waiting');
  const hidden = setWholeShown(whole, 'g1', false);
  assert.deepEqual(plays(hidden), plays(start));
  assert.equal(patternStateOf(open(hidden), layerRef(WHOLE_PIECE)), 'hidden');
  assert.equal(open(playWholeLook(whole, 'g1', null)).whole, undefined);
});

test('a row chosen after the whole-piece pattern plays on top, just there', () => {
  const ids = ['d', 'e', 'a', 'b', 'c', 'loose'];
  const lines = state => { const { players, strips } = groupingLines(open(state), ids); return [...players.filter(item => item.stripIds.length).map(item => [item.layer.look?.swatchId, item.stripIds]), ...strips.map(item => [item.look.swatchId, [item.stripId]])]; };
  const whole = playWholeLook(tree(), 'g1', look('forge'));
  const trunk = playLayerLook(whole, 'g1', 'p18', look('plasma'));
  assert.deepEqual(lines(trunk), [['forge', ['a', 'b', 'c', 'loose']], ['plasma', ['d', 'e']]]);
  assert.equal(patternStateOf(open(trunk), layerRef(WHOLE_PIECE)), 'playing');
  assert.equal(patternStateOf(open(trunk), stripRef('a')), 'waiting');
  // Its square sends it back under, and brings it up again.
  assert.equal(patternClickOf(open(trunk), layerRef('p18')), 'hide');
  const under = setPatternShown(trunk, 'g1', layerRef('p18'), false);
  assert.deepEqual(lines(under), [['forge', ids]]);
  assert.equal(findLayer(open(under), 'p18').look.swatchId, 'plasma');
  assert.equal(patternClickOf(open(under), layerRef('p18')), 'show');
  assert.deepEqual(lines(setPatternShown(under, 'g1', layerRef('p18'), true)), lines(trunk));
  // One strip, inside a layer or in none.
  assert.deepEqual(lines(playStripLook(whole, 'g1', 'b', look('fire'))), [['forge', ['d', 'e', 'a', 'c', 'loose']], ['fire', ['b']]]);
  const loose = playStripLook(whole, 'g1', 'loose', look('fire'));
  assert.deepEqual(lines(loose), [['forge', ['d', 'e', 'a', 'b', 'c']], ['fire', ['loose']]]);
  assert.equal(patternClickOf(open(loose), stripRef('loose')), 'hide');
  // It is saved, follows a copy of the arrangement, and a new whole-piece choice covers it again.
  assert.deepEqual(open(normalizeGroupings(JSON.parse(JSON.stringify(trunk)))).whole.above, ['layer:p18']);
  const copy = addGrouping(trunk).groupings[1];
  assert.deepEqual(copy.whole.above, [layerRef(copy.layers[1].id)]);
  assert.deepEqual(lines(playWholeLook(trunk, 'g1', look('ocean'))), [['ocean', ids]]);
  // Taking the pattern away hands the row back.
  assert.deepEqual(lines(playLayerLook(trunk, 'g1', 'p18', null)), [['forge', ids]]);
});

test('a covering group chosen after the whole-piece pattern covers its own strips on top', () => {
  const state = playLayerLook(playWholeLook(tree(), 'g1', look('forge')), 'g1', 'p15', look('plasma'));
  assert.deepEqual(plays(state).players.map(item => item.slice(1)), [['forge', ['d', 'e']], ['plasma', ['a', 'b', 'c']]]);
  assert.equal(patternStateOf(open(state), stripRef('a')), 'waiting');
});

test('the whole-piece pattern and the cover flag are saved, and each comp has its own', () => {
  let state = playWholeLook(playLayerLook(tree(), 'g1', 'p15', look('plasma')), 'g1', look('forge'));
  const made = addColumn(state, 'g1', {});
  state = setWholeShown(made.state, 'g1', false);
  state = normalizeGroupings(JSON.parse(JSON.stringify(state)));
  assert.equal(columnView(state, 'g1', 'c1').whole.on, undefined);
  assert.equal(columnView(state, 'g1', made.columnId).whole.on, false);
  assert.equal(findLayer(columnView(state, 'g1', 'c1'), 'p15').covers, true);
  state = selectColumn(state, 'g1', 'c1');
  assert.equal(patternStateOf(open(state), layerRef(WHOLE_PIECE)), 'playing');
  assert.equal(groupingsAreEmpty(make([], {}, { whole: { look: look('forge') } })), false);
  // A comp that is not open takes a drop the same way.
  const other = setCellLook(state, 'g1', made.columnId, 'p15', look('fire'), { onTop: true });
  assert.equal(findLayer(columnView(other, 'g1', made.columnId), 'p15').covers, true);
  assert.equal(layerCell(columnView(state, 'g1', 'c1'), { id: 'p15' }).kind, 'off');
  assert.deepEqual(layerCell(columnView(state, 'g1', 'c1'), { id: WHOLE_PIECE }), { kind: 'look', swatchId: 'forge' });
});

test('grouping two rows makes one line with the first pattern, and ungrouping brings both back', () => {
  const start = tree();
  const made = groupRows(start, 'g1', { refs: [layerRef('p18'), layerRef('p15')] });
  assert.equal(findLayer(open(made.state), made.layerId).name, 'p15 + p18');
  assert.deepEqual(plays(made.state), { players: [[made.layerId, 'fire', ['a', 'b', 'c', 'd', 'e']]], strips: [], mirrors: [] });
  const back = ungroupLayer(made.state, 'g1', made.layerId);
  assert.deepEqual(open(back).layers, open(start).layers);
  assert.deepEqual(plays(back), plays(start));
});

test('grouping rows without patterns joins them and sets no pattern', () => {
  const start = make([layer('p1', ['a', 'b', 'c'])]);
  const made = groupRows(start, 'g1', { refs: [stripRef('a'), stripRef('b')], stripName: id => `Strip ${id}` });
  const group = findLayer(open(made.state), made.layerId);
  assert.equal(group.look, null);
  assert.equal(group.name, 'Strip a + Strip b');
  assert.deepEqual(findLayer(open(made.state), 'p1').children.map(node => node.id || node.stripId), [group.id, 'c']);
  assert.deepEqual(stripIdsIn(group), ['a', 'b']);
  assert.deepEqual(stripIdsIn(findLayer(open(ungroupLayer(made.state, 'g1', made.layerId)), 'p1')).sort(), ['a', 'b', 'c']);
});

for (const columns of [false, true]) {
  test(`a mirror keeps the copy's own pattern, flow and order for later${columns ? ' (with comps)' : ''}`, () => {
    let state = make([layer('p15', ['a'], { look: look('fire') }), layer('p18', ['d', 'e'], { look: look('ocean'), flow: { kind: 'centre' } })]);
    if (columns) state = addColumn(state, 'g1', {}).state;
    const before = JSON.stringify(open(state).layers);
    let linked = setLayerMirror(state, 'g1', 'p18', 'p15', { flip: true, order: ['e', 'd'] });
    linked = normalizeGroupings(JSON.parse(JSON.stringify(linked)));
    const copy = findLayer(open(linked), 'p18');
    assert.equal(copy.look, null);
    assert.equal(copy.flow, undefined);
    assert.deepEqual(stripIdsIn(copy), ['e', 'd']);
    const free = setLayerMirror(linked, 'g1', 'p18', null);
    assert.deepEqual(JSON.parse(JSON.stringify(open(free).layers)).map(item => JSON.stringify(Object.entries(item).sort())), JSON.parse(before).map(item => JSON.stringify(Object.entries(item).sort())));
  });
}

test('a comp made while a layer mirrors still keeps the copy\'s pattern', () => {
  const state = make([layer('p15', ['a'], { look: look('fire') }), layer('p18', ['d'], { look: look('ocean') })]);
  const linked = addColumn(setLayerMirror(state, 'g1', 'p18', 'p15'), 'g1', {}).state;
  assert.equal(findLayer(open(setLayerMirror(linked, 'g1', 'p18', null)), 'p18').look.swatchId, 'ocean');
});

test('the card and the preview play the same lines for a covering group and for the whole piece', () => {
  const ids = ['d', 'e', 'a', 'b', 'c', 'loose'];
  const pixels = ids.flatMap(stripId => [0, 1, 2].map(sourceLed => ({ stripId, sourceLed })));
  const zones = ids.map((id, at) => ({ id, label: id, patternId: 'aurora', brightness: 1, speed: 1, hueShift: 0, ranges: [{ start: at * 3, count: 3 }] }));
  const compiled = { ok: true, zones, pixels: pixels.map((pixel, index) => ({ ...pixel, index })) };
  const segments = ids.map((id, at) => ({ id, label: id, patternId: 'aurora', pixels: pixels.slice(at * 3, at * 3 + 3).map((pixel, index) => ({ ...pixel, index })) }));
  const check = (state, expected) => {
    const grouping = resolveGrouping(state, open(state));
    const card = arrangementCardZonesForGrouping({ grouping, zones, compiled }).zones
      .map(zone => [zone.patternId, zone.ranges.flatMap(range => Array.from({ length: range.count }, (_, at) => pixels[range.start + at].stripId)).filter((id, at, all) => id !== all[at - 1])]);
    const preview = applyGroupingToPreviewSegments(segments, grouping).map(segment => [segment.patternId, segment.pixels.map(pixel => pixel.stripId).filter((id, at, all) => id !== all[at - 1])]);
    const sorted = list => list.map(item => JSON.stringify(item)).sort();
    assert.deepEqual(sorted(card), sorted(preview));
    assert.deepEqual(sorted(card), sorted(expected));
  };
  const covered = playLayerLook(tree(), 'g1', 'p15', look('plasma'));
  check(covered, [['plasma', ['a', 'b', 'c']], ['ocean', ['d', 'e']], ['aurora', ['loose']]]);
  check(playWholeLook(covered, 'g1', look('fire')), [['fire', ids]]);
  check(playLayerLook(playWholeLook(covered, 'g1', look('fire')), 'g1', 'p18', look('ocean')), [['fire', ['a', 'b', 'c', 'loose']], ['ocean', ['d', 'e']]]);
  // It works with no layers at all.
  check(playWholeLook(make([]), 'g1', look('fire')), [['fire', ids]]);
});

test('a Timeline change on a layer survives while a group or the whole piece covers it', () => {
  const state = playWholeLook(tree(), 'g1', look('forge'));
  const kept = normalizeMomentChanges([{ id: 'c1', at: 10, layerId: 'p18', swatchId: 'fire', fadeMs: 0 }], { dwellSeconds: 60, groupings: state, groupingId: 'g1' });
  assert.equal(kept.length, 1);
});

test('closing Explore without keeping anything puts the covers back', () => {
  const state = playWholeLook(playLayerLook(tree(), 'g1', 'p15', look('plasma')), 'g1', look('forge'));
  const targets = [{ kind: 'strip', id: 'a' }];
  const originals = captureOriginals(open(state), targets);
  const tried = tryTile(state, 'g1', targets, { patternId: [...CARD_BANK_PATTERN_BY_ID.keys()][0], name: 'Try' });
  assert.equal(patternStateOf(open(tried.state), stripRef('a')), 'playing');
  assert.deepEqual(plays(closeExplore(tried.state, 'g1', originals)), plays(state));
});

test('linking a mirror takes the copy out from under a group that covers it', () => {
  const state = playLayerLook(make([layer('src', ['a'], { look: look('fire') }), layer('g', ['c'], { children: [{ stripId: 'c' }, layer('copy', ['b'], { look: look('ocean') })] })]), 'g1', 'g', look('plasma'));
  assert.deepEqual(plays(setLayerMirror(state, 'g1', 'copy', 'src')).mirrors, [['copy', 'src']]);
});

test('clearing takes patterns off a row and what is inside, or off everything, and nothing else', () => {
  const start = playLayerLook(playWholeLook(playLayerLook(tree(), 'g1', 'p15', look('plasma')), 'g1', look('forge')), 'g1', 'p18', look('ocean'));
  const one = open(clearPatterns(start, 'g1', [layerRef('p18'), stripRef('a')]));
  assert.equal(findLayer(one, 'p18').look, null);
  assert.deepEqual(Object.keys(one.stripLooks), ['b']);
  assert.equal(findLayer(one, 'p15').look.swatchId, 'plasma');
  assert.equal(one.whole.look.swatchId, 'forge');
  assert.equal(one.whole.above, undefined);
  const group = open(clearPatterns(start, 'g1', [layerRef('p15')]));
  assert.deepEqual(group.stripLooks, {});
  const all = open(clearPatterns(start, 'g1'));
  assert.deepEqual([all.whole, all.stripLooks, all.layers.map(item => [item.id, item.look, item.covers, stripIdsIn(item)])],
    [undefined, {}, [['p15', null, undefined, ['a', 'b', 'c']], ['p18', null, undefined, ['d', 'e']]]]);
  // A mirror stays linked, and unlinking it later does not bring a cleared pattern back.
  const linked = clearPatterns(setLayerMirror(tree(), 'g1', 'p18', 'p15'), 'g1');
  assert.equal(findLayer(open(linked), 'p18').mirrorOf, 'p15');
  assert.equal(findLayer(open(setLayerMirror(linked, 'g1', 'p18', null)), 'p18').look, null);
});

test('an erased comp stays blank on reopen without muting its source or a new unassigned project', () => {
  const input = [{ id: 'piece', patternId: 'aurora', sourcePatternId: 'aurora', pixels: ['a', 'b', 'c', 'd', 'e'].map(stripId => ({ stripId, sourceLed: 0 })) }];
  const render = state => applyGroupingToPreviewSegments(input, resolveGrouping(state, open(state)));
  const fresh = make([layer('p15', ['a', 'b', 'c', 'd', 'e'])]);
  assert.equal(render(fresh)[0].patternId, 'aurora');
  const made = addColumn(tree(), 'g1', { name: 'TEST' });
  const cleared = normalizeGroupings(JSON.parse(JSON.stringify(clearPatterns(made.state, 'g1'))));
  const segments = render(cleared);
  assert.equal(segments.flatMap(segment => segment.pixels).length, 5);
  assert.ok(segments.every(segment => !segment.patternId && !segment.sourcePatternId));
  assert.equal(layoutFrameInputs({ renderSegments: segments, pattern: { activePatternId: 'aurora' } }).options.patternId, null);
  const original = selectColumn(cleared, 'g1', 'c1');
  assert.ok(render(original).some(segment => segment.patternId === 'fire'));
  const again = selectColumn(original, 'g1', made.columnId);
  assert.ok(render(again).every(segment => !segment.patternId));
  const edited = playWholeLook(again, 'g1', look('forge'));
  assert.equal(render(edited)[0].patternId, 'forge');
  assert.equal(input[0].patternId, 'aurora');
});
