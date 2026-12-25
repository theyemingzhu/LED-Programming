import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPowerPlan, feedReach, feedWire, placeFeeds } from './powerPlan.js';

const strip = (id, count, extra = {}) => ({ id, name: id, pixels: Array.from({ length: count }, (_, index) => ({ x: index, y: 0 })), ...extra });
// Compiled wiring as compileWiring gives it: one run a strip, on one output.
function compiled(strips, reversed = []) {
  const runs = [];
  const pixels = [];
  for (const item of strips) {
    runs.push({ id: `run-${item.id}`, type: 'strip', outputId: 'a', source: { stripId: item.id }, start: pixels.length, count: item.pixels.length, physicalDirection: reversed.includes(item.id) ? 'source-reverse' : 'source-forward' });
    item.pixels.forEach((point, sourceLed) => pixels.push({ ...point, stripId: item.id, sourceLed, inactive: false }));
  }
  return { ok: true, outputs: [{ id: 'a', pin: 16, start: 0, count: pixels.length }], runs, pixels };
}
const led = (type, more = {}) => ({ led: { type, ...more } });

test('the reach matches what is published for 5 V strip, and 12 V goes further', () => {
  const five = feedReach({ volts: 5, milliamps: 50, density: 60 });
  assert.ok(five >= 60 && five <= 90, `${five} lights is 1 to 1.5 m`);
  assert.ok(feedReach({ volts: 12, milliamps: 12, density: 60 }) > 2.5 * five);
  assert.ok(feedReach({ volts: 12, milliamps: 12, density: 60, share: 0.3 }) > feedReach({ volts: 12, milliamps: 12, density: 60 }));
});

test('no light is ever further from a feed than its reach', () => {
  for (const total of [1, 7, 50, 101, 333, 1200]) for (const reach of [1, 9, 40, 200]) for (const joints of [[], [Math.floor(total / 3), Math.floor(total / 2)].filter(Boolean)]) {
    const feeds = placeFeeds({ total, joints, reach });
    assert.equal(feeds[0], 0);
    assert.deepEqual(feeds, [...new Set(feeds)].sort((a, b) => a - b));
    feeds.forEach((at, index) => {
      if (index + 1 < feeds.length) assert.ok(feeds[index + 1] - at <= 2 * reach, `${total}/${reach}: ${feeds}`);
      else assert.ok(total - at <= reach, `${total}/${reach}: ${feeds}`);
    });
  }
});

test('feeds that are already there stay when more are added', () => {
  const first = placeFeeds({ total: 900, reach: 200 });
  const more = placeFeeds({ total: 900, reach: 90, start: first });
  assert.ok(first.every(at => more.includes(at)));
});

test('a joint between strips is used before a cut inside one', () => {
  assert.ok(placeFeeds({ total: 300, joints: [90], reach: 100 }).includes(90));
});

test('a small piece needs one feed, at the start', () => {
  const strips = [strip('halo', 60)];
  const plan = buildPowerPlan({ strips, compiledWiring: compiled(strips), controller: led('WS2815') });
  assert.equal(plan.feeds.length, 1);
  assert.equal(plan.feeds[0].words, 'Start of halo');
  assert.equal(plan.feeds[0].needed, true);
  assert.equal(plan.volts, 12);
});

test('a long piece marks the everyday feeds apart from the all-white ones, and numbers them first', () => {
  const strips = [strip('one', 300), strip('two', 300)];
  const plan = buildPowerPlan({ strips, compiledWiring: compiled(strips), controller: led('WS2812B') });
  const needed = plan.feeds.filter(feed => feed.needed).length;
  assert.ok(needed > 1 && needed < plan.feeds.length);
  assert.deepEqual(plan.feeds.map(feed => feed.number), plan.feeds.map((_, index) => index + 1));
  assert.ok(plan.feeds.slice(0, needed).every(feed => feed.needed));
  const carried = plan.feeds.reduce((sum, feed) => sum + feed.amps, 0);
  assert.ok(carried >= plan.range.fullWhiteAmps - 0.01);
});

test('5 V strip is not worked out with the 12 V draw, and a draw the maker typed is kept', () => {
  const strips = [strip('one', 100)];
  const draw = controller => buildPowerPlan({ strips, compiledWiring: compiled(strips), controller }).milliamps;
  assert.equal(draw(led('WS2812B')), 50);
  assert.equal(draw(led('WS2812B', { milliampsPerPixel: 12 })), 50);
  assert.equal(draw(led('WS2812B', { milliampsPerPixel: 35 })), 35);
  assert.equal(draw(led('WS2815')), 12);
});

test('a strip wired backward is fed at the end its wire enters', () => {
  const strips = [strip('one', 50)];
  const at = reversed => buildPowerPlan({ strips, compiledWiring: compiled(strips, reversed), controller: led('WS2815') }).feeds[0].point.x;
  assert.equal(at([]), 0);
  assert.equal(at(['one']), 49);
});

test('a strip wired in parallel gets its own feed and counts for power', () => {
  const strips = [strip('one', 50), strip('copy', 50, { twinOf: 'one' })];
  const plan = buildPowerPlan({ strips, compiledWiring: compiled(strips.slice(0, 1)), controller: led('WS2815') });
  assert.equal(plan.total, 100);
  assert.deepEqual(plan.feeds.map(feed => feed.words), ['Start of one', 'Start of copy']);
});

test('the fuse always protects the wire', () => {
  for (const volts of [5, 12]) for (let amps = 0.1; amps < 8; amps += 0.3) {
    const { fuse, wire } = feedWire({ amps, volts });
    assert.ok(fuse >= amps * 1.25);
    assert.ok(fuse <= wire * 10, `${fuse} A on ${wire} mm2`);
  }
});

test('nothing wired gives no sheet', () => {
  assert.equal(buildPowerPlan({ strips: [], compiledWiring: { ok: false } }), null);
});
