import assert from 'node:assert/strict';
import test from 'node:test';
import { createCardController } from './cardController.js';

const id = 'lw-111122223333';
const other = 'lw-444455556666';
const free = { generation: 0, active: false, busy: false, expiresInMs: 0, label: '', screen: '' };
const live = { ...free, generation: 1, active: true, expiresInMs: 15000, label: 'Stage', screen: 'Layout' };
function link(controller, change = {}) {
  const readiness = { cardId: id, projectId: 'circle', projectRevision: 1, projectHead: 'a'.repeat(64),
    bootId: 'boot', capabilities: controller ? { controllerLease: 1 } : {}, controller, ...change };
  return { host: '192.168.1.15', transport: 'direct', state: 'connected-direct', card: { id: readiness.cardId },
    readiness, validatedBootId: readiness.bootId };
}
const local = { schedule: false, events: null, locks: null, blocked: () => false };

for (const legacy of [false, true]) test('Edit a draft survives another save, install and release on ' +
  (legacy ? 'a same-browser card' : 'a card with a controller'), async () => {
  const memory = new Map();
  const storage = { getItem: key => memory.get(key), setItem: (key, value) => memory.set(key, value),
    removeItem: key => memory.delete(key) };
  const actions = [];
  const request = async (target, body) => {
    actions.push(body.action);
    return { ok: true, cardId: target.id, bootId: target.bootId, controller: { ...live,
      generation: body.expectedGeneration + 1, label: body.label, screen: body.screen } };
  };
  const a = createCardController({ ...local, storage, request, tabId: 'desk' });
  const b = createCardController({ ...local, storage, request, tabId: 'room' });
  const first = link(legacy ? null : live);
  if (legacy) assert.ok((await b.request(first)).ok);
  a.select(first);
  a.view(first);
  for (const change of [{ projectRevision: 2 }, { projectHead: 'b'.repeat(64) },
    { projectId: 'alternate' }, { bootId: 'restart' }]) {
    const changed = link(legacy ? null : live, change);
    a.select(changed);
    assert.equal(a.get(id).state, 'view', JSON.stringify(change));
    assert.equal(a.canControl(changed), false);
  }
  if (legacy) assert.ok((await b.release(first)).ok);
  const idle = link(legacy ? null : { ...free, generation: 2 }, { projectRevision: 2 });
  a.select(idle);
  assert.equal(a.get(id).state, 'view');
  for (const gesture of [{ editor: true }, { group: true }, { save: true }]) {
    assert.equal((await a.request(idle, gesture)).reason, 'controller-required');
  }
  assert.deepEqual(actions, []);
  const second = link(legacy ? null : free, { cardId: other });
  a.select(second);
  assert.ok((await a.request(second, { editor: true })).ok);
  a.select(idle);
  assert.equal(a.get(id).state, 'view');
  assert.ok((await a.request(idle, { take: true })).ok);
  assert.equal(a.canControl(idle), true);
  assert.deepEqual(actions, legacy ? [] : ['claim', 'claim']);
  a.close();
  b.close();
});

// Let the same card answer a status read after applying a command but
// before returning its response. The request and all reads stay in memory.
function opening(t, action = 'claim') {
  let time = 1000;
  const c = createCardController({ ...local, now: () => time, storage: null, tabId: 'desk' });
  t.after(c.close);
  const first = link(action === 'claim' ? free : live);
  c.select(first);
  const response = Promise.withResolvers();
  const requests = [];
  const abort = new AbortController();
  const result = c.request(first, {
    editor: action === 'claim', take: action === 'take', screen: 'Patterns', signal: abort.signal,
    fetchImpl: async (_, init) => { requests.push(JSON.parse(init.body)); return response.promise; },
  });
  const body = requests[0];
  assert.equal(body.action, action);
  const info = { ...live, label: body.label, screen: body.screen, generation: body.expectedGeneration + 1 };
  const finish = async (change = {}, status = 200) => {
    response.resolve(Response.json({ ok: true, cardId: id, bootId: 'boot', controller: info, ...change }, { status }));
    return result;
  };
  return { c, first, info, finish, requests, abort, advance: ms => { time += ms; } };
}

for (const action of ['claim', 'take']) test('an exact ' + action + ' can answer after its status without a second press', async t => {
  const { c, first, info, requests, finish } = opening(t, action);
  c.select(link({ ...info, expiresInMs: 13500 }));
  c.select(first); // Older, pre-grant poll arriving out of order.
  assert.equal(c.canControl(first), false);
  assert.throws(() => c.headers(first));
  assert.equal(c.get(id).state, 'checking');
  assert.ok((await finish()).ok);
  assert.equal(c.get(id).state, 'owned');
  assert.equal(c.headers(first)['X-Lightweaver-Controller-Generation'], String(info.generation));
  assert.equal(requests.length, 1);
});

test('a status report is never a grant without a matching live success for that exact press', async t => {
  for (const [name, change, status] of [
    ['HTTP failure', {}, 503], ['refused', { ok: false }], ['card', { cardId: other }], ['boot', { bootId: 'changed' }],
    ['owner', { controller: { label: 'Another PC' } }], ['screen', { controller: { screen: 'Card' } }],
    ['generation', { controller: { generation: 2 } }], ['inactive', { controller: { active: false } }],
    ['busy', { controller: { busy: true } }], ['expired', { controller: { expiresInMs: 0 } }],
  ]) {
    const { c, first, info, finish, requests } = opening(t);
    c.select(link(info));
    const reply = change.controller ? { controller: { ...info, ...change.controller } } : change;
    assert.equal((await finish(reply, status)).ok, false, name);
    assert.equal(c.canControl(first), false, name);
    assert.equal(requests.length, 1);
  }
});

test('a delayed success never extends a shorter lifetime already reported by the card', async t => {
  for (const delay of [100, 250]) {
    const { c, first, info, finish, advance } = opening(t);
    c.select(link({ ...info, expiresInMs: 200 }));
    advance(delay);
    assert.equal((await finish()).ok, delay < 200);
    advance(200);
    assert.equal(c.canControl(first), false);
  }
});

test('an opening reply cannot skip over an intervening generation even without a poll', async t => {
  const { c, first, info, finish } = opening(t);
  assert.equal((await finish({ controller: { ...info, generation: info.generation + 1 } })).ok, false);
  assert.equal(c.canControl(first), false);
});

test('a newer controller, changed target or cancelled press retires even a successful delayed reply', async t => {
  for (const reason of ['rival', 'newer', 'released', 'busy', 'project', 'revision', 'restarted', 'switched',
    'route', 'aborted', 'expired']) {
    const { c, first, info, finish, abort, advance } = opening(t);
    c.select(link(info));
    if (reason === 'rival') c.select(link({ ...info, label: 'Another PC' }));
    if (reason === 'newer') c.select(link({ ...info, generation: 2 }));
    if (reason === 'released') c.select(link({ ...free, generation: 2 }));
    if (reason === 'busy') c.select(link({ ...info, busy: true }));
    if (reason === 'project') c.select(link(info, { projectId: 'other' }));
    if (reason === 'revision') c.select(link(info, { projectRevision: 2 }));
    if (reason === 'restarted') c.select(link(info, { bootId: 'new' }));
    if (reason === 'switched') c.select(link(free, { cardId: other }));
    if (reason === 'route') c.select({ ...link(info), host: '192.168.1.16' });
    if (reason === 'aborted') abort.abort();
    if (reason === 'expired') advance(15001);
    c.select(first);
    assert.equal((await finish()).ok, false, reason);
    assert.equal(c.canControl(first), false, reason);
  }
});
