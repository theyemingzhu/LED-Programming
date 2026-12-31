import test from 'node:test';
import assert from 'node:assert/strict';

import { canControlCard, cardControlGeneration, selectCardController, requestCardControl } from './cardController.js';
import { resetCardWriteLeaseRegistryForTests } from './cardWriteLease.js';
import { persistCardIdentity } from './cardIdentity.js';
import { readCardLayoutBackup } from './cardLayoutBackup.js';
import { saveProjectToCardFromGesture } from './cardProjectSave.js';
import { createTransportAuthority } from './cardTransport.js';
import { createDefaultProject } from './projectModel.js';
import { createProjectEnvelope } from './projectRepository.js';

// Firmware 3500 accepts the upload and advances the permission before the
// commit response reaches Chrome. A normal status poll can win this race.
const records = new Map();
const localStorage = {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
  removeItem: key => records.delete(key),
};

const leased = ['claim before poll', 'claim then fresh status', 'claim then rival', 'claim then free again',
  'claim then stale copy', 'claim then lost reply', 'claim then wrong receipt'];
const accepted = ['after', 'before', 'late observer', ...leased.slice(0, 2)];
const cases = [...accepted, ...leased.slice(2), 'lost', 'rejected', 'wrong head', 'wrong receipt generation', 'expired', 'cancelled', 'switched',
  'changed project', 'new revision', 'new fingerprint', 'other boot', 'changed operation', 'other owner', 'rollback', 'other route',
  'lost exact writes', 'reselected same card', 'another firmware', 'probation'];
// Firmware 3500 reports an explicit empty head before the first layout.
// The installed playback still has a project, revision and fingerprint.
const firstLayout = ['before', 'after', 'late observer', 'missing head', 'null head', 'head lost while waiting',
  'lost', 'rejected', 'wrong head', 'wrong receipt generation', 'wrong receipt card', 'permission not advanced',
  'expired', 'cancelled', 'other owner', 'switched', 'selected another card', 'changed operation', 'other route',
  'changed project', 'new revision', 'new fingerprint', 'other boot', 'rollback', 'reselected same card'];
for (const [index, scenario] of [...cases, ...firstLayout].entries()) {
  const first = index >= cases.length;
  test(`${first ? 'first ' : ''}layout status racing the commit reply — ${scenario}`, async t => {
    const previous = globalThis.window;
    globalThis.window = { localStorage };
    t.after(() => {
      resetCardWriteLeaseRegistryForTests();
      if (previous === undefined) delete globalThis.window;
      else globalThis.window = previous;
    });
    const cardId = 'lw-' + (1000 + index).toString(16).padStart(12, '0');
    const controller = new AbortController();
    const bootId = 'test-boot', head = first ? '' : 'a'.repeat(64);
    const card = { id: cardId, exactWritesRequired: true, pickerSelectionId: 'test-selection' };
    assert.ok(persistCardIdentity(card));
    const envelope = createProjectEnvelope({ ...createDefaultProject(), id: 'tree' }, { parentHash: head || null });
    const lease = leased.includes(scenario);
    const free = { active: false, generation: 0, expiresInMs: 0, busy: false };
    let reported = {
      ok: true, app: 'Lightweaver', cardId, bootId, buildId: 'practice-3500', buildNumber: 3500,
      capabilities: { exactWrites: { version: 1 }, ownerNoTouch: 1, ...(lease && { controllerLease: 1 }) }, projectHead: head,
      ...(lease && { controller: free }),
      projectId: envelope.projectId, projectRevision: 5, projectFingerprint: 'b'.repeat(16),
      firmwareVersion: '1.9.1', provisioningContractVersion: 1, outputReady: true,
      runtimePhase: 'ready', knownGoodProject: true, commandReady: true, configValid: true,
    };
    if (scenario === 'missing head') delete reported.projectHead;
    if (scenario === 'null head') reported.projectHead = null;
    let link = { state: 'connected-direct', host: '127.0.0.1', transport: 'direct', card, expectedCard: card,
      operationGeneration: 7, disconnectGeneration: 2, validatedBootId: bootId, readiness: reported };
    const original = link, routes = [];
    let controlDuring, staleRead, observed = false;
    async function poll() {
      const readiness = await authority.request('/api/status');
      link = { ...link, readiness, validatedBootId: readiness.bootId };
      if (scenario !== 'late observer') selectCardController(link);
    }
    const fetchImpl = async (url, init) => {
      const path = new URL(url).pathname;
      routes.push(path);
      assert.equal(new URL(url).hostname, link.host);
      if (path === '/api/status') return Response.json(reported);
      if (path === '/api/controller') {
        assert.equal(JSON.parse(init.body).action, 'claim');
        const granted = { ...free, active: true, generation: 1, expiresInMs: 15000 };
        // The backup has control on the new boot. The last status in the
        // editor still describes the free card that answered before the claim.
        reported = { ...reported, controller: granted };
        return Response.json({ ok: true, cardId, bootId, controller: granted });
      }
      const headers = new Headers(init.headers);
      assert.equal(headers.get('X-Lightweaver-Card-Id'), cardId);
      assert.equal(headers.get('X-Lightweaver-Boot-Id'), bootId);
      if (lease) assert.equal(headers.get('X-Lightweaver-Controller-Generation'), '1');
      if (path === '/api/exact/v1/owner/capability') {
        assert.equal(JSON.parse(init.body).expectedProjectHead, head);
        return Response.json({ ok: true, cardId, bootId, capability: 'test-only', expiresInMs: 60000 });
      }
      assert.equal(headers.get('X-Lightweaver-Expected-Head'), path === '/api/projects/read' ? reported.projectHead : head);
      assert.equal(headers.get('X-Lightweaver-Capability'), 'test-only');
      if (path === '/api/projects/read') return Response.json(envelope);
      if (path === '/api/exact/v1/projects/commit') {
        assert.equal(JSON.parse(init.body).expectedHead, head);
        if (scenario === 'head lost while waiting') {
          reported = { ...reported, projectHead: null };
          await poll();
        }
        if (lease && !['claim before poll', 'claim then lost reply', 'claim then wrong receipt'].includes(scenario)) {
          if (scenario === 'claim then rival') reported.controller = { ...reported.controller, generation: 2 };
          if (scenario === 'claim then free again') reported.controller = { ...free, generation: 2 };
          if (scenario === 'claim then stale copy') reported.controller = free;
          await poll();
        }
        const next = JSON.parse(init.body).contentHash;
        reported = { ...reported, projectHead: next };
        const receipt = { ok: true, head: next, projectHead: next, capabilityHeadAdvanced: true };
        if (scenario === 'claim then lost reply') throw new TypeError('Failed to fetch');
        if (scenario === 'claim then wrong receipt') receipt.projectHead = head;
        if (scenario === 'after' || lease) return Response.json(receipt);
        await poll();
        controlDuring = [canControlCard(original), canControlCard(link)];
        observed = true;
        if (scenario === 'late observer') return Response.json(receipt);
        if (scenario === 'before') staleRead = await readCardLayoutBackup({ authority });
        if (scenario === 'lost') throw new TypeError('Failed to fetch');
        if (scenario === 'rejected') return Response.json({ ok: false, error: 'rejected' }, { status: 409 });
        if (scenario === 'wrong head') receipt.projectHead = head;
        if (scenario === 'cancelled') controller.abort();
        if (scenario === 'wrong receipt generation') receipt.operationGeneration = 8;
        if (scenario === 'wrong receipt card') receipt.cardId = 'lw-000000000012';
        if (scenario === 'permission not advanced') receipt.capabilityHeadAdvanced = false;
        if (scenario === 'switched') selectCardController(null);
        if (scenario === 'selected another card') {
          const other = { ...card, id: 'lw-000000000012' };
          selectCardController({ ...link, card: other, expectedCard: other, readiness: { ...reported, cardId: other.id } });
        }
        if (scenario === 'changed project') reported.projectId = 'another';
        if (scenario === 'new revision') reported.projectRevision++;
        if (scenario === 'new fingerprint') reported.projectFingerprint = 'c'.repeat(16);
        if (scenario === 'other boot') reported.bootId = 'new-boot';
        if (scenario === 'changed operation') link = { ...link, operationGeneration: 8 };
        if (scenario === 'other route') link = { ...link, transport: 'bridge' };
        if (scenario === 'lost exact writes') reported.capabilities = {};
        if (scenario === 'reselected same card') persistCardIdentity({ ...card, pickerSelectionId: 'other-selection' });
        if (scenario === 'another firmware') reported.buildNumber++;
        if (scenario === 'probation') reported.wiringProbation = { active: true };
        if (scenario === 'rollback') reported.projectHead = head;
        if (scenario === 'other owner' || scenario === 'expired') {
          const key = 'lw_card_controller_v1:' + cardId;
          const change = scenario === 'expired' ? { expiresAt: Date.now() - 1 } : { owner: 'rival', generation: 2 };
          localStorage.setItem(key, JSON.stringify({ ...JSON.parse(records.get(key)), ...change }));
        }
        await poll();
        return Response.json(receipt);
      }
      assert.match(path, /^\/api\/exact\/v1\/projects\/(preflight|begin|chunk)$/);
      return Response.json({ ok: true });
    };
    const authority = createTransportAuthority({ transport: 'direct-lna', host: link.host, card, status: reported,
      link: { getState: () => link }, fetchImpl });
    selectCardController(link);
    assert.equal((await requestCardControl(link, { screen: 'Patterns', editor: true, fetchImpl })).ok, true);
    const generation = cardControlGeneration(cardId);
    const saved = await saveProjectToCardFromGesture({
      authority, envelope, expectedHead: head || null, commissioningProof: 'test-only', signal: controller.signal,
    });
    if (lease) {
      assert.equal(routes.filter(path => path === '/api/controller').length, 1);
      if (saved.ok) await poll();
    } else if (scenario === 'after') await poll();
    else if (scenario === 'late observer') selectCardController(link);
    else assert.deepEqual(controlDuring, [false, false], 'neither binding may issue commands while the receipt is missing');
    assert.equal(observed, scenario !== 'after' && !lease);
    if (scenario === 'before') {
      assert.equal(staleRead, null);
      assert.equal(routes.includes('/api/projects/list'), false, 'a passive read cannot send the old head');
    }
    assert.equal(routes.filter(path => path.endsWith('/commit')).length, 1);
    assert.equal(routes.filter(path => path.endsWith('/owner/capability')).length, 1);
    if (!accepted.includes(scenario)) {
      assert.equal(saved.ok, false);
      assert.equal(routes.includes('/api/projects/read'), false);
      assert.equal(canControlCard(link), false);
      assert.equal(canControlCard(original), false);
      return;
    }
    assert.equal(saved.ok, true, JSON.stringify({ reason: saved.error?.reason || saved.reason, message: saved.error?.message,
      generation, after: cardControlGeneration(cardId), routes }));
    assert.equal(saved.envelope.contentHash, reported.projectHead);
    assert.equal(routes.filter(path => path === '/api/projects/read').length, 1);
    assert.equal(cardControlGeneration(cardId), generation);
    assert.equal(canControlCard(link), true);
    assert.equal(canControlCard(original), false);
  });
}
