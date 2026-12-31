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
        export const subscribeCardLink = listener => {
          window.fixture.listeners.add(listener);
          return () => window.fixture.listeners.delete(listener);
        };
        export const getCardLinkState = () => window.fixture.link;
        // Keep the whole connection boundary in memory, including the
        // offline layout receipt consulted after a project has been sent.
        export const getSharedCardLink = () => ({ getState: getCardLinkState, subscribe: subscribeCardLink });
        export const projectAfterLayoutBackup = () => null;
        export const sameLayoutBackupSelection = () => false;
        export const sameRestartLayout = () => false;
        export const isCardLinkConnected = link => link.state === 'connected-direct';
        export const isCardTransportConnected = isCardLinkConnected;
        export const isCardLinkUserDisconnected = link => link.reason === 'disconnected-by-user';
      `,
    };
    return stubs[pathname] ? route.fulfill({ contentType: 'text/javascript', body: stubs[pathname] }) : route.continue();
  });
});

async function mount(page: Page, first = 'A', visibleToA = true, connected = true) {
  await page.goto('/card-account-fixture');
  await page.evaluate(async ({ first, visibleToA, connected }) => {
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
    const pairing = JSON.parse(localStorage.getItem('lw_card_identity_v1') || 'null')
      || { version: 1, id: cardId, exactWritesRequired: true, pickerSelectionId: 'first-choice' };
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(pairing));
    const link = {
      state: 'connected-direct', host: '10.0.0.25', card: { id: cardId, name: 'Lantern' },
      readiness: { app: 'Lightweaver', cardId, bootId: 'boot', buildId: 'abcd', buildNumber: 1200, firmwareVersion: '1.2.3' },
      expectedCard: pairing,
    };
    const f: any = (window as any).fixture = {
      calls: [], person: first, cardId, live: link, notice: getArtworkSendNotice, listeners: new Set(),
      link: connected ? link : { state: 'disconnected', reason: 'never-connected', expectedCard: pairing },
      emit: (state: any) => {
        f.link = state;
        for (const listener of f.listeners) listener(state);
      },
      project: { readProjectLifecycle: () => ({ generation: 1, editedRevision: 1 }) },
      render: async (person = f.person, next = f.link) => {
        f.person = person;
        await React.act(async () => {
          if (f.link !== next) f.emit(next);
          root.render(React.createElement(Probe));
        });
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
  }, { first, visibleToA, connected });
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
  // A can see the artwork but never connected this card. B is its first user.
  await mount(page, 'A', true, false);
  const calls = await page.evaluate(async () => {
    const f = (window as any).fixture;
    const live = f.live;
    f.calls = [];
    f.hideArt = true;
    await f.render('B', live);
    await f.render('B', { ...live, host: '10.0.0.26' });
    await f.render('B', { ...live, host: '10.0.0.26' });
    return f.calls;
  });
  expect(calls).toEqual(['B:remember', 'B:remember']);
});

test('a connection completed before B takes over is not a deliberate choice by B', async ({ page }) => {
  await mount(page);
  const calls = await page.evaluate(async () => {
    const f = (window as any).fixture;
    f.calls = [];
    await f.render('A', { state: 'disconnected', reason: 'disconnected-by-user' });
    await f.render('B', f.live);
    await f.render('B', { ...f.live, host: '10.0.0.26' });
    return f.calls;
  });
  expect(calls).toEqual([]);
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
        await f.render('A', { ...live, card: { id }, expectedCard: { id }, readiness: { ...live.readiness, cardId: id } });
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

for (const closeOriginal of [false, true]) {
  test('automatic reconnect keeps the first account in a new tab ' + (closeOriginal ? 'after closing the original' : 'without an opener'), async ({ page, context }) => {
    await mount(page);
    await page.evaluate(() => (window as any).fixture.render('B'));
    if (closeOriginal) await page.close();
    const other = await context.newPage();
    await mount(other, 'B');
    const calls = await other.evaluate(async () => {
      const f = (window as any).fixture;
      const live = f.link;
      await f.render('B', { ...live, state: 'connecting', transport: 'direct', card: null });
      await f.render('B', { ...live, host: '10.0.0.29', readiness: { ...live.readiness, bootId: 'new-boot' } });
      return f.calls;
    });
    expect(calls).toEqual([]);
    const same = await context.newPage();
    await mount(same, 'A');
    expect(await same.evaluate(() => (window as any).fixture.calls.sort())).toEqual(['A:remember', 'A:seen']);
  });
}

test('Disconnect alone does not give another tab permission, then a deliberate reconnect transfers attribution', async ({ page, context }) => {
  await mount(page);
  const other = await context.newPage();
  await mount(other, 'B');
  await other.evaluate(async () => {
    const f = (window as any).fixture;
    f.live = f.link;
    f.calls = [];
    await f.render('B', { state: 'disconnected', reason: 'disconnected-by-user', expectedCard: f.live.expectedCard });
  });
  const idle = await context.newPage();
  await mount(idle, 'B');
  expect(await idle.evaluate(() => (window as any).fixture.calls)).toEqual([]);
  expect(await other.evaluate(async () => {
    const f = (window as any).fixture;
    await f.render('B', f.live);
    return f.calls.sort();
  })).toEqual(['B:remember', 'B:seen']);
  expect(await page.evaluate(async () => {
    const f = (window as any).fixture;
    f.calls = [];
    await f.render('A', { ...f.link, host: '10.0.0.29' });
    await f.invoke(() => f.send({ cardId: f.cardId }));
    return f.calls;
  })).toEqual([]);
});

test('a verified local picker choice transfers the card and stale picker evidence cannot take it back', async ({ page, context }) => {
  await mount(page);
  await page.evaluate(() => (window as any).fixture.render('B'));
  const stale = await context.newPage();
  await mount(stale, 'A');
  const result = await page.evaluate(async () => {
    const f = (window as any).fixture;
    const live = f.link;
    f.calls = [];
    await f.render('B', { ...live, state: 'disconnected', reason: 'no-answer', card: null });
    // The picker publishes its selection then confirms the matching direct
    // link synchronously, before the next React render.
    const expectedCard = { ...live.expectedCard, pickerSelectionId: 'explicit-second' };
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(expectedCard));
    await f.invoke(() => {
      f.emit({ state: 'connecting', transport: 'direct', expectedCard, card: null });
      f.emit({ ...live, expectedCard });
    });
    return f.calls.sort();
  });
  expect(result).toEqual(['B:remember', 'B:seen']);
  expect(await stale.evaluate(async () => {
    const f = (window as any).fixture;
    const live = f.link;
    f.calls = [];
    await f.render('A', { ...live, state: 'connecting', transport: 'direct', card: null });
    await f.render('A', { ...live, host: '10.0.0.29' });
    return f.calls;
  })).toEqual([]);
});

test('a picker attempt that never activated cannot turn a later automatic reconnect into a choice', async ({ page }) => {
  await mount(page);
  const result = await page.evaluate(async () => {
    const f = (window as any).fixture;
    const expectedCard = { ...f.live.expectedCard, pickerSelectionId: 'abandoned' };
    f.calls = [];
    await f.render('B', { state: 'disconnected', reason: 'no-answer' });
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(expectedCard));
    await f.render('B', { state: 'connecting', transport: 'direct', expectedCard, card: null });
    await f.render('B', { ...f.live, expectedCard });
    return f.calls;
  });
  expect(result).toEqual([]);
});

test('a failed explicit reconnect cannot claim a later background connection', async ({ page }) => {
  await mount(page);
  expect(await page.evaluate(async () => {
    const f = (window as any).fixture;
    await f.render('B');
    f.calls = [];
    const offline = { state: 'disconnected', expectedCard: f.live.expectedCard };
    await f.render('B', { ...offline, reason: 'disconnected-by-user' });
    await f.render('B', { ...offline, reason: 'never-connected' });
    await f.render('B', { ...offline, reason: 'no-answer' });
    await f.render('B', f.live);
    return f.calls;
  })).toEqual([]);
});

test('an older tab cannot use a sibling tab’s picker change as its own choice', async ({ page, context }) => {
  await mount(page);
  const other = await context.newPage();
  await mount(other, 'B');
  await other.evaluate(() => {
    const f = (window as any).fixture;
    f.calls = [];
    window.addEventListener('storage', e => {
      if (e.key === 'lw_card_identity_v1') f.external = JSON.parse(e.newValue!);
    });
  });
  await page.evaluate(() => {
    const f = (window as any).fixture;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ ...f.live.expectedCard, pickerSelectionId: 'selected-by-A' }));
  });
  await expect.poll(() => other.evaluate(() => Boolean((window as any).fixture.external))).toBe(true);
  expect(await other.evaluate(async () => {
    const f = (window as any).fixture;
    await f.invoke(() => {
      f.emit({ state: 'connecting', transport: 'direct', expectedCard: f.external });
      f.emit({ ...f.live, expectedCard: f.external, host: '10.0.0.29' });
    });
    return f.calls;
  })).toEqual([]);
});

test('upgrade keeps the previous tab assignment when B signs in', async ({ page, context }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('lw_card_connection_account_v1', JSON.stringify({ person: 'A', cardId: 'lw-123456789abc' }));
  });
  await mount(page, 'B');
  expect(await page.evaluate(() => (window as any).fixture.calls)).toEqual([]);
  const fresh = await context.newPage();
  await mount(fresh, 'B');
  expect(await fresh.evaluate(() => (window as any).fixture.calls)).toEqual([]);
});

test('remembering a different card for B does not release A’s card', async ({ page }) => {
  await mount(page);
  const result = await page.evaluate(async () => {
    const f = (window as any).fixture;
    const id = 'lw-111122223333';
    const other = { ...f.live, card: { id }, expectedCard: { id }, readiness: { ...f.live.readiness, cardId: id } };
    f.calls = [];
    await f.render('B', other);
    const second = f.calls.splice(0);
    await f.render('B', f.live);
    return { second, inherited: f.calls };
  });
  expect(result).toEqual({ second: ['B:remember'], inherited: [] });
});

test('a delayed reconnect cannot undo a newer deliberate choice in another tab', async ({ page, context }) => {
  await mount(page);
  const other = await context.newPage();
  await mount(other, 'B');
  await page.evaluate(async () => {
    const f = (window as any).fixture;
    const offline = { state: 'disconnected', expectedCard: f.live.expectedCard };
    await f.render('A', { ...offline, reason: 'disconnected-by-user' });
    await f.render('A', { ...offline, reason: 'never-connected' });
    f.calls = [];
    window.addEventListener('storage', e => {
      if (e.key?.startsWith('lw_card_connection_account')) f.transferred = true;
    });
  });
  await other.evaluate(async () => {
    const f = (window as any).fixture;
    await f.render('B', { state: 'disconnected', reason: 'disconnected-by-user', expectedCard: f.live.expectedCard });
    await f.render('B', f.live);
  });
  await expect.poll(() => page.evaluate(() => Boolean((window as any).fixture.transferred))).toBe(true);
  expect(await page.evaluate(async () => {
    const f = (window as any).fixture;
    await f.render('A', { ...f.live, host: '10.0.0.37' });
    return f.calls;
  })).toEqual([]);
});
