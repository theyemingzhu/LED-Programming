// A piece that went dark (docs/dark-piece.md): the owner's path in the player,
// the plate's way in with no account, and the report on the Artworks list.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 120000 });

const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const PLATE = 'AR-AUUXBZ9X';
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');

async function owner(page: Page, { online = true, state = {} as Record<string, unknown>, plugNote = null as string | null } = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const project = fixture.seed('Austin piece');
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, publishedRevision: 1, installedRevision: 1, registryCode: PLATE, plugNote });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const looks = ['ember', 'drift', 'ocean'].map(id => ({ id, label: id }));
  const { card } = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: looks, currentIndex: 0, currentId: 'ember', ...state } as any, { cardId: CARD_ID });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  if (!online) await card.goOffline();
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-remote')).toBeVisible();
  return { fixture, card, help: page.getByTestId('dark-help') };
}

const step = (help: any, name: string) => expect(help).toHaveAttribute('data-step', name, { timeout: 45000 });
async function shot(page: Page, name: string) {
  const room = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  expect(room.s).toBeLessThanOrEqual(room.c);
  await page.screenshot({ path: test.info().outputPath(`dark-${name}.png`) });
}

test('dark and silent: restart it, wait, tell the maker with a photo, then it comes back on', async ({ page }) => {
  const { fixture, card, help } = await owner(page, { online: false, plugNote: 'Low on the right' });
  await step(help, 'lit');
  await shot(page, '1-lit');
  await help.getByTestId('dark-dark').click();
  await step(help, 'cords');
  await expect(help).toContainText('Its plug is low on the right.');
  await expect(help.getByTestId('dark-count')).toHaveText('Try 1 of 3');
  await expect(help.locator('[data-picture=cords]')).toBeVisible();
  await shot(page, '1b-cords');
  await help.getByTestId('dark-cords-still').click();
  await expect(help).toContainText('Unplug it. Count to ten.');
  await shot(page, '2-restart');
  await help.getByTestId('dark-plugged').click();
  await step(help, 'waking');
  await shot(page, '3-waking');
  await help.getByTestId('dark-still').click();
  await step(help, 'socket');
  await expect(help.getByTestId('dark-count')).toHaveText('Try 3 of 3');
  await shot(page, '3b-socket');
  await help.getByTestId('dark-moved').click();
  await step(help, 'waking');
  await help.getByTestId('dark-still').click();
  await step(help, 'tell');
  // Nothing has been sent before the press.
  expect(fixture.darkReports).toHaveLength(0);
  await help.getByTestId('dark-photo-input').setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await expect(help.getByAltText('Your photo')).toBeVisible();
  await help.getByTestId('dark-note').fill('It flickered first, then went out');
  await expect(help.getByTestId('dark-with')).toContainText('Dark after restarting its power and trying another socket. Not answering this phone.');
  await shot(page, '5-tell');
  await help.getByTestId('dark-send').click();
  await step(help, 'sent');
  expect(fixture.darkReports[0]).toMatchObject({ saw: 'dark', answered: false, restarted: true, note: 'It flickered first, then went out\nTried another socket.', hasPhoto: true });
  await expect(help).toContainText('Leave Lotus unplugged until you hear back.');
  await shot(page, '6-sent');
  // Opening the piece again shows where it stands, not the first question.
  fixture.darkReports[0].seenAt = '2026-12-22T11:00:00.000Z';
  await help.getByTestId('dark-done').click();
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await step(help, 'sent');
  await expect(help.locator('[data-done=yes]')).toHaveCount(2);
  await card.goOnline();
  await help.getByTestId('dark-came-back').click();
  await step(help, 'back');
  await shot(page, '4-back');
  expect(fixture.darkReports[0].resolvedAt).toBeTruthy();
  await help.getByTestId('dark-choose').click();
  await expect(page.getByTestId('piece-look-ember')).toBeVisible({ timeout: 45000 });
});

test('dark because someone turned the lights off: one press turns them on', async ({ page }) => {
  const { card, help } = await owner(page, { state: { currentId: 'blackout', beforeBlackout: { currentIndex: 0, currentId: 'ember' } } });
  await step(help, 'off');
  await shot(page, '7-off');
  await help.getByTestId('dark-turn-on').click();
  await step(help, 'back');
  expect(card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST').map((request: any) => request.body)).toEqual([{ blackout: false }]);
});

test('a card that keeps losing power warns the owner, and Not now is remembered', async ({ page }) => {
  const { help } = await owner(page, { state: { lastCrash: { reason: 'brownout' }, crashLog: { total: 3, records: [{ reason: 'brownout' }, { reason: 'brownout' }] } } });
  await step(help, 'weak');
  await shot(page, '8-weak');
  await help.getByTestId('dark-not-now').click();
  await expect(page.getByTestId('piece-look-ember')).toBeVisible();
  // Coming back to the piece reads the card again, and stays quiet.
  await page.goto('/#screen=pieces');
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-is-dark')).toBeVisible({ timeout: 45000 });
  await expect(help).toHaveCount(0);
});

test('an answering piece that is dark can still be reported, saying it answers', async ({ page }) => {
  const { fixture, help } = await owner(page);
  await page.getByTestId('piece-is-dark').click();
  await step(help, 'cords');
  await expect(help.getByTestId('dark-count')).toHaveText('Try 1 of 2');
  await help.getByTestId('dark-hot').click();
  await help.getByTestId('dark-send').click();
  await step(help, 'sent');
  expect(fixture.darkReports[0]).toMatchObject({ saw: 'dark', answered: true, restarted: false });
});

test('an answering piece has power, so another socket is not asked for', async ({ page }) => {
  const { help } = await owner(page);
  await page.getByTestId('piece-is-dark').click();
  await help.getByTestId('dark-cords-still').click();
  await help.getByTestId('dark-plugged').click();
  await help.getByTestId('dark-still').click();
  await step(help, 'tell');
});

test('the plate opens the path with no account and asks for an email', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = new LibraryFixture(null);
  await fixture.install(page);
  const sent: any[] = [];
  await page.route('**/api/help', async route => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ report: { createdAt: '2026-12-22T10:40:00.000Z' } }) });
  });
  await page.goto(`/#screen=help&plate=${PLATE}&name=Lotus`, { waitUntil: 'domcontentloaded' });
  const help = page.getByTestId('dark-help');
  await step(help, 'cords');
  await shot(page, '10-plate');
  await help.getByTestId('dark-cords-still').click();
  await help.getByTestId('dark-plugged').click();
  await help.getByTestId('dark-still').click();
  await help.getByTestId('dark-no-socket').click();
  await help.getByTestId('dark-email').fill('visitor@example.test');
  await help.getByTestId('dark-send').click();
  await step(help, 'sent');
  expect(sent).toEqual([{ plate: PLATE, saw: 'dark', answered: null, restarted: true, email: 'visitor@example.test' }]);
});

for (const width of [1340, 390]) test(`Artworks: a late report leaves both All together buttons in place at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const fixture = new LibraryFixture('owner');
  for (const [index, name] of ['Art Studio', 'Gallery'].entries()) {
    const place = fixture.seedPlace(name);
    for (const [position, piece] of ['Lotus', 'Fern'].entries()) {
      const project = fixture.seed(name + ' ' + piece);
      const cardId = 'lw-0123456789' + index + position;
      const artwork = fixture.seedArtwork({ name: piece, placeId: place.id, projectId: project.id, cardId, position });
      if (!index && !position) fixture.addDarkReport({ artworkId: artwork.id, name: piece, placeName: name, answered: false, note: 'It flickered first' });
    }
  }
  await fixture.install(page);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const writes: string[] = [];
  await page.route('**/api/library/reports**', async route => {
    if (route.request().method() === 'GET') await waiting;
    else writes.push(route.request().method());
    await route.fallback();
  });
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  const list = page.getByTestId('artworks-list');
  const actions = list.getByRole('button', { name: 'All together', exact: true });
  const positions = () => actions.evaluateAll(buttons => buttons.map(button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
  }));
  await expect(actions).toHaveCount(2, { timeout: 45_000 });
  await actions.first().scrollIntoViewIfNeeded();
  const before = await positions();
  await expect(list.getByTestId('dark-report')).toHaveCount(0);
  release();
  await expect(list.getByTestId('dark-report')).toContainText('It flickered first');
  const after = await positions();
  await info.attach('place controls', { body: JSON.stringify({ before, after }), contentType: 'application/json' });
  await shot(page, `late-${width}`);
  expect(after).toEqual(before);
  await page.mouse.click(before[0].x, before[0].y);
  const panel = page.getByTestId('place-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Art Studio');
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await list.getByTestId('dark-reports-open').click();
  await expect(list.getByTestId('dark-report')).toBeInViewport();
  await expect(list.getByTestId('dark-report')).toHaveAttribute('data-seen', 'no');
  expect(writes).toEqual([]);
});

test('Artworks: the email link marks the report seen, and the plug is saved', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Austin piece');
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id });
  fixture.seedArtwork({ name: 'Fern', placeId: place.id, projectId: project.id, position: 1 });
  const report = fixture.addDarkReport({ artworkId: artwork.id, name: 'Lotus', placeName: 'Austin', answered: false, restarted: true, note: 'It flickered first', email: 'client@example.test' });
  await fixture.install(page);
  await page.goto(`/#screen=card&home=artworks&report=${report.id}&seen=1`, { waitUntil: 'domcontentloaded' });
  const card = page.getByTestId('dark-report');
  await expect(card).toContainText('Lotus is dark', { timeout: 45000 });
  await expect(card).toContainText('Most likely no power is reaching it.');
  await expect(card).toContainText('They restarted its power. The card is not answering.');
  await expect(card).toHaveAttribute('data-seen', 'yes');
  expect(await card.getByTestId('dark-report-write').getAttribute('href')).toMatch(/^mailto:client@example\.test\?/);
  await expect(page.getByTestId('artwork-told')).toHaveCount(1);
  await shot(page, '13-artworks');
  await page.getByTestId('artworks-list').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Lotus' }).click();
  await page.getByTestId('artwork-plug').fill('Low on the right');
  await shot(page, '13b-plug');
  await page.getByRole('form', { name: 'Edit Lotus' }).getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => fixture.artworks.get(artwork.id)!.plugNote).toBe('Low on the right');
  await card.getByTestId('dark-report-back').click();
  await expect(card).toHaveCount(0);
});
