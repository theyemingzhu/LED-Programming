import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as cardLink from './cardLink.js';
import { createTransportAuthority } from './cardTransport.js';
import { canControlCard, selectCardController } from './cardController.js';
import { CARD_IDENTITY_STORAGE_KEY } from './cardIdentity.js';
import { CARD_WRITE_LEASE_STORAGE_KEY, resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { saveInstalledLayoutBackup } from './installedLayoutBackup.js';
import { createDefaultProject } from './projectModel.js';
import { whenPickupVisible } from './passiveCardPickup.js';

const records = new Map();
const localStorage = {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
  removeItem: key => records.delete(key),
};
let visit = 0;

// Exercise the actual commit, readback refusal and link poll. No fallback
// fetches or real clocks: every request must go through this fixture.
async function replacement(t, { refuse = 403, change = '', receipt } = {}) {
  records.clear();
  const previous = ['window', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage });
  t.after(() => {
    resetCardWriteLeaseRegistryForTests();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = 'practice.local', cardId = 'lw-' + (++visit).toString(16).padStart(12, '0');
  const card = { version: 1, id: cardId, pickerSelectionId: 'chosen', exactWritesRequired: true };
  localStorage.setItem(CARD_IDENTITY_STORAGE_KEY, JSON.stringify(card));
  const project = { ...createDefaultProject(), id: 'mandala' };
  const config = { piece: { id: project.id }, projectRevision: 0, projectFingerprint: 'b'.repeat(64) };
  const status = {
    ok: true, app: 'Lightweaver', cardId, bootId: 'restarted', buildId: 'c'.repeat(40), buildNumber: 3500,
    firmwareVersion: '1.9.1', provisioningContractVersion: 1, runtimePhase: 'ready',
    capabilities: { ownerNoTouch: 1, exactWrites: { version: 1 } }, knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true, projectId: project.id,
    projectRevision: 0, projectFingerprint: config.projectFingerprint, projectHead: '',
  };
  if (change === 'card lease') {
    status.capabilities.controllerLease = 1;
    status.controller = { active: false, generation: 0, expiresInMs: 0, busy: false };
  }
  const calls = [], sent = [], published = [], layoutCheck = {};
  let head, current = true, active;
  const reply = (body, code = 200) => ({ ok: code === 200, status: code, json: async () => body });
  const link = cardLink.createCardLink({ host, directPingIntervalMs: 20000, fetchImpl: async (url, init) => {
    calls.push([new URL(url).pathname, init.method || 'GET']);
    if (change === 'edit in flight') current = false;
    if (change === 'controller in flight') {
      const key = 'lw_card_controller_v1:' + cardId;
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), owner: 'other-tab' }));
    }
    if (change === 'boot in flight' || change === 'operation in flight') {
      const fresh = change === 'boot in flight' ? { ...status, bootId: 'again' } : status;
      link.dispatch({ type: 'operation-boundary-lost' });
      for (let i = 0; i < 2; i++) link.dispatch({ type: 'direct-ping-ok', host, card, expectedCard: card, readiness: fresh });
    }
    return reply({ ...status, projectHead: head });
  } });
  t.after(() => link.destroy());
  link.dispatch({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness: status });
  selectCardController(link.getState());
  const authority = active = createTransportAuthority({ link, host, card, status, transport: 'direct-lna',
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname.replace('/api/exact/v1/', '/api/');
      sent.push(path);
      if (path === '/api/status') return reply(status);
      if (path === '/api/controller') return reply({ ok: true, cardId, bootId: status.bootId,
        controller: { active: true, generation: 1, expiresInMs: 15000, busy: false } });
      if (path === '/api/owner/capability') return reply({ cardId, bootId: status.bootId, capability: 'permission' });
      if (path === '/api/projects/commit') {
        head = JSON.parse(init.body).contentHash;
        if (change === 'commit refused') return reply({}, 403);
        return reply({ ok: true, head, capabilityHeadAdvanced: true, ...receipt });
      }
      if (path === '/api/projects/read') {
        if (change === 'owner') localStorage.removeItem('lw_card_controller_v1:' + cardId);
        if (change === 'other writer') localStorage.setItem(CARD_WRITE_LEASE_STORAGE_KEY, JSON.stringify({
          cardId, operation: 'install-project', tabId: 'other', startedAt: Date.now(), expiresAt: Date.now() + 20000,
        }));
        if (change === 'reselected') localStorage.setItem(CARD_IDENTITY_STORAGE_KEY, JSON.stringify({ ...card, pickerSelectionId: 'again' }));
        if (change === 'authority') active = { ...authority };
        if (change === 'revoked') authority.revoke();
        if (change === 'edit') current = false;
        if (change === 'new revision') link.dispatch({ type: 'direct-ping-ok', host, readiness: { ...status, projectRevision: 1 } });
        if (change === 'already checked') link.dispatch({ type: 'direct-ping-ok', host, readiness: { ...status, projectHead: head } });
        return reply({}, refuse);
      }
      return reply({ ok: true });
    } });
  const result = await saveInstalledLayoutBackup({
    host, project, prepared: { cardId, config }, layoutCheck, replaceProject: change !== 'ordinary save',
    previousStatus: { ...status, bootId: 'before', projectId: 'old-project' },
    linkState: link.getState, getAuthority: () => active, publish: event => published.push(event),
    checkForController: link.checkForController,
    currentReplacement: boot => current && boot === (change === 'other boot' ? 'other' : status.bootId),
  });
  assert.equal(result.ok, false);
  const rejectedCommit = change === 'commit refused' || !!receipt;
  assert.equal(layoutCheck.stage, rejectedCommit ? 'commit' : 'readback');
  assert.equal(sent.filter(p => p === '/api/owner/capability').length, 1);
  assert.equal(sent.filter(p => p === '/api/projects/commit').length, 1);
  assert.equal(sent.filter(p => p === '/api/projects/read').length, rejectedCommit ? 0 : 1);
  assert.deepEqual(published, []);
  const tick = async ms => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  if (change === 'edit before dispatch') current = false;
  if (change === 'revoked before dispatch') authority.revoke();
  await tick(1);
  return { link, calls, head, tick, layoutCheck, sent };
}

// Exercise the passive effect with its actual dependency array. The second
// status below has exactly the same head and installation as the first.
function passiveEffect() {
  const source = readFileSync(new URL('../v3/useCardProjectLink.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('  const bootKey = backupSelectionKey('), source.indexOf('  // Never merge'));
  let deps, cleanup, reads = 0;
  const useEffect = (run, next) => {
    if (!deps || next.some((value, i) => value !== deps[i])) {
      cleanup?.();
      deps = next;
      cleanup = run();
    }
  };
  return cardLinkState => {
    const { readiness } = cardLinkState;
    const api = {
      cardLink: cardLinkState, connected: true, readiness, installedId: readiness.projectId, cardId: readiness.cardId,
      useEffect, backupRead: null, setBackupRead: () => {}, getCardLinkState: () => cardLinkState,
      isCardLinkConnected: cardLink.isCardLinkConnected, deferPassiveLayoutRead: cardLink.deferPassiveLayoutRead,
      backupSelectionKey: link => link.readiness.projectHead,
      whenPickupVisible,
      getCardWriteLeaseRegistry: () => ({ holds: () => false, readOwner: () => false }),
      readCardBackupResult: () => { reads++; return new Promise(() => {}); },
    };
    const pending = Function(...Object.keys(api), body + 'return backupPending;')(...Object.values(api));
    return { pending, reads };
  };
}

for (const refuse of [401, 403]) test('a committed Card replacement with refused readback advances only the status poll ' + refuse, async t => {
  const { link, calls, head, tick, layoutCheck, sent } = await replacement(t, { refuse });
  assert.deepEqual(calls, [['/api/status', 'GET']]);
  assert.equal(layoutCheck.issue, 'refused');
  const after = link.getState();
  assert.equal(after.readiness.projectHead, head);
  assert.equal(after.layoutBackup?.verifiedHead, undefined);
  selectCardController(after);
  assert.ok(canControlCard(after));
  const render = passiveEffect();
  assert.deepEqual(render(after), { pending: true, reads: 0 });
  assert.equal(cardLink.deferPassiveLayoutRead({ ...after, operationGeneration: 2 }), false);
  assert.equal(cardLink.deferPassiveLayoutRead({ ...after, transport: 'bridge' }), false);
  await tick(20000);
  assert.equal(calls.length, 2);
  assert.equal(link.getState().readiness.projectHead, head);
  assert.deepEqual(render(link.getState()), { pending: true, reads: 1 });
  assert.equal(sent.at(-1), '/api/projects/read');
});

test('only a current direct replacement offers a status check for its own verified boot', async () => {
  const source = readFileSync(new URL('../components/layout/shared/CardPushControl.jsx', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('  const writeOfflineBackup = async'), source.indexOf('  // "Check the wall"'));
  const lifecycle = { generation: 16, editedRevision: 4 };
  const attempt = { generation: 16, revision: 4, replaceProjectIntent: true };
  const latestBackupRef = {};
  let current;
  const api = {
    latestBackupRef, cloudSession: null, holdUpdateForCardSave: () => () => {}, readProjectLifecycle: () => lifecycle,
    saveCardBackupAfterInstall: async options => {
      current = options.currentReplacement;
      return { ok: true, verifiedHead: 'a'.repeat(64) };
    },
  };
  const write = Function(...Object.keys(api), body + 'return writeOfflineBackup;')(...Object.values(api));
  await write(attempt, { check: {}, finish() {} }, 'verified');
  assert.equal(typeof current, 'function');
  assert.equal(current('verified'), true);
  assert.equal(current('other'), false);
  lifecycle.editedRevision++;
  assert.equal(current('verified'), false);
  lifecycle.editedRevision--;
  latestBackupRef.current = null;
  assert.equal(current('verified'), false);
});

for (const change of ['commit refused', 'owner', 'other writer', 'authority', 'revoked', 'reselected', 'card lease',
  'edit before dispatch', 'revoked before dispatch',
  'edit', 'other boot', 'new revision', 'already checked', 'ordinary save', 404, 409, 500,
  { ok: false }, { operationGeneration: 2 }, { projectId: 'other' }, { capabilityHeadAdvanced: null }]) {
  test('no earlier poll after ' + JSON.stringify(change), async t => {
    const { calls } = await replacement(t, typeof change === 'number' ? { refuse: change }
      : typeof change === 'string' ? { change } : { receipt: change });
    assert.deepEqual(calls, []);
  });
}

for (const change of ['boot in flight', 'operation in flight', 'controller in flight', 'edit in flight']) {
  test('a stale accelerated reply is discarded after ' + change, async t => {
    const { calls, link, sent } = await replacement(t, { change });
    assert.deepEqual(calls, [['/api/status', 'GET']]);
    const live = link.getState();
    assert.equal(live.readiness.bootId, change === 'boot in flight' ? 'again' : 'restarted');
    assert.equal(live.readiness.projectHead, '');
    assert.equal(cardLink.deferPassiveLayoutRead(live), false);
    assert.equal(sent.at(-1), '/api/projects/read');
  });
}
