// The first-visit door on the bare address, and the Privacy and help screen.
// The harness is told the browser is automated, so the door is skipped for
// every other spec; these specs ask for it with window.__lwFrontDoor = 'on'.
import { test, expect } from './studioTest';
import { type Page } from '@playwright/test';

import { LibraryFixture } from './harness/libraryFixture';
import { installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { testBaseURL } from './testPort.mjs';
import { openAccount } from './harness/canvasView';

const PLATE = 'AR-ABCD2345';

async function strangerAt(page: Page, hash = '', options: { storage?: Record<string, string>; role?: 'customer' | 'owner' | null; email?: boolean } = {}) {
  const role = options.role ?? null;
  const fixture = role ? new LibraryFixture(role, `${role}@example.test`) : new LibraryFixture(null, 'nobody@example.test');
  fixture.markFrontDoorSeen = false;
  if (!role) fixture.addAccount('client', 'customer', { displayName: 'client@example.test', mustChangePassword: false });
  if (!role) fixture.googleSignInAs = 'client';
  if (!role && options.email) fixture.emailSignInAs = 'client';
  await fixture.install(page);
  await page.addInitScript(entries => {
    (window as any).__lwFrontDoor = 'on';
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value as string);
  }, options.storage || {});
  await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
  return fixture;
}

test.use({ deviceScaleFactor: 2 });

for (const theme of ['dark', 'daylight']) {
  test('the ' + theme + ' startup screen paints before the local font sheet arrives', async ({ page }) => {
    await page.addInitScript(theme => {
      if (theme === 'daylight') localStorage.setItem('lw_tweaks_v2', JSON.stringify({ theme }));
    }, theme);
    let release!: () => void;
    const fonts = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    await page.route('**/fonts/local-fonts.css', async route => {
      requests++;
      await fonts;
      await route.continue();
    });
    // Isolate first paint. No editor, saved project or card is needed.
    await page.route('**/src/main.jsx*', route => route.fulfill({ contentType: 'text/javascript', body: 'export {}' }));
    try {
      await page.goto('/', { waitUntil: 'commit' });
      await expect.poll(() => requests).toBe(1);
      const startup = page.locator('#studio-startup');
      await expect(startup).toBeVisible({ timeout: 5_000 });
      await expect(startup).toHaveCSS('background-color', theme === 'dark' ? 'rgb(26, 24, 20)' : 'rgb(246, 242, 234)');
      await expect(startup.getByRole('status')).toContainText('Opening Lightweaver Studio');
      await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-paint').length)).toBeGreaterThan(0);
    } finally {
      release();
    }
    await expect.poll(() => page.evaluate(() => Array.from(document.styleSheets).some(sheet =>
      sheet.href?.endsWith('/fonts/local-fonts.css') && sheet.cssRules.length >= 4))).toBe(true);
    expect(requests).toBe(1);
  });
}

for (const hosted of [true, false]) {
  test('first visit keeps the local USB LED bridge ' + (hosted ? 'off the public site' : 'available on a local development server'), async ({ page }) => {
    await page.clock.install();
    if (hosted) await installHttpsStudio(page, testBaseURL);
    const fixture = new LibraryFixture(null, 'guest@example.test');
    fixture.markFrontDoorSeen = false;
    await fixture.install(page);
    await page.addInitScript(() => {
      (window as any).__lwFrontDoor = 'on';
      Object.defineProperty(navigator, 'serial', { value: undefined });
    });
    let checks = 0;
    await page.route('**/api/usb-led/status', route => {
      checks++;
      return route.abort('internetdisconnected');
    });
    await page.goto(hosted ? STUDIO_ORIGIN + '/' : '/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open the Studio' }).click();
    await expect(page.getByRole('button', { name: 'Connect over Wi-Fi' })).toBeVisible();
    await page.clock.fastForward(2500);
    if (hosted) expect(checks).toBe(0);
    else await expect.poll(() => checks).toBeGreaterThan(0);
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

test('a new visitor can edit and open Account on HTTPS without looking for a local card', async ({ page }) => {
  await page.clock.install();
  await installHttpsStudio(page, testBaseURL);
  const fixture = new LibraryFixture(null, 'guest@example.test');
  fixture.markFrontDoorSeen = false;
  await fixture.install(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  const probes: string[] = [];
  await page.route(url => url.protocol === 'http:' && url.pathname === '/api/status', route => {
    probes.push(new URL(route.request().url()).hostname);
    return route.abort('connectionrefused');
  });
  await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('front-door-studio').click();
  await page.getByRole('button', { name: 'Start a layout' }).click();
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await openAccount(page);
  await expect(page.getByTestId('home-account-page')).toBeVisible();
  // Let a disconnected status poll and a visibility change both run.
  await page.clock.fastForward(5000);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('projects-panel')).toBeHidden();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.fastForward(5000);
  await expect(page.getByTestId('project-name-edit')).toBeVisible();
  expect(probes).toEqual([]);
  expect(fixture.emailCodeRequests).toEqual([]);
});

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
test('Google from a clean welcome opens existing work without replacing an invented draft', async ({ page }) => {
  const fixture = await strangerAt(page);
  fixture.addAccount('maker', 'owner', { displayName: 'Test Maker', mustChangePassword: false });
  fixture.googleSignInAs = 'maker';
  fixture.seed('Midnight waves');
  await page.getByTestId('front-door').getByRole('button', { name: 'Continue with Google' }).click();
  const panel = page.getByTestId('projects-panel');
  await expect(panel.getByTestId('cloud-account-session')).toContainText('Test Maker');
  await panel.getByRole('button', { name: 'Open Midnight waves', exact: true }).click();
  await expect(page.getByText('Replace current project?', { exact: true })).toHaveCount(0);
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Midnight waves');
  expect(fixture.googleStarts).toHaveLength(1);
  expect(fixture.projects.size).toBe(1);
});

test('cancelling Google before entering Studio leaves welcome and its retry without a placeholder draft', async ({ page }) => {
  await strangerAt(page);
  await page.route('**/api/account/google/start', route => route.fulfill({
    status: 302, headers: { location: '/?lwSignIn=error', 'cache-control': 'no-store' },
  }));
  const welcome = page.getByTestId('front-door');
  await welcome.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(welcome.getByRole('alert')).toContainText('Google sign-in');
  await expect(welcome.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /^lw_(autosave_v3|project_lifecycle_v1)/.test(key)))).toEqual([]);
});

for (const destination of ['account&give=admin', 'online&via=invitation']) {
  test('a remembered card waits for the invitation to close on ' + destination, async ({ page }) => {
    test.setTimeout(75_000);
    await page.clock.install();
    await page.context().route('**/*', route => route.abort('connectionrefused'));
    await installHttpsStudio(page, testBaseURL);
    const fixture = new LibraryFixture(null, 'guest@example.test');
    fixture.addAccount('founder', 'owner', { displayName: 'Founder', mustChangePassword: false });
    fixture.googleSignInAs = 'founder';
    await fixture.install(page);
    const attempts: string[] = [];
    await page.exposeFunction('checkRememberedPorts', () => { attempts.push('USB'); return []; });
    await page.addInitScript(() => {
      const serial = Object.assign(new EventTarget(), { getPorts: () => (window as any).checkRememberedPorts() });
      Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });
      const host = '192.0.2.40';
      localStorage.setItem('lw_chip_card_host', host);
      localStorage.setItem('lw_card_host', host);
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({
        id: 'lw-abcdef012345', version: 1, hostname: host, exactWritesRequired: true,
      }));
    });
    await page.route(url => url.protocol === 'http:', route => {
      attempts.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
      return route.abort('connectionrefused');
    });
    await page.route('**/api/library/access-links', route => route.fulfill({ json: { links: [] } }));
    await page.goto(STUDIO_ORIGIN + '/#screen=layout&home=' + destination, { waitUntil: 'domcontentloaded' });
    const google = page.getByRole('button', { name: 'Continue with Google' });
    await expect(google).toBeVisible();
    await page.clock.fastForward(5500);
    expect(attempts).toEqual([]);
    if (destination.startsWith('account')) {
      await google.click();
      await expect(page.getByRole('button', { name: 'Create and copy admin link' })).toBeEnabled();
      await page.clock.fastForward(5500);
      expect(attempts).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('projects-panel')).toBeHidden();
    await expect.poll(() => attempts.includes('GET /api/status')).toBe(true);
    await expect.poll(() => attempts.includes('USB')).toBe(true);
    // Dismissing Projects starts the editor imports. Let the local HTTPS
    // proxy finish them before removing its routes at teardown.
    await page.waitForLoadState('networkidle');
    await page.unrouteAll({ behavior: 'wait' });
  });
}

test('opening Give access during an edit keeps the other tab’s newer drawing on reload', async ({ page, context }) => {
  await page.clock.install();
  await strangerAt(page, '#screen=layout');
  const name = page.getByTestId('project-name-edit');
  await expect(name).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.pauseAt(new Date(Date.now() + 12_000));
  const copies = () => page.evaluate(() => ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(
    key => JSON.parse(localStorage.getItem(key) || 'null')?.name,
  ));
  const title = 'New lantern in the editor';
  await name.click();
  await page.getByTestId('project-name-input').fill(title);
  await page.getByTestId('project-name-input').press('Enter');
  await expect(name).toHaveText(title);
  await page.clock.runFor(220);
  const account = await context.newPage();
  await strangerAt(account, '#screen=layout&home=account&give=admin');
  await expect(account.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(await copies()).not.toContain(title);
  await page.clock.runFor(350);
  expect(await copies()).toEqual([title, title]);
  // The unedited Account page started before the editor saved. Its own
  // pending startup autosave must leave both newer recovery copies alone.
  await page.clock.runFor(900);
  expect(await copies()).toEqual([title, title]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(name).toHaveText(title);
});

for (const from of ['welcome', 'editor']) {
  test('Google from an older ' + from + ' tab cannot overwrite another tab’s newer draft', async ({ page, context }) => {
    const editor = from === 'editor';
    await strangerAt(page, editor ? '#screen=layout' : '');
    if (editor) {
      await openAccount(page);
      await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).toBeTruthy();
    }
    const signIn = page.getByTestId(editor ? 'home-account-page' : 'front-door');
    await expect(signIn.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    const newer = await context.newPage();
    await strangerAt(newer, '#screen=layout');
    await newer.getByTestId('project-name-edit').click();
    await newer.getByTestId('project-name-input').fill('Second tab lantern');
    await newer.getByTestId('project-name-input').press('Enter');
    const draft = () => newer.evaluate(() => localStorage.getItem('lw_autosave_v3'));
    await expect.poll(draft).toContain('Second tab lantern');
    const before = await draft();
    let redirects = 0;
    await page.route('**/api/account/google/start', route => {
      redirects++;
      return route.fulfill({ contentType: 'text/html', body: '<p>Local identity picker</p>' });
    });
    await signIn.getByRole('button', { name: 'Continue with Google' }).click();
    if (editor) await expect(signIn.getByRole('alert')).toContainText('backup');
    else await expect(page.getByText('Local identity picker')).toBeVisible();
    expect(redirects).toBe(editor ? 0 : 1);
    expect(await draft()).toEqual(before);
    await newer.reload({ waitUntil: 'domcontentloaded' });
    await expect(newer.getByTestId('project-name-edit')).toHaveText('Second tab lantern');
  });
}

test('the worker link adopts sign-in options recovered by the later session check', async ({ page }) => {
  const fixture = new LibraryFixture(null);
  fixture.googleSignInAs = 'client';
  await fixture.install(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let checks = 0;
  await page.route('**/api/account/session', async route => {
    await wait;
    await route.fallback();
  });
  await page.route('**/api/account/methods', async route => {
    checks++;
    if (checks === 1) return route.fulfill({ json: { enabled: true, google: false, email: false } });
    await route.fallback();
  });
  const outage = page.getByText('The online library is unavailable', { exact: true });
  try {
    await page.goto('/#screen=layout&home=online', { waitUntil: 'domcontentloaded' });
    await expect(outage).toBeVisible();
    expect(checks).toBe(1);
  } finally { release(); }
  await expect.poll(() => checks).toBe(2);
  await expect(page.getByRole('button', { name: 'Continue with Google', exact: true })).toBeEnabled();
  await expect(outage).toHaveCount(0);
  expect(fixture.googleStarts).toEqual([]);
  expect(fixture.emailCodeRequests).toEqual([]);
  expect(checks).toBe(2);
});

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

test('a clean visit offers guest, Google and the empty email form without another screen', async ({ page }) => {
  const { release, counts, fixture } = await delayedEntry(page, 'methods');
  release();
  const door = page.getByTestId('front-door');
  const email = door.getByRole('textbox', { name: 'Email address' });
  await expect(email).toBeEditable({ timeout: 5000 });
  await expect(door.getByRole('button', { name: 'Use email instead' })).toHaveCount(0);
  await expect(door.locator('.btn.primary:visible')).toHaveText('Open the Studio');
  await expect(door.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  await expect(email).not.toBeFocused();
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
  await expect(door.getByRole('heading', { name: 'Light an artwork from within.' })).toBeVisible();
  await expect(door.getByRole('heading', { name: 'Design your own piece' })).toBeVisible();
  await expect(door).toContainText('Design in your browser or connect a card. No installation or sign-in needed.');
  await expect(door.getByRole('link', { name: 'Email us about your piece' })).toHaveAttribute('href', 'mailto:hello@mandalacodes.com?subject=Lighting%20my%20own%20piece');
  await expect(door).toContainText('Sign in to save online or control your artwork.');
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

for (const width of [1280, 390, 320]) {
  test('opening from welcome keeps the first card action in focus at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 650 : 800 });
    const fixture = await strangerAt(page);
    const door = page.getByTestId('front-door');
    await expect(door.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await door.getByRole('button', { name: 'Open the Studio' }).click();
    const main = page.locator('.card-workspace-body');
    const find = main.getByRole('button', { name: 'Find my card' });
    await expect(find).toBeInViewport({ ratio: 1 });
    await expect(find).toBeFocused();
    await expect(main.getByRole('img', { name: /socket marked COM/ })).toBeVisible();
    await expect(main.getByRole('region', { name: 'This card' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Set up this card' })).toHaveCount(0);
    await expect(main.getByRole('button')).toHaveCount(5);
    await expect(main.locator('.btn.primary:visible')).toHaveCount(1);
    for (const name of ['Wi-Fi or firmware', 'Start a layout', 'Open saved work', 'Show all card controls']) {
      await expect(main.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
    }
    expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const options = main.getByRole('button', { name: 'Wi-Fi or firmware' });
    await options.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Connect Lightweaver' });
    await expect(panel).toBeFocused();
    await expect(panel).toBeInViewport({ ratio: 0.99 });
    const box = await panel.boundingBox();
    expect(Math.abs(box!.x + box!.width / 2 - width / 2)).toBeLessThan(2);
    await expect(find).toBeHidden();
    await expect(panel.getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Find card already on Wi-Fi' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Use Lightweaver setup Wi-Fi' })).toBeVisible();
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await panel.evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart))).toBeGreaterThanOrEqual(12);
    await page.keyboard.press('Escape');
    await expect(options).toBeFocused();
    await expect(find).toBeVisible();
    await main.getByRole('button', { name: 'Show all card controls' }).click();
    await expect(main.getByRole('button', { name: 'Board Manager' })).toBeVisible();
    const facts = main.getByRole('region', { name: 'This card' });
    await expect(facts).toBeFocused();
    await expect(facts.locator('.lw-mod-head')).toBeInViewport({ ratio: 0.98 });
    const flash = main.getByRole('button', { name: 'Flash card and start fresh' });
    await flash.scrollIntoViewIfNeeded();
    await expect(flash).toHaveAccessibleDescription('Erases projects, Wi-Fi and settings from the card.');
    await expect(main.locator('#card-reset-warning')).toBeInViewport({ ratio: 0.98 });
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

test('a renamed starter stays a visible draft when a returning maker opens Studio', async ({ page }) => {
  const fixture = await strangerAt(page);
  await page.getByTestId('front-door-studio').click();
  const main = page.locator('.card-workspace-body');
  await main.getByRole('button', { name: 'Show all card controls' }).click();
  await page.getByTestId('setup-project-name-edit').click();
  const input = page.getByTestId('setup-project-name-input');
  await input.fill('Unfinished mosaic');
  await input.press('Enter');
  await expect(page.getByTestId('setup-project-name-edit')).toContainText('Unfinished mosaic');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).toContain('Unfinished mosaic');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('setup-project-name-edit')).toContainText('Unfinished mosaic');
  await expect(main.getByRole('button', { name: 'Show all card controls' })).toHaveCount(0);
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('the untouched card screen survives a refresh and keeps projects and design one click away', async ({ page }) => {
  const fixture = await strangerAt(page, '', { email: true });
  await page.getByTestId('front-door-studio').click();
  const main = page.locator('.card-workspace-body');
  await expect(main.getByRole('button', { name: 'Find my card' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('lw_autosave_v3')))).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(main.getByRole('button', { name: 'Find my card' })).toBeFocused();
  await expect(main.getByRole('button')).toHaveCount(5);
  await main.getByRole('button', { name: 'Open saved work' }).press('Enter');
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  await expect(projects).toBeVisible();
  await expect(projects.getByRole('heading', { name: 'Open saved work', exact: true })).toBeVisible();
  await expect(projects.getByRole('button', { name: 'Open file…' })).toBeVisible();
  await expect(projects.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(projects.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
  await expect(projects.getByRole('searchbox')).toHaveCount(0);
  await expect(projects.getByTestId('projects-current')).toHaveCount(0);
  await expect(projects.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  await expect(projects.getByRole('button')).toHaveCount(5);
  await projects.getByRole('button', { name: 'All projects', exact: true }).press('Enter');
  await expect(projects.getByRole('button', { name: 'Close Projects' })).toBeFocused();
  await expect(projects.getByRole('search')).toHaveCount(0);
  await expect(projects.getByRole('button', { name: 'Online library', exact: true })).toBeVisible();
  await projects.getByRole('button', { name: 'On this device', exact: true }).click();
  await expect(projects.getByTestId('projects-current')).toBeVisible();
  await expect(projects.getByRole('searchbox')).toHaveCount(0);
  await expect(projects.getByTestId('autosave-status')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(projects).toBeHidden();
  await expect(main.getByRole('button', { name: 'Open saved work' })).toBeFocused();
  await main.getByRole('button', { name: 'Start a layout' }).press('Enter');
  await expect(page.getByTestId('layout-primitive-picker')).toBeVisible();
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('open saved work keeps an empty library usable at phone width without sending a code', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const fixture = await strangerAt(page, '', { email: true });
  await page.getByTestId('front-door-studio').click();
  await page.getByRole('button', { name: 'Open saved work' }).click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  await expect(projects.getByRole('button', { name: 'Open file…' })).toBeInViewport();
  const email = projects.getByRole('textbox', { name: 'Email address' });
  await expect(email).toBeEditable();
  await expect(email).toHaveValue('');
  await expect(projects.getByRole('button', { name: 'Email me a code' })).toBeVisible();
  await expect(projects.getByRole('button', { name: 'All projects' })).toBeInViewport();
  const file = await projects.getByRole('button', { name: 'Open file…' }).boundingBox();
  expect(file!.y + file!.height).toBeLessThan((await email.boundingBox())!.y);
  expect(await projects.evaluate(el => Math.max(el.scrollWidth - el.clientWidth, ...[...el.querySelectorAll('.home-first-panel, .studio-sign-in')].map(n => n.scrollWidth - n.clientWidth)))).toBeLessThanOrEqual(1);
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('opening saved work respects Google-only access and stays separate from the ordinary Projects button', async ({ page }) => {
  const fixture = await strangerAt(page);
  await page.getByTestId('front-door-studio').click();
  await page.getByRole('button', { name: 'Open saved work' }).click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  await expect(projects.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(projects.getByRole('textbox', { name: 'Email address' })).toHaveCount(0);
  await projects.getByRole('button', { name: 'Close Projects' }).click();
  await expect(projects).toBeHidden();
  await page.getByTestId('topbar-brand').click();
  await expect(projects.getByRole('heading', { name: 'Recent', exact: true })).toBeVisible();
  await expect(projects.getByTestId('projects-current')).toBeVisible();
  await expect(projects.getByRole('button', { name: 'Close Projects' })).toBeFocused();
  await expect(projects.getByRole('searchbox')).toHaveCount(0);
  await projects.getByRole('button', { name: 'Online library', exact: true }).click();
  const library = projects.getByTestId('project-library-panel');
  await expect(library.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(library.getByRole('textbox', { name: 'Email address' })).toHaveCount(0);
  await projects.getByRole('button', { name: 'Save project', exact: true }).click();
  const save = page.getByRole('dialog', { name: 'Save project', exact: true });
  await save.getByRole('button', { name: 'Save online' }).click();
  await expect(save.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(save.getByRole('textbox', { name: 'Email address' })).toHaveCount(0);
  expect(fixture.emailCodeRequests).toEqual([]);
});

for (const width of [320, 1280]) {
  test(`guest project sign-in is in place in both Online library and Save online at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 650 });
    const fixture = await strangerAt(page, '', { email: true });
    await page.getByTestId('front-door-studio').click();
    await page.getByTestId('topbar-brand').click();
    const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
    await expect(projects.getByRole('search')).toHaveCount(0);
    await expect(projects.getByRole('button', { name: 'Close Projects' })).toBeFocused();
    await expect(projects.getByRole('button', { name: 'Open file…' })).toBeVisible();
    await projects.getByRole('button', { name: 'Online library', exact: true }).click();
    const library = projects.getByTestId('project-library-panel');
    await expect(library.getByRole('button', { name: 'Continue with Google' })).toBeInViewport();
    await expect(library.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
    await expect(library.getByRole('button', { name: 'Email me a code' })).toBeInViewport();
    await expect(projects.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(projects.getByTestId('projects-current')).toBeVisible();
    await projects.getByRole('button', { name: 'Save project', exact: true }).click();
    const save = page.getByRole('dialog', { name: 'Save project', exact: true });
    await save.getByRole('button', { name: 'Save online', exact: true }).press('Enter');
    await expect(save.getByRole('button', { name: 'Continue with Google' })).toBeInViewport();
    await expect(save.getByRole('button', { name: 'Use email instead' })).toHaveCount(0);
    const email = save.getByRole('textbox', { name: 'Email address' });
    await expect(email).toHaveValue('');
    await expect(email).toHaveAccessibleDescription(/approved/);
    await expect(save.getByRole('button', { name: 'Email me a code' })).toBeInViewport();
    await expect(save.getByRole('button', { name: 'Save in browser' })).toBeInViewport();
    expect(await save.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(save).toBeHidden();
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

test('the first frame of Save project keeps an early keyboard choice on Save online', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.clock.install();
  const fixture = await strangerAt(page, '', { email: true });
  await page.getByTestId('front-door-studio').click();
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  await projects.getByRole('button', { name: 'Online library', exact: true }).click();
  await expect(projects.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  // Separate focus from Enter by a frame, as can happen on a busy phone.
  await page.clock.pauseAt(new Date(Date.now() + 10_000));
  await projects.getByRole('button', { name: 'Save project', exact: true }).press('Enter');
  const save = page.getByRole('dialog', { name: 'Save project', exact: true });
  const online = save.getByRole('button', { name: 'Save online', exact: true });
  await online.focus();
  await expect(online).toBeFocused();
  await page.clock.runFor(34);
  await expect(online).toBeFocused({ timeout: 1000 });
  await page.clock.resume();
  await page.keyboard.press('Enter');
  await expect(save.getByRole('button', { name: 'Continue with Google' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(save).toBeHidden();
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('guest project pages fit without sideways scrolling and remain reachable after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const fixture = await strangerAt(page, '', { email: true });
  await page.getByTestId('front-door-studio').click();
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  const nav = projects.getByRole('navigation', { name: 'Project libraries' });
  const more = nav.getByRole('combobox', { name: 'More project pages' });
  await expect(more).toBeInViewport();
  await expect(nav.getByRole('button')).toHaveCount(2);
  expect(await nav.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await more.press('ArrowDown');
  await expect(projects.getByRole('heading', { level: 2, name: 'Account', exact: true })).toBeVisible();
  await more.press('ArrowDown');
  await expect(projects.getByRole('heading', { level: 2, name: 'On this device', exact: true })).toBeVisible({ timeout: 2200 });
  for (const label of ['On this device', 'Files on this computer', 'Account', 'Artworks and places', 'Cards']) {
    await more.selectOption({ label });
    await expect(projects.getByRole('heading', { level: 2, name: label, exact: true })).toBeVisible();
    await expect(more.locator('option:checked')).toHaveText(label);
  }
  await nav.getByRole('button', { name: 'Online library', exact: true }).click();
  await expect(more).toHaveValue('');
  await expect(projects.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(more).toBeHidden();
  await expect(nav.getByRole('button')).toHaveCount(7);
  await expect(nav.getByRole('button', { name: 'Online library' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(projects).toBeHidden();
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('guest project stays usable when sign-in options are offline, then offers them in place', async ({ page }) => {
  const fixture = new LibraryFixture(null, 'guest@example.test');
  fixture.markFrontDoorSeen = false;
  fixture.emailSignInAs = 'client';
  await fixture.install(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  let offline = true;
  await page.route('**/api/account/methods', route => offline ? route.abort('internetdisconnected') : route.fallback());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('front-door-studio').click();
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  await expect(projects.getByRole('button', { name: 'Close Projects' })).toBeFocused();
  await expect(projects.getByRole('search')).toHaveCount(0);
  await projects.getByRole('button', { name: 'Save project', exact: true }).click();
  const save = page.getByRole('dialog', { name: 'Save project', exact: true });
  await save.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(save.getByRole('button', { name: 'Save in browser' })).toBeEnabled();
  await expect(save.getByRole('textbox', { name: 'Email address' })).toHaveCount(0);
  offline = false;
  await save.getByRole('button', { name: 'Try again' }).click();
  await expect(save.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
  await expect(save.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  await expect(save.getByRole('button', { name: 'Save in browser' })).toBeEnabled();
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('guest project filters return with the first browser save and survive an empty result', async ({ page }) => {
  const fixture = await strangerAt(page, '', { email: true });
  await page.getByTestId('front-door-studio').click();
  const menu = page.getByTestId('topbar-brand');
  await menu.click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  await expect(projects.getByRole('search')).toHaveCount(0);
  await projects.getByRole('button', { name: 'Save project', exact: true }).click();
  const save = page.getByRole('dialog', { name: 'Save project', exact: true });
  await save.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(save.getByRole('textbox', { name: 'Email address' })).toHaveValue('');
  await save.getByRole('button', { name: 'Save in browser' }).click();
  await expect(save).toBeHidden();
  await menu.click();
  const search = projects.getByRole('searchbox', { name: 'Search projects' });
  await expect(search).toBeFocused();
  await expect(projects.getByTestId('projects-association')).toHaveText('Saved in this browser');
  await expect(projects.getByTestId('projects-current').getByText('Saved in browser', { exact: true })).toHaveCount(0);
  await search.fill('nonexistent123');
  await expect(projects.getByText('No projects match.', { exact: true })).toBeVisible();
  await expect(projects.getByRole('button', { name: 'List view' })).toBeVisible();
  await search.clear();
  await expect(projects.getByRole('button', { name: 'Open Untitled Project', exact: true })).toBeVisible();
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('a first visit without Web Serial offers Wi-Fi directly without a failed USB check', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { configurable: true, value: undefined }));
  await page.setViewportSize({ width: 360, height: 640 });
  await strangerAt(page);
  await page.getByTestId('front-door-studio').click();
  const main = page.locator('.card-workspace-body');
  const wifi = main.getByRole('button', { name: 'Connect over Wi-Fi' });
  await expect(wifi).toBeFocused();
  await expect(main.getByRole('button')).toHaveCount(4);
  await expect(main).toContainText('Chrome or Edge');
  await wifi.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(panel).toBeFocused();
  await expect(panel.locator('.btn.primary:visible')).toHaveText('Find card already on Wi-Fi');
  await expect(panel).not.toContainText('couldn’t verify');
  await expect(panel.getByRole('button', { name: 'Use Lightweaver setup Wi-Fi' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(wifi).toBeFocused();
});

for (const problem of ['busy', 'denied', 'occupied', 'gone'] as const) {
  test('first USB ' + problem + ' stays beside Find and lets the maker choose a port directly', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 650 });
    await page.addInitScript(fault => {
      const audit = (window as any).__firstVisit = { lists: 0, choices: 0, opens: 0 };
      const port = {
        getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
        readable: fault === 'occupied' ? {} : null,
        open: async () => {
          audit.opens++;
          throw new DOMException('Private driver detail', fault === 'gone' ? 'NotFoundError' : 'NetworkError');
        },
      };
      Object.defineProperty(navigator, 'serial', { configurable: true, value: {
        getPorts: async () => { audit.lists++; return fault === 'denied' ? [] : [port]; },
        requestPort: async () => {
          audit.choices++;
          const deny = fault === 'denied' && audit.choices === 1;
          throw new DOMException('Private chooser detail', deny ? 'SecurityError' : 'NotFoundError');
        },
      } });
    }, problem);
    const fixture = await strangerAt(page);
    await page.getByTestId('front-door-studio').click();
    const find = page.getByTestId('first-run-card-door');
    await find.click();
    const reason = { denied: /permission/, busy: /could not open/, occupied: /in use/, gone: /no longer available/ }[problem];
    const note = page.getByTestId('first-run-usb-problem');
    await expect(note).toContainText(reason, { timeout: 4000 });
    await expect(note).not.toContainText('Private');
    await expect(note).toBeInViewport({ ratio: 1 });
    await expect(find).toHaveAccessibleName('Choose USB port');
    await expect(page.getByRole('button', { name: 'Wi-Fi or firmware' })).toBeInViewport();
    await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
    await find.press('Enter');
    await expect(find).toBeEnabled();
    await expect(find).toBeFocused();
    expect(await page.evaluate(() => (window as any).__firstVisit)).toEqual({
      lists: 1, choices: problem === 'denied' ? 2 : 1, opens: ['occupied', 'denied'].includes(problem) ? 0 : 1,
    });
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(fixture.emailCodeRequests).toEqual([]);
  });
}

async function holdFirstPortChoice(page: Page) {
  await page.addInitScript(() => {
    const audit = (window as any).__firstVisit = { choices: 0, opens: 0, finish: () => {} };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => [],
      requestPort: () => new Promise(resolve => {
        audit.choices++;
        audit.finish = () => resolve({ open() { audit.opens++; throw new Error('stale choice'); } });
      }),
    } });
  });
  const fixture = await strangerAt(page, '', { email: true });
  await page.getByTestId('front-door-studio').click();
  const find = page.getByTestId('first-run-card-door');
  await expect(find).toBeFocused();
  await find.press('Enter');
  await expect(find).toHaveAttribute('aria-busy', 'true');
  await expect.poll(() => page.evaluate(() => (window as any).__firstVisit.choices)).toBe(1);
  return { find, fixture };
}

test('opening saved work cancels a pending card search without interrupting the email field', async ({ page }) => {
  const { fixture } = await holdFirstPortChoice(page);
  await page.getByRole('button', { name: 'Open saved work' }).click();
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  const email = projects.getByRole('textbox', { name: 'Email address' });
  await email.fill('example@studio.invalid');
  await page.evaluate(() => (window as any).__firstVisit.finish());
  await expect(email).toBeFocused();
  await expect(email).toHaveValue('example@studio.invalid');
  expect(await page.evaluate(() => (window as any).__firstVisit.opens)).toBe(0);
  await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('first-run-card-door')).toHaveText('Find my card');
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('the first Projects frame keeps a worker typing after leaving Find my card', async ({ page }) => {
  await page.clock.install();
  const { find, fixture } = await holdFirstPortChoice(page);
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await expect(find).toHaveAttribute('aria-busy', 'true');
  const open = page.getByRole('button', { name: 'Open saved work' });
  await open.press('Enter');
  const projects = page.getByRole('dialog', { name: 'Projects', exact: true });
  const email = projects.getByRole('textbox', { name: 'Email address' });
  await email.fill('example@studio.invali');
  await expect(email).toBeFocused();
  // Return the abandoned USB choice after typing starts but before Projects
  // gets its first frame. The next keystroke must reach the same field.
  await page.evaluate(() => (window as any).__firstVisit.finish());
  await page.clock.runFor(34);
  await expect(email).toBeFocused();
  // Only the opening frame is controlled. Restore normal frames before
  // Escape schedules the return to the button that opened Projects.
  await page.clock.resume();
  await page.keyboard.type('d');
  await expect(email).toHaveValue('example@studio.invalid');
  expect(await page.evaluate(() => (window as any).__firstVisit.opens)).toBe(0);
  await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(projects).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(fixture.emailCodeRequests).toEqual([]);
});

test('Escape while finding a first card cancels a pending chooser without a second request', async ({ page }) => {
  const { find } = await holdFirstPortChoice(page);
  await find.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop looking' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(find).toHaveText('Find my card');
  await page.evaluate(() => (window as any).__firstVisit.finish());
  await expect(find).toBeFocused();
  await expect(find).toBeEnabled();
  await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
  expect(await page.evaluate(() => {
    const { choices, opens } = (window as any).__firstVisit;
    return { choices, opens };
  })).toEqual({ choices: 1, opens: 0 });
});

// The page behind the door: one piece, five parts, two ways in. Reduced motion
// keeps the software renderer from drawing every frame while a test reads.
test.describe('the introduction page', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  const stageTop = (page: Page, stage: string, extra = 0) => page.evaluate(([name, screens]) => {
    const door = document.querySelector('.front-door') as HTMLElement;
    door.scrollTop = (door.querySelector(`[data-stage="${name}"]`) as HTMLElement).offsetTop + Number(screens) * door.clientHeight;
  }, [stage, extra] as const);

  for (const [width, height] of [[1280, 800], [768, 1024], [390, 844], [320, 568]]) {
    test(`every part is readable without sideways scrolling at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await strangerAt(page);
      const door = page.getByTestId('front-door');
      await expect(door.getByTestId('front-door-studio')).toBeInViewport({ ratio: 1 });
      await expect(door.getByRole('button', { name: 'Sign in to control my piece' })).toBeInViewport({ ratio: 1 });
      expect(await door.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      for (const [stage, title] of [
        ['draw', 'It starts as the drawing you cut from.'],
        ['place', 'Put every light where it really sits.'],
        ['color', 'Choose how it moves.'],
        ['wall', 'Hang it, and let it play.'],
      ]) {
        await stageTop(page, stage);
        await expect(door.getByRole('heading', { name: title })).toBeInViewport({ ratio: 1 });
      }
      await expect(page).toHaveURL(/\/$/);
    });
  }

  test('Sign in and Sign in to control my piece both lead to the sign-in panel', async ({ page }) => {
    await strangerAt(page);
    const door = page.getByTestId('front-door');
    const google = door.getByRole('button', { name: 'Continue with Google' });
    await expect(google).toBeVisible();
    await expect(google).not.toBeInViewport();
    await door.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(google).toBeInViewport({ ratio: 1 });
    await door.evaluate(el => { el.scrollTop = 0; });
    await door.getByRole('button', { name: 'Sign in to control my piece' }).click();
    await expect(google).toBeInViewport({ ratio: 1 });
  });

  test('a browser that cannot draw the piece still gets the whole page', async ({ page }) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext as any;
      (HTMLCanvasElement.prototype as any).getContext = function (kind: string, ...rest: any[]) {
        return kind === 'webgl2' ? null : real.call(this, kind, ...rest);
      };
    });
    await strangerAt(page);
    const door = page.getByTestId('front-door');
    await expect(door).toHaveClass(/is-picture/);
    await expect(door.getByRole('button', { name: 'Hold still' })).toHaveCount(0);
    await expect(door.getByRole('group', { name: 'Pattern' })).toHaveCount(0);
    expect((await page.request.get('/front/lit-piece.jpg')).headers()['content-type']).toContain('image/jpeg');
    await door.getByRole('button', { name: 'Open the Studio' }).click();
    await expect(page.getByTestId('room-switch')).toBeVisible();
  });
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
    // A development build can still be loading modules at DOMContentLoaded.
    // First require the failed request, then time Studio's response to it.
    const [attempt] = await Promise.all([
      page.waitForEvent('requestfailed', {
        predicate: request => new URL(request.url()).pathname === '/api/account/session' && request.method() === 'GET',
        timeout: 15_000,
      }),
      page.goto('/' + link, { waitUntil: 'domcontentloaded' }),
    ]);
    expect(attempt.failure()?.errorText).toMatch(/TIMED_OUT/i);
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

test('someone already signed in can open the welcome page by its own link and go on to the Studio', async ({ page }) => {
  await strangerAt(page, '#screen=welcome', { role: 'owner', storage: { lw_setup_skip_v1: '1' } });
  const door = page.getByTestId('front-door');
  await expect(door).toBeVisible();
  await expect(door.getByRole('button', { name: 'Continue to Studio' })).toBeVisible();
  await expect(door.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  await expect(door.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  await door.getByTestId('front-door-studio').click();
  await expect(page.getByTestId('room-switch')).toBeVisible();
  await expect(door).toHaveCount(0);
});

test('looking at the welcome page by its link does not use up a first visit', async ({ page }) => {
  await strangerAt(page, '#screen=welcome');
  await expect(page.getByTestId('front-door').getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await page.goto('about:blank');
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('front-door')).toBeVisible();
});
