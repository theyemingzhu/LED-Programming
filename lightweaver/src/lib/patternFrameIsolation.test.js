import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { receiveMessageOnPort } from 'node:worker_threads';
import { getPatternById } from './patternRegistry.js';

const raw = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context);
    const text = readFileSync(new URL(url), 'utf8');
    return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(text) };
  },
});
const { createPatternFrameService } = await import('./patternFrameIsolation.js').finally(() => raw.deregister());

const job = id => ({ sources: [getPatternById(id).code], descriptors: [[id, 0]], samples: [{ source: 0, args: [0] }] });

// The real isolation service and ports, with a test peer in place of the
// iframe. Count handshakes separately from commands to start a fresh Worker.
function mount(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let frame, port, starts = 0, workers = 0, owner = { sandbox: {} };
  const original = globalThis.document;
  globalThis.document = {
    createElement: () => ({ dataset: {}, remove() { this.isConnected = false; } }),
    body: { append(element) {
      frame = element;
      frame.isConnected = true;
      frame.contentWindow = { postMessage(type, _, [peer]) {
        assert.equal(type, 'pattern-isolation-init');
        starts++;
        port = peer;
        t.after(() => peer.close());
        port.postMessage({ ready: true });
      } };
      frame.onload();
    } },
  };
  const service = createPatternFrameService({ animatedPreview: true, getPreviewOwner: () => owner, ...options });
  t.after(() => { service.dispose(); globalThis.document = original; });
  async function begin(input) {
    const result = service.render(input);
    await setImmediate();
    await setImmediate();
    let message = receiveMessageOnPort(port)?.message;
    if (message?.type === 'start') { workers++; message = receiveMessageOnPort(port)?.message; }
    assert.equal(message?.type, 'render');
    const { id } = message.job;
    const peer = port;
    return { result, id, reply: (data = {}) => peer.postMessage({ id, pixels: new Uint8Array([id, 0, 0]), ...data }) };
  }
  return {
    service, begin, counts: () => [starts, workers], detach: () => frame.remove(),
    edit: () => { owner = { ...owner }; }, replace: () => { owner = { sandbox: {} }; },
    async finish(input) { const request = await begin(input); request.reply(); await request.result; },
  };
}

test('one active stock preview can start a fresh worker without reopening its ready sandbox', async t => {
  const view = mount(t);
  await view.finish(job('ocean'));
  view.edit();
  const fire = await view.begin(job('fire'));
  fire.reply({ id: 1, pixels: new Uint8Array([99, 0, 0]) });
  await assert.rejects(view.service.render(job('plasma')), /already pending/);
  fire.reply();
  assert.deepEqual([...await fire.result], [2, 0, 0]);
  await view.finish(job('fire'));
  await view.finish(job('ripple'));
  assert.deepEqual(view.counts(), [1, 3]);
});

test('a same-turn switch cannot take the slot of a submitted frame before its first await resumes', async t => {
  const view = mount(t);
  await view.finish(job('fire'));
  const submitted = Promise.allSettled([view.service.render(job('fire')), view.service.render(job('ocean'))]);
  await Promise.resolve();
  view.service.dispose();
  const [first, second] = await submitted;
  assert.match(first.reason.message, /disposed/);
  assert.match(second.reason.message, /already pending/);
});

test('a superseded reply, new owner or detached preview requires a fresh sandbox', async t => {
  const view = mount(t);
  const old = await view.begin(job('ocean'));
  view.edit();
  old.reply();
  await old.result;
  await view.finish(job('ripple'));
  view.replace();
  await view.finish(job('fire'));
  view.detach();
  await view.finish(job('ocean'));
  assert.deepEqual(view.counts(), [4, 4]);
});

test('visibility loss revokes reuse both while idle and while a reply is pending', async t => {
  const view = mount(t);
  await view.finish(job('fire'));
  view.service.forgetSandbox();
  const pending = await view.begin(job('ocean'));
  view.service.forgetSandbox();
  pending.reply();
  await pending.result;
  await view.finish(job('ripple'));
  assert.deepEqual(view.counts(), [3, 3]);
});

for (const [name, options] of [
  ['no owner', { getPreviewOwner: null }],
  ['an explicit startup limit', { startupMs: 500 }],
  ['an explicit frame limit', { deadlineMs: 400 }],
  ['the mapper renderer', { dialect: 'mapper' }],
  ['layout', { animatedPreview: false, layoutPreview: true }],
]) {
  test('no sandbox reuse for ' + name, async t => {
    const view = mount(t, options);
    await view.finish(job('ocean'));
    await view.finish(job('fire'));
    assert.deepEqual(view.counts(), [2, 2]);
  });
}

test('altered, mixed, missing or duplicate source evidence never reuses a sandbox in either direction', async t => {
  const view = mount(t);
  await view.finish(job('ocean'));
  let count = 1;
  for (const input of [
    { ...job('fire'), sources: [getPatternById('fire').code + ' '] },
    { ...job('fire'), descriptors: [] },
    { ...job('fire'), descriptors: [['fire', 0], ['fire', 0]] },
    { ...job('fire'), sources: [getPatternById('fire').code, getPatternById('plasma').code], descriptors: [['fire', 0], ['plasma', 1]] },
  ]) {
    await view.finish(input);
    await view.finish(job('ocean'));
    count += 2;
    assert.deepEqual(view.counts(), [count, count]);
  }
});

test('replaced workers still fail closed on invalid replies, the normal deadline and disposal', async t => {
  const view = mount(t);
  await view.finish(job('ocean'));
  const broken = await view.begin(job('fire'));
  broken.reply({ pixels: new Uint8Array(4) });
  await assert.rejects(broken.result, /Invalid pattern frame/);
  await view.finish(job('ripple'));
  const silent = await view.begin(job('ocean'));
  t.mock.timers.tick(2200);
  await assert.rejects(silent.result, /execution deadline/);
  await view.finish(job('fire'));
  const pending = await view.begin(job('plasma'));
  view.service.dispose();
  await assert.rejects(pending.result, /disposed/);
  assert.deepEqual(view.counts(), [3, 6]);
});
