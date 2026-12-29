import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardController } from './cardController.js';
import { currentPatternPress, registerEditorInput } from './editorControl.js';
import { getSharedCardLink } from './cardLink.js';
import { getLightsDirector } from './lightsDirector.js';

const id = 'lw-123456789abc';
const installation = { verified: true, cardId: id, projectRevision: 4, projectFingerprint: 'a'.repeat(32) };
const ready = {
  app: 'Lightweaver', ok: true, cardId: id, bootId: 'B1', firmwareVersion: '1.9.1', buildId: 'b'.repeat(40),
  provisioningContractVersion: 1, runtimePhase: 'ready', commandReady: true, outputReady: true, knownGoodProject: true,
  projectId: 'tree', projectRevision: 4, projectFingerprint: installation.projectFingerprint, projectHead: 'd'.repeat(64),
  capabilities: { exactWrites: { version: 1 } },
};
const link = { card: { id }, expectedCard: { id, pickerSelectionId: 'tree-first' }, host: 'lightweaver-abcd.local',
  state: 'connected-direct', transport: 'direct', validatedBootId: ready.bootId, readiness: ready };

async function pair(t, initial = { editor: true, screen: 'Patterns' }, target = link) {
  const values = new Map(), channels = new Set(), messages = [];
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key) };
  let now = 100;
  function tab(tabId) {
    const flags = { current: true, focused: true, busy: false, hidden: false };
    const events = Object.assign(new EventTarget(), {
      document: { get hidden() { return flags.hidden; }, hasFocus: () => flags.focused },
      BroadcastChannel: class {
        constructor() { channels.add(this); }
        postMessage(data) {
          messages.push(data);
          if (!flags.silent) for (const peer of channels) {
            if (peer !== this) setImmediate(() => peer.onmessage?.({ data: structuredClone(data) }));
          }
        }
        close() { channels.delete(this); }
      },
    });
    const locks = { request: async (_, opts, run) => {
      assert.equal(opts.ifAvailable, true);
      flags.beforeLock?.();
      const result = run({});
      flags.afterLock?.();
      return result;
    } };
    const ctrl = createCardController({ now: () => now, tabId, events, storage, locks,
      blocked: () => flags.busy, request: () => assert.fail('no firmware ownership requests') });
    ctrl.select(target);
    t.after(ctrl.close);
    const choice = overrides => ctrl.request(target, { patternChoice: {
      event: { type: 'click', isTrusted: true }, installation, projectId: 'tree', paired: target.expectedCard,
      current: () => flags.current, ...overrides,
    } });
    return { ...ctrl, flags, choice };
  }
  const owner = tab('workbench');
  assert.ok((await owner.request(target, initial)).ok);
  const viewer = tab('stage');
  assert.equal(viewer.get(id).state, 'other');
  return { owner, viewer, messages, tab, advance: ms => { now += ms; } };
}

test('one trusted pattern choice on the same installed card asks the idle window to yield, then claims once', async t => {
  const { owner, viewer } = await pair(t);
  owner.flags.hidden = true;
  assert.equal((await viewer.request(link, { editor: true })).ok, false, 'ordinary editor callbacks cannot take control');
  const first = viewer.get(id).generation;
  assert.ok((await viewer.choice()).ok);
  assert.equal(viewer.get(id).generation, first + 1);
  assert.equal(viewer.get(id).reason, 'handoff', 'do not stream an old selection while applying the click');
  assert.ok((await viewer.request(link, { editor: true, screen: 'Patterns' })).ok);
  assert.equal(viewer.get(id).reason, 'tap');
  assert.equal(viewer.canControl(link), true);
  assert.equal(owner.canControl(link), false);
  assert.throws(() => owner.headers(link), { reason: 'controller-required', requestSent: false });
  assert.equal((await owner.renew(id)).ok, false);
  owner.flags.hidden = false;
  owner.observe(link);
  assert.equal(owner.get(id).state, 'other');
  assert.ok((await owner.choice()).ok, 'a new foreground press can return control');
  assert.equal(owner.canControl(link), true);
  assert.equal(viewer.canControl(link), false);
});

test('view, separate draft, stale install, background and ordinary actions never ask the incumbent to yield', async t => {
  const { owner, viewer, messages } = await pair(t);
  const count = messages.length;
  for (const choice of [{ event: { type: 'click', isTrusted: false } }, { event: { type: 'focus', isTrusted: true } },
    { installation: null }, { installation: { ...installation, verified: false, name: 'Tree' } },
    { installation: { ...installation, projectRevision: 3 } }, { installation: { ...installation, projectFingerprint: '' } },
    { projectId: 'separate-tree' }, { paired: { id, pickerSelectionId: 'different' } }, { current: () => false }]) {
    assert.equal((await viewer.choice(choice)).ok, false);
  }
  viewer.flags.hidden = true;
  assert.equal((await viewer.choice()).ok, false);
  viewer.flags.hidden = false;
  viewer.flags.focused = false;
  assert.equal((await viewer.choice()).ok, false);
  viewer.flags.focused = true;
  viewer.view(link);
  assert.equal((await viewer.choice()).ok, false);
  assert.equal(messages.length, count);
  assert.equal(owner.canControl(link), true);
});

test('pending installation evidence and a different boot, route or named project are never equivalent', async t => {
  for (const patch of [
    { bootId: 'B2' }, { hasCandidate: true }, { provisionalSetup: true }, { commandReady: false },
    { projectRevision: 5 }, { projectHead: 'e'.repeat(64) }, { projectFingerprint: 'f'.repeat(32) },
    { capabilities: {} }, { playbackReady: false }, { wifi: { networkBindingsPending: true } },
  ]) {
    const { owner, viewer } = await pair(t);
    owner.select({ ...link, readiness: { ...ready, ...patch }, validatedBootId: patch.bootId || ready.bootId });
    assert.equal((await viewer.choice()).ok, false, JSON.stringify(patch));
    assert.equal(viewer.canControl(link), false);
  }
});

test('a parked release or a card with no exact write support cannot request an automatic transfer', async t => {
  const { owner, viewer } = await pair(t);
  assert.ok((await owner.release(link)).ok);
  assert.ok((await viewer.request(link, { editor: true, screen: 'Patterns' })).ok);
  owner.observe(link);
  assert.equal((await owner.choice()).ok, false);
  assert.equal(viewer.canControl(link), true);
  const old = { ...link, readiness: { ...ready, capabilities: {} } };
  const unsafe = await pair(t, { editor: true }, old);
  assert.equal((await unsafe.viewer.choice()).ok, false);
  assert.equal(unsafe.owner.canControl(old), true);
});

for (const cause of ['save', 'interrupted', 'test', 'group', 'switch', 'owed receipt', 'newer press', 'stale lock']) {
  test('a pattern choice cannot interrupt ' + cause, async t => {
    const { owner, viewer, advance } = await pair(t);
    if (cause === 'save') owner.flags.busy = true;
    if (cause === 'interrupted') owner.holdCommand(link, owner.get(id).generation)(true);
    if (cause === 'test') assert.ok((await owner.setTest(link, true)).ok);
    if (cause === 'group') owner.note(link, 'All together', { groupSignal: new AbortController().signal });
    if (cause === 'switch') owner.select(null);
    if (cause === 'owed receipt') owner.accepted(link, owner.get(id).generation, '/api/config',
      { piece: { id: 'tree' }, projectRevision: 5, projectFingerprint: 'c'.repeat(32) });
    if (cause === 'newer press') owner.flags.beforeLock = () => { owner.flags.busy = true; };
    if (cause === 'stale lock') owner.flags.beforeLock = () => advance(3000);
    assert.equal((await viewer.choice()).ok, false);
    assert.equal(viewer.canControl(link), false);
    assert.equal(owner.canControl(link), true);
  });
}

test('the incumbent must answer even when the browser still remembers its exact grant', async t => {
  const { owner, viewer } = await pair(t);
  viewer.flags.silent = true;
  assert.equal((await viewer.choice()).ok, false);
  assert.equal(owner.canControl(link), true);
  assert.equal(viewer.canControl(link), false);
});

test('a reporting card with a remote owner cannot be displaced by a local pattern click', async t => {
  const target = { ...link, readiness: { ...ready, capabilities: { ...ready.capabilities, controllerLease: 1 },
    controller: { active: true, generation: 2, busy: false, label: 'Studio', expiresInMs: 15000 } } };
  let posted = false;
  const c = createCardController({ schedule: false, request: () => { posted = true; } });
  t.after(c.close);
  c.select(target);
  assert.equal(c.get(id).state, 'other');
  assert.equal((await c.request(target, { patternChoice: {
    event: { type: 'click', isTrusted: true }, installation, projectId: 'tree', paired: target.expectedCard, current: () => true,
  } })).ok, false);
  assert.equal(posted, false);
});

test('a third tab winning the released generation wins over an earlier consent', async t => {
  const { viewer, tab } = await pair(t);
  const third = tab('third');
  let racing;
  viewer.flags.beforeLock = () => {
    third.observe(link);
    racing = third.request(link, { editor: true });
  };
  assert.equal((await viewer.choice()).ok, false);
  assert.ok((await racing).ok);
  assert.equal(third.canControl(link), true);
  assert.equal(viewer.canControl(link), false);
});

test('a click cancelled between the local claim and its reply cannot leave the window in control', async t => {
  const { viewer } = await pair(t);
  viewer.flags.afterLock = () => { viewer.flags.current = false; };
  assert.equal((await viewer.choice()).ok, false);
  assert.equal(viewer.canControl(link), false);
});

test('pattern consent cannot survive another input, a stale connection or leaving and returning to the tab', t => {
  let selected = link;
  t.mock.method(getSharedCardLink(), 'getState', () => selected);
  const director = getLightsDirector();
  const before = director.getFrontScreen();
  director.setFrontScreen('pattern');
  const listeners = new Map(), doc = globalThis.document;
  globalThis.document = { hidden: false, addEventListener(key, fn) { listeners.set(key, fn); }, removeEventListener() {} };
  const unregister = registerEditorInput('pattern');
  t.after(() => {
    unregister();
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
    director.setFrontScreen(before);
  });
  const press = () => {
    listeners.get('click')({ isTrusted: true, target: { closest: () => ({ dataset: { roomPane: 'pattern' } }) } });
    return currentPatternPress(link, id, 'tree');
  };
  const first = press();
  assert.ok(first());
  const second = press();
  assert.equal(first(), false);
  assert.ok(second());
  selected = { ...link, missedPings: 1 };
  assert.equal(second(), false);
  selected = link;
  const third = press();
  globalThis.document.hidden = true;
  listeners.get('visibilitychange')?.();
  globalThis.document.hidden = false;
  assert.equal(third(), false);
});

for (const cause of ['selection', 'boot', 'hidden', 'project', 'busy', 'newer gesture', 'deadline']) {
  test('a delayed browser lock after consent cannot cross a change of ' + cause, async t => {
    const { owner, viewer, advance } = await pair(t);
    let waited = false;
    viewer.flags.beforeLock = () => {
      waited = true;
      if (cause === 'selection') { viewer.select(null); viewer.select(link); }
      if (cause === 'boot') viewer.select({ ...link, validatedBootId: 'new', readiness: { ...ready, bootId: 'new' } });
      if (cause === 'hidden') viewer.flags.hidden = true;
      if (cause === 'project') viewer.select({ ...link, readiness: { ...ready, projectRevision: 7 } });
      if (cause === 'busy') viewer.flags.busy = true;
      if (cause === 'newer gesture') viewer.flags.current = false;
      if (cause === 'deadline') advance(3000);
    };
    assert.equal((await viewer.choice()).ok, false);
    assert.ok(waited);
    assert.equal(viewer.canControl(link), false);
    assert.equal(owner.canControl(link), false);
  });
}
