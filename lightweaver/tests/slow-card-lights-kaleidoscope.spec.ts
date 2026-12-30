// Kaleidoscope calibration drives the lights through the one lights director.
// On the Real-timing practice card (a restart is silent for ~14 s): frames
// arrive within 3 s, a restart shows the reconnecting line and the frames come
// back by themselves, and leaving Layout sends one stop and leaves the card's
// look as it was.
import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard, REAL_PROFILE } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';

test.describe.configure({ timeout: 120_000 });

async function openCalibration(page: Page, { scheduleLosses = false } = {}) {
  const { card, timing } = createPracticeCard({
    ...cardState('playing'),
    currentId: 'installed-evening',
    currentIndex: 0,
    patterns: [{ id: 'installed-evening', label: 'Evening' }, { id: 'aurora', label: 'Aurora' }],
  }, { timing: 'real', ...(scheduleLosses ? { overrides: { spontaneousSilence: null } } : {}), previewPlayback: {
    syncZones: false,
    zones: [{ id: 'outer', patternId: 'aurora' }],
    installedLook: { id: 'installed-evening', brightness: 1 },
  } });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response as Record<string, unknown>;
  await page.locator('.la-strip-row').first().click();
  await page.getByLabel('More strip actions').first().click();
  await page.getByRole('button', { name: 'Edit Kaleidoscope reflection points' }).click();
  // Picking the start LED is what lights the points on the strip.
  await page.getByRole('button', { name: 'Pick starting reflection point on canvas' }).click();
  return { card, timing, status };
}

test('Kaleidoscope calibration: frames reach the card within 3 s', async ({ page }) => {
  const { card, status } = await openCalibration(page);
  const started = Date.now();
  await expect.poll(() => card.frames.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(Date.now() - started).toBeLessThan(3500);
  await expect(page.locator('.la-kaleidoscope-status')).toHaveText('Preview live', { timeout: 5000 });
  expect(await status()).toMatchObject({ streaming: true });
});

test('Kaleidoscope calibration: a slower status reply does not cancel frames on a working address', async ({ page }) => {
  const { card } = await openCalibration(page);
  const preview = page.locator('.la-kaleidoscope-status');
  await expect(preview).toHaveText('Preview live', { timeout: 10_000 });
  const host = await page.evaluate(() => localStorage.getItem('lw_chip_card_host'));
  expect(['lightweaver.local', '192.168.4.1']).toContain(host);
  const stops = () => card.requests.filter(r => r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''))).length;
  const initialStops = stops();
  const frames = card.frames.length;
  // This card answers under either name. Its setup address must not steal
  // the preview just because it would win the next background status race.
  const url = `http://${host}/api/status`;
  await page.route(url, async route => {
    await new Promise(resolve => setTimeout(resolve, 1600));
    await route.fallback();
  });
  const poll = page.waitForRequest(url, { timeout: 15_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const request = await poll;
  expect(await request.response()).toBeTruthy();
  await expect(preview).toHaveText('Preview live');
  expect(await page.evaluate(() => localStorage.getItem('lw_chip_card_host'))).toBe(host);
  expect(stops()).toBe(initialStops);
  expect(card.frames.length).toBeGreaterThan(frames);
});

// The random outage clock starts at page setup. It could miss the test entirely
// or interrupt the final read. Exercise both sequences explicitly, retaining
// the real restart gap, jitter and 45 s of slow replies in both cases.
async function checkRestart(page: Page, secondLoss: boolean) {
  const { card, timing, status } = await openCalibration(page, { scheduleLosses: true });
  const preview = page.locator('.la-kaleidoscope-status');
  const connect = page.getByRole('button', { name: 'Connect card for live preview' });
  await expect(preview).toHaveText('Preview live', { timeout: 10_000 });
  const before = card.frames.length;
  timing.restart();
  await expect(preview).toContainText('Reconnecting to the card', { timeout: 20_000 });
  // No Connect button while the director is reconnecting by itself.
  await expect(connect).toHaveCount(0);
  await expect(preview).toHaveText('Preview live', { timeout: 90_000 });
  // Sample the watchdog at the first live label. A bridge read may take
  // another 9.7 s and can land in a separate reconnect during startup.
  expect(card.frames.length).toBeGreaterThan(before);
  expect(card.previewIsLive()).toBe(true);
  const resumed = card.frames.length;
  const deadline = Date.now() + 45_000;
  if (secondLoss) {
    const gap = REAL_PROFILE.spontaneousSilence!.maxMs;
    timing.silence(gap, 'spontaneous');
    await expect(preview).toContainText('Reconnecting to the card', { timeout: gap });
    await expect(connect).toHaveCount(0);
    await expect.poll(() => card.previewIsLive(), { timeout: gap }).toBe(false);
    expect(timing.state().silenceReason).toBe('spontaneous');
    expect(card.frames.length).toBe(resumed);
  }
  // Also require fresh frames and independent readback together, with no click.
  await expect.poll(async () => {
    const readback = await status();
    return {
      streaming: readback?.streaming ?? 'no reply',
      freshFrames: card.frames.length > resumed,
      watchdog: card.previewIsLive(),
      label: await preview.textContent(),
      silence: timing.state().silenceReason,
    };
  }, { timeout: Math.max(1, deadline - Date.now()) }).toEqual({
    streaming: true, freshFrames: true, watchdog: true, label: 'Preview live', silence: null,
  });
}

test('Kaleidoscope calibration: a card restart says reconnecting, then the frames return without a click', async ({ page }) => {
  await checkRestart(page, false);
});

test('Kaleidoscope calibration: a second Wi-Fi loss at the first live frame recovers without a click', async ({ page }) => {
  await checkRestart(page, true);
});

test('Kaleidoscope calibration: leaving Layout sends one stop and the card keeps its look', async ({ page }) => {
  const { card, status } = await openCalibration(page);
  await expect.poll(() => card.frames.length, { timeout: 3000 }).toBeGreaterThan(0);
  const stopsBefore = card.requests.filter(r => r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''))).length;
  await page.evaluate(() => { window.location.hash = '#screen=card'; });
  await expect.poll(async () => (await status()).streaming, { timeout: 5000 }).toBe(false);
  const stops = card.requests.filter(r => r.path === '/api/control' && /cancelStream/.test(JSON.stringify(r.body ?? ''))).length - stopsBefore;
  expect(stops).toBe(1);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});

test('Kaleidoscope calibration: losing the verified address still allows the same card to move', async ({ page }) => {
  const { card, status } = await openCalibration(page);
  const preview = page.locator('.la-kaleidoscope-status');
  await expect(preview).toHaveText('Preview live', { timeout: 10_000 });
  const previous = card.lastFrameHost();
  expect(['lightweaver.local', '192.168.4.1']).toContain(previous);
  const alternate = previous === 'lightweaver.local' ? '192.168.4.1' : 'lightweaver.local';
  await page.route(`http://${previous}/**`, route => route.abort('connectionrefused'));
  await page.routeWebSocket(`ws://${previous}:81/ws`, socket => {
    void socket.close({ code: 1006, reason: 'card moved' });
  });
  card.dropFrameSockets();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => card.lastFrameHost(), { timeout: 30_000 }).toBe(alternate);
  await expect(preview).toHaveText('Preview live');
  expect(await status()).toMatchObject({ streaming: true });
});
