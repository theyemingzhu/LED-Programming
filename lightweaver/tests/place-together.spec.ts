// The place screen: one panel that looks at, brightens, plays and pauses every
// piece of a place at once. Three practice cards share one page, each on its
// own host and with its own card id. Contract: docs/artwork-refresh.md, section 2.
// Fast timing by default; LW_PRACTICE_TIMING=real runs the same flow at real-card speeds.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 150000 });

type Piece = { name: string; cardId: string; host: string; prefix: string; limit?: number; extra?: string };
const PIECES: Piece[] = [
  { name: 'Lotus', cardId: 'lw-0123456789a1', host: 'lw-0123456789a1.local', prefix: 'lotus' },
  { name: 'Tree', cardId: 'lw-0123456789a2', host: 'lw-0123456789a2.local', prefix: 'tree', extra: 'Ocean' },
  { name: 'Rings', cardId: 'lw-0123456789a3', host: 'lw-0123456789a3.local', prefix: 'rings', limit: 0.5 },
];

function makeCard(piece: Piece) {
  const looks = [{ id: `${piece.prefix}-ember`, label: 'Ember' }, { id: `${piece.prefix}-drift`, label: 'Drift' }];
  if (piece.extra) looks.push({ id: `${piece.prefix}-ocean`, label: piece.extra });
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true,
    patterns: looks, currentIndex: 0, currentId: looks[0].id,
    ...(piece.limit !== undefined ? { brightnessLimit: piece.limit } : {}),
  } as any;
  return createPracticeCard(spec, { cardId: piece.cardId }).card;
}

// `remembered`: the account knows no cards at all; the artworks carry where
// each card was last seen, as the library would hand them to anyone who may see them.
async function placeFixture(page: Page, role: 'owner' | 'customer', { remembered = false } = {}) {
  const fixture = new LibraryFixture(role, role === 'owner' ? undefined : 'client@example.test');
  if (role === 'customer') fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Austin piece');
  const place = fixture.seedPlace('Austin');
  PIECES.forEach((piece, position) => {
    const artwork = fixture.seedArtwork({ name: piece.name, placeId: place.id, projectId: project.id, cardId: piece.cardId, position, publishedRevision: 1, installedRevision: 1,
      ...(remembered ? { cardHostname: piece.host, cardAddress: `192.168.1.${20 + position}` } : {}) });
    if (role === 'customer') fixture.grantArtworks('client', { artworkId: artwork.id });
    if (!remembered) fixture.seedAccountCard({ cardId: piece.cardId, name: piece.name, hostname: piece.host, address: `192.168.1.${20 + position}` });
  });
  const cards = PIECES.map(makeCard);
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, [PIECES[index].host, `192.168.1.${20 + index}`]);
  return { fixture, cards };
}

// A customer has no Projects dialog: the place's action sits on Your pieces.
async function openPanelFromYourPieces(page: Page) {
  const home = page.getByTestId('your-pieces');
  await expect(home).toBeVisible({ timeout: 60000 });
  await home.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel).toBeVisible();
  return panel;
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel).toBeVisible();
  return panel;
}

const controls = (card: ReturnType<typeof makeCard>) => card.requests.filter(request => request.path === '/api/control' && request.method === 'POST');

test('an owner sets a look, brightness and pause on three pieces together, and one missing piece does not stop the rest', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);

  // The pieces are found once, one row each.
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  // One read of each known address (the name and the last address), nothing more.
  for (const card of cards) expect(card.requests.filter(request => request.path === '/api/status')).toHaveLength(2);

  // Names on every piece come first; a name on some pieces says who lacks it.
  const options = await panel.getByLabel('Look on all').locator('option').allTextContents();
  expect(options).toEqual(['Look on all', 'Ember', 'Drift', 'Ocean (not on Lotus and Rings)']);

  // A look on all: each card is told its own look id.
  await panel.getByLabel('Look on all').selectOption({ label: 'Ember' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const [index, card] of cards.entries()) {
    const sent = controls(card).at(-1)!;
    expect(sent.body).toEqual({ patternId: `${PIECES[index].prefix}-ember`, syncZones: true });
    expect(sent.exact).toEqual({ cardId: PIECES[index].cardId, bootId: card.state.bootId });
    expect(card.state.currentId).toBe(`${PIECES[index].prefix}-ember`);
  }
  // The spread between the first and last card to receive the instruction.
  const arrivals = cards.map(card => controls(card).at(-1)!.at);
  const spread = Math.max(...arrivals) - Math.min(...arrivals);
  test.info().annotations.push({ type: 'send-to-all spread (ms), arrival at the cards', description: String(spread) });
  console.log(`PLACE_SPREAD arrival_ms=${spread} sent_ms=${await page.getByTestId('place-sentence').getAttribute('data-spread-ms')} timing=${process.env.LW_PRACTICE_TIMING || 'fast'}`);

  // A name only one piece has changes that piece and says who was skipped.
  await panel.getByLabel('Look on all').selectOption({ label: 'Ocean (not on Lotus and Rings)' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 1 of 3. Lotus and Rings do not have that look.');
  expect(cards[1].state.currentId).toBe('tree-ocean');
  expect(cards[0].state.currentId).toBe('lotus-ember');

  // Brightness applies on release and never passes a card's own ceiling (Rings reports 0.5).
  const before = cards.map(card => controls(card).length);
  await panel.getByLabel('Brightness on all').fill('80');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  expect(cards.map(card => controls(card).length)).toEqual(before.map(count => count + 1));
  expect(controls(cards[0]).at(-1)!.body).toEqual({ brightness: 0.8 });
  expect(controls(cards[2]).at(-1)!.body).toEqual({ brightness: 0.5 });

  // Pause all.
  await panel.getByRole('button', { name: 'Pause all' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const card of cards) expect(controls(card).at(-1)!.body).toEqual({ playlist: 'pause' });

  // One piece's own look picker changes that piece only.
  const lotusSent = controls(cards[0]).length;
  await panel.getByLabel('Look for Tree').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Tree.');
  expect(controls(cards[1]).at(-1)!.body).toEqual({ patternId: 'tree-drift', syncZones: true });
  expect(controls(cards[0]).length).toBe(lotusSent);

  // The Tree goes quiet. Look again finds two; the other two still change.
  await cards[1].goOffline();
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2, { timeout: 30000 });
  await expect(panel.locator('[data-testid="place-row"][data-found="no"]')).toContainText('not found on this network');
  const treeBefore = controls(cards[1]).length;
  await panel.getByRole('button', { name: 'Play all' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 2 of 3. Tree was not found on this network.');
  expect(controls(cards[0]).at(-1)!.body).toEqual({ playlist: 'play' });
  expect(controls(cards[2]).at(-1)!.body).toEqual({ playlist: 'play' });
  expect(controls(cards[1]).length).toBe(treeBefore);

  // Nothing repeats by itself: no new read while the panel sits open.
  const reads = cards.map(card => card.requests.length);
  await page.waitForTimeout(2500);
  expect(cards.map(card => card.requests.length)).toEqual(reads);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|poll|sync(?!Zones)/i);
});

test('a piece that is off the network reads as not found and is never written to', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await cards[0].goOffline();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2, { timeout: 30000 });
  await expect(panel.locator('[data-testid="place-row"][data-found="no"]')).toContainText('Lotus');
  expect(controls(cards[0])).toHaveLength(0);
});

test('a customer with access to the place controls it from a phone without opening any project', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { fixture, cards } = await placeFixture(page, 'customer');
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const [index, card] of cards.entries()) expect(card.state.currentId).toBe(`${PIECES[index].prefix}-drift`);
  // No project was opened and nothing was saved online.
  expect(fixture.requestLog.filter(entry => /^(POST|PUT|DELETE) \/projects/.test(entry))).toEqual([]);
  const box = await panel.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
});

for (const [width, height] of [[393, 852], [375, 667]] as const) {
  test(`phone ${width}x${height}: the panel is a bottom sheet with moods first as big buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const { fixture } = await placeFixture(page, 'customer');
    eveningScene(fixture);
    await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
    const panel = await openPanelFromYourPieces(page);
    await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
    const box = (await panel.boundingBox())!;
    expect(Math.abs(box.y + box.height - height)).toBeLessThanOrEqual(1);
    expect(box.width).toBeGreaterThanOrEqual(width - 1);
    const mood = panel.locator('.place-scene-btn').first();
    await expect(mood).toBeVisible();
    expect((await mood.boundingBox())!.height).toBeGreaterThanOrEqual(56);
    expect(await mood.getAttribute('data-testid')).toMatch(/^place-mood-/);
    // Moods, then brightness, then the per-piece rows.
    const moodY = (await mood.boundingBox())!.y;
    const sliderY = (await panel.getByLabel('Brightness on all').boundingBox())!.y;
    const rowY = (await panel.getByTestId('place-row').first().boundingBox())!.y;
    expect(moodY).toBeLessThan(sliderY);
    expect(sliderY).toBeLessThan(rowY);
    const select = panel.getByLabel('Look for Lotus');
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (process.env.LW_SHOT) await page.screenshot({ path: `${process.env.LW_SHOT}-${width}.png` });
  });
}

test('at 1280 wide the panel is still a centred dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThanOrEqual(2);
  expect(box.y).toBeGreaterThan(5);
  expect(box.y + box.height).toBeLessThan(795);
  if (process.env.LW_SHOT) await page.screenshot({ path: `${process.env.LW_SHOT}-1280.png` });
});

test('a customer whose account knows no cards finds every piece through where the artworks were last seen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { fixture, cards } = await placeFixture(page, 'customer', { remembered: true });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const [index, card] of cards.entries()) expect(card.state.currentId).toBe(`${PIECES[index].prefix}-drift`);
  // Nothing about the account's own cards was needed or written.
  expect(fixture.requestLog.filter(entry => /^(POST|PUT|DELETE) \/(projects|account\/cards)/.test(entry))).toEqual([]);
});

test('when no piece answers the panel says so plainly and sends nothing', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  for (const card of cards) await card.goOffline();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(page.getByTestId('place-sentence')).toHaveText('No pieces were found on this network.', { timeout: 30000 });
  await expect(panel.getByLabel('Look on all')).toHaveCount(0);
  for (const card of cards) expect(controls(card)).toHaveLength(0);
});

// ---- Scenes ----

const sceneBodies = (card: ReturnType<typeof makeCard>, count: number) => controls(card).slice(-count).map(request => request.body);

function pieceIds(fixture: LibraryFixture) {
  return new Map([...fixture.artworks.values()].map(artwork => [artwork.name, artwork.id]));
}

function eveningScene(fixture: LibraryFixture, placeName = 'Austin') {
  const ids = pieceIds(fixture);
  const place = [...fixture.places.values()].find(item => item.name === placeName)!;
  return fixture.seedScene(place.id, 'Evening', {
    version: 1,
    playing: true,
    pieces: PIECES.map(piece => ({ artworkId: ids.get(piece.name)!, lookId: `${piece.prefix}-ember`, lookName: 'Ember', brightness: 0.3 })),
  });
}

test('an owner saves a scene from three pieces, changes them, and one press brings the scene back', async ({ page }) => {
  const { fixture, cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await expect(panel.getByTestId('place-scenes-empty')).toHaveText('No moods yet. Set the pieces how you like, then save that as a mood.');

  // Set the pieces how Evening should be: Ember, 30 percent, playing.
  await panel.getByLabel('Look on all').selectOption({ label: 'Ember' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  await panel.getByLabel('Brightness on all').fill('30');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  await panel.getByRole('button', { name: 'Play all' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');

  await panel.getByRole('button', { name: 'Save as mood' }).click();
  await panel.getByLabel('Mood name').fill('Evening');
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Evening is saved.');
  const saved = [...fixture.scenes.values()];
  expect(saved).toHaveLength(1);
  const ids = pieceIds(fixture);
  expect(saved[0].payload).toEqual({
    version: 1,
    playing: true,
    pieces: PIECES.map(piece => ({ artworkId: ids.get(piece.name), lookId: `${piece.prefix}-ember`, lookName: 'Ember', brightness: 0.3 })),
  });
  await expect(panel.getByTestId('place-scenes').getByRole('button', { name: 'Evening', exact: true })).toBeVisible();

  // Change everything: another look, brighter, paused.
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  await panel.getByLabel('Brightness on all').fill('90');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  await panel.getByRole('button', { name: 'Pause all' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const [index, card] of cards.entries()) expect(card.state.currentId).toBe(`${PIECES[index].prefix}-drift`);

  // One press: every card is told its own look, then the brightness, then to play.
  const before = cards.map(card => controls(card).length);
  await panel.getByTestId('place-scenes').getByRole('button', { name: 'Evening', exact: true }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Evening is on all 3 pieces.');
  for (const [index, card] of cards.entries()) {
    expect(controls(card).length).toBe(before[index] + 3);
    expect(sceneBodies(card, 3)).toEqual([
      { patternId: `${PIECES[index].prefix}-ember`, syncZones: true }, { brightness: 0.3 }, { playlist: 'play' },
    ]);
    expect(controls(card).at(-1)!.exact).toEqual({ cardId: PIECES[index].cardId, bootId: card.state.bootId });
    expect(card.state.currentId).toBe(`${PIECES[index].prefix}-ember`);
  }
  await expect(panel.getByLabel('Look for Tree')).toHaveValue('tree-ember');

  // Saving under a name that exists offers Replace, and replaces that scene instead of adding one.
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  await panel.getByRole('button', { name: 'Save as mood' }).click();
  await panel.getByLabel('Mood name').fill('evening');
  await panel.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('evening is saved.');
  expect([...fixture.scenes.values()]).toHaveLength(1);
  expect([...fixture.scenes.values()][0].payload.pieces[0].lookName).toBe('Drift');
  expect([...fixture.scenes.values()][0].name).toBe('Evening');

  // Nothing repeats by itself, and the words stay plain.
  const reads = cards.map(card => card.requests.length);
  const listed = () => fixture.requestLog.filter(entry => entry.includes('/scenes')).length;
  const scenesRead = listed();
  await page.waitForTimeout(2500);
  expect(cards.map(card => card.requests.length)).toEqual(reads);
  expect(listed()).toBe(scenesRead);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|poll|payload|sync(?!Zones)/i);
});

test('a scene names the piece that was off and the piece that lacks the look', async ({ page }) => {
  const { fixture, cards } = await placeFixture(page, 'owner');
  const scene = eveningScene(fixture);
  // Lotus has no look called Ocean, so it keeps its look and takes the rest.
  scene.payload.pieces[0] = { ...scene.payload.pieces[0], lookId: 'lotus-ocean', lookName: 'Ocean' };
  await cards[1].goOffline();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2, { timeout: 30000 });
  await panel.getByTestId('place-scenes').getByRole('button', { name: 'Evening', exact: true }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Evening is on 1 of 3 pieces. Tree was not reached. Lotus does not have the look Ocean.');
  expect(sceneBodies(cards[0], 2)).toEqual([{ brightness: 0.3 }, { playlist: 'play' }]);
  expect(cards[0].state.currentId).toBe('lotus-ember');
  expect(controls(cards[1])).toHaveLength(0);
  expect(sceneBodies(cards[2], 3)[0]).toEqual({ patternId: 'rings-ember', syncZones: true });
});

test('an owner removes a scene only after one question', async ({ page }) => {
  const { fixture } = await placeFixture(page, 'owner');
  eveningScene(fixture);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await panel.getByRole('button', { name: 'Remove mood Evening' }).click();
  await expect(panel.getByText('Remove Evening?')).toBeVisible();
  await panel.getByRole('button', { name: 'Keep' }).click();
  expect(fixture.scenes.size).toBe(1);
  await panel.getByRole('button', { name: 'Remove mood Evening' }).click();
  await panel.getByRole('group', { name: 'Remove mood Evening' }).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Evening is removed.');
  expect(fixture.scenes.size).toBe(0);
  await expect(panel.getByTestId('place-scenes-empty')).toBeVisible();
});

test('a customer sees and recalls scenes but cannot save or remove them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { fixture, cards } = await placeFixture(page, 'customer');
  eveningScene(fixture);
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  const block = panel.getByTestId('place-scenes');
  await expect(block.getByRole('button', { name: 'Evening', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Save as mood' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Remove mood/ })).toHaveCount(0);
  await expect(panel.getByTestId('place-scenes-empty')).toHaveCount(0);
  await block.getByRole('button', { name: 'Evening', exact: true }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Evening is on all 3 pieces.');
  for (const [index, card] of cards.entries()) {
    expect(sceneBodies(card, 3)).toEqual([
      { patternId: `${PIECES[index].prefix}-ember`, syncZones: true }, { brightness: 0.3 }, { playlist: 'play' },
    ]);
  }
  expect(fixture.requestLog.filter(entry => /^(POST|PUT|DELETE) \/places\/[^/]+\/scenes/.test(entry))).toEqual([]);
});

test('a customer with no moods saved sees nothing about moods in the panel', async ({ page }) => {
  await placeFixture(page, 'customer');
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  await expect(panel.locator('[data-testid="place-row"]')).toHaveCount(3, { timeout: 30000 });
  await expect(panel.getByTestId('place-scenes')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Save as mood' })).toHaveCount(0);
});

test.describe('scene screenshots', () => {
  test.skip(!process.env.LW_SHOT, 'screenshots are made on request');
  test.use({ deviceScaleFactor: 2 });

  for (const [name, width] of [['place-scenes', 480], ['place-scenes-phone', 390]] as const) {
    test(`screenshot ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      const { fixture } = await placeFixture(page, 'owner');
      eveningScene(fixture);
      const ids = pieceIds(fixture);
      const place = [...fixture.places.values()][0];
      fixture.seedScene(place.id, 'Morning', { version: 1, playing: true, pieces: PIECES.map(piece => ({ artworkId: ids.get(piece.name)!, lookId: `${piece.prefix}-drift`, lookName: 'Drift', brightness: 0.8 })) });
      fixture.seedScene(place.id, 'Night', { version: 1, playing: false, pieces: PIECES.map(piece => ({ artworkId: ids.get(piece.name)!, lookId: null, lookName: null, brightness: 0.1 })) });
      await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
      const panel = await openPanel(page);
      await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
      await panel.getByTestId('place-scenes').getByRole('button', { name: 'Morning', exact: true }).click();
      await expect(page.getByTestId('place-sentence')).toHaveText('Morning is on all 3 pieces.');
      await page.screenshot({ path: `${process.env.LW_SHOT_DIR || '/mnt/project-files/remote-artworks/'}${name}.png` });
    });
  }
});
