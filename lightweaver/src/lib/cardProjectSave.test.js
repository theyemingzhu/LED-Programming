import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { saveProjectToCardFromGesture } from './cardProjectSave.js';
import { cardSaveHoldsUpdate, holdUpdateForCardSave } from './keepOnPiece.js';
import { ProjectHeadConflictError } from './projectRepository.js';

test('deliberate card save pairs physically, reports progress, and saves through the repository', async () => {
  const events = [];
  const authority = {
    ownerCapability: '',
    async issueOwnerCapability(input) { events.push(['issue', input]); this.ownerCapability = 'cap'; return 'cap'; },
  };
  const result = await saveProjectToCardFromGesture({
    authority,
    envelope: { projectId: 'p1' },
    expectedHead: 'head-1',
    commissioningProof: 'owner-confirmed-physical-control',
    repositoryFactory: () => ({ save: async (...args) => { events.push(['save', ...args]); return { contentHash: 'head-2' }; } }),
    onProgress: value => events.push(['progress', value]),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(events.filter(event => event[0] === 'progress').map(event => event[1]), ['pairing', 'uploading', 'verifying', 'complete']);
  assert.equal(events[0][1].expectedProjectHead, 'head-1');
});

test('only a bounded no-touch layout copy can reuse a fresh permission on the same project head', async () => {
  for (const [change, grants] of [
    [{}, 0], [{ ownerCapabilityExpectedHead: 'other' }, 1], [{ ownerCapabilityRemainingMs: 45000 }, 1],
    [{ ownerCapability: '' }, 1], [{ readiness: { capabilities: {} } }, 1],
  ]) {
    let issued = 0;
    const opts = {
      authority: {
        ownerCapability: 'cap', ownerCapabilityRemainingMs: 58000, ownerCapabilityExpectedHead: 'head',
        readiness: { capabilities: { ownerNoTouch: 1 } },
        async issueOwnerCapability() { issued++; }, ...change,
      },
      expectedHead: 'head', envelope: {}, commissioningProof: 'owner-confirmed-physical-control',
      repositoryFactory: () => ({ save: async () => ({}) }),
    };
    assert.equal((await saveProjectToCardFromGesture({ ...opts, reuseLayoutPermission: true })).ok, true);
    assert.equal(issued, grants);
    await saveProjectToCardFromGesture(opts);
    assert.equal(issued, grants + 1);
  }
});

test('card save names pairing, conflict, quota, and cancellation failures', async () => {
  const base = { envelope: {}, commissioningProof: 'physical', repositoryFactory: () => ({ save: async () => ({}) }) };
  const forbidden = new Error('touch a card control to pair'); forbidden.status = 403;
  assert.equal((await saveProjectToCardFromGesture({ ...base, authority: { issueOwnerCapability: async () => { throw forbidden; } } })).reason, 'pairing-required');
  assert.equal((await saveProjectToCardFromGesture({ ...base, authority: { issueOwnerCapability: async () => 'cap' }, repositoryFactory: () => ({ save: async () => { throw new ProjectHeadConflictError({ contentHash: 'new' }); } }) })).reason, 'head-conflict');
  const quota = new Error('quota'); quota.code = 'quota-exceeded';
  assert.equal((await saveProjectToCardFromGesture({ ...base, authority: { issueOwnerCapability: async () => 'cap' }, repositoryFactory: () => ({ save: async () => { throw quota; } }) })).reason, 'quota-exceeded');
  const controller = new AbortController(); controller.abort();
  assert.equal((await saveProjectToCardFromGesture({ ...base, signal: controller.signal, authority: { issueOwnerCapability: async () => 'cap' } })).reason, 'cancelled');
});

test('Settings exposes the explicit physical-pairing card-save gesture and source label', async () => {
  const source = await readFile(new URL('../v3/lw-settings.jsx', import.meta.url), 'utf8');
  assert.match(source, /Save project to this card/);
  assert.match(source, /touch a physical control/i);
  assert.match(source, /saveProjectToCardFromGesture/);
  assert.match(source, /projectCopySource/);
});

test('Settings defers Studio updates through editable readback and releases on every exit', async () => {
  const source = await readFile(new URL('../v3/lw-settings.jsx', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('const saveProjectToCard = async'), source.indexOf('const themeLabel ='));
  const noop = () => {};
  for (const outcome of ['complete', 'cancelled', 'throw']) {
    const copy = Promise.withResolvers();
    const cardProjectSaveAbortRef = {};
    let status;
    const deps = {
      cardHost: 'practice.invalid', getActiveCardTransportAuthority: () => ({ cardId: 'card' }),
      cardLink: {}, cardNeedsTouch: () => false, projectLifecycle: {}, serializeProject: noop, createProjectEnvelope: noop,
      setCardProjectSave: state => { status = state.status; }, setStatus: noop, setStatusKind: noop,
      setProjectCopySource: noop, markProjectPersisted: noop, cardProjectSaveAbortRef, holdUpdateForCardSave,
      saveProjectToCardFromGesture: ({ onProgress }) => { onProgress('verifying'); return copy.promise; },
    };
    const save = new Function(...Object.keys(deps), code + 'return saveProjectToCard;')(...Object.values(deps));
    const pending = save();
    assert.equal(status, 'pending');
    const heldDuringReadback = cardSaveHoldsUpdate();
    if (outcome === 'throw') {
      copy.reject(new Error('interrupted'));
      await assert.rejects(pending, /interrupted/);
    } else {
      if (outcome === 'cancelled') cardProjectSaveAbortRef.current.abort();
      copy.resolve(outcome === 'complete' ? { ok: true } : { ok: false, reason: 'cancelled' });
      await pending;
      assert.equal(status, outcome);
    }
    assert.equal(heldDuringReadback, true, 'Studio must not reload while the editable copy is returning');
    assert.equal(cardSaveHoldsUpdate(), false, outcome);
    assert.equal(cardProjectSaveAbortRef.current, null);
  }
});

test('card save: an old card and a no-touch card take the same path; an unexpected 403 still reads as pairing-required', async () => {
  const run = async authorityExtra => {
    const events = [];
    const result = await saveProjectToCardFromGesture({
      authority: { issueOwnerCapability: async () => { events.push('capability'); }, cardId: 'lw-1', ...authorityExtra },
      envelope: {}, commissioningProof: 'owner-confirmed-physical-control',
      repositoryFactory: () => ({ save: async envelope => { events.push('save'); return envelope; } }),
      onProgress: progress => events.push(progress),
    });
    return { ok: result.ok, events };
  };
  const old = await run({ readiness: { capabilities: {} } });
  assert.equal(old.ok, true);
  assert.deepEqual(await run({ readiness: { capabilities: { ownerNoTouch: 1 } } }), old);
  const forbidden = new Error('touch a card control to pair'); forbidden.status = 403;
  for (const readiness of [{}, { capabilities: { ownerNoTouch: 1 } }]) {
    const refused = await saveProjectToCardFromGesture({
      authority: { readiness, issueOwnerCapability: async () => { throw forbidden; } },
      envelope: {}, commissioningProof: 'x', repositoryFactory: () => ({ save: async () => ({}) }),
    });
    assert.equal(refused.reason, 'pairing-required');
  }
});

test('Settings and the card page ask for a touch only of a card that needs one, and show the old-card sentence on an unexpected 403', async () => {
  const settings = await readFile(new URL('../v3/lw-settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /cardNeedsTouch\(cardLink\?\.readiness\)/);
  assert.match(settings, /needsTouch && !window\.confirm\(/);
  assert.match(settings, /setStatus\(OLD_CARD_TOUCH_SENTENCE\)/);
  assert.match(settings, /Nothing needs pressing on the card/);
  const shell = await readFile(new URL('../v3/app.jsx', import.meta.url), 'utf8');
  assert.match(shell, /cardNeedsTouch\(\{ readiness: cardLink\.readiness, evidence: cardEvidence \}\)/);
  assert.match(shell, /Choose Continue to save to this card\./);
  const cardPage = await readFile(new URL('../card-main.jsx', import.meta.url), 'utf8');
  assert.match(cardPage, /cardNeedsTouch\(authority\)/);
  assert.match(cardPage, /Continue to get a short editing permission for this exact card\./);
  const scene = await readFile(new URL('../scene-expression/sceneExpressionInstall.js', import.meta.url), 'utf8');
  assert.match(scene, /pairing-required'\) return OLD_CARD_TOUCH_SENTENCE/);
});
