// "Setup guide": a browser holding only the untouched starter project sees three
// drawn steps on Card Home (plug in the card, open what it plays, turn on the
// lights). It is dismissable, never gates anything, never returns once put
// away, and never shows to a browser that holds the owner's own work.
import { test, expect } from '@playwright/test';
import { createCardSimulator, readyInstallProject } from './harness/cardSimulator';
import { cardState, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION } from './harness/cardStates';

const guide = (page: any) => page.getByTestId('first-run-guide');

test('a new computer with no card answering sees Setup guide, and putting it away is permanent', async ({ page }) => {
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect(guide(page)).toBeVisible({ timeout: 30000 });
  await expect(guide(page)).toContainText('Setup guide');
  // Three steps, the first is current and its door is the one primary button.
  await expect(page.getByTestId('first-run-card')).toHaveAttribute('data-current', 'true');
  await expect(page.getByTestId('first-run-project')).toHaveAttribute('data-done', 'false');
  await expect(page.getByTestId('first-run-lights')).toHaveAttribute('data-done', 'false');
  await expect(page.getByTestId('first-run-card-door')).toBeEnabled();
  await expect(guide(page).getByRole('button').first()).toHaveText('Find my card');
  await expect(guide(page)).toContainText('USB data cable. Two sockets? Use COM.');
  await expect(guide(page).getByRole('img', { name: /socket marked COM/ })).toBeVisible();
  await expect(guide(page).locator('.sh-step:visible')).toHaveCount(1);
  await expect(guide(page).locator('.btn.primary')).toHaveCount(1);
  // Sign-in is one quiet row, not a numbered step.
  await expect(page.getByTestId('first-run-sign-in-door')).toBeVisible();
  await expect(page.getByTestId('first-run-sign-in')).toHaveCount(0);

  await page.getByTestId('first-run-guide-dismiss').click();
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByTestId('setup-connect-card')).toHaveClass(/\bprimary\b/);
  expect(await page.evaluate(() => localStorage.getItem('lw_first_run_guide_v1'))).toBe('done');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('setup-progress')).toBeVisible({ timeout: 30000 });
  await expect(guide(page)).toHaveCount(0);
});

test('a browser that holds the owner’s own project never sees the guide', async ({ page }) => {
  await readyInstallProject(page, project => { project.name = 'My own piece'; });
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('setup-progress')).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(800);
  await expect(guide(page)).toHaveCount(0);
});

test('blocked storage leaves the guide showing and does not break the page', async ({ page }) => {
  await page.addInitScript(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      if (key === 'lw_first_run_guide_v1') throw new Error('blocked');
      return real.call(this, key, value);
    };
  });
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect(guide(page)).toBeVisible({ timeout: 30000 });
  await page.getByTestId('first-run-guide-dismiss').click();
  await expect(guide(page)).toHaveCount(0);
});

test('a fresh browser meeting a card that holds a project picks it up and the guide goes away', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = createCardSimulator(cardState('playing'));
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.id || ''; } catch { return ''; }
  }), { timeout: 25000 }).toBe('lwproj-matrix-piece');
  await expect(guide(page)).toHaveCount(0);
});

test('the quiet sign-in row opens Google sign-in, not the old library login that answers 401 to a signed-out owner', async ({ page }) => {
  const visited: string[] = [];
  await page.route('**/api/library/login**', route => { visited.push('library/login'); return route.fulfill({ status: 401, body: '{}' }); });
  await page.route('**/api/account/google/start**', route => {
    visited.push('google/start');
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>google</p>' });
  });
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect(guide(page)).toBeVisible({ timeout: 30000 });
  await page.getByTestId('first-run-sign-in-door').click();
  await expect.poll(() => visited).toEqual(['google/start']);
  // The screen to come back to is kept for the return from Google.
  expect(await page.evaluate(() => sessionStorage.getItem('lw_studio_google_return_v1'))).toContain('#screen=card');
});

async function connectedPracticeCard(page: any, stateId: string) {
  const card = createCardSimulator(cardState(stateId));
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId }: any) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
  return card;
}

test('a fresh browser with a practice card reaches "Your lights are on." in at most three presses, and the card got the look', async ({ page }) => {
  const card = await connectedPracticeCard(page, 'installed-legacy-fp');
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect(guide(page)).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('first-run-card')).toHaveAttribute('data-done', 'true', { timeout: 30000 });

  let presses = 0;
  const before = card.requests.filter(request => request.method === 'POST' && request.path === '/api/control').length;
  // The card answers and can be commanded, so the lights need no other step first.
  // Step 3: the card's own looks, as tiles. One tap plays one.
  const tile = guide(page).locator('[data-testid^="first-run-look-"]').first();
  await expect(tile).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('first-run-lights')).toHaveAttribute('data-current', 'true');
  await expect(page.getByTestId('first-run-project-door')).toHaveCount(0);
  const testId = (await tile.getAttribute('data-testid')) || '';
  const lookId = testId.replace('first-run-look-', '');
  await tile.click();
  presses += 1;
  await expect(page.getByTestId('first-run-success')).toContainText('Your lights are on.', { timeout: 20000 });
  expect(presses).toBeLessThanOrEqual(3);
  const writes = card.requests.filter(request => request.method === 'POST' && request.path === '/api/control');
  expect(writes.length).toBeGreaterThan(before);
  const played = writes.map(request => request.body as Record<string, unknown>).find(body => body?.patternId === lookId);
  expect(played, 'the card received the chosen look').toBeTruthy();
  // It never asks for more light than the card already gives.
  expect(played && 'brightness' in played).toBeFalsy();
  expect(card.playingId()).toBe(lookId);

  // The success card stays until a door is pressed; Done puts it away for good.
  await page.waitForTimeout(600);
  await expect(page.getByTestId('first-run-success')).toBeVisible();
  await expect(page.getByTestId('first-run-layout')).toBeVisible();
  await expect(page.getByTestId('first-run-looks')).toBeVisible();
  await page.getByTestId('first-run-done').click();
  await expect(guide(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lw_first_run_guide_v1'))).toBe('done');
});

test('a blank card does not dead-end: setup starts with the lights, without a second setup prompt', async ({ page }, info) => {
  await connectedPracticeCard(page, 'factory-blank');
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('setup-identity-installed')).toHaveText('This card is empty.', { timeout: 30000 });
  if (process.env.LW_CARD_SHOTS === '1') await page.screenshot({ path: info.outputPath('blank-overview.png') });
  await page.getByRole('button', { name: 'Card setup and settings', exact: true }).click({ timeout: 5000 });
  await expect(page.getByRole('heading', { name: 'Card setup and settings', exact: true })).toBeInViewport();
  const step = page.getByTestId('setup-active-task');
  const lights = step.getByRole('button', { name: 'Find and count the lights' });
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 760 });
    await expect(page.getByTestId('first-run-project-door')).toHaveCount(0);
    await expect(lights).toBeEnabled();
    await expect(step).toBeVisible();
    if (process.env.LW_CARD_SHOTS === '1') await page.screenshot({ path: info.outputPath(`blank-settings-${width}.png`) });
    const phase = page.getByTestId('setup-phase-lights');
    expect(await phase.evaluate(el => el.clientWidth >= 230 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await step.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect((await lights.boundingBox())?.height).toBeGreaterThanOrEqual(width === 320 ? 44 : 32);
  }
  await expect(guide(page).locator('[data-testid^="first-run-look-"]')).toHaveCount(0);
  await lights.click();
  await expect(page).toHaveURL(/#screen=discovery/);
});
