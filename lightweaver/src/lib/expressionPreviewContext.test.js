import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useExpressionPreviewContext } from '../hooks/useExpressionPreviewContext.js';
import { sha256Canonical } from './projectRepository.js';

const project = { id: 'tree', layout: { strips: [{ id: 'branch' }] } };
const expected = sha256Canonical({ project, generation: 1, revision: 3, cardId: 'a', connected: true });

function mount(t) {
  const ownerDocument = { nodeType: 9, addEventListener() {} };
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  const previous = { window: globalThis.window, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: { HTMLIFrameElement: class {} }, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(async () => {
    try { await act(async () => root.unmount()); } finally { Object.assign(globalThis, previous); }
  });
  let context;
  const serializeProject = t.mock.fn(() => project);
  function Probe(props) {
    context = useExpressionPreviewContext(props);
    return null;
  }
  const render = async (view, props = {}) => {
    await act(async () => root.render(React.createElement(Probe, {
      view, serializeProject, projectLifecycle: { generation: 1, editedRevision: 3 },
      cardLink: { card: { id: 'a' } }, connected: true, ...props,
    })));
    return context;
  };
  return { render, serializeProject };
}

test('ordinary tab switches and pattern edits never serialize the project for a scene rehearsal', async t => {
  const { render, serializeProject } = mount(t);
  for (const view of ['pattern', 'layout', 'show', 'card', 'pattern']) {
    await render(view);
    await render(view, { cardLink: { card: { id: 'b' } }, projectLifecycle: { generation: 2, editedRevision: 4 } });
  }
  assert.equal(serializeProject.mock.callCount(), 0);
});

test('scene editors keep the exact project key, but a delayed start cannot cross a visit', async t => {
  const { render, serializeProject } = mount(t);
  const first = await render('pattern-lab');
  assert.equal(first.key, expected);
  const same = await render('pattern-lab');
  assert.equal(serializeProject.mock.callCount(), 1);
  assert.equal(first.canStart(expected), true);
  assert.equal(first.canStart(null), false);
  assert.equal(first.canStart('another-context'), false);
  const left = await render('pattern');
  assert.equal(left.canStart(left.key), false);
  const back = await render('pattern-lab');
  assert.equal(back.key, first.key);
  assert.equal(same.canStart(back.key), false);
  assert.equal(back.canStart(back.key), true);
  const show = await render('show', { showSceneEditorOpen: true });
  assert.equal(show.key, expected);
  assert.equal(show.canStart(show.key), true);
  assert.equal(back.canStart(show.key), false);
  await render('show');
  assert.equal(show.canStart(expected), false);
});

test('navigation stops an active rehearsal with the original identity, never masking a real mismatch', async t => {
  const { render } = mount(t);
  for (const changed of [
    { connected: false }, { cardLink: { readiness: { cardId: 'b' } } },
    { projectLifecycle: { generation: 2, editedRevision: 3 } }, { projectLifecycle: { generation: 1, editedRevision: 4 } },
    { serializeProject: () => ({ ...project, layout: { strips: [] } }) },
  ]) {
    const active = await render('pattern-lab');
    const stopping = await render('layout', { previewActive: true });
    assert.equal(stopping.key, active.key);
    assert.equal(stopping.editorHostActive, false);
    assert.equal(stopping.canStart(active.key), false);
    const mismatch = await render('layout', { previewActive: true, ...changed });
    assert.notEqual(mismatch.key, active.key);
    assert.equal((await render('layout')).key, null);
  }
});
