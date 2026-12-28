import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirectFrameTransport } from './cardFrameStream.js';

function olderCard(t) {
  const id = 'lw-legacy';
  const previous = globalThis.window;
  globalThis.window = { localStorage: {
    getItem: key => key === 'lw_card_identity_v1' ? JSON.stringify({ version: 1, id }) : null,
  } };
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window; });
  const stats = { reads: 0, cancels: 0, supported: false, now: 0, frames: 0 };
  const transport = createDirectFrameTransport('card.local', {
    nowImpl: () => stats.now,
    fetchImpl: async (_url, init) => {
      if (init.method === 'POST') {
        stats.cancels++;
        return { ok: false, status: 409, json: async () => ({ ok: false }) };
      }
      stats.reads++;
      return { ok: true, json: async () => ({
        cardId: id, capabilities: { ...(stats.supported && { physicalFrameOrder: { version: 1 } }), ...stats.capabilities },
      }) };
    },
    WebSocketImpl: class {
      constructor() { this.readyState = 1; queueMicrotask(() => this.onopen()); }
      send() { stats.frames++; }
      close() { this.readyState = 3; }
    },
  });
  return { transport, stats, send: () => transport.sendFrame(['010101'], 0, { physicalOrder: true }) };
}

test('a legacy socket does not open or cancel when firmware now requires exact frames', async t => {
  const { transport, stats, send } = olderCard(t);
  stats.supported = true;
  stats.capabilities = { exactWrites: { version: 1 } };
  await assert.rejects(send(), { reason: 'exact-http-frames-required' });
  await assert.rejects(transport.sendCancel(), { reason: 'exact-http-frames-required' });
  assert.equal(stats.frames, 0);
  assert.equal(stats.cancels, 0);
  transport.close();
});

test('the liveness reply retires an open legacy socket before its next frame or cancel on upgraded firmware', async t => {
  const { transport, stats, send } = olderCard(t);
  stats.supported = true;
  await send();
  stats.now += 1200;
  stats.capabilities = { exactWrites: { version: 1 } };
  await send();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stats.reads, 2);
  await assert.rejects(send(), { reason: 'exact-http-frames-required' });
  await assert.rejects(transport.sendCancel(), { reason: 'exact-http-frames-required' });
  assert.equal(stats.frames, 2);
  assert.equal(stats.cancels, 0);
  transport.close();
});

test('a card without physical frame support is not asked again on every animation frame', async t => {
  const { transport, stats, send } = olderCard(t);
  for (; stats.now < 8000; stats.now += 55) {
    await assert.rejects(send(), error => ['physical-frame-unsupported', 'ws-backoff'].includes(error.reason));
  }
  assert.ok(stats.reads < 25, String(stats.reads));
  assert.equal(stats.frames, 0);
  stats.now += 4000;
  stats.supported = true;
  await send();
  assert.equal(stats.frames, 1);
  assert.equal((await transport.sendCancel()).ok, false);
  assert.equal(stats.cancels, 1);
  transport.close();
});

test('a refused physical capability before the first socket sends no cancellation', async t => {
  const { transport, stats, send } = olderCard(t);
  await assert.rejects(send(), { reason: 'physical-frame-unsupported' });
  await transport.sendCancel();
  assert.equal(stats.cancels, 0);
  transport.close();
});
