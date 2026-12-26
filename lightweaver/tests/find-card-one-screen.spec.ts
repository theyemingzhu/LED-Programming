// Finding a card, start to finish, on the public site. Each test is one of the
// three dead ends an owner photographed on 2026-12-26, or the way out of it.
import { expect, test, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { cardState } from './harness/cardStates';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';

const TREE_CARD = 'lw-40402bad4f7c';
const MANDALA_CARD = 'lw-283e4e8fee68';
const SHOTS = process.env.LW_FIND_SHOTS || '';

function piece(name: string, count: number, shape: 'ring' | 'tree') {
  const project = createDefaultProject();
  project.id = `lwproj-${name.toLowerCase()}`;
  project.name = name;
  const points = Array.from({ length: count }, (_, index) => {
    const t = index / count;
    const radius = shape === 'ring' ? 150 + 26 * Math.sin(t * Math.PI * 16) : 40 + t * 130;
    const angle = shape === 'ring' ? t * Math.PI * 2 : t * Math.PI * 9;
    return { x: 200 + Math.cos(angle) * radius, y: 200 + Math.sin(angle) * radius };
  });
  const path = `M ${points.map(point => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' L ')}`;
  project.layout.starterPending = false;
  project.layout.strips = [{ ...project.layout.strips[0], id: `${name}-1`, name, pathData: path, pixelCount: count, pixels: points }];
  return project;
}

const tree = piece('Tree', 300, 'tree');
const mandala = piece('Mandala', 400, 'ring');

async function studio(page: Page, baseURL: string, {
  cardId = TREE_CARD, state = 'installed-different', host = '192.168.18.70', paired = MANDALA_CARD, pairedAddress = '192.168.18.22', signedIn = true,
}: { cardId?: string; state?: string; host?: string; paired?: string; pairedAddress?: string; signedIn?: boolean } = {}) {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const base = cardState(state);
  const { card } = createPracticeCard(state === 'factory-blank' ? { ...base, exactWrites: true, ownerNoTouch: true } as any : { ...base, projectId: tree.id, projectName: 'Tree', exactWrites: true, ownerNoTouch: true } as any, {
    timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
  });
  await installHttpsStudio(page, baseURL);
  const library = new LibraryFixture(signedIn ? 'owner' : null);
  await library.install(page);
  if (signedIn) {
    for (const [id, document] of [['c-tree', tree], ['c-mandala', mandala]] as const) {
      library.projects.set(id, {
        id, title: document.name, document: structuredClone(document), archived: false, revision: 1,
        createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', createdBy: library.email, lastEditor: library.email, revisions: [],
      } as any);
    }
    const row = (id: string, project: typeof tree, address: string) => ({
      cardId: id, name: null, hostname: `lightweaver-${id.slice(-4)}.local`, address, firmwareVersion: '1.9.1', buildNumber: 3500,
      projectId: project.id, projectTitle: project.name, lastSeenAt: '2026-12-25T10:00:00.000Z', createdAt: '2026-12-01T10:00:00.000Z',
    });
    library.accountCards = [row(TREE_CARD, tree, host), row(MANDALA_CARD, mandala, pairedAddress)];
  }
  // After the library, whose fixture answers for every card address.
  await card.install(page, [host]);
  await page.addInitScript(({ paired, pairedAddress }) => {
    (window as any).__opened = [];
    window.open = (url?: string | URL) => { (window as any).__opened.push(String(url)); return null; };
    if (paired && !localStorage.getItem('lw_card_identity_v1')) {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: paired, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address: pairedAddress }));
      localStorage.setItem('lw_chip_card_host', pairedAddress);
    }
  }, { paired, pairedAddress });
  await allowLocalNetwork(page);
  await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'domcontentloaded' });
  if (signedIn) await expect.poll(() => library.requestLog.some(entry => /cards$/.test(entry))).toBe(true);
  return { card, library };
}

const writes = (card: any) => card.requests.filter((request: any) => !['GET', 'OPTIONS'].includes(request.method));
const opened = (page: Page) => page.evaluate(() => (window as any).__opened);
async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.use({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: SHOTS ? 2 : 1 });

test('photo 3: another card answers, and it is offered by its piece, never by a number', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await expect(page.locator('.find-card')).toContainText('Looking for Mandala');
  const found = page.getByTestId('found-card');
  await expect(found).toHaveAccessibleName('Found Tree', { timeout: 40_000 });
  await expect(found.locator('svg.project-preview')).toBeVisible();
  await expect(found.getByRole('button')).toHaveText(['Open Tree', 'Put another piece on this card', 'Create a new piece']);
  await shot(page, 'found-tree');
  await expect(page.locator('main, body').first()).not.toContainText(TREE_CARD);
  await expect(page.locator('body')).not.toContainText(MANDALA_CARD);
  expect(await opened(page)).toEqual([]);
  expect(writes(card)).toEqual([]);

  await found.getByRole('button', { name: 'Open Tree' }).click();
  await expect(page.getByTestId('card-link-status')).toContainText('Connected', { timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(TREE_CARD);
  await expect(page.locator('body')).toContainText('Tree');
  await expect(page.getByTestId('found-card')).toHaveCount(0);
  await shot(page, 'tree-open');
  expect(writes(card).filter((request: any) => request.path === '/api/config')).toEqual([]);
});

test('another saved piece goes on the found card with one press that names both', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await found.getByRole('button', { name: 'Put another piece on this card' }).click({ timeout: 40_000 });
  const picker = page.getByTestId('piece-picker');
  await expect(picker.getByRole('listitem')).toHaveText([/Mandala/]);
  await shot(page, 'pick-a-piece');
  await picker.getByRole('button', { name: 'Mandala' }).click();
  const put = page.getByRole('button', { name: 'Replace Tree with Mandala on this card' });
  await expect(put).toBeVisible();
  await shot(page, 'replace');
  expect(writes(card)).toEqual([]);
  await put.click();
  await expect(page).toHaveURL(/task=install-project/, { timeout: 20_000 });
  await expect(page.locator('body')).toContainText('Mandala');
});

test('photos 1 and 2: a card that moved is found across the Wi-Fi, and no window ever opens', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!, { paired: TREE_CARD, host: '192.168.18.143', pairedAddress: '192.168.18.22', signedIn: false });
  await page.getByTestId('setup-connect-card').click();
  await expect(page.getByTestId('card-link-status')).toContainText('Connected', { timeout: 45_000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').address)).toBe('192.168.18.143');
  expect(await opened(page)).toEqual([]);
  expect(writes(card).filter((request: any) => request.path === '/api/config')).toEqual([]);
});

test('when nothing answers, the same screen gives one next step and still opens no window', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const { card } = await studio(page, baseURL!);
  card.goOffline();
  await page.getByTestId('setup-connect-card').click();
  await shot(page, 'looking');
  await expect(page.getByTestId('setup-find-slow')).toContainText('Check that the piece has power', { timeout: 60_000 });
  await shot(page, 'nothing-answered');
  expect(await opened(page)).toEqual([]);
});

test('a wiped card is recognised, and putting its piece back is only a suggestion', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!, { state: 'factory-blank' });
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await expect(found).toHaveAccessibleName('This was Tree’s card. It is empty now.', { timeout: 40_000 });
  const back = found.getByRole('button', { name: 'Put Tree back' });
  const other = found.getByRole('button', { name: 'Choose another piece' });
  await expect(back).toHaveClass(await other.getAttribute('class') || '');
  await shot(page, 'wiped');
  expect(writes(card)).toEqual([]);
});

test('opening a design connects to its own card at its new address, with no press', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!, { paired: '', host: '192.168.18.143' });
  await page.goto(`${STUDIO_ORIGIN}/?find=1#screen=card&section=setup&home=online`, { waitUntil: 'domcontentloaded' });
  await page.locator('.proj-card-open', { hasText: 'Tree' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id), { timeout: 45_000 }).toBe(TREE_CARD);
  await expect(page.getByTestId('card-link-status')).toContainText('Connected');
  expect(await opened(page)).toEqual([]);
  expect(writes(card).filter((request: any) => request.path === '/api/config')).toEqual([]);
});

test('creating a new piece keeps the card as it is until the new piece is saved to it', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await page.getByTestId('found-card').getByRole('button', { name: 'Create a new piece' }).click({ timeout: 40_000 });
  await expect(page.getByTestId('card-link-status')).toContainText('Connected', { timeout: 20_000 });
  await expect(page.getByTestId('found-card')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).not.toBe(tree.id);
  expect(card.state.projectId).toBe(tree.id);
  expect(writes(card).filter((request: any) => request.path === '/api/config')).toEqual([]);
});

test('the first card found is not the wanted one: one press lists every other card here', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!);
  const second = createPracticeCard({ ...cardState('installed-different'), projectId: 'lwproj-lotus', projectName: 'Lotus', exactWrites: true, ownerNoTouch: true } as any, {
    timing: 'real', cardId: 'lw-0a0b0c0d0e0f', overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
  }).card;
  await page.getByTestId('setup-connect-card').click();
  await expect(page.getByTestId('found-card')).toHaveAccessibleName('Found Tree', { timeout: 40_000 });
  const again = page.getByRole('button', { name: 'Look for another card' });
  await expect(again).not.toHaveAttribute('aria-disabled', 'true');
  await second.install(page, ['192.168.18.201']);
  await shot(page, 'look-for-another');
  await again.click();
  await expect(page.getByTestId('found-card')).toHaveCount(2, { timeout: 40_000 });
  await expect(page.getByTestId('found-card').nth(1)).toContainText('Lotus');
  await shot(page, 'two-cards');
  expect(await opened(page)).toEqual([]);
  expect([...writes(card), ...writes(second)]).toEqual([]);
});
