import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { receiveMessageOnPort } from 'node:worker_threads';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { CUSTOM_PATTERNS_KEY } from './customPatterns.js';
import { compilePattern, renderPixelFrame } from './frameEngine.js';
import { getPatternById } from './patternRegistry.js';
import { layoutPreviewNotice } from '../components/layout/hooks/layoutFrameOwner.js';
import { publishTimelineFrame, readTimelineEngagement, useTimelineEngagementState } from '../components/layout/timeline/timelineEngagement.js';

// Supply Vite's raw imports to the real isolation service. By default
// the attached iframe stays silent until a test answers its handshake.
const raw = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context);
    const text = readFileSync(new URL(url), 'utf8');
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(text)};` };
  },
});
const { usePlayingLayoutFrame } = await import('../components/layout/hooks/useIsolatedLayoutFrame.js').finally(() => raw.deregister());

function mountLayout(t, initiallyHidden = false) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let starts = 0, preview, visibilityChanged, attached;
  const document = {
    nodeType: 9, hidden: initiallyHidden,
    addEventListener(type, fn) { if (type === 'visibilitychange') visibilityChanged = fn; },
    removeEventListener(type, fn) { if (type === 'visibilitychange' && visibilityChanged === fn) visibilityChanged = null; },
    createElement(tag) {
      assert.equal(tag, 'iframe');
      return { dataset: {}, remove() { this.isConnected = false; } };
    },
    body: { append(frame) { starts++; attached = frame; frame.isConnected = true; } },
  };
  const previous = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT];
  Object.assign(globalThis, { window: { document, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} },
    document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document, addEventListener() {} });
  t.after(async () => {
    await act(async () => root.unmount());
    publishTimelineFrame({ engaged: false });
    [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT] = previous;
  });
  const covered = () => Boolean(readTimelineEngagement().frame);
  function Layout({ inputs, projectGeneration }) {
    preview = usePlayingLayoutFrame(inputs, { playing: false, lit: false, projectId: 'tree', projectGeneration, covered });
    useTimelineEngagementState(); // LayoutScreen reads this after its canvas hook.
    return null;
  }
  const request = async (patternId, projectGeneration = 0) => {
    const strips = Array.from({ length: 12 }, (_, i) => ({
      id: 'run' + i, patternId, pts: Array.from({ length: i ? 46 : 47 }, (_, x) => ({ x, y: i, p: x / 46 })),
    }));
    const inputs = { options: { patternId: 'aurora', strips }, mapping: { renderSegments: [] } };
    await act(async () => root.render(React.createElement(Layout, { inputs, projectGeneration })));
    return inputs;
  };
  // Answer through the service's own channel, after it has packed the
  // actual job. Tests control when the valid RGB reply reaches the owner.
  const beginReply = async patternId => {
    let port;
    attached.contentWindow = { postMessage(type, _, [peer]) {
      assert.equal(type, 'pattern-isolation-init');
      port = peer;
    } };
    attached.onload();
    t.after(() => port.close());
    const send = data => act(async () => {
      port.postMessage(data);
      await setImmediate();
      await setImmediate();
    });
    await send({ ready: true });
    assert.equal(receiveMessageOnPort(port)?.message.type, 'start');
    const packet = receiveMessageOnPort(port)?.message;
    assert.equal(packet?.type, 'render');
    const { id, sources, sampleCount } = packet.job;
    assert.equal(sources[0], getPatternById(patternId).code);
    assert.equal(sampleCount, 553);
    return value => send({ id, pixels: new Uint8Array(sampleCount * 3).fill(value) });
  };
  return {
    request, beginReply, get starts() { return starts; }, get preview() { return preview; },
    detach: () => attached.remove(),
    retry: () => act(async () => preview.retry()),
    cover: engaged => act(async () => publishTimelineFrame({ engaged, frame: engaged ? new Map() : null })),
    tick: ms => act(async () => t.mock.timers.tick(ms)),
    hide: hidden => act(async () => { document.hidden = hidden; visibilityChanged(); }),
  };
}

function installCustomPattern(t) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const pattern = { id: 'custom_still', code: 'return [71,71,71]' };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => key === CUSTOM_PATTERNS_KEY ? JSON.stringify([pattern]) : null,
  } });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  });
  return pattern.id;
}

function assertPlasma(layout, inputs) {
  assert.equal(layout.preview.error, null);
  const expected = renderPixelFrame({ ...inputs.options, t: 8.75, perStripFns: new Map([['plasma', compilePattern('plasma')]]) });
  assert.deepEqual([...layout.preview.store.read().values()], expected.stripFrames);
}

test('an adopted Layout gets its own opening still even after a previous copy with the same ID painted', async t => {
  const layout = mountLayout(t);
  await layout.request('fire', 0);
  await layout.tick(3000);
  assert.equal(layout.preview.error, null);
  assert.equal(layout.preview.store.read().size, 12);
  const inputs = await layout.request('plasma', 1);
  await layout.tick(3000);
  assertPlasma(layout, inputs);
  assert.equal(layout.starts, 2);
  await layout.request('ocean', 1);
  await layout.tick(3000);
  assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.', 'an edit is not a new project opening');
  assert.equal(layout.starts, 3);
});

for (const hidden of [true, false]) {
  test(`a Layout hidden ${hidden ? 'at mount' : 'during startup'} for 7.36s opens once in the foreground`, async t => {
    const layout = mountLayout(t, hidden);
    const inputs = await layout.request('plasma');
    if (!hidden) {
      await layout.tick(1000);
      await layout.hide(true);
    }
    await layout.tick(7360);
    assert.equal(layout.preview.error, null, 'no hidden startup can stop the next visible still');
    assert.equal(layout.starts, hidden ? 0 : 1, 'never start a hidden opening');
    assert.equal(layout.preview.store.read().size, 0);
    await layout.hide(false);
    const starts = hidden ? 1 : 2;
    assert.equal(layout.starts, starts);
    await layout.tick(2999);
    assert.equal(layout.preview.store.read().size, 0);
    assert.equal(layout.preview.error, null);
    await layout.tick(1);
    assertPlasma(layout, inputs);
    await layout.hide(true);
    await layout.hide(false);
    await layout.tick(7360);
    assert.equal(layout.starts, starts, 'a painted still does not restart on tab switches');
  });
}

for (const mode of ['edited at request', 'edited in flight', 'detached', 'already failed', 'interrupted twice']) {
  test(`tab activation cannot restart a Layout opening that was ${mode}`, async t => {
    const layout = mountLayout(t);
    const pattern = getPatternById('plasma'), original = pattern.code;
    t.after(() => { pattern.code = original; });
    if (mode === 'edited at request') pattern.code = 'return [0,1,2]';
    const inputs = await layout.request('plasma');
    pattern.code = mode === 'edited in flight' ? 'return [0,1,2]' : original;
    if (mode === 'detached') layout.detach();
    if (mode === 'already failed') { layout.detach(); await layout.tick(3000); }
    if (mode === 'interrupted twice') {
      await layout.hide(true);
      await layout.hide(false);
      assert.equal(layout.starts, 2);
    }
    await layout.hide(true);
    await layout.tick(7360);
    await layout.hide(false);
    await layout.tick(3000);
    assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.');
    assert.equal(layout.starts, mode === 'interrupted twice' ? 2 : 1);
    assert.equal(layout.preview.store.read().size, 0);
    const before = layout.starts;
    if (mode === 'detached') {
      await layout.hide(true);
      await layout.retry();
      assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.');
      await layout.hide(false);
      await layout.cover(true);
      await layout.retry();
      assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.');
      await layout.cover(false);
      assert.equal(layout.starts, before, 'a hidden or covered click cannot clear a failed owner');
    }
    await layout.retry();
    assert.equal(layout.starts, before + 1, 'manual Retry must start a current renderer after activation');
    await layout.tick(3000);
    if (mode === 'edited in flight') {
      assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.');
      assert.equal(layout.preview.store.read().size, 0);
    } else assertPlasma(layout, inputs);
  });
}

test('an edit while hidden cannot use the interrupted program’s opening still', async t => {
  const layout = mountLayout(t);
  await layout.request('plasma');
  await layout.hide(true);
  await layout.request('ocean');
  await layout.tick(7360);
  assert.equal(layout.starts, 1);
  await layout.hide(false);
  await layout.tick(3000);
  assert.equal(layout.starts, 2);
  assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.');
  assert.equal(layout.preview.store.read().size, 0);
});

test('an initially covered opening waits for Timeline to release the artwork', async t => {
  const layout = mountLayout(t);
  await layout.cover(true);
  const inputs = await layout.request('plasma');
  await layout.tick(7360);
  assert.equal(layout.starts, 0);
  await layout.cover(false);
  assert.equal(layout.starts, 1, 'uncovering a still gets no animation tick to request it');
  await layout.tick(3000);
  assertPlasma(layout, inputs);
  await layout.cover(true);
  await layout.cover(false);
  assert.equal(layout.starts, 1, 'returning to a finished still needs no new request');
});

test('Timeline covering a running stock opening discards its reply and resamples only when uncovered', async t => {
  const layout = mountLayout(t);
  const inputs = await layout.request('plasma');
  const reply = await layout.beginReply('plasma');
  let publications = 0;
  t.after(layout.preview.store.subscribe(() => publications++));
  await layout.cover(true);
  await reply(23);
  await layout.tick(7360);
  assert.equal(publications, 0);
  assert.equal(layout.starts, 1);
  assert.equal(layout.preview.error, null);
  await layout.cover(false);
  await layout.tick(3000);
  assert.equal(publications, 1, 'a discarded still has no subsequent animation tick');
  assertPlasma(layout, inputs);
  const starts = layout.starts;
  assert.ok(starts <= 2, 'allow at most one fresh renderer');
  await layout.cover(true);
  await layout.cover(false);
  await layout.tick(7360);
  assert.equal(layout.starts, starts);
  assert.equal(publications, 1, 'a finished opening must not rearm');
  assert.equal(layout.preview.error, null);
});

test('a tab switch and Timeline interruption share one automatic opening allowance', async t => {
  const layout = mountLayout(t);
  await layout.request('plasma');
  await layout.hide(true);
  await layout.hide(false);
  assert.equal(layout.starts, 2);
  const reply = await layout.beginReply('plasma');
  await layout.cover(true);
  await reply(23);
  await layout.cover(false);
  await layout.tick(7360);
  assert.equal(layout.starts, 2, 'a second interruption cannot restart the renderer');
  assert.equal(layout.preview.store.read().size, 0);
  assert.ok(layout.preview.error && !layout.preview.error.waiting, 'manual Retry remains available');
});

for (const when of ['while hidden', 'after activation']) {
  test(`a valid custom opening reply ${when} needs a visible manual Retry`, async t => {
    const layout = mountLayout(t);
    const id = installCustomPattern(t);
    await layout.request(id);
    const reply = await layout.beginReply(id);
    let publications = 0;
    t.after(layout.preview.store.subscribe(() => publications++));
    await layout.hide(true);
    if (when === 'after activation') await layout.hide(false);
    await reply(71);
    if (when === 'while hidden') await layout.hide(false);
    await layout.tick(7360);
    assert.equal(publications, 0, 'the old visibility epoch cannot publish');
    assert.equal(layout.starts, 1, 'custom code must not restart automatically');
    assert.ok(layout.preview.error && !layout.preview.error.waiting, 'the unlit canvas needs a way to retry');
    assert.equal(layoutPreviewNotice(layout.preview.error).detail, 'The preview was interrupted.');
    assert.equal(layoutPreviewNotice(new Error(layout.preview.error.message)).detail, 'Studio could not draw this pattern.');
    await layout.retry();
    assert.equal(layout.starts, 2);
    const fresh = await layout.beginReply(id);
    await fresh(71);
    assert.equal(publications, 1);
    assert.equal(layout.preview.store.read().get('run0').leds[0].r, 71);
    assert.equal(layout.preview.error, null);
  });
}

test('a discarded reply cannot publish or report interruption in a replacement project', async t => {
  const layout = mountLayout(t);
  const id = installCustomPattern(t);
  await layout.request(id);
  const stale = await layout.beginReply(id);
  const previous = layout.preview.store;
  await layout.hide(true);
  const inputs = await layout.request('plasma', 1);
  assert.notEqual(layout.preview.store, previous);
  await stale(71);
  await layout.hide(false);
  assert.equal(previous.read().size, 0);
  assert.equal(layout.preview.store.read().size, 0);
  assert.equal(layout.preview.error, null);
  assert.equal(layout.starts, 2);
  await layout.tick(3000);
  assertPlasma(layout, inputs);
});

for (const first of ['Timeline', 'tab']) {
  test(`an opening waits for both gates when ${first} becomes available first`, async t => {
    const layout = mountLayout(t, true);
    await layout.cover(true);
    const inputs = await layout.request('plasma');
    const [one, two] = first === 'Timeline' ? [layout.cover, layout.hide] : [layout.hide, layout.cover];
    await one(false);
    await layout.tick(7360);
    assert.equal(layout.starts, 0);
    await two(false);
    assert.equal(layout.starts, 1);
    await layout.tick(3000);
    assertPlasma(layout, inputs);
  });
}

test('a stale Retry cannot restart a replacement project or clear its failure', async t => {
  const layout = mountLayout(t);
  await layout.request('fire');
  layout.detach();
  await layout.tick(3000);
  const staleRetry = layout.preview.retry;
  await layout.request('plasma', 1);
  layout.detach();
  await layout.tick(3000);
  await act(async () => staleRetry());
  assert.equal(layout.starts, 2);
  assert.equal(layout.preview.error?.message, 'Pattern isolation startup deadline.');
});
