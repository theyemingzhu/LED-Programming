import type { Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { LibraryFixture, json } from './harness/libraryFixture';
import { openProjectsPanel, projectAction } from './harness/projectActions';

// A fresh fictional worker. Only the local test bundle and in-memory routes
// may answer this page. No sign-in, real library, network card or file access.
test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
  await context.routeWebSocket(url => url.host !== new URL(baseURL!).host, socket => socket.close());
});

async function start(page: Page, fixture: LibraryFixture) {
  await fixture.install(page);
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
