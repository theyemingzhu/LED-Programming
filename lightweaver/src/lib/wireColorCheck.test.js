import assert from 'node:assert/strict';
import test from 'node:test';
import { correctColorOrder, readColorOrder, verifyColorOrder } from './wireColorCheck.js';
import { solveColorOrder } from './usbLedColorOrder.js';
import { pushLiveHardwareToCard } from './cardLiveControl.js';

test('a color question dismissed before dispatch cannot post through an existing authority', async () => {
  let writes = 0;
  const authority = { request: async () => { writes++; return { ok: true }; } };
  await assert.rejects(pushLiveHardwareToCard({ colorOrder: 'RGB' }, {
    host: '192.168.0.30', authority, previewStillCurrent: () => false, autoDiscover: false,
  }));
  assert.equal(writes, 0);
});

function practice() {
  const cardId = 'lw-aabbccddeeff';
  const projectId = 'tree';
  const led = { pixels: 553, colorOrder: 'GRB' };
  const status = {
    app: 'Lightweaver', cardId, bootId: 'A', buildId: 'b', projectId,
    projectRevision: 9, projectHead: 'head', projectFingerprint: 'print', led,
    runtimePhase: 'ready', knownGoodProject: true, outputReady: true, commandReady: true,
    capabilities: { controllerLease: 1 }, controller: { active: true, generation: 11, busy: true },
  };
  const paired = { id: cardId, pickerSelectionId: 'choice' };
  const link = { host: '192.168.0.30', state: 'connected-direct', transport: 'direct',
    card: paired, expectedCard: paired, validatedBootId: 'A', readiness: structuredClone(status), operationGeneration: 2 };
  const session = { link, paired, generation: 7, wireGeneration: 11, owned: true };
  const writes = [];
  let visible = true;
  const deps = {
    session: () => session,
    read: async () => structuredClone(status),
    write: async (body, options) => {
      assert.equal(options.autoDiscover, false);
      assert.equal(options.expectedCardId, cardId);
      assert.equal(options.previewStillCurrent(), true);
      writes.push(body);
      led.colorOrder = body.colorOrder;
      return { ok: true, cardId, stateRevision: 3 };
    },
  };
  return { status, writes, session, deps, leave() { visible = false; },
    start: () => readColorOrder({ cardId, projectId, stillCurrent: () => visible }, deps) };
}

test('opening or confirming only reads the card’s live order and length', async () => {
  const card = practice();
  const check = await card.start();
  assert.equal(check.order, 'GRB');
  assert.equal(check.pixelCount, 553);
  assert.equal(await verifyColorOrder(check), check);
  assert.equal(await correctColorOrder(check, 'GRB'), check);
  assert.deepEqual(card.writes, []);
});

test('a deliberate swap on a GRB card sends exactly one RGB command and needs fresh readback', async () => {
  const card = practice();
  const check = await card.start();
  const next = await correctColorOrder(check, solveColorOrder(check.order, { R: 'G', G: 'R' }));
  assert.equal((await verifyColorOrder(next)).order, 'RGB');
  assert.deepEqual(card.writes, [{ colorOrder: 'RGB' }]);
});

test('invalid or missing live order never becomes a default', async () => {
  for (const order of ['', null, 'RGBW', 'oops']) {
    const card = practice();
    card.status.led.colorOrder = order;
    await assert.rejects(card.start(), /color order/i);
    assert.deepEqual(card.writes, []);
  }
});

test('a restart, changed order, scope, controller or wiring keeps the old answers from writing', async () => {
  for (const change of [
    c => c.leave(), c => c.session.generation++, c => { c.session.owned = false; },
    c => { c.session.link.state = 'disconnected'; }, c => { c.session.link.operationGeneration++; },
    c => { c.session.paired.pickerSelectionId = 'another'; },
    c => { c.status.led.colorOrder = 'GBR'; }, c => { c.status.led.pixels++; },
    c => { c.status.controller.generation++; }, c => { c.status.controller.busy = false; },
    c => { c.status.bootId = 'B'; }, c => { c.status.projectHead = 'foreign'; },
    c => { c.status.projectId = 'mandala'; }, c => { c.status.cardId = 'lw-112233445566'; },
    c => { c.status.commandReady = false; }, c => { c.status.blackout = true; },
    c => { c.status.wiringProbation = { active: true }; }, c => { c.status.safeMode = true; },
    c => { c.status.wifi = { transitionPending: true }; },
  ]) {
    const card = practice();
    const check = await card.start();
    change(card);
    await assert.rejects(correctColorOrder(check, 'RGB'), /color order|card|test/i);
    assert.deepEqual(card.writes, []);
  }
});

test('a conflicting acknowledgement, lost grant or failed readback never confirms or retries', async () => {
  for (const change of [
    (c, ack) => { ack.ok = false; }, (c, ack) => { ack.colorOrder = 'BGR'; },
    (c, ack) => { ack.cardId = 'lw-112233445566'; }, (c, ack) => { ack.bootId = 'B'; },
    c => { c.status.led.colorOrder = 'GRB'; }, c => { c.status.led.colorOrder = ''; },
    c => { c.status.bootId = 'B'; }, c => c.leave(), c => { c.session.generation++; },
  ]) {
    const card = practice();
    const write = card.deps.write;
    card.deps.write = async (...args) => { const ack = await write(...args); change(card, ack); return ack; };
    const check = await card.start();
    await assert.rejects(correctColorOrder(check, 'RGB'));
    assert.equal(card.writes.length, 1);
  }
});

test('an older card still needs its own local test grant and verified order', async () => {
  const card = practice();
  for (const status of [card.status, card.session.link.readiness]) {
    delete status.capabilities;
    delete status.controller;
  }
  card.session.wireGeneration = null;
  const next = await correctColorOrder(await card.start(), 'RGB');
  assert.equal(next.order, 'RGB');
  card.session.owned = false;
  await assert.rejects(verifyColorOrder(next));
  assert.deepEqual(card.writes, [{ colorOrder: 'RGB' }]);
});
