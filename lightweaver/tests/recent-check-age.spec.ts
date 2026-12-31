import { expect, test } from '@playwright/test';

test('Recent check expires a silent card reading and accepts a new reply without probing', async ({ page, baseURL }) => {
  // Mount the real panel alone. The Studio shell would poll and re-render,
  // hiding the case where nothing else happens while the check stays open.
  const probes: string[] = [];
  const origin = new URL(baseURL!).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api/')) {
      probes.push(url.pathname);
      return route.abort();
    }
    if (url.pathname === '/recent-check-harness') return route.fulfill({
      contentType: 'text/html', body: '<!doctype html><title>Recent check</title><div id="root"></div>',
    });
    return route.continue();
  });
  await page.clock.install({ time: new Date('2026-12-30T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-30T09:01:00Z'));
  await page.goto('/recent-check-harness');
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh');
    refresh.default.injectIntoGlobalHook(window);
    (window as any).$RefreshReg$ = () => {};
    (window as any).$RefreshSig$ = () => (type: any) => type;
    (window as any).__vite_plugin_react_preamble_installed__ = true;
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { CardActionTrail } = await import('/src/components/card/CardActionTrail.jsx');
    const root = (client.createRoot || client.default.createRoot)(document.getElementById('root'));
    const card = { id: 'lw-02a0b1c2d3e4' };
    const bootId = 'boot-89abcdef-02a0b1c2d3e4';
    const reply = (uptimeMs: number) => root.render(React.createElement(CardActionTrail, {
      onClose: () => {},
      link: {
        card, expectedCard: card, state: 'connected-direct', missedPings: 0,
        validatedBootId: bootId, acknowledgedAt: new Date().toISOString(),
        readiness: { app: 'Lightweaver', cardId: card.id, bootId, resetReason: 3, uptimeMs },
      },
    }));
    (window as any).supplyReply = reply;
    reply(308386);
  });

  const panel = page.getByTestId('card-action-trail');
  const current = panel.getByTestId('check-current-boot');
  await expect(current).toContainText('308386 ms');
  await page.clock.fastForward(35_000);
  await expect(current).toContainText('Current boot · 89ABCDEF');
  await page.clock.fastForward(1);
  await expect(panel).not.toContainText('Current boot', { timeout: 3000 });
  await expect(panel).toContainText('Last reply is out of date.');
  await expect(panel.getByRole('button', { name: 'Close' })).toBeVisible();

  await page.evaluate(() => (window as any).supplyReply(343387));
  await expect(current).toContainText('Current boot · 89ABCDEF');
  await expect(current).toContainText('343387 ms');
  await expect(panel).not.toContainText('Last reply is out of date.');
  await page.clock.fastForward(84_000);
  await expect(panel).not.toContainText('Current boot', { timeout: 3000 });
  await expect(panel).toBeVisible();
  expect(probes).toEqual([]);
});
