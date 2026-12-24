// An owner's own looks and playlists on their piece (docs/owner-looks.md): add
// from the collection, rename, order, take off, make one, play a playlist, and
// go back to how the piece arrived. The maker's project never changes.
import { type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { test, expect } from './studioTest';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 150000 });

const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const PROJECT = JSON.parse(readFileSync(new URL('./fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const MAKER = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));

async function piece(page: Page, { card: extra = {}, hash = '', restart = 600, sent = 1 }: { card?: Record<string, unknown>; hash?: string; restart?: number; sent?: number } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Lotus', { revisions: Array.from({ length: sent }, () => PROJECT) });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, publishedRevision: sent, installedRevision: 1 });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, layerFlow: true, largeTables: true, configFileStore: true, patternBank: 3,
    patterns: MAKER, currentIndex: 0, currentId: MAKER[0].id, ...extra,
  } as any;
  const { card } = createPracticeCard(spec, { cardId: CARD_ID, restartAfterSaveMs: restart });
  // The card holds the maker's version already, wired as it is.
  const held = prepareCardDeployment({
    projectId: PROJECT.id, projectName: PROJECT.name, projectRevision: 1, strips: PROJECT.layout.strips, patchBoard: PROJECT.layout.patchBoard,
    wiring: PROJECT.layout.wiring, standaloneController: PROJECT.devices.standaloneController,
  }).config;
  card.state.projectId = PROJECT.id;
  card.state.explicitOutputs = held.led.outputs;
  card.state.pin = held.led.outputs[0].pin;
  card.state.pixels = held.led.pixels;
  Object.assign(card.state, { ledType: held.led.type, maxMilliamps: held.led.maxMilliamps, maxMilliampsSource: 'config' });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  if (hash) await page.evaluate(value => { window.location.hash = value; }, hash);
  return { fixture, card, artwork, stored: () => fixture.ownerSets.get(artwork.id)?.set as any };
}
const configs = (card: any) => card.requests.filter((request: any) => request.path === '/api/config' && request.method === 'POST');

const shot = async (page: Page, name: string) => {
  if (!process.env.LW_SHOT_DIR) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/${name}.png` });
};
const onCard = (card: any) => card.state.patterns.map((look: any) => look.id);
const settled = (page: Page) => expect(page.getByTestId('owner-put')).toHaveCount(0, { timeout: 40000 });
const noSidewaysScroll = async (page: Page) => {
  const room = await page.getByTestId('piece-remote').evaluate(el => ({ s: el.scrollWidth, c: el.clientWidth }));
  expect(room.s).toBeLessThanOrEqual(room.c);
};

for (const [device, size] of [['phone', { width: 393, height: 852 }], ['desktop', { width: 1280, height: 860 }]] as const) {
  test(`${device}: looks from the collection go on the piece, are renamed and taken off, and it goes back as it arrived`, async ({ page }) => {
    await page.setViewportSize(size);
    // A real card is off the air for about 14 seconds after a save.
    const { card, fixture, artwork, stored } = await piece(page, { restart: device === 'desktop' ? 14_200 : 600 });
    const before = JSON.stringify(fixture.projects.get(artwork.projectId)!.document);
    await shot(page, `${device}-1-looks`);
    // Adding is kept at once and changes nothing on the piece.
    await page.getByTestId('owner-add-open').click();
    await page.getByTestId('owner-add-deep-sea').click();
    await expect(page.getByTestId('piece-stage-name')).toContainText('Deep sea');
    await page.getByTestId('owner-add-hearth').click();
    await expect.poll(() => stored()?.added.map((look: any) => look.id)).toEqual(['deep-sea', 'hearth']);
    expect(configs(card)).toHaveLength(0);
    await expect(page.getByTestId('owner-put')).toContainText('2 to add');
    await noSidewaysScroll(page);
    await shot(page, `${device}-2-add`);
    await page.getByTestId('owner-put-button').click();
    await settled(page);
    expect(configs(card)).toHaveLength(1);
    expect(onCard(card)).toEqual([...MAKER.map((look: any) => look.id), 'deep-sea', 'hearth']);
    expect(configs(card)[0].body.led).toEqual(expect.objectContaining({ pixels: card.state.pixels }));

    // The new look plays with one tap.
    await page.getByTestId('owner-tab-looks').click();
    await page.getByTestId('piece-look-hearth').click();
    await expect(page.getByTestId('piece-look-hearth')).toHaveAttribute('aria-pressed', 'true');
    expect(card.state.currentId).toBe('hearth');
    await shot(page, `${device}-3-playing`);

    // Rename, order and take off, then one press.
    await page.getByTestId('owner-edit').click();
    const name = page.getByTestId('owner-row-hearth').getByRole('textbox');
    await name.fill('Winter fire');
    await name.press('Enter');
    await page.getByTestId(`owner-row-${MAKER[1].id}`).getByRole('button', { name: /^Remove / }).click();
    await shot(page, `${device}-4-edit`);
    // Dragged by its grip; held near the top edge, the list scrolls to the first row.
    const grip = page.getByTestId('owner-row-hearth').locator('.owner-grip');
    await grip.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const from = (await grip.boundingBox())!;
    const stage = (await page.getByTestId('piece-stage').boundingBox())!;
    await page.mouse.move(from.x + 8, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, stage.y + stage.height + 6, { steps: 8 });
    await expect.poll(() => page.locator('[data-order-row]').first().getAttribute('data-order-row')).toBe('hearth');
    await page.mouse.up();
    await expect.poll(() => stored()?.order[0]).toBe('hearth');
    await noSidewaysScroll(page);
    await page.getByTestId('owner-put-button').click();
    await settled(page);
    expect(onCard(card)[0]).toBe('hearth');
    expect(onCard(card)).not.toContain(MAKER[1].id);
    expect(card.state.patterns[0].label).toBe('Winter fire');

    // As it arrived.
    await page.getByTestId('owner-arrived-ask').click();
    await page.getByTestId('owner-arrived-yes').click();
    await expect.poll(() => onCard(card), { timeout: 90000 }).toEqual(MAKER.map((look: any) => look.id));
    await settled(page);
    expect(stored().added).toEqual([]);
    expect(JSON.stringify(fixture.projects.get(artwork.projectId)!.document)).toBe(before);
  });

  test(`${device}: a look is made, seen on the piece, kept, changed, and played in a playlist`, async ({ page }) => {
    await page.setViewportSize(size);
    const { card, stored } = await piece(page);
    await page.getByTestId('owner-tab-make').click();
    await page.getByTestId('make-colors-peacock').click();
    await page.getByTestId('make-movement-mist').click();
    await expect(page.getByTestId('piece-stage-name')).toContainText('Peacock mist');
    await page.getByTestId('make-surprise').click();
    await expect(page.getByTestId('piece-stage-name')).not.toContainText('Peacock mist');
    await page.getByTestId('make-colors-own').click();
    await page.getByTestId('make-color-0').fill('#1f7a4d');
    await page.getByTestId('make-colors-sunset').click();
    await page.getByTestId('make-movement-waves').click();
    await noSidewaysScroll(page);
    await shot(page, `${device}-5-make`);
    // On the piece without storing anything, and off again.
    await page.getByTestId('make-try').click();
    await expect(page.getByTestId('make-try')).toHaveText('Stop', { timeout: 30000 });
    await expect.poll(() => card.frames.length).toBeGreaterThan(1);
    await page.getByTestId('make-try').click();
    await expect(page.getByTestId('make-try')).toHaveText('See it on Lotus');
    expect(configs(card)).toHaveLength(0);
    await page.getByTestId('make-keep').click();
    await expect(page.getByTestId('owner-put')).toContainText('1 to add');
    const [made] = stored().added;
    expect(made.name).toBe('Sunset waves');
    // Changing it makes it another look in the same place.
    await page.getByTestId('owner-edit').click();
    await page.getByTestId(`owner-row-${made.id}`).getByRole('link', { name: 'Change' }).click();
    await page.getByTestId('make-movement-drift').click();
    await page.getByTestId('make-keep').click();
    await expect.poll(() => stored().added.map((look: any) => look.make.movement)).toEqual(['drift']);

    // Playing a playlist that uses it puts it on the piece first.
    await page.getByTestId('owner-tab-playlists').click();
    await shot(page, `${device}-6-playlists-empty`);
    await page.getByTestId('playlist-new').click();
    await page.getByTestId('playlist-name').fill('Slow evening');
    await page.getByTestId('playlist-name').press('Enter');
    await page.getByTestId('playlist-add').click();
    const id = stored().added[0].id;
    await page.getByTestId(`playlist-pick-${id}`).click();
    await page.getByTestId('playlist-row-0').getByRole('combobox').selectOption('60');
    await page.getByTestId('playlist-add').click();
    await noSidewaysScroll(page);
    await page.getByTestId('owner-playlist').evaluate(el => { const box = el.closest('[data-testid="piece-remote"]')!; box.scrollTop = 0; });
    await shot(page, `${device}-7-playlist`);
    await page.getByTestId('playlist-play').click();
    await settled(page);
    await expect.poll(() => card.state.playlistPlaying, { timeout: 20000 }).toBe(true);
    expect(card.state.playlistEntries.at(-1)).toEqual({ patternId: id, dwellSeconds: 300 });
    expect(card.state.playlistEntries[0].dwellSeconds).toBe(60);
    await page.getByRole('link', { name: 'Back to playlists' }).click();
    await expect(page.getByTestId('owner-playlists')).toContainText('Playing');
    await shot(page, `${device}-8-playlists`);
    // Another change of order alone needs no restart.
    const writes = configs(card).length;
    await page.getByRole('link', { name: 'Open Slow evening' }).click();
    await page.getByTestId('playlist-play').click();
    await settled(page);
    expect(configs(card)).toHaveLength(writes);
  });
}

test('a playlist changed on the card\'s own page shows here, and a new save keeps it', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { card, stored } = await piece(page, { hash: '#screen=piece&tab=playlists' });
  await page.getByTestId('playlist-new').click();
  await page.getByTestId('playlist-add').click();
  await page.getByTestId(`playlist-pick-${MAKER[0].id}`).click();
  await page.getByTestId('playlist-pick-' + MAKER[1].id).click();
  await page.getByTestId('playlist-play').click();
  await settled(page);
  await expect.poll(() => stored()?.sent?.revision).toBeTruthy();
  // The card's own page writes through the same route.
  await page.evaluate(async ([host, look]) => {
    const held = await (await fetch(`http://${host}/api/client-playlist`)).json();
    await fetch(`http://${host}/api/client-playlist`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedCardId: held.cardId, expectedRevision: held.revision, enabled: true, fadeMs: 7000, entries: [{ patternId: look, dwellSeconds: 120 }] }) });
  }, [HOST, MAKER[1].id]);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => stored()?.playlists).toEqual([expect.objectContaining({ fadeMs: 7000, entries: [{ lookId: MAKER[1].id, seconds: 120 }] })]);
  // Putting looks on the piece rewrites the card's project; the playlist is there again after it.
  await page.evaluate(() => { window.location.hash = '#screen=piece&tab=add'; });
  await page.getByTestId('owner-add-deep-sea').click();
  await page.getByTestId('owner-put-button').click();
  await settled(page);
  expect(card.state.playlistEntries).toEqual([{ patternId: MAKER[1].id, dwellSeconds: 120 }]);
  expect(card.state.playlistFadeMs).toBe(7000);
  expect(stored().playlists).toHaveLength(1);
});

test('edits on two devices are both kept', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { fixture, artwork, stored } = await piece(page, { hash: '#screen=piece&tab=add' });
  await page.getByTestId('owner-add-tide').click();
  await expect.poll(() => stored()?.added.length).toBe(1);
  const other = structuredClone(fixture.ownerSets.get(artwork.id)!);
  other.set.added.push({ id: 'galaxy', name: 'Galaxy', patternId: 'galaxy' });
  other.version += 1;
  fixture.ownerSets.set(artwork.id, other);
  await page.getByTestId('owner-add-lotus').click();
  await expect.poll(() => stored()?.added.map((look: any) => look.id)).toEqual(['tide', 'galaxy', 'lotus']);
});

test('an older card says so and is never sent a look it cannot play', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { card } = await piece(page, { card: { layerRecipes: false, patternBank: 0 }, hash: '#screen=piece&tab=make' });
  await expect(page.getByTestId('owner-make')).toContainText('needs a card update');
  await expect(page.getByTestId('make-keep')).toBeDisabled();
  await expect(page.getByTestId('make-try')).toBeDisabled();
  await page.evaluate(() => { window.location.hash = '#screen=piece&tab=add'; });
  await expect(page.getByTestId('owner-collection').locator('li')).toHaveCount(0);
  expect(configs(card)).toHaveLength(0);
});

test('a version the maker sent is offered on the piece\'s own screen, and only a press puts it on', async ({ page }) => {
  const { card, artwork } = await piece(page, { sent: 2 });
  const put = page.getByTestId('owner-put');
  await expect(put).toContainText('The maker sent something new.');
  expect(configs(card)).toHaveLength(0);
  await put.getByRole('button', { name: 'Put on Lotus' }).click();
  await settled(page);
  expect(configs(card)).toHaveLength(1);
  expect(artwork.installedRevision).toBe(2);
});
