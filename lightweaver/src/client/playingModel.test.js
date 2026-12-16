import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_TIMELINE_SENTENCE, clock, leftLine, nowLine, nowLineFromStatus, playingControl, playingHeading, playingView } from './playingModel.js';

const moments = [
  { patternId: 'ember', label: 'Ember', dwellSeconds: 180 },
  { patternId: 'tide', label: 'Tide', dwellSeconds: 240 },
  { patternId: 'moss', label: 'Moss walk', dwellSeconds: 120 },
];
const old = (playlist, extra = {}) => ({ capabilities: {}, playlist: { configured: true, entryCount: 3, ...playlist }, ...extra });
const newer = (playlist) => ({ capabilities: { timeline: 1 }, playlist: { configured: true, momentCount: 3, entryCount: 3, ...playlist } });

test('clock formats minutes and seconds', () => {
  assert.equal(clock(132), '2:12');
  assert.equal(clock(0), '0:00');
  assert.equal(clock(-4), '0:00');
  assert.equal(clock(3600), '60:00');
});

test('a card with no timeline gets the plain sentence', () => {
  for (const status of [old({ configured: false }), { playlist: undefined }, old({ playing: true })]) {
    const view = playingView({ status, moments: status.playlist?.playing ? [] : moments });
    assert.equal(view.kind, 'none');
    assert.equal(view.sentence, NO_TIMELINE_SENTENCE);
  }
});

test('an old card that is playing shows time left and the next Moment', () => {
  const view = playingView({ status: old({ playing: true, entryIndex: 1, patternId: 'tide', remainingSeconds: 132 }), moments });
  assert.equal(view.kind, 'playing');
  assert.equal(view.index, 1);
  assert.equal(leftLine(view), '2:12 left, then Moss walk');
  assert.equal(nowLine(view), 'Tide, 2:12 left');
  assert.equal(view.totalSeconds, 540);
  assert.equal(view.elapsedTotal, 180 + 108);
  assert.ok(Math.abs(view.marker - (288 / 540)) < 1e-9);
  assert.ok(Math.abs(view.segments.reduce((sum, segment) => sum + segment.fraction, 0) - 1) < 1e-9);
  assert.deepEqual(view.segments.map(segment => segment.current), [false, true, false]);
});

test('the last Moment of a loop is followed by the first', () => {
  const view = playingView({ status: old({ playing: true, entryIndex: 2, remainingSeconds: 30 }), moments });
  assert.equal(leftLine(view), '0:30 left, then Ember');
  const single = playingView({ status: old({ playing: true, entryIndex: 0, remainingSeconds: 30 }), moments: moments.slice(0, 1) });
  assert.equal(leftLine(single), '0:30 left, then again');
});

test('an old card that has stopped is staying on its look', () => {
  const view = playingView({ status: old({ playing: false, entryIndex: 0, patternId: 'ember' }), moments, activePatternId: 'moss' });
  assert.equal(view.kind, 'held');
  assert.equal(view.index, 2);
  assert.equal(playingHeading(view), 'Staying on Moss walk');
  assert.equal(nowLine(view), 'Staying on Moss walk');
  assert.equal(view.left, null);
});

test('a look outside the timeline is still a Stay, with no place in the loop', () => {
  const view = playingView({ status: old({ playing: false }), moments, activePatternId: 'solo', activeLabel: 'Solo glow' });
  assert.equal(view.kind, 'held');
  assert.equal(view.index, -1);
  assert.equal(view.marker, null);
  assert.equal(playingHeading(view), 'Staying on Solo glow');
});

test('a timeline card reports elapsed time and its Moment by id', () => {
  const view = playingView({ status: newer({ playing: true, held: false, momentId: 'tide', position: 1, elapsedMs: 107500 }), moments });
  assert.equal(view.kind, 'playing');
  assert.equal(view.timeline, true);
  assert.equal(view.left, 133);
  assert.equal(leftLine(view), '2:13 left, then Moss walk');
  assert.equal(view.elapsedTotal, 180 + 107);
});

test('the Moment id wins over a stale position', () => {
  const view = playingView({ status: newer({ playing: true, held: false, momentId: 'moss', position: 0, elapsedMs: 0 }), moments });
  assert.equal(view.index, 2);
});

test('held, never started and ended on a timeline card', () => {
  const held = playingView({ status: newer({ playing: false, held: true, momentId: 'tide', position: 1, elapsedMs: 5000 }), moments });
  assert.equal(held.kind, 'held');
  assert.equal(playingHeading(held), 'Staying on Tide');
  assert.equal(leftLine(held), '');
  const idle = playingView({ status: newer({ playing: false, held: false, momentId: 'ember', position: 0, elapsedMs: 0 }), moments });
  assert.equal(idle.kind, 'idle');
  assert.equal(playingHeading(idle), 'Ready to start');
  const ended = playingView({ status: newer({ playing: false, held: true, momentId: 'moss', position: 2, elapsedMs: 120000 }), moments });
  assert.equal(ended.kind, 'ended');
  assert.equal(playingHeading(ended), 'The timeline has finished');
  assert.equal(ended.next, null);
});

// Firmware 1.6.0 as first built: a Stay reports remainingSeconds 0, and a timeline that holds at its end
// keeps playing: true with ended: true. Cards after the fix report remainingSeconds null for both.
test('a Stay or a finished hold never shows a countdown, whatever remainingSeconds says', () => {
  for (const remainingSeconds of [0, null, undefined]) {
    const stay = newer({ playing: false, held: true, ended: false, momentId: 'tide', position: 1, elapsedMs: 40000, remainingSeconds });
    const stayView = playingView({ status: stay, moments });
    assert.equal(stayView.kind, 'held');
    assert.equal(stayView.left, null);
    assert.equal(leftLine(stayView), '');
    assert.equal(nowLine(stayView), 'Staying on Tide');
    assert.equal(nowLineFromStatus(stay.playlist, id => ({ tide: 'Tide' })[id]), 'Staying on Tide');

    const end = newer({ playing: true, held: false, ended: true, momentId: 'moss', position: 2, elapsedMs: 120000, remainingSeconds });
    const endView = playingView({ status: end, moments });
    assert.equal(endView.kind, 'ended');
    assert.equal(endView.left, null);
    assert.equal(endView.next, null);
    assert.equal(leftLine(endView), '');
    assert.equal(playingHeading(endView), 'The timeline has finished');
    assert.equal(nowLineFromStatus(end.playlist, id => ({ moss: 'Moss walk' })[id]), 'Staying on Moss walk');
  }
  // A running timer still counts down.
  const running = newer({ playing: true, held: false, ended: false, momentId: 'tide', position: 1, elapsedMs: 108000, remainingSeconds: 132 });
  assert.equal(leftLine(playingView({ status: running, moments })), '2:12 left, then Moss walk');
  assert.equal(nowLineFromStatus(running.playlist, id => ({ tide: 'Tide' })[id]), 'Tide, 2:12 left');
});

test('controls: Stay, Carry on, Next, and going to a Moment', () => {
  const oldView = playingView({ status: old({ playing: true, entryIndex: 0, remainingSeconds: 10 }), moments });
  const newView = playingView({ status: newer({ playing: true, held: false, momentId: 'ember', position: 0, elapsedMs: 1000 }), moments });
  assert.deepEqual(playingControl(oldView, 'stay'), { key: 'playlist', value: 'pause' });
  assert.deepEqual(playingControl(oldView, 'carry'), { key: 'playlist', value: 'play' });
  assert.deepEqual(playingControl(oldView, 'next'), { key: 'playlist', value: 'next' });
  assert.deepEqual(playingControl(oldView, { goto: 2 }), { key: 'patternId', value: 'moss' });
  assert.deepEqual(playingControl(newView, { goto: 2 }), { key: 'playlistGoto', value: 2 });
  assert.throws(() => playingControl(newView, { goto: 9 }));
});

test('the piece remote line works from a bare status block', () => {
  const name = id => ({ tide: 'Tide' })[id];
  assert.equal(nowLineFromStatus({ configured: true, playing: true, patternId: 'tide', remainingSeconds: 132 }, name), 'Tide, 2:12 left');
  assert.equal(nowLineFromStatus({ configured: true, playing: false, patternId: 'tide' }, name), 'Staying on Tide');
  assert.equal(nowLineFromStatus({ configured: true, playing: false, held: true, momentId: 'tide' }, name), 'Staying on Tide');
  assert.equal(nowLineFromStatus({ configured: false, playing: false, patternId: 'tide' }, name), '');
  assert.equal(nowLineFromStatus({ configured: true, playing: true, patternId: 'nope' }, () => ''), '');
});
