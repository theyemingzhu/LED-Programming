import { expect, test, type Page, type Route } from '@playwright/test';
import { projectAction } from './harness/projectActions';
import { openAccount } from './harness/canvasView';

const session = { username: 'member', displayName: 'Studio member', role: 'worker', mustChangePassword: false };

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, json: body });
}

async function installSignInFixture(page: Page, options: { cancelGoogle?: boolean; owner?: boolean; wrongAccount?: boolean; staffAccount?: boolean } = {}) {
  // The sign-in redirect, directory and account actions all stay in the fixture.
  await page.context().route(url => url.hostname !== 'localhost', route => route.abort('connectionrefused'));
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true }));
  let signedIn = options.owner === true;
  const activeSession = options.owner ? { ...session, role: 'owner' } : session;
  const accounts: Array<{ id: string; role: string; [key: string]: unknown }> = options.staffAccount ? [{
    id: 'account-crew', username: 'crew-member', displayName: 'Crew member', email: 'crew@example.test', role: 'worker',
    status: 'active', mustChangePassword: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    fromStaffList: true,
  }, {
    id: 'account-hand', username: 'hand-made', displayName: 'Hand made', email: 'hand@example.test', role: 'worker',
    status: 'active', mustChangePassword: false, createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z',
  }] : [];
  const requests: Array<{ path: string; body?: unknown }> = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname: path } = new URL(request.url());
    if (path.startsWith('/api/account/') || path.startsWith('/api/library/')) {
      requests.push({ path, body: request.postData() ? request.postDataJSON() : undefined });
    }
    if (path === '/api/account/methods') return json(route, { enabled: true, google: true, email: true });
    if (path === '/api/account/session') {
      return signedIn ? json(route, { session: activeSession }) : json(route, { error: { code: 'unauthenticated' } }, 401);
    }
    if (path === '/api/account/email/start') return json(route, { accepted: true });
    if (path === '/api/account/email/verify') {
      if (request.postDataJSON().code !== '123456') {
        return json(route, { error: { code: 'invalid_code' } }, 401);
      }
      signedIn = true;
      return json(route, { session });
    }
    if (path === '/api/account/google/start') {
      signedIn = !options.cancelGoogle && !options.wrongAccount;
      const outcome = options.wrongAccount ? 'not-approved' : signedIn ? 'success' : 'error';
      return route.fulfill({ status: 302, headers: { location: `/?lwSignIn=${outcome}` } });
    }
    if (path === '/api/library/projects') return json(route, { projects: [] });
    if (path === '/api/library/access-requests') return json(route, { requests: [] });
    if (path === '/api/library/accounts') {
      if (request.method() !== 'POST') return json(route, { accounts });
      const account = { ...request.postDataJSON(), id: 'account-new', username: 'added-member', status: 'active',
        mustChangePassword: false, createdAt: '2026-11-17T00:00:00Z', updatedAt: '2026-11-17T00:00:00Z' };
      if (account.role === 'admin') Object.assign(account, { role: 'worker', studioAdmin: true });
      accounts.push(account);
      return json(route, { account }, 201);
    }
    if (path.endsWith('/role') && request.method() === 'POST') {
      const account = accounts.find(item => item.id === path.split('/').at(-2));
      if (!account) return json(route, { error: { code: 'not_found' } }, 404);
      account.studioAdmin = request.postDataJSON().role === 'admin';
      account.role = account.studioAdmin ? 'worker' : request.postDataJSON().role;
      return json(route, { account });
    }
    if (path.endsWith('/assignments')) return json(route, { assignments: [] });
    if (path === '/api/library/session') return json(route, { session: { email: 'legacy@example.test', role: 'owner' } });
    return json(route, { error: { code: 'not_found' } }, 404);
  });
  return requests;
}

async function renameDraft(page: Page, name: string) {
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill(name);
  await page.getByTestId('project-name-input').press('Enter');
}

test('local save is available before email verification opens the private library', async ({ page }, testInfo) => {
  const requests = await installSignInFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=layout');
  await renameDraft(page, 'Local canvas');
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save in browser' }).click();
  const saved = page.getByTestId('workspace-notice');
  await expect(saved).toContainText('Local canvas saved in browser library');
  await saved.getByRole('button', { name: 'Dismiss notice' }).click();

  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await expect(projects.getByRole('button', { name: 'Open Local canvas' })).toBeVisible();
  const onlineShortcut = projects.getByRole('button', { name: 'Online library', exact: true });
  await expect(onlineShortcut).toBeInViewport();
  const projectPreview = testInfo.outputPath('projects-shortcut-390px.png');
  await page.screenshot({ path: projectPreview });
  await onlineShortcut.click();
  const library = projects.getByTestId('project-library-panel');
  const signIn = library.locator('.studio-sign-in');
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
  await expect(signIn.getByRole('button', { name: 'Continue with Google' })).toBeInViewport();
  await expect(signIn.getByRole('button', { name: 'Create owner account' })).toHaveCount(0);
  await expect(signIn.getByLabel('Password')).toHaveCount(0);
  const signInPreview = testInfo.outputPath('passwordless-390px.png');
  await page.screenshot({ path: signInPreview });
  await testInfo.attach('passwordless phone options', { path: signInPreview, contentType: 'image/png' });
  // Email is available directly in the library.
  await signIn.getByLabel('Email address').fill('member@example.test');
  await signIn.getByRole('button', { name: 'Email me a code' }).click();
  await expect(signIn.getByLabel('Sign-in code')).toBeVisible();
  await signIn.getByLabel('Sign-in code').fill('000000');
  await signIn.getByRole('button', { name: 'Verify code' }).click();
  await expect(signIn.getByRole('alert')).toContainText('code');
  await signIn.getByLabel('Sign-in code').fill('123456');
  await signIn.getByRole('button', { name: 'Verify code' }).click();
  // After sign-in a phone shows the library itself; signing out is on the Account page.
  await expect(signIn).toHaveCount(0);
  await expect(library).toBeVisible();
  await expect(library.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  await projects.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(projects.getByRole('button', { name: 'Sign out' })).toBeInViewport();
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', /^Account: /);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Local canvas');
  expect(requests.map(entry => entry.path)).not.toContain('/api/library/session');
  expect(requests.filter(entry => entry.path === '/api/account/email/verify').map(entry => entry.body))
    .toEqual([{ email: 'member@example.test', code: '000000' }, { email: 'member@example.test', code: '123456' }]);
  await testInfo.attach('signed-in narrow Studio', { body: await page.screenshot(), contentType: 'image/png' });
});

test('Google return reopens Projects and restores the edited draft and route', async ({ page }) => {
  const requests = await installSignInFixture(page);
  await page.goto('/#screen=layout');
  await renameDraft(page, 'Draft before Google');
  await page.getByTestId('topbar-brand').click();
  await page.getByRole('button', { name: 'Online library', exact: true }).click();
  await page.getByTestId('project-library-panel').getByRole('button', { name: 'Continue with Google' }).click();
  // Begun from Projects, so Projects is where it lands.
  await expect(page.getByRole('dialog', { name: 'Projects' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Draft before Google');
  // The screen is restored, with Home open on the Online library over it.
  await expect(page).toHaveURL(/\/#screen=layout&home=online$/);
  expect(requests.map(entry => entry.path)).toContain('/api/account/google/start');
  expect(requests.map(entry => entry.path)).not.toContain('/api/library/session');
});

test('a cancelled Google sign-in returns to the same draft with another sign-in option', async ({ page }) => {
  await installSignInFixture(page, { cancelGoogle: true });
  await page.goto('/#screen=layout');
  await renameDraft(page, 'Keep this draft');
  await page.getByTestId('topbar-brand').click();
  await page.getByRole('button', { name: 'Online library', exact: true }).click();
  await page.getByTestId('project-library-panel').getByRole('button', { name: 'Continue with Google' }).click();
  const signIn = page.getByRole('dialog', { name: 'Sign in' });
  await expect(signIn.getByRole('alert')).toContainText('Google sign-in');
  await expect(signIn.getByRole('button', { name: 'Email me a code' })).toBeVisible();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Keep this draft');
});

test('a Google account that is not set up for Studio is named, and the draft stays', async ({ page }) => {
  await installSignInFixture(page, { wrongAccount: true });
  await page.goto('/#screen=layout');
  await renameDraft(page, 'Wrong account draft');
  await page.getByTestId('topbar-brand').click();
  await page.getByRole('button', { name: 'Online library', exact: true }).click();
  await page.getByTestId('project-library-panel').getByRole('button', { name: 'Continue with Google' }).click();
  const signIn = page.getByTestId('project-library-panel');
  await expect(signIn.getByRole('alert')).toContainText('isn’t set up for this Studio');
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
  await expect(signIn.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Wrong account draft');
});

test('a signed-in owner opening Projects lands on the online library', async ({ page }) => {
  await installSignInFixture(page, { owner: true });
  const sessionRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/account/session');
  await page.goto('/#screen=layout');
  await sessionRead;
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Online library', exact: true }).click();
  await expect(projects.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(projects.getByTestId('project-library-panel')).toBeVisible();
  // Who is signed in leads the library, before the project list.
  await expect(projects.getByTestId('cloud-account-session')).toContainText('Signed in as');
});

test('owners add a buyer by email without a temporary password', async ({ page }) => {
  const requests = await installSignInFixture(page, { owner: true });
  await page.goto('/#screen=layout');
  await page.getByTestId('topbar-brand').click();
  await page.getByTestId('projects-panel').getByRole('button', { name: 'Account', exact: true }).click();
  const library = page.getByTestId('home-account-page');
  await library.getByText('Manage accounts', { exact: true }).click();
  await library.getByRole('button', { name: 'Art Owners', exact: true }).click();
  await expect(library.getByLabel('New account email')).toBeVisible();
  await library.getByLabel('New account email').fill('buyer@example.test');
  await library.getByLabel('New account display name').fill('Artwork buyer');
  await expect(library.getByLabel('New account role')).toHaveValue('customer');
  await library.getByRole('button', { name: 'Add account' }).click();
  const account = library.getByTestId('account-row');
  await expect(account).toContainText('buyer@example.test');
  await expect(library.getByLabel('Temporary password')).toHaveCount(0);
  await expect(library.getByRole('button', { name: 'Reset password' })).toHaveCount(0);
  expect(requests.find(entry => entry.path === '/api/library/accounts' && entry.body)?.body)
    .toEqual({ email: 'buyer@example.test', displayName: 'Artwork buyer', role: 'customer' });
});

async function ownerPage(page: Page) {
  await page.goto('/#screen=layout');
  await openAccount(page);
  const panel = page.getByTestId('home-account-page');
  await expect(panel.getByRole('heading', { name: 'Manage accounts' })).toBeVisible();
  await panel.getByText('Manage accounts', { exact: true }).click();
  return panel;
}

test('an owner can preapprove by email and select the public link if clipboard access is unavailable', async ({ page }) => {
  const calls = await installSignInFixture(page, { owner: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await ownerPage(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new Error('unavailable'); } },
  }));
  await panel.getByLabel('New account email').fill('crew@example.test');
  await expect(panel.getByLabel('New account display name')).not.toHaveAttribute('required');
  await panel.getByRole('button', { name: 'Add account' }).click();
  const copy = panel.getByRole('button', { name: 'Copy sign-in link' });
  await expect(copy).toBeVisible();
  await copy.click();
  const url = panel.getByLabel('Copy this sign-in link');
  await expect(url).toHaveValue('https://led.mandalacodes.com/#screen=layout&home=online');
  await expect(url).not.toBeEditable();
  await expect(panel).not.toContainText('Link copied');
  await url.focus();
  await expect.poll(() => url.evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!)).toBe((await url.inputValue()).length);
  expect(calls.filter(item => item.body)).toEqual([{
    path: '/api/library/accounts', body: { email: 'crew@example.test', displayName: 'crew', role: 'worker' },
  }]);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('worker-copy-manually.png') });
});

test('owner creation checks the exact email, respects Google-only sign-in and resets the next role', async ({ page }) => {
  const calls = await installSignInFixture(page, { owner: true });
  await page.route('**/api/account/methods', route => json(route, { enabled: true, google: true, email: false }));
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await ownerPage(page);
  await expect(panel).not.toContainText(/request.*code/i, { timeout: 2000 });
  const email = 'first.member@example.test';
  await panel.getByLabel('New account email').fill(email);
  await panel.getByLabel('New account display name').fill('First member');
  const role = panel.getByLabel('New account role');
  await expect(role.getByRole('option', { name: 'Owner', exact: true })).toHaveCount(1);
  await role.selectOption('owner');
  const add = panel.getByRole('button', { name: 'Add account' });
  const dialogs: string[] = [];
  page.on('dialog', async dialog => {
    dialogs.push(dialog.message());
    if (dialogs.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await add.click();
  expect(dialogs[0]).toContain(email);
  expect(calls.filter(item => item.body)).toHaveLength(0);
  await add.click();
  const row = panel.getByTestId('account-row').filter({ hasText: email });
  await expect(row.getByRole('combobox')).toHaveValue('owner');
  await expect(row).toContainText('active');
  await expect(role).toHaveValue('worker');
  await expect(panel).toContainText(`${email} · Owner · active`);
  await expect(panel.getByRole('button', { name: 'Copy sign-in link' })).toHaveCount(0);
  expect(calls.filter(item => item.body)).toEqual([{
    path: '/api/library/accounts', body: { email, displayName: 'First member', role: 'owner' },
  }]);
  // Home stays open on the account page through a reload.
  await page.reload();
  await panel.getByText('Manage accounts', { exact: true }).click();
  await expect(row.getByRole('combobox')).toHaveValue('owner');
});

test('an admin role change keeps the promoted account visible under a worker filter', async ({ page }) => {
  const calls = await installSignInFixture(page, { owner: true, staffAccount: true });
  const panel = await ownerPage(page);
  await panel.getByRole('button', { name: 'Workers' }).click();
  const row = panel.getByTestId('account-row').filter({ hasText: 'hand@example.test' });
  const role = row.getByRole('combobox');
  const prompts: string[] = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await role.selectOption('owner');
  expect(prompts[0]).toContain('hand@example.test');
  expect(calls.filter(call => call.body)).toEqual([]);
  await expect(role).toHaveValue('worker');
  await role.selectOption('owner');
  await expect(row).toBeVisible();
  await expect(role).toHaveValue('owner');
  await expect(panel).toContainText('hand@example.test · Owner · active');
  await expect(panel.getByRole('button', { name: 'All accounts' })).toHaveAttribute('aria-pressed', 'true');
  expect(calls.filter(call => call.body)).toEqual([{ path: '/api/library/accounts/account-hand/role', body: { role: 'owner' } }]);
});

for (const failure of ['network', 'missing row'] as const) {
  test(`an accepted account change with a failed refresh offers a read-only retry, ${failure}`, async ({ page }) => {
    const calls = await installSignInFixture(page, { owner: true });
    let reads = 0;
    await page.route('**/api/library/accounts', route => {
      if (route.request().method() === 'GET' && ++reads === 2) {
        return failure === 'network' ? route.abort() : json(route, { accounts: [] });
      }
      return route.fallback();
    });
    const panel = await ownerPage(page);
    await expect.poll(() => reads).toBe(1);
    await panel.getByLabel('New account email').fill('helper@example.test');
    await panel.getByLabel('New account display name').fill('Helper');
    const add = panel.getByRole('button', { name: 'Add account' });
    await add.click();
    await expect.poll(() => reads).toBe(2);
    await expect(panel).toContainText('could not verify', { timeout: 2500 });
    await expect(panel).not.toContainText('Added helper');
    await expect(panel.getByRole('button', { name: 'Copy sign-in link' })).toHaveCount(0);
    await expect(add).toBeDisabled();
    await panel.getByRole('button', { name: 'Refresh accounts' }).click();
    await expect(panel).toContainText('helper@example.test · Worker · active');
    await expect(panel.getByRole('button', { name: 'Copy sign-in link' })).toBeVisible();
    await expect(panel.getByTestId('account-row')).toContainText('helper@example.test');
    await expect(add).toBeEnabled();
    expect(calls.filter(item => item.body)).toHaveLength(1);
  });
}

test('an existing address stays in its own role when a filtered add is rejected', async ({ page }) => {
  const calls = await installSignInFixture(page, { owner: true, staffAccount: true });
  const panel = await ownerPage(page);
  let attempts = 0;
  await page.route('**/api/library/accounts', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    attempts++;
    return json(route, { error: { code: 'email_taken', message: 'Account exists.' } }, 409);
  });
  await panel.getByRole('button', { name: 'Art Owners' }).click();
  await panel.getByLabel('New account email').fill('HAND@example.test');
  await panel.getByLabel('New account display name').fill('A different name');
  await panel.getByRole('button', { name: 'Add account' }).click();
  await expect(panel).toContainText('already has an account');
  await expect(panel.getByRole('button', { name: 'All accounts' })).toHaveAttribute('aria-pressed', 'true');
  const row = panel.getByTestId('account-row').filter({ hasText: 'hand@example.test' });
  await expect(row.getByRole('combobox')).toHaveValue('worker');
  await expect(row).toContainText('Hand made');
  expect(attempts).toBe(1);
  expect(calls.filter(call => call.body)).toHaveLength(0);
});

for (const failure of ['network', 'broken response', 'stalled'] as const) {
  test(`an account change offers a refresh before any second write after ${failure}`, async ({ page }) => {
    const calls = await installSignInFixture(page, { owner: true, staffAccount: true });
    const panel = await ownerPage(page);
    let writes = 0;
    await page.route('**/api/library/accounts/account-hand/role', route => {
      writes++;
      if (failure === 'stalled') return;
      if (failure === 'broken response') return json(route, { account: {} });
      return route.abort();
    });
    const select = panel.getByTestId('account-row').filter({ hasText: 'hand@example.test' }).getByRole('combobox');
    await select.selectOption('customer');
    await expect(panel).toContainText('could not confirm', { timeout: failure === 'stalled' ? 16000 : 3000 });
    await expect(select).toBeDisabled();
    await panel.getByRole('button', { name: 'Refresh accounts' }).click();
    await expect(select).toBeEnabled();
    await expect(select).toHaveValue('worker');
    expect(writes).toBe(1);
    expect(calls.filter(call => call.body)).toHaveLength(0);
  });
}

test('a stalled account directory offers a read-only refresh before enabling changes', async ({ page }) => {
  const calls = await installSignInFixture(page, { owner: true, staffAccount: true });
  await page.route('**/api/library/accounts', () => {}, { times: 1 });
  const panel = await ownerPage(page);
  const refresh = panel.getByRole('button', { name: 'Refresh accounts' });
  await expect(refresh).toBeEnabled({ timeout: 10000 });
  await expect(panel.getByRole('button', { name: 'Add account' })).toBeDisabled();
  await refresh.click();
  await expect(panel.getByTestId('account-row').filter({ hasText: 'hand@example.test' }).getByRole('combobox')).toBeEnabled();
  expect(calls.filter(call => call.body)).toHaveLength(0);
});

test('an account that came from the staff list says so and points removal to the list', async ({ page }) => {
  await installSignInFixture(page, { owner: true, staffAccount: true });
  await page.goto('/#screen=layout');
  await page.getByTestId('topbar-brand').click();
  await page.getByTestId('projects-panel').getByRole('button', { name: 'Account', exact: true }).click();
  const library = page.getByTestId('home-account-page');
  await library.getByText('Manage accounts', { exact: true }).click();
  await library.getByRole('button', { name: 'Workers', exact: true }).click();
  await expect(library.getByLabel('New account role')).toHaveValue('worker');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(library.getByRole('button', { name: 'Add account' })).toBeVisible();
  const rows = library.getByTestId('account-row');
  await expect(rows).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('worker-phone.png') });
  const crew = rows.filter({ hasText: 'crew@example.test' });
  await expect(crew).toContainText('From the staff list');
  await expect(crew.getByTestId('staff-list-removal-note')).toContainText('take them off the staff list');
  const byHand = rows.filter({ hasText: 'hand@example.test' });
  await expect(byHand).not.toContainText('From the staff list');
  await expect(byHand.getByTestId('staff-list-removal-note')).toHaveCount(0);
});

test('the top bar opens Account, and a Google return lands on the same screen', async ({ page }) => {
  await installSignInFixture(page);
  await page.goto('/#screen=layout');
  await renameDraft(page, 'Top bar draft');
  await openAccount(page);
  const signIn = page.getByTestId('home-account-page');
  await expect(signIn).toContainText('To open “Top bar draft” on another computer, sign in and save it online.');
  await expect(signIn).not.toContainText('Your draft stays');
  await signIn.getByRole('button', { name: 'Continue without signing in' }).click();
  await expect(signIn).toHaveCount(0);
  await openAccount(page);
  await signIn.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByTestId('workspace-notice')).toContainText('Signed in as Studio member');
  await expect(page.getByRole('dialog', { name: 'Projects' })).toHaveCount(0);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Top bar draft');
  await expect(page).toHaveURL(/\/#screen=layout$/);
  // Signed in: the same control now names the account and can sign out.
  await openAccount(page);
  const account = page.getByTestId('home-account-page');
  await expect(account.getByTestId('cloud-account-session')).toContainText('Studio member');
  await expect(account.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('Account opens directly and explains why a new worker may receive no code', async ({ page }) => {
  await installSignInFixture(page);
  await page.goto('/#screen=layout');
  // Vite can still be loading the editor when navigation finishes. Start the
  // four-second account check as soon as the independent toolbar appears.
  await expect(page.getByTestId('topbar-brand')).toBeVisible();
  await expect(page.getByTestId('topbar-account')).toHaveText('Sign in', { timeout: 4000 });
  await openAccount(page);
  const account = page.getByTestId('home-account-page');
  await expect(account).toContainText('Only approved email addresses');
  await account.getByLabel('Email address').fill('new-worker@example.test');
  await account.getByRole('button', { name: 'Email me a code' }).click();
  await expect(account).toContainText('No code?');
  await expect(account).toContainText(/owner/i);
  await expect(account.getByText('Manage accounts')).toHaveCount(0);
});

test.describe('worker access', () => {
  test.beforeEach(async ({ page }) => {
    // Restore the visible welcome page which the Vite test harness skips by default.
    await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  });
  const pending = { id: 'aaaaaaaa-0011-4222-b333-000000000001', email: 'helper@example.test', createdAt: '2026-12-01T10:00:00Z' };
  const offer = { canRequest: true, offerId: 'bbbbbbbb-0011-4222-b333-000000000002', email: pending.email };
  const account = { ...session, id: 'helper', username: 'helper', displayName: 'Helper', email: pending.email,
    status: 'active', createdAt: pending.createdAt, updatedAt: pending.createdAt };

  async function manage(page: Page) {
    await page.goto('/');
    await openAccount(page);
    const panel = page.getByTestId('home-account-page');
    await panel.getByText('Manage accounts', { exact: true }).click();
    return panel;
  }

  test('a worker link offers one request and one press to keep drawing while approval is pending', async ({ page }) => {
    await installSignInFixture(page, { wrongAccount: true });
    await page.setViewportSize({ width: 320, height: 650 });
    const calls: string[] = [];
    await page.route('**/api/account/request-access', route => {
      calls.push(route.request().method());
      return json(route, route.request().method() === 'GET' ? offer : { requested: true });
    });
    await page.goto('/#screen=layout&home=online');
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    const projects = page.getByRole('dialog', { name: 'Projects' });
    const request = projects.getByRole('button', { name: 'Request worker access' });
    await expect(request).toBeInViewport();
    await expect(projects.getByText('Worker access', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
    await request.click();
    await expect(projects.getByRole('status').filter({ hasText: 'Request sent' })).toContainText('save in this browser');
    await page.screenshot({ path: test.info().outputPath('worker-draw-while-waiting.png') });
    await expect(projects.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    await expect(request).toHaveCount(0);
    const work = projects.getByRole('button', { name: 'Work in Layout' });
    await expect(work).toBeInViewport();
    await work.click();
    await expect(page.getByTestId('layout-primitive-picker')).toBeVisible();
    await page.getByTestId('topbar-brand').click();
    await projects.getByRole('button', { name: 'Online library', exact: true }).click();
    await expect(projects.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
    await expect(request).toHaveCount(0);
    expect(calls).toEqual(['GET', 'POST']);
  });

  test('a Google return offers a deliberate request, never an automatic application', async ({ page }) => {
    await installSignInFixture(page, { wrongAccount: true });
    const posts: unknown[] = [];
    let reads = 0;
    let acknowledge!: () => void;
    const waiting = new Promise<void>(resolve => { acknowledge = resolve; });
    await page.route('**/api/account/request-access', async route => {
      if (route.request().method() === 'GET') { reads++; return json(route, offer); }
      posts.push([route.request().postDataJSON(), route.request().headers()['x-lightweaver-offer']]);
      await waiting;
      return json(route, { requested: true });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const google = page.getByRole('button', { name: 'Continue with Google' });
    await expect(google).toBeEnabled();
    expect(reads).toBe(0);
    const request = page.getByRole('button', { name: 'Request worker access' });
    await expect(request).toHaveCount(0);
    await google.click();
    await expect(request).toBeVisible({ timeout: 5500 });
    await expect(page.getByText(offer.email, { exact: true })).toBeVisible();
    await expect(request).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath('worker-request-phone.png') });
    expect(posts).toEqual([]);
    await request.press('Enter');
    try {
      await expect(page.getByRole('button', { name: /Sending request/ })).toBeDisabled({ timeout: 2000 });
      await expect(page.getByText(offer.email, { exact: true })).toBeVisible();
      await expect(google).toBeDisabled();
    } finally {
      acknowledge();
    }
    const confirmation = page.getByRole('status').filter({ hasText: 'Request sent' });
    await expect(confirmation).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath('worker-sent-phone.png') });
    await page.setViewportSize({ width: 320, height: 650 });
    await page.screenshot({ path: test.info().outputPath('worker-resized-320.png') });
    await expect(confirmation).toBeInViewport({ ratio: 1, timeout: 2400 });
    await expect(request).toHaveCount(0);
    await expect(google).toBeEnabled();
    expect(posts).toEqual([[{}, offer.offerId]]);
  });

  test('a small phone keeps the confirmation visible after a click', async ({ page }) => {
    await installSignInFixture(page, { wrongAccount: true });
    await page.setViewportSize({ width: 320, height: 650 });
    await page.route('**/api/account/request-access', route => json(route,
      route.request().method() === 'GET' ? offer : { requested: true }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    const request = page.getByRole('button', { name: 'Request worker access' });
    await expect(request).toBeInViewport({ ratio: 1, timeout: 5500 });
    await request.click();
    const confirmation = page.getByRole('status').filter({ hasText: 'Request sent' });
    await expect(confirmation).toBeInViewport({ ratio: 1, timeout: 2400 });
    await page.screenshot({ path: test.info().outputPath('worker-sent-320.png') });
  });

  test('an unverified offer keeps normal sign-in and cannot send an application', async ({ page }) => {
    await installSignInFixture(page, { wrongAccount: true });
    const methods: string[] = [];
    await page.route('**/api/account/request-access', route => {
      methods.push(route.request().method());
      return json(route, { canRequest: false });
    });
    await page.goto('/');
    const google = page.getByRole('button', { name: 'Continue with Google' });
    await google.click();
    await expect.poll(() => methods).toContain('GET');
    await expect(page.getByRole('alert').filter({ hasText: 'isn’t set up' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Request worker access' })).toHaveCount(0);
    await expect(google).toBeEnabled();
    expect(methods).not.toContain('POST');
  });

  test('a lost request reply leaves an uncertain result and never retries', async ({ page }) => {
    await installSignInFixture(page, { wrongAccount: true });
    let writes = 0;
    await page.route('**/api/account/request-access', route => {
      if (route.request().method() === 'GET') return json(route, offer);
      writes++;
      return route.abort();
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    const request = page.getByRole('button', { name: 'Request worker access' });
    await request.click({ timeout: 5500 });
    await expect(page.getByText(/couldn.t confirm your request/i)).toBeVisible();
    await expect(request).toHaveCount(0);
    expect(writes).toBe(1);
  });

  test('a stale offer cannot silently request access for a replacement Google sign-in', async ({ page }) => {
    await installSignInFixture(page, { wrongAccount: true });
    const offers: string[] = [];
    await page.route('**/api/account/request-access', route => {
      if (route.request().method() === 'GET') return json(route, offer);
      offers.push(route.request().headers()['x-lightweaver-offer']);
      return json(route, { error: { code: 'access_request_unavailable' } }, 409);
    });
    await page.goto('/');
    const google = page.getByRole('button', { name: 'Continue with Google' });
    await google.click();
    const request = page.getByRole('button', { name: 'Request worker access' });
    await request.click({ timeout: 5500 });
    await expect(page.getByText(/verify your email again/i)).toBeVisible();
    await expect(request).toHaveCount(0);
    await expect(google).toBeEnabled();
    expect(offers).toEqual([offer.offerId]);
  });

  test('only a confirmed Studio Admin grant can create or promote and ordinary Worker removes it', async ({ page }) => {
    const calls = await installSignInFixture(page, { owner: true, staffAccount: true });
    const panel = await manage(page);
    const role = panel.getByLabel('New account role');
    await expect(role.getByRole('option', { name: 'Studio Admin' })).toHaveCount(1, { timeout: 3000 });
    await expect(role).toHaveValue('worker');
    await role.selectOption('admin');
    await expect(panel).toContainText(/all Studio projects/i);
    await expect(panel).toContainText('Only Owners can manage accounts');
    await page.screenshot({ path: test.info().outputPath('admin-desktop.png') });
    await panel.getByLabel('New account email').fill('tech@example.test');
    await panel.getByLabel('New account display name').fill('Tech');
    const prompts: string[] = [];
    page.on('dialog', async dialog => {
      prompts.push(dialog.message());
      if (prompts.length % 2) await dialog.dismiss();
      else await dialog.accept();
    });
    const add = panel.getByRole('button', { name: 'Add account' });
    await add.click();
    expect(prompts[0]).toContain('tech@example.test');
    expect(prompts[0]).toContain('Studio Admin');
    expect(calls.filter(call => call.body)).toHaveLength(0);
    await add.click();
    await expect(panel).toContainText('tech@example.test · Studio Admin · active');
    await expect(role).toHaveValue('worker');
    const existing = panel.getByLabel('Role for hand-made');
    await existing.selectOption('admin');
    expect(prompts[2]).toContain('hand@example.test');
    await expect(existing).toHaveValue('worker');
    await existing.selectOption('admin');
    await expect(existing).toHaveValue('admin');
    await expect(panel).toContainText('hand@example.test · Studio Admin · active');
    await existing.selectOption('worker');
    await expect(panel).toContainText('hand@example.test · Worker · active');
    expect(calls.filter(call => call.body).map(call => call.body)).toEqual([
      { email: 'tech@example.test', displayName: 'Tech', role: 'admin' }, { role: 'admin' }, { role: 'worker' },
    ]);
  });

  for (const [role, identity] of [
    ['Studio Admin', { ...session, studioAdmin: true }], ['Worker', session], ['Art Owner', { ...session, role: 'customer' }],
  ] as const) {
    test(role + ' is named and cannot open Manage accounts', async ({ page }) => {
      const calls = await installSignInFixture(page, { owner: true });
      await page.route('**/api/account/session', route => json(route, { session: identity }));
      await page.goto('/');
      await openAccount(page);
      await expect(page.getByTestId('cloud-account-session')).toContainText(role, { timeout: 3000 });
      // The playback-only Art Owner home omits the maker's status area.
      if (role !== 'Art Owner') await expect(page.getByTestId('home-status')).toContainText(' · ' + role);
      await expect(page.getByText('Manage accounts', { exact: true })).toHaveCount(0);
      expect(calls.filter(call => /library\/(accounts|access-requests)/.test(call.path))).toEqual([]);
    });
  }

  test('an ordinary Worker readback does not confirm a Studio Admin grant', async ({ page }) => {
    const calls = await installSignInFixture(page, { owner: true, staffAccount: true });
    const panel = await manage(page);
    const role = panel.getByLabel('Role for hand-made');
    await expect(role.getByRole('option', { name: 'Studio Admin' })).toHaveCount(1, { timeout: 3000 });
    await page.route('**/api/library/accounts', route => json(route, {
      accounts: [{ ...account, id: 'account-hand', username: 'hand-made', email: 'hand@example.test' }],
    }));
    page.once('dialog', dialog => dialog.accept());
    await role.selectOption('admin');
    await expect(panel).toContainText('could not verify');
    await expect(role).toHaveValue('worker');
    await expect(role).toBeDisabled();
    expect(calls.filter(call => call.body)).toHaveLength(1);
  });

  async function rejectSavedSwitch(page: Page) {
    const saved = { ...session, username: 'other', displayName: 'Other worker' };
    await page.route('**/api/account/saved', route => json(route, { accounts: [saved], limit: 3 }));
    await page.route('**/api/account/switch', route => json(route,
      { error: { code: 'account_unavailable', message: 'Sign in again to use that account.' } }, 401));
  }

  test('a rejected saved switch during a role grant cannot invite a repeat write', async ({ page }) => {
    await installSignInFixture(page, { owner: true });
    await rejectSavedSwitch(page);
    let writes = 0;
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const admin = { ...account, studioAdmin: true };
    await page.route('**/api/library/accounts', route => json(route, { accounts: [writes ? admin : account] }));
    await page.route('**/api/library/accounts/helper/role', async route => {
      writes++;
      await waiting;
      return json(route, { account: admin });
    });
    const panel = await manage(page);
    const role = panel.getByLabel('Role for helper');
    page.once('dialog', dialog => dialog.accept());
    await role.selectOption('admin');
    try {
      await expect.poll(() => writes).toBe(1);
      await panel.getByRole('button', { name: 'Switch to Other worker' }).click();
      await expect(panel).toContainText('That sign-in expired');
    } finally {
      release();
    }
    await expect(panel).toContainText('could not confirm', { timeout: 2500 });
    await expect(role).toBeDisabled();
    await panel.getByRole('button', { name: /Refresh accounts/ }).click();
    await expect(role).toHaveValue('admin');
    await expect(role).toBeEnabled();
    expect(writes).toBe(1);
  });

  for (const decision of ['approve', 'decline'] as const) {
    test('a rejected saved switch during ' + decision + ' offers a read-only refresh to the same Owner', async ({ page }) => {
      await installSignInFixture(page, { owner: true });
      await rejectSavedSwitch(page);
      const writes: string[] = [];
      let release!: () => void;
      const waiting = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/library/accounts', route => json(route, {
        accounts: writes.length && decision === 'approve' ? [account] : [],
      }));
      await page.route(url => url.pathname.startsWith('/api/library/access-requests'), async route => {
        const req = route.request();
        if (req.method() === 'GET') return json(route, { requests: writes.length ? [] : [pending] });
        writes.push(req.headers()['x-lightweaver-account']);
        await waiting;
        return json(route, decision === 'approve' ? { approved: true } : { declined: true });
      });
      const panel = await manage(page);
      const button = panel.getByRole('button', { name: decision === 'approve' ? 'Approve as Worker' : 'Decline' });
      await button.click();
      try {
        await expect.poll(() => writes).toEqual([session.username]);
        await panel.getByRole('button', { name: 'Switch to Other worker' }).click({ timeout: 2500 });
        await expect(panel).toContainText('That sign-in expired', { timeout: 2500 });
        await expect(panel.getByTestId('cloud-account-session')).toContainText('Owner');
      } finally {
        release();
      }
      await expect(panel).toContainText('could not confirm', { timeout: 2500 });
      await expect(button).toBeDisabled();
      const add = panel.getByRole('button', { name: 'Add account' });
      await expect(add).toBeDisabled();
      await panel.getByRole('button', { name: /Refresh accounts/ }).click();
      await expect(button).toHaveCount(0);
      await expect(add).toBeEnabled();
      await expect(panel.getByTestId('account-row')).toHaveCount(decision === 'approve' ? 1 : 0);
      expect(writes).toEqual([session.username]);
    });
  }

  test('an uncertain approval requires a read-only refresh before any second decision', async ({ page }) => {
    await installSignInFixture(page, { owner: true });
    let writes = 0;
    let failed = false;
    await page.route('**/api/library/accounts', route => {
      if (writes && !failed) { failed = true; return route.abort(); }
      return json(route, { accounts: writes ? [account] : [] });
    });
    await page.route(url => url.pathname.startsWith('/api/library/access-requests'), route => {
      if (route.request().method() === 'GET') return json(route, { requests: writes ? [] : [pending] });
      writes++;
      return route.abort();
    });
    const panel = await manage(page);
    await panel.getByRole('button', { name: 'Approve as Worker' }).click({ timeout: 3300 });
    await expect(panel).toContainText('could not confirm');
    await expect(panel.getByRole('button', { name: 'Add account' })).toBeDisabled();
    await panel.getByRole('button', { name: 'Refresh accounts' }).click();
    await expect(panel.getByLabel('Role for helper')).toHaveValue('worker');
    await expect(panel.getByRole('button', { name: 'Add account' })).toBeEnabled();
    expect(writes).toBe(1);
  });

  test('reopening Manage accounts finds new requests without a page reload', async ({ page }) => {
    await installSignInFixture(page, { owner: true });
    let arrived = false;
    await page.route('**/api/library/access-requests', route => json(route, { requests: arrived ? [pending] : [] }));
    const panel = await manage(page);
    await expect(panel.getByRole('button', { name: 'Add account' })).toBeEnabled();
    const summary = panel.getByText('Manage accounts', { exact: true });
    await summary.click();
    await expect(panel.getByRole('button', { name: 'Add account' })).toBeHidden();
    arrived = true;
    await summary.click();
    await expect(panel.getByRole('group', { name: pending.email })).toBeVisible({ timeout: 3000 });
  });

  test('the open account panel can refresh a late request and a new account together', async ({ page }) => {
    await installSignInFixture(page, { owner: true });
    let arrived = false;
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/library/accounts', route => json(route, { accounts: arrived ? [account] : [] }));
    await page.route('**/api/library/access-requests', async route => {
      const current = arrived;
      if (current) await waiting;
      return json(route, { requests: current ? [{ ...pending, email: 'another@example.test' }] : [] });
    });
    const panel = await manage(page);
    const refresh = panel.getByRole('button', { name: /refresh accounts/i });
    await expect(refresh).toBeVisible({ timeout: 2500 });
    arrived = true;
    await refresh.click();
    await expect(panel.getByLabel('Role for helper')).toHaveValue('worker');
    await expect(refresh).toBeHidden();
    release();
    await expect(panel.getByRole('group', { name: 'another@example.test' })).toBeVisible();
    await expect(refresh).toBeVisible();
  });

  test('approval cannot be verified by an Admin or a matching display name', async ({ page }) => {
    await installSignInFixture(page, { owner: true });
    let writes = 0;
    await page.route('**/api/library/accounts', route => json(route, { accounts: writes ? [
      { ...account, studioAdmin: true },
      { ...account, id: 'other', username: 'other', email: 'someone@example.test', displayName: pending.email },
    ] : [] }));
    await page.route(url => url.pathname.startsWith('/api/library/access-requests'), route => {
      if (route.request().method() === 'GET') return json(route, { requests: writes ? [] : [pending] });
      writes++;
      return json(route, { approved: true });
    });
    const panel = await manage(page);
    await panel.getByRole('button', { name: 'Approve as Worker' }).click();
    await expect(panel).toContainText('could not confirm');
    await expect(panel).not.toContainText(pending.email + ' · Worker · active');
    await panel.getByRole('button', { name: 'Refresh accounts' }).click();
    await expect(panel.getByLabel('Role for helper')).toHaveValue('admin');
    await expect(panel.getByRole('button', { name: 'Add account' })).toBeEnabled();
    expect(writes).toBe(1);
  });

  for (const action of ['approve', 'decline'] as const) {
    test('an Owner can ' + action + ' the exact request and checks both lists', async ({ page }) => {
      await installSignInFixture(page, { owner: true });
      const writes: unknown[] = [];
      let requestsRead = 0;
      let accountsRead = 0;
      await page.route('**/api/library/accounts', route => {
        accountsRead++;
        return json(route, { accounts: writes.length && action === 'approve' ? [account] : [] });
      });
      await page.route(url => url.pathname.startsWith('/api/library/access-requests'), route => {
        const req = route.request();
        if (req.method() === 'GET') {
          requestsRead++;
          return json(route, { requests: writes.length ? [] : [pending] });
        }
        writes.push([new URL(req.url()).pathname, req.postDataJSON(), req.headers()['x-lightweaver-account']]);
        return json(route, action === 'approve' ? { approved: true } : { declined: true });
      });
      await page.setViewportSize({ width: 390, height: 844 });
      const panel = await manage(page);
      const row = panel.getByRole('group', { name: pending.email });
      await expect(row).toBeVisible({ timeout: 3000 });
      if (action === 'approve') {
        await row.scrollIntoViewIfNeeded();
        await page.screenshot({ path: test.info().outputPath('pending-phone.png') });
      }
      expect(writes).toHaveLength(0);
      await row.getByRole('button', { name: action === 'approve' ? 'Approve as Worker' : 'Decline' }).click();
      await expect(row).toHaveCount(0);
      if (action === 'approve') {
        await expect(panel.getByTestId('account-row')).toContainText(pending.email);
        await expect(panel.getByLabel('Role for helper')).toHaveValue('worker');
        await page.screenshot({ path: test.info().outputPath('approved-phone.png') });
      } else {
        await expect(panel.getByText(/Declined.*helper@example.test/)).toBeVisible();
        await expect(panel.getByTestId('account-row')).toHaveCount(0);
      }
      expect(writes).toEqual([['/api/library/access-requests/' + pending.id + '/' + action, {}, session.username]]);
      expect(requestsRead).toBeGreaterThanOrEqual(2);
      expect(accountsRead).toBeGreaterThanOrEqual(2);
    });
  }
});
