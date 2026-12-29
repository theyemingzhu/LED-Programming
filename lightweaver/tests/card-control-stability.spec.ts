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
