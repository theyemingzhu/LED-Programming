import { test, expect } from '@playwright/test';

test('one scene save survives rerenders but cannot claim a newer edit or replacement project', async ({ page }) => {
  await page.route('**/scene-save-harness', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Scene save</title><main></main>',
  }));
  await page.goto('/scene-save-harness');
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh');
    refresh.default.injectIntoGlobalHook(window);
    const app = window as any;
    app.$RefreshReg$ = () => {};
    app.$RefreshSig$ = () => (type: any) => type;
    app.__vite_plugin_react_preamble_installed__ = true;
    const react = await import('/node_modules/.vite/deps/react.js');
    const React = react.default || react;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { default: Editor } = await import('/src/scene-expression/SceneExpressionEditor.jsx');
    const { createSceneExpression } = await import('/src/scene-expression/sceneExpressionEditorModel.js');
    const { compileWiring } = await import('/src/lib/wiringCompiler.js');
    const strips = [{ id: 'a', name: 'Area A', pixelCount: 2, pixels: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }];
    const wiring = { version: 1, outputs: [{ id: 'one', pin: 16, runIds: ['a'] }],
      runs: [{ id: 'a', type: 'strip', source: { stripId: 'a', from: 0, to: 1 }, physicalDirection: 'source-forward' }] };
    const scene = createSceneExpression({ id: 's', name: 'One click' });
    const fixture = { projectId: 'fixture', projectName: 'Fixture', strips, wiring,
      compiledWiring: compileWiring({ strips, wiring }), hidden: {}, palette: ['#ff0000', '#000000'] };
    app.saves = [];
    function Parent() {
      const [generation, replace] = React.useState(1);
      const [source, setSource] = React.useState({ version: 1, activeSceneId: scene.id, scenes: [scene] });
      const [refreshCount, redraw] = React.useState(0);
      app.redraw = () => redraw(1);
      app.replace = () => replace(2);
      const project = { ...fixture, expressionScenes: structuredClone(source), setExpressionScenes: setSource,
        projectLifecycle: { generation, editedRevision: 1 } };
      return React.createElement('div', { 'data-painted': refreshCount + '-' + generation },
        React.createElement(Editor, { project, onClose() {}, onSaveProject: () => new Promise((resolve, reject) => {
          app.saves.push({ resolve, reject, name: source.scenes[0].name, generation });
        }) }));
    }
    (client.createRoot || client.default.createRoot)(document.querySelector('main')).render(React.createElement(Parent));
  });
  const save = page.getByRole('button', { name: 'Save scene', exact: true });
  const title = page.getByLabel('Scene title');
  const receipts = () => page.evaluate(() => (window as any).saves.map((s: any) => [s.name, s.generation]));
  const saved = page.getByTestId('scene-expression-editor').getByText('Project saved', { exact: true });
  await save.click();
  await expect.poll(receipts).toEqual([['One click', 1]]);
  await page.evaluate(() => (window as any).redraw());
  await expect(page.locator('[data-painted="1-1"]')).toHaveCount(1);
  await page.evaluate(() => (window as any).saves[0].resolve({ ok: true }));
  await expect.soft(saved).toBeVisible({ timeout: 2200 });
  expect(await receipts()).toEqual([['One click', 1]]);
  await title.fill('Next');
  await save.click();
  await expect.poll(receipts).toHaveLength(2);
  await title.fill('Still editing');
  await page.evaluate(() => (window as any).saves[1].resolve({ ok: true }));
  await expect(save).toBeEnabled();
  await expect(saved).toHaveCount(0);
  await save.click();
  await expect.poll(receipts).toHaveLength(3);
  await page.evaluate(() => (window as any).replace());
  await expect(page.locator('[data-painted="1-2"]')).toHaveCount(1);
  await page.evaluate(() => (window as any).saves[2].resolve({ ok: true }));
  await expect(save).toBeEnabled();
  await expect(saved).toHaveCount(0);
  expect(await receipts()).toEqual([['One click', 1], ['Next', 1], ['Still editing', 1]]);
  await save.click();
  await expect.poll(receipts).toHaveLength(4);
  await page.evaluate(() => (window as any).saves[3].reject(new Error('storage stopped')));
  await expect(page.getByText('Save failed. Your edits remain open.')).toBeVisible();
  await expect(title).toHaveValue('Still editing');
});

test('mounted Flow rejects imported missing-bank source, preserves alias, and keeps the page clock responsive', async ({ page }, testInfo) => {
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ body: '', contentType: 'text/css' }));
  await page.route('**/flow-trust-harness', route => route.fulfill({ body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Flow source trust</title>', contentType: 'text/html' }));
  await page.goto('/flow-trust-harness');
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh'); refresh.default.injectIntoGlobalHook(window);
    (window as any).$RefreshReg$ = () => {}; (window as any).$RefreshSig$ = () => (type: any) => type; (window as any).__vite_plugin_react_preamble_installed__ = true;
    const reactModule = await import('/node_modules/.vite/deps/react.js'); const React = reactModule.default || reactModule;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { default: SceneExpressionEditor } = await import('/src/scene-expression/SceneExpressionEditor.jsx');
    const { createSceneExpression } = await import('/src/scene-expression/sceneExpressionEditorModel.js');
    const { compileWiring } = await import('/src/lib/wiringCompiler.js');
    const { saveCustomPattern } = await import('/src/lib/customPatterns.js');
    // An imported custom asset may use a static card-bank ID whose modern
    // bundled source is absent. Synthetic page canaries only, no real secrets.
    (window as any).__FLOW_CANARY = 173;
    saveCustomPattern({ id: 'warm-white', name: 'Synthetic imported shadow', code: 'this.__FLOW_EXECUTED = this.__FLOW_CANARY; return [173, 0, 0];' });
    saveCustomPattern({ id: 'sunset', name: 'Synthetic alias shadow', code: 'this.__FLOW_EXECUTED = this.__FLOW_CANARY; return [173, 0, 0];' });
    const strips = [{ id: 'a', name: 'Area A', pixelCount: 2, pixels: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }];
    const wiring = { version: 1, outputs: [{ id: 'one', pin: 16, runIds: ['a'] }], runs: [{ id: 'a', type: 'strip', source: { stripId: 'a', from: 0, to: 1 }, physicalDirection: 'source-forward' }] };
    const scene = createSceneExpression({ id: 'imported-flow', name: 'Imported Flow source fixture' });
    scene.defaults.pattern.rendererId = 'warm-white';
    scene.defaults.color = { kind: 'palette', colors: ['#ff0000', '#000000'] };
    scene.steps[0].assignments = [{ selection: { areaIds: ['strip:a'], domain: 'continuous', flow: { version: 1, directions: {} } } }];
    const project = { projectId: 'synthetic-import', projectName: 'Synthetic import', strips, wiring,
      compiledWiring: compileWiring({ strips, wiring }), expressionScenes: { version: 1, activeSceneId: scene.id, scenes: [scene] },
      hidden: {}, palette: ['#ff0000', '#000000'] };
    const host = document.createElement('div'); document.body.append(host);
    const root = (client.createRoot || client.default.createRoot)(host);
    root.render(React.createElement(SceneExpressionEditor, { project, onSaveProject() {}, onClose() {} }));
    (window as any).__FLOW_TICKS = 0;
    setInterval(() => (window as any).__FLOW_TICKS++, 20);
  });
  await expect(page.getByTestId('scene-expression-editor')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__FLOW_TICKS)).toBeGreaterThan(5);
  expect(await page.evaluate(() => (window as any).__FLOW_EXECUTED)).toBeUndefined();
  await expect(page.getByRole('region', { name: 'Scene preview' })).toContainText('Preview unavailable');
  await page.screenshot({ path: testInfo.outputPath('missing-source-rejected.png'), fullPage: true });
  await page.getByLabel('Scene pattern').selectOption('sunset');
  await expect(page.getByRole('region', { name: 'Scene preview' })).not.toContainText('Preview unavailable');
  await expect(page.locator('.sexp-flow-row')).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).__FLOW_EXECUTED)).toBeUndefined();
  await page.screenshot({ path: testInfo.outputPath('bundled-alias-preserved.png'), fullPage: true });
});

test('actual Studio Flow controls reject an imported source shadow and keep the valid alias usable', async ({ page }, testInfo) => {
  await page.goto('/#screen=pattern-lab', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const { saveCustomPattern } = await import('/src/lib/customPatterns.js');
    (window as any).__FLOW_CANARY = 173;
    saveCustomPattern({ id: 'warm-white', name: 'Synthetic imported shadow', code: 'this.__FLOW_EXECUTED = this.__FLOW_CANARY; return [173, 0, 0];' });
  });
  await page.getByTestId('pattern-lab-build-scene').click();
  await page.getByRole('button', { name: '+ Area' }).click();
  await page.getByLabel('Scene pattern').selectOption('warm-white');
  await page.getByLabel('Pattern domain').selectOption('continuous');
  await expect(page.getByRole('region', { name: 'Scene preview' })).toContainText('Preview unavailable');
  expect(await page.evaluate(() => (window as any).__FLOW_EXECUTED)).toBeUndefined();
  await page.screenshot({ path: testInfo.outputPath('studio-missing-source-rejected.png'), fullPage: false });
  await page.getByLabel('Scene pattern').selectOption('sunset');
  await expect(page.getByRole('region', { name: 'Scene preview' })).not.toContainText('Preview unavailable');
  await page.getByRole('button', { name: 'Play scene', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Scene preview' })).toContainText('Playing');
  expect(await page.evaluate(() => (window as any).__FLOW_EXECUTED)).toBeUndefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('studio-bundled-alias-phone.png'), fullPage: false });
});
