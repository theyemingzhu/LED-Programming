import { expect, test, type Page } from '@playwright/test';

// Play with light on a phone: drag to paint, never brighter than the owner's
// brightness, stop when asked or when the page is hidden. The player talks to the
// card directly; the card is mocked here with the routes Play uses.

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const CARD = 'lw-client123';
const BRIGHTNESS = 0.4;

async function mockCard(page: Page, capabilities: Record<string, unknown>) {
  const frames: string[][] = [];
  const calls: string[] = [];
  const status = () => ({
    app: 'Lightweaver', provisioningContractVersion: 1, cardId: CARD, bootId: 'client-boot',
    firmwareVersion: '1.7.0', buildId: 'a'.repeat(40), buildNumber: 444, pixels: 40,
    runtimePhase: 'ready', configValid: true, knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true,
    projectId: 'client-artwork', projectRevision: 1, projectFingerprint: 'b'.repeat(64),
    piece: { name: 'The moon garden' }, capabilities,
    playlist: { configured: false, playing: false, entryIndex: 0, entryCount: 0, patternId: 'p1', remainingSeconds: 0 },
  });
  await page.route('http://lightweaver.local/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === '/api/status' || path === '/api/firmware-info') return route.fulfill({ json: status() });
    if (path === '/api/patterns') return route.fulfill({ json: { currentId: 'p1', patterns: [{ id: 'p1', label: 'Moon garden', mode: 'procedural', zones: [] }] } });
    if (path === '/api/zones') return route.fulfill({ json: { zones: [{ id: 'all', label: 'Whole piece', patternId: 'p1', brightness: BRIGHTNESS, speed: 1, blackout: false, hueShift: 0 }] } });
    if (method === 'POST' && path.startsWith('/api/owner/')) { calls.push(path); return route.fulfill({ json: { ok: true, capability: 'c'.repeat(64), expiresInMs: 60000, cardId: CARD, bootId: 'client-boot', projectHead: '' } }); }
    if (method === 'POST' && path === '/api/stream/lease') { calls.push(path); return route.fulfill({ json: { ok: true, leaseId: 'lease1', expiresInMs: 6000, nextSequence: 1 } }); }
    if (method === 'POST' && path === '/api/stream/frame') {
      const body = route.request().postDataJSON();
      calls.push(path); frames.push(body.pixels);
      return route.fulfill({ json: { ok: true, acceptedSequence: body.sequence, nextSequence: body.sequence + 1, expiresInMs: 6000 } });
    }
    if (method === 'POST' && path === '/api/stream/stop') { calls.push(path); return route.fulfill({ json: { ok: true, stopped: true } }); }
    if (method === 'OPTIONS') return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404, json: { ok: false } });
  });
  return { frames, calls };
}

const channels = (frames: string[][]) => frames.flat().flatMap(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));

test('the phone keeps its controls if Play cannot download', async ({ page }) => {
  const { frames, calls } = await mockCard(page, { clientFrameStream: 1 });
  await page.route('**/src/client/ClientPlay.jsx*', route => route.abort());
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await page.getByTestId('player-tab-play').click();
  await expect(page.getByRole('alert')).toContainText('Play could not load');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Brightness' })).toBeEnabled();
  expect(frames).toEqual([]);
  expect(calls).toEqual([]);
});

test('Play paints under a finger, never past the brightness setting, and stops when asked', async ({ page }) => {
  const { frames, calls } = await mockCard(page, { clientFrameStream: 1 });
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await page.getByTestId('player-tab-play').click();
  await expect(page.getByTestId('client-play')).toBeVisible();
  const canvas = page.getByTestId('play-canvas');
  await expect(canvas).toBeVisible();
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('play-toggle')).toHaveText('Leave Play');
  await expect(canvas).toHaveAttribute('data-playing', 'true');
  expect(calls.indexOf('/api/owner/capability')).toBeGreaterThanOrEqual(0);
  await expect(page.getByText(/Never brighter than your brightness setting \(40%\)/)).toBeVisible();

  // Drag across the map with a finger (pointer events at touch size).
  const box = (await canvas.boundingBox())!;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(box.x + box.width * 0.1, y);
  await page.mouse.down();
  for (let i = 1; i <= 24; i += 1) { await page.mouse.move(box.x + box.width * (0.1 + i * 0.03), y); await page.waitForTimeout(25); }
  await page.mouse.up();
  await expect.poll(() => channels(frames).some(v => v > 40), { timeout: 4000 }).toBe(true);

  // Never brighter than the owner's brightness (40 percent of 255).
  const limit = Math.round(255 * BRIGHTNESS);
  expect(Math.max(...channels(frames))).toBeLessThanOrEqual(limit);
  expect(frames.every(frame => frame.length === 40 && frame.every(hex => /^[0-9a-f]{6}$/.test(hex)))).toBe(true);

  // About 25 to 30 frames a second at the most.
  const before = frames.length;
  await page.waitForTimeout(1000);
  expect(frames.length - before).toBeLessThanOrEqual(32);

  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('play-toggle')).toHaveText('Start Play');
  await expect.poll(() => calls.includes('/api/stream/stop')).toBe(true);
  const sent = frames.length;
  await page.waitForTimeout(500);
  expect(frames.length).toBe(sent);
});

test('Play lets go of the lights when the page is hidden', async ({ page }) => {
  const { frames, calls } = await mockCard(page, { clientFrameStream: 1 });
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await page.getByTestId('player-tab-play').click();
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('play-toggle')).toHaveText('Leave Play');
  await expect.poll(() => frames.length).toBeGreaterThan(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByTestId('play-toggle')).toHaveText('Start Play');
  await expect(page.getByTestId('play-message')).toContainText('hidden');
  await expect.poll(() => calls.includes('/api/stream/stop')).toBe(true);
  const sent = frames.length;
  await page.waitForTimeout(500);
  expect(frames.length).toBe(sent);
});

test('A card without the capability is told it needs an update, and nothing is sent', async ({ page }) => {
  const { calls } = await mockCard(page, { clientProjectLoad: 1 });
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await page.getByTestId('player-tab-play').click();
  await expect(page.getByTestId('play-gate')).toHaveText('This piece needs a card update for Play.');
  await expect(page.getByTestId('play-toggle')).toHaveCount(0);
  expect(calls).toEqual([]);
});
