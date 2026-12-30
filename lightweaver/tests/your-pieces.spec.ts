// The home of someone who lives with a piece: "Your pieces" instead of the maker's Studio.
// Contract: docs/remote-artworks.md, section "Your pieces".
import { test, expect } from './studioTest';
import { type Page } from '@playwright/test';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { openCardHome, REMEMBER_CARD } from './harness/cardHomeSetup';
import { MATRIX_PROJECT_ID, cardState } from './harness/cardStates';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { createDefaultProject } from '../src/lib/projectModel.js';

test.use({ deviceScaleFactor: 2 });

const MAKER_WORDS = /keeper|grant|publish|customer|account role/i;

async function customerWithTwoPlaces(email = 'client@example.test') {
  const fixture = new LibraryFixture('customer', email);
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  const berlin = fixture.seedPlace('Berlin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, publishedRevision: 1, installedRevision: 1 });
  fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1 });
  fixture.seedArtwork({ name: 'Moss', placeId: berlin.id, projectId: project.id, position: 0, publishedRevision: 1 });
  fixture.grantArtworks(email.split('@')[0], { placeId: austin.id });
  fixture.grantArtworks(email.split('@')[0], { placeId: berlin.id });
  return fixture;
}

test('a customer sees Your pieces grouped by place, and none of the maker navigation', async ({ page }) => {
  const fixture = await customerWithTwoPlaces();
  await fixture.install(page);
  // Any maker address lands on the list.
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const home = page.getByTestId('your-pieces');
  await expect(home).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=pieces/);
  await expect(home.getByTestId('your-pieces-place')).toHaveCount(2);
  await expect(home.getByRole('heading', { name: 'Austin' })).toBeVisible();
  await expect(home.getByRole('heading', { name: 'Berlin' })).toBeVisible();
  await expect(home.getByTestId('your-pieces-row')).toHaveCount(3);
  await expect(home.getByTestId('your-pieces-row').first()).toContainText('Lotus');
  await expect(home.getByTestId('your-pieces-row').first()).toContainText('Version 1, 10 Dec 2026');
  await expect(home.getByTestId('your-pieces-row').nth(1)).toContainText('Nothing sent yet');

  // None of the maker's controls.
  const rail = page.locator('aside.rail');
  for (const name of ['Layout', 'Patterns', 'Play', 'Card']) await expect(rail.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Workshop/ })).toHaveCount(0);
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Preferences' })).toHaveCount(0);
  await expect(page.getByText('Manage accounts')).toHaveCount(0);
  for (const target of ['#screen=layout&mode=draw', '#screen=patterns', '#screen=play', '#screen=settings', '#screen=flash']) {
    await page.evaluate(hash => { window.location.hash = hash; }, target);
    await expect.poll(() => page.evaluate(() => window.location.hash), { timeout: 10000 }).toMatch(/screen=pieces/);
  }
  await expect(page.locator('body')).not.toContainText(MAKER_WORDS);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });
});

test('All together sits beside a place with two or more pieces that have a card, and opens the place panel', async ({ page }) => {
  const email = 'client@example.test';
  const fixture = new LibraryFixture('customer', email);
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  const berlin = fixture.seedPlace('Berlin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, cardId: 'lw-0123456789ab', publishedRevision: 1 });
  fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1, cardId: 'lw-0123456789ac', publishedRevision: 1 });
  fixture.seedArtwork({ name: 'Moss', placeId: berlin.id, projectId: project.id, position: 0, cardId: 'lw-0123456789ad', publishedRevision: 1 });
  fixture.grantArtworks('client', { placeId: austin.id });
  fixture.grantArtworks('client', { placeId: berlin.id });
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const home = page.getByTestId('your-pieces');
  await expect(home.getByTestId('your-pieces-place')).toHaveCount(2);
  // Only the place with two pieces that have a card offers it.
  await expect(home.getByRole('button', { name: 'All together' })).toHaveCount(1);
  await expect(home.getByTestId('your-pieces-place').first().getByRole('button', { name: 'All together' })).toBeVisible();
  await expect(home.getByTestId('your-pieces-place').nth(1).getByRole('button', { name: 'All together' })).toHaveCount(0);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });
  await home.getByRole('button', { name: 'All together' }).click();
  await expect(page.getByTestId('place-panel')).toBeVisible();
  await expect(page.getByTestId('place-panel')).toContainText('Austin');
  // The list stays the only screen: no maker navigation appeared.
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=pieces/);
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
});

test('one piece still shows the list, and a place heading is left out when there is only one place', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'solo@example.test');
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, publishedRevision: 1 });
  fixture.grantArtworks('solo', { placeId: austin.id });
  await fixture.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const home = page.getByTestId('your-pieces');
  await expect(home.getByTestId('your-pieces-row')).toHaveCount(1);
  await expect(home.getByRole('heading', { name: 'Austin' })).toHaveCount(0);
  await expect(page.getByTestId('your-pieces')).toBeVisible();
});

test('a customer opens a piece and comes back to Your pieces', async ({ page }) => {
  const fixture = await customerWithTwoPlaces();
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });

  await page.getByTestId('your-pieces-row').first().getByRole('button', { name: 'Open Lotus' }).click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=(piece|card)(&|$)/);
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
  const rail = page.locator('aside.rail');
  await expect(rail.getByRole('button', { name: 'Layout' })).toHaveCount(0);
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);

  await rail.getByRole('button', { name: 'Your pieces' }).click();
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=pieces/);
  // And a piece that nothing has been sent to says so, in one sentence.
  await page.getByTestId('your-pieces-row').nth(1).getByRole('button', { name: 'Open Tree' }).click();
  await expect(page.getByRole('alert')).toHaveText('Nothing has been sent to this artwork yet.');
});

test('a customer with no pieces yet sees one sentence, their email and a way to sign out', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'bare@example.test');
  await fixture.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const home = page.getByTestId('your-pieces');
  await expect(home.getByTestId('your-pieces-empty')).toHaveText('Your piece will appear here once it is linked to your account.');
  await expect(home).toContainText('bare@example.test');
  await expect(home.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(MAKER_WORDS);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });
  await home.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
});

test('an owner still sees the normal Studio, with no Your pieces', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const project = fixture.seed('Shared piece');
  fixture.seedArtwork({ name: 'Lotus', placeId: fixture.seedPlace('Austin').id, projectId: project.id, publishedRevision: 1 });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('topbar-brand')).toBeVisible();
  // The owner's Studio switches its three pages from the top bar.
  const pages = page.getByTestId('room-switch');
  for (const name of ['Card', 'Layout', 'Patterns']) await expect(pages.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=layout/);
});

const PLATE = 'AR-ABCD2345';

async function piecesWithLoopLinks({ lotusCard = true } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, ...(lotusCard ? { cardId: 'lw-0123456789ab', cardHostname: 'lw-0123.local' } : {}), registryCode: PLATE, publishedRevision: 1 });
  const tree = fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1, publishedRevision: 1 });
  fixture.grantArtworks('client', { placeId: austin.id });
  return { fixture, tree };
}

test('a row with a known card address offers the player, a plated row offers its public record, and neither carries a token', async ({ page }) => {
  const { fixture } = await piecesWithLoopLinks();
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const rows = page.getByTestId('your-pieces-row');
  await expect(rows).toHaveCount(2);
  const lotus = rows.first();
  const player = lotus.getByTestId('your-pieces-player');
  await expect(player).toHaveText('Open player');
  const href = (await player.getAttribute('href')) || '';
  expect(href).toMatch(/^https:\/\/light\.mandalacodes\.com\/#/);
  const fragment = new URLSearchParams(new URL(href).hash.slice(1));
  expect(fragment.get('host')).toBe('lw-0123.local');
  expect(fragment.get('cardId')).toBe('lw-0123456789ab');
  expect(fragment.has('link')).toBe(false);
  const record = lotus.getByTestId('your-pieces-record');
  await expect(record).toHaveAttribute('href', `https://adrianrasmussen.com/qr/${PLATE}`);
  await expect(record).toHaveAttribute('target', '_blank');
  await expect(record).toHaveAttribute('rel', /noopener/);
  // The row with neither a card address nor a plate has neither link.
  await expect(rows.nth(1).getByTestId('your-pieces-player')).toHaveCount(0);
  await expect(rows.nth(1).getByTestId('your-pieces-record')).toHaveCount(0);
});

test('the hash names a piece or a plate and that row is marked; an unknown one leaves a plain list', async ({ page }) => {
  // A named piece with a card opens at once (below); one with no card has nothing to turn on, so the list marks it.
  const { fixture, tree } = await piecesWithLoopLinks({ lotusCard: false });
  await fixture.install(page);
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });
  const rows = page.getByTestId('your-pieces-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(rows.first()).toHaveAttribute('data-named', 'true');
  await expect(rows.nth(1)).not.toHaveAttribute('aria-current', 'true');

  // The same screen, the same list, now naming the other row by id.
  await page.evaluate(id => { window.location.hash = `#screen=pieces&piece=${id}`; }, tree.id);
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(rows.first()).not.toHaveAttribute('aria-current', 'true');

  // Unknown piece, malformed plate: a plain list, no error, no hint. (A well-formed plate that
  // is not on this account has its own card, tested below.)
  for (const hash of ['#screen=pieces&piece=nope', '#screen=pieces&plate=junk']) {
    await page.evaluate(next => { window.location.hash = next; }, hash);
    await expect(rows).toHaveCount(2);
    await expect(page.locator('[data-named="true"]')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/plate|AR-ZZZZ2222/i);
  }
});

for (const [width, height] of [[393, 852], [375, 667]] as const) {
  test(`phone ${width}x${height}: a whole row is the button, at least 56px tall, and opens that piece`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const fixture = await customerWithTwoPlaces();
    await fixture.install(page);
    await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
    const rows = page.getByTestId('your-pieces-row');
    await expect(rows).toHaveCount(3);
    for (let index = 0; index < 3; index += 1) {
      const box = await rows.nth(index).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(56);
    }
    const lotus = rows.first().getByRole('button', { name: 'Open Lotus' });
    expect(await lotus.getAttribute('data-testid')).toMatch(/^your-pieces-open-.+/);
    const id = (await lotus.getAttribute('data-testid'))!.replace('your-pieces-open-', '');
    // The whole row answers a tap, not only a small button at its end.
    const box = (await lotus.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(width - 64);
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=(piece|card)(&|$)/);
    expect(await page.evaluate(() => window.location.hash)).not.toMatch(/screen=pieces/);
    await expect(page.getByTestId('your-pieces')).toHaveCount(0);
    expect(id.length).toBeGreaterThan(0);
  });
}

// ---- The owner's guide ----
// A welcome card, a menu of drawn tiles, pointers on the real controls, and a drawn Wi-Fi walk.
// Contract: src/lib/ownerGuide.js (words), components/pieces/OwnerGuide.jsx (cards),
// components/pieces/GuidePointer.jsx and lib/guidePointer.js (pointers).

const GUIDE_CARD_ID = 'lw-0123456789a1';
const GUIDE_HOST = 'lw-0123456789a1.local';
const GUIDE_LOOKS = ['ember', 'drift', 'ocean', 'aurora', 'tide', 'moss'];
const WIFI_HEADLINES = ['Wait a minute.', 'Join Lightweaver-89A1.', 'Its page opens.', 'Choose your Wi-Fi.', 'Press Save and join Wi-Fi.'];

// A customer whose first piece with a card is Lotus, a practice card behind it, and the guide unseen.
// `pieces`: 'one' (Lotus), 'two' (Lotus and Tree in one place, both with a card) or 'bare' (a piece with no card).
async function guideCustomer(page: Page, { pieces = 'one', unseen = true, remembered = false }: { pieces?: 'one' | 'two' | 'bare'; unseen?: boolean; remembered?: boolean } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  fixture.markOwnerGuideSeen = !unseen;
  const project = fixture.seed('Austin piece');
  const place = fixture.seedPlace('Austin');
  if (pieces === 'bare') {
    fixture.seedArtwork({ name: 'Tree', placeId: place.id, projectId: project.id, position: 0, publishedRevision: 1 });
  } else {
    fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, position: 0, cardId: GUIDE_CARD_ID, publishedRevision: 1, installedRevision: 1 });
    if (pieces === 'two') fixture.seedArtwork({ name: 'Tree', placeId: place.id, projectId: project.id, position: 1, cardId: 'lw-0123456789a2', publishedRevision: 1 });
  }
  fixture.grantArtworks('client', { placeId: place.id });
  fixture.seedAccountCard({ cardId: GUIDE_CARD_ID, name: 'Lotus', hostname: GUIDE_HOST, address: '192.168.1.20' });
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true,
    patterns: GUIDE_LOOKS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })), currentIndex: 0, currentId: GUIDE_LOOKS[0],
  } as any;
  const { card } = createPracticeCard(spec, { cardId: GUIDE_CARD_ID });
  await fixture.install(page);
  await card.install(page, [GUIDE_HOST, '192.168.1.20', 'lightweaver.local']);
  // A browser that has met this card before connects to it by itself, as a customer's phone on the piece's Wi-Fi does.
  if (remembered) await page.addInitScript(REMEMBER_CARD, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  return { fixture, card };
}

const GUIDE_TILES = ['Play with the light', 'Add new looks', 'Make your own', 'Make a playlist', 'New Wi-Fi', 'Changes and updates', 'It’s dark', 'Part of it is dark', 'My phone can’t find it', 'Put it back as it arrived'];
const pointerStep = (page: Page) => page.evaluate(() => window.sessionStorage.getItem('lightweaver.guidePointer.v1') || '');
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function ringAround(page: Page, testId: string) {
  // The guide scrolls smoothly. Reading two locators in separate browser
  // calls can compare different frames, even when the ring is in place.
  const { ring, control, bubble } = await page.getByTestId(testId).evaluate(async target => {
    const read = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    let previous = '';
    let still = 0;
    for (let frame = 0; frame < 120; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const boxes = {
        ring: read(document.querySelector('[data-testid="guide-pointer-ring"]')!),
        control: read(target),
        bubble: read(document.querySelector('[data-testid="guide-pointer-bubble"]')!),
      };
      const key = JSON.stringify(boxes);
      still = previous === key ? still + 1 : 0;
      if (still >= 2) return boxes;
      previous = key;
    }
    throw new Error('The guide and its target did not settle within 120 frames');
  });
  // The ring is the control with a little room, never smaller than the part that is in view.
  expect(ring.x).toBeLessThanOrEqual(control.x + 1);
  expect(ring.y).toBeLessThanOrEqual(Math.max(control.y, 0) + 1);
  expect(ring.x + ring.width).toBeGreaterThanOrEqual(control.x + control.width - 1);
  return { ring, control, bubble };
}

test('the welcome card shows once, at the top of the list: a drawing, two short lines, one button named for the first piece, and a quiet Not now', async ({ page }) => {
  await guideCustomer(page, { pieces: 'two' });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toBeVisible();
  await expect(guide).toHaveAttribute('data-guide-view', 'welcome');
  // It sits in the page, above the list, and covers nothing: the rows stay reachable.
  expect(await guide.evaluate(element => element.closest('[role="dialog"]'))).toBeNull();
  const guideBox = (await guide.boundingBox())!;
  const firstRow = (await page.getByTestId('your-pieces-row').first().boundingBox())!;
  expect(guideBox.y + guideBox.height).toBeLessThanOrEqual(firstRow.y + 1);
  await expect(guide.getByRole('heading', { name: 'Your pieces are here.' })).toBeVisible();
  await expect(guide).toContainText('Open one and play with its light.');
  await expect(guide.getByRole('img', { name: /Three pieces on a wall/ })).toBeVisible();
  await expect(guide.getByRole('button')).toHaveText(['Open Lotus', 'Not now']);
  // No lists, no tabs, no paragraphs of steps.
  await expect(guide.getByRole('tab')).toHaveCount(0);
  await expect(guide.getByRole('listitem')).toHaveCount(0);
  expect((await guide.innerText()).trim().split(/\s+/).length).toBeLessThanOrEqual(16);
  await expect(guide).not.toContainText('—');

  await guide.getByRole('button', { name: 'Not now' }).click();
  await expect(guide).toHaveCount(0);
  // Once per account per browser: not after a reload, and not on coming back to the list.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(2);
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  // The browser holds one key, a hash of the account name, never the email.
  const stored = await page.evaluate(() => Object.fromEntries(Object.entries(window.localStorage).filter(([key]) => key.startsWith('lightweaver.ownerGuideSeen'))));
  expect(Object.keys(stored)).toHaveLength(1);
  expect(Object.keys(stored)[0]).toMatch(/^lightweaver\.ownerGuideSeen\.v1:[a-z0-9]+$/);
  expect(JSON.stringify(stored)).not.toMatch(/client|example|@/);
  expect(await pointerStep(page)).toBe('');
});

test('Escape closes the welcome card as seen, and a piece with no card turns its button into Got it', async ({ page }) => {
  await guideCustomer(page, { pieces: 'bare' });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide.getByRole('button')).toHaveText(['Got it', 'Not now']);
  await guide.getByRole('button', { name: 'Got it' }).click();
  await expect(guide).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=pieces/);
  expect(await pointerStep(page)).toBe('');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(1);
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
});

test('Play with the light lands on the piece with a pointer on the looks, then on brightness once a look is pressed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await guideCustomer(page, { unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-look').click();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=piece(&|$)/);

  const pointer = page.getByTestId('guide-pointer');
  await expect(pointer).toHaveAttribute('data-step', 'look', { timeout: 30000 });
  await expect(pointer).toHaveAttribute('data-ready', 'yes');
  await expect(page.getByTestId('guide-pointer-bubble')).toContainText('Tap a look.');
  const { ring, control, bubble } = await ringAround(page, 'piece-look-grid');
  // The bubble is beside the grid, never over it, and inside the screen.
  expect(bubble.x).toBeGreaterThanOrEqual(0);
  expect(bubble.x + bubble.width).toBeLessThanOrEqual(390);
  expect(bubble.y + bubble.height <= control.y + 1 || bubble.y >= control.y + control.height - 1).toBe(true);
  expect(ring.width).toBeLessThanOrEqual(390);
  expect(await noSideways(page)).toBe(true);
  // The ring never takes a press: the look under it still answers.
  expect(await page.getByTestId('guide-pointer-ring').evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none');
  await expect(page.getByTestId('guide-pointer').locator('*:focus')).toHaveCount(0);

  await page.getByTestId('piece-look-drift').click();
  await expect(page.getByTestId('piece-look-drift')).toHaveAttribute('aria-pressed', 'true');
  await expect(pointer).toHaveAttribute('data-step', 'brightness');
  await expect(page.getByTestId('guide-pointer-bubble')).toContainText('Slide to dim or brighten.');
  await ringAround(page, 'piece-brightness');
  expect(await pointerStep(page)).toBe('brightness');

  await page.getByTestId('piece-brightness').fill('40');
  await expect(pointer).toHaveCount(0);
  expect(await pointerStep(page)).toBe('');
});

test('Got it ends a pointer, and leaving the screen ends it too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await guideCustomer(page, { unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-look').click();
  await expect(page.getByTestId('guide-pointer')).toHaveAttribute('data-step', 'look', { timeout: 30000 });
  // The bubble can be reached with the keyboard, and nothing else in it holds focus.
  await page.getByTestId('guide-pointer-bubble').getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
  expect(await pointerStep(page)).toBe('');

  // Leaving: begin again from the menu, then go back to the list before using anything.
  await page.getByRole('link', { name: 'Back to your pieces' }).click();
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-look').click();
  await expect(page.getByTestId('guide-pointer')).toHaveAttribute('data-step', 'look', { timeout: 30000 });
  await page.getByRole('link', { name: 'Back to your pieces' }).click();
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await expect.poll(() => pointerStep(page)).toBe('');
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
});

test('the Guide button opens a menu in three parts: enjoy, set up, fix', async ({ page }) => {
  await guideCustomer(page, { pieces: 'one', unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await page.getByTestId('your-pieces-guide').click();
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toHaveAttribute('data-guide-view', 'menu');
  await expect(guide.getByRole('heading', { name: 'Guide' })).toBeVisible();
  const tiles = guide.getByTestId('owner-guide-tiles').getByRole('button');
  await expect(tiles).toHaveText(GUIDE_TILES);
  await expect(guide.getByRole('tab')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(guide).toHaveCount(0);
});

test('a place with two pieces that have a card adds the All together tile', async ({ page }) => {
  await guideCustomer(page, { pieces: 'two', unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-guide').click();
  const tiles = page.getByTestId('owner-guide-tiles').getByRole('button');
  await expect(tiles).toHaveText([...GUIDE_TILES.slice(0, 4), 'All together', ...GUIDE_TILES.slice(4)]);
});

test('the All together tile closes the menu and points at the All together button, then at the looks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await guideCustomer(page, { pieces: 'two', unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-together').click();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  const pointer = page.getByTestId('guide-pointer');
  await expect(pointer).toHaveAttribute('data-step', 'together');
  await expect(pointer).toHaveAttribute('data-ready', 'yes');
  await expect(page.getByTestId('guide-pointer-bubble')).toContainText('Tap All together.');
  await ringAround(page, 'your-pieces-together');
  expect(await noSideways(page)).toBe(true);

  await page.getByRole('button', { name: 'All together' }).click();
  await expect(page.getByTestId('place-panel')).toBeVisible();
  await expect(pointer).toHaveAttribute('data-step', 'together-look');
  await expect(page.getByTestId('guide-pointer-bubble')).toContainText('Pick a look for every piece.', { timeout: 30000 });
  await expect(pointer).toHaveAttribute('data-ready', 'yes', { timeout: 30000 });
  await ringAround(page, 'wall-looks');
  // The bubble sits inside the panel, so its Got it can be reached while the rest of the page is inert.
  await page.getByTestId('guide-pointer-bubble').getByRole('button', { name: 'Got it' }).click();
  await expect(pointer).toHaveCount(0);
  expect(await pointerStep(page)).toBe('');
});

test('Changes and updates opens the piece on its Card page with a pointer on Check for a new version', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await guideCustomer(page, { unseen: false, remembered: true });
  // The way the other customer-at-the-card specs reach a connected card: load on the card screen, which a customer lands back from on Your pieces.
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-updates').click();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card&section=overview/);
  await expect(page.getByTestId('customer-piece-home')).toBeVisible();
  const pointer = page.getByTestId('guide-pointer');
  await expect(pointer).toHaveAttribute('data-step', 'check');
  await expect(pointer).toHaveAttribute('data-ready', 'yes', { timeout: 60000 });
  await expect(page.getByTestId('guide-pointer-bubble')).toContainText('Tap to see if anything was sent.');
  await ringAround(page, 'card-check-version-button');
  expect(await noSideways(page)).toBe(true);
  await page.getByTestId('card-check-version-button').click();
  await expect(pointer).toHaveCount(0);
  expect(await pointerStep(page)).toBe('');
  // The real screen says what is ready; the guide adds no words of its own.
  await expect(page.getByTestId('card-check-version-result')).toBeVisible({ timeout: 30000 });
});

test('on an iPhone, iPad or Safari the piece page sends with one button and shows no pointer, and Changes and updates says to use a computer', async ({ page }) => {
  await page.addInitScript(() => { (window as any).__lwProbingBlocked = true; });
  await page.setViewportSize({ width: 390, height: 844 });
  const { card } = await guideCustomer(page);
  // The only piece opens by itself on a first visit.
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('piece-on-wifi').click({ timeout: 15000 });
  await expect(page.getByTestId('owner-away-send')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
  await expect.poll(() => pointerStep(page)).toBe('');

  await page.getByRole('link', { name: 'Back to your pieces' }).click();
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-updates').click();
  const guide = page.getByRole('dialog');
  await expect(guide).toHaveAttribute('data-guide-view', 'computer');
  await expect(guide.getByRole('img', { name: 'A laptop on Wi-Fi' })).toBeVisible();
  await expect(guide.getByRole('heading', { name: 'Use a computer for this.' })).toBeVisible();
  await expect(guide).toContainText('Chrome or Edge, on the same Wi-Fi as your piece.');
  expect(await noSideways(page)).toBe(true);
  await guide.getByRole('button', { name: 'Got it' }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
  expect(await pointerStep(page)).toBe('');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=pieces/);
});

test('the Wi-Fi walk is five drawn cards, moved with Next, Back, the arrow keys and the dots, and the last finds the piece', async ({ page }) => {
  await guideCustomer(page, { unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-wifi').click();
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toHaveAttribute('data-guide-view', 'wifi');
  const card = guide.getByTestId('owner-guide-card');
  const next = guide.getByTestId('owner-guide-next');
  const back = guide.getByTestId('owner-guide-back');
  await expect(guide.getByTestId('owner-guide-dot-5')).toBeVisible();
  await expect(guide.getByRole('button', { name: /^Step \d of 5$/ })).toHaveCount(5);
  await expect(back).toBeDisabled();
  for (const [index, headline] of WIFI_HEADLINES.entries()) {
    await expect(card).toHaveCount(1);
    await expect(card).toHaveCSS('animation-name', 'none');
    await expect(guide.getByRole('heading', { name: headline })).toBeVisible();
    await expect(guide.getByRole('img')).toHaveCount(1);
    await expect(guide.getByTestId(`owner-guide-dot-${index + 1}`)).toHaveAttribute('aria-current', 'step');
    if (index < 4) { await expect(next).toHaveText('Next'); await next.click(); }
  }
  await expect(next).toHaveText('Find Lotus');
  await expect(guide).toContainText('Then join your home Wi-Fi again.');
  await back.click();
  await expect(guide.getByRole('heading', { name: WIFI_HEADLINES[3] })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(guide.getByRole('heading', { name: WIFI_HEADLINES[2] })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(guide.getByRole('heading', { name: WIFI_HEADLINES[3] })).toBeVisible();
  await guide.getByTestId('owner-guide-dot-1').click();
  await expect(guide.getByRole('heading', { name: WIFI_HEADLINES[0] })).toBeVisible();
  await expect(guide.getByRole('img', { name: /looking for its Wi-Fi/ })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(guide.getByRole('heading', { name: WIFI_HEADLINES[0] })).toBeVisible();
  await guide.getByTestId('owner-guide-dot-5').click();
  await next.click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByTestId('piece-remote')).toBeVisible();
  expect(await pointerStep(page)).toBe('');
});

test('each card of the Wi-Fi walk names the drawing it shows', async ({ page }) => {
  await guideCustomer(page, { unseen: false });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces-guide').click();
  await page.getByTestId('owner-guide-tile-wifi').click();
  const guide = page.getByTestId('owner-guide');
  const names = [/looking for its Wi-Fi/, /Lightweaver-89A1/, /Change network button/, /password/, /full Wi-Fi/];
  for (const [index, name] of names.entries()) {
    await expect(guide.getByRole('img', { name })).toBeVisible();
    if (index < 4) await guide.getByTestId('owner-guide-next').click();
  }
});

test('phone 390 px: every guide card fits without sideways scrolling, with its one button in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await guideCustomer(page, { pieces: 'two' });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  const fits = async () => {
    const box = (await guide.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    expect(await guide.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await noSideways(page)).toBe(true);
  };
  await expect(guide).toHaveAttribute('data-guide-view', 'welcome');
  await fits();
  await expect(guide.getByTestId('owner-guide-primary')).toBeInViewport();
  await guide.getByRole('button', { name: 'Not now' }).click();
  await page.getByTestId('your-pieces-guide').click();
  await expect(guide).toHaveAttribute('data-guide-view', 'menu');
  await fits();
  for (const tile of await guide.getByTestId('owner-guide-tiles').getByRole('button').all()) {
    const box = (await tile.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await guide.getByTestId('owner-guide-tile-wifi').click();
  // Two pieces: the guide asks which one first.
  await expect(guide).toHaveAttribute('data-guide-view', 'which');
  await fits();
  await guide.getByTestId('owner-guide-which').getByRole('button', { name: /Lotus/ }).click();
  for (let index = 0; index < 5; index += 1) {
    await fits();
    await expect(guide.getByTestId('owner-guide-next')).toBeInViewport();
    if (index < 4) await guide.getByTestId('owner-guide-next').click();
  }
});

test('a customer with no pieces yet is not shown the welcome card, but can open the menu', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'bare@example.test');
  fixture.markOwnerGuideSeen = false;
  await fixture.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-empty')).toBeVisible();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await page.getByTestId('your-pieces-guide').click();
  await expect(page.getByTestId('owner-guide-tiles').getByRole('button')).toHaveText(['New Wi-Fi']);
});

test('another account having seen the guide does not hide it from this one, and All together works after it closes', async ({ page }) => {
  const email = 'client@example.test';
  const fixture = new LibraryFixture('customer', email);
  fixture.markOwnerGuideSeen = false;
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, cardId: 'lw-0123456789ab', publishedRevision: 1 });
  fixture.seedArtwork({ name: 'Tree', placeId: austin.id, projectId: project.id, position: 1, cardId: 'lw-0123456789ac', publishedRevision: 1 });
  fixture.grantArtworks('client', { placeId: austin.id });
  // A different account on the same browser has already seen it.
  await page.addInitScript(() => { window.localStorage.setItem('lightweaver.ownerGuideSeen.v1:someoneelse', '1'); });
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  // This account has not seen it, whoever else did.
  await expect(page.getByTestId('owner-guide')).toBeVisible();
  await page.getByTestId('owner-guide').getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'All together' }).click();
  await expect(page.getByTestId('place-panel')).toBeVisible();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
});

test('a maker account never sees the guide or a pointer, even with a pointer left in the session', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  fixture.markOwnerGuideSeen = false;
  await page.addInitScript(() => { window.sessionStorage.setItem('lightweaver.guidePointer.v1', 'look'); });
  await fixture.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
  await expect(page.getByTestId('your-pieces-guide')).toHaveCount(0);
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  for (const hash of ['#screen=layout', '#screen=card', '#screen=piece', '#screen=pieces']) {
    await page.evaluate(target => { window.location.hash = target; }, hash);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
    await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  }
});

test('a pointer left over from an earlier visit shows nothing on a screen that does not serve its step', async ({ page }) => {
  await guideCustomer(page, { unseen: false });
  await page.addInitScript(() => { window.sessionStorage.setItem('lightweaver.guidePointer.v1', 'check'); });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(1);
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
  // A step that is not one of ours is never believed.
  await page.evaluate(() => window.sessionStorage.setItem('lightweaver.guidePointer.v1', 'old-step'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(1);
  await expect(page.getByTestId('guide-pointer')).toHaveCount(0);
});

// ---- The control drawer: a customer gets looks and brightness, not the maker's tools ----

const DRAWER_CARD_ID = 'lw-0123456789ab';

function drawerProject() {
  const project: any = createDefaultProject();
  project.id = MATRIX_PROJECT_ID;
  project.name = 'Matrix piece';
  project.layout.starterPending = false;
  project.layout.wiring.verified = true;
  project.layout.wiring.locked = true;
  project.layout.wiring.runs.forEach((run: Record<string, any>) => { run.verified = true; });
  const led = project.devices.standaloneController.led;
  led.colorOrder = led.colorOrder || 'GRB';
  led.colorOrderConfirmed = true;
  led.confirmedColorOrder = led.colorOrder;
  return project;
}

// A connected practice card (Fast timing: this is what shows, not when) and a library for `role`.
async function withConnectedCard(page: Page, role: 'customer' | 'owner') {
  const fixture = new LibraryFixture(role, role === 'customer' ? 'client@example.test' : undefined);
  const project = drawerProject();
  const stored = fixture.seed('Matrix piece', { revisions: [project] });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: stored.id, cardId: DRAWER_CARD_ID, publishedRevision: 1, installedRevision: 1 });
  if (role === 'customer') fixture.grantArtworks('client', { artworkId: artwork.id });
  const { card } = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true } as any, { timing: 'fast', cardId: DRAWER_CARD_ID });
  const prepared = prepareCardDeployment({
    projectId: project.id, projectName: project.name, projectRevision: 0, strips: project.layout.strips,
    patchBoard: project.layout.patchBoard, wiring: project.layout.wiring, standaloneController: project.devices.standaloneController,
  });
  card.state.explicitOutputs = prepared.config.led.outputs;
  card.state.pin = prepared.config.led.outputs[0].pin;
  card.state.pixels = prepared.config.led.pixels;
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
}

test.describe('the control drawer', () => {
  test.describe.configure({ timeout: 150000 });

  test('a customer sees looks and brightness, and no Manage cards or Advanced editing', async ({ page }) => {
    await withConnectedCard(page, 'customer');
    await page.getByRole('button', { name: 'Open Lotus' }).click();
    await page.locator('aside.rail').getByRole('button', { name: 'Card' }).click();
    await page.getByTestId('customer-play-controls').click();
    const drawer = page.getByRole('dialog', { name: /controls/ });
    // Read in full: the buttons below come after the card's controls have loaded.
    await expect(drawer.getByRole('button', { name: 'Blackout' })).toBeVisible({ timeout: 30000 });
    await expect(drawer.getByRole('slider', { name: 'Brightness' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Manage cards' })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Advanced editing' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Manage cards' })).toHaveCount(0);
  });

  test('an owner still sees Manage cards and Advanced editing in the drawer, and they still work', async ({ page }) => {
    await withConnectedCard(page, 'owner');
    await page.getByTestId('play-patterns').click();
    const drawer = page.getByRole('dialog', { name: /controls/ });
    await expect(drawer.getByRole('button', { name: 'Blackout' })).toBeVisible({ timeout: 30000 });
    await expect(drawer.getByRole('button', { name: 'Advanced editing' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Manage cards' })).toBeVisible();
    // Manage cards still closes the drawer and opens the card list.
    await drawer.getByRole('button', { name: 'Manage cards' }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Find cards' })).toBeVisible();
  });
});

test('a plate that is not on this account says so, with a way to use another email', async ({ page }) => {
  const { fixture } = await piecesWithLoopLinks();
  await fixture.install(page);
  await page.goto('/#screen=pieces&plate=AR-ZZZZ2222', { waitUntil: 'domcontentloaded' });
  const card = page.getByTestId('your-pieces-plate-not-yours');
  await expect(card).toContainText('This piece isn’t on this account. Sign in with the email your piece is registered to.');
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(2);
  await expect(page.locator('[data-named="true"]')).toHaveCount(0);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });
  // Out of this account and straight to the sign-in card, with the piece still named.
  await card.getByRole('button', { name: 'Use another email' }).click();
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
  await expect(page.getByTestId('owner-sign-in')).toBeVisible();
  expect(await page.evaluate(() => window.location.hash)).toContain('plate=AR-ZZZZ2222');
});

test('a plate that is on this account shows no not-yours card', async ({ page }) => {
  const { fixture } = await piecesWithLoopLinks();
  await fixture.install(page);
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });
  // The named piece opens by itself; the not-yours card never shows on the way.
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('your-pieces-plate-not-yours')).toHaveCount(0);
});

test('a list that will not load says so and Try again loads it', async ({ page }) => {
  const { fixture } = await piecesWithLoopLinks();
  fixture.artworkListFailures.push(500);
  await fixture.install(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const failed = page.getByTestId('your-pieces-load-failed');
  await expect(failed).toContainText('Couldn’t load your pieces.');
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(0);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(2);
  await expect(failed).toHaveCount(0);
});

test('the Need help line names the help address on the load-failed card', async ({ page }) => {
  const { fixture } = await piecesWithLoopLinks();
  fixture.artworkListFailures.push(500);
  await fixture.install(page);
  await page.goto('/#screen=pieces&plate=AR-ZZZZ2222', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-load-failed')).toBeVisible();
  await expect(page.getByTestId('your-pieces-load-failed').getByTestId('owner-help')).toContainText('Write to hello@mandalacodes.com');
});

test.describe('the door link while signed out', () => {
  async function signedOutDoor(page: Page, hash: string) {
    const fixture = new LibraryFixture(null, 'nobody@example.test');
    fixture.addAccount('client', 'customer', { displayName: 'client@example.test', mustChangePassword: false });
    const project = fixture.seed('Shared piece');
    const austin = fixture.seedPlace('Austin');
    fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, registryCode: PLATE, publishedRevision: 1 });
    fixture.grantArtworks('client', { placeId: austin.id });
    fixture.googleSignInAs = 'client';
    await fixture.install(page);
    await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
    return fixture;
  }

  test('a signed-out owner sees the sign-in card, not the maker Studio, and the link stays', async ({ page }) => {
    await signedOutDoor(page, `#screen=pieces&plate=${PLATE}`);
    const gate = page.getByTestId('owner-sign-in');
    await expect(gate).toBeVisible();
    await expect(gate.getByTestId('privacy-help-link')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/Card setup/i);
    expect(await page.evaluate(() => window.location.hash)).toBe(`#screen=pieces&plate=${PLATE}`);
  });

  test('a bare address is the Studio as before, with no door', async ({ page }) => {
    await signedOutDoor(page, '');
    await expect(page.getByTestId('room-switch')).toBeVisible();
    await expect(page.getByTestId('owner-sign-in')).toHaveCount(0);
  });
});
