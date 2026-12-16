import { expect, test, type Page } from '@playwright/test';

const CARD = 'lw-client123';
const patterns = [
  { id: 'ember', label: 'Ember', mode: 'procedural', zones: [] },
  { id: 'tide', label: 'Tide', mode: 'procedural', zones: [] },
  { id: 'moss', label: 'Moss walk', mode: 'procedural', zones: [] },
];
const entries = [
  { patternId: 'ember', dwellSeconds: 180 },
  { patternId: 'tide', dwellSeconds: 240 },
  { patternId: 'moss', dwellSeconds: 120 },
];

// A card with a saved timeline. `timeline` makes it a card that advertises the timeline capability.
async function mockCard(page: Page, { timeline = false, playing = true, configured = true } = {}) {
  const state = {
    index: 1, elapsedMs: 107500, playing, held: !playing, controls: [] as Record<string, unknown>[],
    patternId: 'tide', ended: false,
  };
  const status = () => ({
    app: 'Lightweaver', provisioningContractVersion: 1, cardId: CARD, bootId: 'client-boot',
    firmwareVersion: '1.5.0', buildId: 'a'.repeat(40), buildNumber: 444,
    runtimePhase: 'ready', configValid: true, knownGoodProject: true, commandReady: true, outputReady: true, playbackReady: true,
    projectId: 'client-artwork', projectRevision: 1, projectFingerprint: 'b'.repeat(64),
    piece: { name: 'Tree of light' },
    capabilities: timeline ? { clientPlaylist: { version: 1 }, timeline: 1 } : { clientPlaylist: { version: 1 } },
    playlist: {
      configured, playing: state.playing, entryIndex: state.index, entryCount: configured ? 3 : 0, patternId: state.patternId,
      remainingSeconds: Math.max(0, entries[state.index].dwellSeconds - Math.floor(state.elapsedMs / 1000)),
      ...(timeline ? { elapsedMs: state.elapsedMs, held: state.held, momentId: state.patternId, position: state.index, momentCount: 3 } : {}),
    },
  });
  await page.route('http://lightweaver.local/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/status' || path === '/api/firmware-info') return route.fulfill({ json: status() });
    if (path === '/api/patterns') return route.fulfill({ json: { currentId: state.patternId, patterns } });
    if (path === '/api/zones') return route.fulfill({ json: { zones: [{ id: 'all', label: 'Whole piece', patternId: state.patternId, brightness: 0.7, speed: 1, blackout: false, hueShift: 0 }] } });
    if (path === '/api/client-playlist') return route.fulfill({ json: { ok: true, cardId: CARD, revision: 'r1', enabled: configured, fadeMs: 1500, entries: configured ? entries : [] } });
    if (path === '/api/control') {
      const body = route.request().postDataJSON(); state.controls.push(body);
      if (body.playlist === 'pause') { state.playing = false; state.held = true; }
      if (body.playlist === 'play') { state.playing = true; state.held = false; }
      if (body.playlist === 'next') { state.index = (state.index + 1) % 3; state.patternId = entries[state.index].patternId; state.elapsedMs = 0; }
      if (body.playlistGoto !== undefined) { state.index = body.playlistGoto; state.patternId = entries[state.index].patternId; state.elapsedMs = 0; state.playing = true; state.held = false; }
      if (body.patternId) { state.patternId = body.patternId; state.index = entries.findIndex(entry => entry.patternId === body.patternId); state.playing = false; }
      return route.fulfill({ json: { ok: true, cardId: CARD, ...body, appliedPatternId: state.patternId } });
    }
    return route.fulfill({ status: 404, json: { ok: false } });
  });
  return state;
}

async function openPlaying(page: Page) {
  await page.goto('/client.html');
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Playing', exact: true }).click();
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('Stay holds the Moment and Carry on starts the timeline again', async ({ page }) => {
  const state = await mockCard(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await openPlaying(page);
  await expect(page.getByRole('heading', { name: 'Playing', exact: true })).toBeVisible();
  await expect(page.getByTestId('player-now')).toContainText('Tide');
  await expect(page.getByTestId('player-now')).toContainText('2:13 left, then Moss walk');
  await expect(page.getByTestId('player-strip')).toBeVisible();
  await expect(page.getByText(/playlist/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Stay on Tide', exact: true }).click();
  await expect.poll(() => state.controls.at(-1)).toEqual({ playlist: 'pause' });
  await expect(page.getByRole('heading', { name: 'Staying on Tide' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stay on Tide', exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('phone-staying.png') });
  await page.getByRole('button', { name: 'Carry on', exact: true }).first().click();
  await expect.poll(() => state.controls.at(-1)).toEqual({ playlist: 'play' });
  await expect(page.getByRole('heading', { name: 'Playing', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('phone-playing.png') });
});

test('Next goes to the following Moment', async ({ page }) => {
  const state = await mockCard(page);
  await openPlaying(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => state.controls.at(-1)).toEqual({ playlist: 'next' });
  await expect(page.getByTestId('player-now')).toContainText('Moss walk');
  await expect(page.getByTestId('player-now')).toContainText('then Ember');
});

test('tapping a Moment on an old card selects the look and shows Staying', async ({ page }) => {
  const state = await mockCard(page);
  await openPlaying(page);
  await page.getByRole('button', { name: 'Go to Ember', exact: true }).click();
  await expect.poll(() => state.controls.at(-1)).toEqual({ patternId: 'ember', syncZones: true });
  await expect(page.getByRole('heading', { name: 'Staying on Ember' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Carry on', exact: true }).first()).toBeEnabled();
});

test('tapping a Moment on a timeline card sends playlistGoto and keeps playing', async ({ page }) => {
  const state = await mockCard(page, { timeline: true });
  await openPlaying(page);
  await expect(page.getByTestId('player-now')).toContainText('2:13 left, then Moss walk');
  await page.getByRole('button', { name: 'Go to Moss walk', exact: true }).click();
  await expect.poll(() => state.controls.at(-1)).toEqual({ playlistGoto: 2 });
  await expect(page.getByTestId('player-now')).toContainText('Moss walk');
  await expect(page.getByRole('heading', { name: 'Playing', exact: true })).toBeVisible();
});

test('a held timeline card offers Carry on and a card with no timeline says so', async ({ page }) => {
  await mockCard(page, { timeline: true, playing: false });
  await openPlaying(page);
  await expect(page.getByRole('heading', { name: 'Staying on Tide' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockCard(page, { configured: false, playing: false });
  await page.reload();
  await page.getByRole('button', { name: 'Playing', exact: true }).click();
  await expect(page.getByText('This piece has no timeline yet.')).toBeVisible();
});

test('the order and lengths stay under a quiet fold', async ({ page }) => {
  await mockCard(page);
  await openPlaying(page);
  await expect(page.getByRole('spinbutton', { name: /Duration for Tide/ })).toBeHidden();
  await page.getByText('Change the order', { exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: /Duration for Tide/ })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Hold and drag to move Moment 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Move .* (up|down)/ })).toHaveCount(0);
});

for (const [width, height] of [[375, 667], [393, 852]] as const) {
  test(`playing and staying fit ${width}x${height} with 44px targets and no side scroll`, async ({ page }) => {
    await mockCard(page);
    await page.setViewportSize({ width, height });
    await openPlaying(page);
    expect(await noSideScroll(page)).toBe(true);
    for (const name of ['Stay on Tide', 'Next', 'Go to Ember', 'Go to Moss walk']) {
      const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole('button', { name: 'Stay on Tide', exact: true })).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Stay on Tide', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Staying on Tide' })).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    const carry = (await page.getByRole('button', { name: 'Carry on', exact: true }).first().boundingBox())!;
    expect(carry.height).toBeGreaterThanOrEqual(44);
  });
}

test('with unsaved changes a held timeline offers Save timeline beside Carry on', async ({ page }) => {
  await mockCard(page, { timeline: true, playing: false });
  await openPlaying(page);
  await page.getByText('Change the order', { exact: true }).click();
  await page.getByRole('button', { name: 'Remove Moment 3' }).click();
  await expect(page.getByRole('button', { name: 'Carry on', exact: true }).first()).toBeDisabled();
  await expect(page.locator('.cl-now-actions').getByRole('button', { name: 'Save timeline' })).toBeVisible();
});
