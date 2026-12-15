// The home of someone who lives with a piece: "Your pieces" instead of the maker's Studio.
// Contract: docs/remote-artworks.md, section "Your pieces".
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';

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
