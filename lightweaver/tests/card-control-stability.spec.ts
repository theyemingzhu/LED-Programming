import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';
import { LibraryFixture } from './harness/libraryFixture';
import { isLoopbackHost, isPrivateHost, physicalCardAllowed } from './harness/networkGuard';

const strip = { id: 'lw-111111111111', name: 'Rhodium', title: 'Test Strip', host: '192.168.41.51' };
const sky = { id: 'lw-222222222222', name: 'Sky', title: 'Tree', host: '192.168.41.52' };
const neon = { id: 'lw-333333333333', name: 'Neon', title: 'Mandala', host: '192.168.41.53' };
const tab = (page: Page, card: typeof strip) => page.locator('.ct-tab[data-card="' + card.id + '"]');

async function setup(page: Page, baseURL: string, cards: typeof strip[], selected: typeof strip) {
  if (physicalCardAllowed) throw Error('Run the footer checks with isolated practice cards only.');
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await installHttpsStudio(page, baseURL);
  const library = new LibraryFixture('owner');
  await library.install(page);
  const boards = [];
  for (const [i, card] of cards.entries()) {
    const project = createDefaultProject();
    project.id = 'lwproj-' + card.name.toLowerCase();
    project.name = card.title;
    project.layout.starterPending = false;
    const when = '2026-12-20T10:00:0' + i + '.000Z';
    library.projects.set('p-' + card.name, {
      id: 'p-' + card.name, title: project.name, document: project, archived: false, revision: 1,
      createdAt: when, updatedAt: when, createdBy: library.email, lastEditor: library.email, revisions: [],
    } as any);
    library.accountCards.push({
      cardId: card.id, name: card.name, hostname: 'lightweaver-' + card.id.slice(-4) + '.local', address: card.host,
      firmwareVersion: '1.9.1', buildNumber: 3500, projectId: project.id, projectTitle: project.name, lastSeenAt: when, createdAt: when,
    });
    const spec = {
      ...cardState('installed-different'), projectId: project.id, projectName: project.name, exactWrites: true,
      firmwareVersion: '1.9.1', buildNumber: 3500,
      ownerNoTouch: true, cardNameSupported: true, cardName: card.name,
    };
    const board = createCardSimulator(spec, { cardId: card.id });
    board.state.bootId = 'boot-' + card.name;
    boards.push(board);
    await board.install(page, [card.host]);
    if (card === selected) await page.addInitScript(({ id, host, project }) => {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({
        version: 1, id, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address: host,
        exactWritesRequired: true, pickerSelectionId: 'worker-picked-' + id,
      }));
      localStorage.setItem('lw_chip_card_host', host);
      localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
      localStorage.setItem('lw_layout_lights_down_v1', 'off');
    }, { id: card.id, host: card.host, project });
  }
  await allowLocalNetwork(page);
  return () => expect(boards.flatMap(board => board.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')
    .map(r => r.path))).toEqual([]);
}

async function measure(targets: Locator[]) {
  return Promise.all(targets.map(async target => {
    const box = await target.boundingBox();
    if (!box) throw Error('Missing footer control ' + target);
    return box;
  }));
}

test('Control groups each card with its own chip and keeps inspection read-only at phone width', async ({ page, baseURL }, info) => {
  const oxygen = { ...sky, name: 'Oxygen' };
  await page.setViewportSize({ width: 1440, height: 1000 });
  const readOnly = await setup(page, baseURL!, [oxygen, neon], oxygen);
  await page.goto(STUDIO_ORIGIN + '/#screen=card', { waitUntil: 'domcontentloaded' });
  const control = page.getByTestId('controller-menu');
  const panel = page.getByTestId('controller-panel');
  await expect(control).toHaveAttribute('data-card-id', oxygen.id, { timeout: 20_000 });
  await expect(tab(page, neon)).toHaveAttribute('data-dot', 'on');
  await control.press('Enter');
  await expect(panel).toBeFocused();
  const rows = panel.getByTestId('controller-row');
  await expect(rows).toHaveCount(2);
  await expect(panel.getByTestId('controller-claim')).toBeEnabled();
  await panel.screenshot({ path: info.outputPath('control-desktop.png') });
  for (const [card, symbol] of [[oxygen, 'O'], [neon, 'Ne']] as const) {
    const row = panel.getByRole('group', { name: card.name + ' · ' + card.id, exact: true });
    await expect(row).toContainText(card.id);
    await expect(row).toContainText(card.title);
    await expect(row).toContainText('Revision 4');
    await expect(row).toContainText('Firmware build 3500');
    await expect(row).toContainText('Wi-Fi');
    await expect(row).toContainText('Checked');
    await expect(row).toContainText('No one has control');
    await expect(row).toHaveAttribute('data-owned', 'false');
    const chip = row.locator('.ct-device-chip[aria-hidden="true"]');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText(symbol);
  }
  for (const name of ['Close', 'Recent check']) {
    await page.keyboard.press('Tab');
    await expect(panel.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(panel.getByTestId('controller-label')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(control).toBeFocused();
  await page.setViewportSize({ width: 320, height: 760 });
  await control.click();
  await expect(panel).toBeInViewport();
  await panel.screenshot({ path: info.outputPath('control-phone.png') });
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const row of await rows.all()) {
    await row.locator('.ct-device-chip').click();
    await expect(row).toHaveAttribute('data-owned', 'false');
  }
  await expect(control).toHaveAttribute('data-card-id', oxygen.id);
  await expect(control).toHaveAttribute('data-state', 'free');
  const other = panel.getByRole('group', { name: neon.name + ' · ' + neon.id, exact: true });
  await page.route('http://' + neon.host + '/api/status**', route => route.abort('connectionrefused'));
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await expect(other).toHaveAttribute('data-stale', 'true');
  await expect(other).toContainText('Last reply');
  await expect(other).toContainText('Last known');
  await expect(other).not.toContainText(/Firmware build|Wi-Fi|Mandala/);
  await expect(other.getByRole('button')).toHaveCount(0);
  await other.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: info.outputPath('control-stale.png') });
  await page.keyboard.press('Escape');
  await expect(control).toBeFocused();
  readOnly();
});

test('Control keeps keyboard focus when a card action replaces its button', async ({ page, baseURL }) => {
  const readOnly = await setup(page, baseURL!, [sky], sky);
  await page.goto(STUDIO_ORIGIN + '/#screen=card', { waitUntil: 'domcontentloaded' });
  const control = page.getByTestId('controller-menu');
  const panel = page.getByTestId('controller-panel');
  await expect(control).toHaveAttribute('data-card-id', sky.id, { timeout: 20_000 });
  await control.press('Enter');
  await expect(panel).toBeFocused();
  for (const [action, result] of [['view', 'view'], ['claim', 'owned'], ['release', 'view']]) {
    const button = panel.getByTestId('controller-' + action);
    await expect(button).toBeEnabled();
    await button.press('Enter');
    await expect(control).toHaveAttribute('data-state', result);
    expect.soft(await panel.evaluate(el => el.contains(document.activeElement)), action).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(control).toBeFocused();
  // If focus has already moved outside the dialog, Escape leaves it there.
  await control.press('Enter');
  await expect(panel).toBeFocused();
  const outside = page.getByTestId('card-tabs-add');
  await outside.focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(outside).toBeFocused();
  readOnly();
});

test('Control of Sky stays put when the second card’s Release expires', async ({ page, baseURL }) => {
  test.setTimeout(65_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const readOnly = await setup(page, baseURL!, [sky, neon], neon);
  await page.goto(STUDIO_ORIGIN + '/#screen=card', { waitUntil: 'domcontentloaded' });
  const control = page.getByTestId('controller-menu');
  const panel = page.getByTestId('controller-panel');
  const close = panel.getByRole('button', { name: 'Close', exact: true });
  await expect(control).toHaveAttribute('data-card-id', neon.id, { timeout: 20_000 });
  await expect(tab(page, sky)).toHaveAttribute('data-dot', 'on');
  await control.click();
  await panel.getByTestId('controller-claim').click();
  await expect(control).toHaveAttribute('data-state', 'owned');
  await close.click();
  await tab(page, sky).locator('.ct-main').click();
  await expect(control).toHaveAttribute('data-card-id', sky.id);
  await control.click();
  const other = panel.locator('[data-card-id="' + neon.id + '"]');
  await expect(other.getByTestId('controller-row-release')).toBeVisible();
  const label = panel.getByTestId('controller-label');
  const targets = [close, label, panel.getByTestId('controller-claim'), panel.getByTestId('controller-view')];
  await label.focus();
  const before = await measure(targets);
  await expect(other).toHaveAttribute('data-owned', 'false', { timeout: 24_000 });
  await expect(other.getByTestId('controller-row-release')).toHaveCount(0);
  await expect(label).toBeFocused();
  expect.soft(await measure(targets)).toEqual(before);
  await page.mouse.click(before[0].x + before[0].width / 2, before[0].y + 5);
  await expect(panel).toBeHidden();
  await expect(control).toBeFocused();
  await page.setViewportSize({ width: 390, height: 780 });
  await control.click();
  await expect(close).toBeInViewport();
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await label.focus();
  await page.keyboard.press('Escape');
  await expect(control).toBeFocused();
  readOnly();
});

test('a late project on the first of three cards keeps other tabs and Control under the pointer', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const readOnly = await setup(page, baseURL!, [strip, sky, neon], sky);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  await page.route('http://' + strip.host + '/api/status**', async route => {
    reading = true;
    await held;
    await route.fallback();
  });
  const control = page.getByTestId('controller-menu');
  const targets = [tab(page, sky), tab(page, neon), control, page.getByTestId('card-tabs-add')];
  let before: Awaited<ReturnType<typeof measure>>;
  try {
    await page.goto(STUDIO_ORIGIN + '/#screen=card', { waitUntil: 'domcontentloaded' });
    await expect(control).toHaveAttribute('data-card-id', sky.id, { timeout: 20_000 });
    await expect.poll(() => reading).toBe(true);
    await expect(tab(page, neon)).toHaveAttribute('data-dot', 'on');
    await expect(tab(page, strip)).not.toContainText(strip.title);
    before = await measure(targets);
  } finally { release(); }
  await expect(tab(page, strip).locator('.ct-piece')).toHaveText(strip.title);
  expect.soft(await measure(targets)).toEqual(before);
  await page.mouse.click(before[2].x + before[2].width / 2, before[2].y + before[2].height / 2);
  await expect(page.getByTestId('controller-panel')).toContainText('Control of Sky');
  await expect(control).toHaveAttribute('data-card-id', sky.id);
  readOnly();
});
