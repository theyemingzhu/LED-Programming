import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverCardStatus, redundantSaveRoute } from './cardConnection.js';
import { cardControlBinding, canControlCard, getCardController, selectCardController } from './cardController.js';
import { getSharedCardLink, initialCardLinkState, noteCardCheckHold, noteCardCheckRelease, reduceCardLink } from './cardLink.js';
import { readCardProjectEvidence, readCardStatusEnvelope, withCardReadRetry } from './cardPushClient.js';
import { beginCardSwitch } from './cardSwitch.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { prepareEditorSave } from './editorControl.js';
import { stillHoldsDesign } from './keepOnPiece.js';

const records = new Map();
const localStorage = {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
  removeItem: key => records.delete(key),
};

// The status poll and Save both lose their first read. The poll can discover
// another address while the save waits to retry on its original route.
for (const [index, alternate] of ['192.168.4.1', '192.168.18.70'].entries()) {
  test('a missed poll cannot move a pending Patterns save to ' + alternate, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected network request'));
    const shared = getSharedCardLink();
    const previous = globalThis.window;
    globalThis.window = { localStorage };
    t.after(() => {
      resetCardWriteLeaseRegistryForTests();
      if (previous === undefined) delete globalThis.window;
      else globalThis.window = previous;
    });
    const host = 'lightweaver.local';
    const card = { id: 'lw-11223344556' + index, pickerSelectionId: 'one', exactWritesRequired: true,
      ...(index ? { address: alternate } : {}) };
    const status = {
      ok: true, app: 'Lightweaver', cardId: card.id, bootId: 'same-boot', buildId: 'a'.repeat(40),
      firmwareVersion: '1.9.1', buildNumber: 3500, provisioningContractVersion: 1,
      projectId: 'tree', projectRevision: 7, projectFingerprint: 'b'.repeat(16), projectHead: 'c'.repeat(64),
      capabilities: { exactWrites: { version: 1 } }, knownGoodProject: true, runtimePhase: 'ready',
      configValid: true, outputReady: true, commandReady: true,
    };
    const at = (host, readiness = status) => ({ type: 'direct-status', connected: true, host, card, expectedCard: card, readiness });
    let live = reduceCardLink(initialCardLinkState(host), at(host));
    t.mock.method(shared, 'getState', () => live);
    t.mock.method(shared, 'dispatch', event => { live = reduceCardLink(live, event); });
    selectCardController(live);
    noteCardCheckHold();
    t.after(() => noteCardCheckRelease());
    const original = live;
    const stillOurs = await prepareEditorSave(original);
    assert.equal(stillOurs(), true);
    const grant = getCardController(card.id);
    assert.equal(grant.state, 'owned');

    // A real change of route must still invalidate the old press, even with
    // identical card, firmware, boot, project and local controller generation.
    live = reduceCardLink(original, at(alternate));
    selectCardController(live);
    assert.equal(cardControlBinding(live), cardControlBinding(original));
    assert.equal(canControlCard(live), true);
    assert.equal(stillOurs(), false);
    live = original;
    selectCardController(live);
    const finish = beginCardSwitch('lw-112233445599', 'Switching');
    try { assert.equal(stillOurs(), false); } finally { finish(); }

    const reads = [];
    const fetchImpl = async (url, init) => {
      const { hostname, pathname } = new URL(url);
      reads.push([init.method || 'GET', hostname, pathname]);
      if (reads.length === 1) throw new TypeError('radio silence');
      return Response.json(status);
    };
    const options = { host, transport: 'direct', fetchImpl };
    const poll = () => discoverCardStatus({
      preferredHost: host, activeLink: live, expectedCard: card, persist: false,
      fetchImpl: async url => {
        if (new URL(url).hostname !== alternate) throw new TypeError('missed status');
        return Response.json(status);
      },
    });
    const firmware = await withCardReadRetry(() => readCardProjectEvidence(options), {
      sleep: async () => {
        const answer = await poll();
        if (answer.connected) {
          live = reduceCardLink(live, at(answer.host, answer.status));
          selectCardController(live);
        }
      },
    });
    const fresh = await readCardStatusEnvelope(options);
    assert.deepEqual(reads, [['GET', host, '/api/firmware-info'], ['GET', host, '/api/firmware-info'], ['GET', host, '/api/status']]);
    assert.equal(stillHoldsDesign(original, { ...status, verified: true }, status.projectId, firmware, fresh), true);
    assert.equal(getCardController(card.id).generation, grant.generation);
    assert.equal(canControlCard(live), true);
    assert.equal(stillOurs(), true, 'a poll moved the save from ' + host + ' to ' + live.host);

    // A poll which started before the press may already be in flight.
    const late = { connected: true, host: alternate, status };
    assert.equal(redundantSaveRoute(late, live, card, host), true);
    for (const change of [{ bootId: 'other' }, { cardId: 'lw-112233445599' }, { projectId: 'other' },
      { projectRevision: 8 }, { projectHead: 'd'.repeat(64) }, { projectFingerprint: 'e'.repeat(16) },
      { buildId: 'f'.repeat(40) }, { commandReady: false }, { capabilities: {} },
      { controller: { active: true, generation: 2 } }]) {
      assert.equal(redundantSaveRoute({ ...late, status: { ...status, ...change } }, live, card, host), false, JSON.stringify(change));
    }
    assert.equal(redundantSaveRoute(late, live, { ...card, pickerSelectionId: 'new' }, host), false);
    assert.equal(redundantSaveRoute(late, { ...live, checkHoldUntil: Date.now() - 1 }, card, host), false);
    noteCardCheckRelease();
    assert.equal(redundantSaveRoute(late, live, card, host), false);
    assert.equal((await poll()).host, alternate, 'the next discovery is free to change routes');
    records.clear();
    assert.equal(stillOurs(), false, 'the grant was lost');
  });
}
