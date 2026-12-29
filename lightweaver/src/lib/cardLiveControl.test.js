import assert from 'node:assert/strict';
import test from 'node:test';
import { CUSTOMER_CONTROL_WIRE_FIELDS } from './cardCustomerControlContract.js';
import { isUncertainCardWriteFailure } from './cardTransientFailure.js';
import { activateCardTransport, CARD_TRANSPORTS, revokeActiveCardTransportAuthority } from './cardTransport.js';
import { getCardLinkState, getSharedCardLink, reportDirectCardStatus } from './cardLink.js';
import { requestCardControl, selectCardController } from './cardController.js';
import { captureCardOwnLook } from './patternPreviewRelease.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';

import { buildLivePreviewControlPayload, postPlaylistControlToCard, pushLivePreviewToCard, pushSectionPreviewToCard, readBackLivePreview, readRestartedPreview, readCardZonesFromCard, readCardPatternsFromCard, recoverCardLights, zoneConfirmsLivePreviewIntent } from './cardLiveControl.js';

test('a stuck control reply releases the preview queue for the next choice', async () => {
  const sent = [];
  const authority = {
    cardId: 'lw-slow',
    async request(path, { signal, body }) {
      sent.push(body.patternId);
      if (sent.length === 1) {
        await new Promise((resolve, reject) => {
          const fallback = setTimeout(resolve, 500);
          signal?.addEventListener('abort', () => { clearTimeout(fallback); reject(signal.reason); }, { once: true });
        });
      }
      return { ok: true, cardId: this.cardId, appliedPatternId: body.patternId };
    },
  };
  const options = { host: '192.168.50.77', authority, autoDiscover: false, timeoutMs: 35 };
  const stalled = pushLivePreviewToCard({ patternId: 'aurora' }, options);
  const next = pushLivePreviewToCard({ patternId: 'plasma' }, options);
  await assert.rejects(stalled, { reason: 'timeout' });
  assert.equal((await next).appliedPatternId, 'plasma');
  assert.deepEqual(sent, ['aurora', 'plasma']);
});

test('after silence read the pinned card before sending, and never write on a missing or stale read', async () => {
  const sent = buildLivePreviewControlPayload({ patternId: 'plasma' });
  const matching = Object.fromEntries(CUSTOMER_CONTROL_WIRE_FIELDS.map(f => [f.control, sent[f.wire]]));
  for (const scenario of ['applied', 'not-applied', 'silent', 'missing', 'partial', 'superseded']) {
    const paths = [];
    let current = true;
    const authority = {
      cardId: 'lw-pinned',
      async request(path, { body }) {
        paths.push(path);
        if (path === '/api/zones') {
          if (scenario === 'silent') throw new TypeError('offline');
          if (scenario === 'missing') return { zones: [] };
          if (scenario === 'superseded') current = false;
          if (scenario === 'partial') return { zones: [{ patternId: 'plasma' }] };
          return { zones: [scenario === 'applied' ? matching : { ...matching, patternId: 'fire' }] };
        }
        return { ok: true, cardId: this.cardId, appliedPatternId: body.patternId };
      },
    };
    const result = pushLivePreviewToCard({ patternId: 'plasma' }, {
      authority, host: '192.168.50.77', pinTransport: true, autoDiscover: false,
      verifyBeforeResend: true, expectedCardId: authority.cardId, previewStillCurrent: () => current,
    });
    if (scenario === 'applied') assert.equal((await result).readBack, true);
    else if (scenario === 'not-applied') assert.equal((await result).appliedPatternId, 'plasma');
    else await assert.rejects(result, { reason: scenario === 'superseded' ? 'superseded' : 'preview-read-unavailable' });
    assert.deepEqual(paths, scenario === 'not-applied' ? ['/api/zones', '/api/control'] : ['/api/zones']);
  }
});

function restartVerification(read, { transport = CARD_TRANSPORTS.DIRECT, afterReboot = false, section = false } = {}) {
  const look = { patternId: 'plasma', syncZones: !section, ...(section && { zone: 'left' }) };
  const payload = buildLivePreviewControlPayload(look);
  const zone = Object.fromEntries(CUSTOMER_CONTROL_WIRE_FIELDS.map(f => [f.control, payload[f.wire]]));
  const paths = [];
  const controller = new AbortController();
  const authority = {
    connected: true, transport, host: '192.168.50.77', cardId: 'lw-pinned', bootId: 'boot-2',
    readiness: { cardId: 'lw-pinned', bootId: 'boot-2', projectId: 'tree', projectRevision: 8, projectFingerprint: 'leaves' },
    async request(path, { signal, body, method = 'GET' }) {
      paths.push(path);
      if (afterReboot) {
        assert.equal(method, 'GET');
        assert.equal(body, undefined);
      }
      if (path === '/api/control') return { ok: true, cardId: this.cardId, appliedPatternId: body.patternId };
      return read({ attempt: paths.length, signal, controller, authority, zone });
    },
  };
  const verify = afterReboot ? readRestartedPreview : pushLivePreviewToCard;
  const result = verify(look, {
    ...(section && { expectedZoneRanges: [{ start: 0, count: 10 }] }),
    ...(afterReboot && { plan: { ...authority.readiness, host: authority.host, bootId: 'boot-1', previousReading: { currentPatternId: 'fire' } },
      expectedBootId: authority.bootId, priorPatternId: 'aurora' }),
    authority, host: authority.host, expectedCardId: authority.cardId,
    signal: controller.signal, previewReadMs: 40, latestOnly: false,
    pinTransport: true, autoDiscover: false, verifyBeforeResend: true, previewStillCurrent: () => !controller.signal.aborted,
  });
  return { result, paths };
}

test('new boot confirms a delayed first tap by reading only, even when the first GET still shows Aurora', async () => {
  const { result, paths } = restartVerification(({ attempt, zone }) => ({
    syncZones: true, zones: [attempt === 1 ? { ...zone, patternId: 'aurora' } : zone],
  }), { afterReboot: true });
  assert.equal((await result)?.appliedPatternId, 'plasma');
  assert.deepEqual(paths, ['/api/zones', '/api/zones']);
});

test('new boot cannot acknowledge a missing, stale, disputed or partial result or repeat a command', async () => {
  for (const reply of [
    ({ zone }) => ({ zones: [{ ...zone, patternId: 'fire' }] }),
    ({ zone }) => ({ zones: [zone], controller: { active: true } }),
    ({ zone }) => ({ zones: [zone], controller: { busy: true } }),
    ({ zone }) => ({ zones: [zone], streaming: true }),
    ({ zone }) => ({ zones: [zone], bootId: 'boot-3' }),
    ({ zone }) => ({ zones: [zone], cardId: 'lw-other' }),
    ({ zone }) => ({ zones: [zone], projectRevision: 9 }),
    ({ zone }) => ({ zones: [zone], syncZones: false }),
    ({ zone }) => ({ zones: [zone, { ...zone, patternId: 'aurora' }] }),
    ({ zone }) => ({ zones: [{ ...zone, speed: zone.speed + 0.1 }] }),
    ({ zone, authority }) => { authority.readiness.projectId = 'other'; return { zones: [zone] }; },
    ({ zone, authority }) => { authority.revoked = true; return { zones: [zone] }; },
    ({ zone, controller }) => { controller.abort(); return { zones: [zone] }; },
  ]) {
    const { result, paths } = restartVerification(reply, { afterReboot: true });
    await assert.rejects(result, error => ['superseded', 'preview-read-unavailable'].includes(error.reason));
    assert.deepEqual(paths, ['/api/zones']);
  }
});

test('new boot refuses a changed section or different route and never falls back to all', async () => {
  const changed = restartVerification(({ zone }) => ({
    syncZones: false, zones: [{ ...zone, id: 'left', ranges: [{ start: 1, count: 10 }] }],
  }), { afterReboot: true, section: true });
  await assert.rejects(changed.result, { reason: 'preview-read-unavailable' });
  assert.deepEqual(changed.paths, ['/api/zones']);
  const bridge = restartVerification(() => assert.fail('unexpected read'), { afterReboot: true, transport: CARD_TRANSPORTS.BRIDGE });
  await assert.rejects(bridge.result, { reason: 'superseded' });
  assert.deepEqual(bridge.paths, []);
});

test('new boot ends a bounded check on the unchanged old look without confirming or replaying', async () => {
  const { result, paths } = restartVerification(({ zone }) => ({
    zones: [{ ...zone, patternId: 'aurora' }],
  }), { afterReboot: true });
  assert.equal(await result, null);
  assert.deepEqual(paths, ['/api/zones', '/api/zones', '/api/zones']);
});

test('new boot stops checking before a late second read when the choice is cancelled', async () => {
  const { result, paths } = restartVerification(({ zone, controller }) => {
    setTimeout(() => controller.abort(), 10);
    return { zones: [{ ...zone, patternId: 'aurora' }] };
  }, { afterReboot: true });
  await assert.rejects(result, { reason: 'superseded' });
  assert.deepEqual(paths, ['/api/zones']);
});

for (const failure of ['network', 'timeout', 'both reads lost']) {
  test('restart verification retries only the dropped zone GET once: ' + failure, async () => {
    const { result, paths } = restartVerification(async ({ attempt, signal, zone }) => {
      if (attempt === 2 && failure !== 'both reads lost') return { zones: [zone] };
      if (failure === 'timeout') await new Promise((_, reject) => {
        const limit = setTimeout(() => reject(new Error('No read deadline')), 800);
        signal.addEventListener('abort', () => { clearTimeout(limit); reject(signal.reason); }, { once: true });
      });
      throw new TypeError('Failed to fetch');
    });
    if (failure === 'both reads lost') await assert.rejects(result, { reason: 'preview-read-unavailable' });
    else assert.equal((await result).readBack, true);
    assert.deepEqual(paths, ['/api/zones', '/api/zones']);
  });
}

test('restart verification never retries a refusal, invalid data or another route', async () => {
  for (const error of [
    Object.assign(new TypeError('Forbidden'), { status: 403 }),
    Object.assign(new TypeError('Revoked'), { reason: 'transport-revoked' }),
    Object.assign(new TypeError('Rejected'), { delivery: 'rejected' }),
    new SyntaxError('Malformed JSON'), new DOMException('Cancelled', 'AbortError'),
  ]) {
    const { result, paths } = restartVerification(() => { throw error; });
    await assert.rejects(result, { reason: 'preview-read-unavailable' });
    assert.deepEqual(paths, ['/api/zones']);
  }
  const { result, paths } = restartVerification(() => { throw new TypeError('Failed to fetch'); }, { transport: CARD_TRANSPORTS.BRIDGE });
  await assert.rejects(result, { reason: 'preview-read-unavailable' });
  assert.deepEqual(paths, ['/api/zones']);
});

test('restart verification never resends on partial or contradictory evidence', async () => {
  for (const reply of [
    zone => ({ zones: [zone], ok: false }),
    zone => ({ zones: [zone], cardId: 'lw-other' }),
    zone => ({ zones: [zone], bootId: 'boot-3' }),
    zone => ({ zones: [zone], projectId: 'mandala' }),
    zone => ({ zones: [zone], projectRevision: 9 }),
    zone => ({ zones: [zone], projectFingerprint: 'petals' }),
    zone => ({ zones: [zone], blackout: true }),
    zone => ({ zones: [zone], card: { id: 'lw-other' } }),
    zone => ({ zones: [zone], syncZones: false }),
    zone => ({ zones: [zone], appliedPatternId: 'fire' }),
    zone => ({ zones: [{ ...zone, brightness: 'invalid' }] }),
    zone => ({ zones: [{ ...zone, brightness: zone.brightness + 0.1 }] }),
    zone => ({ zones: [{ ...zone, patternId: 'fire', speed: null }] }),
    zone => ({ zones: [zone, { ...zone, patternId: 'fire' }] }),
  ]) {
    const { result, paths } = restartVerification(({ zone }) => reply(zone));
    await assert.rejects(result, { reason: 'preview-read-unavailable' });
    assert.deepEqual(paths, ['/api/zones']);
  }
});

test('restart verification distinguishes a different complete look from incomplete evidence on the second read', async () => {
  for (const complete of [false, true]) {
    const { result, paths } = restartVerification(({ attempt, zone }) => {
      if (attempt === 1) throw new TypeError('Failed to fetch');
      return { zones: [complete ? { ...zone, patternId: 'fire' } : { patternId: 'plasma' }] };
    });
    if (complete) assert.equal((await result).appliedPatternId, 'plasma');
    else await assert.rejects(result, { reason: 'preview-read-unavailable' });
    assert.deepEqual(paths, ['/api/zones', '/api/zones', ...(complete ? ['/api/control'] : [])]);
  }
});

test('restart verification checks cancellation in the pause before the second read', async () => {
  const { result, paths } = restartVerification(({ controller }) => {
    setTimeout(() => controller.abort(), 10);
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(result, { reason: 'superseded' });
  assert.deepEqual(paths, ['/api/zones']);
});

test('restart verification stops at a changed boot, authority, project, target or newer choice', async () => {
  for (const change of [
    ({ authority }) => { authority.revoked = true; },
    ({ authority }) => { authority.bootId = 'boot-3'; },
    ({ authority }) => { authority.cardId = 'lw-other'; },
    ({ authority }) => { authority.host = '192.168.50.88'; },
    ({ authority }) => { authority.readiness.projectRevision++; },
    ({ controller }) => controller.abort(),
  ]) {
    for (const at of [1, 2]) {
      const { result, paths } = restartVerification(input => {
        if (input.attempt === at) change(input);
        if (input.attempt === 1) throw new TypeError('Failed to fetch');
        return { zones: [input.zone] };
      });
      await assert.rejects(result, { reason: 'superseded' });
      assert.deepEqual(paths, Array(at).fill('/api/zones'));
    }
  }
});

test('a pinned preview with a lost reply can be verified once on that same connection', async () => {
  for (const applied of [true, false]) {
    const paths = [];
    let zone;
    const authority = {
      cardId: 'lw-pinned',
      async request(path, { body }) {
        paths.push(path);
        if (path === '/api/zones') return { zones: [zone] };
        zone = Object.fromEntries(CUSTOMER_CONTROL_WIRE_FIELDS.map(f => [f.control, body[f.wire]]));
        if (!applied) zone.patternId = 'fire';
        throw new DOMException('Reply dropped', 'TimeoutError');
      },
    };
    const result = pushLivePreviewToCard({ patternId: 'aurora' }, {
      host: '192.168.50.77', pinTransport: true, authority, autoDiscover: false,
    });
    if (applied) assert.equal((await result).readBack, true);
    else await assert.rejects(result, { reason: 'timeout' });
    assert.deepEqual(paths, ['/api/control', '/api/zones']);
  }
});

function installedPatternRequest(reply, { lost = false, options = {} } = {}) {
  const paths = [];
  const authority = {
    cardId: 'lw-installed',
    bootId: 'boot-1',
    async request(path) {
      paths.push(path);
      if (lost && path === '/api/control') throw new DOMException('Reply dropped', 'TimeoutError');
      return reply;
    },
  };
  const result = pushLivePreviewToCard({ patternId: 'fire' }, {
    host: '192.168.50.77', authority, latestOnly: false, autoDiscover: false, pinTransport: lost,
    expectedCardId: authority.cardId, expectedBootId: 'boot-1',
    exactCardPatternId: 'fire', installedControlPatch: true, expectedControlPatch: { patternId: 'fire' },
    reacquireTransportImpl: async () => { paths.push('reacquire'); return null; },
    ...options,
  });
  return { result, paths };
}

const installedPatternReply = { ok: true, cardId: 'lw-installed', appliedPatternId: 'fire' };
for (const [name, conflict, reason] of [
  ['a held preview', { streamKept: true }, 'physical-output-unconfirmed'],
  ['no affected outputs', { affectedOutputCount: 0 }, 'physical-output-unconfirmed'],
  ['an inconsistent output list', { affectedOutputCount: 1, affectedOutputs: [] }, 'physical-output-unconfirmed'],
  ['blackout', { blackout: true }, 'physical-output-unconfirmed'],
  ['a different boot', { bootId: 'boot-2' }, 'preview-mismatch'],
  ['a different nested boot', { card: { id: 'lw-installed', bootId: 'boot-2' } }, 'preview-mismatch'],
  ['a conflicting nested card', { card: { id: 'lw-other' } }, 'wrong-card'],
  ['a conflicting requested pattern', { patternId: 'aurora' }, 'preview-mismatch'],
  ['a conflicting confirmed look', { confirmedLook: { patternId: 'aurora' } }, 'preview-mismatch'],
]) {
  test(`installed pattern rejects ${name} without a retry`, async () => {
    const { result, paths } = installedPatternRequest({ ...installedPatternReply, ...conflict });
    await assert.rejects(result, { reason });
    assert.deepEqual(paths, ['/api/control']);
  });
  test(`installed pattern lost reply cannot be proved by a read with ${name}`, async () => {
    const { result, paths } = installedPatternRequest({ zones: [{ patternId: 'fire' }], ...conflict }, { lost: true });
    await assert.rejects(result);
    assert.deepEqual(paths, ['/api/control', '/api/zones']);
  });
}

test('installed pattern read checks the zone blackout and the replying card', async () => {
  for (const reply of [
    { ok: false, zones: [{ patternId: 'fire' }] },
    { cardId: 'lw-other', zones: [{ patternId: 'fire' }] },
    { zones: [{ patternId: 'fire' }, { patternId: 'fire', blackout: true }] },
    { appliedPatternId: 'aurora', zones: [{ patternId: 'fire' }] },
  ]) {
    const { result, paths } = installedPatternRequest(reply, { lost: true });
    await assert.rejects(result);
    assert.deepEqual(paths, ['/api/control', '/api/zones']);
  }
});

test('installed pattern checks both command revision echoes', async () => {
  const { result, paths } = installedPatternRequest(
    { ...installedPatternReply, revision: 7, confirmedRevision: 6 }, { options: { revision: 7 } },
  );
  await assert.rejects(result, { reason: 'preview-mismatch' });
  assert.deepEqual(paths, ['/api/control']);
});

test('installed pattern accepts consistent replies and older replies without optional fields', async () => {
  for (const reply of [
    installedPatternReply,
    { ...installedPatternReply, bootId: 'boot-1', affectedOutputCount: 1, patternId: 'fire',
      blackout: false, confirmedLook: { patternId: 'fire' } },
  ]) {
    const { result, paths } = installedPatternRequest(reply);
    assert.equal((await result).appliedPatternId, 'fire');
    assert.deepEqual(paths, ['/api/control']);
  }
  const { result, paths } = installedPatternRequest({ zones: [{ patternId: 'fire' }] }, { lost: true });
  assert.equal((await result).readBack, true);
  assert.deepEqual(paths, ['/api/control', '/api/zones']);
});

test('installed pattern checks leave brightness-only patches and raw previews alone', async () => {
  for (const options of [
    { expectedControlPatch: { brightness: 0.3 } },
    { installedControlPatch: false },
  ]) {
    const { result } = installedPatternRequest({
      ...installedPatternReply, brightness: 0.3, blackout: true, streamKept: true, affectedOutputCount: 0,
    }, { options });
    assert.equal((await result).ok, true);
  }
});

test('HTTPS installed pattern lost on an established direct connection permits one read, never a replay', async () => {
  const previousWindow = globalThis.window;
  globalThis.window = httpsBrowserWithIdentity();
  try {
    for (const scenario of ['confirmed', 'unreadable', 'rejected', 'not-sent', 'blocked', 'bridge', 'raw']) {
      const paths = [];
      const authority = {
        cardId: 'lw-installed', bootId: 'boot-1', transport: scenario === 'bridge' ? CARD_TRANSPORTS.BRIDGE : CARD_TRANSPORTS.DIRECT,
        async request(path) {
          paths.push(path);
          if (path === '/api/zones') return scenario === 'unreadable' ? {} : { zones: [{ patternId: 'fire' }] };
          if (scenario === 'rejected') throw Object.assign(new TypeError('Rejected'), { status: 403 });
          if (scenario === 'not-sent') throw Object.assign(new TypeError('Blocked'), { requestSent: false });
          if (scenario === 'blocked') throw Object.assign(new TypeError('Blocked'), { delivery: 'not-sent' });
          throw new TypeError('Failed to fetch');
        },
      };
      const options = {
        host: '192.168.50.77', authority, latestOnly: false, autoDiscover: false,
        expectedCardId: authority.cardId, expectedBootId: authority.bootId,
        exactCardPatternId: 'fire', installedControlPatch: scenario !== 'raw', expectedControlPatch: { patternId: 'fire' },
      };
      const look = { patternId: 'fire' };
      const error = await pushLivePreviewToCard(look, options).catch(error => error);
      const uncertain = ['confirmed', 'unreadable'].includes(scenario);
      assert.equal(isUncertainCardWriteFailure(error), uncertain, scenario + ' ' + error.message);
      if (uncertain) {
        const read = await readBackLivePreview(look, options);
        assert.equal(read?.appliedPatternId, scenario === 'confirmed' ? 'fire' : undefined);
      }
      assert.deepEqual(paths, uncertain ? ['/api/control', '/api/zones'] : ['/api/control']);
    }
  } finally {
    globalThis.window = previousWindow;
  }
});

test('installed pattern readback stays on the same card, boot and choice without rediscovery', async () => {
  for (const scenario of ['card', 'boot', 'lost', 'revoked', 'superseded']) {
    const paths = [];
    let current = true;
    const authority = {
      cardId: scenario === 'card' ? 'lw-other' : 'lw-installed',
      bootId: scenario === 'boot' ? 'boot-2' : 'boot-1',
      revoked: scenario === 'revoked',
      async request(path) {
        paths.push(path);
        current = false;
        return { zones: [{ patternId: 'fire' }] };
      },
    };
    const read = await readBackLivePreview({ patternId: 'fire' }, {
      host: '192.168.50.77', authority: scenario === 'lost' ? null : authority,
      connectTransportImpl: async () => { paths.push('rediscovery'); throw new Error('No reacquire'); },
      expectedCardId: 'lw-installed', expectedBootId: 'boot-1', previewStillCurrent: () => current,
      exactCardPatternId: 'fire', installedControlPatch: true, expectedControlPatch: { patternId: 'fire' },
    });
    assert.equal(read, null, scenario);
    assert.deepEqual(paths, scenario === 'superseded' ? ['/api/zones'] : [], scenario);
  }
});

test('a verified card refusal keeps its status and never triggers a search or another write', async () => {
  const previousFetch = globalThis.fetch;
  let scans = 0;
  let posts = 0;
  globalThis.fetch = async () => { scans++; throw new Error('unexpected search'); };
  const authority = {
    cardId: 'lw-responded',
    async request() {
      posts++;
      throw Object.assign(new Error('Unknown pattern'), { reason: 'http', status: 422 });
    },
  };
  try {
    await assert.rejects(() => pushLivePreviewToCard({ patternId: 'plasma' }, {
      host: '192.168.50.77', authority,
    }), { reason: 'http', status: 422 });
    assert.equal(scans, 0);
    assert.equal(posts, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('a pending preview that expires during the section check sends no control command', async () => {
  const paths = [];
  const ranges = [{ start: 12, count: 16 }];
  let current = true;
  const authority = {
    cardId: 'lw-after-save',
    async request(path) {
      paths.push(path);
      current = false;
      return { ok: true, zones: [{ id: 'left', ranges }] };
    },
  };
  await assert.rejects(() => pushLivePreviewToCard({ patternId: 'plasma', zone: 'left' }, {
    host: '192.168.50.77', expectedCardId: authority.cardId, authority, pinTransport: true,
    expectedZoneRanges: ranges, autoDiscover: false, previewStillCurrent: () => current,
  }), { reason: 'superseded' });
  assert.deepEqual(paths, ['/api/zones']);
});

test('HTTPS section controls honor explicit direct transport and reject a different paired card', async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const values = new Map([['lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-direct-sections' })]]);
  globalThis.window = {
    location: { protocol: 'https:', search: '' },
    localStorage: { getItem: key => values.get(key) ?? null },
    addEventListener() {},
  };
  const writes = [];
  let actualCardId = 'lw-direct-sections';
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    const body = options.body ? JSON.parse(options.body) : {};
    if (options.method === 'POST') writes.push(body);
    const response = path === '/api/zones' ? { zones: [{ id: 'left' }, { id: 'right' }] }
      : path === '/api/control' ? { ok: true, cardId: actualCardId, appliedPatternId: body.patternId }
      : { cardId: actualCardId, firmwareVersion: '1.0.0', buildId: 'build-test' };
    return { ok: true, json: async () => response, text: async () => JSON.stringify(response) };
  };
  const options = { host: '192.168.50.78', transport: 'direct', latestOnly: false, autoDiscover: false };
  const targets = [{ kind: 'section', zoneId: 'left', look: { patternId: 'aurora' } }];
  try {
    assert.equal((await readCardZonesFromCard(options)).zones.length, 2);
    assert.equal((await pushSectionPreviewToCard(targets, options)).zonesPreviewed, 1);
    assert.equal(writes.length, 1);
    actualCardId = 'lw-different-card';
    await assert.rejects(() => pushSectionPreviewToCard(targets, options), { reason: 'wrong-card' });
    values.clear();
    await assert.rejects(() => pushSectionPreviewToCard(targets, options), { reason: 'identity-missing' });
    assert.equal(writes.length, 1, 'wrong-card and unpaired reads never send a command');
  } finally {
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});

test('HTTPS section patterns use the established card authority without an auxiliary bridge', async () => {
  const previousWindow = globalThis.window;
  globalThis.window = {
    location: { protocol: 'https:', search: '' },
    localStorage: { getItem: () => null },
    addEventListener() {},
  };
  const calls = [];
  const authority = {
    cardId: 'lw-section-direct',
    async request(path, options) {
      calls.push({ path, options });
      if (path === '/api/zones') return { ok: true, zones: [{ id: 'left' }, { id: 'right' }] };
      return { ok: true, cardId: this.cardId, appliedPatternId: options.body.patternId };
    },
  };
  try {
    const result = await pushSectionPreviewToCard([
      { kind: 'section', zoneId: 'left', look: { patternId: 'aurora' } },
      { kind: 'section', zoneId: 'right', look: { patternId: 'plasma' } },
    ], { host: '192.168.50.77', authority, expectedCardId: authority.cardId, latestOnly: false });
    assert.equal(result.zonesPreviewed, 2);
    assert.deepEqual(calls.map(call => call.path), ['/api/zones', '/api/control', '/api/control']);
    assert.deepEqual(calls.slice(1).map(call => [call.options.body.zone, call.options.body.patternId]), [
      ['left', 'aurora'], ['right', 'plasma'],
    ]);
  } finally {
    globalThis.window = previousWindow;
  }
});

// zoneConfirmsLivePreviewIntent is the pure comparison readBackLivePreview
// leans on to decide whether a card's own `/api/zones` report already shows a
// live-preview write that lost its acknowledgement. It is exercised here
// without a network or a simulated card so the field-by-field contract (wire
// name in, control name out, numeric tolerance, exact booleans) is provable
// on its own.

test('zoneConfirmsLivePreviewIntent: true when every present field matches within tolerance', () => {
  const controlPayload = { brightness: 0.42, speed: 1.3, hue: 88, saturation: 210 };
  const zone = {
    id: 'zone-all', patternId: 'aurora',
    brightness: 0.42, speed: 1.3, customHue: 88, customSaturation: 210,
    hueShift: 0, customBreathe: false,
  };
  assert.equal(zoneConfirmsLivePreviewIntent(controlPayload, zone), true);
});

test('zoneConfirmsLivePreviewIntent: only checks fields actually present in the payload', () => {
  const controlPayload = { brightness: 0.5 };
  const zone = { brightness: 0.5, speed: 999, customHue: 1, customSaturation: 1 };
  assert.equal(zoneConfirmsLivePreviewIntent(controlPayload, zone), true);
});

test('zoneConfirmsLivePreviewIntent: numeric fields tolerate a small amount of drift, not a large one', () => {
  const zone = { brightness: 0.50 };
  assert.equal(zoneConfirmsLivePreviewIntent({ brightness: 0.505 }, zone), true, 'well within 0.01 is still a match');
  assert.equal(zoneConfirmsLivePreviewIntent({ brightness: 0.55 }, zone), false, 'well beyond 0.01 is not a match');
});

test('zoneConfirmsLivePreviewIntent: boolean fields must match exactly, not by truthiness', () => {
  const zone = { customBreathe: false };
  assert.equal(zoneConfirmsLivePreviewIntent({ breathe: true }, zone), false);
  assert.equal(zoneConfirmsLivePreviewIntent({ breathe: false }, zone), true);
});

// ── postPlaylistControlToCard: the timed-playlist transport verb ─────────
// Reuses the same /api/control endpoint and transport-authority gate every
// other live control already goes through — this only proves the verb it
// posts and that it refuses anything outside the four the card understands.

test('postPlaylistControlToCard posts { playlist: <verb> } to /api/control through the active transport authority', async () => {
  const calls = [];
  const authority = {
    async request(path, opts) {
      calls.push({ path, opts });
      return { ok: true, playlist: { configured: true, playing: true, entryIndex: 0, entryCount: 2, patternId: 'plasma', remainingSeconds: 20 } };
    },
  };
  for (const verb of ['play', 'pause', 'next', 'previous']) {
    calls.length = 0;
    const response = await postPlaylistControlToCard(verb, { authority });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/api/control');
    assert.equal(calls[0].opts.method, 'POST');
    assert.deepEqual(calls[0].opts.body, { playlist: verb });
    assert.equal(response.ok, true);
  }
});

test('postPlaylistControlToCard refuses a verb the card contract does not define', async () => {
  await assert.rejects(
    () => postPlaylistControlToCard('rewind', { authority: { request: async () => ({ ok: true }) } }),
    error => error?.reason === 'invalid-playlist-verb',
  );
});

test('zoneConfirmsLivePreviewIntent: false when a targeted field is missing or non-numeric on the zone', () => {
  assert.equal(zoneConfirmsLivePreviewIntent({ brightness: 0.5 }, { brightness: undefined }), false);
  assert.equal(zoneConfirmsLivePreviewIntent({ brightness: 0.5 }, { brightness: 'bright' }), false);
});

test('zoneConfirmsLivePreviewIntent: patternId compares by the same wire/control name (the runtime id)', () => {
  assert.equal(zoneConfirmsLivePreviewIntent({ patternId: 'fire-2' }, { patternId: 'fire-2' }), true);
  assert.equal(zoneConfirmsLivePreviewIntent({ patternId: 'fire-2' }, { patternId: 'aurora' }), false);
});

test('zoneConfirmsLivePreviewIntent: false without a usable payload or zone', () => {
  assert.equal(zoneConfirmsLivePreviewIntent(null, { brightness: 0.5 }), false);
  assert.equal(zoneConfirmsLivePreviewIntent({ brightness: 0.5 }, null), false);
});

test('zoneConfirmsLivePreviewIntent: an empty payload confirms trivially (nothing was asked)', () => {
  assert.equal(zoneConfirmsLivePreviewIntent({}, { brightness: 0.1 }), true);
});

// F29 — recoverCardLights({ restartCard: true }) redelivers the recovery
// command after the card reboots. That post-restart redeliver used to budget
// each attempt (both the identity guard and the fetch itself) at
// Math.min(options.timeoutMs || 3000, 1200) instead of the same 3000ms budget
// used everywhere else in the recovery path. A card that answers ok but slow
// (here: 1500ms, comfortably inside the real 3000ms budget) looked like a
// timeout under the stale 1200ms cap, so the retry loop resent a command the
// card had already accepted — a real duplicate physical write. This harness
// simulates the card over a mocked global fetch: the pre-restart send
// resolves immediately, the reboot resolves immediately, and the wiring
// -status probe is unsupported (as on real legacy firmware) so it falls
// through the try/catch untouched. Only the first post-restart recover-lights
// POST is slow; if the retry loop honours the full budget it never needs a
// second one.
function abortAwareDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (!signal) return;
    if (signal.aborted) {
      clearTimeout(timer);
      reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
      return;
    }
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
    }, { once: true });
  });
}

function jsonResponse(body) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}

function recoverLightsOkBody() {
  return {
    ok: true,
    accepted: true,
    diagnostics: { rendered: true, frameSubmitted: true, nonBlackPixels: 5, brightnessByte: 120 },
  };
}

async function runSimulatedRestartRecovery({ slowPostRestartDelayMs = 1500 } = {}) {
  const originalFetch = globalThis.fetch;
  let totalRecoverLightsCalls = 0;
  let postRestartRecoverLightsCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith('/api/wiring/status')) {
      // Real legacy firmware has no wiring-safety API; recoverCardLights
      // catches this and continues without a rollback.
      throw new Error('simulated legacy firmware: no wiring-safety API');
    }
    if (target.endsWith('/api/reboot')) return jsonResponse({ ok: true });
    if (target.endsWith('/api/recover-lights')) {
      totalRecoverLightsCalls += 1;
      if (totalRecoverLightsCalls > 1) {
        postRestartRecoverLightsCalls += 1;
        if (postRestartRecoverLightsCalls === 1) {
          await abortAwareDelay(slowPostRestartDelayMs, init.signal);
        }
      }
      return jsonResponse(recoverLightsOkBody());
    }
    throw new Error(`unexpected fetch to ${target} in simulated restart recovery`);
  };
  try {
    const response = await recoverCardLights(
      { patternId: 'warm-white', brightness: 1 },
      {
        host: 'lightweaver.local',
        restartCard: true,
        timeoutMs: 3000,
        restartSettleMs: 5,
        restartRetryMs: 20,
        restartTimeoutMs: 5000,
        reclaimFrameStreams: async () => {},
      },
    );
    return { response, totalRecoverLightsCalls, postRestartRecoverLightsCalls };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('F29: a post-restart recovery that answers ok but slow is not resent', async () => {
  const { response, postRestartRecoverLightsCalls } = await runSimulatedRestartRecovery({ slowPostRestartDelayMs: 1500 });
  assert.equal(response.restarted, true);
  assert.equal(
    postRestartRecoverLightsCalls,
    1,
    'the post-restart redeliver phase must send exactly one /api/recover-lights POST when the card answers ok within the 3000ms budget',
  );
});

// ---------------------------------------------------------------------------
// W1-6: Recover lights takes the transport the caller has established. On an
// https Studio page whose browser allows the plain-http card fetch, the link
// is connected-direct; routing the recovery to a card-page bridge that was
// never opened failed with "Open the card page once…" against a card that
// was answering directly. With transport 'direct' every request — the
// identity guard, the wiring-safety read, the recovery itself — goes over
// fetch, and the bridge is never consulted.
// ---------------------------------------------------------------------------

function httpsBrowserWithIdentity() {
  const values = new Map([
    ['lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-b0fe81f61b44' })],
  ]);
  return {
    location: { protocol: 'https:' },
    localStorage: {
      getItem: name => values.get(name) ?? null,
      setItem: (name, value) => values.set(name, value),
      removeItem: name => values.delete(name),
    },
  };
}

test('recoverCardLights honours an explicit direct transport on an https page', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const urls = [];
  const answer = (body, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
  const fetchImpl = async url => {
    const path = new URL(String(url)).pathname;
    urls.push(path);
    if (path === '/api/firmware-info' || path === '/api/status') {
      return answer({ app: 'Lightweaver', cardId: 'lw-b0fe81f61b44', runtimePhase: 'ready', commandReady: true });
    }
    if (path === '/api/wiring-status') return answer({ error: 'not found' }, false, 404);
    if (path === '/api/recover-lights') {
      return answer({ ok: true, accepted: true, diagnostics: { rendered: true, frameSubmitted: true, nonBlackPixels: 41, brightnessByte: 90 } });
    }
    return answer({ error: `unexpected ${path}` }, false, 404);
  };
  globalThis.window = httpsBrowserWithIdentity();
  globalThis.fetch = fetchImpl;
  try {
    const response = await recoverCardLights(
      { patternId: 'warm-white', brightness: 0.35, syncZones: true },
      {
        host: '192.168.18.70',
        transport: 'direct',
        fetchImpl,
        autoDiscover: false,
        reclaimFrameStreams: async () => {},
      },
    );
    assert.equal(response.accepted, true);
    assert.ok(urls.includes('/api/recover-lights'), `recovery must be posted directly; saw ${urls.join(', ')}`);
  } finally {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

for (const transport of ['local-origin', 'direct-lna']) {
  test(`card reads retain explicit ${transport} authority acquisition`, async () => {
    const calls = [];
    const authority = {
      connected: true,
      async request(path) {
        if (path === '/api/zones') return { zones: [{ id: 'left' }] };
        return { currentId: 'warm-white', currentIndex: 0, patterns: [{ id: 'warm-white', label: 'Warm', mode: 'preset', zones: [], controls: {} }] };
      },
    };
    const options = {
      host: '192.168.50.219', expectedCardId: 'lw-transport-read', transport,
      connectTransportImpl: async input => { calls.push(input); return authority; },
    };
    assert.equal((await readCardZonesFromCard(options)).zones.length, 1);
    assert.equal((await readCardPatternsFromCard(options)).patterns.length, 1);
    assert.deepEqual(calls.map(call => call.transport), [transport, transport]);
    assert.ok(calls.every(call => call.expectedCardId === options.expectedCardId));
  });
}

test('restart observation during the fresh recovery read accepts only the same unclaimed boot', async t => {
  const host = '127.0.0.1';
  const { window, fetch } = globalThis;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  globalThis.window = httpsBrowserWithIdentity();
  t.after(() => {
    revokeActiveCardTransportAuthority();
    getSharedCardLink().destroy();
    resetCardWriteLeaseRegistryForTests();
    globalThis.window = window;
    globalThis.fetch = fetch;
  });
  async function check(scenario, cardId) {
    let status = { app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.1.29', streaming: false,
      buildId: 'b'.repeat(40), runtimePhase: 'ready', cardId, bootId: 'before', knownGoodProject: true,
      commandReady: true, outputReady: true, playbackReady: true, projectId: 'tree', projectHead: 'a'.repeat(64),
      projectRevision: 1, projectFingerprint: 'f'.repeat(16), capabilities: {} };
    globalThis.window.localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id: cardId, name: 'Bonsai', address: host, pickerSelectionId: cardId,
    }));
    const report = () => reportDirectCardStatus({ connected: true, host, card: { id: cardId }, status });
    const writes = [];
    const reads = [];
    let observed = false;
    const fetchImpl = async (url, init = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/zones' || path === '/api/patterns') {
        reads.push(path);
        return Response.json({ zones: [{ id: 'left' }], patterns: [], currentId: '', currentIndex: -1 });
      }
      if (path === '/api/wiring/status') return Response.json({ state: 'known-good' });
      if (path === '/api/status' && status.bootId === 'after' && !observed) {
        // CardTabsContext may run its layout effect after the link's two replies
        // have unblocked recovery, while the transport is still being probed.
        const link = getCardLinkState();
        assert.equal(link.validatedBootId, 'after');
        selectCardController(link);
        if (scenario === 'new-control') assert.equal((await requestCardControl(link, { screen: 'Patterns', editor: true })).ok, true);
        observed = true;
        if (scenario === 'idle-look') {
          // After the card reports commandReady again, the idle Patterns
          // screen samples the current sections while the probe is pending.
          await captureCardOwnLook({ host, transport: 'direct' });
        }
        if (scenario === 'idle-patterns') {
          await readCardPatternsFromCard({ host, expectedCardId: cardId, transport: 'direct' }).catch(() => {});
        }
        if (scenario === 'replaced') activateCardTransport({ connected: true, card: { id: cardId }, host, readiness: status },
          { fetchImpl, expectedCardId: cardId, acknowledge: false });
        if (scenario === 'revoked') revokeActiveCardTransportAuthority();
        if (scenario === 'wrong-card') return Response.json({ ...status, cardId: 'lw-a70000009999' });
        if (scenario === 'new-boot') return Response.json({ ...status, bootId: 'third' });
        if (scenario === 'other-project') return Response.json({ ...status, projectFingerprint: 'd'.repeat(16) });
      }
      if (init.method !== 'POST') return Response.json(status);
      writes.push([path, status.bootId]);
      if (path === '/api/reboot') {
        status = { ...status, bootId: 'after' };
        return Response.json({ ok: true });
      }
      if (scenario === 'lost-reply' && status.bootId === 'after') throw new TypeError('Failed to fetch');
      return Response.json({ ...recoverLightsOkBody(), cardId });
    };
    globalThis.fetch = fetchImpl;
    getSharedCardLink().dispatch({ type: 'user-disconnect', expectedCard: { id: cardId } });
    getSharedCardLink().dispatch({ type: 'user-reconnect' });
    report();
    selectCardController(getCardLinkState());
    const authority = activateCardTransport({ connected: true, card: { id: cardId }, host, readiness: status },
      { fetchImpl, expectedCardId: cardId, acknowledge: false });
    assert.equal(authority.connected, true);
    const backAt = now + 18000;
    const recovering = recoverCardLights({ patternId: 'warm-white' }, {
      host, transport: 'direct', restartCard: true, autoDiscover: false, reclaimFrameStreams: async () => {}, fetchImpl,
      setTimeoutImpl: (callback, ms) => setImmediate(() => {
        now += ms;
        if (now >= backAt) {
          report();
          if (scenario === 'early') selectCardController(getCardLinkState());
        }
        callback();
      }),
    });
    const denied = ['new-control', 'replaced', 'revoked', 'wrong-card', 'new-boot', 'other-project'].includes(scenario);
    if (denied) await assert.rejects(recovering, { reason: 'binding-changed' });
    else if (scenario === 'lost-reply') await assert.rejects(recovering);
    else assert.equal((await recovering).restarted, true);
    assert.equal(observed, true);
    assert.deepEqual(writes, [
      ['/api/recover-lights', 'before'], ['/api/reboot', 'before'],
      ...(denied ? [] : [['/api/recover-lights', 'after']]),
    ], scenario);
    assert.deepEqual(reads, [], 'no section or pattern read on a retiring boot');
    if (scenario === 'idle-look' || scenario === 'idle-patterns') {
      await readCardZonesFromCard({ host, transport: 'direct', expectedCardId: cardId });
      assert.deepEqual(reads, ['/api/zones'], 'ordinary reads resume immediately after recovery');
    }
    if (scenario === 'other-project') {
      assert.equal(authority.revoked, false);
      await assert.rejects(readCardZonesFromCard({ host, transport: 'direct' }), { reason: 'card-restarted' });
      assert.equal(authority.revoked, true, 'the temporary read hold ended on a refused probe too');
    }
  }
  await t.test('tab already observed the new boot', () => check('early', 'lw-a70000000001'));
  await t.test('tab observes the new boot during the probe', () => check('during', 'lw-a70000000002'));
  await t.test('an idle Patterns read during the probe leaves recovery intact', () => check('idle-look', 'lw-a70000000005'));
  await t.test('a pattern list read cannot retire the recovering authority either', () => check('idle-patterns', 'lw-a70000000006'));
  await t.test('another active transport is not inherited', () => check('replaced', 'lw-a70000000007'));
  await t.test('an explicit revocation is final', () => check('revoked', 'lw-a70000000008'));
  await t.test('the probe must still name the same card', () => check('wrong-card', 'lw-a70000000009'));
  await t.test('a third boot aborts the operation', () => check('new-boot', 'lw-a70000000010'));
  await t.test('a new project fingerprint aborts the operation', () => check('other-project', 'lw-a70000000011'));
  await t.test('a new editor claim still blocks delivery', () => check('new-control', 'lw-a70000000003'));
  await t.test('a lost reply is never replayed', () => check('lost-reply', 'lw-a70000000004'));
});
