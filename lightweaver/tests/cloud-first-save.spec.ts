import type { Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { LibraryFixture, json } from './harness/libraryFixture';
import { openProjectsPanel, projectAction } from './harness/projectActions';
import { openAccount } from './harness/canvasView';

// A fresh fictional worker. Only the local test bundle and in-memory routes
// may answer this page. No sign-in, real library, network card or file access.
test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
  await context.routeWebSocket(url => url.host !== new URL(baseURL!).host, socket => socket.close());
});

async function start(page: Page, fixture: LibraryFixture, beforeLoad?: () => Promise<void>) {
  await fixture.install(page);
  await beforeLoad?.();
  await page.clock.install();
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.pauseAt(new Date(Date.now() + 10_000));
  await rename(page, 'Paper Lantern');
}

async function rename(page: Page, title: string) {
  await page.getByTestId('project-name-edit').click();
  const field = page.getByTestId('project-name-input');
  await field.fill(title);
  await field.press('Enter');
  await expect(page.getByTestId('project-name-edit')).toHaveText(title);
}

async function onlineLibrary(page: Page) {
  const panel = await openProjectsPanel(page);
  await panel.getByRole('button', { name: 'Online library', exact: true }).click();
  return panel;
}

for (const inLibrary of [false, true]) {
  test(`first save waits while naming in ${inLibrary ? 'Online library' : 'Save project'}`, async ({ page }) => {
    const fixture = new LibraryFixture('worker');
    await start(page, fixture);
    if (inLibrary) await onlineLibrary(page);
    else await projectAction(page, 'Save project');
    const title = page.getByLabel(inLibrary ? 'Online project title' : 'Project title', { exact: true });
    await title.fill('Lantern at dusk');
    await page.clock.runFor(2500);
    expect(fixture.projects.size).toBe(0);
    await expect(title).toHaveValue('Lantern at dusk');
    fixture.holdNextCreate();
    await page.getByRole('button', { name: inLibrary ? 'Create online project' : 'Save online', exact: true }).click();
    await page.clock.runFor(120); // let Studio observe its rename on the next animation frame
    await fixture.delayedCreateStarted;
    await page.clock.runFor(2500);
    expect(fixture.projects.size).toBe(0);
    fixture.releaseCreate();
    await expect.poll(() => [...fixture.projects.values()].map(item => item.title)).toEqual(['Lantern at dusk']);
  });
}

test('first save defers to a slow Open and preserves replacement confirmation', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  const target = fixture.seed('Glass Star');
  fixture.holdRead(target.id);
  await start(page, fixture);
  const panel = await onlineLibrary(page);
  await panel.getByRole('button', { name: 'Open Glass Star' }).click();
  await fixture.delayedReadStarted;
  await page.clock.runFor(2400);
  fixture.releaseRead();
  await expect(page.getByRole('button', { name: 'Replace project' })).toBeVisible({ timeout: 3000 });
  await page.clock.runFor(2400);
  expect(fixture.projects.size).toBe(1);
  await page.getByRole('button', { name: 'Replace project' }).click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Glass Star');
  await page.clock.runFor(2400);
  expect(fixture.projects.size).toBe(1);
  await rename(page, 'Glass Star revised');
  await expect(page.getByTestId('project-online-status')).toHaveText('Waiting to save online', { timeout: 2500 });
  await page.clock.runFor(2000);
  await expect.poll(() => fixture.projects.get(target.id)?.document.name).toBe('Glass Star revised');
});

test('first save in flight cannot start a second create and syncs subsequent edits', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  fixture.holdNextCreate();
  await start(page, fixture);
  await page.clock.runFor(2000);
  await fixture.delayedCreateStarted;
  await rename(page, 'Lantern revised');
  await projectAction(page, 'Save project');
  const dialog = page.getByRole('dialog', { name: 'Save project' });
  await expect(dialog.getByLabel('Project title')).toHaveCount(0, { timeout: 2000 });
  await expect(dialog).toContainText('Saving online');
  await expect(dialog.getByRole('button', { name: 'Save in browser' })).toBeEnabled();
  fixture.releaseCreate();
  await expect.poll(() => fixture.projects.size).toBe(1);
  await expect(dialog).toContainText('Edits sync automatically');
  await page.clock.runFor(2500);
  await expect.poll(() => [...fixture.projects.values()].map(item => item.document.name)).toEqual(['Lantern revised']);
});

test('first save resumes after cancelling a name and keeping this draft instead of opening another', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  fixture.seed('Glass Star');
  await start(page, fixture);
  await projectAction(page, 'Save project');
  await page.getByLabel('Project title', { exact: true }).fill('Abandoned title');
  await page.clock.runFor(2000);
  await page.keyboard.press('Escape');
  const panel = await onlineLibrary(page);
  await panel.getByRole('button', { name: 'Open Glass Star' }).click();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await page.clock.runFor(3000);
  await expect.poll(() => [...fixture.projects.values()].map(item => item.title)).toEqual(['Glass Star', 'Paper Lantern']);
});

test('late first save response never replaces a different project or links its edits', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  const star = fixture.seed('Glass Star');
  fixture.holdNextCreate();
  await start(page, fixture);
  await page.clock.runFor(2000);
  await fixture.delayedCreateStarted;
  const panel = await onlineLibrary(page);
  await panel.getByRole('button', { name: 'Open Glass Star' }).click();
  await page.getByRole('button', { name: 'Replace project' }).click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Glass Star');
  fixture.releaseCreate();
  await expect.poll(() => fixture.projects.size).toBe(2);
  await rename(page, 'Glass Star revised');
  await expect(page.getByTestId('project-online-status')).toHaveText('Waiting to save online', { timeout: 2500 });
  await page.clock.runFor(2000);
  await expect.poll(() => fixture.projects.get(star.id)?.document.name).toBe('Glass Star revised');
  expect([...fixture.projects.values()].find(item => item.id !== star.id)?.document.name).toBe('Paper Lantern');
});

test('a delayed review list cannot detach a first save acknowledged in the meantime', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  await start(page, fixture);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  await page.route('**/api/library/projects?state=active', async route => {
    if (started) return route.fallback();
    started = true;
    await held;
    return json(route, { projects: [] });
  });
  await page.route('**/api/library/projects', route => route.abort(), { times: 1 });
  await page.clock.runFor(2000);
  await expect.poll(() => started).toBe(true);
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Save project' })).toHaveCount(0);
  const staleResponse = page.waitForResponse('**/api/library/projects?state=active');
  release();
  await staleResponse;
  await page.clock.runFor(2500);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online', { timeout: 2500 });
  expect(fixture.projects.size).toBe(1);
});

test('first save failure is visible and explicit retry reuses the request for this draft', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  await start(page, fixture);
  const keys: string[] = [];
  await page.route('**/api/library/projects', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    keys.push(route.request().headers()['x-lightweaver-request']);
    if (keys.length === 1) return route.abort();
    return route.fallback();
  });
  await page.clock.runFor(2000);
  await expect.poll(() => keys.length).toBe(1);
  const notice = page.getByTestId('workspace-notice');
  await expect(notice).toContainText('Online save unconfirmed', { timeout: 2500 });
  await rename(page, 'Lantern revised');
  await page.clock.runFor(10_000);
  expect(keys).toHaveLength(1);
  await expect(notice).toContainText('Online save unconfirmed');
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect.poll(() => fixture.projects.size).toBe(1);
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  await expect(notice).not.toContainText('Online save unconfirmed');
  expect([...fixture.projects.values()][0].document.name).toBe('Lantern revised');
});

test('first save with a lost acknowledgement stays unlinked after an accepted key is rejected', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  await start(page, fixture);
  const keys: string[] = [];
  await page.route('**/api/library/projects', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    keys.push(route.request().headers()['x-lightweaver-request']);
    if (keys.length === 1) {
      const { title, project } = route.request().postDataJSON();
      fixture.seed(title, { revisions: [project] });
      return route.abort();
    }
    if (keys.at(-1) !== keys[0]) return route.fallback();
    return json(route, { error: { code: 'idempotency_conflict', message: 'Key already used.' } }, 409);
  });
  await page.clock.runFor(2000);
  await expect.poll(() => fixture.projects.size).toBe(1);
  await expect(page.getByTestId('workspace-notice')).toContainText('Online save unconfirmed', { timeout: 2500 });
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Save project' })).toContainText('Online library');
  await page.clock.runFor(5000);
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(fixture.projects.size).toBe(1);
  await expect(page.getByTestId('project-online-status')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('workspace-notice').getByRole('button', { name: 'Review' }).click();
  await expect(page.getByTestId('project-library-panel')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Paper Lantern' })).toBeVisible();
  expect(keys).toHaveLength(2);
});

test('first save rejection keeps specific backup advice and never creates an online copy', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  await start(page, fixture);
  await page.route('**/api/library/projects', route => json(route, {
    error: { code: 'payload_too_large', message: 'Too large.' },
  }, 413), { times: 1 });
  await page.clock.runFor(2000);
  const notice = page.getByTestId('workspace-notice');
  await expect(notice).toContainText('Download a backup from Projects');
  await rename(page, 'Large Lantern');
  await page.clock.runFor(5000);
  await expect(notice).toContainText('too large to save online');
  await expect(page.getByTestId('project-online-status')).toHaveCount(0);
  expect(fixture.projects.size).toBe(0);
});

function projectWrites(fixture: LibraryFixture) {
  return fixture.requestLog.filter(request => /^(POST|PUT) \/projects(?:\/|$)/.test(request));
}

// Use the Account panel's session recheck with an already-authenticated
// fixture. No credential forms, redirects or verification codes.
async function switchWorker(page: Page, next: LibraryFixture) {
  await page.route('**/api/account/methods', route => json(route, { enabled: true, google: false, email: false }));
  await openAccount(page);
  const account = page.getByTestId('home-account-page');
  await account.getByRole('button', { name: 'Sign out' }).click();
  const recheck = account.getByRole('button', { name: 'Try again' });
  await expect(recheck).toBeVisible({ timeout: 4000 });
  await next.install(page);
  const settled = page.waitForResponse('**/api/library/projects?state=archived');
  await recheck.click();
  await settled;
  await expect(account.getByText(next.email, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close Projects' }).click();
  await expect(account).toHaveCount(0);
}

test('worker switch after a failed first save requires an explicit copy, even after reload and more edits', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await page.route('**/api/library/projects', route => route.abort(), { times: 1 });
  await page.clock.runFor(2200);
  await expect(page.getByTestId('workspace-notice')).toContainText('Online save unconfirmed');
  await switchWorker(page, second);
  await page.clock.runFor(4000);
  expect(projectWrites(second)).toEqual([]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await rename(page, 'Lantern local edits');
  await page.clock.runFor(4000);
  expect(projectWrites(second)).toEqual([]);
  await projectAction(page, 'Save project');
  const save = page.getByRole('dialog', { name: 'Save project' });
  await expect(save).toContainText('Save online to create a copy with your account.');
  await save.getByLabel('Project title').fill('Intentional copy');
  await save.getByRole('button', { name: 'Save online', exact: true }).click();
  await page.clock.runFor(120);
  await expect(save).toHaveCount(0);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(projectWrites(second)).toEqual(['POST /projects']);
  expect([...second.projects.values()].map(project => project.document.name)).toEqual(['Intentional copy']);
});

test('worker switch during first save ignores a late response and permits a separate new project', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  first.holdNextCreate();
  await start(page, first);
  await page.clock.runFor(2000);
  await first.delayedCreateStarted;
  await switchWorker(page, second);
  await page.clock.runFor(2500);
  first.releaseCreate();
  await expect.poll(() => first.projects.size).toBe(1);
  await page.clock.runFor(3000);
  expect(projectWrites(second)).toEqual([]);
  await expect(page.getByTestId('project-online-status')).toHaveCount(0);
  await projectAction(page, 'New project');
  await page.getByRole('button', { name: 'Replace project' }).click();
  await rename(page, 'Independent model');
  await page.clock.runFor(2400);
  await expect.poll(() => [...second.projects.values()].map(project => project.document.name)).toEqual(['Independent model']);
  expect([...second.projects.values()][0].document.id).not.toBe([...first.projects.values()][0].document.id);
});

test('worker switch preserves the original link for the same worker after another session', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await page.clock.runFor(2000);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  // A shared library naturally prevents a second create. It does not imply
  // consent to bind an open browser draft to another session.
  second.projects = first.projects;
  await switchWorker(page, second);
  await page.clock.runFor(3500);
  expect(projectWrites(second)).toEqual([]);
  await expect(page.getByTestId('project-online-status')).toHaveCount(0);
  const returning = new LibraryFixture('worker', first.email);
  returning.projects = first.projects;
  await switchWorker(page, returning);
  await page.clock.runFor(2400);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online', { timeout: 3000 });
  await rename(page, 'Original revision');
  await page.clock.runFor(2500);
  await expect.poll(() => [...returning.projects.values()][0]?.document.name).toBe('Original revision');
  expect(projectWrites(returning)).toEqual(['PUT /projects/remote-1']);
});

async function pausedProject(page: Page, variation = '') {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await page.clock.runFor(2300);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  const saved = structuredClone([...first.projects.values()][0]);
  if (variation === 'another record') saved.id = 'remote-2';
  if (variation === 'another layout') saved.document.id = 'different-layout';
  if (variation === 'archived') saved.archived = true;
  if (variation === 'newer revision') saved.revision += 1;
  second.projects.set(saved.id, saved);
  await switchWorker(page, second);
  if (variation === 'unsaved edit') await rename(page, 'Local change');
  await page.clock.runFor(2300);
  await openAccount(page);
  const account = page.getByTestId('home-account-page');
  await expect(account.getByText(/Automatic online saving is off\./)).toBeVisible({ timeout: 3000 });
  expect(projectWrites(second)).toEqual([]);
  return { account, second, open: account.getByRole('button', { name: 'Open shared project', exact: true }) };
}

test('reopening identical work in Online library keeps the very first edit', async ({ page }) => {
  const { second } = await pausedProject(page);
  await page.getByRole('button', { name: 'Online library', exact: true }).click();
  await page.getByRole('button', { name: 'Open Paper Lantern', exact: true }).click();
  await expect(page.getByTestId('projects-panel')).toBeHidden();
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  await page.clock.runFor(1250);
  expect(projectWrites(second)).toEqual([]);
  await rename(page, 'First change after reopening');
  await expect(page.getByTestId('project-online-status')).toHaveText('Waiting to save online', { timeout: 3000 });
  await page.clock.runFor(2500);
  await expect.poll(() => second.projects.get('remote-1')?.document.name).toBe('First change after reopening');
  expect(projectWrites(second)).toEqual(['PUT /projects/remote-1']);
});

test('a worker can explicitly open the same shared project straight from Account', async ({ page }) => {
  const { account, second, open } = await pausedProject(page);
  await expect(open).toBeVisible({ timeout: 2000 });
  await expect(account.getByRole('button', { name: 'Save project', exact: true })).toHaveCount(0);
  await open.click();
  await expect(account).toHaveCount(0);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(projectWrites(second)).toEqual([]);
  await rename(page, 'Handed over');
  await expect(page.getByTestId('project-online-status')).toHaveText('Waiting to save online', { timeout: 3000 });
  await page.clock.runFor(2500);
  await expect.poll(() => second.projects.get('remote-1')?.document.name).toBe('Handed over');
  expect(projectWrites(second)).toEqual(['PUT /projects/remote-1']);
});

test('a failed shared open stays beside the action and retry keeps the draft', async ({ page }) => {
  const { account, second, open } = await pausedProject(page);
  await page.route('**/api/library/projects/remote-1', route => json(route, {
    error: { code: 'library_unavailable', message: 'Could not open this project.' },
  }, 503), { times: 1 });
  await open.click();
  await expect(account.getByRole('alert')).toBeVisible({ timeout: 3000 });
  await expect(open).toBeEnabled();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  expect(projectWrites(second)).toEqual([]);
  await open.click();
  await expect(account).toHaveCount(0);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(projectWrites(second)).toEqual([]);
});

test('a paused shared project offers one save path in Online library and keeps the copy dialog', async ({ page }) => {
  const { second } = await pausedProject(page);
  await page.getByRole('button', { name: 'Online library', exact: true }).click();
  const panel = page.getByTestId('projects-panel');
  await expect(panel.getByRole('button', { name: 'Open Paper Lantern' })).toBeVisible();
  await expect(panel.getByLabel('Online project title')).toHaveCount(0, { timeout: 2000 });
  const save = panel.getByRole('button', { name: 'Save project', exact: true });
  await expect(save).toHaveCount(1);
  await save.click();
  const dialog = page.getByRole('dialog', { name: 'Save project', exact: true });
  await expect(dialog.getByLabel('Project title')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save online', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save in browser', exact: true })).toBeVisible();
  expect(projectWrites(second)).toEqual([]);
});

for (const reason of ['another record', 'another layout', 'archived', 'newer revision', 'unsaved edit']) {
  test('no shared shortcut for ' + reason + ' after switching', async ({ page }) => {
    const { open, second } = await pausedProject(page, reason);
    await expect(open).toHaveCount(0);
    expect(projectWrites(second)).toEqual([]);
  });
}

test('worker switch on reload does not auto-link a matching shared project or edit it', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await page.clock.runFor(2300);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  second.projects = first.projects;
  await second.install(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(2000);
  await openAccount(page);
  const account = page.getByTestId('home-account-page');
  await expect(account).toContainText(second.email);
  await expect(account.getByText(/Automatic online saving is off\./)).toBeVisible({ timeout: 3000 });
  await expect(account.getByText(/Automatic online saving is off\./)).toContainText('Paper Lantern');
  await expect(account.getByRole('button', { name: 'Save project', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close Projects' }).click();
  await expect(account).toHaveCount(0);
  await rename(page, 'Changed locally');
  await page.clock.runFor(3000);
  expect(projectWrites(second)).toEqual([]);
  await expect(page.getByTestId('project-online-status')).toHaveCount(0);
  expect([...first.projects.values()][0].document.name).toBe('Paper Lantern');
});

test('worker switch with an empty list keeps later local edits out of both libraries until review', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await page.clock.runFor(2400);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  await switchWorker(page, second);
  await rename(page, 'Local changes while away');
  await page.clock.runFor(3000);
  expect(projectWrites(second)).toEqual([]);
  const returning = new LibraryFixture('worker', first.email);
  returning.projects = first.projects;
  await switchWorker(page, returning);
  await page.clock.runFor(3000);
  await expect(page.getByTestId('project-online-status')).toHaveText('Online conflict');
  expect(projectWrites(returning)).toEqual([]);
  expect([...returning.projects.values()][0].document.name).toBe('Paper Lantern');
});

test('worker switch before the timer leaves an edited draft local', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await switchWorker(page, second);
  await page.clock.runFor(3500);
  expect(projectWrites(first)).toEqual([]);
  expect(projectWrites(second)).toEqual([]);
  const projects = await openProjectsPanel(page);
  await expect(projects.getByTestId('projects-association')).toContainText('Automatic online saving is off.');
});

test('worker switch after an expired first save session protects the recovered draft', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  await start(page, first);
  await page.route('**/api/library/projects', route => json(route, {
    error: { code: 'unauthenticated', message: 'Session expired.' },
  }, 401), { times: 1 });
  await page.clock.runFor(2300);
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Sign in');
  await second.install(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(3500);
  expect(projectWrites(second)).toEqual([]);
});

test('returning from an invitation keeps an existing guest drawing local until an explicit online save', async ({ page }) => {
  const guest = new LibraryFixture(null);
  const recipient = new LibraryFixture('worker', 'new-admin@example.test');
  await start(page, guest);
  await page.clock.runFor(2000);
  await recipient.install(page);
  // A full navigation back from the separate invitation, not a change of tab
  // inside the editor. The old guest drawing is still in this browser.
  await page.goto('/?fromTest=invite#screen=layout&home=online&via=invitation', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(3000);
  await expect(page.getByTestId('projects-association')).toContainText('Automatic online saving is off.');
  expect(projectWrites(recipient)).toEqual([]);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(3000);
  expect(projectWrites(recipient)).toEqual([]);
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await page.clock.runFor(500);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(projectWrites(recipient)).toEqual(['POST /projects']);
  expect([...recipient.projects.values()][0].document.name).toBe('Paper Lantern');
});

test('a guest draft with no previous worker still saves for the first worker', async ({ page }) => {
  const guest = new LibraryFixture(null);
  const first = new LibraryFixture('worker', 'first@example.test');
  await start(page, guest);
  await page.clock.runFor(2000);
  expect(projectWrites(guest)).toEqual([]);
  await first.install(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(3000);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(projectWrites(first)).toEqual(['POST /projects']);
  expect([...first.projects.values()][0].document.name).toBe('Paper Lantern');
});

for (const failed of [false, true]) {
  test(`late initial library ${failed ? 'failure' : 'snapshot'} cannot detach an acknowledged first save or recreate it`, async ({ page }) => {
    const fixture = new LibraryFixture('worker');
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    let held = false;
    await start(page, fixture, () => page.route('**/api/library/projects?state=active', async route => {
      held = true;
      await delayed;
      if (failed) return json(route, { error: { code: 'unavailable', message: 'No list.' } }, 503);
      return json(route, { projects: [] });
    }, { times: 1 }));
    await expect.poll(() => held).toBe(true);
    await projectAction(page, 'Save project');
    const save = page.getByRole('dialog', { name: 'Save project' });
    await save.getByRole('button', { name: 'Save online', exact: true }).click();
    await expect(save).toHaveCount(0);
    await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
    expect(projectWrites(fixture)).toEqual(['POST /projects']);
    const stale = page.waitForResponse('**/api/library/projects?state=active');
    release();
    await stale;
    await page.clock.runFor(3000);
    await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', /worker@example.test/, { timeout: 2500 });
    expect(projectWrites(fixture)).toEqual(['POST /projects']);
    await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
    await rename(page, 'Lantern revised');
    await page.clock.runFor(2600);
    await expect.poll(() => [...fixture.projects.values()].map(project => project.document.name)).toEqual(['Lantern revised']);
    expect(projectWrites(fixture)).toEqual(['POST /projects', 'PUT /projects/remote-1']);
  });
}

test('unavailable first list blocks an unchecked create without locking the local draft', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await start(page, fixture, () => page.route('**/api/library/projects?state=active', async route => {
    requests += 1;
    if (requests === 1) {
      await delayed;
      return json(route, { projects: [] });
    }
    if (requests === 2) return json(route, { error: { code: 'unavailable', message: 'Unavailable.' } }, 503);
    return route.fallback();
  }));
  await expect.poll(() => requests).toBe(1);
  await projectAction(page, 'Save project');
  const dialog = page.getByRole('dialog', { name: 'Save project' });
  await dialog.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect.poll(() => requests).toBe(2);
  expect(projectWrites(fixture)).toEqual([]);
  await expect(dialog.getByRole('alert')).toContainText('Nothing was sent');
  await expect(dialog.getByRole('button', { name: 'Save in browser' })).toBeEnabled();
  const initial = page.waitForResponse('**/api/library/projects?state=active');
  release();
  await initial;
  await page.clock.runFor(2500);
  expect(projectWrites(fixture)).toEqual([]);
  await dialog.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(projectWrites(fixture)).toEqual(['POST /projects']);
});

test('an empty list immediately after a first save cannot undo the receipt', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  fixture.holdNextCreate();
  await start(page, fixture);
  await page.clock.runFor(2200);
  await fixture.delayedCreateStarted;
  await page.route('**/api/library/projects?state=active', route => json(route, { projects: [] }), { times: 1 });
  const empty = page.waitForResponse('**/api/library/projects?state=active');
  fixture.releaseCreate();
  await empty;
  await page.clock.runFor(4000);
  expect(projectWrites(fixture)).toEqual(['POST /projects']);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  await rename(page, 'Lantern updated');
  await page.clock.runFor(2000);
  await expect.poll(() => [...fixture.projects.values()].map(project => project.document.name)).toEqual(['Lantern updated']);
});

test('an empty list after reload cannot automatically repeat a first save whose reply was lost', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  await start(page, fixture);
  await page.route('**/api/library/projects', async route => {
    const { title, project } = route.request().postDataJSON();
    fixture.seed(title, { revisions: [project] });
    return route.abort();
  }, { times: 1 });
  await page.clock.runFor(2100);
  await expect(page.getByTestId('workspace-notice')).toContainText('Online save unconfirmed');
  await expect.poll(() => fixture.requestLog.filter(request => request === 'GET /projects').length).toBeGreaterThanOrEqual(4);
  await page.route('**/api/library/projects?state=active', route => json(route, { projects: [] }), { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(4000);
  expect(projectWrites(fixture)).toEqual([]);
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save as separate copy' })).toBeVisible();
  expect(projectWrites(fixture)).toEqual([]);
  expect(fixture.projects.size).toBe(1);
});

test('a recovered first save with no listed copy reuses its key only on explicit retry', async ({ page }) => {
  const fixture = new LibraryFixture('worker');
  await start(page, fixture);
  const keys: string[] = [];
  await page.route('**/api/library/projects', route => {
    keys.push(route.request().headers()['x-lightweaver-request']);
    return keys.length === 1 ? route.abort() : route.fallback();
  });
  await page.clock.runFor(2200);
  await expect(page.getByTestId('workspace-notice')).toContainText('Online save unconfirmed');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
  await page.clock.runFor(4000);
  await expect(page.getByTestId('workspace-notice')).toContainText('Online save unconfirmed');
  expect(keys).toHaveLength(1);
  await projectAction(page, 'Save project');
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(fixture.projects.size).toBe(1);
});

test('worker switch while checking an initial list prevents a delayed create', async ({ page }) => {
  const first = new LibraryFixture('worker', 'first@example.test');
  const second = new LibraryFixture('worker', 'second@example.test');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let waiting = 0;
  await start(page, first, () => page.route('**/api/library/projects?state=active', async route => {
    waiting += 1;
    await held;
    return json(route, { projects: [] });
  }, { times: 2 }));
  const panel = await onlineLibrary(page);
  await panel.getByLabel('Online project title').fill('Pending first save');
  await panel.getByRole('button', { name: 'Create online project' }).click();
  await expect.poll(() => waiting).toBe(2);
  await panel.getByRole('button', { name: 'Close Projects' }).click();
  await switchWorker(page, second);
  release();
  await page.clock.runFor(3500);
  expect(projectWrites(first)).toEqual([]);
  expect(projectWrites(second)).toEqual([]);
  await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', /second@example.test/);
});

for (const recovery of ['reload', 'opening the browser copy', 'opening the browser copy after a failed list']) {
  test(`unconfirmed create recovered by ${recovery} requires an explicit separate copy`, async ({ page }) => {
    const browserCopy = recovery !== 'reload';
    const fixture = new LibraryFixture('worker');
    await start(page, fixture);
    if (browserCopy) {
      await projectAction(page, 'Save project');
      await page.getByRole('button', { name: 'Save in browser', exact: true }).click();
      await expect(page.getByTestId('workspace-notice')).toContainText('saved in browser library');
    }
    await page.route('**/api/library/projects', async route => {
      const { title, project } = route.request().postDataJSON();
      fixture.seed(title, { revisions: [project] });
      if (recovery.endsWith('failed list')) fixture.projectListFailures.push(503);
      return route.abort();
    }, { times: 1 });
    await page.clock.runFor(2100);
    await expect(page.getByTestId('workspace-notice')).toContainText('Online save unconfirmed');
    if (browserCopy) {
      await projectAction(page, 'New project');
      const projects = await openProjectsPanel(page);
      await projects.getByRole('button', { name: 'On this device', exact: true }).click();
      await projects.getByRole('button', { name: 'Open Paper Lantern' }).click();
    } else {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('data-workspace-assets-ready', 'true');
    }
    await expect(page.getByTestId('project-name-edit')).toHaveText('Paper Lantern');
    await rename(page, 'Lantern restored locally');
    await page.clock.runFor(2500);
    expect(projectWrites(fixture)).toEqual([]);
    await expect(page.getByTestId('project-online-status')).toHaveCount(0);
    if (browserCopy) {
      const panel = await onlineLibrary(page);
      await panel.getByLabel('Online project title').fill('Lantern restored locally');
      await panel.getByRole('button', { name: 'Create online project' }).click();
    } else {
      await projectAction(page, 'Save project');
      await page.getByRole('button', { name: 'Save online', exact: true }).click();
    }
    await page.clock.runFor(2200);
    expect(projectWrites(fixture)).toEqual([]);
    await expect(page.getByTestId('project-online-status')).toHaveCount(0);
    const copy = page.getByRole('button', { name: 'Save as separate copy', exact: true });
    await expect(copy).toBeVisible();
    await copy.click();
    await page.clock.runFor(2000);
    await expect.poll(() => [...fixture.projects.values()].map(item => item.document.name))
      .toEqual(['Paper Lantern', 'Lantern restored locally']);
    expect(projectWrites(fixture)).toEqual(['POST /projects']);
  });
}
