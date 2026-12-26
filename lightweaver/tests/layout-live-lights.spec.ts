import { test, expect, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { createPracticeCard } from './harness/practiceTiming';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';
import { toggleSpecs } from './harness/canvasView';

// Live in Layout: the practice card receives live frames while the
// switch is on, and gets its own look back when it goes off. Nothing is saved.

async function openLayoutWithCard(page: Page, practice: { timing?: 'real' | 'fast'; overrides?: Record<string, unknown> } = {}, cardOverrides: Record<string, unknown> = {}) {
  const { card, timing } = createPracticeCard({
    ...cardState('playing'),
    ...cardOverrides,
    currentId: 'installed-evening',
    currentIndex: 0,
    patterns: [{ id: 'installed-evening', label: 'Evening' }, { id: 'aurora', label: 'Aurora' }, { id: 'fire', label: 'Fire' }],
  }, { previewPlayback: {
    syncZones: false,
    zones: [{ id: 'outer', patternId: 'aurora' }, { id: 'inner', patternId: 'fire' }],
    installedLook: { id: 'installed-evening', brightness: 1 },
  }, ...practice });
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(page);
  const status = async () => (await card.handleBridge('status', {})).response;
  return { card, status, timing };
}

test('Arrange: with a card connected the strip follows the artwork as soon as Arrange opens, and turning it off hands the card back and is remembered', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  expect(card.frames.length).toBe(0);
  await page.getByTestId('mode-arrange').click();
  const live = page.getByTestId('arrange-live');
  // Live is on by default: opening Arrange with a card is enough.
  await expect(live).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });

  await live.click();
  await expect.poll(async () => (await status()).streaming).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });

  // Off is the owner's choice and stays off across a reload.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(live).toBeEnabled({ timeout: 15_000 });
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-fire').click();
  await page.waitForTimeout(1500);
  await expect(live).toHaveAttribute('aria-pressed', 'false');
});

test('Wiring: On the lights streams the marker, and leaving Wiring hands the card back', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.getByTestId('mode-wiring').click();
  const wire = page.getByTestId('wire-live');
  await expect(wire).toBeEnabled({ timeout: 15_000 });
  await wire.click();
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });

  // Leaving Wiring stops its marker; Arrange, Live by default, takes the lights over.
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('wire-live')).toHaveCount(0);
  await expect(page.getByTestId('arrange-live')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
});

test('Wiring: Test on a pin lights that pin on the card and stopping hands the card back', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.getByTestId('mode-wiring').click();
  // Select a GPIO, then Test lights scopes to that pin.
  await page.locator('[data-wire-pin-head]').first().click();
  const test = page.getByTestId('wire-check');
  await expect(test).toBeVisible();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  expect(card.frames.length).toBe(0);
  await test.click();
  await expect(test).toHaveAttribute('aria-pressed', 'true');
  // The test turns Live on by itself.
  await expect(page.getByTestId('wire-live')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });
  await expect(page.locator('.lyr-wire-row.is-testing').first()).toBeVisible();

  await test.click();
  await expect(test).toHaveAttribute('aria-pressed', 'false');
  // The test gives the lights back at once: the director keeps its session only for its own short release grace.
  await expect.poll(async () => (await status()).streaming, { timeout: 3000 }).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});

test('Wiring: Check wiring lights every strip blue to red on the card, follows a split and a flip, and stopping hands the card back', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.getByTestId('mode-wiring').click();
  const check = page.getByTestId('wire-check');
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  // The card's colour calibration tints what Studio sends, so read the marker by channel.
  const BLUE = 'blue';
  const RED = 'red';
  const kind = (hex: string) => {
    const [r, g, b] = [0, 2, 4].map(at => parseInt(String(hex).slice(at, at + 2), 16));
    if (!r && !g && !b) return 'dark';
    if (!r && !g) return 'blue';
    if (!g && !b) return 'red';
    return 'white';
  };
  const last = () => (card.frames.at(-1) || []).map(kind);
  const count = (name: string) => last().filter(value => value === name).length;
  const rows = page.locator('[data-wire-row]');
  // The card's project arrives verified and locked; editing needs it unlocked (in Specs).
  await toggleSpecs(page);
  await page.getByTestId('unlock-wiring').click();
  await toggleSpecs(page);
  await expect(page.getByTestId('wiring-panel')).toBeVisible();

  await check.click();
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wire-live')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => count(BLUE)).toBe(await rows.count());
  expect(count('dark')).toBe(0);
  expect(await status()).toMatchObject({ streaming: true });

  // Cut a strip in two: the new end lights at once. Picking a row narrows the test to that strip,
  // and clearing the selection (Escape) widens it to the whole piece again.
  await rows.first().click();
  await page.getByTestId('wire-split').click();
  await expect(rows).toHaveCount(2);
  await page.locator('body').press('Escape');
  await expect(page.getByTestId('wire-test-scope')).toHaveText('whole piece');
  await expect.poll(() => count(BLUE)).toBe(2);
  expect(count(RED)).toBe(2);
  expect(count('dark')).toBe(0);

  // Flip the first strip: its blue moves to its other end on the lights at once.
  const before = last();
  const firstBlue = before.indexOf(BLUE);
  const firstRed = before.indexOf(RED);
  expect(firstBlue).toBeLessThan(firstRed);
  // The flip sits on the row, beside the minus.
  const flip = rows.first().locator('[data-testid^="wire-flip-"]');
  await expect(flip).toBeEnabled();
  await flip.click();
  await expect(flip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => last()[firstBlue]).toBe(RED);
  expect(last()[firstRed]).toBe(BLUE);
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  if (process.env.LW_CHECK_EVIDENCE) await page.screenshot({ path: `${process.env.LW_CHECK_EVIDENCE}/wiring-check-flipped.png` });

  await check.click();
  await expect(check).toHaveAttribute('aria-pressed', 'false');
  // A pin test straight after the check needs no new start: the stream is still up.
  await page.locator('[data-wire-pin-head]').first().click();
  const pinTest = page.getByTestId('wire-check');
  const framesBefore = card.frames.length;
  const clicked = Date.now();
  await pinTest.click();
  await expect(pinTest).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => card.frames.length).toBeGreaterThan(framesBefore + 2);
  expect(Date.now() - clicked).toBeLessThan(1500);
  expect(await status()).toMatchObject({ streaming: true });
  await pinTest.click();
  await expect(pinTest).toHaveAttribute('aria-pressed', 'false');
  // The test gives the lights back at once: the director keeps its session only for its own short release grace.
  await expect.poll(async () => (await status()).streaming, { timeout: 3000 }).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});

test('Wiring: Check colors lights each strip red, green and blue, and two answers fix a swapped order', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  const colors = page.getByTestId('wire-colors-check');
  await colors.click();
  await expect(colors).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wire-colors')).toContainText('red, then green, then blue');
  const kinds = () => {
    const frame = (card.frames.at(-1) || []).map(String);
    return ['400000', '004000', '000040'].map(hex => frame.filter(value => value.toLowerCase() === hex).length);
  };
  await expect.poll(async () => Math.min(...kinds())).toBeGreaterThan(0);
  expect(new Set((card.frames.at(-1) || []).map(String)).size).toBe(3);

  // The piece shows green where red was sent, and red where green was sent.
  await page.getByTestId('wire-colors-no').click();
  await page.getByTestId('wire-colors-G').click();
  await page.getByTestId('wire-colors-R').click();
  await expect(page.getByTestId('wire-colors')).toContainText('Fixed');
  // The lights stay on the check while the order changes: nothing goes dark.
  expect(await status()).toMatchObject({ streaming: true });
  await page.getByTestId('wire-colors-yes').click();
  await expect(page.getByTestId('wire-colors')).toHaveCount(0);
  await expect.poll(async () => (await status()).streaming, { timeout: 3000 }).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
});

test('Wiring: when the card still holds earlier wiring, Test lights still lights the shared wire, keeps the extra one dark and says what differs', async ({ page }) => {
  const { card } = await openLayoutWithCard(page);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  await toggleSpecs(page);
  await page.getByTestId('unlock-wiring').click();
  await toggleSpecs(page);
  await expect(page.getByTestId('wiring-panel')).toBeVisible();
  // Matching wiring shows no warning.
  await expect(page.getByTestId('wiring-card-differs')).toHaveCount(0);

  // The card is found holding a second data wire this project does not have.
  // The test used to be held back here with its reason at the foot of the
  // panel, which read as a dead button (2026-12-26, the tree).
  const held = (await card.handleBridge('status', {})).response.outputs[0];
  card.state.explicitOutputs = [
    { id: 'out2', pin: held.pin === 17 ? 18 : 17, pixels: 12, segments: [{ id: 'run-extra', count: 12, direction: 'forward' }] },
    { ...held },
  ];
  // Studio reads the card's wiring on its 5 second status poll; let one pass
  // so the press below is judged against what the card holds now.
  await page.waitForTimeout(7000);
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  const kinds = card.frames.at(-1)!.map(markerKind);
  expect(kinds).toHaveLength(12 + Number(held.pixels));
  expect(kinds.slice(0, 12).every(kind => kind === 'dark')).toBe(true);
  expect(kinds[12]).toBe('blue');
  expect(kinds.at(-1)).toBe('red');

  const line = page.getByTestId('wiring-card-differs');
  await expect(line).toContainText('is on the card but not in this project');
  await expect(page.getByTestId('wiring-card-save')).toBeVisible();
  // It sits with the button, not at the foot of the panel.
  const [button, words] = [await page.getByTestId('wire-check').boundingBox(), await line.boundingBox()];
  expect(words!.y - (button!.y + button!.height)).toBeLessThan(60);
});

// Responsiveness. These run on the Real-timing practice card, with its random
// silences and reply jitter off so a time limit below measures Studio, not a
// quiet card. (With jitter on, Real-timing sometimes loses the first read of
// the card's project to Studio's blank one, on the unchanged tree too.)
const REAL = { timing: 'real' as const, overrides: { spontaneousSilence: null, replyJitter: 0 } };
const markerKind = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map(at => parseInt(String(hex).slice(at, at + 2), 16));
  if (!r && !g && !b) return 'dark';
  if (!r && !g) return 'blue';
  if (!g && !b) return 'red';
  return 'white';
};
const isTestFrame = (frame: string[] | undefined) => {
  const kinds = (frame || []).map(markerKind);
  return kinds.includes('blue') && kinds.includes('red') && !kinds.includes('dark');
};
const releases = (card: { requests: { path: string; body: unknown }[] }) => card.requests
  .filter(entry => entry.path === '/api/control' && (entry.body as { cancelStream?: boolean } | null)?.cancelStream === true).length;

test('Test lights: with the card playing its own look, the frames reach the card within 1.5 seconds of the click', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  expect(card.frames.length).toBe(0);
  expect(await status()).toMatchObject({ streaming: false, currentLookId: 'installed-evening' });
  const clicked = Date.now();
  await page.getByTestId('wire-check').click();
  await expect.poll(() => card.frames.length, { timeout: 1500 }).toBeGreaterThan(0);
  expect(Date.now() - clicked).toBeLessThan(1500);
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 1500 }).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
});

test('Test lights: with Arrange live already streaming, switching to Wiring and testing never lets the card go back to its own look', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page, REAL);
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('arrange-live')).toBeEnabled({ timeout: 15_000 });
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await expect(page.getByTestId('arrange-live')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect.poll(async () => (await status()).streaming).toBe(true);
  expect(isTestFrame(card.frames.at(-1))).toBe(false);

  // Poll the card's own report through the whole switch.
  const seen: boolean[] = [];
  let watching = true;
  const watcher = (async () => {
    while (watching) { seen.push((await status()).streaming === true); await new Promise(resolve => setTimeout(resolve, 15)); }
  })();
  const releasesBefore = releases(card);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId('wire-check').click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 5000 }).toBe(true);
  await page.waitForTimeout(600);
  watching = false;
  await watcher;
  expect(seen.length).toBeGreaterThan(5);
  expect(seen.every(Boolean), 'the card reported streaming: false at some point in the switch').toBe(true);
  expect(releases(card)).toBe(releasesBefore);
});

test('Test lights: a pattern command sent from this window while the test is on does not stop the stream', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId('wire-check').click();
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);
  const releasesBefore = releases(card);
  const controlsBefore = card.requests.filter(entry => entry.path === '/api/control').length;
  const answer = await page.evaluate(async () => {
    const live = await import('/src/lib/cardLiveControl.js');
    const reply = await live.pushLivePreviewToCard({ patternId: 'fire', brightness: 0.8 }, { latestOnly: false, autoDiscover: false });
    return { ok: reply?.ok === true };
  });
  expect(answer.ok).toBe(true);
  const controls = card.requests.filter(entry => entry.path === '/api/control');
  expect(controls.length).toBeGreaterThan(controlsBefore);
  expect(controls.some(entry => (entry.body as { patternId?: string }).patternId === 'fire' && !('cancelStream' in (entry.body as object)))).toBe(true);
  const framesAfter = card.frames.length;
  await page.waitForTimeout(500);
  expect(releases(card)).toBe(releasesBefore);
  expect(await status()).toMatchObject({ streaming: true });
  expect(card.frames.length).toBeGreaterThan(framesAfter);
  expect(isTestFrame(card.frames.at(-1))).toBe(true);
});

test('Arrange live: a pattern click on Patterns right after leaving Layout shows at once, and Layout sends nothing more', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page);
  await page.getByTestId('mode-arrange').click();
  const live = page.getByTestId('arrange-live');
  await expect(live).toBeEnabled({ timeout: 15_000 });
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await expect(live).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect.poll(() => card.frames.length).toBeGreaterThan(0);
  expect(await status()).toMatchObject({ streaming: true });

  // The owner moves to Patterns and clicks a pattern in the same breath, before
  // Layout's stream has finished letting go. Layout is not in front, so it no
  // longer counts as holding the lights and the click asks the card to drop the stream.
  const controlsBefore = card.requests.filter(entry => entry.path === '/api/control').length;
  const held = await page.evaluate(async () => {
    window.location.hash = '#screen=pattern';
    await new Promise(resolve => setTimeout(resolve, 50));
    const hold = await import('/src/lib/lightsHold.js');
    const heldAtClick = hold.lightsHeld();
    const live = await import('/src/lib/cardLiveControl.js');
    await live.pushLivePreviewToCard({ patternId: 'fire', brightness: 0.8 }, { latestOnly: false, autoDiscover: false });
    return heldAtClick;
  });
  expect(held, 'Layout does not hold the lights once Patterns is in front').toBe(false);
  const controls = card.requests.filter(entry => entry.path === '/api/control').slice(controlsBefore);
  expect(controls.some(entry => (entry.body as { patternId?: string }).patternId === 'fire'
    && (entry.body as { cancelStream?: boolean }).cancelStream === true)).toBe(true);
  await expect.poll(async () => (await status()).streaming, { timeout: 5000 }).toBe(false);
  expect(await status()).toMatchObject({ currentLookId: 'fire' });
  const framesAfter = card.frames.length;
  await page.waitForTimeout(1000);
  expect(card.frames.length, 'no frame from Layout reached the card after the click').toBe(framesAfter);
  expect(await status()).toMatchObject({ streaming: false });
});

test('Test lights: with a playlist playing, the test takes the lights and the playlist is still playing when it is switched off', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page, REAL);
  Object.assign(card.state, {
    playlistEntries: [{ patternId: 'aurora', dwellSeconds: 600 }, { patternId: 'fire', dwellSeconds: 600 }],
    playlistEnabled: true, playlistPlaying: true, playlistEntryIndex: 0, playlistRemainingSeconds: 600,
  });
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  await expect.poll(async () => (await status()).playlist?.playing).toBe(true);
  const test = page.getByTestId('wire-check');
  await test.click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
  expect((await status()).playlist.playing).toBe(true);

  await test.click();
  await expect(test).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await status()).streaming, { timeout: 3000 }).toBe(false);
  expect((await status()).playlist).toMatchObject({ configured: true, playing: true, entryIndex: 0 });
  expect(card.state.playlistPlaying).toBe(true);
});

test('Test lights: turning the test off gives the card its own look back within 1.5 seconds', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  const test = page.getByTestId('wire-check');
  await test.click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  expect(await status()).toMatchObject({ streaming: true });
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights');
  const off = Date.now();
  await test.click();
  await expect.poll(async () => (await status()).streaming, { timeout: 1500 }).toBe(false);
  expect(Date.now() - off).toBeLessThan(1500);
  expect(await status()).toMatchObject({ currentLookId: 'installed-evening' });
  await expect(page.getByTestId('wire-check-lights-state')).toHaveCount(0);
  await expect(page.getByTestId('wire-live-lights-state')).toHaveCount(0);
});

test('Test lights: a card restart while the test is on keeps the button on, says it is reconnecting, and the lights come back by themselves', async ({ page }) => {
  test.setTimeout(120_000);
  const { card, status, timing } = await openLayoutWithCard(page, REAL);
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  const check = page.getByTestId('wire-check');
  await check.click();
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights');

  const restartedAt = Date.now();
  timing.restart();
  // Frames stop reaching the card; the button does not let go and the line says why.
  // The line must say so while the card is still gone, well before the lean session gives up at 5 seconds.
  const line = page.getByTestId('wire-check-lights-state');
  await expect(line).toHaveText('Reconnecting to the card. The lights will follow again by themselves.', { timeout: 25_000 });
  expect(Date.now() - restartedAt, 'the line stopped saying "On the lights" within 4 seconds of the card going quiet').toBeLessThan(4000);
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  expect(await page.getByTestId('wire-live').getAttribute('aria-pressed')).toBe('true');

  // The card comes back (about 14 s after the restart) and frames reach it again with no click.
  const before = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 60_000 }).toBeGreaterThan(before + 3);
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 10_000 }).toBe(true);
  await expect(line).toHaveText('On the lights', { timeout: 20_000 });
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await status()).streaming, { timeout: 10_000 }).toBe(true);
});

test('Live follows the tab in front: Arrange live moves to the Wiring marker and back, the card never reports streaming false, and Live that was off stays off', async ({ page }) => {
  const { card, status } = await openLayoutWithCard(page, REAL);
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('arrange-live')).toBeEnabled({ timeout: 15_000 });
  await page.locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-plasma').click();
  await expect(page.getByTestId('arrange-live')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect.poll(async () => (await status()).streaming).toBe(true);
  expect(isTestFrame(card.frames.at(-1))).toBe(false);

  const seen: boolean[] = [];
  let watching = true;
  const watcher = (async () => {
    while (watching) { seen.push((await status()).streaming === true); await new Promise(resolve => setTimeout(resolve, 15)); }
  })();
  await page.getByTestId('mode-wiring').click();
  // The marker takes the lights by itself: no click on Live or Test lights.
  await expect(page.getByTestId('wire-live')).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 });
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(true);
  await page.waitForTimeout(3000);
  expect(isTestFrame(card.frames.at(-1))).toBe(true);
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('arrange-live')).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 });
  await expect.poll(() => isTestFrame(card.frames.at(-1)), { timeout: 3000 }).toBe(false);
  await page.waitForTimeout(600);
  watching = false;
  await watcher;
  expect(seen.length).toBeGreaterThan(20);
  expect(seen.every(Boolean), 'the card reported streaming: false at some point in the tab switches').toBe(true);

  // Live off in Arrange: opening Wiring starts nothing.
  await page.getByTestId('arrange-live').click();
  await expect(page.getByTestId('arrange-live')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await status()).streaming, { timeout: 3000 }).toBe(false);
  await page.getByTestId('mode-wiring').click();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('wire-live')).toHaveAttribute('aria-pressed', 'false');
  expect((await status()).streaming).toBe(false);
});

test('Test lights with no card connected says why in text, not only in a tooltip', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wiring-panel')).toBeVisible();
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('Connect the card to see this on the strips.');
  await expect(page.getByTestId('wire-check-lights-state')).toBeVisible();
});

test('Two windows: when another window takes the lights this one says so and stops sending, and Take back hands them back', async ({ context }) => {
  test.setTimeout(120_000);
  const FOLLOWING = 'The lights are following another Studio window.';
  const pageA = await context.newPage();
  const { card } = await openLayoutWithCard(pageA);
  const pageB = await context.newPage();
  await card.install(pageB);
  await seedKnownCard(pageB);
  await pageB.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitForCardProject(pageB);
  const directorState = (page: Page) => page.evaluate(async () => {
    const { lightsDirector } = await import('/src/lib/lightsDirector.js');
    return lightsDirector.getState().state;
  });
  const startTest = async (page: Page) => {
    await page.getByTestId('mode-wiring').click();
    await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId('wire-check').click();
    await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights', { timeout: 15_000 });
  };

  // Window A is on the lights.
  await startTest(pageA);
  await expect.poll(() => isTestFrame(card.frames.at(-1))).toBe(true);
  await expect(pageA.getByTestId('wire-check-lights-take-back')).toHaveCount(0);

  // Window B starts its own Test lights. A's line changes and A offers to take them back.
  await startTest(pageB);
  const lineA = pageA.getByTestId('wire-check-lights-state');
  await expect(lineA).toContainText(FOLLOWING, { timeout: 15_000 });
  await expect(pageA.getByTestId('wire-check-lights-take-back')).toBeVisible();
  await expect(pageA.getByTestId('wire-check')).toHaveAttribute('aria-pressed', 'true');
  expect(await directorState(pageA)).toBe('stood-down');
  expect(await directorState(pageB)).toBe('live');

  // A does not take them back by itself, and sends nothing while B has them.
  const sentByA: string[] = [];
  pageA.on('request', request => { if (/\/api\/(stream|control)/.test(request.url())) sentByA.push(request.url()); });
  const framesBefore = card.frames.length;
  await pageA.waitForTimeout(3000);
  expect(sentByA).toEqual([]);
  expect(card.frames.length, 'B keeps the lights going').toBeGreaterThan(framesBefore);
  expect(await directorState(pageA)).toBe('stood-down');
  await expect(lineA).toContainText(FOLLOWING);

  // One click takes them back: A is on the lights, B stands down.
  await pageA.getByTestId('wire-check-lights-take-back').click();
  await expect(lineA).toHaveText('On the lights', { timeout: 15_000 });
  await expect(pageA.getByTestId('wire-check-lights-take-back')).toHaveCount(0);
  await expect(pageB.getByTestId('wire-check-lights-state')).toContainText(FOLLOWING, { timeout: 15_000 });
  await expect(pageB.getByTestId('wire-check-lights-take-back')).toBeVisible();
  expect(await directorState(pageB)).toBe('stood-down');
  expect(await directorState(pageA)).toBe('live');
});

test('Two windows on a card with studioStreamPriority: the lease names the window and screen, and the card naming another window ends this one as "following"', async ({ context }) => {
  test.setTimeout(120_000);
  const FOLLOWING = 'The lights are following another Studio window.';
  const pageA = await context.newPage();
  const { card } = await openLayoutWithCard(pageA, {}, { ownerNoTouch: true, studioStreamPriority: true });
  await pageA.getByTestId('mode-wiring').click();
  await expect(pageA.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  await pageA.getByTestId('wire-check').click();
  await expect(pageA.getByTestId('wire-check-lights-state')).toHaveText('On the lights', { timeout: 15_000 });

  // The lease told the card which window and screen asked, and nothing else new.
  expect(card.httpLeaseLog.length).toBeGreaterThan(0);
  const lease = card.httpLeaseLog[0] as { windowId?: string; screen?: string };
  expect(lease.windowId).toMatch(/^[\x21-\x7e]{1,40}$/);
  expect(lease.screen).toBe('layout');
  const ours = lease.windowId;
  expect((await card.handleBridge('status', {})).response).toMatchObject({ studioStream: true, frameSource: 'studio', streamWindow: ours, streamScreen: 'layout' });

  // A window on another device takes the lease. The card names it; this window
  // stands down as "following another Studio window" without any tab channel.
  card.takeLeaseAs('other-device-window', 'patterns');
  await expect(pageA.getByTestId('wire-check-lights-state')).toContainText(FOLLOWING, { timeout: 15_000 });
  await expect(pageA.getByTestId('wire-check-lights-take-back')).toBeVisible();
});

test('A card without studioStreamPriority is sent no window or screen on the lease', async ({ page }) => {
  test.setTimeout(120_000);
  const { card } = await openLayoutWithCard(page, {}, { ownerNoTouch: true });
  await page.getByTestId('mode-wiring').click();
  await expect(page.getByTestId('wire-live')).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId('wire-check').click();
  await expect(page.getByTestId('wire-check-lights-state')).toHaveText('On the lights', { timeout: 15_000 });
  expect(card.httpLeaseLog.length).toBeGreaterThan(0);
  for (const lease of card.httpLeaseLog) {
    expect(lease).not.toHaveProperty('windowId');
    expect(lease).not.toHaveProperty('screen');
  }
});
