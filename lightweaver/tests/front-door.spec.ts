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

test('the welcome page survives reload and opens setup without downloading the editor', async ({ page }) => {
  await page.clock.install();
  let editorDownloads = 0;
  await page.route('**/src/v3/lw-layout.jsx*', route => {
    editorDownloads++;
    return route.fallback();
  });
  await strangerAt(page);
  const welcome = page.getByTestId('front-door');
  await expect(welcome).toBeVisible();
  await expect(welcome.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  // Let a full 500ms draft-save interval pass before leaving the welcome page.
  await page.clock.fastForward(650);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /^lw_(autosave_v3|project_lifecycle_v1)/.test(key)))).toEqual([]);
  expect(new URL(page.url()).hash).toBe('');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(welcome).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(editorDownloads).toBe(0);
  await welcome.getByRole('button', { name: 'Open the Studio' }).click();
  await expect(page.getByTestId('setup-connect-card')).toBeVisible();
  await expect(page).toHaveURL(/#screen=card&section=setup/);
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('lw_autosave_v3')))).toBe(true);
});

// Exercise the public entry at / before any local draft, login, card or
// permission has been prepared. These are browser checks, not card trials.
async function delayedEntry(page: Page, endpoint: 'session' | 'methods', customer = false) {
  const fixture = new LibraryFixture(customer ? 'customer' : null, 'guest@example.test');
  fixture.markFrontDoorSeen = false;
  if (!customer) {
    fixture.addAccount('client', 'customer', { displayName: 'client@example.test', mustChangePassword: false });
    fixture.googleSignInAs = 'client';
    fixture.emailSignInAs = 'client';
  }
  await fixture.install(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const counts = { session: 0, methods: 0 };
  await page.route('**/api/account/{session,methods}', async route => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1) as 'session' | 'methods';
    counts[name]++;
    if (name === endpoint) await wait;
    await route.fallback();
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => counts[endpoint], { timeout: 15000 }).toBeGreaterThan(0);
  return { release, counts, fixture };
}

for (const endpoint of ['session', 'methods'] as const) {
  test('fresh start accepts one Studio choice while the ' + endpoint + ' check is still pending', async ({ page }) => {
    const { release, fixture } = await delayedEntry(page, endpoint);
    try {
      const open = page.getByRole('button', { name: 'Open the Studio' });
      await expect(open).toBeEnabled({ timeout: 3000 });
      await open.click();
      if (endpoint === 'session') {
        await expect(page.getByTestId('front-door-studio')).toHaveText('Opening Studio…');
        await expect(page.getByTestId('room-switch')).toHaveCount(0);
      } else {
        await expect(page.getByTestId('room-switch')).toBeVisible();
      }
    } finally { release(); }
    await expect(page.getByTestId('room-switch')).toBeVisible();
    await expect(page.getByTestId('front-door')).toHaveCount(0);
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

test('a clean visit makes one methods request and stops at the empty email form', async ({ page }) => {
  const { release, counts, fixture } = await delayedEntry(page, 'methods');
  release();
  const door = page.getByTestId('front-door');
  await door.getByRole('button', { name: 'Use email instead' }).click();
  const email = door.getByRole('textbox', { name: 'Email address' });
  await expect(email).toBeFocused();
  await expect(email).toHaveValue('');
  await expect(door.getByRole('button', { name: 'Email me a code' })).toBeVisible();
  expect(counts.methods).toBe(1);
  expect(fixture.emailCodeRequests).toEqual([]);
});

for (const retry of [false, true]) {
  test('a failed sign-in check keeps the welcome screen and allows ' + (retry ? 'email retry' : 'local work'), async ({ page }) => {
    const fixture = new LibraryFixture(null, 'guest@example.test');
    fixture.markFrontDoorSeen = false;
    fixture.addAccount('client', 'customer', { displayName: 'client@example.test', mustChangePassword: false });
    fixture.emailSignInAs = 'client';
    await fixture.install(page);
    await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
    let attempts = 0;
    await page.route('**/api/account/session', route => ++attempts === 1 ? route.abort('timedout') : route.fallback());
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const door = page.getByTestId('front-door');
    await expect(door.getByRole('alert')).toContainText('Could not check your sign-in');
    expect(new URL(page.url()).hash).toBe('');
    if (retry) {
      await door.getByRole('button', { name: 'Check sign-in again' }).click();
      await expect(door.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
      expect(attempts).toBe(2);
    } else {
      await door.getByRole('button', { name: 'Open the Studio' }).click();
      await expect(page.getByTestId('room-switch')).toBeVisible();
      expect(attempts).toBe(1);
    }
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

test('when sign-in options arrive first the account fallback reuses them', async ({ page }) => {
  const arrived = page.waitForResponse(response => response.url().endsWith('/api/account/methods'));
  const { release, counts, fixture } = await delayedEntry(page, 'session');
  try { await (await arrived).finished(); }
  finally { release(); }
  await page.getByRole('button', { name: 'Use email instead' }).click();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
  expect(counts.methods).toBe(1);
  expect(fixture.emailCodeRequests).toEqual([]);
});

for (const choose of [true, false]) {
  test('a late Art Owner session still lands on Your pieces, early press ' + choose, async ({ page }) => {
    const { release } = await delayedEntry(page, 'session', true);
    try {
      if (choose) {
        await page.getByRole('button', { name: 'Open the Studio' }).click();
        await expect(page.getByTestId('front-door-studio')).toHaveText('Opening Studio…');
      }
      await expect(page.getByTestId('room-switch')).toHaveCount(0);
    } finally { release(); }
    await expect(page.getByTestId('your-pieces')).toBeVisible();
    await expect(page.getByTestId('front-door')).toHaveCount(0);
    await expect(page.getByTestId('room-switch')).toHaveCount(0);
  });
}

test('a first visit to the bare address shows the door, and the Studio is one button away', async ({ page }) => {
  await strangerAt(page);
  const door = page.getByTestId('front-door');
  await expect(door.getByRole('heading', { name: 'Lightweaver' })).toBeVisible();
  await expect(door).toContainText('Start designing without signing in. Sign in later to save online.');
  await expect(door.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(door.getByTestId('owner-help')).toContainText('hello@mandalacodes.com');
  await expect(door.getByTestId('privacy-help-link')).toHaveText('Privacy and help');
  await expect(page.locator('aside.rail')).toHaveCount(0);
  if (process.env.LW_SHOT) await page.screenshot({ path: process.env.LW_SHOT });

  await door.getByRole('button', { name: 'Open the Studio' }).click();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
  await expect(page.getByTestId('room-switch')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toMatch(/screen=card/);

  // Not again on this browser.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('room-switch')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('a browser that already has Studio data never sees the door', async ({ page }) => {
  await strangerAt(page, '', { storage: { lw_card_identity_v1: JSON.stringify({ id: 'lw-aabbccddeeff' }) } });
  await expect(page.getByTestId('room-switch')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('an address that names a screen skips the door', async ({ page }) => {
  await strangerAt(page, '#screen=layout');
  await expect(page.getByTestId('room-switch')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
});

test('a pieces address shows the owner sign-in, not the door', async ({ page }) => {
  await strangerAt(page, `#screen=pieces&plate=${PLATE}`);
  const gate = page.getByTestId('owner-sign-in');
  await expect(gate).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
  await expect(gate.getByTestId('privacy-help-link')).toBeVisible();
});

for (const signedIn of [false, true]) {
  test('a failed invitation check keeps the artwork link and retries to ' + (signedIn ? 'Your pieces' : 'owner sign-in'), async ({ page }) => {
    const fixture = new LibraryFixture(signedIn ? 'customer' : null, 'client@example.test');
    if (!signedIn) {
      fixture.addAccount('invited', 'customer', { displayName: 'invited@example.test', mustChangePassword: false });
      fixture.emailSignInAs = 'invited';
    }
    await fixture.install(page);
    let failed = true;
    await page.route('**/api/account/session', route => failed ? route.abort('timedout') : route.fallback());
    const link = '#screen=pieces&plate=' + PLATE;
    await page.goto('/' + link, { waitUntil: 'domcontentloaded' });
    const problem = page.getByTestId('pieces-session-problem');
    await expect(problem).toContainText('Could not check your sign-in', { timeout: 5000 });
    expect(new URL(page.url()).hash).toBe(link);
    await expect(page.getByTestId('room-switch')).toHaveCount(0);
    failed = false;
    await problem.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId(signedIn ? 'your-pieces' : 'owner-sign-in')).toBeVisible();
    await expect(problem).toHaveCount(0);
    await expect(page.getByTestId('room-switch')).toHaveCount(0);
    if (!signedIn) {
      await expect(page.getByRole('textbox', { name: 'Your email' })).toBeEditable();
      expect(new URL(page.url()).hash).toBe(link);
    }
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

test('a signed-in customer skips the door and lands on Your pieces', async ({ page }) => {
  await strangerAt(page, '', { role: 'customer' });
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await expect(page.getByTestId('front-door')).toHaveCount(0);
  await expect(page.getByTestId('your-pieces').getByTestId('privacy-help-link')).toHaveText('Privacy and help');
});

test('a signed-in maker skips the door', async ({ page }) => {
  await strangerAt(page, '', { role: 'owner' });
  await expect(page.getByTestId('room-switch')).toBeVisible();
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
