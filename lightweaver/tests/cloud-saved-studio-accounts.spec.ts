import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './studioTest';
import { projectAction } from './harness/projectActions';

// Deliberately synthetic. No external request, card, personal browser,
// credentials, mail, Google or real account is involved in these tests.
const first = { username: 'paper', displayName: 'Paper Moon', role: 'owner', mustChangePassword: false };
const second = { username: 'woven', displayName: 'Woven Light', role: 'worker', mustChangePassword: false };
type Account = typeof first;

async function browserSession(context: BrowserContext, baseURL: string, active: Account | null = first, other: Account[] = []) {
  const state = {
    current: active,
    saved: [...other],
    google: 'success',
    providers: true,
    loseReply: false,
    newerChoice: null as Account | null,
    loseLogout: false,
    gatewayLogout: false,
    holdEmail: null as null | Promise<void>,
    holdLogout: null as null | Promise<void>,
    loseEmail: false,
    refuseRemember: false,
    calls: [] as { path: string, expected?: string, method: string, query: string }[],
  };
  const save = (account: Account | null) => {
    if (account && !state.saved.some(item => item.username === account.username)) state.saved.push(account);
  };
  await context.routeWebSocket(url => url.host !== new URL(baseURL).host, socket => socket.close());
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    const path = url.pathname;
    if (!path.startsWith('/api/')) return route.continue();
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });
    const error = (code: string, status: number) => json({ error: { code } }, status);
    const expected = request.headers()['x-lightweaver-account'];
    const method = request.method();
    const body = request.postData() && request.postDataJSON();
    state.calls.push({ path, expected, method, query: url.search });
    if (path === '/api/account/methods') return json({ enabled: true, google: state.providers, email: state.providers });
    if (path === '/api/account/session') return state.current ? json({ session: state.current }) : error('unauthenticated', 401);
    if (path === '/api/account/google/start') {
      if (state.google === 'success') state.current = second;
      return route.fulfill({ status: 302, headers: { location: '/?lwSignIn=' + state.google } });
    }
    if (expected !== (state.current?.username || '-') && (method !== 'GET' || expected)) return error('account_changed', 409);
    if (path === '/api/account/saved') return json({ accounts: state.saved.filter(item => item.username !== state.current?.username), limit: 3 });
    if (path === '/api/account/remember') {
      if (state.refuseRemember) return error('account_limit', 409);
      if (!state.current || body.trusted !== true) return error('invalid_request', 400);
      save(state.current);
      return json({ remembered: true });
    }
    if (path === '/api/account/email/start') return json({ accepted: true });
    if (path === '/api/account/email/verify') {
      if (body.code !== '123456') return error('invalid_code', 401);
      if (state.holdEmail) await state.holdEmail;
      state.current = state.newerChoice || second;
      if (state.loseEmail) return route.abort();
      return json({ session: second });
    }
    if (path === '/api/account/switch' || path === '/api/account/forget') {
      const target = state.saved.find(item => item.username === body.username);
      if (!target) return error('account_unavailable', 401);
      state.saved = state.saved.filter(item => item !== target);
      if (path === '/api/account/forget') return json({ removed: true });
      save(state.current);
      state.current = state.newerChoice || target;
      if (state.loseReply) return route.abort();
      return json({ session: target });
    }
    if (path === '/api/account/logout') {
      if (state.holdLogout) await state.holdLogout;
      if (state.gatewayLogout) return route.fulfill({ status: 401, contentType: 'text/html', body: 'Sign in required' });
      state.saved = body?.all ? [] : state.saved.filter(item => item.username !== state.current?.username);
      state.current = null;
      if (state.loseLogout) return route.abort();
      return json({ loggedOut: true });
    }
    if (path === '/api/library/projects' && method === 'GET') return json({ projects: [] });
    if (path === '/api/library/accounts' && method === 'GET') return json({ accounts: [] });
    if (path === '/api/library/cards' && method === 'GET') return json({ cards: [] });
    if (path === '/api/library/artworks' && method === 'GET') return json({ places: [], artworks: [] });
    return error('not_found', 404);
  });
  return state;
}

async function launch(page: Page, account: Account | null = first) {
  await page.goto('/#screen=layout');
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', account ? 'Account: ' + account.displayName : 'Sign in');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
}

async function openAccounts(page: Page) {
  await page.getByTestId('topbar-account').click();
  const panel = page.getByTestId('home-account-page');
  await expect(panel).toBeVisible();
  return panel;
}

const named = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const identity = (page: Page) => page.getByTestId('cloud-account-session');
const saved = (page: Page) => page.getByRole('region', { name: 'Accounts on this browser' });
const writes = (state: Awaited<ReturnType<typeof browserSession>>) => state.calls.filter(call => call.method === 'POST').map(call => call.path);

test('adding a sign-in shows one task and Cancel restores the unsent Owner form', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 718 });
  const state = await browserSession(context, baseURL!, first, [second]);
  await launch(page);
  const panel = await openAccounts(page);
  await panel.getByText('Manage accounts', { exact: true }).click();
  const email = panel.getByLabel('New account email');
  await email.fill('future@example.test');
  const use = named(page, 'Use another account');
  await use.click();
  await expect(named(page, 'Continue with Google')).toBeInViewport({ ratio: 1 });
  await expect(email).toBeHidden();
  await expect(named(page, 'End all sessions here')).toBeHidden();
  await expect(named(page, 'Switch to Woven Light')).toBeHidden();
  await expect(saved(page).getByLabel('Email address')).toBeVisible();
  await saved(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(use).toBeFocused();
  await expect(email).toBeVisible();
  await expect(email).toHaveValue('future@example.test');
  await expect(named(page, 'Switch to Woven Light')).toBeVisible();
  expect(writes(state)).toEqual([]);
});

test('a trusted browser can add by Google, switch back and reopen without another login', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!);
  await launch(page);
  expect(state.calls.some(call => call.path === '/api/account/saved')).toBe(false);
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Lantern at dusk');
  await page.getByTestId('project-name-input').press('Enter');
  await openAccounts(page);
  await expect(identity(page)).toContainText(first.displayName);
  await named(page, 'Use another account').click();
  await expect(saved(page)).toContainText('trusted browser');
  expect(state.calls.some(call => call.path === '/api/library/accounts')).toBe(false);
  expect(writes(state)).toEqual([]);
  await named(page, 'Continue with Google').click();
  await expect(identity(page)).toContainText(second.displayName);
  await expect(page.getByText('Manage accounts', { exact: true })).toHaveCount(0);
  expect(state.calls.find(call => call.path.endsWith('/google/start'))?.query).toBe('?add=1');
  await named(page, 'Switch to Paper Moon').click();
  await expect(identity(page)).toContainText(first.displayName);
  await expect(page.getByText('Manage accounts', { exact: true })).toBeVisible();
  await expect(named(page, 'Switch to Woven Light')).toBeVisible();
  await page.reload();
  await expect(identity(page)).toContainText(first.displayName);
  await named(page, 'Switch to Woven Light').click();
  await expect(identity(page)).toContainText(second.displayName);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('projects-panel')).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Lantern at dusk');
  expect(writes(state)).toEqual(['/api/account/remember', '/api/account/switch', '/api/account/switch']);
  expect(state.calls.filter(c => c.path.endsWith('/switch')).map(c => c.expected)).toEqual(['woven', 'paper']);
  expect(state.calls.filter(c => c.path.startsWith('/api/library/') && c.method !== 'GET')).toEqual([]);
});

test('cancelled Google returns to Account with the previous identity and draft intact', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!);
  state.google = 'error';
  await launch(page);
  await openAccounts(page);
  await named(page, 'Use another account').click();
  await named(page, 'Continue with Google').click();
  await expect(saved(page)).toContainText('Google sign-in didn’t complete');
  await expect(identity(page)).toContainText(first.displayName);
  await expect(page.getByTestId('sign-in-dialog')).toHaveCount(0);
  expect(writes(state)).toEqual(['/api/account/remember']);
  await saved(page).getByRole('button', { name: 'Cancel' }).click();
  await named(page, 'Use another account').click();
  await expect(saved(page)).not.toContainText('Google sign-in didn’t complete');
  await page.keyboard.press('Escape');
  await openAccounts(page);
  await expect(named(page, 'Use another account')).toBeVisible();
  await expect(saved(page)).not.toContainText('Google sign-in didn’t complete');
});

test('email verification is explicit and a rejected remember cannot replace the active account', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!);
  await launch(page);
  await openAccounts(page);
  await named(page, 'Use another account').click();
  await saved(page).getByLabel('Email address').fill('woven@example.test');
  await named(page, 'Email me a code').click();
  await saved(page).locator('input[autocomplete=one-time-code]').fill('123456');
  expect(writes(state)).toEqual(['/api/account/email/start']);
  state.refuseRemember = true;
  await named(page, 'Verify code').click();
  await expect(saved(page)).toContainText('Sign out of a saved account');
  await expect(identity(page)).toContainText(first.displayName);
  expect(writes(state)).toEqual(['/api/account/email/start', '/api/account/remember']);
  state.refuseRemember = false;
  await named(page, 'Verify code').click();
  await expect(identity(page)).toContainText(second.displayName);
  await expect(named(page, 'Switch to Paper Moon')).toBeVisible();
  expect(state.calls.filter(c => c.method !== 'GET').map(c => c.expected)).toEqual(['paper', 'paper', 'paper', 'paper']);
});

test('sign out does not silently resume another session, and ending all sessions removes saved access', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, first, [second]);
  await page.setViewportSize({ width: 390, height: 700 });
  await launch(page);
  await openAccounts(page);
  await expect(named(page, 'Switch to Woven Light')).toBeVisible();
  await named(page, 'Sign out').click();
  await expect(identity(page)).toHaveCount(0);
  await expect(named(page, 'Switch to Woven Light')).toBeVisible();
  expect(state.current).toBeNull();
  page.once('dialog', dialog => dialog.accept());
  await named(page, 'End all sessions here').click();
  await expect(saved(page)).toHaveCount(0);
  expect(state.saved).toEqual([]);
  await page.reload();
  await expect(named(page, 'Continue with Google')).toBeVisible();
  await expect(named(page, 'Switch to Woven Light')).toHaveCount(0);
  expect(writes(state)).toEqual(['/api/account/logout', '/api/account/logout']);
});

test('a saved account read from before sign-out cannot interrupt a successful sign-out', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, first, [second]);
  await launch(page);
  let releaseRead!: () => void;
  let releaseLogout!: () => void;
  const reading = new Promise<void>(resume => { releaseRead = resume; });
  const signingOut = new Promise<void>(resume => { releaseLogout = resume; });
  await page.route('**/api/account/saved', async route => {
    await reading;
    await route.fulfill({ status: 409, json: { error: { code: 'account_changed' } } });
  }, { times: 1 });
  state.holdLogout = signingOut;
  try {
    const read = page.waitForRequest('**/api/account/saved');
    await openAccounts(page);
    await read;
    const logout = page.waitForRequest('**/api/account/logout');
    await named(page, 'Sign out').click();
    await logout;
    const stale = page.waitForResponse('**/api/account/saved');
    releaseRead();
    await (await stale).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    releaseLogout();
    await expect(named(page, 'Continue with Google')).toBeVisible({ timeout: 3500 });
    await expect(named(page, 'Check current account')).toHaveCount(0);
    await expect(named(page, 'Switch to Woven Light')).toBeVisible();
    expect(writes(state)).toEqual(['/api/account/logout']);
  } finally {
    releaseRead();
    releaseLogout();
  }
});

test('returning to Studio recovers from one unavailable session check without signing in again', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, second, [first]);
  await page.route('**/api/account/session', route => route.fulfill({
    status: 503, json: { error: { code: 'unavailable' } },
  }), { times: 1 });
  await launch(page, second);
  await openAccounts(page);
  await expect(identity(page)).toContainText(second.displayName);
  await expect(named(page, 'Switch to ' + first.displayName)).toBeVisible();
  expect(writes(state)).toEqual([]);
  expect(state.calls.filter(call => call.path === '/api/account/session')).toHaveLength(1);
});

test('an unavailable session offers one check in Account and Online library without declaring a logout', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, first, [second]);
  let attempts = 0;
  let down = true;
  await page.route('**/api/account/session', route => {
    attempts += 1;
    return down ? route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } }) : route.fallback();
  });
  await page.goto('/#screen=layout');
  const panel = await openAccounts(page);
  const check = named(page, 'Check sign-in again');
  await expect(check).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText('Could not check your sign-in');
  await expect(page.getByTestId('home-status')).not.toContainText('Not signed in');
  await expect(page.getByTestId('topbar-account')).not.toHaveAttribute('title', 'Sign in');
  await expect(named(page, 'Continue with Google')).toHaveCount(0);
  await expect(named(page, 'Email me a code')).toHaveCount(0);
  await expect(identity(page)).toHaveCount(0);
  await expect(saved(page)).toHaveCount(0);
  await named(page, 'Online library').click();
  await expect(check).toBeVisible();
  await expect(named(page, 'Continue with Google')).toHaveCount(0);
  expect(attempts).toBe(2);
  down = false;
  await check.click();
  await expect(identity(page)).toContainText(first.displayName);
  await page.getByTestId('projects-panel').getByRole('button', { name: 'Account', exact: true }).click();
  await expect(named(page, 'Switch to ' + second.displayName)).toBeVisible();
  expect(attempts).toBe(3);
  expect(writes(state)).toEqual([]);
});

test('a failed session check in Save leaves local saving available and asks for sign-in only after a denial', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, null);
  await page.route('**/api/account/session', route => route.abort('failed'), { times: 1 });
  await page.goto('/#screen=layout');
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Could not check your sign-in');
  await projectAction(page, 'Save project');
  const save = page.getByRole('dialog', { name: 'Save project', exact: true });
  await expect(save.getByRole('button', { name: 'Save in browser' })).toBeEnabled();
  await expect(named(page, 'Continue with Google')).toHaveCount(0);
  await named(page, 'Check sign-in again').click();
  await expect(named(page, 'Continue with Google')).toBeVisible();
  await expect(named(page, 'Email me a code')).toBeVisible();
  await expect(named(page, 'Check sign-in again')).toHaveCount(0);
  expect(writes(state)).toEqual([]);
});

test.describe('project pages on a touch screen', () => {
  test.use({ hasTouch: true });

  test('Open saved work on a narrow screen keeps its local and retry actions during a session outage', async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, null);
    await page.setViewportSize({ width: 320, height: 650 });
    await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
    await page.route('**/api/account/session', route => route.abort('failed'), { times: 1 });
    await page.goto('/');
    await expect(page.getByTestId('front-door').getByRole('alert')).toContainText('Could not check your sign-in');
    await named(page, 'Open the Studio').click();
    await expect(page.getByTestId('topbar-account').locator('.is-warning')).toBeInViewport();
    await named(page, 'Open saved work').click();
    const check = named(page, 'Check sign-in again');
    await expect(check).toBeInViewport();
    expect((await check.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(named(page, 'Open file…')).toBeInViewport();
    await expect(named(page, 'Continue with Google')).toHaveCount(0);
    await check.click();
    await expect(named(page, 'Continue with Google')).toBeVisible();
    await expect(page.getByTestId('topbar-account').locator('.is-warning')).toHaveCount(0);
    expect(writes(state)).toEqual([]);
  });

  test('signed-in project pages fit a phone and keep the account and library one tap away', async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, first, [second]);
    await page.setViewportSize({ width: 320, height: 650 });
    await launch(page);
    await openAccounts(page);
    const projects = page.getByTestId('projects-panel');
    const nav = projects.getByRole('navigation', { name: 'Project libraries' });
    const more = nav.getByRole('combobox', { name: 'More project pages' });
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 650 });
      await expect(more).toBeInViewport({ ratio: 1 });
      expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(nav.getByRole('button')).toHaveText(['Recent', 'Account', 'Online library']);
      expect(await nav.evaluate(el => Math.max(el.scrollWidth - el.clientWidth,
        ...Array.from(el.querySelectorAll('button, label'), item => item.scrollWidth - item.clientWidth)))).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 320, height: 650 });
    await more.press('ArrowDown');
    await expect(projects.getByRole('heading', { level: 2, name: 'On this device', exact: true })).toBeVisible();
    for (const label of ['Files on this computer', 'Artworks and places', 'Cards', 'Archived']) {
      await more.selectOption({ label });
      await expect(projects.getByRole('heading', { level: 2, name: label, exact: true })).toBeVisible();
      await expect(more.locator('option:checked')).toHaveText(label);
    }
    await nav.getByRole('button', { name: 'Account', exact: true }).click();
    await expect(named(page, 'Switch to Woven Light')).toBeVisible();
    await expect(more).toHaveValue('');
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(more).toBeHidden();
    await expect(nav.getByRole('button')).toHaveCount(8);
    expect(writes(state)).toEqual([]);
  });
});

test('a slow first project list cannot make a verified account look empty', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, second);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/library/projects?state=active', async route => {
    await pending;
    await route.fulfill({ json: { projects: [] } });
  }, { times: 1 });
  const list = page.waitForRequest('**/api/library/projects?state=active');
  await launch(page, second);
  await list;
  await openAccounts(page);
  await named(page, 'Online library').click();
  const library = page.getByTestId('project-library-panel');
  const empty = 'Projects you save online will appear here.';
  try {
    await expect(identity(page)).toContainText(second.displayName);
    await expect(library.getByText(empty)).toHaveCount(0, { timeout: 1000 });
    await expect(library.getByText('Loading online projects…')).toBeVisible();
    await named(page, 'Archived').click();
    await expect(page.getByText('No archived projects.')).toHaveCount(0);
    await expect(page.getByText('Loading online projects…')).toBeVisible();
    await named(page, 'Online library').click();
  } finally {
    release();
  }
  await expect(library.getByText(empty)).toBeVisible();
  await expect(library.getByText('Loading online projects…')).toHaveCount(0);
  expect(writes(state)).toEqual([]);
});

for (const outage of ['unavailable', 'incomplete', 'stalled'] as const) {
  test('a verified switch keeps its identity and a retry when the project list is ' + outage, async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, first, [second]);
    await launch(page);
    const panel = await openAccounts(page);
    await expect(named(page, 'Switch to Woven Light')).toBeVisible();
    await page.route('**/api/library/projects?state=active', route => {
      if (outage === 'stalled') return;
      if (outage === 'incomplete') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"projects":[' });
      return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Try later.' } } });
    }, { times: 1 });
    const list = page.waitForRequest('**/api/library/projects?state=active');
    await named(page, 'Switch to Woven Light').click();
    await list;
    const retry = panel.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible({ timeout: outage === 'stalled' ? 16500 : 3000 });
    await expect(identity(page)).toContainText(second.displayName);
    await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Account: Woven Light');
    await expect(page.getByTestId('home-status')).toContainText('Library unavailable');
    await expect(named(page, 'Continue with Google')).toHaveCount(0);
    await expect(named(page, 'Sign out')).toBeEnabled();
    await expect(named(page, 'Switch to Paper Moon')).toBeVisible();
    if (outage === 'stalled') {
      await named(page, 'Sign out').click();
      await expect(named(page, 'Continue with Google')).toBeVisible();
      expect(state.current).toBeNull();
      expect(writes(state)).toEqual(['/api/account/switch', '/api/account/logout']);
    } else {
      await named(page, 'Online library').click();
      const library = page.getByTestId('project-library-panel');
      await expect(library).toContainText('You’re still signed in.');
      await expect(library.getByRole('searchbox')).toHaveCount(0);
      await named(page, 'Archived').click();
      await expect(page.getByText('No archived projects.', { exact: true })).toHaveCount(0);
      await expect(page.getByText('The online library is unavailable', { exact: true })).toBeVisible();
      const restored = page.waitForResponse('**/api/library/projects?state=active');
      await named(page, 'Try again').click();
      expect((await restored).ok()).toBe(true);
      await expect(named(page, 'Try again')).toBeHidden();
      await expect(identity(page)).toContainText(second.displayName);
      await expect(page.getByText('No archived projects.', { exact: true })).toBeVisible();
      expect(writes(state)).toEqual(['/api/account/switch']);
    }
  });
}

for (const status of [401, 403]) {
  test('a rejected library read after a switch cannot retain signed-in controls for HTTP ' + status, async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, first, [second]);
    await launch(page);
    await openAccounts(page);
    await expect(named(page, 'Switch to Woven Light')).toBeVisible();
    await page.route('**/api/library/projects?state=active', route => route.fulfill({
      status, json: { error: { code: status === 401 ? 'unauthenticated' : 'forbidden' } },
    }), { times: 1 });
    const list = page.waitForResponse('**/api/library/projects?state=active');
    await named(page, 'Switch to Woven Light').click();
    expect((await list).status()).toBe(status);
    await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Sign in');
    await expect(identity(page)).toHaveCount(0);
    await expect(named(page, 'Sign out')).toHaveCount(0);
    await expect(page.getByText('You’re still signed in.', { exact: false })).toHaveCount(0);
    expect(writes(state)).toEqual(['/api/account/switch']);
  });
}

for (const active of ['unavailable', 'stalled'] as const) {
  test('the archived list denial takes priority when the active list is ' + active + ' after a switch', async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, first, [second]);
    await launch(page);
    await openAccounts(page);
    await expect(named(page, 'Switch to Woven Light')).toBeVisible();
    const outage = active === 'unavailable' ? page.waitForResponse('**/api/library/projects?state=active') : null;
    await page.route('**/api/library/projects?state=*', async route => {
      if (route.request().url().endsWith('state=active')) {
        if (active === 'stalled') return;
        return route.fulfill({ status: 503, json: { error: { code: 'library_unavailable' } } });
      }
      if (outage) await (await outage).finished();
      await route.fulfill({ status: 401, json: { error: { code: 'unauthenticated' } } });
    });
    const denied = page.waitForResponse('**/api/library/projects?state=archived');
    await named(page, 'Switch to Woven Light').click();
    if (outage) expect((await outage).status()).toBe(503);
    expect((await denied).status()).toBe(401);
    await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Sign in', { timeout: 4000 });
    await expect(identity(page)).toHaveCount(0);
    await expect(named(page, 'Sign out')).toHaveCount(0);
    expect(writes(state)).toEqual(['/api/account/switch']);
  });
}

test('switching in another tab pauses the old tab until its worker checks the account', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, first, [second]);
  await launch(page);
  const other = await context.newPage();
  await launch(other);
  await openAccounts(other);
  await named(other, 'Switch to Woven Light').click();
  await expect(identity(other)).toContainText(second.displayName);
  const notice = page.getByTestId('workspace-notice');
  await expect(notice).toContainText('Account changed');
  await notice.getByRole('button', { name: 'Check account' }).click();
  await expect(identity(page)).toContainText(second.displayName);
  expect(writes(state)).toEqual(['/api/account/switch']);
  await other.close();
});

test('lost switch response requires a read before any retry', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, first, [second]);
  state.loseReply = true;
  await launch(page);
  await openAccounts(page);
  await named(page, 'Switch to Woven Light').click();
  await expect(named(page, 'Check current account')).toBeVisible();
  expect(state.current).toEqual(second);
  await named(page, 'Check current account').click();
  await expect(identity(page)).toContainText(second.displayName);
  expect(writes(state)).toEqual(['/api/account/switch']);
});

for (const route of ['switch', 'email']) {
  test(`a late ${route} reply cannot open the library of a newer selection`, async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, first, route === 'switch' ? [second] : []);
    state.newerChoice = { ...first, username: 'other', displayName: 'Someone Else' };
    await launch(page);
    await openAccounts(page);
    if (route === 'switch') {
      await named(page, 'Switch to Woven Light').click();
    } else {
      await named(page, 'Use another account').click();
      await saved(page).getByLabel('Email address').fill('woven@example.test');
      await named(page, 'Email me a code').click();
      await saved(page).locator('input[autocomplete=one-time-code]').fill('123456');
      await named(page, 'Verify code').click();
    }
    await expect(named(page, 'Check current account')).toBeVisible();
    expect(state.calls.filter(c => c.expected === 'other' && c.path.startsWith('/api/library/'))).toEqual([]);
    await named(page, 'Check current account').click();
    await expect(identity(page)).toContainText('Someone Else');
  });
}

test('an interrupted sign out does not leave a false signed-in indicator', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!);
  state.loseLogout = true;
  await launch(page);
  await openAccounts(page);
  await named(page, 'Sign out').click();
  await expect(named(page, 'Check current account')).toBeVisible();
  await named(page, 'Check current account').click();
  await expect(named(page, 'Continue with Google')).toBeVisible();
  expect(writes(state)).toEqual(['/api/account/logout']);
});

test('a narrow screen distinguishes identical names and only removes the chosen saved account', async ({ page, context, baseURL }) => {
  const twin = { ...second, username: 'light' };
  const state = await browserSession(context, baseURL!, first, [second, twin]);
  await page.setViewportSize({ width: 320, height: 640 });
  await launch(page);
  await openAccounts(page);
  await expect(named(page, 'Switch to Woven Light @woven')).toBeVisible();
  await expect(named(page, 'Switch to Woven Light @light')).toBeVisible();
  await expect.poll(() => saved(page).evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  page.once('dialog', dialog => dialog.dismiss());
  await named(page, 'Remove Woven Light @light from this browser').click();
  expect(writes(state)).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await named(page, 'Remove Woven Light @light from this browser').click();
  await expect(named(page, 'Switch to Woven Light @light')).toHaveCount(0);
  expect(state.saved).toEqual([second]);
  expect(writes(state)).toEqual(['/api/account/forget']);
});

async function editGhostDraft(page: Page) {
  await page.getByTestId('project-name-edit').click();
  const input = page.getByTestId('project-name-input');
  await input.fill('Keep this in the browser');
  await input.press('Enter');
  await expect(page.getByTestId('project-name-edit')).toHaveText('Keep this in the browser');
}

for (const path of ['saved sign-in', 'changed account']) {
  test(`a guest draft needs explicit Save online when choosing a ${path}`, async ({ page, context, baseURL }) => {
    const state = await browserSession(context, baseURL!, null, [second]);
    await page.clock.install();
    await launch(page, null);
    await editGhostDraft(page);
    await page.clock.runFor(2000);
    await openAccounts(page);
    await expect(named(page, 'Switch to Woven Light')).toBeVisible();
    if (path === 'changed account') state.current = second;
    await named(page, 'Switch to Woven Light').click();
    if (path === 'changed account') await named(page, 'Check current account').click();
    await expect(identity(page)).toContainText(second.displayName);
    await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
    await page.clock.runFor(5000);
    expect(writes(state)).toEqual(['/api/account/switch']);
    await page.reload();
    await expect(identity(page)).toContainText(second.displayName);
    await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
    await page.clock.runFor(5000);
    expect(writes(state)).toEqual(['/api/account/switch']);
    await expect(page.getByTestId('projects-association')).toContainText('Automatic online saving is off');
  });
}

test('a gateway cannot confirm sign out on behalf of Studio', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, first, [second]);
  state.gatewayLogout = true;
  await launch(page);
  await openAccounts(page);
  page.once('dialog', dialog => dialog.accept());
  await named(page, 'End all sessions here').click();
  await expect(page.getByText('Couldn’t confirm sign out', { exact: true })).toBeVisible();
  await named(page, 'Check current account').click();
  await expect(identity(page)).toContainText(first.displayName);
  await expect(named(page, 'Switch to Woven Light')).toBeVisible();
  expect(writes(state)).toEqual(['/api/account/logout']);
});

test('during email verification conflicting actions are disabled and a lost reply can be checked once', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!);
  state.loseEmail = true;
  let finish!: () => void;
  state.holdEmail = new Promise(resolve => { finish = resolve; });
  await launch(page);
  await openAccounts(page);
  await named(page, 'Use another account').click();
  await saved(page).getByLabel('Email address').fill('woven@example.test');
  await named(page, 'Email me a code').click();
  await saved(page).locator('input[autocomplete=one-time-code]').fill('123456');
  await named(page, 'Verify code').click();
  try {
    await expect.poll(() => writes(state).at(-1)).toBe('/api/account/email/verify');
    await expect(saved(page).getByRole('button', { name: 'Cancel' })).toBeDisabled({ timeout: 3000 });
    await expect(named(page, 'Sign out')).toBeDisabled();
  } finally {
    finish();
  }
  await expect(named(page, 'Check current account')).toBeVisible();
  await named(page, 'Check current account').click();
  await expect(identity(page)).toContainText(second.displayName);
  expect(writes(state)).toEqual(['/api/account/email/start', '/api/account/remember', '/api/account/email/verify']);
});

test('a previously verified account is usable while providers are unavailable', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, null, [second]);
  state.providers = false;
  await launch(page, null);
  await openAccounts(page);
  await expect(named(page, 'End all sessions here')).toBeVisible();
  await named(page, 'Switch to Woven Light').click();
  await expect(identity(page)).toContainText(second.displayName);
  await expect(named(page, 'Use another account')).toHaveCount(0);
  expect(writes(state)).toEqual(['/api/account/switch']);
});

test('switching through Your pieces keeps one Account view and one way back', async ({ page, context, baseURL }) => {
  const customer = { ...second, role: 'customer' };
  const state = await browserSession(context, baseURL!, first, [customer]);
  await launch(page);
  await openAccounts(page);
  await named(page, 'Switch to Woven Light').click();
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Your account' })).toBeVisible();
  await expect(identity(page)).toContainText('Art Owner');
  await expect(page.getByTestId('projects-panel')).toHaveCount(0);
  await expect(page.getByText('Manage accounts', { exact: true })).toHaveCount(0);
  await named(page, 'Switch to Paper Moon').click();
  await expect(page.getByText('Manage accounts', { exact: true })).toBeVisible();
  await expect(identity(page)).toHaveCount(1);
  await expect(identity(page)).toContainText('Paper Moon');
  await expect(page.getByTestId('sign-in-dialog')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(identity(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#screen=layout$/);
  expect(writes(state)).toEqual(['/api/account/switch', '/api/account/switch']);
});

test('a narrow Your pieces shows the account and opens the full Owner view after a switch', async ({ page, context, baseURL }) => {
  const customer = { ...second, role: 'customer', displayName: 'Northern Lights and Handmade Glass Panels Workshop' };
  const state = await browserSession(context, baseURL!, customer, [first]);
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/#screen=pieces');
  const head = page.getByTestId('your-pieces').getByRole('heading', { name: 'Your pieces', exact: true });
  await expect(head).toBeVisible();
  const who = page.getByTestId('your-pieces').getByText(customer.displayName, { exact: true });
  await expect(who).toBeInViewport({ ratio: 1 });
  expect(await who.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByTestId('topbar-account').click();
  await expect(identity(page)).toContainText('Art Owner');
  await named(page, 'Switch to Paper Moon').click();
  await expect(page.getByText('Manage accounts', { exact: true })).toBeVisible();
  await expect(identity(page)).toHaveCount(1);
  await expect(page.getByTestId('sign-in-dialog')).toHaveCount(0);
  await page.goBack();
  await expect(identity(page)).toHaveCount(0);
  await expect(page.getByTestId('your-pieces')).toHaveCount(0);
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Account: Paper Moon');
  expect(writes(state)).toEqual(['/api/account/switch']);
});

test('an art owner who cancels another sign-in sees the reason in their own dialog', async ({ page, context, baseURL }) => {
  const customer = { ...second, role: 'customer' };
  const state = await browserSession(context, baseURL!, customer);
  state.google = 'error';
  await page.goto('/#screen=pieces');
  await expect(page.getByTestId('your-pieces')).toBeVisible();
  await page.getByTestId('topbar-account').click();
  await named(page, 'Use another account').click();
  await named(page, 'Continue with Google').click();
  const dialog = page.getByTestId('sign-in-dialog');
  await expect(dialog).toContainText('Google sign-in didn’t complete');
  await expect(dialog).toContainText(customer.displayName);
  await expect(page.getByTestId('home-account-page')).toHaveCount(0);
  await named(page, 'Done').click();
  await expect(dialog).toHaveCount(0);
  await page.getByTestId('topbar-account').click();
  await expect(dialog).toContainText('Use another account');
  await expect(dialog).not.toContainText('Google sign-in didn’t complete');
  expect(writes(state)).toEqual(['/api/account/remember']);
});

test('an invitation email cannot replace a different account that just signed in', async ({ page, context, baseURL }) => {
  const state = await browserSession(context, baseURL!, null);
  await page.goto('/#screen=pieces&plate=AR-ABCD2345');
  const gate = page.getByTestId('owner-sign-in');
  await gate.getByRole('textbox', { name: 'Your email' }).fill('woven@example.test');
  await gate.getByRole('button', { name: 'Send my code' }).click();
  await gate.getByRole('textbox', { name: 'Six digit code' }).fill('123456');
  state.current = first;
  await gate.getByRole('button', { name: 'Open my piece' }).click();
  await expect(page.getByTestId('pieces-session-problem')).toBeVisible();
  expect(state.current).toEqual(first);
  expect(state.calls.filter(call => call.path.includes('/email/')).map(call => call.expected)).toEqual(['-', '-']);
  expect(page.url()).toContain('plate=AR-ABCD2345');
});
