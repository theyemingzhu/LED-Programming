import { expect, test, type Page } from '@playwright/test';

// Two fictional workers share the same revisioned library. The only server
// in this fixture is an in-memory object. No sign-in, cards or Studio launch.
test.beforeEach(async ({ context, baseURL, page }) => {
  await context.routeWebSocket(() => true, socket => socket.close());
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL || url.pathname.startsWith('/api/')) return route.abort();
    if (url.pathname === '/workspace-fixture') return route.fulfill({
      contentType: 'text/html',
      body: `<script type="module">
        import RefreshRuntime from '/@react-refresh';
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {};
        window.$RefreshSig$ = () => type => type;
        window.__vite_plugin_react_preamble_installed__ = true;
      </script><div id="root"></div>`,
    });
    return route.continue();
  });
  await page.clock.install();
  await mount(page, 'A');
  await page.clock.pauseAt(new Date(Date.now() + 10_000));
});

async function mount(page: Page, account: string, assets = {}) {
  await page.goto('/workspace-fixture');
  await page.evaluate(async ({ account, assets }) => {
    const { React, createRoot, CloudLibraryProvider, useCloudLibrary, ProjectProvider, CloudLibraryError } =
      await import('/tests/helpers/cloudHarnessRuntime.js');
    const { saveCustomPattern, updateCustomPattern } = await import('/src/lib/customPatterns.js');
    const { savePatternLabDraft } = await import('/src/lib/patternLabStorage.js');
    const { createPatternLabRecipe } = await import('/src/lib/patternLabRecipe.js');
    const { readWorkspaceAssets } = await import('/src/lib/workspaceAssets.js');
    const f: any = (window as any).fixture = {
      account, assets, writes: [], readWorkspaceAssets,
      edit: (name: string) => {
        const palette = ['#113355', '#335577'];
        saveCustomPattern({ id: 'custom-glow', name, palette, code: 'return rgb(0, 0, 0);' });
        updateCustomPattern('custom-glow', { code: 'return rgb(1, 0, 0);' });
        savePatternLabDraft(createPatternLabRecipe({ id: 'draft-glow', name, palette }));
      },
    };
    const client = {
      getAccountSession: async () => ({ username: f.account, role: 'worker', displayName: f.account }),
      logout: async () => {},
      listProjects: async () => [],
      readAsset: async (kind: string) => {
        if (kind === 'custom-patterns' && f.holdReads) {
          const person = f.account;
          await new Promise(resolve => { f['release' + person] = resolve; });
        }
        if (!f.assets[kind]) throw new CloudLibraryError('not_found', 'No saved asset', { status: 404 });
        return structuredClone(f.assets[kind]);
      },
      writeAsset: async (kind: string, { baseRevision, value }: any) => {
        const revision = f.assets[kind]?.revision || 0;
        f.writes.push(f.account + ':' + kind);
        if (baseRevision !== revision) throw new CloudLibraryError('revision_conflict', 'Changed', { status: 409 });
        return f.assets[kind] = { revision: revision + 1, value: structuredClone(value) };
      },
    };
    function View() {
      f.library = useCloudLibrary();
      return React.createElement('div', null, f.library.librarySettled && f.library.session.username);
    }
    createRoot(document.getElementById('root')).render(React.createElement(ProjectProvider, null,
      React.createElement(CloudLibraryProvider, { client }, React.createElement(View))));
  }, { account, assets });
  await expect(page.locator('#root')).toHaveText(account);
}

async function changeAccount(page: Page, account: string, via = 'logout') {
  if (via === 'reload') {
    await mount(page, account, await page.evaluate(() => (window as any).fixture.assets));
  } else {
    await page.evaluate(async ({ account, via }) => {
      const f = (window as any).fixture;
      if (via === 'logout') await f.library.logout();
      f.account = account;
      await f.library.retrySession();
    }, { account, via });
    await expect(page.locator('#root')).toHaveText(account);
  }
}

async function snapshot(page: Page) {
  await page.clock.runFor(500);
  return page.evaluate(() => {
    const f = (window as any).fixture;
    const local = f.readWorkspaceAssets();
    return {
      local: [local.customPatterns[0]?.name, local.patternLabDrafts[0]?.name],
      online: [f.assets['custom-patterns']?.value.customPatterns[0]?.name, f.assets['pattern-lab-drafts']?.value.patternLabDrafts[0]?.name],
      palette: f.assets['custom-patterns']?.value.customPatterns[0]?.palette,
      revisions: f.assets['custom-patterns']?.value.customPatternRevisions['custom-glow']?.length,
      writes: f.writes, conflict: f.library.workspaceAssets.conflict?.kind,
    };
  });
}

for (const via of ['logout', 'direct', 'reload']) {
  test('unsent pattern and saved Lab draft stay with A through ' + via, async ({ page }) => {
    await page.evaluate(() => (window as any).fixture.edit('First'));
    await changeAccount(page, 'B', via);
    const b = await snapshot(page);
    expect(b.writes).toEqual([]);
    expect(b.local).toEqual([undefined, undefined]);
    await changeAccount(page, 'A');
    expect(await snapshot(page)).toMatchObject({
      writes: ['A:custom-patterns', 'A:pattern-lab-drafts'], local: ['First', 'First'], online: ['First', 'First'],
      palette: ['#113355', '#335577'], revisions: 1,
    });
  });
}

test('B sees shared saved versions and both workers keep their own outstanding changes', async ({ page }) => {
  await page.evaluate(() => (window as any).fixture.edit('Shared'));
  expect((await snapshot(page)).online).toEqual(['Shared', 'Shared']);
  await page.evaluate(() => {
    const f = (window as any).fixture;
    f.writes = [];
    f.edit('First');
  });
  await changeAccount(page, 'B');
  expect(await snapshot(page)).toMatchObject({ writes: [], local: ['Shared', 'Shared'] });
  await page.evaluate(() => (window as any).fixture.edit('Second'));
  await changeAccount(page, 'A');
  expect(await snapshot(page)).toMatchObject({
    writes: ['A:custom-patterns', 'A:pattern-lab-drafts'], online: ['First', 'First'],
  });
  await changeAccount(page, 'B', 'reload');
  expect(await snapshot(page)).toMatchObject({
    writes: [], local: ['Second', 'Second'], online: ['First', 'First'], conflict: 'custom-patterns',
  });
});

test('an old tab cannot upload the new account’s local edits as its own', async ({ page, context }) => {
  await page.evaluate(() => (window as any).fixture.edit('First'));
  const other = await context.newPage();
  await mount(other, 'B');
  await other.evaluate(() => (window as any).fixture.edit('Second'));
  expect((await snapshot(page)).writes).toEqual([]);
  expect(await snapshot(other)).toMatchObject({
    online: ['Second', 'Second'], writes: ['B:custom-patterns', 'B:pattern-lab-drafts'],
  });
});

test('when a stale tab joins B it cannot mistake B’s new snapshot for A’s pending copy', async ({ page, context }) => {
  await page.evaluate(() => (window as any).fixture.edit('First'));
  const other = await context.newPage();
  await mount(other, 'B');
  await other.evaluate(() => (window as any).fixture.edit('Second'));
  await changeAccount(page, 'B');
  expect(await page.evaluate(() => (window as any).fixture.readWorkspaceAssets().customPatterns[0]?.name)).toBe('Second');
  await changeAccount(page, 'A');
  expect(await snapshot(page)).toMatchObject({ local: ['First', 'First'], online: ['First', 'First'] });
});

for (const keyPrefix of ['lw_cloud_unsent_workspace', 'lw_workspace_assets_snapshot']) {
  test('storage refusal preserves the unsent copy during ' + keyPrefix, async ({ page }) => {
    await page.evaluate(keyPrefix => {
      const f = (window as any).fixture;
      f.edit('First');
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith(keyPrefix)) throw new Error('No space');
        save.call(this, key, value);
      };
      f.restore = () => { Storage.prototype.setItem = save; };
    }, keyPrefix);
    await changeAccount(page, 'B');
    expect(await snapshot(page)).toMatchObject({ writes: [], local: ['First', 'First'] });
    await page.evaluate(() => (window as any).fixture.restore());
    await changeAccount(page, 'A');
    expect((await snapshot(page)).online).toEqual(['First', 'First']);
    await changeAccount(page, 'B');
    await page.evaluate(() => (window as any).fixture.edit('Shared'));
    expect((await snapshot(page)).online).toEqual(['Shared', 'Shared']);
    await changeAccount(page, 'A');
    expect((await snapshot(page)).local).toEqual(['Shared', 'Shared']);
  });
}

async function remoteChanged(page: Page, holdReads = false) {
  await page.evaluate(() => (window as any).fixture.edit('Shared'));
  await snapshot(page);
  await page.evaluate(holdReads => {
    const f = (window as any).fixture;
    f.writes = [];
    f.edit('First');
    const remote = f.assets['custom-patterns'];
    remote.revision++;
    remote.value.customPatterns[0].name = 'New shared';
    f.holdReads = holdReads;
  }, holdReads);
}

test('a delayed conflict read cannot send the rest of A’s batch after B takes over', async ({ page }) => {
  await remoteChanged(page, true);
  await page.clock.runFor(500);
  await page.evaluate(() => {
    const f = (window as any).fixture;
    f.account = 'B';
    f.switching = f.library.retrySession();
  });
  await expect.poll(() => page.evaluate(() => Boolean((window as any).fixture.releaseB))).toBe(true);
  await page.evaluate(() => (window as any).fixture.releaseA());
  const during = await snapshot(page);
  await page.evaluate(async () => {
    const f = (window as any).fixture;
    f.releaseB();
    await f.switching;
  });
  expect(during.writes).toEqual(['A:custom-patterns']);
  expect((await snapshot(page)).writes).toEqual(['A:custom-patterns']);
});

test('a retained Keep both action cannot change B’s local or shared versions', async ({ page }) => {
  await remoteChanged(page);
  expect((await snapshot(page)).conflict).toBe('custom-patterns');
  await page.evaluate(() => {
    const f = (window as any).fixture;
    f.resolve = f.library.resolveWorkspaceAssetConflict;
    f.writes = [];
    const remote = f.assets['custom-patterns'];
    remote.revision++;
    remote.value.customPatterns[0].name = 'Latest shared';
  });
  await changeAccount(page, 'B');
  await page.evaluate(() => (window as any).fixture.resolve('keep-both'));
  expect(await snapshot(page)).toMatchObject({ local: ['Latest shared', 'First'], writes: [] });
});
