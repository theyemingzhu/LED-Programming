import { test, expect, type Page } from '@playwright/test';
import { openStudioPlace } from './harness/rooms';
import { useOwnerLayout } from './harness/ownerLayout';

const PATTERN_MODULE = '**/src/v3/lw-pattern.jsx*';
const SHOW_MODULE = '**/src/v3/lw-show.jsx*';

test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

test('a transient screen load failure recovers automatically', async ({ page }) => {
  let attempts = 0;
  await page.route(PATTERN_MODULE, async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await route.abort('failed');
      return;
    }
    await route.continue();
  });

  await page.goto('/#screen=layout');
  await openStudioPlace(page, 'Patterns');

  await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
  await expect(page.getByTestId('screen-error-fallback')).toHaveCount(0);
  expect(attempts).toBeGreaterThanOrEqual(2);
});

test('a repeated screen load failure guides the user without a reload loop', async ({ page }) => {
  let attempts = 0;
  await page.route(PATTERN_MODULE, async (route) => {
    attempts += 1;
    await route.abort('failed');
  });

  await page.goto('/#screen=layout');
  await openStudioPlace(page, 'Patterns');

  const recovery = page.getByTestId('screen-error-fallback');
  await expect(recovery).toBeVisible();
  await expect(recovery.getByRole('heading', { name: 'Let’s get you back to your work' })).toBeVisible();
  await expect(recovery).toContainText('Your project is safe');
  await expect(recovery.getByRole('button', { name: 'Try this screen again' })).toBeVisible();
  await expect(recovery.getByRole('button', { name: 'Open Layout' })).toBeVisible();
  await expect(recovery).not.toContainText('screen could not open');
  // Bounded sanitized diagnostics: support code + route + error name only.
  const supportCode = recovery.getByTestId('screen-recovery-support-code');
  await expect(supportCode).toBeVisible();
  await expect(supportCode).toContainText('LW-UI-102');
  await expect(supportCode).toContainText('screen=pattern');
  const supportText = await supportCode.textContent();
  expect(supportText).not.toMatch(/token|password|http:\/\/192\.|lightweaver\.local/i);
  expect(attempts).toBe(2);

  await recovery.getByRole('button', { name: 'Open Layout' }).click();
  await expect(page).toHaveURL(/#screen=layout/);
  await expect(page.getByRole('main')).toBeVisible();
});

test('automatic recovery preserves an edit made immediately before the failure', async ({ page }) => {
  let attempts = 0;
  await page.route(SHOW_MODULE, async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await route.abort('failed');
      return;
    }
    await route.continue();
  });

  await page.goto('/#screen=pattern');
  const aurora = page.locator('[data-pattern-id="aurora"]');
  await aurora.click();
  await openStudioPlace(page, 'Show');

  await expect(page.getByTestId('show-stage')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.pattern?.activePatternId)).toBe('aurora');
});

// This is the shell's Suspense fallback, after the welcome screen has
// mounted. Hold only the requested module and never contact a card.
test.describe('pending screen module', () => {
  function countDocuments(page: Page) {
    let requests = 0;
    page.on('request', request => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) requests++;
    });
    return () => requests;
  }

  async function isolateScreen(page: Page, baseURL: string) {
    await page.clock.install();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(baseURL!).origin || route.request().method() !== 'GET') return route.abort();
      if (url.pathname === '/api/account/session') return route.fulfill({ status: 401, json: { error: { code: 'unauthenticated' } } });
      if (url.pathname === '/api/account/methods') return route.fulfill({ json: { enabled: true, email: true, google: false } });
      if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
      return route.fallback();
    });
  }

  test.beforeEach(async ({ page, baseURL }) => isolateScreen(page, baseURL!));

  async function holdModule(page: Page, name: 'card' | 'pattern' | 'show', fail = false) {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(new RegExp('/(?:src/v3/lw-' + name + '\\.jsx|assets/lw-' + name + '-[^/]+\\.js)(?:\\?|$)'), async route => {
      await pending;
      if (fail) await route.abort('failed');
      else await route.fallback();
    });
    return release;
  }

  test('guest can wait on a narrow screen, with one visible action and no forced reload', async ({ page }) => {
    const documents = countDocuments(page);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
    const release = await holdModule(page, 'card');
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Open the Studio' }).click();
      const pane = page.locator('.route-loading');
      const reload = pane.getByRole('button', { name: 'Reload Studio' });
      await expect(pane).toBeVisible();
      await page.clock.fastForward(10_000);
      await expect(reload).toHaveCount(0);
      await page.clock.fastForward(2_100);
      await expect(pane.getByRole('status')).toContainText('wait or reload');
      await expect(reload).toBeInViewport({ ratio: 1 });
      await expect(reload).not.toBeFocused();
      await reload.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(reload).toBeFocused();
      await page.clock.fastForward(30_000);
      await expect(reload).toHaveCount(1);
      await expect(pane.getByRole('status')).toHaveCount(1);
      expect(await pane.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    } finally { release(); }
    await expect(page.getByTestId('setup-connect-card')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload Studio' })).toHaveCount(0);
    expect(documents()).toBe(1);
  });

  test('busy work and a failed safety copy keep the draft open, then a manual retry keeps the edit', async ({ page }) => {
    const documents = countDocuments(page);
    const release = await holdModule(page, 'pattern');
    try {
      await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
      await openStudioPlace(page, 'Patterns');
      await expect(page.locator('.route-loading')).toBeVisible();
      await page.clock.fastForward(12_100);
      const reload = page.getByRole('button', { name: 'Reload Studio' });
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw-hardware-operation-active', { detail: { active: true } })));
      await reload.click();
      await expect(page.locator('.route-loading')).toContainText('Finish');
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('lw-hardware-operation-active', { detail: { active: false } }));
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith('lw_autosave_v3')) throw new DOMException('Storage full', 'QuotaExceededError');
          write.call(this, key, value);
        };
        window.addEventListener('restore-test-storage', () => { Storage.prototype.setItem = write; }, { once: true });
      });
      await page.getByTestId('project-name-edit').click();
      await page.getByTestId('project-name-input').fill('Slow screen draft');
      await page.getByTestId('project-name-input').press('Enter');
      await reload.click();
      await expect(page.locator('.route-loading')).toContainText('safety copy');
      await expect(page.getByTestId('project-name-edit')).toContainText('Slow screen draft');
      expect(documents()).toBe(1);
      await page.evaluate(() => window.dispatchEvent(new Event('restore-test-storage')));
      await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), reload.press('Enter')]);
    } finally { release(); }
    await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
    await expect(page.getByTestId('project-name-edit')).toContainText('Slow screen draft');
    await expect(page).toHaveURL(/#screen=pattern/);
    expect(documents()).toBe(2);
  });

  test('a slow screen protects both recovery copies when another tab has a newer draft', async ({ page, baseURL }) => {
    const documents = countDocuments(page);
    const release = await holdModule(page, 'pattern');
    const other = await page.context().newPage();
    const readCopies = () => other.evaluate(() => [
      localStorage.getItem('lw_autosave_v3'), localStorage.getItem('lw_autosave_v3_backup'),
    ]);
    try {
      await isolateScreen(other, baseURL!);
      await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
      await openStudioPlace(page, 'Patterns');
      await expect(page.locator('.route-loading')).toBeVisible();
      await page.clock.fastForward(12_100);
      const reload = page.getByRole('button', { name: 'Reload Studio' });
      await expect(reload).toBeVisible();
      await other.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
      await other.getByTestId('project-name-edit').click();
      await other.getByTestId('project-name-input').fill('Later tab mosaic');
      await other.getByTestId('project-name-input').press('Enter');
      await expect.poll(readCopies).toEqual([expect.stringContaining('Later tab mosaic'), expect.stringContaining('Later tab mosaic')]);
      const newer = await readCopies();
      await page.bringToFront();
      await reload.click();
      expect(await readCopies()).toEqual(newer);
      await expect(page.locator('.route-loading')).toContainText('safety copy');
      await page.clock.fastForward(1500);
      expect(documents()).toBe(1);
      expect(await readCopies()).toEqual(newer);
    } finally {
      release();
      await other.close();
    }
  });

  for (const fail of [false, true]) test('a slow pane cannot reload the new tab after a late ' + (fail ? 'failure' : 'completion'), async ({ page }) => {
    const documents = countDocuments(page);
    const release = await holdModule(page, 'show', fail);
    try {
      await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
      await openStudioPlace(page, 'Show');
      await expect(page.locator('.route-loading')).toBeVisible();
      await page.clock.fastForward(12_100);
      await expect(page.getByRole('button', { name: 'Reload Studio' })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
      await page.clock.fastForward(13_000);
      await expect(page.locator('.route-loading button')).toHaveCount(0);
    } finally { release(); }
    const background = page.getByTestId(fail ? 'screen-error-fallback' : 'show-stage');
    await expect.poll(async () => documents() > 1 ? 'reloaded' : await background.count() ? 'settled' : 'pending').toBe('settled');
    await expect(page).toHaveURL(/#screen=pattern/);
    expect(documents()).toBe(1);
  });
});
