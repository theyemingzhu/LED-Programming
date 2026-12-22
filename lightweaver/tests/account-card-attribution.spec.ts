import { expect, test, type Page } from '@playwright/test';

// Render the hooks in an empty page. Sessions, card observations and the
// library are in memory. No Studio launch, real sign-in, network or hardware.
test.beforeEach(async ({ context, baseURL }) => {
  await context.routeWebSocket(() => true, socket => socket.close());
  await context.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== baseURL || pathname.startsWith('/api/')) return route.abort();
    if (pathname === '/card-account-fixture') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    const stubs: Record<string, string> = {
      '/src/state/CloudLibraryContext.jsx': 'export const useOptionalCloudLibrary = () => window.fixture.library',
      '/src/state/ProjectContext.jsx': 'export const useProject = () => window.fixture.project',
      '/src/lib/cardPicker.js': "export const readPickerLabel = () => 'Lantern'",
      '/src/lib/cardLink.js': `
        export const subscribeCardLink = () => () => {};
        export const getCardLinkState = () => window.fixture.link;
        export const isCardLinkConnected = link => link.state === 'connected-direct';
        export const isCardLinkUserDisconnected = link => link.reason === 'disconnected-by-user';
      `,
    };
    return stubs[pathname] ? route.fulfill({ contentType: 'text/javascript', body: stubs[pathname] }) : route.continue();
  });
});

async function mount(page: Page, first = 'A', visibleToA = true) {
  await page.goto('/card-account-fixture');
  await page.evaluate(async ({ first, visibleToA }) => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
    const { useAccountCards } = await import('/src/state/useAccountCards.js');
    const { useArtworks, CURRENT_ARTWORK_KEY } = await import('/src/state/useArtworks.js');
    const { useArtworkSend, useArtworkSeenReport } = await import('/src/state/useArtworkSend.js');
    const { getArtworkSendNotice } = await import('/src/lib/artworkSendNotice.js');
    (window as any).IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.getElementById('root'));
    const cardId = 'lw-123456789abc';
    const artwork = { id: 'art', projectId: 'remote', cardId };
    localStorage.setItem(CURRENT_ARTWORK_KEY, artwork.id);
    const link = {
      state: 'connected-direct', host: '10.0.0.25', card: { id: cardId, name: 'Lantern' },
      readiness: { app: 'Lightweaver', cardId, bootId: 'boot', buildId: 'abcd', buildNumber: 1200, firmwareVersion: '1.2.3' },
    };
    const f: any = (window as any).fixture = {
      calls: [], person: first, cardId, link, notice: getArtworkSendNotice,
      project: { readProjectLifecycle: () => ({ generation: 1, editedRevision: 1 }) },
      render: async (person = f.person, next = f.link) => {
        f.person = person;
        f.link = next;
        await React.act(async () => root.render(React.createElement(Probe)));
      },
      invoke: (fn: () => void) => React.act(async () => { fn(); }),
    };
    const record = (call: string) => f.calls.push(f.person + ':' + call);
    const client = {
      listCards: async () => [],
      saveCard: async (id: string) => { record('remember'); return { cardId: id }; },
      forgetCard: async () => { record('forget'); },
      listArtworks: async () => ({ places: [], artworks: !f.hideArt && (visibleToA || f.person !== 'A') ? [artwork] : [] }),
      publishArtwork: async () => { record('publish'); },
      reportArtwork: async (_: string, body: any) => {
        record(body.installedRevision ? 'install' : 'seen');
        if (f.failReport) throw new Error('No reply');
      },
    };
    const run = async (fn: () => Promise<unknown>) => {
      try { return { ok: true, value: await fn() }; } catch { return { ok: false, error: {} }; }
    };
    function Probe() {
      // Staff share the artwork list. Only a customer has limited visibility.
      const restricted = f.hideArt || (!visibleToA && f.person === 'A');
      const session = f.person
        ? { status: 'authenticated', username: f.person, role: restricted ? 'customer' : 'worker' }
        : { status: 'loading' };
      f.cards = useAccountCards({ client, session });
      f.library = {
        session, ...useArtworks({ client, session, run }), activeRemoteProject: { id: 'remote' },
        settleOnlineSave: async () => {
          record('save');
          if (f.hold) await new Promise(resolve => { f.release = resolve; });
          return { ok: true, project: { revision: 2 } };
        },
      };
      useArtworkSeenReport();
      f.send = useArtworkSend();
      return null;
    }
    await f.render();
  }, { first, visibleToA });
}

for (const path of ['direct', 'loading', 'reload']) {
  test('switch via ' + path + ' leaves the inherited connection alone until explicit reconnect', async ({ page }) => {
    await mount(page, 'A', false);
    expect(await page.evaluate(() => (window as any).fixture.calls)).toEqual(['A:remember']);
    if (path === 'reload') await mount(page, 'B');
    else await page.evaluate(async loading => {
      const f = (window as any).fixture;
      f.calls = [];
      if (loading) await f.render('');
      await f.render('B');
    }, path === 'loading');
    const result = await page.evaluate(async () => {
      const f = (window as any).fixture;
      const live = f.link;
      await f.render('B', { ...live, state: 'reconnecting' });
      await f.render('B', { ...live, host: '10.0.0.26' });
      const inherited = f.calls.splice(0);
      await f.render('B', { state: 'disconnected', reason: 'disconnected-by-user', card: null });
      await f.render('B', live);
      return { inherited, reconnected: f.calls.sort() };
    });
    expect(result).toEqual({ inherited: [], reconnected: ['B:remember', 'B:seen'] });
  });
}

test('the original worker can resume and stale rename and forget actions cannot follow the switch', async ({ page }) => {
  await mount(page);
  const result = await page.evaluate(async () => {
    const f = (window as any).fixture;
    const { renameCard, forgetCard } = f.cards;
    const initial = f.calls.splice(0);
    await f.render('B');
    await f.invoke(() => { renameCard({ id: f.cardId }, 'Old'); forgetCard(f.cardId); });
    const switched = f.calls.splice(0);
    await f.render('A');
    return { initial: initial.sort(), switched, returned: f.calls };
  });
  expect(result.initial).toEqual(['A:remember', 'A:seen']);
  expect(result.switched).toEqual([]);
  expect(result.returned).toContain('A:remember');
});

test('a fresh connection can sync for B without seeing A’s artwork during the switch', async ({ page }) => {
  await mount(page);
  const calls = await page.evaluate(async () => {
    const f = (window as any).fixture;
    const live = f.link;
    f.calls = [];
    await f.render('A', { state: 'disconnected', reason: 'disconnected-by-user' });
    f.hideArt = true;
    await f.render('B', live);
    await f.render('B', { ...live, host: '10.0.0.26' });
    await f.render('B', { ...live, host: '10.0.0.26' });
    return f.calls;
  });
  expect(calls).toEqual(['B:remember', 'B:remember']);
});

test('a pending save and an old confirmation cannot publish after switching', async ({ page }) => {
  await mount(page);
  const calls = await page.evaluate(async () => {
    const f = (window as any).fixture;
    f.calls = [];
    f.hold = true;
    const send = f.send;
    await f.invoke(() => send({ cardId: f.cardId }));
    await f.render('B');
    f.hold = false;
    await f.invoke(() => f.release());
    const pending = f.calls;
    const live = f.link;
    f.calls = [];
    await f.render('B', { state: 'disconnected', reason: 'disconnected-by-user' });
    await f.render('B', live);
    f.calls = [];
    await f.invoke(() => send({ cardId: f.cardId }));
    return { pending, afterReconnect: f.calls };
  });
  expect(calls).toEqual({ pending: ['A:save'], afterReconnect: [] });
});

for (const change of ['unchanged', 'worker', 'round trip', 'card', 'card round trip']) {
  test('retry after a failed artwork report with ' + change, async ({ page }) => {
    await mount(page);
    const result = await page.evaluate(async change => {
      const f = (window as any).fixture;
      f.failReport = true;
      await f.invoke(() => f.send({ cardId: f.cardId }));
      const retry = f.notice().retry;
      f.failReport = false;
      if (change === 'worker' || change === 'round trip') await f.render('B');
      if (change === 'round trip') await f.render('A');
      if (change.startsWith('card')) {
        const live = f.link;
        const id = 'lw-999999999999';
        await f.render('A', { ...live, card: { id }, readiness: { ...live.readiness, cardId: id } });
        if (change === 'card round trip') await f.render('A', live);
      }
      f.calls = [];
      const visible = Boolean(f.notice()?.retry);
      await f.invoke(retry);
      return { visible, writes: f.calls };
    }, change);
    expect(result).toEqual(change === 'unchanged'
      ? { visible: true, writes: ['A:save', 'A:publish', 'A:install'] }
      : { visible: false, writes: [] });
  });
}
