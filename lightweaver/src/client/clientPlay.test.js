import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AMBIENT_LEVEL, DEFAULT_PALETTE, FRAME_MS, KEEPALIVE_MS, NEEDS_CARD_UPDATE_FOR_PLAY, PLAY_LIGHTS_OFF, PLAY_NEEDS_WIFI, TRAIL_MS,
  brightnessCap, capRgb, cardCanPlay, createPaint, createPlaySender, frameHex, hexToRgb, ledPositions, paletteAt, playGate,
  requestTilt, rotateHue, sameFrame, tiltToHue, trailFade,
} from './clientPlay.js';
import { lookPalette } from './lookSwatch.js';

test('a trail fades to nothing over about a second and a half', () => {
  assert.equal(trailFade(0), 1);
  assert.ok(trailFade(TRAIL_MS / 2) < 0.3 && trailFade(TRAIL_MS / 2) > 0.2);
  assert.equal(trailFade(TRAIL_MS), 0);
  assert.equal(trailFade(-5), 0);
  assert.ok(TRAIL_MS >= 1300 && TRAIL_MS <= 1700);
  for (let t = 0; t < TRAIL_MS - 50; t += 50) assert.ok(trailFade(t) > trailFade(t + 50), 'monotonic');
});

test('a touch lights the LEDs near it, then leaves them dark once the trail is gone', () => {
  const paint = createPaint({ count: 40 });
  paint.touch({ x: 0.5, y: 0.5, at: 1000 });
  const now = paint.render(1000, { ambient: false });
  const lit = now.map(rgb => rgb[0] + rgb[1] + rgb[2]);
  const peak = lit.indexOf(Math.max(...lit));
  assert.ok(Math.abs(peak - 19.5) <= 1, 'brightest LED is the one under the finger');
  assert.equal(lit[0], 0, 'far LEDs stay dark');
  const half = paint.render(1000 + TRAIL_MS / 2, { ambient: false }).map(rgb => rgb[0] + rgb[1] + rgb[2]);
  assert.ok(half[peak] < lit[peak] * 0.3 && half[peak] > 0);
  const gone = paint.render(1000 + TRAIL_MS + 1, { ambient: false });
  assert.ok(gone.every(rgb => rgb.every(v => v === 0)));
  assert.equal(paint.pointCount, 0, 'old points are dropped');
});

test('two fingers leave two separate trails with different colours', () => {
  const paint = createPaint({ count: 40 });
  paint.touch({ x: 0.1, y: 0.5, at: 500, finger: 0 });
  paint.touch({ x: 0.9, y: 0.5, at: 500, finger: 1 });
  const frame = paint.render(500, { ambient: false });
  assert.ok(frame[4][0] + frame[4][1] + frame[4][2] > 0);
  assert.ok(frame[36][0] + frame[36][1] + frame[36][2] > 0);
  assert.equal(frame[20].join(), '0,0,0', 'the middle between them is dark');
  assert.notEqual(frame[4].map(Math.round).join(), frame[36].map(Math.round).join());
});

test('the colour comes from the look palette and cycles slowly', () => {
  const palette = ['#ff0000', '#0000ff'];
  assert.deepEqual(paletteAt(palette, 0).map(Math.round), [255, 0, 0]);
  assert.deepEqual(paletteAt(palette, 0.25).map(Math.round), [128, 0, 128]);
  assert.deepEqual(paletteAt(palette, 0.5).map(Math.round), [0, 0, 255]);
  assert.deepEqual(paletteAt(palette, 1).map(Math.round), paletteAt(palette, 0).map(Math.round), 'wraps');
  assert.deepEqual(paletteAt(palette, -0.5).map(Math.round), [0, 0, 255], 'negative wraps');
  const paint = createPaint({ count: 10, palette });
  paint.touch({ x: 0.5, y: 0.5, at: 0 });
  const early = paint.render(0, { ambient: false }).flat();
  // every painted colour sits on the red to blue line: no green anywhere
  assert.ok(early.filter((_, i) => i % 3 === 1).every(v => v === 0));
  // colour moves, but slowly: a second later it is still near the start
  const a = paletteAt(palette, 0 / 14000); const b = paletteAt(palette, 1000 / 14000);
  assert.ok(Math.abs(a[0] - b[0]) < 60);
  assert.notDeepEqual(paletteAt(palette, 0), paletteAt(palette, 7000 / 14000));
  assert.deepEqual(createPaint({ count: 3, palette: ['nope'] }).positions.length, 3, 'a bad palette falls back, not a crash');
  assert.deepEqual(lookPalette({ id: 'x' }, null), []);
  assert.ok(DEFAULT_PALETTE.length >= 3);
});

test('tilt turns the hue, with a dead zone, both ways, bounded', () => {
  assert.equal(tiltToHue(0), 0);
  assert.equal(tiltToHue(3), 0);
  assert.equal(tiltToHue(-3), 0);
  assert.ok(tiltToHue(30) > 0 && tiltToHue(-30) < 0);
  assert.equal(tiltToHue(30), -tiltToHue(-30));
  assert.equal(tiltToHue(60), tiltToHue(90));
  assert.ok(Math.abs(tiltToHue(90)) <= 190);
  assert.equal(tiltToHue(NaN), 0);
  assert.equal(tiltToHue(null), 0);
  // red turned a third of the wheel is green
  assert.deepEqual(rotateHue([255, 0, 0], 120).map(Math.round), [0, 255, 0]);
  assert.deepEqual(rotateHue([255, 0, 0], 360).map(Math.round), [255, 0, 0]);
  assert.deepEqual(rotateHue([100, 100, 100], 90), [100, 100, 100], 'grey has no hue');
  const paint = createPaint({ count: 5, palette: ['#ff0000', '#ff0000'] });
  paint.touch({ x: 0.5, y: 0.5, at: 0, hueDegrees: tiltToHue(37.5) });
  const frame = paint.render(0, { ambient: false })[2];
  assert.ok(frame[1] > 0 || frame[2] > 0, 'tilt moved the colour off red');
});

test('brightness never goes above the owner choice, at every step of the path', () => {
  assert.equal(brightnessCap({ tuning: { live: { brightnessScale: 0.4 }, saved: { brightnessScale: 0.3 } } }), 0.3, 'the lower of live and saved');
  assert.equal(brightnessCap({ tuning: { live: { brightnessScale: 0.2 }, saved: { brightnessScale: 0.8 } } }), 0.2);
  assert.equal(brightnessCap({ look: { brightness: 0.5 } }), 0.5);
  assert.equal(brightnessCap({ look: { brightness: 3 } }), 1, 'never past full');
  assert.equal(brightnessCap({ look: { brightness: 0.5 }, blackout: true }), 0);
  assert.equal(brightnessCap({}), 0.25, 'unknown is quiet');
  assert.deepEqual(capRgb([255, 128, 10], 0.5), [128, 64, 5]);
  assert.deepEqual(capRgb([255, 255, 255], 2), [255, 255, 255]);
  assert.deepEqual(capRgb([255, 255, 255], -1), [0, 0, 0]);
  assert.deepEqual(capRgb([255, 255, 255], NaN), [0, 0, 0]);
  for (const cap of [0.05, 0.2, 0.5, 1]) {
    const paint = createPaint({ count: 90 });
    for (let t = 0; t < 40; t += 1) { paint.touch({ x: t / 40, y: 0.3, at: t * 30, finger: 0 }); paint.touch({ x: 1 - t / 40, y: 0.6, at: t * 30, finger: 1 }); }
    const limit = Math.round(255 * cap);
    for (const ambient of [true, false]) {
      const frame = frameHex(paint.render(1200, { ambient }), cap);
      assert.equal(frame.length, 90);
      assert.ok(frame.every(hex => /^[0-9a-f]{6}$/.test(hex) && hexToRgb(hex).every(v => v <= limit)), `cap ${cap} ambient ${ambient}`);
    }
  }
  assert.ok(frameHex(createPaint({ count: 8 }).render(0), 0).every(hex => hex === '000000'));
});

test('the soft glow stays soft and the point list stays bounded', () => {
  const paint = createPaint({ count: 20 });
  const glow = paint.render(0).flat();
  assert.ok(Math.max(...glow) <= 255 * AMBIENT_LEVEL + 0.001);
  assert.ok(Math.max(...glow) > 0);
  for (let i = 0; i < 1000; i += 1) paint.touch({ x: 0.5, y: 0.5, at: i });
  assert.ok(paint.pointCount <= 160);
  paint.touch({ x: NaN, y: 0.5, at: 0 });
  paint.clear();
  assert.equal(paint.pointCount, 0);
  assert.ok(FRAME_MS >= 33 && FRAME_MS <= 40, 'about 25 to 30 frames a second');
  assert.ok(KEEPALIVE_MS < 3000, 'resent well inside the 6 s lease');
});

test('the map: a short strip is one line, a long one folds in rows, first LED top left', () => {
  assert.deepEqual(ledPositions(0), { positions: [], rows: 0 });
  const short = ledPositions(30);
  assert.equal(short.rows, 1);
  assert.ok(short.positions.every(p => p.y === 0.5));
  assert.ok(short.positions[0].x < short.positions[29].x);
  const long = ledPositions(200);
  assert.equal(long.positions.length, 200);
  assert.ok(long.rows > 1);
  const perRow = Math.ceil(200 / long.rows);
  assert.equal(long.positions[perRow].x, long.positions[perRow - 1].x, 'a fold keeps neighbours next to each other');
  assert.ok(long.positions[perRow].y > long.positions[perRow - 1].y);
  assert.ok(long.positions.every(p => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1));
});

test('frames compare so an unchanged one is not resent', () => {
  assert.ok(sameFrame(['000000', 'ff0000'], ['000000', 'ff0000']));
  assert.ok(!sameFrame(['000000'], ['000001']));
  assert.ok(!sameFrame(['000000'], ['000000', '000000']));
  assert.ok(!sameFrame(null, []));
});

test('the card gate: update, Wi-Fi, lights off, ready', () => {
  const ok = { capabilities: { clientFrameStream: 1 } };
  const authority = { issueOwnerCapability() {} };
  assert.equal(cardCanPlay(ok), true);
  assert.equal(cardCanPlay({ capabilities: { clientFrameStream: { version: 1 } } }), true);
  for (const status of [null, {}, { capabilities: {} }, { capabilities: { clientFrameStream: 0 } }, { capabilities: { clientFrameStream: 'yes' } }, { capabilities: { clientProjectLoad: 1 } }])
    assert.equal(cardCanPlay(status), false);
  assert.deepEqual(playGate({ status: {}, authority }), { ok: false, reason: 'card-update', sentence: NEEDS_CARD_UPDATE_FOR_PLAY });
  assert.equal(NEEDS_CARD_UPDATE_FOR_PLAY, 'This piece needs a card update for Play.');
  assert.deepEqual(playGate({ status: ok, authority: null }), { ok: false, reason: 'wifi', sentence: PLAY_NEEDS_WIFI });
  assert.equal(playGate({ status: ok, authority, blackout: true }).sentence, PLAY_LIGHTS_OFF);
  assert.equal(playGate({ status: ok, authority }).ok, true);
  assert.ok(![NEEDS_CARD_UPDATE_FOR_PLAY, PLAY_NEEDS_WIFI, PLAY_LIGHTS_OFF].some(text => /—|–/.test(text)), 'no dashes in copy');
});

test('the sender asks for the owner permission when it has lapsed, and hands the lights back', async () => {
  const calls = [];
  let permission = '';
  const authority = {
    get ownerCapability() { return permission; },
    async issueOwnerCapability(options) { calls.push(['issue', options.commissioningProof]); permission = 'token'; },
  };
  const transport = {
    async sendFrame(frame) { calls.push(['frame', frame.length]); return { ok: true }; },
    async sendCancel() { calls.push(['cancel']); },
    close() { calls.push(['close']); },
  };
  const sender = createPlaySender({ authority, host: 'lightweaver.local', createTransport: async () => transport });
  await sender.send(['000000', 'ffffff']);
  await sender.send(['000000', 'ffffff']);
  permission = '';
  await sender.send(['000000']);
  assert.deepEqual(calls.map(c => c[0]), ['issue', 'frame', 'frame', 'issue', 'frame']);
  await sender.stop();
  await sender.stop();
  assert.deepEqual(calls.slice(-2).map(c => c[0]), ['cancel', 'close']);
  assert.equal(calls.filter(c => c[0] === 'cancel').length, 1);
  assert.deepEqual(await sender.send(['000000']), { ok: true, stopped: true }, 'nothing is sent after stopping');
  // a card that does not answer the cancel is not an error: the lease runs out on the card
  const quiet = createPlaySender({ authority, host: 'h', createTransport: async () => ({ sendFrame: async () => ({}), sendCancel: async () => { throw new Error('gone'); } }) });
  await quiet.send(['000000']);
  await assert.doesNotReject(quiet.stop());
});

test('asking for tilt: iPhone asks, others just work, a refusal is quiet', async () => {
  assert.equal(await requestTilt(undefined), 'unavailable');
  assert.equal(await requestTilt({}), 'granted');
  assert.equal(await requestTilt({ requestPermission: async () => 'granted' }), 'granted');
  assert.equal(await requestTilt({ requestPermission: async () => 'denied' }), 'denied');
  assert.equal(await requestTilt({ requestPermission: async () => { throw new Error('no'); } }), 'denied');
});
