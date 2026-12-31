import assert from 'node:assert/strict';
import test from 'node:test';
import { noteLooksRemovedByOwner } from './lookLossGuard.js';
import { webcrypto } from 'node:crypto';
import { isUncertainCardWriteFailure } from './cardTransientFailure.js';
import { stillHoldsDesign } from './keepOnPiece.js';
import { classifyCardDeploymentResume, orchestrateCardDeploymentStart } from './cardDeployment.js';
import {
  assertCardColorJourneySupport,
  assertCardKaleidoscopeSupport,
  cardConfigNeedsRebootFromInfo,
  cardConfigPinLayoutChangedFromInfo,
  cardConfigStructuralWiringChangedFromInfo,
  assignCardWiringIdentityForChange,
  assignExactCandidateWiringIdentity,
  CardPushError,
  pushConfigToCard,
  readCardFirmwareInfoEnvelope,
  readCardProjectEvidence,
  readCardStatusEnvelope,
  shouldDirectApplyLedCountChange,
} from './cardPushClient.js';

test('a count inherited from another project never permits dropping a protected card look', async t => {
  const session = globalThis.sessionStorage;
  globalThis.sessionStorage = { getItem: key => key === 'lw_looks_removed_by_owner_v1' ? '1' : null };
  t.after(() => { if (session === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = session; });
  const calls = [];
  const result = pushConfigToCard(runtimePackage, {
    transport: 'bridge', host: 'fixture.invalid', initialConfigAuthorityImpl: () => false,
    bridgeRequestImpl: async type => {
      calls.push(type);
      if (type === 'firmware-info') return {
        cardId: 'lw-aabbccddeeff', bootId: 'first', piece: runtimePackage.config.piece,
        projectRevision: 7, projectFingerprint: 'aa'.repeat(16), outputs: [{ pin: 16, pixels: 8 }],
      };
      if (type === 'patterns') return { patterns: [{ id: 'combo-unrelated', mode: 'combo' }] };
      if (type === 'config') return { ok: true, saved: true };
      throw new Error('unexpected request ' + type);
    },
  });
  await assert.rejects(result, error => error.reason === 'looks-would-drop' && error.delivery === 'not-sent');
  assert.deepEqual(calls, ['firmware-info', 'patterns']);
});

test('firmware-info envelope preserves live controls and color fields for count proof', async () => {
  const result = await readCardFirmwareInfoEnvelope({
    host: '192.168.18.70', transport: 'direct',
    fetchImpl: async (url, options) => {
      assert.match(String(url), /\/api\/firmware-info$/);
      assert.equal(options.cache, 'no-store');
      return response({ cardId: 'lw-a', bootId: 'boot-a', buildNumber: 2160,
        ledType: 'WS2812B', outputColor: { colorOrder: 'GRB' },
        controls: { encoder: { a: 4, b: 5 } } });
    },
  });
  assert.equal(result.controls.encoder.a, 4);
  assert.equal(result.outputColor.colorOrder, 'GRB');
});

const runtimePackage = {
  format: 'lightweaver-card-runtime-package',
  config: {
    version: 1,
    piece: { id: 'commissioned-piece', name: 'Commissioned Piece' },
    led: {
      pixels: 8,
      colorOrder: 'GRB',
      outputs: [{ id: 'main', pin: 16, pixels: 8 }],
    },
    looks: [],
  },
};

test('install preflight rejects an oversized project before writing and accepts the same project on bench firmware', async () => {
  const identity = { cardId: 'lw-test', buildId: 'build-test' };
  const outputs = [15, 16, 17, 18, 21].map((pin, index) => ({
    id: `out${index + 1}`, pin, pixels: index === 0 ? 600 : 20,
  }));
  const prepared = { ...identity, config: { led: { outputs } } };
  let writes = 0;
  const run = status => orchestrateCardDeploymentStart(prepared, {
    readFirmwareInfo: async () => identity,
    readStatus: async () => ({ ...identity, ...status }),
    readWiringStatus: async () => identity,
    config: async () => { writes += 1; return { ok: true }; },
  });
  await assert.rejects(() => run({}), { reason: 'card-output-capacity' });
  await assert.rejects(() => run({ limits: { outputs: 4 } }), /5 LED outputs.*up to 4/);
  await assert.rejects(() => run({ limits: { outputs: 8, pixels: 650 } }), {
    reason: 'card-pixel-capacity', message: 'This design uses 680 LEDs. The card supports up to 650.',
  });
  await assert.rejects(() => run({
    limits: { outputs: 8 },
    capabilities: { outputTopology: { version: 1, outputPins: [15, 16, 17, 18] } },
  }), { reason: 'card-output-pin' });
  assert.equal(writes, 0);
  const applied = await run({
    limits: { outputs: 8 },
    capabilities: { outputTopology: { version: 1, outputPins: outputs.map(output => output.pin) } },
  });
  assert.equal(applied.action, 'stage-new');
  assert.equal(writes, 1);
});

test('probation candidate reuses only its exact positive wiring identity on reload', async () => {
  const config = {
    projectRevision: 13, projectFingerprint: 'a'.repeat(64),
    led: { type: 'WS2812B', colorOrder: 'RGB', maxMilliamps: 1500, outputs: [
      { id: 'one', pin: 18, pixels: 28, segments: [{ id: 'run-first', count: 14, direction: 'forward' }, { id: 'run-middle', count: 14, direction: 'forward' }] },
      { id: 'two', pin: 21, pixels: 13, segments: [{ id: 'run-last', count: 13, direction: 'forward' }] },
    ] },
  };
  const identity = { cardId: 'lw-aabbccddeeff', buildId: 'build-123' };
  const digest = (await import('./productionWiringIdentity.js')).productionWiringDigest;
  const candidate = {
    app: 'Lightweaver', ...identity, state: 'testing', hasCandidate: true,
    activationId: 'candidate-probation', projectRevision: 13, projectFingerprint: 'a'.repeat(64),
    wiringRevision: 1, wiringDigest: await digest(config.led, webcrypto),
  };
  assert.equal(await assignExactCandidateWiringIdentity(config, candidate, identity, { cryptoImpl: webcrypto }), true);
  assert.equal(config.wiringRevision, 1);
  assert.equal(config.wiringDigest, candidate.wiringDigest);
  const prepared = { ...identity, config };
  assert.equal(classifyCardDeploymentResume(prepared, candidate), 'resume-physical-test');
  for (const drift of [{ buildId: 'other' }, { projectFingerprint: 'b'.repeat(64) }, { wiringDigest: 'f'.repeat(64) }]) {
    const changed = structuredClone(config);
    delete changed.wiringRevision; delete changed.wiringDigest;
    assert.equal(await assignExactCandidateWiringIdentity(changed, { ...candidate, ...drift }, identity, { cryptoImpl: webcrypto }), false);
    assert.equal(changed.wiringRevision, undefined);
    assert.equal(classifyCardDeploymentResume({ ...identity, config: changed }, { ...candidate, ...drift }), 'candidate-conflict');
  }
});

const colorJourneyRuntimePackage = {
  ...runtimePackage,
  config: {
    ...runtimePackage.config,
    looks: [{
      id: 'journey', label: 'Journey', mode: 'procedural', preset: 'aurora',
      nativeRecipe: {
        version: 1, kind: 'color-journey', id: 'slow-color-drift',
        journey: {
          version: 1,
          stops: [{ color: '#ff0000', holdMs: 0, fadeMs: 1000 }, { color: '#0000ff', holdMs: 0, fadeMs: 1000 }],
          easing: 'linear', loop: true, restart: 'restart', motionSpeedMs: 18000, depth: 0.25,
          phase16: '00000000000000000000000000000000',
        },
      },
    }],
  },
};

const kaleidoscopeRuntimePackage = {
  ...runtimePackage,
  config: {
    ...runtimePackage.config,
    zones: [{ id: 'frame', ranges: [{ start: 0, count: 8 }] }],
    kaleidoscopeMappings: [{
      id: 'frame', zoneId: 'frame', pixelCount: 8,
      pointCount: 4, startLed: 0, offsets: [0, 0, 0, 0],
      spans: [{ start: 0, count: 8, sourceStart: 0, sourceStep: 1 }],
    }],
  },
};

function browserWithIdentity(protocol = 'http:') {
  const values = new Map([
    ['lw_card_identity_v1', JSON.stringify({ version: 1, id: 'lw-aabbccddeeff' })],
  ]);
  return {
    location: { protocol },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  };
}

function response(body, ok = true) {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

for (const transport of ['direct', 'bridge']) test('the accepted playlist edit only covers its exact card look on ' + transport, async t => {
  const original = globalThis.window;
  globalThis.window = browserWithIdentity();
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  const info = {
    app: 'Lightweaver', cardId: 'lw-aabbccddeeff', bootId: 'boot', buildId: 'build-123', buildNumber: 3500,
    firmwareVersion: '1.9.1', piece: runtimePackage.config.piece, outputs: [{ pin: 16, pixels: 8 }],
    projectRevision: 7, projectFingerprint: 'aa'.repeat(16),
  };
  const projectId = info.piece.id;
  const before = ['fire', 'combo-a', 'combo-b', 'combo-c', 'combo-d', 'combo-e'].map(id => ({ id }));
  const after = before.slice(0, -1);
  const host = 'fixture.invalid';
  const scenarios = ['same', 'other ID', 'other card', 'new revision', 'edit during read', 'explicit', 'unreadable'];
  if (transport === 'direct') scenarios.push('changed during preflight');
  for (const scenario of scenarios) {
    const lifecycle = { editedRevision: 3, generation: 1, installation: { ...info, verified: true } };
    const link = { host, transport, state: 'connected-' + transport, card: { id: info.cardId }, validatedBootId: info.bootId,
      readiness: { ...info, projectId }, operationGeneration: 1, disconnectGeneration: 0 };
    noteLooksRemovedByOwner({ before, after, removedIds: ['combo-e'], projectId, lifecycle,
      readLifecycle: () => lifecycle, readLink: () => link });
    const lookEdit = { playlist: after, projectId, generation: 1, revision: ++lifecycle.editedRevision };
    const calls = [];
    const answer = type => {
      calls.push(type);
      if (type === 'firmware-info') return scenario === 'new revision' || (scenario === 'changed during preflight' && calls.length === 1)
        ? { ...info, projectRevision: 8 } : info;
      if (type === 'patterns') {
        if (scenario === 'unreadable') throw new Error('read interrupted');
        if (scenario === 'edit during read') lifecycle.editedRevision++;
        return { cardId: scenario === 'other card' ? 'lw-112233445566' : info.cardId,
          patterns: scenario === 'other ID' ? [...after, { id: 'combo-other' }] : before };
      }
      if (type === 'config') return { ok: true, saved: true };
      throw new Error('unexpected request ' + type);
    };
    const send = () => pushConfigToCard({ ...runtimePackage, config: { ...runtimePackage.config, looks: after } }, {
      host, transport, lookEdit, autoDiscover: false, initialConfigAuthorityImpl: () => false,
      fixedMirroredRepair: scenario === 'explicit', bridgeRequestImpl: async type => answer(type),
      fetchImpl: async url => response(answer(new URL(url).pathname.split('/').pop())),
    });
    if (['same', 'explicit', 'unreadable'].includes(scenario)) {
      assert.equal((await send()).saved, true, scenario);
      assert.equal(calls.includes('patterns'), scenario !== 'explicit');
      if (scenario === 'same') await assert.rejects(send(), { reason: 'looks-would-drop', delivery: 'not-sent' });
      assert.equal(calls.filter(type => type === 'config').length, 1);
    } else {
      await assert.rejects(send(), { reason: 'looks-would-drop', delivery: 'not-sent' }, scenario);
      assert.equal(calls.includes('config'), false, scenario);
    }
  }
});

const sixLookInfo = {
  app: 'Lightweaver', cardId: 'lw-aabbccddeeff', bootId: 'boot', buildId: 'build-123', buildNumber: 3500,
  firmwareVersion: '1.9.1', piece: runtimePackage.config.piece, outputs: [{ pin: 16, pixels: 8 }],
  projectRevision: 7, projectFingerprint: 'aa'.repeat(16), lookCount: 6,
};
const sixLooks = ['fire', 'combo-a', 'combo-b', 'combo-c', 'combo-d', 'combo-e'].map(id => ({ id }));
const fireOnly = { ...runtimePackage, config: { ...runtimePackage.config, looks: sixLooks.slice(0, 1) } };
const shortRead = { reason: 'looks-unreadable', delivery: 'not-sent',
  message: 'Studio could not check every look on this card. Nothing was sent. Check the connection and try again.' };

for (const transport of ['direct', 'bridge']) test('a positive count needs every distinct look before a same-project save on ' + transport, async t => {
  const original = globalThis.window;
  globalThis.window = browserWithIdentity();
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  const calls = [];
  const short = sixLooks.slice(0, 1);
  const send = (patterns, { first = sixLookInfo, last = sixLookInfo, ...options } = {}) => {
    calls.length = 0;
    const answer = type => {
      calls.push(type);
      if (type === 'firmware-info') return transport === 'direct' && calls.length === 1 ? first : last;
      if (type === 'patterns') {
        if (!patterns) throw new Error('lost read');
        return { patterns };
      }
      if (type === 'config') return { ok: true, saved: true };
      throw new Error('unexpected request ' + type);
    };
    return pushConfigToCard(fireOnly, {
      transport, host: 'fixture.invalid', autoDiscover: false, initialConfigAuthorityImpl: () => false,
      bridgeRequestImpl: async type => answer(type),
      fetchImpl: async url => response(answer(new URL(url).pathname.split('/').pop())),
      ...options,
    });
  };
  for (const reply of [short, null, {}, [], Array(6).fill(short[0]), ...['blackout', '', null, 17].map(id => [...sixLooks.slice(0, 5), { id }])]) {
    await assert.rejects(send(reply), shortRead);
    assert.equal(calls.includes('config'), false);
  }
  await assert.rejects(send(short, { allowLookRemoval: true }), shortRead);
  if (transport === 'direct') {
    await assert.rejects(send(short, { last: { ...sixLookInfo, lookCount: undefined } }), shortRead);
    await assert.rejects(send(short, { last: { ...sixLookInfo, lookCount: 1 } }), shortRead);
  }
  assert.equal((await send(short, { fixedMirroredRepair: true })).saved, true);
  assert.equal(calls.includes('patterns'), false, 'the fixed repair does not inspect the old looks');
  const other = { ...sixLookInfo, piece: { id: 'replaced-project' } };
  assert.equal((await send(short, { first: other, last: other, allowProjectChange: true })).saved, true);
  assert.equal(calls.includes('patterns'), false, 'an intentional change of project keeps its existing path');
  const complete = [...short, ...['ocean', 'aurora', 'plasma', 'ripple'].map(id => ({ id, mode: 'procedural', runtimePatternId: id })),
    { id: 'lightweaver-section-layout' }, { id: 'blackout' }];
  assert.equal((await send(complete)).saved, true, 'stock and generated looks count toward completeness');
  assert.equal(calls.filter(type => type === 'config').length, 1);
});

test('Replace anyway rechecks the listed losses for this one target and press', async () => {
  const lookEdit = { projectId: sixLookInfo.piece.id, playlist: fireOnly.config.looks, revision: 3, generation: 1 };
  let writes = 0;
  const send = (replaceLooks, { patterns = sixLooks, info = sixLookInfo, edit = lookEdit } = {}) =>
    pushConfigToCard(fireOnly, {
      transport: 'bridge', host: 'fixture.invalid', initialConfigAuthorityImpl: () => false, replaceLooks, lookEdit: edit,
      bridgeRequestImpl: async type => {
        if (type === 'firmware-info') return info;
        if (type === 'patterns') return { patterns };
        if (type === 'config') { writes++; return { ok: true, saved: true }; }
        throw new Error('unexpected request ' + type);
      },
    });
  const review = async (replaceLooks, changed) => {
    let reviewed;
    await assert.rejects(send(replaceLooks, changed), error => {
      reviewed = error.droppedLooks;
      return error.reason === 'looks-would-drop' && reviewed?.missing.length === 5;
    });
    return reviewed;
  };
  const first = await review();
  await assert.rejects(send(first, { patterns: sixLooks.slice(0, 1) }), shortRead);
  await review(first);
  await assert.rejects(send(await review(), { patterns: [], info: { ...sixLookInfo, lookCount: undefined } }), shortRead);
  await review(await review(), { patterns: [...sixLooks.slice(0, 5), { id: 'combo-changed' }] });
  await review(await review(), { info: { ...sixLookInfo, bootId: 'new' } });
  await review(await review(), { info: { ...sixLookInfo, cardId: 'lw-112233445566' } });
  await review(await review(), { info: { ...sixLookInfo, projectRevision: 8 } });
  await review(await review(), { edit: { ...lookEdit, revision: 4 } });
  await review(await review(), { edit: { ...lookEdit, isCurrent: () => false } });
  const different = sixLooks.map(({ id }) => ({ id, mode: 'procedural', runtimePatternId: id }));
  await assert.rejects(send(await review(), { patterns: different }), { delivery: 'not-sent' });
  assert.equal(writes, 0);
  const last = await review();
  assert.equal((await send(last)).saved, true);
  await review(last);
  assert.equal(writes, 1);
});

test('a short alternate-host comparison stops replay without denying the first write', async t => {
  const originalWindow = globalThis.window, originalFetch = globalThis.fetch;
  globalThis.window = browserWithIdentity();
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow;
  });
  globalThis.fetch = async () => response(sixLookInfo);
  let writes = 0, checks = 0;
  const operation = pushConfigToCard(fireOnly, {
    transport: 'direct', host: 'fixture.invalid',
    fetchImpl: async url => {
      const { pathname, hostname } = new URL(url);
      if (pathname === '/api/firmware-info') return response(hostname === 'fixture.invalid' ? { ...sixLookInfo, lookCount: 1 } : sixLookInfo);
      if (pathname === '/api/patterns') { checks++; return response({ patterns: sixLooks.slice(0, 1) }); }
      if (pathname === '/api/config') {
        if (++writes === 1) throw new TypeError('lost first reply');
        return response({ ok: true });
      }
      throw new Error('unexpected request');
    },
  });
  await assert.rejects(operation, error => error.reason === 'offline' && error.delivery !== 'not-sent' && !error.message.includes('Nothing was sent'));
  assert.equal(checks, 2);
  assert.equal(writes, 1);
});

// Firmware 3500 names the project as piece.id here and projectId on status.
// Keep the link at revision 7 so only the sender's own reads expose a change.
for (const transport of ['direct', 'bridge']) test('quiet config checks the latest installation on ' + transport, async t => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('https:');
  t.after(() => { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; });
  const info = {
    app: 'Lightweaver', cardId: 'lw-aabbccddeeff', bootId: 'boot', buildId: 'build-123', buildNumber: 3500,
    firmwareVersion: '1.9.1', piece: runtimePackage.config.piece, outputs: [{ pin: 16, pixels: 8 }],
    projectRevision: 7, projectFingerprint: 'aa'.repeat(16),
  };
  const stale = { ...info, projectRevision: 8 };
  const cases = [
    ['changed revision', [stale]], ['changed after missed read', [null, stale]], ['missing', [null, null]],
    ['changed boot', [{ ...info, bootId: 'later' }]], ['changed card', [{ ...info, cardId: 'lw-bbaaccddeeff' }]],
    ['changed fingerprint', [{ ...info, projectFingerprint: 'bb'.repeat(16) }]],
    ['ownership lost during look check', [info]], ['matching', [info]], ['manual', [stale]],
    ['legacy', [{ ...info, projectRevision: 0, projectFingerprint: '' }]],
  ];
  if (transport === 'direct') cases.push(['changed before final read', [info]]);
  for (const [name, replies] of cases) await t.test(name, async () => {
    const release = name === 'legacy' ? replies[0] : info;
    const record = { ...release, verified: true, studioFingerprint: info.projectFingerprint };
    const link = { card: { id: info.cardId }, validatedBootId: info.bootId,
      readiness: { ...release, projectId: info.piece.id } };
    const reads = transport === 'direct' ? [name === 'changed before final read' ? stale : release, ...replies] : [...replies];
    const calls = [];
    let owned = true;
    const answer = type => {
      calls.push(type);
      if (type === 'firmware-info') return reads.shift();
      if (type === 'patterns') { if (name === 'ownership lost during look check') owned = false; return {}; }
      if (type === 'config') return { ok: true, saved: true };
      throw new Error('unexpected request ' + type);
    };
    const push = pushConfigToCard(runtimePackage, {
      transport, host: 'fixture.invalid', autoDiscover: false, readTries: 2, readRetryMs: 1,
      initialConfigAuthorityImpl: () => false,
      canApply: name === 'manual' ? undefined : evidence => owned && stillHoldsDesign(link, record, info.piece.id, evidence),
      bridgeRequestImpl: async type => answer(type),
      fetchImpl: async url => response(answer(new URL(url).pathname.split('/').pop())),
    });
    if (['matching', 'manual', 'legacy'].includes(name)) {
      assert.equal((await push).saved, true);
      assert.deepEqual(calls, [...(transport === 'direct' ? ['firmware-info'] : []), 'firmware-info', 'patterns', 'config']);
    } else {
      await assert.rejects(push, { reason: 'project-changed', delivery: 'not-sent' });
      assert.equal(calls.includes('config'), false);
      if (name === 'changed before final read') assert.deepEqual(calls, ['firmware-info']);
    }
  });
});

test('a direct config 503 stays unconfirmed without rediscovery or a second write at an alias', async t => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity();
  t.after(() => { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; });
  const info = { app: 'Lightweaver', cardId: 'lw-aabbccddeeff', bootId: 'boot', buildId: 'build-123',
    piece: runtimePackage.config.piece, outputs: [{ pin: 16, pixels: 8 }], projectRevision: 7 };
  // Discovery would find the same card on another route.
  const probe = t.mock.method(globalThis, 'fetch', async () => response(info));
  const writes = [];
  await assert.rejects(pushConfigToCard(runtimePackage, {
    transport: 'direct', host: 'fixture.invalid',
    fetchImpl: async (url, init) => {
      const { host, pathname } = new URL(url);
      if (init?.method === 'POST') writes.push([host, pathname]);
      if (pathname === '/api/firmware-info') return response(info);
      if (pathname === '/api/patterns') return response({});
      if (pathname === '/api/config') return { ...response({ ok: false }, false), status: 503 };
      throw new Error('unexpected request');
    },
  }), error => error instanceof CardPushError && error.reason === 'http' && error.status === 503
    && error.delivery === undefined && /could not confirm the save/.test(error.message));
  assert.deepEqual(writes, [['fixture.invalid', '/api/config']]);
  assert.equal(probe.mock.callCount(), 0);
});

test('quiet config never replays an uncertain write against a newer revision found on fallback', async t => {
  const originalWindow = globalThis.window, originalFetch = globalThis.fetch;
  globalThis.window = browserWithIdentity();
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow;
  });
  const info = { app: 'Lightweaver', cardId: 'lw-aabbccddeeff', bootId: 'boot', buildId: 'build-123',
    piece: runtimePackage.config.piece, outputs: [{ pin: 16, pixels: 8 }], projectRevision: 7 };
  let reads = 0, probes = 0, writes = 0;
  globalThis.fetch = async () => { probes++; return response(info); };
  const operation = pushConfigToCard(runtimePackage, {
    transport: 'direct', host: 'fixture.invalid', canApply: status => status.projectRevision === 7,
    fetchImpl: async url => {
      const path = new URL(url).pathname;
      if (path === '/api/firmware-info') return response(++reads === 4 ? { ...info, projectRevision: 8 } : info);
      if (path === '/api/patterns') return response({});
      if (path === '/api/config') {
        if (++writes === 1) throw new TypeError('reply lost');
        return response({ ok: true });
      }
      throw new Error('unexpected request');
    },
  });
  // The original save may have landed. Do not clear its recovery receipt.
  await assert.rejects(operation, error => error.reason === 'offline' && error.delivery !== 'not-sent');
  assert.ok(probes > 0);
  assert.equal(reads, 4);
  assert.equal(writes, 1);
});

test('status preflight performs an uncached full status GET', async () => {
  let call;
  const status = { app: 'Lightweaver', cardId: 'lw-aabbccddeeff', commandReady: true };
  assert.equal(await readCardStatusEnvelope({
    host: '192.168.4.1', transport: 'direct',
    fetchImpl: async (url, init) => {
      call = { url, init };
      return { ok: true, json: async () => status };
    },
  }), status);
  assert.match(call.url, /\/api\/status$/);
  assert.equal(call.init.method, 'GET');
  assert.equal(call.init.cache, 'no-store');
});

test('project evidence reader performs an uncached independent branded firmware-info GET', async () => {
  let call;
  const body = {
    app: 'Lightweaver',
    cardId: 'lw-aabbccddeeff',
    firmwareVersion: '1.2.3',
    buildId: 'build-123',
    projectRevision: 7,
    projectFingerprint: 'a'.repeat(16),
    productionJobId: 'job-42',
    productionJobDigest: 'b'.repeat(64),
  };
  const result = await readCardProjectEvidence({
    host: '192.168.4.1',
    transport: 'direct',
    fetchImpl: async (url, init) => {
      call = { url, init };
      return { ok: true, json: async () => body };
    },
  });
  assert.deepEqual(result, body);
  assert.match(call.url, /\/api\/firmware-info$/);
  assert.equal(call.init.method, 'GET');
  assert.equal(call.init.cache, 'no-store');
});

test('Color Journey installs require the exact versioned firmware capability and preserve it in evidence', async () => {
  const expected = {
    version: 1,
    maxPixels: 256,
    phaseEncoding: 'q0.16-hex',
    restart: 'restart',
  };
  assert.equal(assertCardColorJourneySupport(runtimePackage, null), true);
  assert.equal(assertCardColorJourneySupport(colorJourneyRuntimePackage, { recipeCapabilities: { colorJourney: expected } }), true);
  for (const evidence of [
    null,
    {},
    { recipeCapabilities: { colorJourney: { ...expected, version: 0 } } },
    { recipeCapabilities: { colorJourney: { ...expected, maxPixels: 128 } } },
    { recipeCapabilities: { colorJourney: { ...expected, phaseEncoding: 'u16' } } },
    { recipeCapabilities: { colorJourney: { ...expected, restart: 'resume' } } },
  ]) {
    assert.throws(
      () => assertCardColorJourneySupport(colorJourneyRuntimePackage, evidence),
      error => error instanceof CardPushError && error.reason === 'color-journey-unsupported',
    );
  }
  const body = {
    app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
    recipeCapabilities: {
      colorJourney: expected,
      colorJourneyV2: { version: 2, maxPixels: 65535, maxPhaseSpans: 64, phaseEncoding: 'q0.16-affine', restart: 'restart' },
      colorJourneyV3: { version: 3, maxPixels: 65535, maxPhaseSpans: 64, maxPhaseErrorTicks: 194,
        phaseEncoding: 'q0.16-affine-rgb1', restart: 'restart' },
    },
  };
  const normalized = await readCardProjectEvidence({
    host: '192.168.4.1', transport: 'direct', fetchImpl: async () => response(body),
  });
  assert.deepEqual(normalized.recipeCapabilities, body.recipeCapabilities);
});

test('Color Journey bridge install fails before config mutation without capability and sends once with exact support', async () => {
  const oldWindow = globalThis.window;
  globalThis.window = browserWithIdentity('https:');
  try {
    let writes = 0;
    const options = {
      host: 'lightweaver.local',
      transport: 'bridge',
      initialConfigAuthorityImpl: () => true,
      bridgeRequestImpl: async type => {
        if (type === 'config') writes += 1;
        return { ok: true };
      },
    };
    await assert.rejects(
      pushConfigToCard(colorJourneyRuntimePackage, options),
      error => error instanceof CardPushError && error.reason === 'color-journey-unsupported',
    );
    assert.equal(writes, 0);
    await pushConfigToCard(colorJourneyRuntimePackage, {
      ...options,
      cardEvidence: {
        recipeCapabilities: {
          colorJourney: { version: 1, maxPixels: 256, phaseEncoding: 'q0.16-hex', restart: 'restart' },
        },
      },
    });
    assert.equal(writes, 1);
  } finally {
    globalThis.window = oldWindow;
  }
});

test('project evidence reader rejects a response branded as another product', async () => {
  await assert.rejects(readCardProjectEvidence({
    host: '192.168.4.1',
    transport: 'direct',
    fetchImpl: async () => ({ ok: true, json: async () => ({ app: 'Other', cardId: 'lw-aabbccddeeff' }) }),
  }), /Lightweaver/i);
});

test('project evidence reader rejects identity without an exact Lightweaver provenance marker', async () => {
  await assert.rejects(readCardProjectEvidence({
    host: '192.168.4.1',
    transport: 'direct',
    fetchImpl: async () => ({ ok: true, json: async () => ({
      cardId: 'lw-aabbccddeeff',
      firmwareVersion: '1.2.3',
      buildId: 'build-123',
      projectRevision: 7,
      projectFingerprint: 'a'.repeat(16),
    }) }),
  }), /Lightweaver/i);
});

test('project evidence reader rejects malformed card-owned identity fields', async () => {
  await assert.rejects(readCardProjectEvidence({
    host: '192.168.4.1',
    transport: 'direct',
    fetchImpl: async () => ({ ok: true, json: async () => ({
      app: 'Lightweaver',
      cardId: 'lw-aabbccddeeff',
      firmwareVersion: '1.2.3',
      buildId: 'build-123',
      projectRevision: 7,
      projectFingerprint: 'ABCDEF0123456789',
    }) }),
  }), /project fingerprint/i);
});

test('project evidence rejects a partial production job identity', async () => {
  for (const partial of [
    { productionJobId: 'job-42' },
    { productionJobDigest: 'b'.repeat(64) },
  ]) {
    await assert.rejects(readCardProjectEvidence({
      host: '192.168.4.1',
      transport: 'direct',
      fetchImpl: async () => ({ ok: true, json: async () => ({
        app: 'Lightweaver',
        cardId: 'lw-aabbccddeeff',
        firmwareVersion: '1.2.3',
        buildId: 'build-123',
        projectRevision: 7,
        projectFingerprint: 'a'.repeat(16),
        ...partial,
      }) }),
    }), /production job identity/i);
  }
});

test('requires Kaleidoscope capability evidence only for packages that use standalone mappings', () => {
  assert.equal(assertCardKaleidoscopeSupport(runtimePackage, null), true);
  for (const evidence of [null, {}, { capabilities: {} }, { capabilities: { kaleidoscopeReflectionPoints: 0 } }]) {
    assert.throws(
      () => assertCardKaleidoscopeSupport(kaleidoscopeRuntimePackage, evidence),
      error => error?.reason === 'kaleidoscope-unsupported' && /Update the card firmware/i.test(error.message),
    );
  }
  assert.equal(assertCardKaleidoscopeSupport(
    kaleidoscopeRuntimePackage,
    { capabilities: { kaleidoscopeReflectionPoints: 1 } },
  ), true);
});

test('blocks direct mapped config, candidate, and reboot mutations before any write', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    for (const outputs of [
      [{ pin: 16, pixels: 8 }],
      [{ pin: 17, pixels: 8 }],
    ]) {
      const calls = [];
      await assert.rejects(pushConfigToCard(kaleidoscopeRuntimePackage, {
        host: '192.168.18.70', transport: 'direct', autoDiscover: false,
        reboot: 'if-needed', allowLayoutChange: true,
        fetchImpl: async (url, init = {}) => {
          calls.push({ url: String(url), method: init.method || 'GET' });
          if (String(url).endsWith('/api/firmware-info')) return response({
            app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
            firmwareVersion: '1.2.3', buildId: 'build-123',
            piece: { id: 'commissioned-piece' }, outputs,
            capabilities: { kaleidoscopeReflectionPoints: 0 },
          });
          throw new Error(`mutation must not run: ${url}`);
        },
      }), error => error?.reason === 'kaleidoscope-unsupported');
      assert.equal(calls.some(call => call.method === 'POST'), false);
      assert.equal(calls.some(call => /\/api\/(?:config|reboot|wiring\/candidate)/.test(call.url)), false);
    }
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('blocks bridge mapped mutations and requires verified capability for one-shot blank handoff', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('direct HTTP must not run'); };
  try {
    const ordinaryCalls = [];
    await assert.rejects(pushConfigToCard(kaleidoscopeRuntimePackage, {
      host: '192.168.18.70', transport: 'bridge', autoDiscover: false,
      initialConfigAuthorityImpl: () => false,
      bridgeRequestImpl: async (type, payload, options) => {
        ordinaryCalls.push({ type, payload, options });
        if (type === 'firmware-info') return {
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '1.2.3', buildId: 'build-123',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }],
        };
        throw new Error(`bridge mutation must not run: ${type}`);
      },
    }), error => error?.reason === 'kaleidoscope-unsupported');
    assert.deepEqual(ordinaryCalls.map(call => call.type), ['firmware-info']);

    const blankCalls = [];
    await assert.rejects(pushConfigToCard(kaleidoscopeRuntimePackage, {
      host: '192.168.18.70', transport: 'bridge', commissioningFlowId: 'flow-1',
      initialConfigAuthorityImpl: () => true,
      bridgeRequestImpl: async (...args) => { blankCalls.push(args); return { ok: true }; },
    }), error => error?.reason === 'kaleidoscope-unsupported');
    assert.deepEqual(blankCalls, []);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('installs mapped config when exact card evidence reports capability version 1', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    const result = await pushConfigToCard(kaleidoscopeRuntimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: false,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '2.0.0', buildId: 'build-kaleidoscope',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }],
          capabilities: { kaleidoscopeReflectionPoints: 1 },
        });
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true });
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(calls.filter(call => call.url.endsWith('/api/config') && call.method === 'POST').length, 1);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('explicit bridge config transport is honored on an HTTP Studio page', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const bridgeCalls = [];
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('direct HTTP must not run'); };
  try {
    const result = await pushConfigToCard(runtimePackage, {
      host: '192.168.18.70',
      transport: 'bridge',
      autoDiscover: false,
      reboot: 'if-needed',
      bridgeRequestImpl: async (type, payload, options) => {
        bridgeCalls.push({ type, payload, options });
        if (type === 'firmware-info') {
          return { piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }] };
        }
        if (type === 'config') return { ok: true, saved: true };
        throw new Error(`unexpected bridge request ${type}`);
      },
      initialConfigAuthorityImpl: () => false,
    });
    assert.equal(result.saved, true);
    // The look guard reads the card's looks before a same-project save (L1);
    // its unanswered read (this mock throws) never blocks the save.
    assert.deepEqual(bridgeCalls.map(call => call.type), ['firmware-info', 'patterns', 'config']);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('bridge config refusal preserves its reason instead of claiming a browser block', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('https:');
  try {
    await assert.rejects(pushConfigToCard(runtimePackage, {
      host: '192.168.18.70', transport: 'bridge', autoDiscover: false,
      initialConfigAuthorityImpl: () => false,
      bridgeRequestImpl: async type => {
        if (type === 'firmware-info') return { piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }] };
        const error = new Error('The verified card is not runtime-ready for this mutation.');
        error.reason = 'runtime-not-ready';
        throw error;
      },
    }), error => error instanceof CardPushError
      && error.reason === 'runtime-not-ready'
      && !/mixed content|browser blocked/i.test(error.message));
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('explicit direct config transport is honored on an HTTPS Studio page', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.window = browserWithIdentity('https:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    const result = await pushConfigToCard(runtimePackage, {
      host: '192.168.18.70',
      transport: 'direct',
      autoDiscover: false,
      reboot: false,
      bridgeRequestImpl: async () => { throw new Error('bridge must not run'); },
      fetchImpl: async (url) => {
        urls.push(String(url));
        if (String(url).endsWith('/api/firmware-info')) {
          return response({
            app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
            firmwareVersion: '1.2.3', buildId: 'build-123',
            piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }],
          });
        }
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true });
        throw new Error(`unexpected direct request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(urls.filter(url => url.endsWith('/api/config')).length, 1);
    assert.equal(urls.some(url => url.includes('/api/wiring/')), false);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('a verified discovery bench can be promoted into its measured Studio project', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  const calls = [];
  try {
    const result = await pushConfigToCard(runtimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: false,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
          provisionalSetup: true,
          piece: { id: 'lightweaver-bench-discovery-v1', name: 'Lightweaver Bench Discovery' },
          outputs: [{ pin: 16, pixels: 8 }],
        });
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true });
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(calls.filter(call => call.url.endsWith('/api/config') && call.method === 'POST').length, 1);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('direct factory commissioning requires fresh exact blank authority and writes config once', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    const result = await pushConfigToCard(runtimePackage, {
      host: '192.168.18.70',
      transport: 'direct',
      factoryBlank: true,
      autoDiscover: false,
      reboot: 'if-needed',
      allowProjectChange: true,
      allowLayoutChange: true,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) {
          return response({
            app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
            firmwareVersion: '1.2.3', buildId: 'build-123',
          });
        }
        if (String(url).endsWith('/api/status')) {
          return response({
            app: 'Lightweaver', provisioningContractVersion: 1,
            cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
            bootId: 'boot-blank-1', runtimePhase: 'factory', knownGoodProject: false,
            commandReady: false, outputReady: true,
            mode: 'factory-flash', source: 'defaults',
          });
        }
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true });
        throw new Error(`unexpected direct request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(calls.filter(call => call.url.endsWith('/api/config')).length, 1);
    assert.equal(calls.some(call => call.url.includes('/api/wiring/')), false);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('direct factory commissioning refuses stale or nonblank authority before config write', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    await assert.rejects(pushConfigToCard(runtimePackage, {
      host: '192.168.18.70',
      transport: 'direct',
      factoryBlank: true,
      autoDiscover: false,
      allowProjectChange: true,
      allowLayoutChange: true,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) {
          return response({
            app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
            firmwareVersion: '1.2.3', buildId: 'build-123',
          });
        }
        if (String(url).endsWith('/api/status')) {
          return response({
            app: 'Lightweaver', provisioningContractVersion: 1,
            cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
            bootId: 'boot-ready-1', runtimePhase: 'ready', knownGoodProject: true,
            commandReady: true, outputReady: true,
          });
        }
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true });
        throw new Error(`unexpected direct request ${url}`);
      },
    }), error => error?.reason === 'blank-authority');
    assert.equal(calls.filter(call => call.url.endsWith('/api/config')).length, 0);
    assert.equal(calls.some(call => call.url.includes('/api/wiring/')), false);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

const countedRuntimePackage = {
  ...runtimePackage,
  config: {
    ...runtimePackage.config,
    led: {
      ...runtimePackage.config.led,
      pixels: 41,
      outputs: [{ id: 'main', pin: 16, pixels: 41 }],
    },
  },
};

test('pixel count on the same GPIO is a length change, not a pin-layout change', () => {
  const current = { outputs: [{ pin: 16, pixels: 256 }] };
  assert.equal(cardConfigPinLayoutChangedFromInfo(current, countedRuntimePackage), false);
  assert.equal(cardConfigNeedsRebootFromInfo(current, countedRuntimePackage), true);
  assert.equal(shouldDirectApplyLedCountChange(current, countedRuntimePackage), true);
  assert.equal(shouldDirectApplyLedCountChange({ outputs: [{ pin: 17, pixels: 256 }] }, countedRuntimePackage), false);
  assert.equal(shouldDirectApplyLedCountChange({ outputs: [{ pin: 16, pixels: 41 }] }, countedRuntimePackage), false);
});

test('same-GPIO section split is structural while a single-run length remains direct', () => {
  const current = { ledType: 'WS2812B', maxMilliamps: 1500, outputs: [{ id: 'one-output', pin: 18, pixels: 41,
    segments: [{ id: 'one-output-full', count: 41, direction: 'forward' }] }] };
  const base = { led: { type: 'WS2812B', maxMilliamps: 1500, outputs: [{ id: 'one-output', pin: 18, pixels: 41,
    segments: [{ id: 'one-output-full', count: 41, direction: 'forward' }] }] } };
  const split = { led: { ...base.led, outputs: [{ ...base.led.outputs[0], segments: [
    { id: 'first', count: 14, direction: 'forward' },
    { id: 'second', count: 14, direction: 'forward' },
    { id: 'third', count: 13, direction: 'forward' },
  ] }] } };
  assert.equal(cardConfigStructuralWiringChangedFromInfo(current, split), true);
  assert.equal(cardConfigStructuralWiringChangedFromInfo(current, { led: { ...base.led, outputs: [{ ...base.led.outputs[0], pixels: 44, segments: [{ id: 'one-output-full', count: 44, direction: 'forward' }] }] } }), false);
});

test('a flip is structural only on cards that cannot save direction directly', () => {
  const current = { ledType: 'WS2812B', maxMilliamps: 1500, outputs: [{ id: 'one-output', pin: 18, pixels: 41,
    segments: [{ id: 'one-output-full', count: 41, direction: 'forward' }] }] };
  const flipped = { led: { type: 'WS2812B', maxMilliamps: 1500, outputs: [{ id: 'one-output', pin: 18, pixels: 41,
    segments: [{ id: 'one-output-full', count: 41, direction: 'reverse' }] }] } };
  assert.equal(cardConfigStructuralWiringChangedFromInfo(current, flipped), true);
  const direct = { ...current, capabilities: { directionSavesDirectly: 1 } };
  assert.equal(cardConfigStructuralWiringChangedFromInfo(direct, flipped), false);
  // A renamed run is still a rewire there.
  const renamed = { led: { ...flipped.led, outputs: [{ ...flipped.led.outputs[0], segments: [{ id: 'other', count: 41, direction: 'reverse' }] }] } };
  assert.equal(cardConfigStructuralWiringChangedFromInfo(direct, renamed), true);
});

test('same-GPIO three-section install stages one exact candidate and resumes without another POST', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  const cardId = 'lw-aabbccddeeff';
  const buildId = 'build-123';
  const current = {
    app: 'Lightweaver', cardId, firmwareVersion: '1.2.3', buildId,
    piece: { id: 'commissioned-piece' }, ledType: 'WS2812B', maxMilliamps: 1500,
    wiringRevision: 0, outputs: [{ id: 'one-output', pin: 18, pixels: 41,
      segments: [{ id: 'one-output-full', count: 41, direction: 'forward' }] }],
  };
  const target = structuredClone(runtimePackage);
  target.config.projectRevision = 2;
  target.config.projectFingerprint = 'a'.repeat(64);
  target.config.led = { type: 'WS2812B', colorOrder: 'GRB', maxMilliamps: 1500, pixels: 41,
    outputs: [{ id: 'one-output', pin: 18, pixels: 41, segments: [
      { id: 'first', count: 14, direction: 'forward' },
      { id: 'second', count: 14, direction: 'forward' },
      { id: 'third', count: 13, direction: 'forward' },
    ] }] };
  const preparedConfig = structuredClone(target.config);
  await assignCardWiringIdentityForChange(preparedConfig, current, { cryptoImpl: webcrypto });
  assert.equal(preparedConfig.wiringRevision, 1);
  assert.match(preparedConfig.wiringDigest, /^[a-f0-9]{64}$/);
  const calls = [];
  try {
    const result = await pushConfigToCard({ ...target, config: preparedConfig }, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: 'if-needed',
      allowLayoutChange: true,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
        if (String(url).endsWith('/api/firmware-info')) return response(current);
        if (String(url).endsWith('/api/wiring/candidate')) return response({ ok: true, state: 'staged', activationId: 'candidate-split' });
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.state, 'staged');
    const mutation = calls.filter(call => call.method === 'POST');
    assert.equal(mutation.length, 1);
    assert.match(mutation[0].url, /\/api\/wiring\/candidate$/);
    const sent = JSON.parse(mutation[0].body).candidate;
    assert.equal(sent.wiringRevision, preparedConfig.wiringRevision);
    assert.equal(sent.wiringDigest, preparedConfig.wiringDigest);
    const candidate = { state: 'staged', hasCandidate: true, activationId: result.activationId,
      cardId, buildId, projectRevision: sent.projectRevision, projectFingerprint: sent.projectFingerprint,
      wiringRevision: sent.wiringRevision, wiringDigest: sent.wiringDigest };
    const prepared = { cardId, buildId, config: preparedConfig };
    assert.equal(classifyCardDeploymentResume(prepared, candidate), 'resume-activation');
    const resumed = await orchestrateCardDeploymentStart(prepared, {
      readFirmwareInfo: async () => current,
      readStatus: async () => current,
      readWiringStatus: async () => candidate,
      config: async () => { throw new Error('resume must not POST'); },
    });
    assert.equal(resumed.action, 'resume-activation');
    assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('a slow counting save checks the original target again before staging wiring', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  const current = {
    app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
    bootId: 'first', piece: { id: 'commissioned-piece' }, provisionalSetup: true,
    ledType: 'WS2812B', maxMilliamps: 1500, outputs: [{ pin: 18, pixels: 256 }],
  };
  const writes = [];
  let latest = { ...current, bootId: 'another' };
  const save = () => pushConfigToCard(structuredClone(countedRuntimePackage), {
    host: '192.168.18.70', transport: 'direct', autoDiscover: false, allowLayoutChange: true,
    checkWiringTarget(status) {
      if (status.bootId !== current.bootId) throw Object.assign(new Error('The counting card restarted.'), {
        delivery: 'not-sent', reason: 'controller-changed',
      });
    },
    fetchImpl: async (url, init = {}) => {
      if (init.method === 'POST') {
        writes.push(url);
        return response({ ok: true, state: 'staged', activationId: 'counted' });
      }
      if (url.endsWith('/api/firmware-info')) return response(current);
      if (url.endsWith('/api/status')) return response(latest);
      throw new Error(`Unexpected request ${url}`);
    },
  });
  try {
    await assert.rejects(save(), { reason: 'controller-changed', delivery: 'not-sent' });
    assert.deepEqual(writes, []);
    latest = current;
    assert.equal((await save()).state, 'staged');
    assert.deepEqual(writes, ['http://192.168.18.70/api/wiring/candidate']);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('writes a typed LED count over /api/config without the Test & Install candidate dance', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    const result = await pushConfigToCard(countedRuntimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: 'if-needed',
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '1.2.3', buildId: 'build-123',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 256 }],
        });
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true, requiresReboot: true });
        if (String(url).endsWith('/api/reboot')) return response({ ok: true });
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(calls.filter(call => call.url.endsWith('/api/config') && call.method === 'POST').length, 1);
    assert.equal(calls.filter(call => call.url.endsWith('/api/reboot') && call.method === 'POST').length, 1);
    assert.equal(calls.some(call => call.url.includes('/api/wiring/')), false);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('a staged direct config response never triggers the requested reboot', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  const calls = [];
  try {
    const result = await pushConfigToCard(countedRuntimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: true,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '1.2.3', buildId: 'build-123',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 256 }],
        });
        if (String(url).endsWith('/api/config')) return response({
          ok: true, state: 'staged', activationId: 'candidate-a',
          requiresReboot: false, requiresConfirmation: true,
        });
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.state, 'staged');
    assert.equal(calls.filter(call => call.url.endsWith('/api/reboot')).length, 0);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('a GPIO change still needs an intentional layout write and still stages', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  try {
    await assert.rejects(pushConfigToCard(runtimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: 'if-needed',
      fetchImpl: async (url) => {
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '1.2.3', buildId: 'build-123',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 18, pixels: 8 }],
        });
        throw new Error(`mutation must not run: ${url}`);
      },
    }), error => error instanceof CardPushError && error.reason === 'layout-mismatch');

    const calls = [];
    const result = await pushConfigToCard(runtimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: 'if-needed',
      allowLayoutChange: true,
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '1.2.3', buildId: 'build-123',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 18, pixels: 8 }],
        });
        if (String(url).endsWith('/api/wiring/candidate')) {
          return response({ ok: true, state: 'staged', activationId: 'act-1' });
        }
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.state, 'staged');
    assert.equal(calls.some(call => call.url.endsWith('/api/wiring/candidate') && call.method === 'POST'), true);
    assert.equal(calls.some(call => call.url.endsWith('/api/config')), false);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('an uncounted Find-my-strips bench can take the typed length without provisionalSetup', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  const calls = [];
  try {
    const result = await pushConfigToCard(countedRuntimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: 'if-needed',
      fetchImpl: async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method || 'GET' });
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.2.3', buildId: 'build-123',
          provisionalSetup: false,
          piece: { id: 'lightweaver-bench-discovery-v1', name: 'Lightweaver Bench Discovery' },
          outputs: [{ pin: 16, pixels: 256 }],
        });
        if (String(url).endsWith('/api/config')) return response({ ok: true, saved: true, requiresReboot: true });
        if (String(url).endsWith('/api/reboot')) return response({ ok: true });
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(calls.filter(call => call.url.endsWith('/api/config') && call.method === 'POST').length, 1);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

// W1-6: Card Home's Verify hardware reads the status envelope over the link it
// actually holds. On an https page whose browser allows the plain-http card
// fetch that link is direct, and the page-protocol guess ("bridge") is wrong.
test('explicit direct status transport is honored on an HTTPS Studio page', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  globalThis.window = browserWithIdentity('https:');
  try {
    const status = { app: 'Lightweaver', cardId: 'lw-aabbccddeeff', runtimePhase: 'ready' };
    const urls = [];
    const result = await readCardStatusEnvelope({
      host: '192.168.18.70',
      transport: 'direct',
      fetchImpl: async url => { urls.push(String(url)); return response(status); },
    });
    assert.deepEqual(result, status);
    assert.deepEqual(urls, ['http://192.168.18.70/api/status']);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('affine journeys require exact v2 capability and never inherit legacy support', () => {
  const runtime = structuredClone(colorJourneyRuntimePackage);
  runtime.config.looks[0].nativeRecipe.journey.version = 2;
  delete runtime.config.looks[0].nativeRecipe.journey.phase16;
  runtime.config.looks[0].nativeRecipe.journey.phases = [[1024, 0, 65536]];
  const v1 = { version: 1, maxPixels: 256, phaseEncoding: 'q0.16-hex', restart: 'restart' };
  const v2 = { version: 2, maxPixels: 65535, maxPhaseSpans: 64, phaseEncoding: 'q0.16-affine', restart: 'restart' };
  assert.throws(() => assertCardColorJourneySupport(runtime, { recipeCapabilities: { colorJourney: v1 } }), /firmware/);
  assert.equal(assertCardColorJourneySupport(runtime, { recipeCapabilities: { colorJourneyV2: v2 } }), true);
  for (const override of [{ version: 3 }, { maxPixels: 1024 }, { maxPhaseSpans: 128 }, { phaseEncoding: 'hex' }, { restart: 'resume' }]) {
    assert.throws(() => assertCardColorJourneySupport(runtime, { recipeCapabilities: { colorJourney: v1, colorJourneyV2: { ...v2, ...override } } }), /firmware/);
  }
  assert.throws(() => assertCardColorJourneySupport(colorJourneyRuntimePackage, { recipeCapabilities: { colorJourneyV2: v2 } }), /firmware/);
});

test('bounded affine journeys require the exact v3 error capability before writes', () => {
  const runtime = structuredClone(colorJourneyRuntimePackage);
  runtime.config.looks[0].nativeRecipe.journey.version = 3;
  runtime.config.looks[0].nativeRecipe.journey.maxPhaseErrorTicks = 194;
  delete runtime.config.looks[0].nativeRecipe.journey.phase16;
  runtime.config.looks[0].nativeRecipe.journey.phases = [[1024, 0, 65536]];
  const v3 = { version: 3, maxPixels: 65535, maxPhaseSpans: 64,
    maxPhaseErrorTicks: 194, phaseEncoding: 'q0.16-affine-rgb1', restart: 'restart' };
  assert.equal(assertCardColorJourneySupport(runtime, { recipeCapabilities: { colorJourneyV3: v3 } }), true);
  for (const evidence of [
    { recipeCapabilities: { colorJourneyV2: { version: 2, maxPixels: 65535, maxPhaseSpans: 64, phaseEncoding: 'q0.16-affine', restart: 'restart' } } },
    { recipeCapabilities: { colorJourneyV3: { ...v3, maxPhaseErrorTicks: 195 } } },
    { recipeCapabilities: { colorJourneyV3: { ...v3, phaseEncoding: 'q0.16-affine' } } },
  ]) assert.throws(() => assertCardColorJourneySupport(runtime, evidence), /firmware/);
});


test('failed install preflight cannot masquerade as an accepted write or a card restart', { concurrency: false }, async () => {
  const previousWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  let posts = 0;
  try {
    await assert.rejects(pushConfigToCard(runtimePackage, {
      host: 'lightweaver.local', transport: 'direct', autoDiscover: false,
      fetchImpl: async (_url, init = {}) => {
        if (init.method === 'POST') posts += 1;
        throw new TypeError('Failed to fetch');
      },
    }), error => {
      assert.equal(error.delivery, 'not-sent');
      assert.equal(isUncertainCardWriteFailure(error), false);
      return true;
    });
    assert.equal(posts, 0);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('explicit config refusal stays a refusal; an accepted save whose reboot request is lost is still a save', { concurrency: false }, async () => {
  // Firmware restarts by itself within 5 s of an accepted save
  // (kConfigRestartFallbackMs), so a reboot request the restarting card never
  // answers is not a failed save. The caller's read-back is the proof.
  // todo/plans/false-failures.md, decision D2.
  const previousWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  const fetchFor = (accepted, count) => async (url, init = {}) => {
    if (init.method === 'POST') count();
    if (String(url).endsWith('/api/firmware-info')) return response({
      app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.1.47', buildId: 'build-2160',
      provisionalSetup: true, piece: { id: 'lightweaver-bench-discovery-v1' }, outputs: [{ pin: 16, pixels: 8 }],
    });
    if (String(url).endsWith('/api/config')) return accepted
      ? response({ ok: true, requiresReboot: true })
      : { ...response({ ok: false, error: 'network settings not ready' }, false), status: 400 };
    if (String(url).endsWith('/api/reboot')) throw new TypeError('Failed to fetch');
    throw new Error('unexpected request');
  };
  try {
    let acceptedPosts = 0;
    const saved = await pushConfigToCard(runtimePackage, {
      host: 'lightweaver.local', transport: 'direct', autoDiscover: false,
      fetchImpl: fetchFor(true, () => { acceptedPosts += 1; }),
    });
    assert.equal(saved.rebooting, true);
    assert.equal(saved.rebootRequest, 'unconfirmed');
    assert.equal(acceptedPosts, 2);
    for (const accepted of [false]) {
      let posts = 0;
      await assert.rejects(pushConfigToCard(runtimePackage, {
        host: 'lightweaver.local', transport: 'direct', autoDiscover: false,
        fetchImpl: async (url, init = {}) => {
          if (init.method === 'POST') posts += 1;
          if (String(url).endsWith('/api/firmware-info')) return response({
            app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.1.47', buildId: 'build-2160',
            provisionalSetup: true, piece: { id: 'lightweaver-bench-discovery-v1' }, outputs: [{ pin: 16, pixels: 8 }],
          });
          if (String(url).endsWith('/api/config')) return accepted
            ? response({ ok: true, requiresReboot: true })
            : { ...response({ ok: false, error: 'network settings not ready' }, false), status: 400 };
          if (String(url).endsWith('/api/reboot')) throw new TypeError('Failed to fetch');
          throw new Error('unexpected request');
        },
      }), error => {
        assert.equal(isUncertainCardWriteFailure(error), accepted);
        if (!accepted) assert.match(error.message, /network settings not ready/);
        return true;
      });
      assert.equal(posts, accepted ? 2 : 1);
    }
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('a card server error reads as an unconfirmed save, never as the raw reply', async () => {
  const { cardConfigServerErrorMessage } = await import('./cardPushClient.js');
  const message = cardConfigServerErrorMessage(503);
  assert.match(message, /could not confirm the save/);
  assert.match(message, /503/);
  assert.doesNotMatch(message, /card returned|\{/);
});

test('a 423 from the card reads as busy and unsaved, not as an unconfirmed save', async () => {
  const { cardConfigServerErrorMessage } = await import('./cardPushClient.js');
  const message = cardConfigServerErrorMessage(423);
  assert.match(message, /busy/);
  assert.match(message, /nothing was saved/i);
  assert.doesNotMatch(message, /could not confirm|423|\{/);
});

test('a save whose identity check meets a quiet card asks again instead of "Nothing was sent"', { concurrency: false }, async () => {
  // todo/plans/false-failures.md, sweep item S1: the guard used to give the
  // card one 1.5 s chance before refusing the save.
  const previousWindow = globalThis.window;
  globalThis.window = browserWithIdentity('http:');
  let quiet = 2;
  let posts = 0;
  try {
    const saved = await pushConfigToCard(runtimePackage, {
      host: 'lightweaver.local', transport: 'direct', autoDiscover: false, readRetryMs: 1,
      fetchImpl: async (url, init = {}) => {
        if (init.method === 'POST') posts += 1;
        if (String(url).endsWith('/api/firmware-info') && init.method !== 'POST' && quiet > 0) {
          quiet -= 1;
          throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        }
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff', firmwareVersion: '1.1.47', buildId: 'build-2160',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }],
        });
        if (String(url).endsWith('/api/config')) return response({ ok: true, requiresReboot: false });
        throw new Error('unexpected request ' + url);
      },
    });
    assert.equal(saved.ok, true);
    assert.equal(posts, 1, 'the save is sent exactly once');
    assert.equal(quiet, 0, 'the quiet reads were asked again');
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('a save that meets 423 while the card restarts waits and saves once the card is ready', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let posts = 0;
  const slept = [];
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    const result = await pushConfigToCard(kaleidoscopeRuntimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: false,
      busyWaitMs: 10000, busyRetryMs: 1000, sleep: async ms => { slept.push(ms); },
      fetchImpl: async (url, init = {}) => {
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '2.0.0', buildId: 'build-kaleidoscope',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }],
          capabilities: { kaleidoscopeReflectionPoints: 1 },
        });
        if (String(url).endsWith('/api/config')) {
          posts += 1;
          if (posts < 3) return busyResponse();
          return response({ ok: true, saved: true });
        }
        throw new Error(`unexpected request ${url}`);
      },
    });
    assert.equal(result.saved, true);
    assert.equal(posts, 3);
    assert.deepEqual(slept, [1000, 1000]);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

test('a card that stays busy past the wait still reads as busy and unsaved', { concurrency: false }, async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let posts = 0;
  globalThis.window = browserWithIdentity('http:');
  globalThis.fetch = async () => { throw new Error('push must use the supplied direct transport'); };
  try {
    await assert.rejects(pushConfigToCard(kaleidoscopeRuntimePackage, {
      host: '192.168.18.70', transport: 'direct', autoDiscover: false, reboot: false,
      busyWaitMs: 0, busyRetryMs: 1000, sleep: async () => {},
      fetchImpl: async (url) => {
        if (String(url).endsWith('/api/firmware-info')) return response({
          app: 'Lightweaver', cardId: 'lw-aabbccddeeff',
          firmwareVersion: '2.0.0', buildId: 'build-kaleidoscope',
          piece: { id: 'commissioned-piece' }, outputs: [{ pin: 16, pixels: 8 }],
          capabilities: { kaleidoscopeReflectionPoints: 1 },
        });
        if (String(url).endsWith('/api/config')) { posts += 1; return busyResponse(); }
        throw new Error(`unexpected request ${url}`);
      },
    }), error => error.status === 423 && /busy/.test(error.message));
    assert.equal(posts, 1);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }
});

function busyResponse() {
  const body = { ok: false, error: 'card is not ready for configuration changes' };
  return { ok: false, status: 423, json: async () => body, text: async () => JSON.stringify(body) };
}
