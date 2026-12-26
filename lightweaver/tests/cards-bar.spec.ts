// The cards on the bottom bar: two cards on one Wi-Fi, one Studio. Which one is
// being edited, switching, swapping, and what never happens without a press that
// names it. Contract: docs/cards-bar.md.
import { expect, test, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { cardState } from './harness/cardStates';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';

const TREE_CARD = 'lw-40402bad4f7c';
const MANDALA_CARD = 'lw-283e4e8fee68';
const TREE_HOST = '192.168.18.70';
const MANDALA_HOST = '192.168.18.22';
const SHOTS = process.env.LW_CARDS_BAR_SHOTS || '';

function piece(name: string, count: number, shape: 'ring' | 'tree') {
  const project = createDefaultProject();
  project.id = `lwproj-${name.toLowerCase()}`;
  project.name = name;
  const line = (from: number, to: number, at: (t: number) => [number, number]) => Array.from({ length: to - from }, (_, index) => {
    const [x, y] = at(index / (to - from));
    return { x, y };
  });
  const parts = shape === 'ring'
    ? [170, 120, 70].map((radius, ring) => line(0, Math.round(count / 3), t => {
      const wave = radius + (ring === 2 ? 0 : 18) * Math.sin(t * Math.PI * 16);
      return [200 + Math.cos(t * Math.PI * 2) * wave, 200 + Math.sin(t * Math.PI * 2) * wave];
    }))
    : [[200, 380, 200, 60], [200, 270, 90, 170], [200, 270, 310, 170], [200, 190, 120, 90], [200, 190, 280, 90]].map(([x1, y1, x2, y2]) => (
      line(0, Math.round(count / 5), t => [x1 + (x2 - x1) * t + 12 * Math.sin(t * 5), y1 + (y2 - y1) * t])));
  project.layout.starterPending = false;
  project.layout.strips = parts.map((pixels, index) => ({
    ...project.layout.strips[0], id: `${name}-${index + 1}`, name: `${name} ${index + 1}`,
    pathData: `M ${pixels.map(point => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' L ')}`, pixelCount: pixels.length, pixels,
  }));
  return project;
}
const tree = piece('Tree', 300, 'tree');
const mandala = piece('Mandala', 402, 'ring');

async function studio(page: Page, baseURL: string, { linked = false, extra = 0, mandalaOn = true, hash = '#screen=layout' } = {}) {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const make = (project: typeof tree, cardId: string) => createPracticeCard({
    ...cardState('installed-different'), projectId: project.id, projectName: project.name, exactWrites: true, ownerNoTouch: true,
  } as any, { timing: 'fast', cardId, previewPlayback: { syncZones: false, zones: [] } }).card;
  const cards = { tree: make(tree, TREE_CARD), mandala: make(mandala, MANDALA_CARD) };
  // Two real cards never share a start-up id.
  cards.mandala.state.bootId = 'boot-mandala-1';
  await installHttpsStudio(page, baseURL);
  const library = new LibraryFixture('owner');
  await library.install(page);
  for (const [id, document] of [['c-tree', tree], ['c-mandala', mandala]] as const) {
    library.projects.set(id, {
      id, title: document.name, document: structuredClone(document), archived: false, revision: 1,
      createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', createdBy: library.email, lastEditor: library.email, revisions: [],
    } as any);
  }
  const row = (id: string, project: typeof tree | null, address: string, created: number) => ({
    cardId: id, name: null, hostname: `lightweaver-${id.slice(-4)}.local`, address, firmwareVersion: '1.9.1', buildNumber: 3500,
    projectId: project?.id || null, projectTitle: project?.name || null, lastSeenAt: '2026-12-25T10:00:00.000Z', createdAt: `2026-12-01T10:00:${String(created).padStart(2, '0')}.000Z`,
  });
  library.accountCards = [row(TREE_CARD, tree, TREE_HOST, 1), row(MANDALA_CARD, mandala, MANDALA_HOST, 2),
    ...Array.from({ length: extra }, (_, index) => row(`lw-0000000000${10 + index}`, null, `192.168.18.${100 + index}`, 3 + index))];
  if (linked) {
    const home = library.seedPlace('Studio wall');
    const pieces = [library.seedArtwork({ placeId: home.id, name: 'Tree', projectId: 'c-tree', cardId: TREE_CARD } as any),
      library.seedArtwork({ placeId: home.id, name: 'Mandala', projectId: 'c-mandala', cardId: MANDALA_CARD } as any)];
    library.placeLinks.set(home.id, pieces.map(item => item.id));
  }
  await cards.tree.install(page, [TREE_HOST]);
  if (mandalaOn) await cards.mandala.install(page, [MANDALA_HOST]);
  await page.addInitScript(({ id, address, document }) => {
    window.open = () => null;
    if (localStorage.getItem('lw_card_identity_v1')) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address }));
    localStorage.setItem('lw_chip_card_host', address);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(document));
    localStorage.setItem('lw_layout_lights_down_v1', 'off');
  }, { id: TREE_CARD, address: TREE_HOST, document: tree });
  await allowLocalNetwork(page);
  await page.goto(`${STUDIO_ORIGIN}/${hash}`, { waitUntil: 'domcontentloaded' });
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 45_000 });
  return { cards, library };
}

const tab = (page: Page, id: string) => page.locator(`.ct-tab[data-card="${id}"]`);
const press = (page: Page, id: string) => tab(page, id).locator('.ct-main').click();
const openMenu = (page: Page, id: string) => tab(page, id).getByTestId('card-tab-menu').click();
const menu = (page: Page) => page.getByTestId('card-summary');
// Anything that would change what a card plays or how its lights are wired.
const PROJECT_WRITES = ['/api/config', '/api/wiring/candidate', '/api/wiring/activate', '/api/projects/commit'];
const configWrites = (card: any) => card.requests.filter((request: any) => request.method === 'POST' && PROJECT_WRITES.includes(request.path));
const openId = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id);
async function shot(page: Page, name: string) { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } }

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });

test('two cards: each has a tab, the edited one is marked, and Edit switches without writing to either', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!);
  await expect(tab(page, TREE_CARD)).toContainText('Sky');
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await expect(tab(page, MANDALA_CARD)).toContainText('Spirit');
  await expect(tab(page, MANDALA_CARD)).not.toHaveAttribute('data-edited', 'true');
  await expect(page.getByTestId('project-on-card')).toHaveText('on Sky');
  await expect(page.getByTestId('topbar-card-chip')).toHaveCount(0);
  await shot(page, '1-two-cards');

  await openMenu(page, MANDALA_CARD);
  await expect(menu(page)).toContainText('Mandala');
  // The arrow only opened a menu.
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  await shot(page, '2-menu');
  // One press on the tab is the whole switch.
  await press(page, MANDALA_CARD);
  await expect(menu(page)).toHaveCount(0);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('project-on-card')).toHaveText('on Spirit');
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on');
  await expect(tab(page, TREE_CARD)).not.toHaveAttribute('data-edited', 'true');
  await shot(page, '3-switched');
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a change made just before the switch is saved, and is there again on the way back', async ({ page, baseURL }) => {
  const { library } = await studio(page, baseURL!);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  // Opened from the account, as every switch does.
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await press(page, TREE_CARD);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Winter tree');
  await page.getByTestId('project-name-input').press('Enter');
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  expect((library.projects.get('c-tree') as any).document.name).toBe('Winter tree');
  await press(page, TREE_CARD);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('project-name-edit')).toHaveText('Winter tree');
});

test('putting the open layout on another card names both and waits for the second press', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-put').click();
  await expect(page.getByTestId('card-menu-confirm')).toContainText('Spirit will play Tree instead of Mandala. Mandala stays saved');
  await shot(page, '4-swap');
  expect(configWrites(cards.mandala)).toEqual([]);
  await page.getByRole('button', { name: 'Keep Mandala' }).click();
  await expect(page.getByTestId('card-menu-put')).toBeVisible();
  expect(configWrites(cards.mandala)).toEqual([]);
  await page.getByTestId('card-menu-put').click();
  await page.getByTestId('card-menu-put-confirm').click();
  await expect.poll(() => configWrites(cards.mandala).length, { timeout: 40_000 }).toBeGreaterThan(0);
  // Other lights on the same card: the card asks for its light check, on its own page.
  await expect(page.getByRole('button', { name: 'The lights look correct' })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('heading', { name: 'Spirit', level: 1 })).toBeVisible();
  await shot(page, '9-light-check');
  expect(configWrites(cards.tree)).toEqual([]);
});

test('a card is renamed from its menu, also one Studio is not linked to, and the other names stay', async ({ page, baseURL }) => {
  await studio(page, baseURL!);
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-rename').click();
  await page.getByTestId('card-menu-name').fill('Hall');
  await page.getByTestId('card-menu-name').press('Enter');
  await expect(tab(page, MANDALA_CARD)).toContainText('Hall');
  await expect(tab(page, TREE_CARD)).toContainText('Sky');
});

test('a card with no power is gray, says what to do, and its layout can still be edited', async ({ page, baseURL }) => {
  await studio(page, baseURL!, { mandalaOn: false });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'off');
  await press(page, MANDALA_CARD);
  await expect(menu(page)).toContainText('Check that it has power');
  await expect(page.getByTestId('card-menu-connect')).toBeVisible();
  await expect(page.getByTestId('card-menu-put')).toHaveCount(0);
  await shot(page, '5-no-power');
  await page.getByTestId('card-menu-edit-anyway').click();
  await expect.poll(() => openId(page), { timeout: 20_000 }).toBe(mandala.id);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
});

test('linked cards share one frame, and more cards than fit wait behind one button in one row', async ({ page, baseURL }) => {
  await studio(page, baseURL!, { linked: true, extra: 16 });
  await expect(page.locator('.ct-slot[data-linked]')).toHaveCount(2, { timeout: 20_000 });
  await expect(page.getByRole('img', { name: 'Linked cards' })).toBeVisible();
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId('card-tabs-more')).toHaveText(/\d+ more/);
    const bar = await page.locator('footer.status-bar').evaluate(node => ({ height: node.offsetHeight, scroll: node.scrollWidth, client: node.clientWidth }));
    expect(bar.height).toBeLessThanOrEqual(32);
    expect(bar.scroll).toBeLessThanOrEqual(bar.client);
    await shot(page, `6-many-${width}`);
  }
  await page.getByTestId('card-tabs-more').click();
  await page.getByRole('dialog', { name: 'More cards' }).getByRole('button').last().click();
  await expect(menu(page)).toContainText('Compass');
});

test('the + offers a new card and a new layout, and the connected card is left alone', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!);
  await page.getByTestId('card-tabs-add').click();
  const add = page.getByRole('dialog', { name: 'Add new' });
  await expect(add.getByRole('button')).toHaveText([/^Connect a new card/, /^New layout/]);
  await shot(page, '10-add');
  await add.getByTestId('card-tabs-find').click();
  await expect(add).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find cards' })).toBeVisible();
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on');
  await page.keyboard.press('Escape');

  await page.getByTestId('card-tabs-add').click();
  await add.getByTestId('card-tabs-new-layout').click();
  await expect(add).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => openId(page)).not.toBe(tree.id);
  // Both cards keep their tab and what is on them; neither is being edited.
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on');
  await expect(tab(page, TREE_CARD)).not.toHaveAttribute('data-edited', 'true');
  await shot(page, '11-new-layout');
  // One press on the connected card's own tab goes back to what is on it.
  await press(page, TREE_CARD);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await expect.poll(() => openId(page)).toBe(tree.id);
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('on a phone the tabs sit in the status line and the menu is a sheet from below', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await studio(page, baseURL!, { hash: '#screen=layout' });
  // Two cards are both in sight beside the Studio number, never "1 more".
  await expect(tab(page, MANDALA_CARD)).toBeVisible();
  await expect(page.getByTestId('studio-freshness')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('card-tabs-add')).toBeInViewport({ ratio: 1 });
  await shot(page, '7-phone');
  await press(page, TREE_CARD);
  await expect(menu(page)).toBeVisible();
  const box = (await menu(page).boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(844);
  expect(box.width).toBe(390);
  await shot(page, '8-phone-menu');
});

// Studio stores the design by itself two quiet minutes after an edit
// (docs/piece-follows.md). It must be the edited piece's own card, whatever is
// open or connected when the time is up.
async function keeping(page: any, baseURL: string) {
  await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ ||= 600_000; });
  const { cards } = await studio(page, baseURL!);
  const quiet = (ms: number) => page.evaluate(value => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = value; }, ms);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const edited = async (id: string) => {
    await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  };
  // Each design is saved to its own card once, by hand, as the first save always is.
  const firstSave = async (card: any) => {
    await page.getByTestId('layout-check-and-install').click();
    const correct = page.getByRole('button', { name: 'The lights look correct' });
    await expect(correct).toBeVisible({ timeout: 40_000 });
    await correct.click();
    // Answered at once after the card's restart, also on a card opened from its
    // tab. A finished first save says so, or already opens Patterns.
    await expect(page.getByText('Installed on card', { exact: true })
      .or(page.getByRole('button', { name: 'On the card · Installed project' })).first()).toBeVisible({ timeout: 40_000 });
    await page.evaluate(() => { window.location.hash = '#screen=layout'; });
    await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows', { timeout: 40_000 });
    return configWrites(card).length;
  };
  const change = async (swatch: string) => {
    await page.getByTestId('mode-arrange').click();
    await page.getByTestId('layers-panel').locator('.lyr-scroll .lyr-row').first().click();
    await page.getByTestId(`pattern-swatch-${swatch}`).click();
  };
  return { cards, quiet, edited, firstSave, change };
}

test('a design kept by itself only ever goes to its own card, also when another card is opened before the time is up', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const { cards, quiet, edited, firstSave, change } = await keeping(page, baseURL!);
  const onTree = await firstSave(cards.tree);
  await edited(MANDALA_CARD);
  const onMandala = await firstSave(cards.mandala);
  await edited(TREE_CARD);
  await page.waitForTimeout(1500);

  // Tree is changed, and Mandala is opened before the quiet time is over.
  await change('ocean');
  await quiet(1200);
  await edited(MANDALA_CARD);
  await page.waitForTimeout(6000);
  expect(configWrites(cards.mandala), 'Tree is never stored on the Mandala card').toHaveLength(onMandala);
  expect(configWrites(cards.tree), 'nothing is stored while Mandala is open').toHaveLength(onTree);

  // Mandala's own change goes to Mandala.
  await change('fire');
  await expect.poll(() => configWrites(cards.mandala).length, { timeout: 30_000 }).toBe(onMandala + 1);
  expect(JSON.stringify(configWrites(cards.mandala).at(-1).body)).toContain(mandala.id);
  expect(configWrites(cards.tree)).toHaveLength(onTree);

  // The store restarts Mandala; both cards answer again before the next switch.
  await expect(page.locator('[data-save-state="on-card"]').first()).toBeVisible({ timeout: 40_000 });
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on');

  // Back on Tree, Studio cannot vouch for what was opened again, so it stores
  // nothing by itself: Save to card stands there for the owner to press.
  await edited(TREE_CARD);
  await expect(page.locator('[data-testid="layout-check-and-install"]:not(.lw-piece-words)')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(5000);
  expect(await page.evaluate(() => localStorage.getItem('lw_keep_on_piece_v1')), 'its change still counts as not stored').toContain(tree.id);
  expect(configWrites(cards.tree), 'nothing without a press').toHaveLength(onTree);
  expect(configWrites(cards.mandala)).toHaveLength(onMandala + 1);
});

test('a change still waiting is never stored on its card after that card was erased or given another piece', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const { cards, quiet, firstSave, change } = await keeping(page, baseURL!);
  const before = await firstSave(cards.tree);
  await change('ocean');
  const answersWith = async (state: Record<string, unknown>) => {
    Object.assign(cards.tree.state, state);
    const reads = cards.tree.requests.filter((request: any) => request.path === '/api/status').length;
    await expect.poll(() => cards.tree.requests.filter((request: any) => request.path === '/api/status').length, { timeout: 45_000 })
      .toBeGreaterThan(reads + 1);
    await quiet(1200);
    await page.waitForTimeout(6000);
  };

  // Erased somewhere else: it starts again and reports no project.
  await answersWith({ bootId: 'boot-erased', projectId: '', projectName: '', projectFingerprint: '', projectRevision: 0 });
  expect(configWrites(cards.tree), 'an erased card stays empty').toHaveLength(before);

  // Another piece is put on it.
  await answersWith({ bootId: 'boot-other', projectId: 'lwproj-other', projectName: 'Other', projectFingerprint: 'e'.repeat(64), projectRevision: 3 });
  await change('fire');
  await page.waitForTimeout(6000);
  expect(configWrites(cards.tree), 'the other piece stays on its card').toHaveLength(before);
  await expect(page.locator('[data-follow="follows"]')).toHaveCount(0);
  const frames = () => cards.tree.requests.filter((request: any) => request.path === '/api/stream/frame').length;
  const sent = frames();
  await page.waitForTimeout(2000);
  expect(frames(), 'and its lights are left alone').toBe(sent);
  expect(cards.mandala.requests.filter((request: any) => request.method === 'POST' && request.path === '/api/config')).toEqual([]);
});
