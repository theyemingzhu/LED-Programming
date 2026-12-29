import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { colorOrderAnswers, solveColorOrder } from '../../../lib/usbLedColorOrder.js';
import { selectedTestTarget } from '../../../lib/lightTestSession.js';

// Exercise the actual Wiring panel question through delivery changes, without
// starting a stream, mounting the rest of Layout or contacting a card.
const source = readFileSync(new URL('./WireColorCheck.jsx', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace('export function WireColorCheck', 'function WireColorCheck');
const { code } = transformSync(source, { loader: 'jsx' });

function practice(verification = null) {
  const cardId = 'lw-aabbccddeeff', projectId = 'piece', bootId = 'A';
  const link = { card: { id: cardId }, validatedBootId: bootId, readiness: { cardId, projectId, bootId } };
  const grant = { target: selectedTestTarget(link), generation: 7 };
  const control = { state: 'owned', busy: true, generation: grant.generation };
  const frame = { cardId, bootId, projectId, level: 'test', screen: 'layout', source: 'Check colors', ackAt: 10 };
  const events = [];
  const props = { cardId, projectId, testSession: grant, wholePiece: true, connected: true, sending: true,
    setController: () => events.push('confirmed'), onDone: () => events.push('done') };
  const slots = [], effects = [];
  let index, view;
  const env = {
    React, colorOrderAnswers, solveColorOrder, selectedTestTarget,
    useState(value) {
      const i = index++;
      if (!(i in slots)) slots[i] = value;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useRef(value) { return slots[index++] ??= { current: value }; },
    useLayoutEffect(effect, deps) {
      const i = index++;
      if (slots[i]?.every((v, k) => v === deps[k])) return;
      slots[i] = deps;
      effects.push(effect);
    },
    getCardLinkState: () => link, getCardController: () => control,
    getFrameEvidence: () => frame, getLightsDirector: () => ({ isFollowing: () => props.sending }),
    async readColorOrder({ stillCurrent }) {
      events.push('read');
      return { order: 'GRB', stillCurrent };
    },
    async verifyColorOrder() { events.push('verify'); if (verification) await verification; },
    async correctColorOrder() { events.push('write'); },
  };
  const render = Function(...Object.keys(env), code + '\nreturn WireColorCheck;')(...Object.values(env));
  async function paint(patch) {
    Object.assign(props, patch);
    for (let pass = 0; pass < 2; pass++) {
      index = 0;
      view = render(props);
      for (const run of effects.splice(0)) run();
      await new Promise(resolve => setImmediate(resolve));
    }
    return renderToStaticMarkup(view);
  }
  const button = (id, node = view) => {
    if (!React.isValidElement(node)) return null;
    if (node.props['data-testid'] === 'wire-colors-' + id) return node.props;
    return React.Children.toArray(node.props.children).map(child => button(id, child)).find(Boolean);
  };
  return { frame, props, control, events, paint, button };
}

test('an interrupted color check invites a fresh read only after the same test is delivering again', async () => {
  const p = practice();
  await p.paint();
  const oldYes = p.button('yes');
  p.button('no').onClick();
  await p.paint();
  p.button('G').onClick();
  await p.paint();
  const oldAnswer = p.button('R');
  await p.paint({ sending: false });
  assert.ok(!p.button('yes') && !p.button('R') && !p.button('retry'));
  p.frame.ackAt++;
  const back = await p.paint({ sending: true });
  assert.doesNotMatch(back, /test stopped/i);
  assert.match(back, /Check again/);
  assert.deepEqual(p.events, ['read']);
  p.button('retry').onClick();
  await p.paint();
  assert.ok(p.button('yes') && !p.button('R'));
  oldAnswer.onClick();
  oldYes.onClick();
  await p.paint();
  assert.deepEqual(p.events, ['read', 'read']);
  p.button('yes').onClick();
  await p.paint();
  assert.deepEqual(p.events, ['read', 'read', 'verify', 'confirmed', 'done']);
});

test('a stale picture, changed test, boot or other stream cannot reopen a color check', async () => {
  for (const change of [null, p => { p.props.testSession = { ...p.props.testSession }; },
    p => { p.frame.bootId = 'B'; }, p => { p.frame.source = 'Test lights'; }, p => { p.control.generation++; }]) {
    const p = practice();
    await p.paint();
    await p.paint({ sending: false });
    if (change) p.frame.ackAt++;
    change?.(p);
    await p.paint({ sending: true });
    assert.ok(!p.button('yes') && !p.button('retry'));
    assert.deepEqual(p.events, ['read']);
  }
});

test('a late confirmation cannot finish the interrupted question or release the recovered stream', async () => {
  let release;
  const p = practice(new Promise(resolve => { release = resolve; }));
  await p.paint();
  p.button('yes').onClick();
  await p.paint({ sending: false });
  p.frame.ackAt++;
  await p.paint({ sending: true });
  assert.equal(p.button('retry').disabled, true);
  release();
  await p.paint();
  assert.equal(p.button('retry').disabled, false);
  p.control.generation++;
  p.button('retry').onClick();
  await p.paint();
  assert.deepEqual(p.events, ['read', 'verify']);
});

test('a delayed retry press cannot start a question in a new test grant on the same card', async () => {
  const p = practice();
  await p.paint();
  await p.paint({ sending: false });
  p.frame.ackAt++;
  await p.paint({ sending: true });
  const retry = p.button('retry');
  await p.paint({ testSession: { ...p.props.testSession } });
  retry.onClick();
  await p.paint();
  assert.deepEqual(p.events, ['read']);
  assert.ok(!p.button('retry') && !p.button('yes'));
});

test('a controller change before the next render cannot confirm a late color answer', async () => {
  let release;
  const p = practice(new Promise(resolve => { release = resolve; }));
  await p.paint();
  p.button('yes').onClick();
  p.control.generation++;
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(p.events, ['read', 'verify']);
});
