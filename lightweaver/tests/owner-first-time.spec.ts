// The first visit of someone who was invited to own a piece: from the link to lights playing,
// with one drawing, one line and one button on each screen. Contract: src/lib/ownerGuide.js
// (words), components/pieces/OwnerSignIn.jsx, PieceRemote.jsx and projects/YourPieces.jsx.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

test.describe.configure({ timeout: 150000 });

const PLATE = 'AR-ABCD2345';
const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const LOOKS = ['ember', 'drift', 'ocean', 'aurora', 'tide', 'moss'];
const EMAIL = 'client@example.test';

type Options = { signedIn?: boolean; pieces?: 'one' | 'two'; unseen?: boolean; offline?: boolean };

// An invited owner: a customer account with a piece (and a plate) and a practice card behind it.
async function invited(page: Page, { signedIn = true, pieces = 'one', unseen = true, offline = false }: Options = {}) {
  const fixture = new LibraryFixture(signedIn ? 'customer' : null, EMAIL);
  fixture.addAccount('client', 'customer', { displayName: EMAIL, mustChangePassword: false });
  fixture.markOwnerGuideSeen = !unseen;
  const project = fixture.seed('Austin piece');
  const place = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, position: 0, cardId: CARD_ID, registryCode: PLATE, publishedRevision: 1, installedRevision: 1 });
  if (pieces === 'two') fixture.seedArtwork({ name: 'Tree', placeId: place.id, projectId: project.id, position: 1, cardId: 'lw-0123456789a2', publishedRevision: 1 });
  fixture.grantArtworks('client', { placeId: place.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  if (!signedIn) { fixture.emailSignInAs = 'client'; }
  const spec = {
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true,
    patterns: LOOKS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })), currentIndex: 2, currentId: LOOKS[2],
  } as any;
  const { card } = createPracticeCard(spec, { cardId: CARD_ID });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20', 'lightweaver.local']);
  if (offline) await card.goOffline();
  return { fixture, card };
}

// The browser's own answer about reaching devices on the network, and the page counted as https.
async function localNetwork(page: Page, state: 'prompt' | 'granted' | 'denied') {
  await page.addInitScript(answer => {
    (window as any).__lwSecure = true;
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor: any) => (descriptor?.name === 'local-network-access'
      ? Promise.resolve({ state: answer } as PermissionStatus) : query(descriptor));
  }, state);
}

const controls = (card: any) => card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST');
const seenKeys = (page: Page) => page.evaluate(() => Object.keys(window.localStorage).filter(key => key.startsWith('lightweaver.ownerGuideSeen')));
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const WORDS_BANNED = /keeper|grant|publish|customer|account role|—/i;

test('signed out, the plate link shows a drawn sign-in card, keeps the plate, and after the code the piece opens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, card } = await invited(page, { signedIn: false });
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });
  const gate = page.getByTestId('owner-sign-in');
  await expect(gate).toBeVisible();
  await expect(gate).toHaveAttribute('data-state', 'email');
  // Not the maker's Card screen, and nothing maker-facing around it.
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
  await expect(page.locator('aside.rail .rail-item')).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(WORDS_BANNED);
  await expect(gate.getByRole('heading', { name: 'This piece is yours.' })).toBeVisible();
  await expect(gate.getByRole('img')).toHaveCount(1);
  expect((await gate.locator('h1, p').allInnerTexts()).join(' ').trim().split(/\s+/).length).toBeLessThanOrEqual(12);
  // A boxed field, one primary button, a quiet way to use another method.
  const email = gate.getByRole('textbox', { name: 'Your email' });
  expect(await email.evaluate(element => getComputedStyle(element).borderTopWidth)).not.toBe('0px');
  await expect(gate.locator('.btn.primary')).toHaveCount(1);
  expect(await noSideways(page)).toBe(true);
  expect(await page.evaluate(() => window.location.hash)).toContain(`plate=${PLATE}`);
  await page.screenshot({ path: '/tmp/first-time-shots/owner/signed-out-390.png' });

  await email.fill(EMAIL);
  await gate.getByRole('button', { name: 'Send my code' }).click();
  await expect(gate).toHaveAttribute('data-state', 'code');
  expect(fixture.emailCodeRequests).toEqual([EMAIL]);
  // The hash survives the email step: the code is entered on this page.
  expect(await page.evaluate(() => window.location.hash)).toContain(`plate=${PLATE}`);
  await expect(gate.getByRole('textbox', { name: 'Six digit code' })).toBeVisible();
  await page.screenshot({ path: '/tmp/first-time-shots/owner/code-390.png' });
  // No email came: what that can mean, another email, and one more code.
  await expect(gate.getByTestId('owner-sign-in-missing')).toContainText('registered to another one');
  await expect(gate.getByRole('button', { name: 'Use another email' })).toBeVisible();
  await gate.getByRole('button', { name: 'Send it again' }).click();
  // The server sends one a minute, so the page never claims a second one sooner.
  await expect(gate).toContainText('Give it a minute first.');
  expect(fixture.emailCodeRequests).toEqual([EMAIL]);
  await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 61000; });
  await gate.getByRole('button', { name: 'Send it again' }).click();
  await expect(gate).toContainText('Sent again.');
  expect(fixture.emailCodeRequests).toEqual([EMAIL, EMAIL]);
  await gate.getByRole('textbox', { name: 'Six digit code' }).fill('123456');
  await gate.getByRole('button', { name: 'Open my piece' }).click();

  // Straight to the piece: no list, no welcome card.
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 30000 });
  expect(controls(card)).toHaveLength(0);
});

test('signing in with Google brings the person back to the plate, and the piece opens', async ({ page }) => {
  const { fixture } = await invited(page, { signedIn: false });
  fixture.googleSignInAs = 'client';
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });
  const gate = page.getByTestId('owner-sign-in');
  await expect(gate.getByRole('button', { name: 'Use Google' })).toBeVisible();
  // Google is quiet beside the code, and the card still has one primary button.
  await expect(gate.locator('.btn.primary')).toHaveCount(1);
  await gate.getByRole('button', { name: 'Use Google' }).click();
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 30000 });
  expect(fixture.googleStarts).toHaveLength(1);
});

test('a link that opens while the session is still being read shows nothing maker-like', async ({ page }) => {
  await invited(page, { signedIn: false });
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'commit' });
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
  await expect(page.getByTestId('owner-sign-in')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(`plate=${PLATE}`);
});

test('first visit, signed in: the piece opens by itself and one press turns on the lights, then a small card offers more', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { card } = await invited(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  // No list and no welcome card on the way.
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  const button = page.getByTestId('piece-first-light');
  await expect(button).toHaveText('Turn on the lights');
  await expect(button).toBeInViewport();
  // One large primary control and nothing else to choose from yet.
  await expect(page.locator('.piece-remote .btn.primary')).toHaveCount(1);
  await expect(page.getByTestId('piece-look-grid')).toHaveCount(0);
  await expect(page.getByTestId('piece-more')).toHaveCount(0);
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(56);
  await page.screenshot({ path: '/tmp/first-time-shots/owner/player-first-390.png' });
  expect(controls(card)).toHaveLength(0);
  expect(await seenKeys(page)).toEqual([]);

  await button.click();
  await expect.poll(() => controls(card).length).toBe(1);
  // The first look, and nothing else: brightness is whatever the card holds.
  expect(controls(card)[0].body).toEqual({ patternId: LOOKS[0], syncZones: true });
  await expect.poll(() => card.state.currentId).toBe(LOOKS[0]);
  const more = page.getByTestId('piece-more-button');
  await expect(more).toHaveText('See what else it does');
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  // The guide counts as seen once the first light plays.
  expect(await seenKeys(page)).toHaveLength(1);
  await page.screenshot({ path: '/tmp/first-time-shots/owner/player-played-390.png' });
  // On a phone it is in view without scrolling, above the brightness.
  await expect(more).toBeInViewport();
  expect((await more.boundingBox())!.y).toBeLessThan((await page.getByTestId('piece-brightness').boundingBox())!.y);
  await more.click();
  const menu = page.getByTestId('owner-guide');
  await expect(menu).toHaveAttribute('data-guide-view', 'menu');
  // From the first light straight to making something: the tile opens the picture steps over the real screen.
  await menu.getByRole('button', { name: 'Make a playlist' }).click();
  await expect(menu).toHaveAttribute('data-guide-view', 'playlists');
  await menu.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('owner-tab-playlists')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('piece-more')).toHaveCount(0);
  // Back to the list and in again: no first-light button the second time.
  await page.getByRole('link', { name: 'Back to your pieces' }).click();
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
});

test('first visit with several pieces and none named: the list, with the welcome card at its top, not over it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await invited(page, { pieces: 'two' });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const welcome = page.getByTestId('owner-guide');
  await expect(welcome).toHaveAttribute('data-guide-view', 'welcome');
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(welcome.getByRole('button', { name: 'Open Lotus' })).toBeVisible();
  await page.screenshot({ path: '/tmp/first-time-shots/owner/list-welcome-390.png' });
  // Opening the first piece, the player offers the lights; the welcome did not mark anything seen.
  await welcome.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 30000 });
});

test('the plate in the link opens that piece even when the account has several', async ({ page }) => {
  await invited(page, { pieces: 'two', unseen: false });
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('heading', { name: 'Lotus' })).toBeVisible();
  // A returning owner sees the looks at once, not the first-light button.
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('piece-first-light')).toHaveCount(0);
});

test('Chrome\'s local network question is introduced once, and only when it has not been answered', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await localNetwork(page, 'prompt');
  const { card } = await invited(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const find = page.getByTestId('piece-find');
  await expect(find).toBeVisible({ timeout: 30000 });
  await expect(find.getByRole('heading', { name: 'Find your piece.' })).toBeVisible();
  await expect(find).toContainText('Your browser will ask. Choose Allow.');
  await expect(find.getByRole('button')).toHaveText(['Find my piece']);
  // Nothing has reached the card yet: the question comes from the real request, after this press.
  // (Studio's own start-up probes belong to the test server on http; they are not the player's.)
  // The player itself asked nothing: it never left the card while waiting for this press.
  await page.waitForTimeout(2500);
  const before = card.requests.filter((request: any) => request.path === '/api/status').length;
  await page.screenshot({ path: '/tmp/first-time-shots/owner/pre-prompt-390.png' });
  await find.getByRole('button', { name: 'Find my piece' }).click();
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 30000 });
  await expect(find).toHaveCount(0);
  expect(card.requests.filter((request: any) => request.path === '/api/status').length).toBeGreaterThan(before);
});

test('when the browser has already allowed it, there is no introduction', async ({ page }) => {
  await localNetwork(page, 'granted');
  await invited(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('piece-find')).toHaveCount(0);
});

test('the first evening: a piece not on this Wi-Fi yet starts with the steps, which name its network and end by finding it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await localNetwork(page, 'granted');
  const { card } = await invited(page, { offline: true });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const home = page.getByTestId('piece-new-home');
  await expect(home.getByRole('heading', { name: 'Put Lotus on your Wi-Fi.' })).toBeVisible({ timeout: 45000 });
  // Nothing suggests that the piece is broken.
  await expect(page.getByTestId('dark-help')).toHaveCount(0);
  await expect(page.locator('.piece-remote .btn.primary')).toHaveCount(1);
  await home.getByRole('button', { name: 'Show me how' }).click();
  const guide = page.getByTestId('owner-guide');
  await guide.getByTestId('owner-guide-next').click();
  await expect(guide.getByRole('heading', { name: 'Join Lightweaver-89A1.' })).toBeVisible();
  await expect(guide.getByRole('img', { name: /Lightweaver-89A1/ })).toBeVisible();
  await guide.getByTestId('owner-guide-dot-5').click();
  await card.goOnline();
  await expect(guide.getByTestId('owner-guide-next')).toHaveText('Find Lotus');
  await guide.getByTestId('owner-guide-next').click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 45000 });
});

test('after the steps a piece that still does not answer can be found by the number its own page showed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await localNetwork(page, 'granted');
  const { fixture, card } = await invited(page, { offline: true });
  // The router gave it an address the account does not know.
  await card.install(page, ['192.168.1.77']);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('piece-new-home-steps').click({ timeout: 45000 });
  await page.getByTestId('owner-guide-dot-5').click();
  await page.getByTestId('owner-guide-next').click();
  const notYet = page.getByTestId('piece-not-yet');
  await expect(notYet).toBeVisible({ timeout: 60000 });
  await expect(notYet).toContainText('Is this phone back on your home Wi-Fi?');
  await expect(notYet.getByRole('button', { name: 'Show me the steps again' })).toBeVisible();
  expect(await noSideways(page)).toBe(true);
  await notYet.getByTestId('piece-has-number').click();
  const number = notYet.getByTestId('piece-number');
  await number.fill('lotus');
  await notYet.getByRole('button', { name: 'Look there' }).click();
  await expect(notYet.getByRole('alert')).toContainText('It looks like 192.168.1.20.');
  await card.goOnline();
  for (const host of [HOST, '192.168.1.20', 'lightweaver.local']) await page.route(`http://${host}/**`, route => route.abort());
  await number.fill('192.168.1.77');
  await notYet.getByRole('button', { name: 'Look there' }).click();
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 45000 });
  // Typed once: the account keeps it.
  await expect.poll(() => JSON.stringify([...fixture.artworks.values()])).toContain('192.168.1.77');
});

test('an iPhone on its first evening gets the same steps, then its looks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { (window as any).__lwProbingBlocked = true; });
  await invited(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('piece-new-home-steps').click({ timeout: 30000 });
  await page.getByTestId('owner-guide-dot-5').click();
  await page.getByTestId('owner-guide-next').click();
  const own = page.getByTestId('piece-status');
  await expect(own).toHaveAttribute('data-blocked', 'yes');
  await expect(own.getByRole('link', { name: 'Brightness and off' })).toBeVisible();
  await expect(page.getByTestId('owner-away-send')).toBeVisible();
  await expect(own.getByTestId('piece-new-wifi')).toBeVisible();
});

test('a piece that does not answer asks if it is lit; lit means the Wi-Fi, with Try again and I have new Wi-Fi', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await localNetwork(page, 'granted');
  const { card } = await invited(page, { offline: true });
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  // They say it is on their Wi-Fi already: now it is worth asking what is wrong.
  await page.getByTestId('piece-on-wifi').click({ timeout: 45000 });
  const missing = page.getByTestId('dark-help');
  await expect(missing.getByRole('heading', { name: /Is it lit\?$/ })).toBeVisible({ timeout: 45000 });
  await expect(missing).toContainText('It isn’t answering this phone.');
  await missing.getByRole('button', { name: 'Lit', exact: true }).click();
  await expect(missing).toContainText('This phone is on different Wi-Fi.');
  await expect(missing.locator('.btn.primary')).toHaveText('Try again');
  // Never an endless spinner: no progress text beside the card.
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  expect(await noSideways(page)).toBe(true);
  await page.screenshot({ path: '/tmp/first-time-shots/owner/unreachable-390.png' });

  await missing.getByRole('button', { name: 'I have new Wi-Fi' }).click();
  await expect(page.getByTestId('owner-guide')).toHaveAttribute('data-guide-view', 'wifi');
  await expect(page.getByRole('heading', { name: 'Wait a minute.' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The piece comes back, and Try again finds it.
  await card.goOnline();
  await missing.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('piece-first-light')).toBeVisible({ timeout: 45000 });
});

test('a browser set to refuse the network question says where to allow it, without waiting', async ({ page }) => {
  await localNetwork(page, 'denied');
  await invited(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const missing = page.getByTestId('piece-status');
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 30000 });
  // No wait for a silence: the answer is already known, well inside the usual four seconds.
  await expect(missing).toHaveAttribute('data-state', 'denied', { timeout: 3000 });
  await expect(missing).toContainText('Press the icon beside the address. Allow local network access.');
  await expect(missing.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('the piece\'s Settings connect by themselves in a new browser, with the check for a new version and none of the maker\'s questions', async ({ page }) => {
  await invited(page, { unseen: false });
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  await page.getByTestId('piece-settings').click();
  const home = page.getByTestId('customer-piece-home');
  await expect(home).toContainText('Connected', { timeout: 45000 });
  await expect(home.getByTestId('customer-play-controls')).toBeVisible();
  await expect(home.getByRole('button', { name: 'Check for a new version' })).toBeVisible();
  await expect(home.getByRole('button', { name: /copy|Save .* to card/i })).toHaveCount(0);
});
