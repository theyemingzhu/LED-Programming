// The home of someone who lives with a piece: "Your pieces" instead of the maker's Studio.
// Contract: docs/remote-artworks.md, section "Your pieces".
import { test, expect } from './studioTest';
import { type Page } from '@playwright/test';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { openCardHome } from './harness/cardHomeSetup';
import { MATRIX_PROJECT_ID, cardState } from './harness/cardStates';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { createDefaultProject } from '../src/lib/projectModel.js';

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
  for (const name of ['Layout', 'Looks', 'Play', 'Card']) await expect(rail.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Workshop/ })).toHaveCount(0);
  await expect(page.getByTestId('topbar-projects')).toHaveCount(0);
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
  await expect(page.getByTestId('topbar-projects')).toHaveCount(0);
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
  await expect(page.getByTestId('topbar-projects')).toHaveCount(0);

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
  await expect(page.getByTestId('topbar-projects')).toBeVisible();
  const rail = page.locator('aside.rail');
  for (const name of ['Card', 'Layout', 'Looks', 'Play']) await expect(rail.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=layout/);
});

const PLATE = 'AR-ABCD2345';

async function piecesWithLoopLinks() {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  const project = fixture.seed('Shared piece');
  const austin = fixture.seedPlace('Austin');
  fixture.seedArtwork({ name: 'Lotus', placeId: austin.id, projectId: project.id, position: 0, cardId: 'lw-0123456789ab', cardHostname: 'lw-0123.local', registryCode: PLATE, publishedRevision: 1 });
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
  const { fixture, tree } = await piecesWithLoopLinks();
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

  // Unknown plate, unknown piece, malformed plate: a plain list, no error, no hint.
  for (const hash of ['#screen=pieces&plate=AR-ZZZZ2222', '#screen=pieces&piece=nope', '#screen=pieces&plate=junk']) {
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
// First run, the Guide door, four pages, and the two browsers that differ.
// Contract: src/lib/ownerGuide.js (words) and src/components/pieces/OwnerGuide.jsx.

const GUIDE_TITLES = ['Using the lights', 'When a change is sent', 'Updating the card', 'A new Wi-Fi'];
const GUIDE_TABS = ['Lights', 'Changes', 'Card update', 'Wi-Fi'];

// These specs are about the guide, so the harness must leave it unseen.
async function unseenCustomer(page: Page, email = 'client@example.test') {
  const fixture = await customerWithTwoPlaces(email);
  fixture.markOwnerGuideSeen = false;
  await fixture.install(page);
  return fixture;
}

test('the guide opens by itself the first time, closing it marks it seen, and the Guide door opens it again', async ({ page }) => {
  await unseenCustomer(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toBeVisible();
  await expect(guide.getByRole('heading', { name: 'Guide' })).toBeVisible();
  await expect(guide.getByTestId('owner-guide-page')).toHaveAttribute('data-page', 'lights');
  await guide.getByRole('button', { name: 'Close' }).click();
  await expect(guide).toHaveCount(0);

  // Once per account per browser: not after a reload, and not on coming back to the list.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(3);
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);

  // The browser holds one key, a hash of the account name, never the email.
  const stored = await page.evaluate(() => Object.fromEntries(Object.entries(window.localStorage).filter(([key]) => key.startsWith('lightweaver.ownerGuideSeen'))));
  expect(Object.keys(stored)).toHaveLength(1);
  expect(Object.keys(stored)[0]).toMatch(/^lightweaver\.ownerGuideSeen\.v1:[a-z0-9]+$/);
  expect(JSON.stringify(stored)).not.toMatch(/client|example|@/);

  // The Guide door reopens it on the first page.
  await page.getByTestId('your-pieces-guide').click();
  await expect(page.getByTestId('owner-guide')).toBeVisible();
  await expect(page.getByTestId('owner-guide-page')).toHaveAttribute('data-page', 'lights');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
});

test('finishing the guide with Next and Done marks it seen too', async ({ page }) => {
  await unseenCustomer(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  const next = guide.getByTestId('owner-guide-next');
  for (const title of GUIDE_TITLES.slice(0, 3)) {
    await expect(guide.getByRole('heading', { name: title })).toBeVisible();
    await expect(next).toHaveText('Next');
    await next.click();
  }
  await expect(guide.getByRole('heading', { name: GUIDE_TITLES[3] })).toBeVisible();
  await expect(next).toHaveText('Done');
  await next.click();
  await expect(guide).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-row')).toHaveCount(3);
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
});

test('each of the four pages is one tab away and holds two to six numbered steps', async ({ page }) => {
  await unseenCustomer(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toBeVisible();
  const tabs = guide.getByRole('tablist', { name: 'Guide pages' }).getByRole('tab');
  await expect(tabs).toHaveText(GUIDE_TABS);
  for (const [index, title] of GUIDE_TITLES.entries()) {
    await tabs.nth(index).click();
    await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true');
    await expect(guide.getByRole('tabpanel').getByRole('heading', { name: title })).toBeVisible();
    const steps = guide.getByRole('tabpanel').getByRole('listitem');
    const count = await steps.count();
    expect(count).toBeGreaterThanOrEqual(2);
    expect(count).toBeLessThanOrEqual(6);
  }
  // The arrow keys move between the tabs.
  await tabs.nth(3).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  // The exact labels the pages quote are on the page they belong to.
  await tabs.nth(1).click();
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Check for a new version');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Load version 3');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('never contact the internet by themselves');
  await tabs.nth(2).click();
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Update card');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Keeps Wi-Fi, project, patterns, wiring, and settings.');
  await tabs.nth(3).click();
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Lightweaver-');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Save and join Wi-Fi');
  await expect(guide).not.toContainText('\u2014');
});

test('phone 390 px: the four tabs, the page and the one button fit without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await unseenCustomer(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toBeVisible();
  const tabs = guide.getByRole('tab');
  for (let index = 0; index < 4; index += 1) {
    await tabs.nth(index).click();
    const box = (await guide.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    expect(await guide.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    for (let at = 0; at < 4; at += 1) {
      const tab = (await tabs.nth(at).boundingBox())!;
      expect(tab.width).toBeGreaterThan(60);
      expect(tab.height).toBeGreaterThanOrEqual(44);
      expect(tab.x + tab.width).toBeLessThanOrEqual(390);
    }
    await expect(guide.getByTestId('owner-guide-next')).toBeInViewport();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('on an iPhone, iPad or Safari the lights page names the piece\'s own page, and not the grid', async ({ page }) => {
  await page.addInitScript(() => { (window as any).__lwProbingBlocked = true; });
  await unseenCustomer(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toHaveAttribute('data-blocked', 'yes');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('from its own page');
  await expect(guide.getByTestId('owner-guide-page')).not.toContainText('in the grid');
  await expect(guide.getByTestId('owner-guide-page')).not.toContainText('Stay');
  await guide.getByRole('tab', { name: 'Card update' }).click();
  await expect(guide.getByTestId('owner-guide-page')).toContainText('This browser cannot reach the card');
});

test('a browser that can reach the piece gets the grid steps, and the wifi page is the same everywhere', async ({ page }) => {
  await unseenCustomer(page);
  await page.goto('/#screen=pieces', { waitUntil: 'domcontentloaded' });
  const guide = page.getByTestId('owner-guide');
  await expect(guide).toHaveAttribute('data-blocked', 'no');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Press a look in the grid');
  await expect(guide.getByTestId('owner-guide-page')).toContainText('Press Stay');
  await expect(guide.getByTestId('owner-guide-page')).not.toContainText('from its own page');
});

test('a customer with no pieces yet is not shown the guide by itself, but can open it', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'bare@example.test');
  fixture.markOwnerGuideSeen = false;
  await fixture.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-empty')).toBeVisible();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
  await page.getByTestId('your-pieces-guide').click();
  await expect(page.getByTestId('owner-guide')).toBeVisible();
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
  await page.getByTestId('owner-guide').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'All together' }).click();
  await expect(page.getByTestId('place-panel')).toBeVisible();
  await expect(page.getByTestId('owner-guide')).toHaveCount(0);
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
    await page.getByTestId('installed-control-open').click();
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
