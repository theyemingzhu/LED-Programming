import { expect, test, type Page } from '@playwright/test';

// The phone player's Listen button, with Chromium's pretend microphone. The
// player talks to the card directly over HTTP (its first route); the levels go
// to POST /api/sound/levels as {"l":[bass,mid,hi]}.

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const CARD = 'lw-client123';

async function mockCard(page: Page, capabilities: Record<string, unknown>) {
  const levels: number[][] = [];
  const status = () => ({
    app: 'Lightweaver', provisioningContractVersion: 1, cardId: CARD, bootId: 'client-boot',
    firmwareVersion: '1.5.0', buildId: 'a'.repeat(40), buildNumber: 444,
    runtimePhase: 'ready', configValid: true, knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true,
    projectId: 'client-artwork', projectRevision: 1, projectFingerprint: 'b'.repeat(64),
    piece: { name: 'The moon garden' }, capabilities,
    playlist: { configured: false, playing: false, entryIndex: 0, entryCount: 0, patternId: 'p1', remainingSeconds: 0 },
  });
  await page.route('http://lightweaver.local/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/status' || path === '/api/firmware-info') return route.fulfill({ json: status() });
    if (path === '/api/patterns') return route.fulfill({ json: { currentId: 'p1', patterns: [{ id: 'p1', label: 'Moon garden', mode: 'procedural', zones: [] }] } });
    if (path === '/api/zones') return route.fulfill({ json: { zones: [{ id: 'all', label: 'Whole piece', patternId: 'p1', brightness: 0.7, speed: 1, blackout: false, hueShift: 0 }] } });
    if (path === '/api/sound/levels') {
      levels.push(route.request().postDataJSON().l);
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { ok: false } });
  });
  return levels;
}

test('Listen shows for a card that takes sound from the player, sends levels, and sends zero on stop', async ({ page }) => {
  const levels = await mockCard(page, { soundLevels: 1, clientSoundLevels: 1 });
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  const listen = page.getByTestId('client-listen');
  await expect(listen).toBeVisible();
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('client-listen-meter')).toBeVisible();
  // The HTTP pump sends about ten times a second.
  await expect.poll(() => levels.length, { timeout: 8000 }).toBeGreaterThan(3);
  for (const l of levels) { expect(l).toHaveLength(3); for (const v of l) expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true); }
  const peak = Math.max(...levels.flat());
  test.info().annotations.push({ type: 'fake mic peak byte', description: String(peak) });
  expect(peak, 'the pretend microphone should move the levels').toBeGreaterThan(0);
  await listen.click();
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('client-listen-meter')).toHaveCount(0);
  await expect.poll(() => levels.at(-1)).toEqual([0, 0, 0]);
  const count = levels.length;
  await page.waitForTimeout(800);
  expect(levels.length).toBe(count);
});

test('Listen is absent for a card that hears sound but not from the player page', async ({ page }) => {
  await mockCard(page, { soundLevels: 1 });
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await expect(page.getByTestId('client-listen')).toHaveCount(0);
});

test('Listen is absent for a card with no sound at all', async ({ page }) => {
  await mockCard(page, {});
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await expect(page.getByTestId('client-listen')).toHaveCount(0);
});
