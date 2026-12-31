import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearCardActionTrail, formatCardActionTrail, readCardActionTrail } from './cardActionTrail.js';
import { beginEditorSave, storedByCard } from './editorTrail.js';
import { createDefaultProject } from './projectModel.js';
import { createProjectEnvelope } from './projectRepository.js';
import { layoutBackupFromProject, readCardLayoutBackup } from './cardLayoutBackup.js';
import { saveInstalledLayoutBackup } from './installedLayoutBackup.js';
import { createTransportAuthority } from './cardTransport.js';
import { normalizeCardProjectEvidence, persistCardIdentity } from './cardIdentity.js';
import { createCardLink, deferPassiveLayoutRead, keepRestartLayoutHost, reduceCardLink } from './cardLink.js';
import { discoverCardStatus, recordStatusRead } from './cardConnection.js';

// Use the same shared read as Patterns, including a read begun by another
// consumer before the verified configuration receipt arrives.
function pickup() {
  const src = readFileSync(new URL('../v3/CardPickup.jsx', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export const EMPTY_CARD_BACKUP'), src.indexOf('export function useOpenCardProject'))
    .replaceAll('export ', '');
  return Function('readCardLayoutBackup', 'saveInstalledLayoutBackup', 'getCardLinkState',
    body + 'return { readCardBackupResult, saveCardBackupAfterInstall };')(
    readCardLayoutBackup, saveInstalledLayoutBackup, () => ({ disconnectGeneration: 1 }));
}

const cardId = 'lw-aabbccddeeff', projectId = 'private-piece', bootId = 'new-boot';
const link = { card: { id: cardId }, readiness: { cardId, projectId, bootId: 'old-boot', projectRevision: 1 } };
const config = { projectId, piece: { id: projectId }, projectRevision: 2, projectFingerprint: 'b'.repeat(16) };
function confirmed() {
  const id = beginEditorSave(link, 'pattern', true);
  return storedByCard(id, cardId, config, bootId);
}

async function exercise(fault, expected = fault ? 'timeout' : 'verified') {
  clearCardActionTrail();
  const api = pickup();
  const project = { ...createDefaultProject(), id: projectId, name: 'Private artwork title' };
  const old = createProjectEnvelope(layoutBackupFromProject(project), { localRevision: 1, source: { kind: 'browser' } });
  const status = { ...config, cardId, bootId, projectHead: old.contentHash, knownGoodProject: true, commandReady: true,
    capabilities: { ownerNoTouch: 1 } };
  const calls = [], chunks = [];
  let committed = false;
  const authority = {
    cardId, bootId, host: 'offline.invalid', transport: 'direct-lna', operationGeneration: 2, ownerSessionId: 'secret-session', readiness: status,
    ownerCapabilityRemainingMs: 55000, ownerCapabilityExpectedHead: status.projectHead,
    ownerCapability: fault === 'permission' ? '' : 'secret-proof',
    issueOwnerCapability({ signal }) {
      calls.push('permission');
      if (fault !== 'permission') throw new Error('Unexpected permission request');
      // A timed-out read sometimes surfaces as AbortError rather than
      // TimeoutError. Exercise the real deadline on this same shared request.
      return new Promise((_, reject) => {
        const guard = setTimeout(() => reject(new Error('No deadline')), 6000);
        signal.addEventListener('abort', () => {
          clearTimeout(guard);
          reject(new DOMException('Private artwork title', 'AbortError'));
        }, { once: true });
      });
    },
    advanceOwnerCapabilityHead(head) { this.ownerCapabilityExpectedHead = head; },
    async request(path, init) {
      const action = path.includes('/read?') ? (committed ? 'readback' : 'previous') : path.split('/').pop();
      calls.push(action);
      assert.equal(JSON.stringify(init.body || {}).includes('layoutCheck'), false);
      if (fault === action && expected === 'refused') throw Object.assign(new Error('Timeout private'), { status: 403 });
      if (fault === action) throw new DOMException('Private artwork title /secret-path', 'TimeoutError');
      if (action === 'status') return status;
      if (action === 'list') return [{ projectId, head: old.contentHash }];
      if (action === 'previous') return old;
      if (action === 'chunk') chunks.push(Buffer.from(init.body.data, 'base64'));
      if (action === 'commit') {
        committed = true;
        return { ok: true, head: init.body.contentHash, capabilityHeadAdvanced: true };
      }
      if (action === 'readback') return JSON.parse(Buffer.concat(chunks).toString());
      return { ok: true };
    },
  };
  const current = { card: link.card, readiness: status, disconnectGeneration: 1, host: authority.host };
  const report = confirmed();
  api.readCardBackupResult(current, authority);
  const result = await api.saveCardBackupAfterInstall({
    layoutCheck: report?.check, project, prepared: { cardId, config }, previousStatus: status, host: authority.host,
    linkState: () => current, getAuthority: () => authority, publish: () => {}, wait: async () => {},
  });
  report?.finish(result);
  const rows = readCardActionTrail().recent;
  assert.deepEqual(rows.map(e => e.step), ['start', 'verified', 'ok', 'layout']);
  const [,, saved, layout] = rows;
  assert.equal(saved.code, 'stored');
  for (const key of ['click', 'revision', 'projectId', 'bootId', 'cardId']) assert.equal(layout[key], saved[key], key);
  assert.equal(layout.layoutStage, fault || 'readback');
  assert.equal(layout.layoutResult, expected);
  const copy = formatCardActionTrail();
  assert.doesNotMatch(copy, /secret|private|offline\.invalid|aabbccddeeff|new-boot/i);
  assert.match(copy, /playback saved/i);
  assert.equal(result.ok, !fault, fault);
  return calls;
}

for (const fault of ['list', 'previous', 'preflight', 'begin', 'chunk', 'commit', 'readback', '']) {
  test('the same verified playback save reports the offline layout ' + (fault ? fault + ' timeout' : 'readback'), async () => {
    const calls = await exercise(fault);
    assert.equal(calls.filter(c => c === 'list').length, 1, 'one shared list');
    for (const operation of ['preflight', 'begin', 'commit']) assert.ok(calls.filter(c => c === operation).length <= 1);
    if (fault === 'previous') assert.ok(!calls.includes('preflight'));
    if (fault === 'chunk') assert.equal(calls.filter(c => c === 'chunk').length, 1);
    if (fault === 'readback') assert.equal(calls.filter(c => c === 'commit').length, 1);
  });
}

test('a timed-out permission request and a refused previous read are distinct, without a second call', async () => {
  assert.deepEqual(await exercise('permission'), ['permission', 'status']);
  assert.deepEqual(await exercise('previous', 'refused'), ['list', 'status', 'previous']);
  assert.match(formatCardActionTrail(), /request refused · reading the previous copy/i);
});

test('late layout receipts stay on the right action, require independent proof and respect Clear', () => {
  clearCardActionTrail();
  const first = confirmed(), second = confirmed();
  const saved = readCardActionTrail().recent.filter(e => e.code === 'stored');
  second.check.stage = 'private-stage';
  second.check.issue = 'verified';
  second.finish({ ok: true, error: 'secret' });
  first.check.stage = 'commit';
  first.finish({ ok: false, reason: 'private' });
  first.finish({ ok: true, verifiedHead: 'a'.repeat(64) });
  const events = readCardActionTrail().recent.filter(e => e.step === 'layout');
  assert.deepEqual(events.map(e => [e.click, e.layoutStage, e.layoutResult]), [
    [saved[1].click, undefined, 'unconfirmed'], [saved[0].click, 'commit', 'unconfirmed'],
  ]);
  assert.doesNotMatch(formatCardActionTrail(), /private|secret/);
  const last = confirmed();
  clearCardActionTrail();
  last.finish({ ok: false, reason: 'failed' });
  assert.deepEqual(readCardActionTrail().recent, []);
});

// A live transport can outlast both a verified layout commit and its grant.
// The firmware rejects a grant for the head seen only at initial connection.
async function movedHead(t, pause = '') {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const api = pickup();
  const envelope = createProjectEnvelope(layoutBackupFromProject({ ...createDefaultProject(), id: projectId }),
    { localRevision: 2, source: { kind: 'browser' } });
  const oldHead = 'a'.repeat(64), head = envelope.contentHash;
  const status = { ...config, cardId, bootId, projectHead: oldHead, capabilities: { ownerNoTouch: 1 } };
  const current = { host: 'offline.invalid', state: 'connected-direct', transport: 'direct', validatedBootId: bootId,
    card: { id: cardId }, readiness: status, operationGeneration: 3, disconnectGeneration: 1 };
  const calls = [];
  let resume, started;
  const gate = new Promise(resolve => { resume = resolve; });
  const paused = new Promise(resolve => { started = resolve; });
  let grant = 0;
  const authority = createTransportAuthority({ host: current.host, status, card: current.card, transport: 'direct-lna',
    link: { getState: () => current },
    fetchImpl: async (url, init) => {
      const request = new URL(url).pathname.split('/').pop();
      const expected = init.body ? JSON.parse(init.body).expectedProjectHead : init.headers['X-Lightweaver-Expected-Head'];
      const ok = expected === current.readiness.projectHead;
      calls.push([request, init.method || 'GET', ok]);
      const result = request === 'capability' ? { capability: 'grant-' + ++grant, cardId, bootId, expiresInMs: 60000 }
        : request === 'list' ? [{ projectId, head }] : envelope;
      if (request === pause && (calls.length === 2 || request === 'read')) {
        started();
        await gate;
      }
      return { ok, status: ok ? 200 : 409, json: async () => ok ? result : { error: 'card, boot, or project head changed' } };
    } });
  await authority.issueOwnerCapability({ commissioningProof: 'confirmed' });
  authority.advanceOwnerCapabilityHead(head);
  current.readiness = { ...status, projectHead: head };
  current.layoutBackup = { ...status, host: current.host, operationGeneration: 3, disconnectGeneration: 1, verifiedHead: head };
  now += 120000;
  assert.equal(authority.ownerCapability, '');
  const grants = t.mock.fn(authority.issueOwnerCapability);
  const reader = Object.create(authority, { issueOwnerCapability: { value: grants } });
  const read = (change = {}) => api.readCardBackupResult({ ...current, ...change }, reader);
  return { current, authority, head, read, calls, grants, paused, resume };
}

test('a later read on the same boot requests the verified newer layout head once and stays read-only', async t => {
  const f = await movedHead(t);
  const result = await f.read();
  assert.equal(result?.head, f.head);
  assert.equal((await f.read()).head, f.head);
  assert.deepEqual(f.calls, [['capability', 'POST', true], ['capability', 'POST', true], ['list', 'GET', true], ['read', 'GET', true]]);
  const [ask] = f.grants.mock.calls[0].arguments;
  assert.equal(ask.layoutRead, true);
  assert.equal(ask.controllerIntent, undefined);
});

test('the delayed grant for an earlier shared layout read cannot replace a newer permission', async t => {
  const f = await movedHead(t, 'capability');
  const first = f.read();
  await f.paused;
  await f.authority.issueOwnerCapability({ commissioningProof: 'confirmed', expectedProjectHead: f.head });
  assert.equal(f.authority.ownerCapability, 'grant-3');
  f.resume();
  assert.equal(await first, null);
  assert.equal(f.authority.ownerCapability, 'grant-3');
  assert.deepEqual(f.calls.map(c => c[0]), ['capability', 'capability', 'capability']);
  assert.equal(f.calls[1][2], true, 'the delayed request was itself valid when sent');
});

test('a delayed layout response cannot supply another revision on the same card and boot', async t => {
  const f = await movedHead(t, 'read');
  const first = f.read();
  await f.paused;
  f.current.readiness = { ...f.current.readiness, projectRevision: config.projectRevision + 1 };
  f.resume();
  assert.equal(await first, null);
});

function temporaryStorage(t) {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  });
  return storage;
}

function restartReader(t, projectHead, change = () => {}, initialReport = {}) {
  const storage = temporaryStorage(t);
  const cardId = 'lw-153746382227';
  const card = { id: cardId, pickerSelectionId: 'first' };
  persistCardIdentity(card, { storage });
  const host = 'offline.local';
  const envelope = createProjectEnvelope(layoutBackupFromProject({ ...createDefaultProject(), id: projectId }),
    { localRevision: 2, source: { kind: 'browser' } });
  const head = envelope.contentHash;
  const initial = { ...config, cardId, bootId, projectHead, app: 'Lightweaver', provisioningContractVersion: 1,
    runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true,
    firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), buildNumber: 3500, resetReason: 3,
    uptimeMs: 4000, capabilities: { ownerNoTouch: 1 }, ...initialReport };
  const link = createCardLink({ host, fetchImpl: () => assert.fail('Unexpected status request') });
  t.after(() => link.destroy());
  const send = (patch, at = performance.now()) => link.dispatch({ type: 'direct-status', host, connected: true,
    card, expectedCard: card, readiness: recordStatusRead({ ...initial, ...patch }, at) });
  const first = send({});
  const calls = [];
  const authority = createTransportAuthority({ host, card, link, transport: 'direct-lna', status: first.readiness,
    fetchImpl: async (url, init) => {
      const step = new URL(url).pathname.split('/').pop();
      const expected = init.body ? JSON.parse(init.body).expectedProjectHead : init.headers['X-Lightweaver-Expected-Head'];
      calls.push([step, init.method || 'GET', expected === head]);
      change(step, { storage, send, link, head });
      const result = step === 'capability' ? { capability: 'layout-read', cardId, bootId, expiresInMs: 60000 }
        : step === 'list' ? [{ projectId, head }] : envelope;
      return { ok: true, status: 200, json: async () => result };
    } });
  const read = () => readCardLayoutBackup({ authority, layoutLink: link.getState() });
  const resume = patch => send({ projectHead: head, uptimeMs: 12083, ...patch });
  return { authority, calls, first, head, read, send, link, resume, storage };
}

const stationReturn = {
  uptimeMs: 13245,
  wifi: { transport: 'station', transition: 'station', phase: 'station', transitionPending: false,
    phaseStartedMs: 10000, ip: '192.168.42.73' },
};

function startupPoll(f, fetchImpl, overrides) {
  const activeLink = f.link.getState();
  return discoverCardStatus({ activeLink, preferredHost: activeLink.host, expectedCard: activeLink.expectedCard,
    keepVerifiedHost: (link, status) => keepRestartLayoutHost(link, status, f.link.getState()),
    persist: false, fetchImpl, ...overrides });
}

for (const before of ['', 'a'.repeat(64)]) {
  test('an advertised IP does not detach the restart reader from a responding host with ' + (before ? 'an old head' : 'no head'), async t => {
    const f = restartReader(t, before, undefined, stationReturn);
    const poll = async uptimeMs => {
      const requested = [];
      const result = await startupPoll(f, async url => {
        requested.push(url);
        return Response.json({ ...f.first.readiness, uptimeMs, projectHead: f.head });
      });
      assert.deepEqual(requested, ['http://' + f.first.host + '/api/status']);
      assert.equal(result.host, f.first.host);
      assert.equal(result.url, 'http://' + f.first.host);
      return f.link.dispatch({ type: 'direct-status', connected: true, host: result.host,
        readiness: result.status, card: f.first.card, expectedCard: f.first.expectedCard });
    };
    assert.equal(deferPassiveLayoutRead(await poll(15875)), true);
    assert.deepEqual(f.calls, []);
    assert.equal(deferPassiveLayoutRead(await poll(19057)), false);
    await poll(19417);
    assert.equal((await f.read())?.head, f.head);
    assert.deepEqual(f.calls, [['capability', 'POST', true], ['list', 'GET', true], ['read', 'GET', true]]);
    assert.equal(f.authority.ownerCapability, '');
    assert.equal(f.authority.snapshot().projectHead, before);
    await poll(25000);
  });
}

test('a missed restart host still falls back to a different answering route', async t => {
  const f = restartReader(t, '', undefined, stationReturn);
  const ip = stationReturn.wifi.ip;
  const calls = [];
  const result = await startupPoll(f, async url => {
    const host = new URL(url).hostname;
    calls.push(host);
    if (host !== ip) throw new TypeError('offline');
    return Response.json({ ...f.first.readiness, uptimeMs: 15875, projectHead: f.head });
  }, { expectedCard: { ...f.first.expectedCard, address: ip } });
  assert.equal(calls[0], f.first.host);
  assert.ok(calls.includes(ip));
  assert.equal(result.connected, true);
  assert.equal(result.host, ip);
  assert.deepEqual(f.calls, []);
});

test('an unrelated, stale or deliberate poll keeps ordinary discovery semantics', async t => {
  const f = restartReader(t, '', undefined, stationReturn);
  const status = { ...f.first.readiness, projectHead: f.head, uptimeMs: 15875 };
  const poll = (patch, options) => startupPoll(f, async () => Response.json({ ...status, ...patch }), options);
  const ip = status.wifi.ip;
  assert.equal((await poll({ cardId: 'lw-000000000099' })).reason, 'wrong-card');
  for (const patch of [
    { bootId: 'changed' }, { buildId: 'a'.repeat(40) }, { buildNumber: 3501 }, { uptimeMs: 9000 },
    { uptimeMs: 0x100000000 },
    { projectId: 'another' }, { projectRevision: 3 }, { projectFingerprint: 'a'.repeat(16) },
    { capabilities: { controllerLease: 1 } }, { resetReason: 1 }, { provisionalSetup: true },
  ]) assert.equal((await poll(patch)).host, ip, JSON.stringify(patch));
  assert.equal((await poll({}, { keepVerifiedHost: undefined })).host, ip, 'explicit Connect');
  const redirected = await startupPoll(f, async () => ({ ok: true, redirected: true, json: async () => status }));
  assert.equal(redirected.host, ip);
  const powerOn = restartReader(t, '', undefined, { ...stationReturn, resetReason: 1 });
  assert.equal((await startupPoll(powerOn, async () => Response.json(powerOn.first.readiness))).host, ip);
  const reply = recordStatusRead(status, performance.now());
  assert.equal(keepRestartLayoutHost(f.first, reply, f.first), true);
  assert.equal(keepRestartLayoutHost({ ...f.first, operationGeneration: 8 }, reply, f.first), false);
  assert.equal(keepRestartLayoutHost(f.first, recordStatusRead({ ...reply }, -1), f.first), false);
  for (const change of [
    { host: ip }, { operationGeneration: 8 }, { disconnectGeneration: 4 },
    { expectedCard: { ...f.first.expectedCard, pickerSelectionId: 'another' } },
    { plannedRestartUntil: Date.now() + 5000 }, { handoffCorrelation: {} },
  ]) assert.equal(keepRestartLayoutHost(f.first, reply, { ...f.first, ...change }), false);
  f.resume({ uptimeMs: 19057 });
  assert.equal((await poll({ projectHead: 'f'.repeat(64), uptimeMs: 21000 })).host, ip, 'a later head');
  assert.deepEqual(f.calls, []);
});

for (const before of ['', 'a'.repeat(64)]) {
  test('a restart viewer reads the newly reported layout without granting writes after ' + (before ? 'an old head' : 'an empty head'), async t => {
    const f = restartReader(t, before);
    assert.equal(deferPassiveLayoutRead(f.first), true);
    assert.equal(deferPassiveLayoutRead(f.send({ projectHead: f.head, uptimeMs: 9200 })), true);
    assert.equal(deferPassiveLayoutRead(f.resume()), false);
    const result = await f.read();
    assert.deepEqual(f.calls, [['capability', 'POST', true], ['list', 'GET', true], ['read', 'GET', true]]);
    assert.equal(result?.head, f.head);
    assert.equal(f.authority.ownerCapability, '');
    assert.equal(f.authority.ownerCapabilityExpectedHead, null);
    assert.equal(f.authority.snapshot().projectHead, before);
    assert.equal(f.link.getState().layoutBackup ?? null, null);
  });
}

test('a restart viewer cannot use an overlap, unpaired or changed target to read the new head', async t => {
  for (const fault of ['early', 'untagged', 'old', 'project', 'boot', 'head', 'changed picker', 'firmware', 'preview', 'revoked']) {
    const f = restartReader(t, '');
    if (fault === 'early') f.resume({ uptimeMs: 11999 });
    else if (fault === 'untagged' || fault === 'old') f.send({ projectHead: f.head, uptimeMs: 12500 }, fault === 'old' ? -5 : null);
    else if (fault === 'project') f.resume({ projectRevision: config.projectRevision + 1 });
    else if (fault === 'boot') f.resume({ bootId: 'another-boot' });
    else if (fault === 'firmware') f.resume({ buildNumber: 3501 });
    else if (fault === 'preview') f.resume({ capabilities: { studioStreamPriority: 1, ownerNoTouch: 1 },
      studioStream: true, streamWindow: 'other', streamScreen: 'pattern' });
    else {
      f.resume();
      if (fault === 'head') f.resume({ projectHead: 'a'.repeat(64) });
      if (fault === 'changed picker') persistCardIdentity({ ...f.first.card, pickerSelectionId: 'second' }, { storage: f.storage });
      if (fault === 'revoked') f.authority.revoke();
    }
    assert.equal(await f.read(), null, fault);
    assert.deepEqual(f.calls, [], fault);
  }
});

test('a restart viewer keeps its permission private and fences each step of the read', async t => {
  for (const fault of ['capability', 'list', 'read']) {
    const f = restartReader(t, '', (step, { send, head }) => {
      if (step === fault) send({ uptimeMs: 12600, projectHead: head, projectFingerprint: 'c'.repeat(32) });
    });
    f.resume();
    assert.equal(await f.read(), null);
    assert.equal(f.calls.at(-1)?.[0], fault);
    assert.equal(f.authority.ownerCapability, '');
  }
});

test('a restart viewer cannot send a command or replace a concurrently granted permission', async t => {
  const f = restartReader(t, '');
  const { reader } = f.authority.layoutReadBinding(f.resume());
  assert.ok(reader);
  assert.throws(() => reader.request('/api/projects/begin', { method: 'POST' }), /revoked|changed/i);
  assert.throws(() => reader.request('/api/projects/read?id=other', {}), /revoked|changed/i);
  assert.deepEqual(f.calls, []);
  const grant = await f.authority.issueOwnerCapability({ commissioningProof: 'confirmed', expectedProjectHead: f.head, layoutRead: true });
  assert.throws(() => reader.issueOwnerCapability({ commissioningProof: 'confirmed' }), /revoked|changed/i);
  assert.equal(f.authority.ownerCapability, grant);
  assert.deepEqual(f.calls, [['capability', 'POST', true]]);
});

test('a restart viewer cannot issue a second independent permission for the same held transport', async t => {
  const f = restartReader(t, '');
  f.resume();
  const [first, second] = await Promise.all([f.read(), f.read()]);
  assert.equal(first?.head, f.head);
  assert.equal(second, null);
  assert.deepEqual(f.calls.map(([step]) => step), ['capability', 'list', 'read']);
});

test('choosing the same card in a new picker session retires the previous pending permission', async t => {
  const storage = temporaryStorage(t);
  persistCardIdentity({ id: cardId, pickerSelectionId: 'first' }, { storage });
  const f = await movedHead(t, 'capability');
  const pending = f.read();
  await f.paused;
  persistCardIdentity({ id: cardId, pickerSelectionId: 'second' }, { storage });
  f.resume();
  assert.equal(await pending, null);
  assert.equal(f.authority.ownerCapability, '');
  assert.deepEqual(f.calls.map(c => c[0]), ['capability', 'capability']);
});

test('a report for another host, selection, or installation cannot request a grant for a moved layout', async t => {
  const f = await movedHead(t);
  for (const change of [{ host: 'another.invalid' }, { disconnectGeneration: 2 }, { operationGeneration: 8 },
    { readiness: { ...f.current.readiness, cardId: 'lw-bbaaccddeeff' } }, { readiness: { ...f.current.readiness, bootId: 'old' } },
    { readiness: { ...f.current.readiness, projectRevision: 3 } },
    { readiness: { ...f.current.readiness, projectFingerprint: 'f'.repeat(16) } }]) {
    assert.equal(await f.read(change), null, Object.keys(change)[0]);
  }
  f.current.layoutBackup = null;
  assert.equal(await f.read(), null);
  assert.equal(f.calls.length, 1, 'no additional card request');
});

// Until a layout exists, some cards report their config fingerprint as the
// project head. Installing revision zero changes this value on the same boot.
async function firstLayout(t, exact, occupied = false, pending = '') {
  const storage = temporaryStorage(t);
  persistCardIdentity({ id: cardId, exactWritesRequired: exact }, { storage });
  const fp = '0123456789abcdef'.repeat(4);
  const previous = { ...config, cardId, bootId, projectHead: 'f'.repeat(32), projectFingerprint: 'f'.repeat(32),
    ok: true, app: 'Lightweaver', provisioningContractVersion: 1, buildId: 'practice', buildNumber: 3500,
    firmwareVersion: '1.9.1', knownGoodProject: true, commandReady: true, playbackReady: true, outputReady: true,
    runtimePhase: 'ready', uptimeMs: 60000,
    capabilities: { ownerNoTouch: 1, ...(exact && { exactWrites: { version: 1 } }) } };
  const after = { ...previous, projectHead: fp, projectFingerprint: fp, projectRevision: 0,
    knownGoodProject: true, commandReady: true };
  if (pending === 'existing head') previous.projectHead = 'a'.repeat(64);
  if (pending === 'foreign head') after.projectHead = 'd'.repeat(64);
  const evidence = normalizeCardProjectEvidence(after);
  if (pending === 'unverified') evidence.projectRevision++;
  let live = { card: { id: cardId }, expectedCard: { id: cardId, exactWritesRequired: exact },
    host: 'offline.invalid', state: 'connected-direct', transport: 'direct',
    operationGeneration: 3, validatedBootId: bootId, disconnectGeneration: 1, readiness: previous };
  if (pending === 'prior layout') live.layoutBackup = { cardId, bootId, verifiedHead: previous.projectHead };
  const requests = [], chunks = [];
  const authority = createTransportAuthority({ host: live.host, status: previous, card: live.card, transport: 'direct-lna',
    link: { getState: () => live },
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname, step = path.split('/').pop();
      const body = init.body && JSON.parse(init.body);
      requests.push(step);
      if (body) {
        assert.equal(path.startsWith('/api/exact/v1/'), exact);
        assert.equal(body.expectedProjectHead ?? body.expectedHead, fp);
        assert.equal(body.cardId, cardId);
        assert.equal(body.bootId, bootId);
      }
      if (step === 'chunk') chunks.push(Buffer.from(body.data, 'base64'));
      const result = step === 'status' ? after
        : step === 'capability' ? { cardId, bootId, capability: 'permission', expiresInMs: 60000 }
        : step === 'list' ? { projects: occupied ? [{ projectId, head: 'd'.repeat(64) }] : [] }
        : step === 'commit' ? { ok: true, head: body.contentHash, capabilityHeadAdvanced: true }
        : step === 'read' ? JSON.parse(Buffer.concat(chunks).toString()) : { ok: true };
      return { ok: true, status: 200, json: async () => result };
    } });
  // A pattern save can report "applied" without rebooting. The independent
  // firmware-info and status reads can then beat the next shared link poll.
  const sameBootSave = pending ? { link: live, evidence, current: () => pending !== 'superseded' } : null;
  if (!pending) live.readiness = after;
  const result = await pickup().saveCardBackupAfterInstall({
    project: { ...createDefaultProject(), id: projectId }, host: live.host, previousStatus: previous,
    prepared: { cardId, config: after }, linkState: () => live, getAuthority: () => authority,
    sameBootSave, publish: event => { live = reduceCardLink(live, event); },
  });
  return { result, requests, live };
}

test('a verified same-boot Patterns save commits its first layout before the next status poll', async t => {
  const { result, requests, live } = await firstLayout(t, true, false, 'applied');
  assert.equal(result.ok, true, result.reason + ' after ' + requests.join(', '));
  assert.match(result.verifiedHead, /^[a-f0-9]{64}$/);
  assert.equal(live.readiness.projectHead, result.verifiedHead);
  assert.deepEqual(requests.filter(step => step !== 'chunk'),
    ['status', 'capability', 'list', 'preflight', 'begin', 'commit', 'read']);
});

test('a delayed status cannot replace another head, disputed receipt or superseded Patterns save', async t => {
  for (const fault of ['prior layout', 'existing head', 'foreign head', 'unverified', 'superseded']) {
    const { result, requests, live } = await firstLayout(t, true, false, fault);
    assert.equal(result.ok, false, fault);
    assert.equal(live.readiness.projectRevision, config.projectRevision, fault);
    assert.deepEqual(requests, ['status'], fault);
  }
});

test('a verified config before the next poll cannot replace an occupied layout store', async t => {
  const { result, requests } = await firstLayout(t, true, true, 'applied');
  assert.equal(result.ok, false);
  assert.deepEqual(requests, ['status', 'capability', 'list']);
});

for (const exact of [false, true]) {
  test('first layout after revision 0 replaces only an independently empty store, exact=' + exact, async t => {
    const { result, requests } = await firstLayout(t, exact);
    assert.equal(result.ok, true, result.reason + ' after ' + requests.join(', '));
    assert.match(result.verifiedHead, /^[a-f0-9]{64}$/);
    assert.deepEqual(requests.filter(step => step !== 'chunk'),
      ['status', 'capability', 'list', 'preflight', 'begin', 'commit', 'read']);
  });
}

test('a changed fingerprint does not authorize writing when the layout store is occupied', async t => {
  const { result, requests } = await firstLayout(t, true, true);
  assert.equal(result.ok, false);
  assert.deepEqual(requests, ['status', 'capability', 'list']);
});
