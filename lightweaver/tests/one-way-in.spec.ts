// The one way in: the printed card and the private link open a piece's lights
// with nobody signed in, and an email is asked for once, when someone keeps a
// look they made. docs/owner-looks.md, "Before signing in".
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { STUDIO_ORIGIN, installHttpsStudio, installPracticeCardPopup } from './harness/bridgeTransport';
import { EMAIL, HOST, LINK, MAKER, PLATE, newOwner } from './harness/newOwner';
import { testBaseURL } from './testPort.mjs';

test.describe.configure({ timeout: 150000 });
test.use({ viewport: { width: 390, height: 844 } });

const posts = (card: any, path: string) => card.requests.filter((request: any) => request.path === path && request.method === 'POST');
const guest = (page: Page) => page.getByTestId('guest-piece');
const save = (page: Page) => page.getByTestId('save-card');
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

async function open(page: Page, hash = LINK) { await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' }); }
async function light(page: Page) {
  await page.getByTestId('piece-first-light').click({ timeout: 60000 });
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();
}
async function make(page: Page) {
  await page.getByTestId('owner-tab-make').click();
  await page.getByTestId('make-colors-peacock').click();
  await page.getByTestId('make-movement-mist').click();
  await page.getByTestId('make-keep').click();
}
async function code(page: Page) {
  await save(page).getByTestId('save-email').fill(EMAIL);
  await save(page).getByTestId('save-primary').click();
  await save(page).getByTestId('save-code').fill('123456');
  await save(page).getByTestId('save-primary').click();
}

test('the lights come first, and the look they made is theirs after one email', async ({ page }) => {
  const { card, fixture, stored } = await newOwner(page, { offline: false });
  await open(page);
  await expect(page.getByTestId('owner-sign-in')).toHaveCount(0);
  await expect(page.getByTestId('topbar-brand')).toHaveCount(0);
  await light(page);
  await expect.poll(() => card.state.currentId).toBe(MAKER[0].id);
  await noSideways(page);
  await page.getByTestId('piece-power').click();
  await expect(page.getByTestId('piece-status')).toContainText('Lights off');
  await page.getByTestId(`piece-look-${MAKER[1].id}`).click();
  await expect.poll(() => card.state.currentId).toBe(MAKER[1].id);
  await page.getByTestId('piece-brightness').fill('20');
  await page.getByTestId('piece-brightness').dispatchEvent('change');
  await expect.poll(() => posts(card, '/api/control').some((request: any) => request.body?.brightness === 0.2)).toBe(true);
  // Nothing asked who they are, and the website was told nothing about them.
  expect(fixture.emailCodeRequests).toEqual([]);
  expect(fixture.requestLog.filter((line: string) => /artworks|owner-set/.test(line))).toEqual([]);

  await make(page);
  await expect(save(page).getByRole('heading', { name: 'Keep Peacock mist.' })).toBeVisible();
  await noSideways(page);
  // Not now: the choices are as they were, and nothing waits.
  await save(page).getByTestId('save-not-now').click();
  await expect(save(page)).toHaveCount(0);
  await expect(page.getByTestId('make-colors-peacock')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('make-keep').click();
  await code(page);

  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('piece-first-light')).toHaveCount(0);
  await expect.poll(() => stored()?.added.map((look: any) => look.name)).toEqual(['Peacock mist']);
  await expect(page.getByTestId('piece-stage-name')).toContainText('Peacock mist');
  expect(posts(card, '/api/config')).toHaveLength(0);
  await page.getByTestId('owner-put-button').click();
  await expect.poll(() => card.state.currentId, { timeout: 60000 }).toBe(stored().added[0].id);
  // Once: a reload does not bring it again.
  await page.reload();
  await expect.poll(() => stored()?.added.length).toBe(1);
  expect(fixture.emailCodeRequests).toEqual([EMAIL]);
});

test('Google leaves the page and the look is still there on the way back', async ({ page }) => {
  const { fixture, stored } = await newOwner(page, { offline: false });
  fixture.googleSignInAs = 'client';
  await open(page);
  await light(page);
  await make(page);
  await save(page).getByTestId('save-google').click();
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 60000 });
  await expect.poll(() => stored()?.added.map((look: any) => look.name)).toEqual(['Peacock mist']);
});

test('someone who has an account signs in from the piece, and Back returns to the lights', async ({ page }) => {
  const { stored } = await newOwner(page, { offline: false });
  await open(page);
  await light(page);
  await page.getByTestId('topbar-account').click();
  const gate = page.getByTestId('owner-sign-in');
  await expect(gate).toBeVisible();
  await page.goBack();
  // Lit once on this phone: straight to the looks.
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('piece-first-light')).toHaveCount(0);
  await page.getByTestId('topbar-account').click();
  await gate.getByTestId('owner-sign-in-email').fill(EMAIL);
  await gate.getByTestId('owner-sign-in-primary').click();
  await gate.getByTestId('owner-sign-in-code').fill('123456');
  await gate.getByTestId('owner-sign-in-primary').click();
  await expect(page.getByTestId('piece-remote')).toBeVisible({ timeout: 60000 });
  expect(stored()?.added || []).toEqual([]);
});

test('an account without this piece still plays its lights, and is told so only when it keeps a look', async ({ page }) => {
  const { fixture } = await newOwner(page, { offline: false });
  fixture.addAccount('friend', 'customer', { displayName: 'friend@example.com', mustChangePassword: false });
  Object.assign(fixture, { username: 'friend', role: 'customer', email: 'friend@example.com' });
  await open(page);
  await light(page);
  await expect(guest(page)).toHaveAttribute('data-as', 'other');
  await make(page);
  await expect(save(page)).toContainText('isn’t on the account you are signed in to');
  await save(page).getByTestId('save-other-account').click();
  // Signed out, with the look still waiting for the right email.
  await expect(save(page).getByTestId('save-email')).toBeVisible({ timeout: 30000 });
  await expect(save(page).getByRole('heading', { name: 'Keep Peacock mist.' })).toBeVisible();
});

test('the maker sees what an owner sees, sends nothing, and goes back to Studio', async ({ page }) => {
  const { fixture } = await newOwner(page, { offline: false });
  fixture.addAccount('owner', 'owner', { displayName: 'owner@example.test', mustChangePassword: false });
  Object.assign(fixture, { username: 'owner', role: 'owner', email: 'owner@example.test' });
  await open(page);
  await light(page);
  await expect(guest(page)).toHaveAttribute('data-as', 'maker');
  await make(page);
  await expect(save(page)).toContainText('nothing is sent');
  await save(page).getByTestId('save-not-now').click();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('lw_waiting_look')))).toEqual([]);
  await page.getByTestId('guest-studio').click();
  await expect(guest(page)).toHaveCount(0);
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('a new home gives the piece a new address: its usual name finds it, and a dark piece has a way to help and back', async ({ page }) => {
  const { card } = await newOwner(page, { offline: false, address: 'lightweaver.local' });
  await page.route(`http://${HOST}/**`, route => route.abort());
  await open(page);
  await light(page);
  const player = new URL((await page.getByTestId('guest-player').getAttribute('href'))!);
  expect(player.origin).toBe('https://light.mandalacodes.com');
  expect(new URLSearchParams(player.hash.slice(1)).get('host')).toBe('lightweaver.local');
  await page.getByTestId('piece-is-dark').click();
  await expect(page.getByTestId('plate-help')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible({ timeout: 30000 });
  expect(posts(card, '/api/config')).toHaveLength(0);
});

test('a link with only a plate asks for the sign-in, as before', async ({ page }) => {
  await newOwner(page, { offline: false });
  await open(page, `#screen=pieces&plate=${PLATE}`);
  await expect(page.getByTestId('owner-sign-in')).toBeVisible();
  await expect(guest(page)).toHaveCount(0);
});

test.describe('on an iPhone', () => {
  test.use({
    viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  });

  test('each press goes through the piece\'s own page, and the made look plays after the email', async ({ page }) => {
    await installHttpsStudio(page, testBaseURL);
    const { card, stored } = await newOwner(page, { offline: false, iphone: true });
    await installPracticeCardPopup(page, card, { hosts: [HOST, 'lightweaver.local'], shouldServe: () => true });
    const direct: string[] = [];
    page.on('request', request => { if (/^http:\/\/(lw-|192\.168|lightweaver\.local)/.test(request.url())) direct.push(request.url()); });
    await page.goto(`${STUDIO_ORIGIN}/${LINK}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('piece-on-wifi').click({ timeout: 30000 });
    await page.getByTestId('piece-first-light').click();
    await expect(page.getByTestId('owner-away')).toContainText(`${MAKER[0].label} is playing on Lotus.`, { timeout: 30000 });
    await page.getByTestId(`piece-look-${MAKER[1].id}`).click();
    await page.getByTestId('owner-away-send').click();
    await expect.poll(() => card.state.currentId, { timeout: 30000 }).toBe(MAKER[1].id);
    await noSideways(page);
    await expect(page.getByTestId('owner-away-send')).toBeVisible({ timeout: 30000 });
    await make(page);
    await code(page);
    await expect.poll(() => stored()?.added.map((look: any) => look.name), { timeout: 60000 }).toEqual(['Peacock mist']);
    await page.getByTestId('owner-away-send').click();
    await expect(page.getByTestId('owner-away')).toContainText('Peacock mist is playing on Lotus.', { timeout: 60000 });
    expect(card.state.currentId).toBe(stored().added[0].id);
    expect(direct).toEqual([]);
  });
});
