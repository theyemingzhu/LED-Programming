// Proof for the bench runner and its proofs against a fake card served over real HTTP.
// No real card, no network beyond 127.0.0.1.   node --test scripts/test-station/bench.test.mjs
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import test from 'node:test';

import { createCardHttp } from './bench-http.mjs';
import { MAX_STREAM_CHANNEL, createGuard, parseBenchArgs, readLimits, renderText, resolveHost, runBench, unmetNeeds } from './bench-lib.mjs';
import { PROOFS } from './bench-proofs/index.mjs';
import { BENCH_CARD_ID } from './station-lib.mjs';

const CARD = 'lw-0123456789ab';

function frameBytes(pixels, { streaming = false } = {}) {
  const out = new Uint8Array(20 + pixels.length);
  out.set([0x4c, 0x57, 0x46, 0x31]);
  out[4] = streaming ? 1 : 0; out[7] = 255;
  const v = new DataView(out.buffer);
  v.setUint16(8, 8, true); v.setUint16(10, 0, true); v.setUint16(12, pixels.length / 3, true);
  out.set(pixels, 20);
  return out;
}

// A card on 127.0.0.1. 8 LEDs: zone "a" is 0..3, zone "b" mirrors it on 4..7.
async function startFakeCard({ cardId = CARD, brightnessLimit = 0.35, maxMilliamps = 2000, crashes = 0, rebootDownPolls = 2 } = {}) {
  const s = {
    bootId: 'boot-1', streaming: false, lease: null, seq: 1, posts: [], down: 0, crashes,
    looks: [{ id: 'aurora', brightness: 0.3 }], currentId: 'aurora', projectId: 'piece-1',
    brightnessLimit, maxMilliamps, fixed: [], streamRequests: 0,
  };
  const status = () => ({
    cardId, bootId: s.bootId, uptimeMs: Math.floor(Math.random() * 1e6), firmwareVersion: '1.2.21', buildId: 'dev', buildNumber: 0,
    runtimePhase: 'ready', configValid: true, outputReady: true, projectId: s.projectId, projectRevision: 4,
    projectFingerprint: 'f'.repeat(64), projectHead: 'a'.repeat(64), streaming: s.streaming, maxMilliamps: s.maxMilliamps,
    led: { pixels: 8, type: 'WS2812B', colorOrder: 'GRB', maxMilliamps: s.maxMilliamps, brightnessLimit: s.brightnessLimit },
    capabilities: { frameReadback: 1 }, crash: { bootCount: 5, count: s.crashes, kept: s.crashes, ...(s.crashes ? { lastReasonName: 'panic', lastUptimeMs: 7000 } : {}) },
  });
  const zones = [
    { id: 'a', ranges: [{ start: 0, count: 4 }], continuous: true },
    { id: 'b', ranges: [{ start: 4, count: 4 }], continuous: true, mirrorOf: 'a' },
  ];
  const routes = {
    '/api/status': () => status(),
    '/api/firmware-info': () => ({ piece: { name: 'Bench' }, ledType: 'WS2812B', outputColor: { order: 'GRB' } }),
    '/api/wiring/status': () => ({ outputs: [{ pin: 18, pixels: 8 }] }),
    '/api/patterns': () => ({ patterns: s.looks, currentId: s.currentId }),
    '/api/zones': () => ({ zones }),
    '/api/client-pattern': () => ({}),
    '/api/client-playlist': () => ({ playlist: [] }),
    '/api/update/status': () => ({ state: 'idle' }),
    '/api/crash-log': () => ({ ok: true, total: s.crashes, kept: s.crashes, records: Array.from({ length: s.crashes }, () => ({ reason: 'panic' })) }),
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'POST') s.posts.push({ path: url.pathname, body, origin: req.headers.origin });
      if (s.down > 0 && url.pathname.startsWith('/api/') && req.method === 'GET') { s.down -= 1; return json(503, { ok: false }); }
      if (req.method === 'GET' && url.pathname === '/api/frame') {
        const start = Number(url.searchParams.get('start')); const count = Number(url.searchParams.get('count'));
        const px = new Uint8Array(24).fill(0);
        for (let i = 0; i < 4; i += 1) { px.set([10 * i, 5, 9], i * 3); px.set([10 * i, 5, 9], (i + 4) * 3); }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(Buffer.from(frameBytes(px.subarray(start * 3, (start + count) * 3), { streaming: s.streaming })));
      }
      if (req.method === 'GET') return routes[url.pathname] ? json(200, routes[url.pathname]()) : json(404, { ok: false });
      if (url.pathname === '/api/owner/capability') {
        if (req.headers.origin !== `http://${req.headers.host}`) return json(403, { ok: false, error: 'origin is not allowed' });
        return json(200, { ok: true, capability: 'cap-1', cardId: body.cardId, bootId: body.bootId });
      }
      if (url.pathname === '/api/stream/lease') {
        if (body.capability !== 'cap-1' || body.host !== req.headers.host) return json(403, { ok: false, error: 'owner capability rejected for stream lease' });
        s.lease = 'lease-1'; s.seq = 1; s.streaming = true;
        return json(200, { ok: true, leaseId: s.lease, nextSequence: 1, expiresInMs: 1000 });
      }
      if (url.pathname === '/api/stream/frame') {
        if (body.leaseId !== s.lease || body.sequence !== s.seq) return json(409, { ok: false, error: 'sequence is not nextSequence' });
        s.seq += 1; s.streaming = true; s.streamRequests += 1;
        return json(200, { ok: true, nextSequence: s.seq, expiresInMs: 1000 });
      }
      if (url.pathname === '/api/stream/stop') { s.lease = null; s.streaming = false; return json(200, { ok: true, stopped: true }); }
      if (url.pathname === '/api/reboot') { s.bootId = `boot-${s.posts.length}`; s.down = rebootDownPolls; return json(200, { ok: true }); }
      if (url.pathname === '/api/config') { s.looks = body.looks; s.fixed.push(body); return json(200, { ok: true }); }
      return json(404, { ok: false });
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { s, host: `127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) };
}

// virtual clock: sleeping advances it, so a 3 s stream takes no real time
function clock() {
  let t = 1_700_000_000_000;
  return { now: () => t, sleep: async ms => { t += ms; } };
}

function harness(fake, extra = {}) {
  const c = clock();
  const station = { 'bench-lan': { ok: true, detail: '' }, 'bench-approved': { ok: true, cards: [CARD] }, 'bench-usb': { ok: false }, 'test-profile': { ok: false } };
  const proc = new EventEmitter();
  proc.exitCodes = [];
  proc.exit = code => proc.exitCodes.push(code);
  return {
    options: { host: fake.host, holdsTestCard: false, only: [], timeoutMs: 5000 },
    deps: {
      http: createCardHttp(fake.host, { timeoutMs: 5000 }),
      stationCheck: async () => station,
      proofs: PROOFS, now: c.now, sleep: c.sleep, writeBackup: () => '/tmp/bench-backup.json', proc, log: () => {},
      ...extra,
    },
    station, proc, clock: c,
  };
}

test('every proof passes against a healthy fake card; hands proofs are skipped with instructions', async () => {
  const fake = await startFakeCard();
  try {
    const h = harness(fake);
    const report = await runBench(h.options, h.deps);
    const byId = Object.fromEntries(report.proofs.map(p => [p.id, p]));
    for (const id of ['card-status', 'wall-check', 'stream-timing', 'restart-recovery', 'crash-record']) assert.equal(byId[id].status, 'pass', `${id}: ${byId[id].detail}`);
    assert.equal(byId['hands-power-pull'].status, 'skip');
    assert.match(byId['hands-power-pull'].detail, /needs a person.*Unplug the card/);
    assert.match(byId['hands-wifi-rollback'].detail, /bench:rig/);
    assert.equal(report.restore.ok, true, report.restore.detail);
    assert.equal(report.exitCode, 0);
    assert.match(byId['stream-timing'].detail, /released in \d+ ms/);
    assert.ok(fake.s.streamRequests >= 20, 'streamed for about 3 s of virtual time');
    assert.equal(fake.s.streaming, false);
    assert.ok(fake.s.posts.every(p => p.origin === `http://${fake.host}`), 'sent the card its own origin');
    assert.match(renderText(report), /GREEN/);
  } finally { await fake.close(); }
});

test('skip logic: unmet needs skip with the reason, never fail; proofs with met needs still run', async () => {
  const ran = [];
  const proofs = [
    { id: 'p-browser', title: 'b', needs: ['card', 'studio-browser'], run: async () => { ran.push('p-browser'); return { pass: true, detail: '' }; } },
    { id: 'p-usb', title: 'u', needs: ['usb'], run: async () => { ran.push('p-usb'); return { pass: true, detail: '' }; } },
    { id: 'p-card', title: 'c', needs: ['card'], run: async () => { ran.push('p-card'); return { pass: true, detail: 'ok' }; } },
  ];
  assert.match(unmetNeeds(proofs[0], { card: true }), /Studio test browser/);
  assert.equal(unmetNeeds(proofs[2], { card: true }), null);
  const fake = await startFakeCard();
  try {
    const h = harness(fake, { proofs });
    h.station['test-profile'] = { ok: true };
    const report = await runBench(h.options, h.deps);
    assert.deepEqual(report.proofs.map(p => p.status), ['pass', 'skip', 'pass']);
    assert.deepEqual(ran, ['p-browser', 'p-card']);
    assert.match(report.proofs[1].detail, /USB/);
    assert.equal(report.summary.fail, 0);
  } finally { await fake.close(); }
});

test('a proof that reports a skip, throws, or fails is recorded as such and the run goes red only for fail', async () => {
  const proofs = [
    { id: 's', title: 's', needs: ['card'], run: async () => ({ skip: 'no recorder' }) },
    { id: 't', title: 't', needs: ['card'], run: async () => { throw new Error('boom'); } },
  ];
  const fake = await startFakeCard();
  try {
    const h = harness(fake, { proofs });
    const report = await runBench(h.options, h.deps);
    assert.deepEqual(report.proofs.map(p => p.status), ['skip', 'fail']);
    assert.match(report.proofs[1].detail, /threw: boom/);
    assert.equal(report.exitCode, 1);
  } finally { await fake.close(); }
});

test('preflight stops with a plain reason and touches nothing: unreachable, unapproved, wrong card, unheld test card', async () => {
  const fake = await startFakeCard();
  try {
    let h = harness(fake);
    h.station['bench-lan'] = { ok: false, detail: 'did not answer' };
    let r = await runBench(h.options, h.deps);
    assert.match(r.stopped, /not reachable.*did not answer/); assert.equal(r.exitCode, 2);

    h = harness(fake);
    h.station['bench-approved'] = { ok: false, detail: 'No approval file' };
    r = await runBench(h.options, h.deps);
    assert.match(r.stopped, /not approved for writes: No approval file/);

    h = harness(fake);
    h.station['bench-lan'] = { ok: true, cardId: 'lw-aaaaaaaaaaaa' };
    h.station['bench-approved'] = { ok: true, cards: ['lw-aaaaaaaaaaaa', CARD] };
    r = await runBench(h.options, h.deps);
    assert.match(r.stopped, /card changed/);
    assert.equal(fake.s.posts.length, 0);

    h = harness(fake);
    h.station['bench-approved'] = { ok: true, cards: ['lw-aaaaaaaaaaaa'] };
    r = await runBench(h.options, h.deps);
    assert.match(r.stopped, /not named in approval\.json/);
    assert.equal(fake.s.posts.length, 0);
  } finally { await fake.close(); }
  const bench = await startFakeCard({ cardId: BENCH_CARD_ID });
  try {
    const h = harness(bench);
    h.station['bench-approved'] = { ok: true, cards: [BENCH_CARD_ID] };
    let r = await runBench(h.options, h.deps);
    assert.match(r.stopped, /--i-hold-the-test-card/);
    assert.equal(bench.s.posts.length, 0);
    h.options.holdsTestCard = true;
    r = await runBench(h.options, h.deps);
    assert.equal(r.stopped, null);
  } finally { await bench.close(); }
});

test('restore always runs: after a failing proof, after a project write (put back from the backup), and it says so when it cannot', async () => {
  const fake = await startFakeCard();
  try {
    const writes = { id: 'w', title: 'w', needs: ['card'], run: async ctx => { await ctx.http.post('/api/config', { looks: [{ id: 'aurora', brightness: 0.1 }] }); throw new Error('failed after writing'); } };
    const h = harness(fake, { proofs: [writes] });
    const report = await runBench(h.options, h.deps);
    assert.equal(report.proofs[0].status, 'fail');
    assert.equal(report.restore.rewroteProject, true);
    assert.equal(report.restore.ok, true, report.restore.detail);
    assert.deepEqual(fake.s.looks, [{ id: 'aurora', brightness: 0.3 }], 'the card holds its own looks again');
  } finally { await fake.close(); }

  const drift = await startFakeCard();
  try {
    // changes the card without going through the runner's write path: restore must notice
    const sneaky = { id: 'x', title: 'x', needs: ['card'], run: async () => { drift.s.currentId = 'other'; drift.s.looks = [{ id: 'other', brightness: 0.3 }]; return { pass: true, detail: '' }; } };
    const h = harness(drift, { proofs: [sneaky] });
    const report = await runBench(h.options, h.deps);
    assert.equal(report.restore.ok, false);
    assert.match(report.restore.detail, /differs/);
    assert.equal(report.exitCode, 1);
  } finally { await drift.close(); }
});

test('Ctrl-C mid-proof: stream released, card restored and verified, report handed over, exit 130', async () => {
  const fake = await startFakeCard();
  try {
    const h = harness(fake);
    const interrupted = [];
    h.deps.onInterrupt = r => interrupted.push(r);
    const streamProof = PROOFS.find(p => p.id === 'stream-timing');
    let fired = false;
    const original = h.deps.sleep;
    h.deps.proofs = [{
      ...streamProof,
      run: ctx => streamProof.run({ ...ctx, sleep: async ms => { await original(ms); if (!fired && fake.s.streaming) { fired = true; h.proc.emit('SIGINT'); await new Promise(r => setTimeout(r, 200)); } } }),
    }];
    const report = await runBench(h.options, h.deps);
    assert.equal(fired, true);
    assert.equal(fake.s.streaming, false, 'the stream was released');
    assert.equal(interrupted.length, 1);
    assert.equal(interrupted[0].interrupted, 'SIGINT');
    assert.equal(interrupted[0].restore.ok, true, interrupted[0].restore?.detail);
    assert.deepEqual(h.proc.exitCodes, [130]);
    assert.equal(h.proc.listenerCount('SIGINT'), 0, 'handlers removed when the run ends');
    assert.ok(report.restore);
  } finally { await fake.close(); }
});

test('brightness guard: refuses anything above the limit read at the start, any pixel above the bench level, and an unreadable baseline', () => {
  const guard = createGuard(readLimits({ led: { brightnessLimit: 0.35, maxMilliamps: 2000 } }));
  assert.equal(guard.check('/api/config', { led: { brightnessLimit: 0.35, maxMilliamps: 2000 }, looks: [{ brightness: 0.2 }] }), true);
  assert.throws(() => guard.check('/api/config', { looks: [{ brightness: 0.36 }] }), /above the card's brightness limit 0.35/);
  assert.throws(() => guard.check('/api/config', { led: { brightnessLimit: 0.5 } }), /brightness limit/);
  assert.throws(() => guard.check('/api/control', { brightnessScale: 1 }), /Refused/);
  assert.throws(() => guard.check('/api/config', { led: { maxMilliamps: 2001 } }), /above the card's power cap 2000/);
  assert.equal(guard.check('/api/stream/frame', { pixels: ['0a0a0a'] }), true);
  assert.throws(() => guard.check('/api/stream/frame', { pixels: ['ffffff'] }), new RegExp(`${MAX_STREAM_CHANNEL}/255`));
  assert.throws(() => guard.check('/api/stream/frame', { pixels: ['nonsense'] }), /brighter/);
  const blind = createGuard(readLimits({}));
  assert.throws(() => blind.check('/api/config', { led: { maxMilliamps: 100 } }), /not readable/);
  assert.equal(blind.check('/api/reboot', {}), true);
});

test('a write the guard refuses never reaches the card, and the limits are verified unchanged at the end', async () => {
  const fake = await startFakeCard();
  try {
    const greedy = { id: 'g', title: 'g', needs: ['card'], run: async ctx => { await ctx.http.post('/api/config', { looks: [{ id: 'aurora', brightness: 0.9 }] }); return { pass: true, detail: '' }; } };
    const h = harness(fake, { proofs: [greedy] });
    const report = await runBench(h.options, h.deps);
    assert.equal(report.proofs[0].status, 'fail');
    assert.match(report.proofs[0].detail, /Refused/);
    assert.equal(fake.s.fixed.length, 0);
    assert.deepEqual(report.limits.before, report.limits.after);
    assert.match(report.restore.detail, /brightness limit and power cap unchanged/);
  } finally { await fake.close(); }

  const changed = await startFakeCard();
  try {
    const raise = { id: 'r', title: 'r', needs: ['card'], run: async () => { changed.s.brightnessLimit = 0.6; return { pass: true, detail: '' }; } };
    const h = harness(changed, { proofs: [raise] });
    const report = await runBench(h.options, h.deps);
    assert.equal(report.restore.ok, false);
    assert.match(report.restore.detail, /limit changed: brightnessLimit 0.35 -> 0.6/);
  } finally { await changed.close(); }
});

test('real proofs go red on a bad card: slow release and a new crash', async () => {
  const slow = await startFakeCard();
  try {
    const h = harness(slow, { proofs: PROOFS.filter(p => p.id === 'stream-timing') });
    // the card ignores stop: still streaming 2 s later
    const origPost = h.deps.http.post;
    h.deps.http = { ...h.deps.http, host: slow.host, get: h.deps.http.get, getBytes: h.deps.http.getBytes, post: async (path, body) => (path === '/api/stream/stop' ? { ok: true } : origPost(path, body)) };
    const report = await runBench(h.options, h.deps);
    assert.equal(report.proofs[0].status, 'fail');
    assert.match(report.proofs[0].detail, /still streaming/);
  } finally { await slow.close(); }

  const crashy = await startFakeCard({ crashes: 2 });
  try {
    const h = harness(crashy, { proofs: PROOFS.filter(p => p.id === 'crash-record') });
    let report = await runBench(h.options, h.deps);
    assert.equal(report.proofs[0].status, 'pass');
    assert.match(report.proofs[0].detail, /2 on record \(last reason panic, uptime 7 s/);
    const grow = { ...PROOFS.find(p => p.id === 'crash-record') };
    h.deps.proofs = [{ id: 'cause', title: 'c', needs: ['card'], run: async () => { crashy.s.crashes = 3; return { pass: true, detail: '' }; } }, grow];
    report = await runBench(h.options, h.deps);
    assert.equal(report.proofs[1].status, 'fail');
    assert.match(report.proofs[1].detail, /rose from 2/);
  } finally { await crashy.close(); }
});

test('arguments and host resolution: stored IP before lightweaver.local, flag and env first', () => {
  assert.equal(resolveHost({ flag: '10.0.0.5', env: { LW_BENCH_HOST: 'x' } }), '10.0.0.5');
  assert.equal(resolveHost({ env: { LW_BENCH_HOST: 'x.local' } }), 'x.local');
  assert.equal(resolveHost({ benchJson: { host: '192.168.18.99' } }), '192.168.18.99');
  assert.equal(resolveHost({ approvalJson: { cards: [{ id: CARD, ip: '192.168.18.71' }] } }), '192.168.18.71');
  assert.equal(resolveHost({}), '192.168.18.70');
  const o = parseBenchArgs(['--host', 'h', '--only', 'a,b', '--i-hold-the-test-card'], {});
  assert.deepEqual([o.host, o.only, o.holdsTestCard, o.timeoutMs], ['h', ['a', 'b'], true, 15000]);
  assert.equal(parseBenchArgs([], { LW_BENCH_TIMEOUT_MS: '20000' }).timeoutMs, 20000);
  assert.throws(() => parseBenchArgs(['--nope']), /Unknown option/);
  assert.throws(() => parseBenchArgs(['--host']), /needs a value/);
});
