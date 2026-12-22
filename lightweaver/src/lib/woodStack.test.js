import test from 'node:test';
import assert from 'node:assert/strict';
import { aimLight, lightSentence, moveInStack, packStack, resolveStack, shineOnWall, stackPicture, woodLayerIds } from './woodStack.js';

const layer = (layerId, name, ...paths) => ({ layerId, name, subPaths: (paths.length ? paths : ['M0 0L9 0L9 9Z']).map((pathData, i) => ({ pathId: `${layerId}-${i}`, pathData })) });
const strip = (id, sourceLayerId = null, extra = {}) => ({ id, name: id, sourceLayerId, pixels: [{}, {}], ...extra });
// Drawn bottom to top, as an SVG is.
const layers = [layer('halo', 'Halo light'), layer('disc', 'Back disc'), layer('ring', 'Ring light'), layer('flower', 'Flower')];
const strips = [strip('s1', 'halo'), strip('s2', 'ring'), strip('s3', 'ring')];
const ids = stack => stack.map(item => item.id);

test('the file order is the stack, front first, and each light shines on the wood behind it', () => {
  const stack = resolveStack(null, layers, strips);
  assert.deepEqual(ids(stack), ['flower', 'ring', 'disc', 'halo']);
  assert.equal(stack[1].lights.id, 'disc');
  assert.equal(stack[1].leds, 4);
  assert.equal(stack[3].lights, null);
  assert.equal(lightSentence(stack[1]), 'Shines on Back disc');
  assert.equal(lightSentence(stack[3]), 'Shines on the wall');
});

test('moving a light changes what it lights; the wall option puts it behind all the wood', () => {
  const stack = resolveStack(null, layers, strips);
  const top = resolveStack(packStack(moveInStack(stack, 'ring', 0)), layers, strips);
  assert.equal(top[0].lights.id, 'flower');
  const wall = resolveStack(packStack(shineOnWall(aimLight(stack, 'ring', 'front'), 'ring')), layers, strips);
  assert.equal(wall.at(-1).id, 'ring');
  assert.equal(wall.at(-1).aim, 'back');
  assert.equal(wall.at(-1).lights, null);
});

test('a saved order survives layers coming and going; a hand-drawn strip starts at the wall', () => {
  const saved = [{ kind: 'wood', id: 'gone' }, { kind: 'light', id: 'ring', aim: 'side' }, { kind: 'wood', id: 'flower' }, { kind: 'wood', id: 'disc' }];
  const stack = resolveStack(saved, layers, [...strips, strip('hand'), strip('twin', null, { twinOf: 'hand' })]);
  assert.deepEqual(ids(stack), ['ring', 'flower', 'disc', 'halo', 'hand']);
  assert.equal(stack[0].aim, 'side');
  assert.deepEqual(packStack(stack)[0], { kind: 'light', id: 'ring', aim: 'side' });
});

test('names decide which layers are wood; a file that names nothing keeps every layer as lights', () => {
  assert.deepEqual([...woodLayerIds(layers)], ['disc', 'flower']);
  assert.deepEqual([...woodLayerIds([layer('a', 'Outer'), layer('b', 'Inner')])], []);
  assert.deepEqual([...woodLayerIds([layer('a', 'GPIO 16'), layer('b', 'Inner light')])], []);
  assert.deepEqual([...woodLayerIds([layer('a', 'Wood'), layer('b', 'Ring')])], ['a']);
  assert.deepEqual([...woodLayerIds([layer('a', 'Wood')])], []);
  assert.deepEqual([...woodLayerIds([layer('a', 'Ring light'), layer('b', 'Guide', 'M0 0L9 9')])], []);
});

test('the picture lists sheets back first and says how deep each light sits', () => {
  const { sheets, lights } = stackPicture(resolveStack(null, layers, strips), layers);
  assert.deepEqual(ids(sheets), ['disc', 'flower']);
  assert.deepEqual(lights.map(light => [light.id, light.depth]), [['halo', 0], ['ring', 1]]);
});
