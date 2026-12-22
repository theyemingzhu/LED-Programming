// Proof for the bench rig's pure logic and orchestration, against a fake card.
// No serial port, no network, no real card.  node --test scripts/bench-rig.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveBenchUsbPort, writeBenchRequest } from './bench-rig.mjs';
import {
  PHYSICAL_TEST_CARD, assertBodySafe, buildPlan, checkCardAllowed, compareBackups,
  limitsOf, parseArgs, reconstructConfigBody, renderReport, runRig, takeBackup, validateOptions,
} from './bench-rig-lib.mjs';

test('a single enumerated CH340 releases the Windows control lines, without choosing between cards', () => {
  const uart = { path: 'COM7', vendorId: '1A86', productId: '7523' };
  const native = { path: 'COM8', vendorId: '303a', productId: '1001' };
  const other = { path: 'COM3' };
  assert.deepEqual(resolveBenchUsbPort([other, uart], '', 'win32'), { path: 'COM7', releaseLines: true });
  assert.deepEqual(resolveBenchUsbPort([native, uart], 'com8', 'win32'), { path: 'COM8', releaseLines: false });
  assert.deepEqual(resolveBenchUsbPort([], '/dev/bench', 'linux'), { path: '/dev/bench', releaseLines: false });
  assert.throws(() => resolveBenchUsbPort([uart, native], '', 'win32'), /Multiple/);
  assert.throws(() => resolveBenchUsbPort([other], '', 'win32'), /No matching/);
  assert.throws(() => resolveBenchUsbPort([uart], 'COM8', 'win32'), /No matching/);
});

test('paced serial frames preserve multibyte names exactly and stop after timeout', async () => {
  const request = { command: 'provision', id: 'a'.repeat(26), ssid: '星光', expectedCardId: 'lw-0123456789ab', expectedBuildId: '1'.repeat(40) };
  const chunks = [], waits = [];
  await writeBenchRequest(request, bytes => chunks.push(bytes), () => true, ms => waits.push(ms));
  assert.ok(chunks.length > 2 && chunks.every(b => b.length <= 64));
  assert.equal(Buffer.concat(chunks).toString('utf8'), `\n${JSON.stringify(request)}\n`);
  assert.deepEqual(waits, Array(chunks.length - 1).fill(20));
  chunks.length = 0;
  let active = true;
  await writeBenchRequest(request, bytes => chunks.push(bytes), () => active, () => { active = false; });
  assert.equal(chunks.length, 1);
});

const CARD = 'lw-0123456789ab';
const opts = (extra = []) => parseArgs(['--card', CARD, '--host', 'fake', ...extra], {});

function fakeCard({ failSaveReadback = false, neverReboots = false, noRollback = false } = {}) {
  const state = {
    bootId: 'boot-1', posts: [], wifiSsid: 'GalleryNet', brightness: 0.5, maxMilliamps: 2000, onWrongWifi: false,
  };
  const status = () => ({
    cardId: CARD, bootId: state.bootId, uptimeMs: Math.random(), projectId: 'piece-1', projectRevision: 4,
    projectFingerprint: 'f'.repeat(64), maxMilliamps: state.maxMilliamps,
    wifi: { ssid: state.onWrongWifi && noRollback ? '' : state.wifiSsid, transport: state.onWrongWifi && noRollback ? 'ap' : 'station' },
  });
  const routes = {
    '/api/status': status,
    '/api/firmware-info': () => ({ piece: { name: 'Bench' }, ledType: 'WS2812B', outputColor: { order: 'GRB' }, buildId: 'dev' }),
    '/api/wiring/status': () => ({ outputs: [{ pin: 18, pixels: 41 }] }),
    '/api/patterns': () => ({ patterns: [{ id: 'aurora', brightness: state.brightness }] }),
    '/api/zones': () => ({ zones: [{ id: 'all', brightness: 0.4 }] }),
    '/api/client-pattern?patternId=aurora': () => ({ cardId: CARD, patternId: 'aurora', tuning: {} }),
    '/api/client-playlist': () => ({ playlist: [] }),
    '/api/update/status': () => ({ state: 'idle' }),
  };
  const http = {
    async get(_host, path) {
      if (!routes[path]) throw new Error('404');
      if (failSaveReadback && state.posts.length && path === '/api/patterns') return { patterns: [{ id: 'aurora', brightness: 0.1 }] };
      return routes[path]();
    },
    async post(_host, path, body) {
      state.posts.push({ path, body });
      if (path === '/api/reboot' && !neverReboots) state.bootId = 'boot-2';
      return { ok: true };
    },
  };
  let t = 0;
  const usb = {
    hellos: 0, provisions: [],
    async hello() { usb.hellos += 1; return { cardId: CARD, bootId: state.bootId, firmwareVersion: '1.2.21', buildId: state.flashed ? 'dev' : 'abc', buildNumber: state.flashed ? 0 : 99 }; },
    async provision(_hello, ssid, password) { usb.provisions.push({ ssid, password }); state.onWrongWifi = true; },
  };
  const deps = {
    http, usb, state,
    flash: async () => { state.flashed = true; },
    sleep: async ms => { t += ms; },
    now: () => t,
    random: () => 0.123456789,
    configBody: () => ({}),
    writeBackup: () => '/tmp/backup.json',
  };
  return deps;
}

test('refuses a missing --card and a malformed one', () => {
  assert.throws(() => validateOptions(parseArgs([], {})), /--card .* is required/);
  assert.throws(() => validateOptions(parseArgs(['--card', 'lw-xyz'], {})), /not a card id/);
});

test('allowlist: unlisted card refused, env list accepted, test card needs the hold flag', () => {
  assert.throws(() => checkCardAllowed('lw-aaaaaaaaaaaa', opts()), /not on the allowlist/);
  const viaEnv = parseArgs(['--card', CARD], { LW_BENCH_CARDS: 'lw-aaaaaaaaaaaa' });
  assert.doesNotThrow(() => checkCardAllowed('lw-aaaaaaaaaaaa', viaEnv));
  const gallery = parseArgs(['--card', PHYSICAL_TEST_CARD], {});
  assert.throws(() => checkCardAllowed(PHYSICAL_TEST_CARD, gallery), /physical test card/);
  assert.doesNotThrow(() => checkCardAllowed(PHYSICAL_TEST_CARD, parseArgs(['--card', PHYSICAL_TEST_CARD, '--i-hold-the-test-card'], {})));
});

test('guards refuse brightness or power cap above the backup, and unprovable numbers', () => {
  const backup = { endpoints: { '/api/status': { ok: true, body: { maxMilliamps: 2000 } }, '/api/patterns': { ok: true, body: { patterns: [{ brightness: 0.5 }] } } } };
  assert.equal(assertBodySafe({ looks: [{ brightness: 0.5 }], led: { maxMilliamps: 2000 } }, backup), true);
  assert.throws(() => assertBodySafe({ looks: [{ brightness: 0.51 }] }, backup), /brightness 0.51, above/);
  assert.throws(() => assertBodySafe({ led: { maxMilliamps: 2001 } }, backup), /power cap 2001, above/);
  assert.throws(() => assertBodySafe({ brightness: 0.1 }, { endpoints: {} }), /holds none to compare/);
  assert.deepEqual(limitsOf({ a: [{ brightness: 0.2 }, { brightness: 0.9 }] }), { brightness: 0.9, maxMilliamps: null });
});

test('plan: flash and rollback steps appear only when asked; dry run writes nothing', async () => {
  assert.deepEqual(buildPlan(opts()).map(s => s.id), ['hello', 'backup', 'save', 'restart', 'restore']);
  assert.deepEqual(buildPlan(opts(['--flash', '--wifi-rollback'])).map(s => s.id), ['hello', 'backup', 'flash', 'save', 'restart', 'wifi-rollback', 'restore']);
  const deps = fakeCard();
  const result = await runRig(opts(['--dry-run']), deps);
  assert.equal(result.dryRun, true);
  assert.equal(deps.usb.hellos, 0);
  assert.equal(deps.state.posts.length, 0);
});

test('comparison ignores volatile counters and build identity, catches real change', () => {
  const a = { endpoints: { '/api/status': { ok: true, body: { uptimeMs: 1, bootId: 'x', projectId: 'p', buildId: 'a' } } } };
  const b = { endpoints: { '/api/status': { ok: true, body: { uptimeMs: 9, bootId: 'y', projectId: 'p', buildId: 'dev' } } } };
  assert.deepEqual(compareBackups(a, b), []);
  b.endpoints['/api/status'].body.projectId = 'q';
  assert.deepEqual(compareBackups(a, b), ['/api/status projectId']);
});

test('reconstruction needs a project and readable parts, otherwise says why', () => {
  assert.match(reconstructConfigBody({ endpoints: {} }).reason, /not readable/);
  const blank = { endpoints: { '/api/status': { ok: true, body: { projectId: '' } }, '/api/firmware-info': { ok: true, body: {} } } };
  assert.match(reconstructConfigBody(blank).reason, /no project/);
});

test('green run: save, restart, restore all pass and every post stays within backup limits', async () => {
  const deps = fakeCard();
  const result = await runRig(opts(), deps);
  assert.equal(result.failed, false, JSON.stringify(result.steps));
  assert.deepEqual(result.steps.map(s => s.id), ['hello', 'backup', 'save', 'restart', 'restore']);
  const configPosts = deps.state.posts.filter(p => p.path === '/api/config');
  assert.equal(configPosts.length, 2, 'save test and restore');
  assert.equal(limitsOf(configPosts[0].body).maxMilliamps, 2000);
  assert.match(renderReport(result), /Verdict: GREEN/);
});

test('flash step requires buildId dev', async () => {
  const deps = fakeCard();
  const result = await runRig(opts(['--flash']), deps);
  assert.equal(result.steps.find(s => s.id === 'flash').ok, true);
  const bad = fakeCard();
  bad.flash = async () => {}; // flash "did nothing", card still reports a release build
  const failed = await runRig(opts(['--flash']), bad);
  assert.equal(failed.failed, true);
  assert.match(failed.steps.at(-1).detail, /expected "dev"/);
  assert.equal(bad.state.posts.length, 0, 'nothing written after a failed flash');
});

test('a card not on the allowlist is refused before any HTTP or write', async () => {
  const deps = fakeCard();
  deps.usb.hello = async () => ({ cardId: 'lw-aaaaaaaaaaaa', bootId: 'b', buildId: 'x' });
  const result = await runRig(opts(), deps);
  assert.equal(result.failed, true);
  assert.equal(deps.state.posts.length, 0);
});

test('save read-back that differs fails and is reported', async () => {
  const result = await runRig(opts(), fakeCard({ failSaveReadback: true }));
  assert.equal(result.failed, true);
  assert.match(result.steps.find(s => s.id === 'save').detail, /read-back differs/);
});

test('restart that never changes bootId fails after 30 s', async () => {
  const result = await runRig(opts(), fakeCard({ neverReboots: true }));
  assert.equal(result.steps.find(s => s.id === 'restart').ok, false);
});

test('wifi rollback: wrong password sent for the same SSID; passes when the old network returns', async () => {
  const deps = fakeCard();
  const result = await runRig(opts(['--wifi-rollback']), deps);
  assert.equal(result.failed, false, JSON.stringify(result.steps));
  assert.equal(deps.usb.provisions[0].ssid, 'GalleryNet');
  assert.ok(deps.usb.provisions[0].password.length >= 8);
  assert.doesNotMatch(renderReport(result), /lw-bench-wrong/, 'the password never reaches the report');
  const stuck = await runRig(opts(['--wifi-rollback']), fakeCard({ noRollback: true }));
  assert.equal(stuck.steps.find(s => s.id === 'wifi-rollback').ok, false);
});

test('a body that raises the power cap is never posted', async () => {
  const deps = fakeCard();
  deps.configBody = () => ({ led: { maxMilliamps: 20000 } });
  const result = await runRig(opts(['--config-body', 'x.json']), deps);
  assert.equal(result.failed, true);
  assert.equal(deps.state.posts.filter(p => p.path === '/api/config').length, 0);
});

test('CLI --dry-run prints the plan and exits 0 without a card', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./bench-rig.mjs', import.meta.url)), '--card', CARD, '--dry-run'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Bench rig plan/);
  const missing = spawnSync(process.execPath, [fileURLToPath(new URL('./bench-rig.mjs', import.meta.url))], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
});

// The bench card's own readback shape (lw-b0fe81f61b44, 2026-12-04): one
// output with five segments, the fifth reversed, and the card's control pins.
function realShapeBackup() {
  const ok = body => ({ ok: true, body });
  return {
    cardId: CARD,
    endpoints: {
      '/api/status': ok({
        cardId: CARD, projectId: 'bench-v1', projectRevision: 5, projectFingerprint: 'a'.repeat(64), maxMilliamps: 2000,
        led: { pixels: 41, type: 'WS2812B', colorOrder: 'RGB', outputGammaEnabled: false, outputGammaValue: 2.2, calibration: { red: 1, green: 1, blue: 1 }, maxMilliamps: 2000 },
      }),
      '/api/firmware-info': ok({
        piece: { id: 'bench-v1', name: 'Untitled Project' }, led: { brightnessLimit: 0.45 },
        outputs: [{ id: 'out1', pin: 18, pixels: 41, gpio: 18, count: 41, segments: [
          { id: 'bench-18-full', count: 11, direction: 'forward' }, { id: 'run-strip-2', count: 30, direction: 'reverse' },
        ] }],
        controls: { encoder: { a: 4, b: 5, press: 6, configuredAlternatePress: -1, effectiveAlternatePress: 0, rotateDirection: 'clockwise-brighter', brightnessStep: 18 }, previous: 7, next: 8, blackout: 9, statusLed: 2, brightnessAnalog: 10, manualBrightness: 1 },
      }),
      '/api/patterns': ok({
        startupPatternId: 'fire', playlist: { enabled: false, fadeMs: 1500, entries: [] },
        patterns: [{ id: 'fire', mode: 'combo', brightness: 1, zones: [{ id: 'strip-1', patternId: 'fire', brightness: 1 }] }],
      }),
      '/api/zones': ok({ syncZones: false, zones: [{ id: 'strip-1', patternId: 'fire', brightness: 1, ranges: [{ start: 0, count: 41 }] }] }),
    },
  };
}

test('reconstruction keeps segments, directions, controls, brightness limit and startup look', () => {
  const { body } = reconstructConfigBody(realShapeBackup());
  assert.deepEqual(body.led.outputs, [{ id: 'out1', pin: 18, pixels: 41, direction: 'mixed', segments: [
    { id: 'bench-18-full', count: 11, direction: 'forward' }, { id: 'run-strip-2', count: 30, direction: 'reverse' },
  ] }]);
  assert.equal(body.led.brightnessLimit, 0.45);
  assert.equal(body.led.maxMilliamps, 2000);
  assert.equal(body.controls.encoder.press, 6);
  assert.equal(body.controls.brightness, 10, 'the analog knob pin');
  assert.equal(body.startupPatternId, 'fire');
  assert.equal(body.syncZones, false);
  assert.deepEqual(body.playlist, { enabled: false, fadeMs: 1500, entries: [] });
  // The knob's pin number is not a light level, so the guard still passes.
  assert.equal(assertBodySafe(body, realShapeBackup()), true);
  assert.throws(() => assertBodySafe({led:{brightnessLimit:0.46}}, realShapeBackup()), /brightness limit 0.46, above/);
  assert.throws(() => assertBodySafe({led:{brightnessLimit:0.1}}, {endpoints:{}}), /holds none/);
});

test('backup reads each distinct pattern by ID and detects lost tuning or a wrong reply', async () => {
  const calls = [];
  let tuning = 0.3;
  const http = { async get(host, path) {
    calls.push(path);
    if (path === '/api/status') return {cardId: CARD};
    if (path === '/api/patterns') return { patterns: [{id: 'a&b'}, {id: 'blue'}, {id: 'a&b'}] };
    if (path.endsWith('=a%26b')) return {cardId: CARD, patternId: 'a&b', tuning};
    if (path.endsWith('=blue')) return {cardId: 'lw-000000000000', patternId: 'blue'};
    return {};
  } };
  const before = await takeBackup(http, 'fake');
  assert.deepEqual(calls.filter(p => p.startsWith('/api/client-pattern')), [
    '/api/client-pattern?patternId=a%26b', '/api/client-pattern?patternId=blue',
  ]);
  assert.equal(before.endpoints['/api/client-pattern?patternId=blue'].ok, false);
  tuning = 0.7;
  assert.deepEqual(compareBackups(before, await takeBackup(http, 'fake')), ['/api/client-pattern?patternId=a%26b tuning']);
});

test('--backup writes nothing; --restore posts the backup, refuses another card, and compares', async () => {
  assert.throws(() => validateOptions(opts(['--backup', '--restore', 'x.json'])), /separate runs/);
  assert.throws(() => validateOptions(opts(['--restore', 'x.json', '--flash'])), /on their own/);

  const backupRun = fakeCard();
  const backed = await runRig(opts(['--backup']), backupRun);
  assert.deepEqual(backed.steps.map(s => [s.id, s.ok]), [['hello', true], ['backup', true]]);
  assert.equal(backupRun.state.posts.length, 0);

  const deps = fakeCard();
  const saved = await (async () => { const r = await runRig(opts(['--backup']), fakeCard()); return { ...r.backup, cardId: CARD }; })();
  deps.readBackup = () => saved;
  const restored = await runRig(opts(['--restore', 'saved.json']), deps);
  assert.equal(restored.failed, false, JSON.stringify(restored.steps));
  assert.deepEqual(restored.steps.map(s => s.id), ['hello', 'backup', 'restore']);
  assert.equal(deps.state.posts.filter(p => p.path === '/api/config').length, 1);

  const other = fakeCard();
  other.readBackup = () => ({ ...saved, cardId: 'lw-aaaaaaaaaaaa' });
  const refused = await runRig(opts(['--restore', 'saved.json']), other);
  assert.equal(refused.failed, true);
  assert.match(refused.steps.at(-1).detail, /not lw-0123456789ab/);
  assert.equal(other.state.posts.length, 0);
});

test('comparison ignores revision hashes the card mints on every write, not numbered revisions', () => {
  const a = { endpoints: { '/api/client-playlist': { ok: true, body: { revision: 'f'.repeat(64), entries: [] } },
    '/api/patterns': { ok: true, body: { patterns: [{ id: 'fire', savedControlsRevision: 'a'.repeat(64) }] } },
    '/api/status': { ok: true, body: { projectRevision: 5 } } } };
  const b = { endpoints: { '/api/client-playlist': { ok: true, body: { revision: '9'.repeat(64), entries: [] } },
    '/api/patterns': { ok: true, body: { patterns: [{ id: 'fire', savedControlsRevision: 'b'.repeat(64) }] } },
    '/api/status': { ok: true, body: { projectRevision: 5 } } } };
  assert.deepEqual(compareBackups(a, b), []);
  b.endpoints['/api/status'].body.projectRevision = 6;
  assert.deepEqual(compareBackups(a, b), ['/api/status projectRevision']);
});

test('changing the measured LED show time alone is not a failed restore', () => {
  const backup = (us, gamma = 1) => ({endpoints:{'/api/status':{ok:true,body:{
    lwOutput:{timing:{showMaxUs:us},gammaValue:gamma},
  }}}});
  assert.deepEqual(compareBackups(backup(14144), backup(15000)), []);
  assert.deepEqual(compareBackups(backup(14144), backup(15000, 2)), ['/api/status lwOutput.gammaValue']);
});

test('Wi-Fi elapsed times can change across boots, saved network settings cannot', () => {
  const backup = (ms, ssid) => ({ endpoints: { '/api/status': { ok: true, body: {
    wifi: {lastAttemptMs:ms, lastBindingAttemptMs:ms, phaseStartedMs:ms, ssid},
  } } } });
  assert.deepEqual(compareBackups(backup(1,'bench'), backup(2,'bench')), []);
  assert.deepEqual(compareBackups(backup(1,'bench'), backup(2,'other')), ['/api/status wifi.ssid']);
});

test('only a proven reboot may reset control counters and the live tuning session', () => {
  const b = (bootId, n, pin=8) => ({ endpoints:{
    '/api/status':{ok:true,body:{bootId}},
    '/api/firmware-info':{ok:true,body:{controls:{eventCounts:{next:n},next:pin,lastEventAtMs:n,lastEvent:n?'next':'none'}}},
    '/api/zones':{ok:true,body:{lookTuning:{session:n}}},
  }});
  assert.equal(compareBackups(b('a',1),b('a',0)).length,4);
  assert.deepEqual(compareBackups(b('a',1),b('b',0)),[]);
  assert.deepEqual(compareBackups(b('a',1),b('b',0,9)),['/api/firmware-info controls.next']);
});

test('compareBackups ignores live memory, frame rate and stream readings', () => {
  const read = (extra) => ({ endpoints: { '/api/status': { ok: true, body: { projectId: 'p', brightness: 115, ...extra } } } });
  const a = read({ memory: { internalFree: 150388, loopStackMinFree: 6632 }, fps: 30, frameSource: 'studio', studioStream: true });
  const b = read({ memory: { internalFree: 149196, loopStackMinFree: 6600 }, fps: 28, frameSource: 'pattern', studioStream: false });
  assert.deepEqual(compareBackups(a, b), []);
  assert.deepEqual(compareBackups(a, read({ memory: {}, brightness: 200 })), ['/api/status brightness']);
});
