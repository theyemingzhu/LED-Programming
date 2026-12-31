import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { compilePattern, renderPixelFrame } from './frameEngine.js';

// Supply Vite's raw imports to the real isolation service. The only DOM
// behavior needed by the hook is an attached iframe that never sends ready.
const raw = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context);
    const text = readFileSync(new URL(url), 'utf8');
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(text)};` };
  },
});
const { usePlayingLayoutFrame } = await import('../components/layout/hooks/useIsolatedLayoutFrame.js').finally(() => raw.deregister());

test('an adopted Layout gets its own opening still even after a previous copy with the same ID painted', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let starts = 0, preview;
  const document = {
    nodeType: 9, hidden: false, addEventListener() {}, removeEventListener() {},
    createElement(tag) {
      assert.equal(tag, 'iframe');
      return { dataset: {}, remove() { this.isConnected = false; } };
    },
    body: { append(frame) { starts++; frame.isConnected = true; } },
  };
  const previous = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT];
  Object.assign(globalThis, { window: { document, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} },
    document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: document, addEventListener() {} });
  t.after(async () => {
    await act(async () => root.unmount());
    [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT] = previous;
  });
  function Layout({ inputs, projectGeneration }) {
    preview = usePlayingLayoutFrame(inputs, { playing: false, lit: false, projectId: 'tree', projectGeneration });
    return null;
  }
  const request = async (patternId, projectGeneration) => {
    const strips = Array.from({ length: 12 }, (_, i) => ({
      id: 'run' + i, patternId, pts: Array.from({ length: i ? 46 : 47 }, (_, x) => ({ x, y: i, p: x / 46 })),
    }));
    const inputs = { options: { patternId: 'aurora', strips }, mapping: { renderSegments: [] } };
    await act(async () => root.render(React.createElement(Layout, { inputs, projectGeneration })));
    await act(async () => t.mock.timers.tick(3000));
    return inputs;
  };
  await request('fire', 0);
  assert.equal(preview.error, null);
  assert.equal(preview.store.read().size, 12);
  const inputs = await request('plasma', 1);
  assert.equal(preview.error, null);
  const expected = renderPixelFrame({ ...inputs.options, t: 8.75, perStripFns: new Map([['plasma', compilePattern('plasma')]]) });
  assert.deepEqual([...preview.store.read().values()], expected.stripFrames);
  assert.equal(starts, 2);
  await request('ocean', 1);
  assert.equal(preview.error?.message, 'Pattern isolation startup deadline.', 'an edit is not a new project opening');
  assert.equal(starts, 3);
});
