// The first-visit door on the bare address, and the Privacy and help screen.
// The harness is told the browser is automated, so the door is skipped for
// every other spec; these specs ask for it with window.__lwFrontDoor = 'on'.
import { test, expect } from './studioTest';
import { type Page } from '@playwright/test';

import { LibraryFixture } from './harness/libraryFixture';

const PLATE = 'AR-ABCD2345';

async function strangerAt(page: Page, hash = '', options: { storage?: Record<string, string>; role?: 'customer' | 'owner' | null } = {}) {
  const role = options.role ?? null;
  const fixture = role ? new LibraryFixture(role, `${role}@example.test`) : new LibraryFixture(null, 'nobody@example.test');
  fixture.markFrontDoorSeen = false;
  if (!role) fixture.addAccount('client', 'customer', { displayName: 'client@example.test', mustChangePassword: false });
  if (!role) fixture.googleSignInAs = 'client';
  await fixture.install(page);
  await page.addInitScript(entries => {
    (window as any).__lwFrontDoor = 'on';
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value as string);
  }, options.storage || {});
  await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
  return fixture;
}

test.use({ deviceScaleFactor: 2 });

test('a first visit to the bare address shows the door, and the Studio is one button away', async ({ page }) => {
  await strangerAt(page);
  const door = page.getByTestId('front-door');
  await expect(door.getByRole('heading', { name: 'Lightweaver' })).toBeVisible();
  await expect(door).toContainText('Light for artworks. Sign in to open the lights of a piece you hold, or open the Studio to build one.');
  await expect(door.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(door.getByTestId('owner-help')).toContainText('hello@mandalacodes.com');
  await expect(door.getByTestId('privacy-help-link')).toHaveText('Privacy and help');
  await expect(page.locator('aside.rail')).toHaveCount(0);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });

  await door.getByRole('button', { name: 'Open the Studio' }).click();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
  await expect(page.locator('aside.rail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card/);

  // Not again on this browser.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('aside.rail')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('a browser that already has Studio data never sees the door', async ({ page }) => {
  await strangerAt(page, '', { storage: { lw_card_identity_v1: JSON.stringify({ id: 'lw-aabbccddeeff' }) } });
  await expect(page.locator('aside.rail')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('an address that names a screen skips the door', async ({ page }) => {
  await strangerAt(page, '#screen=layout');
  await expect(page.locator('aside.rail')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('a pieces address shows Open your lights, not the door', async ({ page }) => {
  await strangerAt(page, `#screen=pieces&plate=${PLATE}`);
  await expect(page.getByTestId('open-lights')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
  await expect(page.getByTestId('open-lights').getByTestId('owner-help')).toContainText('hello@mandalacodes.com');
  await expect(page.getByTestId('open-lights').getByTestId('privacy-help-link')).toBeVisible();
});

test('a signed-in customer skips the door and lands on Your pieces', async ({ page }) => {
  await strangerAt(page, '', { role: 'customer' });
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
  await expect(page.getByTestId('your-pieces').getByTestId('privacy-help-link')).toHaveText('Privacy and help');
});

test('a signed-in maker skips the door', async ({ page }) => {
  await strangerAt(page, '', { role: 'owner' });
  await expect(page.locator('aside.rail')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('the Privacy and help screen opens without signing in, from the door, and goes back', async ({ page }) => {
  await strangerAt(page);
  await page.getByTestId('front-door').getByTestId('privacy-help-link').click();
  const about = page.getByTestId('privacy-help');
  await expect(about.getByRole('heading', { name: 'Privacy and help', level: 1 })).toBeVisible();
  for (const id of ['kept', 'where', 'others', 'pieces', 'card', 'help']) await expect(about.getByTestId(`privacy-card-${id}`)).toBeVisible();
  await expect(about).toContainText('Cloudflare');
  await expect(about).toContainText('Google');
  await expect(about).toContainText('Nothing is sold.');
  await expect(about).toContainText('The card itself never contacts the internet.');
  await expect(about.getByRole('link', { name: 'hello@mandalacodes.com' })).toHaveAttribute('href', 'mailto:hello@mandalacodes.com');
  await expect(about).not.toContainText(/adrianrasmussen|sales/i);
  if (process.env.LW_SHOT_ABOUT) await page.screenshot({ path: process.env.LW_SHOT_ABOUT, fullPage: true });
  await about.getByTestId('privacy-help-back').click();
  await expect(page.getByTestId('front-door')).toBeVisible();
});

test('the Privacy and help address opens straight away for a signed-out visitor', async ({ page }) => {
  await strangerAt(page, '#screen=about');
  await expect(page.getByTestId('privacy-help')).toBeVisible();
  await expect(page.locator('aside.rail')).toHaveCount(0);
});
