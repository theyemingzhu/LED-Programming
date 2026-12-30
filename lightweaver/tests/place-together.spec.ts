// The place screen: one panel that looks at, brightens, plays and pauses every
// piece of a place at once. Three practice cards share one page, each on its
// own host and with its own card id. Contract: docs/artwork-refresh.md, section 2.
// Fast timing by default; LW_PRACTICE_TIMING=real runs the same flow at real-card speeds.
import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 150000 });

type Piece = { name: string; cardId: string; host: string; prefix: string; limit?: number; extra?: string };
const PIECES: Piece[] = [
  { name: 'Lotus', cardId: 'lw-0123456789a1', host: 'lw-0123456789a1.local', prefix: 'lotus' },
  { name: 'Tree', cardId: 'lw-0123456789a2', host: 'lw-0123456789a2.local', prefix: 'tree', extra: 'Ocean' },
  { name: 'Rings', cardId: 'lw-0123456789a3', host: 'lw-0123456789a3.local', prefix: 'rings', limit: 0.5 },
];

function makeCard(piece: Piece, sharedClock = false) {
  const looks = [{ id: `${piece.prefix}-ember`, label: 'Ember' }, { id: `${piece.prefix}-drift`, label: 'Drift' }];
  if (piece.extra) looks.push({ id: `${piece.prefix}-ocean`, label: piece.extra });
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true,
    patterns: looks, currentIndex: 0, currentId: looks[0].id,
    ...(piece.limit !== undefined ? { brightnessLimit: piece.limit } : {}),
    ...(sharedClock ? { sharedClock: true } : {}),
  } as any;
  return createPracticeCard(spec, { cardId: piece.cardId }).card;
}

// `remembered`: the account knows no cards at all; the artworks carry where
// each card was last seen, as the library would hand them to anyone who may see them.
// `installAt`: where each card really answers, when that is not where the library
// remembers it (a router handed out new addresses).
async function placeFixture(page: Page, role: 'owner' | 'customer', { remembered = false, clocks = [] as boolean[], installAt = null as null | ((index: number) => string[]) } = {}) {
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
  const cards = PIECES.map((piece, index) => makeCard(piece, clocks[index] === true));
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, installAt ? installAt(index) : [PIECES[index].host, `192.168.1.${20 + index}`]);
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
  await page.getByTestId('topbar-brand').click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await expect(dialog).toBeVisible();
  const more = dialog.getByRole('combobox', { name: 'More project pages' });
  if (await more.isVisible()) await more.selectOption({ label: 'Artworks and places' });
  else await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await dialog.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel).toBeVisible();
  return panel;
}

// The fuller controls (a look by name for all or for one piece, Play all, Pause all,
// Ripple, Send a glow) sit behind one fold under All.
const openMore = (panel: Locator) => panel.getByTestId('place-more').locator('summary').click();

const controls = (card: ReturnType<typeof makeCard>) => card.requests.filter(request => request.path === '/api/control' && request.method === 'POST');

async function checkStartupLookups(page: Page, atCommit: boolean) {
  const { cards } = await placeFixture(page, 'owner');
  await page.addInitScript(immediate => {
    if (window !== top) return;
    const first = new MutationObserver(() => {
      if (document.querySelectorAll('.ct-tab[data-card]').length !== 3) return;
      first.disconnect();
      const returnToStudio = () => document.dispatchEvent(new Event('visibilitychange'));
      // A return can arrive in the same turn, before passive effects run.
      if (immediate) returnToStudio();
      else setTimeout(returnToStudio, 80);
    });
    first.observe(document, { subtree: true, childList: true });
  }, atCommit);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const reads = () => cards.map(card => card.requests.filter(req => req.path === '/api/status').length);
  await expect(page.locator('.ct-tab[data-card][data-dot="on"]')).toHaveCount(3, { timeout: 30000 });
  await page.waitForTimeout(700);
  expect(reads()).toEqual([2, 2, 2]);
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3);
  expect(reads()).toEqual([4, 4, 4]);
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 0]);
  expect(cards.map(card => card.frames.length)).toEqual([0, 0, 0]);
}

test('coming to the front during startup uses one tab lookup before the independent group lookup', async ({ page }) => {
  await checkStartupLookups(page, false);
});

test('coming to the front as the tabs appear replaces the scheduled lookup', async ({ page }) => {
  await checkStartupLookups(page, true);
});

test('an owner sets a look, brightness and pause on three pieces together, and one missing piece does not stop the rest', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  // The card tabs read both known addresses on startup. Count the panel's own
  // round separately so opening it before or after that read gives one answer.
  const readsPerCard = () => cards.map(card => card.requests.filter(request => request.path === '/api/status').length);
  await expect.poll(readsPerCard).toEqual([2, 2, 2]);
  const panel = await openPanel(page);

  // The pieces are found once, one row each.
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  // One read of each known address (the name and the last address), nothing more.
  expect(readsPerCard()).toEqual([4, 4, 4]);

  // Names on every piece come first; a name on some pieces says who lacks it.
  await openMore(panel);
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

  // No partial send until the worker explicitly chooses the subset.
  const beforePartial = cards.map(card => controls(card).length);
  await panel.getByLabel('Look on all').selectOption({ label: 'Ocean (not on Lotus and Rings)' });
  await expect(panel.getByTestId('place-sentence')).toContainText('Tree ready. No change sent.');
  expect(cards.map(card => controls(card).length)).toEqual(beforePartial);
  await panel.getByTestId('place-run-available').click();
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
  const availableBefore = [controls(cards[0]).length, controls(cards[2]).length];
  await panel.getByRole('button', { name: 'Play all' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('No change sent.');
  expect([controls(cards[0]).length, controls(cards[2]).length]).toEqual(availableBefore);
  await panel.getByTestId('place-run-available').click();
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
  await openMore(panel);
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
    await openMore(panel);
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

test('a piece that is not found offers a link to its own page, built from where it was last seen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { cards } = await placeFixture(page, 'customer', { remembered: true });
  await cards[0].goOffline();
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  const missing = panel.locator('[data-testid="place-row"][data-found="no"]');
  await expect(missing).toContainText('Lotus', { timeout: 30000 });
  const link = missing.getByTestId('place-own-page');
  await expect(link).toHaveText('Open Lotus');
  await expect(link).toHaveAttribute('href', `http://${PIECES[0].host}/`);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"] [data-testid="place-own-page"]')).toHaveCount(0);
});

test('a customer whose account knows no cards finds every piece through where the artworks were last seen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { fixture, cards } = await placeFixture(page, 'customer', { remembered: true });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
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
  await expect(panel.getByTestId('place-rows').getByRole('link')).toHaveCount(0);
  await expect(panel.getByText(/saved addresses/i)).toHaveCount(0);
  for (const piece of PIECES) await expect(panel.getByTestId('place-rows')).toContainText(piece.name);
  for (const card of cards) expect(controls(card)).toHaveLength(0);
});

// ---- Search this Wi-Fi ----
// The library remembers .local names and 192.168.1.2x, but the router has since
// handed the cards 192.168.1.6x and the names do not resolve (as on many phones).
// The sweep is Studio's own card search (searchPickerCards). A headless browser
// cannot grant the local network permission, so the page is told it was granted;
// the requests themselves are real page requests answered by the practice cards,
// and every other address on the subnet is refused by the network guard.
const NEW_HOST = (index: number) => `192.168.1.${60 + index}`;
const OUTSIDER_ID = 'lw-0123456789b9';

async function staleFixture(page: Page, role: 'owner' | 'customer' = 'customer') {
  await page.addInitScript(() => {
    const query = navigator.permissions.query.bind(navigator.permissions);
    // Chrome has used two names for this setting; both must say the same.
    navigator.permissions.query = (descriptor: any) => (['local-network', 'local-network-access'].includes(descriptor?.name)
      ? Promise.resolve({ state: 'granted' } as PermissionStatus) : query(descriptor));
  });
  const made = await placeFixture(page, role, { remembered: true, installAt: index => [NEW_HOST(index)] });
  // A card on the same Wi-Fi that is not a piece of this place.
  const outsider = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true } as any, { cardId: OUTSIDER_ID }).card;
  await outsider.install(page, ['192.168.1.70']);
  return { ...made, outsider };
}

async function openStalePanel(page: Page, role: 'owner' | 'customer') {
  if (role === 'customer') {
    await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
    return openPanelFromYourPieces(page);
  }
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  return openPanel(page);
}

test('missing pieces give one explanation before Wi-Fi search and readable saved links on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { cards, outsider } = await staleFixture(page);
  const panel = await openStalePanel(page, 'customer');
  const search = panel.getByRole('button', { name: 'Search this Wi-Fi' });
  await expect(search).toBeVisible({ timeout: 30000 });
  const rows = panel.getByTestId('place-rows');
  const links = rows.getByRole('link');
  await expect(links).toHaveCount(3);
  await expect(panel.getByTestId('place-sentence')).toHaveText('No pieces were found on this network.');
  await expect(rows).not.toContainText('not found on this network', { timeout: 2000 });
  await expect(panel.getByText(/saved addresses/i)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Look again' })).toBeVisible();
  const statusBox = (await panel.getByTestId('place-sentence').boundingBox())!;
  const actionBox = (await search.boundingBox())!;
  expect(actionBox.y).toBeGreaterThanOrEqual(statusBox.y + statusBox.height - 1);
  expect(actionBox.height).toBeGreaterThanOrEqual(44);
  for (const [index, piece] of PIECES.entries()) {
    const link = links.nth(index);
    await expect(link).toHaveAccessibleName('Open ' + piece.name);
    await expect(link).toHaveAttribute('href', 'http://' + piece.host + '/');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const box = (await link.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(actionBox.y + actionBox.height);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
    expect(await link.evaluate(el => getComputedStyle(el).color)).not.toBe('rgb(0, 0, 238)');
    expect(cards[index].requests).toHaveLength(0);
  }
  expect(outsider.requests).toHaveLength(0);
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test.describe('a browser without direct Wi-Fi search', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1' });

  test('offers the saved pages without suggesting an unavailable search', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await installHttpsStudio(page, baseURL!);
    const { cards, outsider } = await staleFixture(page);
    await page.goto(STUDIO_ORIGIN + '/#screen=pieces', { waitUntil: 'domcontentloaded' });
    const panel = await openPanelFromYourPieces(page);
    await expect(panel.getByTestId('place-sentence')).toContainText('Open a saved page on the same Wi-Fi', { timeout: 30000 });
    await expect(panel.getByRole('button', { name: 'Search this Wi-Fi' })).toHaveCount(0);
    await expect(panel.getByRole('link')).toHaveCount(3);
    await expect(panel.getByText(/saved addresses/i)).toBeVisible();
    await expect(panel.getByTestId('place-rows')).not.toContainText('open it from its own page');
    await expect(panel.getByLabel('Look on all')).toHaveCount(0);
    for (const card of [...cards, outsider]) expect(card.requests).toHaveLength(0);
  });
});

test('stale addresses read not found, then Search this Wi-Fi finds all three and a look change reaches them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { fixture, cards, outsider } = await staleFixture(page);
  const panel = await openStalePanel(page, 'customer');
  await expect(panel.locator('[data-testid="place-row"][data-found="no"]')).toHaveCount(3, { timeout: 30000 });
  await expect(page.getByTestId('place-sentence')).toHaveText('No pieces were found on this network.');
  const search = panel.getByRole('button', { name: 'Search this Wi-Fi' });
  await expect(search).toBeVisible();
  // Nothing was read at the new addresses by the first look.
  for (const card of cards) expect(card.requests).toHaveLength(0);

  await search.click();
  await expect(page.getByTestId('place-sentence')).toHaveText('All 3 pieces were found.', { timeout: 60000 });
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3);
  // Gone once everything is found.
  await expect(panel.getByRole('button', { name: 'Search this Wi-Fi' })).toHaveCount(0);

  await openMore(panel);
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const [index, card] of cards.entries()) {
    expect(card.state.currentId).toBe(`${PIECES[index].prefix}-drift`);
    expect(controls(card).at(-1)!.exact).toEqual({ cardId: PIECES[index].cardId, bootId: card.state.bootId });
  }

  // A card that is on the Wi-Fi but not in the place is only ever read.
  expect(outsider.requests.filter(request => request.method !== 'GET')).toEqual([]);
  expect(outsider.requests.length).toBeGreaterThan(0);
  await expect(panel).not.toContainText(OUTSIDER_ID);

  // Look again keeps using what the search found, so no search is needed.
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });

  // The library was told where each piece was found: a private address, never the setup network.
  await expect.poll(() => fixture.reports.length, { timeout: 15000 }).toBe(3);
  for (const report of fixture.reports) expect(String(report.address)).toMatch(/^192\.168\.1\.6[0-2]$/);
  await expect(page.locator('body')).not.toContainText(/scan|keeper|grant|publish|poll|token|sync(?!Zones)/i);
});

test('an owner searches the same way and the cards are only read', async ({ page }) => {
  const { cards, outsider } = await staleFixture(page, 'owner');
  const panel = await openStalePanel(page, 'owner');
  await expect(panel.locator('[data-testid="place-row"][data-found="no"]')).toHaveCount(3, { timeout: 30000 });
  await panel.getByRole('button', { name: 'Search this Wi-Fi' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('All 3 pieces were found.', { timeout: 60000 });
  for (const card of [...cards, outsider]) expect(card.requests.filter(request => request.method !== 'GET')).toEqual([]);
});

test('a piece that is truly off is named after the search, and the others still change', async ({ page }) => {
  const { cards, outsider } = await staleFixture(page);
  await cards[0].goOffline();
  const panel = await openStalePanel(page, 'customer');
  await expect(panel.locator('[data-testid="place-row"][data-found="no"]')).toHaveCount(3, { timeout: 30000 });
  await panel.getByRole('button', { name: 'Search this Wi-Fi' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText(
    'Found Tree and Rings. Lotus was still not found. Check that it is switched on and on this Wi-Fi.', { timeout: 60000 });
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2);
  // The button stays, because one piece is still missing.
  await expect(panel.getByRole('button', { name: 'Search this Wi-Fi' })).toBeVisible();
  await openMore(panel);
  await panel.getByRole('button', { name: 'Pause all' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('No change sent.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 0]);
  await panel.getByTestId('place-run-available').click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 2 of 3. Lotus was not found on this network.');
  expect(controls(cards[0])).toHaveLength(0);
  expect(controls(outsider)).toHaveLength(0);
});

test('the button is not offered when every piece was found at once', async ({ page }) => {
  await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await expect(panel.getByRole('button', { name: 'Search this Wi-Fi' })).toHaveCount(0);
});

// ---- Ripple ----
// A ripple is ordinary writes spaced by the page: the middle piece first, the
// pieces beside it one step (600 ms) later. Arrival is read from the cards' own
// request logs.

const arrival = (card: ReturnType<typeof makeCard>) => controls(card).at(-1)!.at;

test('All at once is the default way changes arrive, and the ripple choice is saved nowhere', async ({ page }) => {
  const { fixture, cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await expect(panel.getByRole('button', { name: 'Ripple', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByLabel('Ripple from')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Send a glow' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Pause all' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  const arrivals = cards.map(arrival);
  expect(Math.max(...arrivals) - Math.min(...arrivals)).toBeLessThan(400);
  expect(fixture.requestLog.filter(entry => /^(POST|PUT|DELETE) /.test(entry))).toEqual([]);
});

test('a ripple from the middle reaches the middle piece first and the two sides one step later', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await panel.getByRole('button', { name: 'Ripple', exact: true }).click();
  // The middle piece is the default start, shown by name.
  await expect(panel.getByLabel('Ripple from')).toHaveValue(/.+/);
  await expect(panel.getByLabel('Ripple from').locator('option:checked')).toHaveText('Tree');

  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  const [lotus, tree, rings] = cards.map(arrival);
  expect(tree).toBeLessThan(lotus);
  expect(tree).toBeLessThan(rings);
  expect(lotus - tree).toBeGreaterThan(400);
  expect(rings - tree).toBeGreaterThan(400);
  expect(Math.abs(lotus - rings)).toBeLessThan(400);
  for (const [index, card] of cards.entries()) {
    expect(controls(card).at(-1)!.body).toEqual({ patternId: `${PIECES[index].prefix}-drift`, syncZones: true });
    expect(card.state.currentId).toBe(`${PIECES[index].prefix}-drift`);
  }

  // Brightness stays all at once even in ripple mode.
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  const spread = cards.map(arrival);
  expect(Math.max(...spread) - Math.min(...spread)).toBeLessThan(400);

  // A start chosen by name: from Rings, Lotus comes last.
  await panel.getByLabel('Ripple from').selectOption({ label: 'Rings' });
  await panel.getByRole('button', { name: 'Pause all' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  const [l2, t2, r2] = cards.map(arrival);
  expect(r2).toBeLessThan(t2);
  expect(t2).toBeLessThan(l2);
});

test('a ripple gives a piece that was not found nothing, and the others still change', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await cards[0].goOffline();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2, { timeout: 30000 });
  await openMore(panel);
  await panel.getByRole('button', { name: 'Ripple', exact: true }).click();
  await panel.getByRole('button', { name: 'Pause all' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('No change sent.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 0]);
  await panel.getByTestId('place-run-available').click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 2 of 3. Lotus was not found on this network.');
  expect(controls(cards[0])).toHaveLength(0);
  expect(controls(cards[1]).at(-1)!.body).toEqual({ playlist: 'pause' });
  expect(controls(cards[2]).at(-1)!.body).toEqual({ playlist: 'pause' });
});

test('with one piece reachable there is nothing to ripple between, so the choice is not shown', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await cards[0].goOffline();
  await cards[1].goOffline();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(1, { timeout: 30000 });
  await openMore(panel);
  await expect(panel.getByRole('button', { name: 'Play all' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Ripple', exact: true })).toHaveCount(0);
});

test('a mood recalled as a ripple still sends each piece its own writes, middle first', async ({ page }) => {
  const { fixture, cards } = await placeFixture(page, 'owner');
  eveningScene(fixture);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await panel.getByRole('button', { name: 'Ripple', exact: true }).click();
  await panel.getByTestId('place-scenes').getByRole('button', { name: 'Evening', exact: true }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Evening is on all 3 pieces.', { timeout: 15000 });
  for (const [index, card] of cards.entries()) {
    expect(sceneBodies(card, 3)).toEqual([
      { patternId: `${PIECES[index].prefix}-ember`, syncZones: true }, { brightness: 0.3 }, { playlist: 'play' },
    ]);
  }
  const first = (card: ReturnType<typeof makeCard>) => controls(card).at(-3)!.at;
  expect(first(cards[1])).toBeLessThan(first(cards[0]));
  expect(first(cards[1])).toBeLessThan(first(cards[2]));
});

test('a glow dips each piece from the middle outward and puts every brightness back exactly', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await panel.getByRole('button', { name: 'Ripple', exact: true }).click();
  // Under every piece's ceiling (Rings reports 0.5), so each can be put back exactly.
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  const before = cards.map(card => controls(card).length);
  await panel.getByRole('button', { name: 'Send a glow' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('The glow went through 3 of 3 pieces.', { timeout: 15000 });
  for (const [index, card] of cards.entries()) {
    const sent = controls(card).slice(before[index]);
    expect(sent).toHaveLength(2);
    const dip = (sent[0].body as { brightness: number }).brightness;
    const back = (sent[1].body as { brightness: number }).brightness;
    expect(back).toBe(0.4);
    expect(dip).toBeLessThan(back);
    expect(dip).toBeCloseTo(back * 0.35, 3);
    expect(sent[1].at - sent[0].at).toBeGreaterThan(300);
  }
  const dips = cards.map(card => controls(card).at(-2)!.at);
  expect(dips[1]).toBeLessThan(dips[0]);
  expect(dips[1]).toBeLessThan(dips[2]);
  // The panel's own reading is unchanged, and the brightness on the card is the one it started with.
  const backs = cards.map(card => (controls(card).at(-1)!.body as { brightness: number }).brightness);
  expect(backs).toEqual([0.4, 0.4, 0.4]);
});

// ---- Scenes ----

const sceneBodies = (card: ReturnType<typeof makeCard>, count: number) => controls(card).slice(-count).map(request => request.body);

const clockWrites = (card: ReturnType<typeof makeCard>) => controls(card).filter(request => (request.body as any)?.clockMs !== undefined);

test('today\'s cards are never handed a time, and nothing is said about it', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner');
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const card of cards) expect(clockWrites(card)).toHaveLength(0);
});

test('cards that can take a shared time are put in step after a look, and a ripple gives the outer pieces an earlier time', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner', { clocks: [true, true, true] });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3. 3 pieces are in step.');
  const same = cards.map(card => (card.state as any).sharedClockMs);
  expect(new Set(same).size).toBe(1);
  // The time goes out after the look, because a new look starts the card's clock again.
  for (const card of cards) expect((controls(card).at(-1)!.body as any).clockMs).toBe(same[0]);

  // Brightness and pause do not need a new time.
  const before = cards.map(card => clockWrites(card).length);
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  expect(cards.map(card => clockWrites(card).length)).toEqual(before);

  await panel.getByRole('button', { name: 'Ripple', exact: true }).click();
  await panel.getByLabel('Look on all').selectOption({ label: 'Ember' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3. 3 pieces are playing as a ripple.');
  const [lotus, tree, rings] = cards.map(card => (card.state as any).sharedClockMs);
  expect(tree - lotus).toBe(600);
  expect(tree - rings).toBe(600);
});

test('one card that cannot take a time yet is named, and is not sent one', async ({ page }) => {
  const { cards } = await placeFixture(page, 'owner', { clocks: [true, true, false] });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await openMore(panel);
  await panel.getByLabel('Look on all').selectOption({ label: 'Drift' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3. In step on 2 of 3. Rings needs a card update first.');
  expect(clockWrites(cards[2])).toHaveLength(0);
});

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
  await openMore(panel);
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

  // Each piece is read once after a look, to remember what it plays (docs/place-set.md).
  await expect.poll(() => PIECES.map(piece => fixture.ownerSets.get(ids.get(piece.name)!)?.set.resume?.look)).toEqual(PIECES.map(piece => `${piece.prefix}-drift`));
  // After that nothing repeats by itself, and the words stay plain.
  const reads = cards.map(card => card.requests.length);
  const listed = () => fixture.requestLog.filter(entry => entry.includes('/scenes')).length;
  const scenesRead = listed();
  await page.waitForTimeout(2500);
  expect(cards.map(card => card.requests.length)).toEqual(reads);
  expect(listed()).toBe(scenesRead);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish|poll|payload|sync(?!Zones)/i);
});

test('a scene names the piece that was off and the piece that lacks the look', async ({ page }, info) => {
  const { fixture, cards } = await placeFixture(page, 'owner');
  const scene = eveningScene(fixture);
  // A member without the look must also be spared the rest of the mood.
  scene.payload.pieces[0] = { ...scene.payload.pieces[0], lookId: 'lotus-ocean', lookName: 'Ocean' };
  await cards[1].goOffline();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2, { timeout: 30000 });
  await panel.getByTestId('place-scenes').getByRole('button', { name: 'Evening', exact: true }).click();
  const sentence = panel.getByTestId('place-sentence');
  await expect(sentence).toContainText('Rings ready. No change sent.');
  await expect(sentence).toContainText('Tree was not found on this network.');
  await expect.soft(sentence).toContainText('Lotus does not have the look Ocean.', { timeout: 1800 });
  await expect(panel.getByTestId('place-control-summary')).toHaveText('2 discovered · 1 available · 0 accepted · 0 verified');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 0]);
  await page.screenshot({ path: info.outputPath('mood-before-partial.png') });
  await panel.getByRole('button', { name: 'Play on available pieces' }).click();
  await expect.soft(sentence).toHaveText('Evening is on 1 of 3 pieces. Tree was not reached. Lotus does not have the look Ocean.', { timeout: 6000 });
  await expect(panel.getByTestId('place-control-summary')).toContainText('1 accepted');
  await page.screenshot({ path: info.outputPath('mood-explicit-partial.png') });
  expect(controls(cards[0])).toHaveLength(0);
  expect(cards[0].state.currentId).toBe('lotus-ember');
  expect(controls(cards[1])).toHaveLength(0);
  expect(sceneBodies(cards[2], 3)[0]).toEqual({ patternId: 'rings-ember', syncZones: true });
});

test('a mood with an absent fourth piece needs a deliberate partial press', async ({ page }, info) => {
  const { fixture, cards } = await placeFixture(page, 'owner');
  const scene = eveningScene(fixture);
  scene.payload.pieces.push({ artworkId: 'absent-fourth', lookId: 'former-ember', lookName: 'Ember', brightness: 0.3 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const panel = await openPanel(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30_000 });
  await panel.getByTestId('place-scenes').getByRole('button', { name: 'Evening', exact: true }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('No change sent.');
  await expect(panel.getByTestId('place-sentence')).toContainText(/piece.*(no longer|missing|not found|not linked)/i);
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 0]);
  await page.screenshot({ path: info.outputPath('missing-old-piece.png') });
  await panel.getByRole('button', { name: 'Play on available pieces' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Evening is on 3 of 4 pieces.');
  expect(cards.map(card => controls(card).map(r => r.body?.patternId).filter(Boolean)))
    .toEqual(PIECES.map(piece => [piece.prefix + '-ember']));
  expect(scene.payload.pieces).toHaveLength(4);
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

test.describe('search screenshots', () => {
  test.skip(!process.env.LW_SHOT, 'screenshots are made on request');
  test.use({ deviceScaleFactor: 2 });

  test('screenshot place-search-wifi-phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    const { cards } = await staleFixture(page, 'customer');
    await cards[0].goOffline();
    const panel = await openStalePanel(page, 'customer');
    await expect(panel.locator('[data-testid="place-row"][data-found="no"]')).toHaveCount(3, { timeout: 30000 });
    await expect(panel.getByRole('button', { name: 'Search this Wi-Fi' })).toBeVisible();
    await page.screenshot({ path: `${process.env.LW_SHOT_DIR || '/mnt/project-files/remote-artworks/'}place-search-wifi-phone.png` });
  });
});

test.describe('scene screenshots', () => {
  test.skip(!process.env.LW_SHOT, 'screenshots are made on request');
  test.use({ deviceScaleFactor: 2 });

  for (const [name, width] of [['place-scenes', 480], ['place-scenes-phone', 390], ['place-ripple', 480], ['place-ripple-phone', 390]] as const) {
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
      await openMore(panel);
      if (name.startsWith('place-ripple')) await panel.getByRole('button', { name: 'Ripple', exact: true }).click();
      await page.screenshot({ path: `${process.env.LW_SHOT_DIR || '/mnt/project-files/remote-artworks/'}${name}.png` });
    });
  }
});

test('All off and All on reach every piece and leave brightness alone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { cards } = await placeFixture(page, 'customer');
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const panel = await openPanelFromYourPieces(page);
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(3, { timeout: 30000 });
  await panel.getByRole('button', { name: 'All off' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 3 of 3.');
  for (const card of cards) expect(controls(card).at(-1)!.body).toEqual({ blackout: true });
  await panel.getByRole('button', { name: 'All on' }).click();
  await expect(panel.getByRole('button', { name: 'All off' })).toBeVisible();
  for (const card of cards) expect(controls(card).map(request => request.body)).toEqual([{ blackout: true }, { blackout: false }]);
  await page.screenshot({ path: test.info().outputPath('place-power.png') });
});
