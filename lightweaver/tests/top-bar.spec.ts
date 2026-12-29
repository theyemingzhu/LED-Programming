import { expect, test, type Page } from '@playwright/test';
import { cardState } from './harness/cardStates';
import { bootConnected, configWrites } from './harness/interruptions';
import { createPracticeCard } from './harness/practiceTiming';

// The top bar, one row (Adrian, 2026-12-23): pages on the left, then the project;
// on the right the preview controls, the card (name, Live, Save to card) and the account.

const SHOTS = process.env.LW_TOP_BAR_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.mouse.move(600, 600); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const SESSION = { username: 'member', displayName: 'Studio member', role: 'owner', mustChangePassword: false };

async function open(page: Page, { hash = '#screen=layout', width = 1440, signedIn = false } = {}) {
  await page.setViewportSize({ width, height: 900 });
  if (signedIn) await page.route('**/api/account/methods*', route => route.fulfill({ json: { enabled: true, google: true, email: true } }));
  if (signedIn) await page.route('**/api/library/projects*', route => route.fulfill({ json: { projects: [] } }));
  if (signedIn) await page.route('**/api/account/session*', route => route.fulfill({ json: { session: SESSION } }));
  return bootConnected(page, createPracticeCard(cardState('playing'), { timing: 'fast' }), { hash });
}
const left = async (page: Page, id: string) => Math.round((await page.getByTestId(id).first().boundingBox())!.x);

for (const width of [1440, 1240]) {
  test(`Layout's bar is one row at ${width}px, in reading order, with the card's controls together`, async ({ page }) => {
    await open(page, { width });
    await expect(page.getByTestId('card-project-chip')).toBeVisible({ timeout: 30_000 });
    const ids = ['menu-button', 'topbar-brand', 'room-switch', 'project-name-edit', 'layout-preview-play', 'layout-light', 'layout-check-and-install', 'topbar-account'];
    const xs = [];
    for (const id of ids) xs.push(await left(page, id));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    const bar = await page.locator('header.topbar').evaluate(node => ({ scroll: node.scrollWidth, client: node.clientWidth, height: node.offsetHeight }));
    expect(bar.scroll).toBeLessThanOrEqual(bar.client);
    expect(bar.height).toBe(44);
    await expect(page.getByTestId('room-switch')).toContainText('CardLayoutPatterns');
    await expect(page.getByTestId('topbar-account')).toHaveText('Sign in');
    await shot(page, `layout-${width}`);
  });
}

test('What the piece is doing holds one place on Layout and Patterns, with no Save to card to press', async ({ page }) => {
  await open(page);
  const layoutSave = page.getByTestId('layout-check-and-install');
  const follows = () => expect(page.getByTestId('piece-status')).toContainText('The piece follows your screen', { timeout: 30_000 });
  await expect(layoutSave).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
  // Opening the right drawing is not a request to take the lights from
  // another screen. A deliberate pattern choice starts live editing.
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing');
  await expect(layoutSave).toContainText('On the card');
  await page.getByTestId('mode-arrange').click();
  await page.getByTestId('layers-panel').locator('.lyr-scroll .lyr-row').first().click();
  await page.getByTestId('pattern-swatch-ocean').click();
  await follows();
  const before = (await layoutSave.boundingBox())!;
  await shot(page, 'layout-on-the-card');

  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Changed');
  await page.getByTestId('project-name-input').press('Enter');
  await expect(layoutSave).toHaveAttribute('data-save-state', 'differs');
  await follows();
  expect(await layoutSave.boundingBox()).toEqual(before);
  await shot(page, 'layout-differs');

  await page.getByTestId('room-switch').getByRole('button', { name: 'Patterns' }).click();
  const patternSave = page.locator('header').getByTestId('pattern-install-on-card');
  await expect(patternSave).toHaveAttribute('data-save-state', 'differs');
  await expect(layoutSave).toHaveCount(0);
  expect(await patternSave.boundingBox()).toEqual(before);
  await shot(page, 'patterns-differs');

  await page.getByTestId('room-switch').getByRole('button', { name: 'Card' }).click();
  await expect(page.locator('header .lw-save-card')).toHaveCount(0);
  await expect(page.getByTestId('piece-status')).toHaveCount(0);
});

test('the chip at the bottom says only the connection where the bar says what the piece is doing, and pressing the words saves without leaving Layout', async ({ page }) => {
  const card = await open(page);
  const chip = page.getByTestId('card-link-status');
  const save = page.getByTestId('layout-check-and-install');
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Changed');
  await page.getByTestId('project-name-input').press('Enter');
  await expect(save).toHaveAttribute('data-save-state', 'differs');
  await expect(chip).toHaveText('Connected');
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing');
  await expect(save).toBeEnabled();
  await expect(save).toContainText('Save to card');
  await expect(page.getByText('Save to card', { exact: true })).toHaveCount(1);
  expect(configWrites(card)).toHaveLength(0);
  await shot(page, 'one-save');
  await page.getByTestId('room-switch').getByRole('button', { name: 'Patterns' }).click();
  await expect(page.getByTestId('pattern-install-on-card')).toBeEnabled();
  await expect(chip).toHaveText('Connected');
  // The Card page has no Save in the bar, so the chip still offers it there.
  await page.getByTestId('room-switch').getByRole('button', { name: 'Card' }).click();
  await expect(chip).toHaveText('Save to card');
  await page.getByTestId('room-switch').getByRole('button', { name: 'Layout' }).click();
  expect(configWrites(card)).toHaveLength(0);
  await save.click();
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
  await expect(page).toHaveURL(/screen=layout/);
  expect(configWrites(card)).toHaveLength(1);
});

test('Wiring, Arrange and Build stay where they are whichever is open', async ({ page }) => {
  await open(page);
  const tabs = page.getByTestId('layers-modes').getByRole('tab');
  await page.getByTestId('mode-arrange').dispatchEvent('click');
  await expect(tabs).toHaveCount(3);
  const boxes = async () => Promise.all((await tabs.all()).map(async tab => { const box = (await tab.boundingBox())!; return [box.x, box.width]; }));
  const arrange = await boxes();
  await tabs.nth(0).click();
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  expect(await boxes()).toEqual(arrange);
  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  expect(await boxes()).toEqual(arrange);
});

test('Facing is set on the strip, shows by itself, and is still set after a reload', async ({ page }) => {
  await open(page);
  await page.getByTestId('mode-arrange').dispatchEvent('click');
  await expect(page.getByTestId('layout-preview-facing')).toHaveCount(0);
  await expect(page.getByTestId('layout-preview-coverage')).toHaveCount(0);
  await page.locator('[data-layer-ref^="strip"]').first().click();
  const light = page.getByTestId('layout-light');
  if (await light.getAttribute('aria-pressed') !== 'true') await light.click();
  await expect(page.getByTestId('layout-light-wash').locator('circle').first()).toBeAttached();
  await expect(page.getByTestId('layout-light-directed')).toHaveCount(0);

  const angle = page.getByTestId('sadv-facing-angle');
  await angle.fill('90');
  await angle.press('Enter');
  await expect(page.getByTestId('layout-light-directed')).toBeAttached();
  await expect(page.getByTestId('layout-light-wash').locator('circle')).toHaveCount(0);
  await angle.fill('0');
  await angle.press('Enter');
  await expect(page.getByTestId('layout-light-directed'), 'straight up is a direction too').toBeAttached();
  await shot(page, 'facing');

  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.strips?.[0]?.facingSet);
  await expect.poll(saved).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('layout-light')).toBeVisible();
  if (await light.getAttribute('aria-pressed') !== 'true') await light.click();
  await expect(page.getByTestId('layout-light-directed')).toBeAttached();
});

test('the View menu and the zoom readout show the same list', async ({ page }) => {
  await open(page);
  await page.getByTestId('menu-button').click();
  await page.getByTestId('menu-view').click();
  const labels = await page.getByTestId('menu-view-list').locator('.lw-menubar-label').allTextContents();
  await page.keyboard.press('Escape');
  await page.getByTestId('layout-canvas-zoom').click();
  const zoom = await page.getByRole('menu', { name: 'Zoom' }).locator('[role^="menuitem"] > span:first-child').allTextContents();
  expect(zoom).toEqual(labels);
  await shot(page, 'view-list');
});

test('signed in, the initial opens Account and Preferences', async ({ page }) => {
  await open(page, { signedIn: true });
  const account = page.getByTestId('topbar-account');
  await expect(account).toHaveText('S', { timeout: 15_000 });
  await account.click();
  const menu = page.getByTestId('account-menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Account', 'Preferences']);
  await shot(page, 'account-menu');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(account).toBeFocused();
  await account.click();
  await page.getByTestId('account-menu-preferences').click();
  await expect(page.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();
});

test('on a phone, signed out, Preferences is in Home under More', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  await page.getByLabel('More project pages').selectOption('preferences');
  await expect(page.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();
  await expect(page.getByTestId('projects-panel')).toHaveCount(0);
});

for (const visit of [false, true]) test('quiet save from Layout to Patterns ' + (visit ? 'with a passive Layout visit' : 'with the viewer left on Card'), async ({ page }) => {
  test.setTimeout(150_000);
  const viewer = await page.context().newPage();
  const practice = createPracticeCard({ ...cardState('playing'), ownerNoTouch: true } as any, { timing: 'fast' });
  const changeRoom = (tab: Page, name: string) => tab.getByTestId('room-switch').getByRole('button', { name, exact: true }).click();
  const controller = (tab: Page) => tab.getByTestId('controller-menu');
  const save = (tab: Page) => tab.getByTestId('layout-check-and-install');
  // Both tabs have a clean, verified copy before the edit. Do not seed
  // either tab again once they share a pending change in local storage.
  for (const tab of [page, viewer]) {
    await tab.setViewportSize({ width: 1440, height: 900 });
    await tab.addInitScript(() => {
      localStorage.setItem('lw_layout_owner_mode', '1');
      (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 600_000;
    });
    await bootConnected(tab, practice, { hash: '#screen=layout', visibleTab: true });
    await expect(save(tab)).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
  }
  const { card } = practice;
  const id = card.state.cardId;
  const projectId = card.state.projectId;
  const grant = () => page.evaluate(id => {
    const record = JSON.parse(localStorage.getItem('lw_card_controller_v1:' + id) || '{}');
    return record.active ? record.generation : null;
  }, id);
  const owed = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_keep_on_piece_v1') || '[]'));
  const viewerWrites: string[] = [];
  viewer.on('request', request => {
    const { hostname, pathname } = new URL(request.url());
    if (request.method() === 'POST' && hostname === 'lightweaver.local'
      && !pathname.endsWith('/projects/read')) viewerWrites.push(pathname);
  });
  await changeRoom(viewer, 'Card');
  await expect(save(viewer)).toHaveCount(0);
  await page.bringToFront();
  await page.getByTestId('mode-arrange').click();
  await page.getByTestId('layers-panel').getByRole('treeitem', { level: 1, name: /GPIO 18/ })
    .getByText('GPIO 18', { exact: true }).click();
  await page.getByTestId('pattern-swatch-ocean').click();
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 20_000 });
  await expect(controller(page)).toHaveAttribute('data-state', 'owned');
  await expect(controller(viewer)).toHaveAttribute('data-state', 'other', { timeout: 10_000 });
  const generation = await grant();
  expect(generation).toBeGreaterThan(0);
  await expect.poll(owed).toContain(projectId);
  if (visit) {
    await changeRoom(viewer, 'Layout');
    await expect(save(viewer)).toBeVisible();
    await expect(controller(viewer)).toHaveAttribute('data-state', 'other');
    await expect(viewer.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing');
  }
  await page.bringToFront();
  expect.soft(await owed(), 'a viewer cannot settle the editor’s change').toContain(projectId);
  expect(viewerWrites).toEqual([]);
  expect(configWrites(card)).toHaveLength(0);
  // Leave natural startup, viewer rendering and the controller claim outside
  // the short clock. The Patterns activation must arm its own quiet timer.
  const quietMs = 3500;
  await page.evaluate(ms => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = ms; }, quietMs);
  await changeRoom(page, 'Patterns');
  const patternSave = page.getByTestId('pattern-install-on-card');
  await expect(patternSave).toBeVisible();
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 20_000 });
  await expect(controller(page)).toHaveAttribute('data-state', 'owned');
  expect(await grant()).toBe(generation);
  await expect.poll(() => configWrites(card).length, { timeout: 25_000 }).toBe(1);
  await expect(patternSave).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
  await expect.poll(owed, { message: 'only the editor’s confirmed save settles the pending change' }).not.toContain(projectId);
  await page.waitForTimeout(quietMs + 500);
  const writes = configWrites(card);
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({ piece: { id: projectId } });
  expect(JSON.stringify(writes[0].body)).toContain('ocean');
  expect(viewerWrites).toEqual([]);
});

test('Layout adding its first layers by itself is not an edit: nothing is stored until something is changed', async ({ page }) => {
  // Three independent saves and a cancellation across the two editors.
  test.setTimeout(150_000);
  await page.addInitScript(() => {
    localStorage.setItem('lw_layout_owner_mode', '1');
    (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 2000;
  });
  const practice = createPracticeCard({ ...cardState('playing'), ownerNoTouch: true } as any, { timing: 'fast' });
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await bootConnected(page, practice, { hash: '#screen=layout' });
  const stores = () => configWrites(card).length;
  const savedLayers = () => page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3')!);
    return project.layout.groupings?.groupings?.[0]?.layers ?? [];
  });
  const save = page.getByTestId('layout-check-and-install');
  await expect(save).toHaveAttribute('data-save-state', 'on-card');
  // A suggested first layer is visible. It must not replace the original
  // section zones in the local recovery file or the card just by opening.
  await page.getByTestId('mode-arrange').click();
  const panel = page.getByTestId('layers-panel');
  await expect(panel.getByTestId('layers-whole-piece')).toBeVisible();
  const layer = panel.getByRole('treeitem', { level: 1, name: /GPIO 18/ });
  await expect(layer).toContainText('GPIO 18');
  await layer.getByText('GPIO 18', { exact: true }).click();
  await page.waitForTimeout(6000);
  expect(await savedLayers()).toEqual([]);
  expect(stores()).toBe(0);
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing');
  // A deliberate pattern change materializes the layer and takes control.
  await page.getByTestId('pattern-swatch-ocean').click();
  await expect.poll(async () => (await savedLayers())[0]?.look?.swatchId).toBe('ocean');
  await expect.poll(stores, { timeout: 30_000 }).toBe(1);
  await expect(save).toHaveAttribute('data-save-state', 'on-card');
  // Renaming while following still commits once, without a manual save.
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Changed');
  await page.getByTestId('project-name-input').press('Enter');
  await expect.poll(stores, { timeout: 30_000 }).toBe(2);
  await expect(save).toHaveAttribute('data-save-state', 'on-card');
  expect(stores()).toBe(2);
  expect(card.state.projectName).toBe('Changed');
  expect(configWrites(card).map(write => (write.body as any).piece.name)).toEqual(['Matrix piece', 'Changed']);
  await page.getByTestId('room-switch').getByRole('button', { name: 'Patterns' }).click();
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 30_000 });
  const nameInput = page.getByTestId('project-name-input');
  const edit = page.getByTestId('project-name-edit');
  await edit.click();
  await nameInput.fill('Cancelled');
  await nameInput.press('Escape');
  await expect(edit).toHaveText('Changed');
  await page.waitForTimeout(2500);
  expect(stores()).toBe(2);
  await edit.click();
  await nameInput.fill('From Patterns');
  await nameInput.press('Tab');
  await expect(edit).toHaveText('From Patterns');
  await expect.poll(() => card.state.projectName, { timeout: 30_000 }).toBe('From Patterns');
  expect(stores()).toBe(3);
  expect(configWrites(card).every(write => (write.body as any).piece.id === card.state.projectId)).toBe(true);
  await expect(page.getByTestId('pattern-install-on-card')).toHaveAttribute('data-save-state', 'on-card');
  // A confirmed receipt can land one render before a stale status drops
  // this same window's control. Wait for the preview to follow again and
  // verify that both the saved indicator and the actual title survive it.
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 30_000 });
  await expect(page.getByTestId('pattern-install-on-card')).toHaveAttribute('data-save-state', 'on-card');
  await shot(page, 'renamed-after-playing');
  const activeTitle = page.getByTestId('card-tabs').locator('[data-edited] .ct-piece');
  await expect(activeTitle).toHaveText('From Patterns');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(activeTitle).toHaveText('From Patterns', { timeout: 30_000 });
  await expect(edit).toHaveText('From Patterns');
  expect(stores()).toBe(3);
});
