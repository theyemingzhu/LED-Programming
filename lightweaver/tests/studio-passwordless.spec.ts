import { expect, test, type Page, type Route } from '@playwright/test';
import { projectAction } from './harness/projectActions';

const session = { username: 'member', displayName: 'Studio member', role: 'worker', mustChangePassword: false };

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, json: body });
}

async function installSignInFixture(page: Page, options: { cancelGoogle?: boolean; owner?: boolean; wrongAccount?: boolean; staffAccount?: boolean } = {}) {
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
    if (path === '/api/library/accounts') {
      if (request.method() !== 'POST') return json(route, { accounts });
      const account = { ...request.postDataJSON(), id: 'account-new', username: 'added-member', status: 'active',
        mustChangePassword: false, createdAt: '2026-11-17T00:00:00Z', updatedAt: '2026-11-17T00:00:00Z' };
      accounts.push(account);
      return json(route, { account }, 201);
    }
    if (path.endsWith('/role') && request.method() === 'POST') {
      const account = accounts.find(item => item.id === path.split('/').at(-2));
      if (!account) return json(route, { error: { code: 'not_found' } }, 404);
      account.role = request.postDataJSON().role;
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

  await page.getByTestId('topbar-projects').click();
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
  // After sign-in the same library shows the project controls.
  await expect(signIn).toHaveCount(0);
  await expect(library.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByTestId('topbar-account')).toContainText('Account');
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
  await page.getByTestId('topbar-projects').click();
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
  await page.getByTestId('topbar-projects').click();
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
  await page.getByTestId('topbar-projects').click();
  await page.getByRole('button', { name: 'Online library', exact: true }).click();
  await page.getByTestId('project-library-panel').getByRole('button', { name: 'Continue with Google' }).click();
  const signIn = page.getByRole('dialog', { name: 'Sign in' });
  await expect(signIn.getByRole('alert')).toContainText('isn’t set up for this Studio');
  await expect(signIn.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Wrong account draft');
});

test('a signed-in owner opening Projects lands on the online library', async ({ page }) => {
  await installSignInFixture(page, { owner: true });
  const sessionRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/account/session');
  await page.goto('/#screen=layout');
  await sessionRead;
  await page.getByTestId('topbar-projects').click();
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
  await page.getByTestId('topbar-projects').click();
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
  await page.getByTestId('topbar-account').click();
  const panel = page.getByTestId('home-account-page');
  await expect(panel.getByRole('heading', { name: 'Manage accounts' })).toBeVisible();
  await panel.getByText('Manage accounts', { exact: true }).click();
  return panel;
}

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
  expect(calls.filter(item => item.body)).toEqual([{
    path: '/api/library/accounts', body: { email, displayName: 'First member', role: 'owner' },
  }]);
  await page.reload();
  await page.getByTestId('topbar-account').click();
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
    await expect(add).toBeDisabled();
    await panel.getByRole('button', { name: 'Refresh accounts' }).click();
    await expect(panel).toContainText('helper@example.test · Worker · active');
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
  await page.getByTestId('topbar-projects').click();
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
  await page.getByTestId('topbar-account').click();
  const signIn = page.getByTestId('home-account-page');
  await signIn.getByRole('button', { name: 'Continue without signing in' }).click();
  await expect(signIn).toHaveCount(0);
  await page.getByTestId('topbar-account').click();
  await signIn.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByTestId('workspace-notice')).toContainText('Signed in as Studio member');
  await expect(page.getByRole('dialog', { name: 'Projects' })).toHaveCount(0);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Top bar draft');
  await expect(page).toHaveURL(/\/#screen=layout$/);
  // Signed in: the same control now names the account and can sign out.
  await page.getByTestId('topbar-account').click();
  const account = page.getByTestId('home-account-page');
  await expect(account.getByTestId('cloud-account-session')).toContainText('Studio member');
  await expect(account.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('Account opens directly and explains why a new worker may receive no code', async ({ page }) => {
  await installSignInFixture(page);
  await page.goto('/#screen=layout');
  await expect(page.getByTestId('topbar-account')).toHaveText('Account', { timeout: 4000 });
  await page.getByTestId('topbar-account').click();
  const account = page.getByTestId('home-account-page');
  await expect(account).toContainText('Only approved email addresses');
  await account.getByLabel('Email address').fill('new-worker@example.test');
  await account.getByRole('button', { name: 'Email me a code' }).click();
  await expect(account).toContainText('No code?');
  await expect(account).toContainText(/owner/i);
  await expect(account.getByText('Manage accounts')).toHaveCount(0);
});
