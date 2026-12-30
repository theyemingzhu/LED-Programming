import test from 'node:test';
import assert from 'node:assert/strict';

import { createCardFrameStream, createHttpFrameTransport } from './cardFrameStream.js';

test('a late stop cannot cancel a new controller while the old frame drains', async () => {
  let pump, finish, current = true, stops = 0;
  const stream = createCardFrameStream({
    transport: {
      sendFrame: () => new Promise(resolve => { finish = resolve; }),
      sendCancel: async () => { stops++; return { ok: true }; },
    },
    ownershipCoordinator: null, canRelease: () => current,
    setIntervalImpl: cb => { pump = cb; return 1; },
    clearIntervalImpl: () => {},
  });
  stream.start();
  stream.push(['ffffff']);
  const pending = pump();
  const stopping = stream.stop();
  current = false;
  finish({ ok: true });
  await Promise.all([pending, stopping]);
  assert.equal(stops, 0);
});

function jsonResponse(body) {
  return { ok: true, status: 200, json: async () => body };
}

function exactStream(request, options = {}) {
  return createHttpFrameTransport('card.local', {
    authority: {
      transport: 'direct-lna', host: 'card.local', cardId: 'lw-tree', bootId: 'boot-1',
      ownerSessionId: 'studio', operationGeneration: 1, exactWritesRequired: true,
      ownerCapability: 'cap', ownerCapabilityExpectedHead: 'head', request,
    },
    ...options,
  });
}

test('a frame receipt measures only its own send, excluding time waiting to start it', async () => {
  let pump, at = 0, finish;
  const durations = [];
  const stream = createCardFrameStream({
    transport: {
      sendFrame: () => new Promise(resolve => { finish = resolve; }),
      sendCancel: async () => ({ ok: true }),
    },
    ownershipCoordinator: null, now: () => at,
    setIntervalImpl: callback => { pump = callback; return 1; },
    clearIntervalImpl: () => {},
    onHealth: health => { if (health.delivered) durations.push(health.sendMs); },
  });
  stream.start();
  for (const delay of [1900, 25]) {
    stream.push(['010000']);
    at += 2200;
    const pending = pump();
    at += delay;
    finish({ ok: true });
    await pending;
  }
  await stream.stop();
  assert.deepEqual(durations, [1900, 25]);
});

test('a delayed colour reply cannot count as delivery of the next strip-end frame', async () => {
  let pump;
  let accept;
  const delivered = [];
  const stream = createCardFrameStream({
    transport: {
      sendFrame: () => new Promise(resolve => { accept = resolve; }),
      sendCancel: async () => ({ ok: true }),
    },
    ownershipCoordinator: null,
    setIntervalImpl: callback => { pump = callback; return 1; },
    clearIntervalImpl: () => {},
    onHealth: health => { if (health.delivered) delivered.push(health.frameTag); },
  });
  stream.start();
  stream.push(['010000'], 'colour');
  const first = pump();
  stream.push(['010001'], 'ends');
  accept({ ok: true });
  await first;
  assert.deepEqual(delivered, ['colour']);
  const second = pump();
  accept({ ok: true });
  await second;
  assert.deepEqual(delivered, ['colour', 'ends']);
  await stream.stop();
});

test('every HTTP preview stage has a deadline and an ambiguous timeout never repeats the post', async () => {
  for (const exact of [true, false]) {
    for (const stalled of ['/api/status', '/api/firmware-info', '/api/stream/lease', '/api/stream/frame', '/api/stream/stop']) {
      let attempts = 0;
      const respond = async (path, { signal }) => {
        assert.ok(signal instanceof AbortSignal);
        if (path === stalled) {
          attempts++;
          return new Promise((_, reject) => {
            const deadline = setTimeout(() => reject(new Error('Request did not abort')), 1500);
            signal.addEventListener('abort', () => {
              clearTimeout(deadline);
              reject(signal.reason);
            }, { once: true });
          });
        }
        if (path === '/api/status') return { cardId: 'lw-tree', bootId: 'boot-1' };
        if (path === '/api/firmware-info') return {
          cardId: 'lw-tree', bootId: 'boot-1', capabilities: { physicalFrameOrder: { version: 1 } },
        };
        if (path === '/api/stream/lease') return { leaseId: 'one', expiresInMs: 6000, nextSequence: 1 };
        return { ok: true };
      };
      const options = { requestTimeoutMs: 30 };
      const transport = exact ? exactStream(respond, options) : createHttpFrameTransport('card.local', {
        ...options,
        authority: {
          transport: 'direct-lna', host: 'card.local', cardId: 'lw-tree', bootId: 'boot-1',
          ownerSessionId: 'studio', operationGeneration: 1, ownerCapability: 'cap',
        },
        fetchImpl: async (url, init) => ({ ok: true, json: () => respond(new URL(url).pathname, init) }),
      });
      await assert.rejects(async () => {
        await transport.sendFrame(['040101'], undefined, { physicalOrder: true });
        await transport.sendCancel();
      }, { name: 'TimeoutError' });
      assert.equal(attempts, 1, stalled);
    }
  }
});

test('a slow opening read can finish, but Stop and a changed target both prevent a late lease', async () => {
  for (const outcome of ['stop', 'changed', 'live']) {
    const calls = [];
    let current = true;
    let release;
    let reading;
    const started = new Promise(resolve => { reading = resolve; });
    const transport = exactStream(async (path, { signal }) => {
      calls.push(path);
      if (path === '/api/status') return { cardId: 'lw-tree', bootId: 'boot-1' };
      if (path === '/api/firmware-info') {
        const reply = new Promise((resolve, reject) => {
          release = () => resolve({ cardId: 'lw-tree', bootId: 'boot-1', capabilities: { physicalFrameOrder: { version: 1 } } });
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        reading();
        return reply;
      }
      if (path === '/api/stream/lease') return { leaseId: 'one', expiresInMs: 6000, nextSequence: 1 };
      return { ok: true };
    }, { requestTimeoutMs: 20, openingTimeoutMs: 1500 });
    const sent = transport.sendFrame(['011001'], undefined, { physicalOrder: true, isCurrent: () => current });
    await started;
    if (outcome === 'stop') {
      transport.cancelPendingOpen();
      await assert.rejects(sent, { name: 'AbortError' });
      release();
    } else {
      current = outcome === 'live';
      await new Promise(resolve => setTimeout(resolve, 45));
      release();
      assert.equal(Boolean((await sent).fenced), !current);
    }
    await transport.sendCancel();
    assert.deepEqual(calls.slice(2), outcome === 'live' ? ['/api/stream/lease', '/api/stream/frame', '/api/stream/stop'] : []);
  }
});

test('a 553 LED composition fits the firmware HTTP limit on every chunk', async () => {
  for (const maxChunkPixels of [undefined, 416, 1000]) {
    const chunks = [];
    const transport = exactStream(async (path, { body } = {}) => {
      if (path === '/api/status') return { cardId: 'lw-tree', bootId: 'boot-1', capabilities: { physicalFrameOrder: { version: 1 } } };
      if (path === '/api/stream/lease') return { leaseId: 'lease', expiresInMs: 6000, nextSequence: 1 };
      assert.equal(path, '/api/stream/frame');
      assert.ok(body.pixels.length <= 320 && JSON.stringify(body).length <= 4096);
      chunks.push([body.sequence, body.start, body.pixels.length, body.lwPhysical]);
      return { ok: true, nextSequence: body.sequence + 1 };
    }, { maxChunkPixels });
    await transport.sendFrame(Array(553).fill('010206'), undefined, { physicalOrder: true });
    assert.deepEqual(chunks, [[1, 0, 320, 1], [2, 320, 233, 1]]);
  }
});

test('on an advertising lease, all 553 physical pixels arrive in one ordered RGB request', async () => {
  const posts = [];
  const transport = exactStream(async (path, { body }) => {
    if (path === '/api/status') return { cardId: 'lw-tree', bootId: 'boot-1', capabilities: { physicalFrameOrder: { version: 1 } } };
    if (path === '/api/stream/lease') return { leaseId: 'one', nextSequence: 1, expiresInMs: 6000, maxRgbBase64Pixels: 640 };
    assert.equal(path, '/api/stream/frame');
    posts.push(body);
    return { ok: true, nextSequence: body.sequence + 1 };
  });
  const pixels = Array.from({ length: 553 }, (_, i) => ((i * 65539) & 0xffffff).toString(16).padStart(6, '0'));
  await transport.sendFrame(pixels, undefined, { physicalOrder: true });
  assert.equal(posts.length, 1);
  const [frame] = posts;
  assert.equal(frame.leaseId, 'one');
  assert.equal(frame.sequence, 1);
  assert.equal(frame.lwPhysical, 1);
  assert.equal(frame.start, 0);
  assert.equal(frame.pixels, undefined);
  assert.equal(frame.rgbBase64.length, 553 * 4);
  assert.equal(Buffer.from(frame.rgbBase64, 'base64').toString('hex'), pixels.join(''));
  assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 4096);
});

test('packed frames respect the smaller limit and a replacement lease can require legacy chunks', async () => {
  for (const [reported, limit] of [[500, 500], [100000, 640]]) {
    const posts = [];
    let now = 0;
    const transport = exactStream(async (path, { body }) => {
      if (path === '/api/stream/lease') return { leaseId: now ? 'old' : 'new', nextSequence: 1, expiresInMs: 6000,
        ...(!now ? { maxRgbBase64Pixels: reported } : {}) };
      posts.push([body.leaseId, body.sequence, body.start, body.rgbBase64?.length / 4 || 0, body.pixels?.length || 0]);
      return { ok: true, nextSequence: body.sequence + 1 };
    }, { nowImpl: () => now });
    await transport.sendFrame(Array(800).fill('0AA015'));
    now = 7000;
    await transport.sendFrame(Array(553).fill('0AA015'));
    assert.deepEqual(posts, [
      ['new', 1, 0, limit, 0], ['new', 2, limit, 800 - limit, 0],
      ['old', 1, 0, 0, 320], ['old', 2, 320, 0, 233],
    ]);
  }
});

test('packed RGB requires six hexadecimal digits for every pixel before posting', async () => {
  let writes = 0;
  const transport = exactStream(async path => {
    if (path === '/api/stream/lease') return { leaseId: 'one', nextSequence: 1, expiresInMs: 6000, maxRgbBase64Pixels: 640 };
    writes++;
    return { ok: true };
  });
  for (const bad of ['XX0000', '00', '000000ff', '#001040', 123456, null]) {
    await assert.rejects(transport.sendFrame(['010204', bad]), /RRGGBB/);
  }
  assert.equal(writes, 0);
});

test('exact HTTP frames renew a lost lease once, and never replay refused or wrong-card frames', async () => {
  for (const [status, reason] of [[409, 'http'], [403, 'http'], [413, 'http'], [409, 'wrong-card'], [409, 'card-restarted']]) {
    let leases = 0;
    const transport = exactStream(async path => {
      if (path === '/api/stream/lease') return { leaseId: String(++leases), expiresInMs: 6000, nextSequence: 1 };
      if (leases === 1) throw Object.assign(new Error('refusal'), { reason, status });
      return { ok: true, nextSequence: 2 };
    });
    const sent = transport.sendFrame(['080404']);
    if (status === 409 && reason === 'http') {
      assert.equal((await sent).ok, true);
      assert.equal(leases, 2);
    } else {
      await assert.rejects(sent, e => e.status === status && e.reason === (reason === 'http' ? 'http-frame-failed' : reason));
      assert.equal(leases, 1);
    }
  }
});

test('HTTP frames acquire a lease, carry bounded monotonic chunks, and Stop revokes it', async () => {
  const calls = [];
  const authority = {
    transport: 'direct-lna', host: '192.168.18.70', cardId: 'lw-card-a', bootId: 'boot-2',
    ownerSessionId: 'owner-1', operationGeneration: 4, revoked: false,
    ownerCapability: 'cap-1', ownerCapabilityExpectedHead: 'head-1',
    snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
  };
  const transport = createHttpFrameTransport('192.168.18.70', {
    authority,
    fetchImpl: async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path: new URL(url).pathname, body });
      return jsonResponse(calls.length === 1
        ? { cardId: 'lw-card-a', bootId: 'boot-2', capabilities: { physicalFrameOrder: { version: 1 } } }
        : calls.length === 2 ? { ok: true, leaseId: 'lease-1', expiresInMs: 4000, nextSequence: 7 }
          : { ok: true, nextSequence: 8 });
    },
    nowImpl: () => 1000,
    maxChunkPixels: 2,
  });
  await transport.sendFrame(['FF0000', '00FF00', '0000FF'], 0, { sequence: 7, physicalOrder: true });
  await transport.sendCancel();
  assert.deepEqual(calls.map(call => call.path), [
    '/api/status', '/api/stream/lease', '/api/stream/frame', '/api/stream/frame', '/api/stream/stop',
  ]);
  assert.deepEqual(calls.slice(2, 4).map(call => call.body.sequence), [7, 8]);
  assert.deepEqual(calls.slice(2, 4).map(call => call.body.start), [0, 2]);
  assert.deepEqual(calls.slice(2, 4).map(call => call.body.lwPhysical), [1, 1]);
  assert.equal(calls[1].body.capability, 'cap-1');
  assert.equal(calls[1].body.expectedHead, 'head-1');
  await assert.rejects(() => transport.sendFrame(['FFFFFF'], 0, { sequence: 8 }), /revoked/i);
});

test('HTTP physical frames refuse unsupported firmware before acquiring a lease', async () => {
  const paths = [];
  const authority = {
    transport: 'direct-lna', host: '192.168.18.70', cardId: 'lw-card-a', bootId: 'boot-2',
    ownerSessionId: 'owner-1', operationGeneration: 4, ownerCapability: 'cap-1',
    snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
  };
  const transport = createHttpFrameTransport(authority.host, {
    authority,
    fetchImpl: async url => { paths.push(new URL(url).pathname); return jsonResponse({ cardId: authority.cardId, bootId: authority.bootId }); },
  });
  await assert.rejects(transport.sendFrame(['FF0000'], 0, { physicalOrder: true }), error => error.reason === 'physical-frame-unsupported');
  // Asked where the firmware reports it, still refused before any lease.
  assert.deepEqual(paths, ['/api/status', '/api/firmware-info']);
});

test('HTTP transport rejects non-monotonic frames and authority drift before sending', async () => {
  let calls = 0;
  const authority = {
    transport: 'local-origin', host: 'lightweaver.local', cardId: 'lw-a', bootId: 'b1',
    ownerSessionId: 'o1', operationGeneration: 1,
    ownerCapability: 'cap-2', ownerCapabilityExpectedHead: null,
    snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
  };
  const transport = createHttpFrameTransport('lightweaver.local', {
    authority,
    fetchImpl: async () => { calls += 1; return jsonResponse(calls === 1 ? { leaseId: 'l1', expiresInMs: 9999, nextSequence: 3 } : { ok: true, nextSequence: 4 }); },
    nowImpl: () => 1,
  });
  await transport.sendFrame(['FFFFFF'], 0, { sequence: 3 });
  await assert.rejects(() => transport.sendFrame(['FFFFFF'], 0, { sequence: 3 }), /sequence/i);
  authority.bootId = 'b2';
  await assert.rejects(() => transport.sendFrame(['FFFFFF'], 0, { sequence: 4 }), /revoked/i);
});

// The firmware reports physicalFrameOrder on /api/firmware-info, never on
// /api/status (LightweaverStorage.cpp runtimeStatusJson). A real card must
// still stream physical frames; another card's firmware-info must not count.
for (const [label, infoCard, expectSent] of [['the same card', 'lw-card-a', true], ['a different card', 'lw-card-b', false]]) {
  test(`physical frames read the capability from firmware-info when status lacks it: ${label}`, async () => {
    const paths = [];
    const authority = {
      transport: 'direct-lna', host: '192.168.18.70', cardId: 'lw-card-a', bootId: 'boot-2',
      ownerSessionId: 'owner-1', operationGeneration: 4, revoked: false,
      ownerCapability: 'cap-1', ownerCapabilityExpectedHead: 'head-1',
      snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
    };
    const transport = createHttpFrameTransport('192.168.18.70', {
      authority,
      fetchImpl: async url => {
        const path = new URL(url).pathname;
        paths.push(path);
        if (path === '/api/status') return jsonResponse({ cardId: 'lw-card-a', bootId: 'boot-2', capabilities: { symmetrySides: 1 } });
        if (path === '/api/firmware-info') return jsonResponse({ cardId: infoCard, bootId: 'boot-2', capabilities: { physicalFrameOrder: { version: 1 } } });
        if (path === '/api/stream/lease') return jsonResponse({ ok: true, leaseId: 'lease-1', expiresInMs: 4000, nextSequence: 1 });
        return jsonResponse({ ok: true, nextSequence: 2 });
      },
      nowImpl: () => 1000,
    });
    const sent = await transport.sendFrame(['FF0000'], 0, { sequence: 1, physicalOrder: true }).then(() => true, error => error.reason);
    assert.equal(sent, expectSent ? true : 'physical-frame-unsupported');
    assert.equal(paths.includes('/api/stream/frame'), expectSent);
  });
}

test('HTTP frames sent without a named sequence follow the card, and a running stream keeps one lease', async () => {
  const calls = [];
  let now = 1000;
  let cardNext = 1;
  const authority = {
    transport: 'direct-lna', host: '192.168.18.70', cardId: 'lw-card-a', bootId: 'boot-2',
    ownerSessionId: 'owner-1', operationGeneration: 4, revoked: false, ownerCapability: 'cap-1',
    snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
  };
  const transport = createHttpFrameTransport(authority.host, {
    authority,
    nowImpl: () => now,
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, body });
      if (path === '/api/stream/lease') { cardNext = 1; return jsonResponse({ ok: true, leaseId: 'lease-1', expiresInMs: 1500, nextSequence: 1 }); }
      assert.equal(body.sequence, cardNext, 'the card takes only its next sequence');
      cardNext += 1;
      return jsonResponse({ ok: true, nextSequence: cardNext, expiresInMs: 1500 });
    },
  });
  // The stream pump names no sequence. The card starts a lease at 1.
  for (let frame = 0; frame < 5; frame += 1) {
    await transport.sendFrame(['FF0000'], undefined, {});
    now += 850;
  }
  assert.deepEqual(calls.filter(call => call.path === '/api/stream/frame').map(call => call.body.sequence), [1, 2, 3, 4, 5]);
  assert.equal(calls.filter(call => call.path === '/api/stream/lease').length, 1);
});

test('a refused frame takes a fresh lease and is sent again; refusal every time is reported', async () => {
  const paths = [];
  let refuse = 1;
  const authority = {
    transport: 'direct-lna', host: '192.168.18.70', cardId: 'lw-card-a', bootId: 'boot-2',
    ownerSessionId: 'owner-1', operationGeneration: 4, revoked: false, ownerCapability: 'cap-1',
    snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
  };
  const transport = createHttpFrameTransport(authority.host, {
    authority,
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname;
      paths.push(path);
      if (path === '/api/stream/lease') return jsonResponse({ ok: true, leaseId: `lease-${paths.length}`, expiresInMs: 1500, nextSequence: 1 });
      if (refuse > 0) { refuse -= 1; return { ok: false, status: 409, json: async () => ({}) }; }
      return jsonResponse({ ok: true, nextSequence: 2, expiresInMs: 1500 });
      void init;
    },
  });
  assert.equal((await transport.sendFrame(['FF0000'], undefined, {})).ok, true);
  assert.deepEqual(paths, ['/api/stream/lease', '/api/stream/frame', '/api/stream/lease', '/api/stream/frame']);
  refuse = 4;
  await assert.rejects(transport.sendFrame(['FF0000'], undefined, {}), error => error.reason === 'http-frame-failed');
});

function priorityAuthority() {
  return {
    transport: 'direct-lna', host: '192.168.18.70', cardId: 'lw-card-a', bootId: 'boot-2',
    ownerSessionId: 'owner-1', operationGeneration: 4, revoked: false, ownerCapability: 'cap-1',
    snapshot() { return { host: this.host, cardId: this.cardId, bootId: this.bootId, ownerSessionId: this.ownerSessionId, operationGeneration: this.operationGeneration }; },
  };
}

function priorityCard({ capability, streamWindow = '' }) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, body: init?.body ? JSON.parse(init.body) : null });
    if (path === '/api/status') return jsonResponse({
      cardId: 'lw-card-a', bootId: 'boot-2', streamWindow,
      capabilities: { physicalFrameOrder: { version: 1 }, ...(capability ? { studioStreamPriority: 1 } : {}) },
    });
    if (path === '/api/stream/lease') return jsonResponse({ ok: true, leaseId: 'lease-1', expiresInMs: 4000, nextSequence: 1 });
    return jsonResponse({ ok: true, nextSequence: 2 });
  };
  return { calls, fetchImpl };
}

test('only a rejected active binding on Stop retires this editor and forbids another release', async () => {
  for (const [capability, status, message, replaced] of [
    [true, 409, 'stream lease binding changed', true],
    [true, 409, 'stream lease is missing', false],
    [true, 409, 'stream lease expired', false],
    [true, 503, 'stream lease binding changed', false],
    [false, 409, 'stream lease binding changed', false],
  ]) {
    const card = priorityCard({ capability });
    const authority = priorityAuthority();
    let stops = 0;
    const transport = createHttpFrameTransport(authority.host, { authority, fetchImpl: (url, init) => {
      if (!url.endsWith('/stream/stop')) return card.fetchImpl(url, init);
      stops++;
      return Response.json({ error: message }, { status });
    } });
    await transport.sendFrame(['FF0000'], 0, { physicalOrder: true });
    await assert.rejects(transport.sendCancel(), error => {
      assert.equal(error.status, status);
      assert.equal(error.cardSaid, message);
      assert.deepEqual(error.rejectedRelease, replaced ? { cardId: authority.cardId, bootId: authority.bootId } : undefined);
      return true;
    });
    if (replaced) assert.equal((await transport.sendCancel()).revoked, true);
    assert.equal(stops, 1);
    transport.close();
  }
});

test('a card with studioStreamPriority is told this window and screen on the lease, and only then', async () => {
  globalThis.location = { hash: '#screen=layout&x=1' };
  for (const capability of [true, false]) {
    const { calls, fetchImpl } = priorityCard({ capability });
    const authority = priorityAuthority();
    const transport = createHttpFrameTransport(authority.host, { authority, fetchImpl, nowImpl: () => 1000 });
    await transport.sendFrame(['FF0000'], 0, { physicalOrder: true });
    const lease = calls.find(call => call.path === '/api/stream/lease').body;
    if (capability) {
      assert.match(lease.windowId, /^[\x21-\x7e]{1,40}$/);
      assert.equal(lease.screen, 'layout');
    } else {
      assert.equal('windowId' in lease, false);
      assert.equal('screen' in lease, false);
    }
    // Frames never carry the identity: it belongs to the lease request alone.
    assert.equal('windowId' in calls.find(call => call.path === '/api/stream/frame').body, false);
  }
  delete globalThis.location;
});

test('studioOwner reports another window only when the card names a different non-empty id', async () => {
  const { studioWindowId } = await import('./studioStreamIdentity.js');
  const ask = async (streamWindow, capability = true) => {
    const { fetchImpl } = priorityCard({ capability, streamWindow });
    const authority = priorityAuthority();
    const transport = createHttpFrameTransport(authority.host, { authority, fetchImpl, nowImpl: () => 1000 });
    await transport.sendFrame(['FF0000'], 0, { physicalOrder: true });
    return transport.studioOwner();
  };
  assert.equal((await ask('someone-else')).otherWindow, true);
  assert.equal((await ask(studioWindowId())).otherWindow, false);
  assert.equal((await ask('')).otherWindow, false);
  assert.equal(await ask('someone-else', false), null, 'an older card is never asked');
});

test('a quiet preview cannot replace an active lease just because the local clock advanced', async () => {
  for (const gap of [5499, 5500, 6120]) {
    const authority = priorityAuthority();
    let now = 0;
    const leases = [], frames = [], stops = [];
    const transport = createHttpFrameTransport(authority.host, {
      authority, nowImpl: () => now,
      fetchImpl: async (url, init) => {
        const path = new URL(url).pathname;
        if (path === '/api/status') return jsonResponse({
          cardId: authority.cardId, bootId: authority.bootId, streamWindow: leases[0]?.windowId,
          streamScreen: leases[0]?.screen, studioStream: true,
          capabilities: { physicalFrameOrder: { version: 1 }, studioStreamPriority: 1 },
        });
        const body = JSON.parse(init.body);
        if (path === '/api/stream/lease') {
          leases.push(body);
          return jsonResponse({ leaseId: 'lease-' + leases.length, expiresInMs: 6000, nextSequence: 1 });
        }
        if (path === '/api/stream/stop') stops.push(body);
        if (path === '/api/stream/frame') {
          frames.push(body.leaseId);
          if (now && body.leaseId === 'lease-1') return Response.json({ error: 'stream lease binding changed' }, { status: 409 });
        }
        return jsonResponse({ ok: true, expiresInMs: 6000, nextSequence: body.sequence + 1 });
      },
    });
    const send = () => transport.sendFrame(['abcdef'], undefined, { physicalOrder: true });
    await send();
    now += gap;
    await assert.rejects(send(), { reason: 'preview-unverified' }, String(gap));
    await transport.sendCancel(true);
    assert.deepEqual(frames, ['lease-1', 'lease-1']);
    assert.equal(leases.length, 1);
    assert.equal(stops.length, 0);
  }
});

test('a 409 on a card that names another window is reported, not answered with a fresh lease', async () => {
  const calls = [];
  let statusReads = 0;
  const authority = priorityAuthority();
  const transport = createHttpFrameTransport(authority.host, {
    authority, nowImpl: () => 1000,
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path === '/api/status') {
        statusReads += 1;
        return jsonResponse({ cardId: 'lw-card-a', bootId: 'boot-2', streamWindow: statusReads > 1 ? 'other-device' : '', capabilities: { physicalFrameOrder: { version: 1 }, studioStreamPriority: 1 } });
      }
      if (path === '/api/stream/lease') return jsonResponse({ ok: true, leaseId: 'lease-1', expiresInMs: 4000, nextSequence: 1 });
      if (path === '/api/stream/frame' && calls.filter(c => c === '/api/stream/frame').length > 1) {
        return { ok: false, status: 409, json: async () => ({ error: 'stream lease binding changed' }) };
      }
      return jsonResponse({ ok: true, nextSequence: 2 });
    },
  });
  await transport.sendFrame(['FF0000'], 0, { physicalOrder: true });
  const error = await transport.sendFrame(['00FF00'], 0, { physicalOrder: true }).catch(e => e);
  assert.equal(error.cardNamesOtherWindow, true);
  assert.equal(calls.filter(path => path === '/api/stream/lease').length, 1, 'no second lease was taken');
});
