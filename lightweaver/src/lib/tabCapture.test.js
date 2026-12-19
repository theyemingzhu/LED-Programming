import test from 'node:test';
import assert from 'node:assert/strict';
import { TAB_RECORD_FPS, TAB_WORDS, createTabCapture } from './tabCapture.js';
import { createTabInput } from './inputTab.js';
import { liveTabSample, resetLiveTabFrame, setLiveTabFrame } from './liveTabFrame.js';
import { normalizePlacedLook, placedLookSample } from './placedLook.js';
import { overlaySampler } from './overlays.js';
import { overlayMediaMaxFrames, normalizeOverlayMedia } from './overlayMedia.js';

function fakeTrack(kind) {
  const handlers = {};
  return {
    kind, stopped: false,
    stop() { this.stopped = true; },
    addEventListener(name, fn) { handlers[name] = fn; },
    end() { handlers.ended?.(); },
    getSettings: () => ({ displaySurface: 'browser' }),
  };
}

function fakeBrowser({ audio = true, fail = null } = {}) {
  const frames = [];
  let clock = 0;
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 2, srcObject: null, async play() {}, pause() {} };
  const canvas = () => {
    const c = { width: 0, height: 0 };
    c.getContext = () => ({
      drawImage() {},
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }),
    });
    return c;
  };
  const doc = { createElement: tag => (tag === 'video' ? video : canvas()) };
  const tracks = { video: fakeTrack('video'), audio: audio ? fakeTrack('audio') : null };
  const stream = {
    getTracks: () => [tracks.video, tracks.audio].filter(Boolean),
    getVideoTracks: () => [tracks.video],
    getAudioTracks: () => (tracks.audio ? [tracks.audio] : []),
  };
  const asked = [];
  const capture = createTabCapture({
    getDisplayMedia: async constraints => { asked.push(constraints); if (fail) throw fail; return stream; },
    doc,
    now: () => clock,
    requestFrame: fn => { frames.push(fn); return frames.length; },
    cancelFrame: () => {},
  });
  // Advance the clock and run the frame that is waiting.
  const advance = (ms, times = 1) => {
    for (let i = 0; i < times; i += 1) { clock += ms; const fn = frames.shift(); fn?.(); }
  };
  return { capture, tracks, asked, advance };
}

test('sharing a tab asks for its sound too and paints its picture into the live frame', async () => {
  resetLiveTabFrame();
  const { capture, asked, advance } = fakeBrowser();
  const result = await capture.share('overlay');
  assert.equal(result.ok, true);
  assert.ok(asked[0].audio, 'asks for the tab audio');
  assert.equal(capture.getState().sharing, true);
  assert.equal(capture.getState().hasAudio, true);
  advance(40);
  const hit = liveTabSample(0.5, 0.5);
  assert.deepEqual(hit.rgb, [200, 200, 200]);
});

test('one share serves the overlay and the sound, and ends when both let go', async () => {
  resetLiveTabFrame();
  const { capture, tracks } = fakeBrowser();
  await capture.share('overlay');
  await capture.share('sound');
  capture.release('overlay');
  assert.equal(capture.isSharing(), true);
  capture.release('sound');
  assert.equal(capture.isSharing(), false);
  assert.equal(tracks.video.stopped, true);
  assert.equal(liveTabSample(0.5, 0.5), null);
});

test("the browser's Stop sharing ends it and says so", async () => {
  const { capture, tracks } = fakeBrowser();
  await capture.share('overlay');
  tracks.video.end();
  assert.equal(capture.isSharing(), false);
  assert.equal(capture.getState().error, TAB_WORDS.ended);
});

test('cancelling the chooser is quiet', async () => {
  const { capture } = fakeBrowser({ fail: Object.assign(new Error('no'), { name: 'NotAllowedError' }) });
  const result = await capture.share('overlay');
  assert.equal(result.ok, false);
  assert.equal(capture.getState().error, '');
});

test('Record keeps the picture as an overlay clip at ten frames a second', async () => {
  const { capture, advance } = fakeBrowser();
  await capture.share('overlay');
  const recording = capture.record();
  advance(100, 25);
  assert.ok(capture.getState().recording.seconds > 1);
  capture.finishRecording();
  const media = await recording;
  assert.ok(normalizeOverlayMedia(media), 'a whole clip');
  assert.equal(media.width, 24);
  assert.equal(media.delays[0], 1000 / TAB_RECORD_FPS);
  assert.ok(media.delays.length >= 20 && media.delays.length <= overlayMediaMaxFrames(media.width, media.height));
  assert.equal(capture.getState().recording, null);
});

test('Record stops on its own when the clip is full', async () => {
  const { capture, advance } = fakeBrowser();
  await capture.share('overlay');
  const recording = capture.record();
  advance(100, 200);
  const media = await recording;
  assert.equal(media.delays.length, overlayMediaMaxFrames(media.width, media.height));
});

test('the tab input follows the tab sound with the analyser', async () => {
  const { capture } = fakeBrowser();
  const opened = [];
  const input = createTabInput({
    capture,
    AudioContextCtor: function Ctx() {},
    MediaStreamCtor: function Stream(tracks) { this.tracks = tracks; },
    createBands: options => ({
      async start() {
        const context = { createMediaStreamSource: stream => ({ stream }) };
        opened.push(await options.openInput(context));
        return { ok: true };
      },
      stop() {},
    }),
  });
  const result = await input.start();
  assert.equal(result.ok, true);
  assert.equal(input.hasSound(), true);
  assert.equal(opened[0].source.stream.tracks[0].kind, 'audio');
  input.stop();
  assert.equal(capture.isSharing(), false);
});

test('without its sound the tab input follows the picture, and says so', async () => {
  const { capture, advance } = fakeBrowser({ audio: false });
  const heard = [];
  const lost = [];
  const input = createTabInput({ capture, onBands: bands => heard.push(bands), onLost: message => lost.push(message) });
  const result = await input.start();
  assert.equal(result.ok, true);
  assert.equal(result.note, TAB_WORDS.noAudio);
  advance(40, 5);
  assert.ok(heard.length >= 4);
  assert.ok(['bass', 'mid', 'hi'].every(key => Number.isFinite(heard.at(-1)[key])));
  capture.stop();
  assert.deepEqual(lost, [TAB_WORDS.ended]);
});

test('a Live tab overlay shows the shared picture, and nothing in a recording for the card', () => {
  resetLiveTabFrame();
  const look = normalizePlacedLook({ mode: 'live', frame: { x: 50, y: 50, halfWidth: 50, halfHeight: 50 } });
  assert.equal(look.mode, 'live');
  assert.equal(placedLookSample(look, { x: 50, y: 50 }), null, 'nothing shared, nothing shown');
  const rgb = new Uint8Array(2 * 1 * 3); rgb.set([255, 0, 0, 0, 0, 255]);
  setLiveTabFrame({ width: 2, height: 1, rgb, at: 1 });
  assert.deepEqual(placedLookSample(look, { x: 1, y: 50 }).rgb, [255, 0, 0]);
  assert.deepEqual(placedLookSample(look, { x: 99, y: 50 }).rgb, [0, 0, 255]);
  const overlay = { id: 'o1', picture: look, amount: 1, blend: 'cover' };
  const strips = [{ id: 's', pixels: [{ x: 1, y: 50 }, { x: 99, y: 50 }] }];
  assert.ok(overlaySampler(overlay, strips)(0).some(Boolean), 'shows live in the preview');
  assert.ok(overlaySampler(overlay, strips, { loopSeconds: 20 })(0).every(sample => sample === null), 'adds nothing to a card recording');
  resetLiveTabFrame();
});
