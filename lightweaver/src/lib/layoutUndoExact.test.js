import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commitLayout, createLayoutHistory, createLayoutState, layoutActions, redoLayout, undoLayout,
} from '../state/layoutReducer.js';
import { shouldRebuildStripPixels } from './stripPixels.js';

// Stands in for the app's sampler: it re-samples a strip from its path, start
// first, whenever it is asked to. A strip that comes back from history with its
// points must never reach it.
const resample = strip => {
  if (!shouldRebuildStripPixels(strip)) return strip;
  const pixels = Array.from({ length: strip.pixelCount }, (_, i) => ({ x: i * 10, y: 0 }));
  return { ...strip, pixels: strip.reversed ? pixels.reverse() : pixels };
};

const line = (id, pixels, extra = {}) => ({
  id, name: id, pathData: `M 0,0 L ${(pixels.length - 1) * 10},0`, pixelCount: pixels.length, pixels, x: 0, y: 0, ...extra,
});

function fixture() {
  // Strip 5's LED 1 sits at the path's far end without a Flip flag, as older
  // projects and imports can leave it. Re-sampling would move LED 1 to the left.
  const strips = [
    line('strip-1', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }]),
    line('strip-5', [{ x: 30, y: 5 }, { x: 20, y: 5 }, { x: 10, y: 5 }, { x: 0, y: 5 }]),
    line('strip-6', [{ x: 0, y: 9 }, { x: 10, y: 9 }], { reversed: true }),
  ];
  return createLayoutState({ strips });
}

const run = (start, actions) => {
  let history = createLayoutHistory();
  let state = start;
  for (const action of actions) ({ history, state } = commitLayout(history, state, action, resample));
  return { history, state };
};

const EDITS = {
  'move one strip': [layoutActions.setStripOffset('strip-1', 40, 12)],
  'flip one strip': [layoutActions.reverseStrip('strip-1')],
  'rename one strip': [layoutActions.updateStrip('strip-1', { name: 'Top' })],
  'remove one strip': [layoutActions.removeStrip('strip-1')],
  'two edits in a row': [layoutActions.setStripOffset('strip-1', 5, 5), layoutActions.reverseStrip('strip-6')],
};

for (const [name, actions] of Object.entries(EDITS)) {
  test(`undo and redo give back the exact strips: ${name}`, () => {
    const before = fixture();
    const { history, state: after } = run(before, actions);

    let back = { history, state: after };
    for (let i = 0; i < actions.length; i += 1) back = undoLayout(back.history, back.state, resample);
    assert.deepEqual(back.state.strips, before.strips, 'undo restores every strip, LED order included');

    let again = back;
    for (let i = 0; i < actions.length; i += 1) again = redoLayout(again.history, again.state, resample);
    assert.deepEqual(again.state.strips, after.strips, 'redo restores every strip, LED order included');

    const strip5 = again.state.strips.find(strip => strip.id === 'strip-5');
    assert.deepEqual(strip5.pixels[0], { x: 30, y: 5 }, 'an untouched strip keeps its LED 1');
  });
}
