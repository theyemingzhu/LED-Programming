// Finding a card, start to finish, on the public site. Each test is one of the
// three dead ends an owner photographed on 2026-12-26, or the way out of it.
import { readFile } from 'node:fs/promises';
import { expect, test, type Frame, type Locator, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { normalizeSavedLooks } from '../src/lib/sectionLookModel.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { cardState } from './harness/cardStates';
import { inspectAwayCard } from './harness/cardTab';
import { ControllerGuard } from './harness/controllerGuard';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard, defaultTimingName } from './harness/practiceTiming';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';
import { browserRecordIds } from './harness/projectActions';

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
  manualLinkOnly = false, withoutTreeCopy = false, partialMandala = false, linkedRestore = false, release, priorPiece = tree, beforeOpen,
}: { cardId?: string; state?: string; host?: string; paired?: string; pairedAddress?: string; signedIn?: boolean; manualLinkOnly?: boolean; withoutTreeCopy?: boolean; partialMandala?: boolean; linkedRestore?: boolean; release?: { buildId: string; firmwareVersion: string; buildNumber: number };
     priorPiece?: typeof tree; beforeOpen?: (previous: ReturnType<typeof createPracticeCard>['card']) => Promise<void> } = {}) {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const base = { ...cardState(state), ...release };
  const { card } = createPracticeCard(state === 'factory-blank' ? { ...base, exactWrites: true, ownerNoTouch: true } as any : { ...base, projectId: priorPiece.id, projectName: priorPiece.name, exactWrites: true, ownerNoTouch: true } as any, {
    timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
  });
  await installHttpsStudio(page, baseURL, { reuseModules: true });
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
    library.accountCards = [row(TREE_CARD, tree, priorPiece === mandala ? '192.168.18.70' : host), row(MANDALA_CARD, mandala, pairedAddress)];
    if (linkedRestore) {
      // The artwork and account both remember the OLD address. The cable
      // reports a different one at setup, and only that one will answer.
      const place = library.seedPlace('Art Studio');
      const prior = '192.168.18.22';
      library.accountCards[1].address = prior;
      const looks = normalizeSavedLooks(['Fire', 'Aurora'].map(label => ({
        id: 'spirit-' + label.toLowerCase(), label,
        defaultLook: { patternId: label.toLowerCase(), brightness: 0.65 }, sectionLooks: {},
      })));
      const members = [tree, mandala].map((piece, position) => {
        const projectId = position ? 'c-mandala' : 'c-tree';
        const project = library.projects.get(projectId)!;
        // Only looks in the timeline are installed. A Studio-only swatch
        // is intentionally unavailable when the cable is gone.
        if (position) Object.assign(project.document.devices.standaloneController, {
          looks,
          playlist: looks.map(({ id, label }) => ({
            id: 'combo-' + id, type: 'combo', lookId: id, label, enabled: true, createdAt: 0,
          })),
        });
        project.revisions = [{ revision: 1, archived: false, createdAt: project.createdAt,
          editor: library.email, document: structuredClone(project.document) }];
        return library.seedArtwork({ placeId: place.id, name: piece.name, projectId, position,
          cardId: position ? MANDALA_CARD : TREE_CARD, cardAddress: position ? prior : host,
          installedRevision: 1, publishedRevision: 1 }).id;
      });
      library.placeLinks.set(place.id, members);
    }
    if (withoutTreeCopy) library.projects.delete('c-tree');
    if (partialMandala) {
      const copy = library.projects.get('c-mandala')!.document;
      copy.layout.svgText = '';
      Object.assign(copy, { origin: { kind: 'card-partial', cardId: MANDALA_CARD } });
    }
    if (manualLinkOnly) {
      // Legacy New place copied the open Tree project onto every row.
      library.projects.delete('c-mandala');
      library.accountCards = [row(TREE_CARD, tree, host)];
      const place = library.seedPlace('Art Studio');
      library.seedArtwork({ name: 'Tree', placeId: place.id, projectId: 'c-tree', cardId: TREE_CARD });
      library.seedArtwork({ name: 'Mandala', placeId: place.id, projectId: 'c-tree', cardId: MANDALA_CARD, position: 1 });
    }
  }
  // After the library, whose fixture answers for every card address.
  await card.install(page, [host]);
  if (beforeOpen) await beforeOpen(card);
  await page.addInitScript(({ paired, pairedAddress }) => {
    (window as any).__opened = [];
    window.open = (url?: string | URL) => { (window as any).__opened.push(String(url)); return null; };
    if (paired && !localStorage.getItem('lw_card_identity_v1')) {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: paired, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address: pairedAddress }));
      localStorage.setItem('lw_chip_card_host', pairedAddress);
    }
  }, { paired, pairedAddress });
  await allowLocalNetwork(page);
  // This fixture intercepts every Vite module separately. Start the account
  // deadline once the initial document has its resources.
  await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'load' });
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

test('a project name reported by a card is not a saved copy during a swap', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!, { withoutTreeCopy: true });
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await found.getByRole('button', { name: 'Put another piece on this card' }).click({ timeout: 40_000 });
  await page.getByTestId('piece-picker').getByRole('button', { name: 'Mandala' }).click();
  await expect(found.getByTestId('found-card-put')).toBeVisible();
  await expect(found).toContainText('Studio has no confirmed copy');
  await expect(found).not.toContainText('stays saved');
  expect(writes(card)).toEqual([]);
});

test('a full library blocks a swap without offering to discard the only card copy', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!, { withoutTreeCopy: true });
  const originals = await browserRecordIds(page, { fill: true });
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await found.getByTestId('found-card-another').click({ timeout: 40_000 });
  await page.getByTestId('piece-picker').getByRole('button', { name: 'Mandala' }).click();
  await found.getByTestId('found-card-put').click();
  await expect(found.getByRole('alert')).toContainText(/browser library is full.*On this device/i, { timeout: 10_000 });
  await expect(found.getByText('Go on without a copy')).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=install-project/);
  expect(await browserRecordIds(page)).toEqual(originals);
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
  await expect(found.getByTestId('found-card-destination')).toContainText(TREE_CARD);
  await expect(found.getByTestId('found-card-destination')).not.toContainText(MANDALA_CARD);
  await shot(page, 'replace');
  expect(writes(card)).toEqual([]);
  await put.click();
  await expect(page).toHaveURL(/task=install-project/, { timeout: 20_000 });
  await expect(page.locator('body')).toContainText('Mandala');
});

test('a Wi-Fi card restart before confirming a replacement cancels the choice', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await found.getByTestId('found-card-another').click({ timeout: 40_000 });
  await page.getByTestId('piece-picker').getByRole('button', { name: 'Mandala' }).click();
  const put = found.getByTestId('found-card-put');
  await expect(put).toBeVisible();
  card.state.bootId = 'restart-before-confirm';
  await put.click();
  await expect(found.getByRole('alert')).toContainText(/card changed|project on this card changed/i, { timeout: 10_000 });
  await expect(page).not.toHaveURL(/task=install-project/);
  expect(writes(card).filter((request: any) => request.path === '/api/config')).toEqual([]);
});

test('a card restart while Choose another piece reads Mandala cancels the replacement', async ({ page, baseURL }) => {
  const { card, library } = await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await found.getByTestId('found-card-another').click({ timeout: 40_000 });
  await page.getByTestId('piece-picker').getByRole('button', { name: 'Mandala' }).click();
  library.holdRead('c-mandala');
  await found.getByTestId('found-card-put').click();
  await expect.poll(() => library.requestLog.filter(item => item.endsWith('/projects/c-mandala')), { timeout: 9_000 }).not.toHaveLength(0);
  await library.delayedReadStarted;
  card.state.bootId = 'restart-during-choose-another';
  library.releaseRead();
  await expect(found.getByRole('alert')).toContainText(/card changed|project on this card changed/i, { timeout: 10_000 });
  await expect(page).not.toHaveURL(/task=install-project/);
  expect(writes(card).filter((request: any) => request.path === '/api/config')).toEqual([]);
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

test('a card that acquired a project since discovery cannot be treated as empty on Put back', async ({ page, baseURL }) => {
  const { card } = await studio(page, baseURL!, { state: 'factory-blank' });
  await page.getByTestId('setup-connect-card').click();
  const found = page.getByTestId('found-card');
  await expect(found.getByTestId('found-card-put-back')).toBeVisible({ timeout: 40_000 });
  Object.assign(card.state, { projectId: 'now-occupied', projectName: 'New layout', projectRevision: 1, pixels: 15 });
  await found.getByTestId('found-card-put-back').click();
  await expect(found.getByRole('alert')).toContainText('The project on this card changed', { timeout: 5000 });
  await expect(page).not.toHaveURL(/task=install-project/);
  expect(changes(card)).toEqual([]);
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

// A card that is plugged in and not on the Wi-Fi. It answers over the cable
// only, and takes a network name and password there.
async function cable(page: Page, { granted = true, old = false, silent = false, held = '', sameAsTree = false, holdChooser = false, handoff = false }: {
  granted?: boolean; old?: boolean; silent?: boolean; held?: '' | 'left-open' | 'stuck' | 'other-program';
  sameAsTree?: boolean; holdChooser?: boolean; handoff?: boolean;
} = {}) {
  const project = sameAsTree ? { projectId: tree.id, projectName: 'Tree' } : { projectId: mandala.id, projectName: 'Mandala' };
  const cardId = sameAsTree ? TREE_CARD : MANDALA_CARD;
  const spec = { ...cardState('installed-different'), ...project, exactWrites: true, ownerNoTouch: true } as any;
  const { card } = createPracticeCard(spec, { timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
  // The station answers on the address reported by the USB test port.
  Object.assign(card.state, { bootId: 'boot-cable', stationIp: sameAsTree ? '192.168.18.70' : '192.168.18.201' });
  await page.addInitScript(({ spec, cardId, granted, old, silent, held, project, sameAsTree, holdChooser, handoff }) => {
    const log = (window as any).__cable = { chooser: 0, opens: 0, sent: [] as any[] };
    let sink: ReadableStreamDefaultController<Uint8Array>;
    let joined = false;
    let attempt = '';
    const port: any = {
      connected: true, readable: null, writable: null,
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async () => {
        log.opens++;
        // One cable, one user, in every window of this browser.
        if ((window as any).__cable.denied) throw new DOMException('Permission denied', 'NotAllowedError');
        if ((window as any).__cable.pendingOpen) return new Promise<void>(resolve => { (window as any).__cable.finishOpen = resolve; });
        if (held === 'other-program' || localStorage.getItem('test_cable_held')) throw new DOMException('Failed to open serial port.', 'NetworkError');
        let partial = '';
        port.readable = new ReadableStream({ start(controller) { sink = controller; } });
        port.writable = new WritableStream({ write(bytes) {
          partial += new TextDecoder().decode(bytes);
          if (!partial.includes('\n')) return;
          const request = JSON.parse(partial);
          partial = '';
          log.sent.push(request);
          if (silent || (window as any).__cable.silent) return;
          const { command, id } = request;
          if (command === 'hello' && (window as any).__cable.broken === 'interrupted') {
            sink.error(new DOMException('Private driver failure text', 'NetworkError'));
            return;
          }
          const refused = (window as any).__cable.blockedCommand === command;
          if (!refused && command === 'provision') { joined = true; attempt = id; (window as any).__cardJoined?.(); }
          const wifi = command === 'provision' ? { transition: 'joining', transitionPending: true, handoffGeneration: 3 }
            : joined ? { transition: handoff ? 'handoff-ready' : 'station', transitionPending: handoff, apActive: handoff, stationIp: '192.168.18.201', handoffGeneration: 3 }
              : { transition: 'ap', apActive: true };
          sink.enqueue(new TextEncoder().encode(JSON.stringify({
            protocol: request.protocol, version: 1, id, command, ok: true, cardId: (window as any).__cable.replacementId ?? cardId, bootId: 'boot-cable',
            buildId: spec.buildId, buildNumber: spec.buildNumber, firmwareVersion: spec.firmwareVersion,
            ...(command === 'hello' && (window as any).__cable.broken === 'incomplete' ? { buildNumber: null } : {}),
            usbWifiProvisioning: true, ...(old ? {} : { usbWifiChange: true }), hasProject: true, ...project,
            ...(refused ? { ok: false, error: 'busy', busyReason: (window as any).__cable.busyReason } : {}),
            wifi: sameAsTree ? { transition: 'station', transitionPending: false, stationIp: '192.168.18.70', handoffGeneration: 3 }
              : (window as any).__cable.reportedWifi || wifi,
            ...(attempt ? { attemptId: attempt } : {}),
            ...(command === 'scan' ? { scanning: false, networks: (window as any).__cable.networks ?? [
              { ssid: 'Neighbours', secure: true, rssi: -80 }, { ssid: 'Art Studio', secure: true, rssi: -48 }, { ssid: 'Cafe', secure: false, rssi: -85 },
            ] } : {}),
          }) + '\n'));
        } });
      },
      close: async () => {
        if (port.readable?.locked) throw new TypeError('locked');
        port.readable = port.writable = null;
        if (held === 'left-open') localStorage.removeItem('test_cable_held');
      },
    };
    if (held === 'left-open' || held === 'stuck') {
      port.readable = new ReadableStream(); port.writable = new WritableStream();
      if (held === 'stuck') port.readable.getReader();
    }
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      addEventListener() {}, removeEventListener() {},
      getPorts: async () => (granted || log.chooser ? [port] : []),
      requestPort: async () => {
        log.chooser += 1;
        if (holdChooser) await new Promise<void>(resolve => { (window as any).__releaseChooser = resolve; });
        if ((window as any).__cable.cancelled) throw new DOMException('Cancelled', 'NotFoundError');
        return port;
      },
    } });
  }, { spec, cardId, granted, old, silent, held, project, sameAsTree, holdChooser, handoff });
  return card;
}

test('a USB reply for the active Wi-Fi card never asks another tab to repair that card', async ({ page, baseURL }) => {
  const ring = await cable(page, { granted: false });
  ring.state.stationIp = '192.168.18.22';
  const { card: treeCard } = await studio(page, baseURL!, {
    beforeOpen: async () => { await ring.install(page, ['192.168.18.22', 'lightweaver-ee68.local']); },
  });
  const tab = (id: string) => page.locator('.ct-tab[data-card="' + id + '"]');
  const settings = async (id: string, name: string) => {
    await expect(tab(id)).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
    await tab(id).locator('.ct-main').click();
    await expect(page.getByRole('heading', { name: name + ' is connected' })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Card settings', exact: true }).click();
    await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText(name);
  };
  await settings(MANDALA_CARD, 'Mandala');
  // The known Wi-Fi connection works, but the alternate address in the cable reply does not.
  const boot = ring.state.bootId;
  const earlierWrites = [...writes(treeCard), ...writes(ring)].length;
  await page.exposeFunction('__cableClosed', (reset: boolean) => {
    if (reset) ring.state.bootId = 'reset-on-close';
  });
  await page.evaluate(() => {
    const log = (window as any).__cable;
    log.reportedWifi = { transition: 'station', transitionPending: false, stationIp: '192.168.18.201', handoffGeneration: 3 };
    log.steps = [];
    const serial = (navigator as any).serial;
    const choose = serial.requestPort;
    serial.requestPort = async () => {
      const port = await choose();
      const close = port.close;
      let rts = true, dtr = true, reset = false;
      port.setSignals = async (lines: Record<string, boolean>) => {
        log.steps.push({ lines, after: log.sent.length });
        // On Windows a combined call can drop DTR while RTS is still high.
        if (lines.dataTerminalReady === false) {
          if (rts) reset = true;
          dtr = false;
        }
        if (lines.requestToSend === false) {
          await new Promise(resolve => setTimeout(resolve, 15));
          rts = false;
        }
      };
      port.close = async () => {
        log.steps.push('close');
        await close();
        await (window as any).__cableClosed(reset || rts || dtr);
      };
      return port;
    };
  });
  await page.getByRole('button', { name: 'It is on a USB cable' }).click();
  await expect(page.getByTestId('find-card-where')).toContainText('The same card also answered on the USB cable.');
  expect(ring.state.bootId).toBe(boot);
  expect(await page.evaluate(() => (window as any).__cable.steps)).toEqual([
    { lines: { requestToSend: false }, after: 1 }, { lines: { dataTerminalReady: false }, after: 1 }, 'close',
  ]);
  expect([...writes(treeCard), ...writes(ring)]).toHaveLength(earlierWrites);
  await settings(TREE_CARD, 'Tree');
  await expect(tab(MANDALA_CARD)).toHaveAttribute('data-dot', 'on');
  await expect(page.getByTestId('usb-card').filter({ hasText: 'Mandala' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Put Mandala on the Wi-Fi' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.sent.map((s: any) => s.command))).toEqual(['hello']);
  expect([...writes(treeCard), ...writes(ring)].filter(r => /config|wiring|projects/.test(r.path))).toEqual([]);
});

for (const width of [1386, 390, 320]) {
  test(`Find another card keeps the USB button under the pointer as results arrive and the search ${width === 320 ? 'stops' : 'finishes'} (${width}px)`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: width < 400 ? 760 : 1280 });
    const ring = await cable(page, { granted: false, holdChooser: true });
    ring.state.stationIp = '192.168.18.22';
    const { card } = await studio(page, baseURL!, {
      beforeOpen: async () => { await ring.install(page, ['192.168.18.22', 'lightweaver-ee68.local']); },
    });
    await expect(page.getByRole('heading', { name: 'Mandala is connected' })).toBeVisible({ timeout: 25_000 });
    const lateCard = width === 390 ? createPracticeCard({
      ...cardState('installed-different'), projectId: 'lwproj-lotus', projectName: 'Lotus', exactWrites: true, ownerNoTouch: true,
    } as any, { timing: 'real', cardId: 'lw-0a0b0c0d0e0f' }).card : null;
    if (lateCard) await lateCard.install(page, ['lightweaver.local']);
    // Hold the known address, then let it answer while the shared name is still pending.
    let answer!: () => void, finish!: () => void;
    const station = new Promise<void>(resolve => { answer = resolve; });
    const pending = new Promise<void>(resolve => { finish = resolve; });
    await page.route('http://192.168.18.70/api/status*', async route => { await station; await route.fallback(); });
    await page.route('http://lightweaver.local/api/status*', async route => {
      await pending;
      return lateCard ? route.fallback() : route.abort('connectionrefused');
    });
    await page.getByTestId('playback-find-another').click();
    const panel = page.getByTestId('find-another-card');
    const usb = panel.getByTestId('find-usb-card');
    const stop = panel.getByRole('button', { name: 'Stop', exact: true });
    const open = panel.getByRole('button', { name: 'Open Tree', exact: true });
    await expect(stop).toBeVisible();
    await usb.scrollIntoViewIfNeeded();
    await panel.getByTestId('setup-connect-card').focus();
    await page.keyboard.press('Tab');
    await expect(stop).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(usb).toBeFocused();
    await expect(panel.getByTestId('found-card')).toHaveCount(0);
    const start = (await usb.boundingBox())!;
    answer();
    await expect(open).toBeVisible();
    await expect(stop).toBeVisible();
    const during = (await usb.boundingBox())!;
    const openDuring = await open.boundingBox();
    if (width === 320) await stop.click();
    finish();
    await expect(stop).toBeHidden();
    if (width !== 320) await expect(panel.getByTestId('setup-connect-manual')).toBeVisible();
    await expect(panel.getByTestId('find-card-where')).toContainText(lateCard ? '3 cards on Wi-Fi.' : '2 cards on Wi-Fi.');
    if (lateCard) await expect(panel.getByTestId('found-card').nth(1)).toContainText('Lotus');
    expect.soft(await usb.boundingBox(), 'Finishing the search should leave USB in place').toEqual(during);
    expect.soft(during, 'The first result should not displace USB').toEqual(start);
    expect.soft(await open.boundingBox(), 'Open should not move either').toEqual(openDuring);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.getByTestId('setup-connect-card').focus();
    await page.keyboard.press('Tab');
    await expect(usb).toBeFocused();
    await page.mouse.click(during.x + during.width / 4, during.y + during.height / 2);
    await expect(usb).toHaveText('Waiting for a port…', { timeout: 2000 });
    expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(1);
    await page.evaluate(() => (window as any).__releaseChooser());
    await expect(panel.getByTestId('find-card-where')).toContainText('also answered on the USB cable');
    expect(await page.evaluate(() => (window as any).__cable.sent.map((s: any) => s.command))).toEqual(['hello']);
    expect([...changes(card), ...changes(ring), ...(lateCard ? changes(lateCard) : [])]).toEqual([]);
  });
}

for (const elsewhere of [false, true]) {
  test(`USB stays in place while finding ${elsewhere ? 'the open design on another card' : 'a disconnected card'}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: elsewhere ? 1386 : 320, height: 1050 });
    const ring = await cable(page, { granted: false, holdChooser: true });
    ring.state.stationIp = '192.168.18.22';
    if (elsewhere) await page.addInitScript(project => {
      if (window === window.top) localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    }, { ...tree, cardBinding: { cardId: TREE_CARD, at: 1, projectRevision: 1 } });
    const { card } = await studio(page, baseURL!, elsewhere ? {
      cardId: 'lw-0a0b0c0d0e0f', priorPiece: piece('Lotus', 40, 'ring'),
      beforeOpen: async () => { await ring.install(page, ['192.168.18.22', 'lightweaver-ee68.local']); },
    } : {});
    const panel = page.getByTestId(elsewhere ? 'design-card-elsewhere' : 'setup-active-task');
    if (elsewhere) await expect(panel).toContainText('Tree plays on another card.', { timeout: 12_000 });
    let answer!: () => void;
    const held = new Promise<void>(resolve => { answer = resolve; });
    await page.route('http://192.168.18.70/api/status*', async route => { await held; await route.fallback(); });
    const find = panel.getByTestId('setup-connect-card');
    const usb = panel.getByTestId('find-usb-card');
    if (!elsewhere) await page.clock.install();
    // A wider fallback font made Stop wrap to four lines on the hosted runner.
    // Check that wrap too, then use the ordinary font for every interaction.
    const wrappedBox = async () => {
      const font = await page.addStyleTag({ content: '.find-card-search.is-reconnect .find-card-actions .btn { font-family: monospace; }' });
      try { return await usb.boundingBox(); } finally { await font.evaluate(el => el.remove()); }
    };
    await find.press('Enter');
    await expect(usb).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(panel.getByRole('button', { name: elsewhere ? 'Stop' : 'Stop and open connection options', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(usb).toBeFocused();
    const start = (await usb.boundingBox())!;
    const wrapped = !elsewhere && await wrappedBox();
    answer();
    await expect(panel.getByTestId('found-card')).toContainText(elsewhere ? 'Lotus' : 'Tree', { timeout: 20_000 });
    expect(await usb.boundingBox(), 'Another card answered first').toEqual(start);
    if (!elsewhere) expect(await wrappedBox()).toEqual(wrapped);
    // The disconnected path keeps looking for its original card for up to four minutes.
    if (!elsewhere) await page.clock.fastForward(245_000);
    await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 25_000 });
    expect(await usb.boundingBox(), 'The original card did not answer').toEqual(start);
    if (!elsewhere) expect(await wrappedBox()).toEqual(wrapped);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.mouse.click(start.x + start.width / 2, start.y + start.height / 2);
    await expect(usb).toHaveText('Waiting for a port…', { timeout: 2000 });
    expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(1);
    await page.evaluate(() => (window as any).__releaseChooser());
    await expect.poll(() => page.evaluate(() => (window as any).__cable.sent.map((s: any) => s.command))).toEqual(['hello']);
    expect([...changes(card), ...changes(ring)]).toEqual([]);
  });
}

test('Find another card checks the station that answered even if the saved tab address is stale', async ({ page, baseURL }) => {
  const ring = await cable(page);
  const station = '192.168.18.201';
  const { card } = await studio(page, baseURL!, {
    ...connectedTree,
    beforeOpen: async () => { await ring.install(page, [station]); },
  });
  const tab = page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]');
  await page.getByTestId('playback-find-another').click({ timeout: 25_000 });
  const panel = page.getByTestId('find-another-card');
  await expect(panel.getByRole('button', { name: 'Open Mandala' })).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 15_000 });
  const poll = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const checks = () => ring.requests.filter(r => r.path === '/api/status').length;
  const start = checks();
  await poll();
  await expect.poll(checks, { timeout: 6000 }).toBeGreaterThan(start);
  await expect(tab).toHaveAttribute('data-dot', 'on');
  await expect(panel.getByTestId('find-card-where')).toHaveText('2 cards on Wi-Fi. USB cable not checked yet.');
  // The route is a hint only. A changed boot must block replacement.
  ring.state.bootId = 'new-station-boot';
  await poll();
  await expect(panel.getByTestId('found-card')).toContainText('The card or its project changed');
  await expect(panel.getByTestId('found-card-another')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.opens)).toBe(0);
  expect([...changes(card), ...changes(ring)]).toEqual([]);
});

test('Find another card gives a scheduled tab check a clear turn between search batches', async ({ page, baseURL }) => {
  const ring = await cable(page);
  const station = '192.168.18.22';
  ring.state.stationIp = station;
  const { card } = await studio(page, baseURL!, {
    ...connectedTree,
    beforeOpen: async () => { await ring.install(page, [station, 'lightweaver-ee68.local']); },
  });
  const tab = page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]');
  await expect(tab).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
  await expect(page.getByTestId('playback-find-another')).toBeVisible({ timeout: 25_000 });
  // Hold one unknown address in the practice sweep. A foreground tab check
  // is due during this batch. Only the reads in that overlap are dropped.
  let duringBatch = false;
  let due = false;
  let collisions = 0;
  let fresh = 0;
  await page.route(url => [station, 'lightweaver-ee68.local'].includes(url.hostname) && url.pathname === '/api/status', route => {
    if (due && duringBatch) {
      collisions++;
      return route.abort('connectionrefused');
    }
    if (due) fresh++;
    return route.fallback();
  });
  await page.route('http://192.168.18.100/api/status*', async route => {
    duringBatch = due = true;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await new Promise(resolve => setTimeout(resolve, 300));
    duringBatch = false;
    await route.abort('connectionrefused');
  });
  await page.getByTestId('playback-find-another').click();
  const panel = page.getByTestId('find-another-card');
  await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 25_000 });
  // A known second card answered directly. The first press must not
  // start a wider search that can crowd out its next status check.
  expect(due).toBe(false);
  await expect(panel.getByRole('button', { name: 'Open Mandala' })).toBeVisible();
  await expect(panel.getByTestId('find-card-where')).toHaveText('2 cards on Wi-Fi. USB cable not checked yet.');
  const again = panel.getByRole('button', { name: 'Look for another card' });
  await again.click();
  await expect.poll(() => due, { timeout: 20_000 }).toBe(true);
  await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 25_000 });
  expect(due).toBe(true);
  expect(collisions).toBe(0);
  await expect.poll(() => fresh).toBeGreaterThan(0);
  await expect(tab).toHaveAttribute('data-dot', 'on');
  await expect(panel.getByTestId('find-card-where')).toHaveText('2 cards on Wi-Fi. USB cable not checked yet.');
  await expect(panel.getByTestId('found-card-another')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__cable.opens)).toBe(0);
  expect([...changes(card), ...changes(ring)]).toEqual([]);
});

test('Find another card and its repeat leave a granted cable closed until a USB choice', async ({ page, baseURL }) => {
  test.setTimeout(100_000);
  const ring = await cable(page);
  ring.state.stationIp = '192.168.18.22';
  const { card } = await studio(page, baseURL!, {
    beforeOpen: async () => { await ring.install(page, ['192.168.18.22', 'lightweaver-ee68.local']); },
  });
  const treeTab = page.locator('.ct-tab[data-card="' + TREE_CARD + '"]');
  await expect(page.getByRole('heading', { name: 'Mandala is connected' })).toBeVisible({ timeout: 25_000 });
  await expect(treeTab).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
  await treeTab.locator('.ct-main').click();
  await expect(page.getByRole('heading', { name: 'Tree is connected' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  const panel = page.getByTestId('find-another-card');
  const cableLog = () => page.evaluate(() => {
    const { chooser, opens, sent } = (window as any).__cable;
    return { chooser, opens, commands: sent.map((entry: any) => entry.command) };
  });
  const before = await cableLog();
  await page.evaluate(() => {
    (window as any).__cable.reportedWifi = { transition: 'station', stationIp: '192.168.18.22', transitionPending: false };
  });
  for (const pass of ['first', 'again']) {
    await panel.getByTestId('setup-connect-card').click();
    await expect(panel.getByRole('button', { name: 'Open Mandala' })).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 35_000 });
    expect(await cableLog(), pass).toEqual(before);
    await expect(panel.getByTestId('find-card-where')).toHaveText('2 cards on Wi-Fi. USB cable not checked yet.');
    await expect(panel.getByRole('button', { name: 'Put another piece on this card' })).toBeEnabled();
  }
  await panel.getByTestId('find-usb-card').click();
  await expect(panel.getByTestId('find-card-where')).toContainText('also answered on the USB cable');
  expect(await cableLog()).toEqual({ chooser: before.chooser + 1, opens: before.opens + 1, commands: [...before.commands, 'hello'] });
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Tree');
  expect([...changes(card), ...changes(ring)]).toEqual([]);
});

test('with one card connected, the USB choice is always one press away', async ({ page, baseURL }) => {
  const usb = await cable(page);
  await page.exposeFunction('__cardJoined', () => usb.install(page, ['192.168.18.201']));
  await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70', signedIn: true });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('find-card-where')).toHaveText('1 card on Wi-Fi. 1 card on a USB cable.', { timeout: 10_000 });
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 10_000 });
  await expect(page.getByTestId('found-card')).toHaveCount(0);
  await shot(page, 'usb-while-connected');
});

async function addLotusCable(page: Page, granted: boolean) {
  // Lotus uses the same adapter model as Mandala.
  await page.evaluate(async granted => {
    const serial = (navigator as any).serial;
    const [first] = await serial.getPorts();
    const log = (window as any).__lotus = { selections: 0, messages: [] as string[] };
    const second: any = {
      getInfo: () => first.getInfo(), connected: true, readable: null, writable: null,
      open: async () => {
        let sink: ReadableStreamDefaultController<Uint8Array>;
        let partial = '';
        second.readable = new ReadableStream({ start(controller) { sink = controller; } });
        second.writable = new WritableStream({ write(bytes) {
          partial += new TextDecoder().decode(bytes);
          if (!partial.includes('\n')) return;
          const request = JSON.parse(partial);
          partial = '';
          log.messages.push(request.command);
          sink.enqueue(new TextEncoder().encode(JSON.stringify({
            ...request, ok: true, cardId: 'lw-009988776655', bootId: 'boot-lotus', firmwareVersion: '1.9.1',
            buildNumber: 3500, projectName: 'Lotus', projectId: 'lwproj-lotus', hasProject: true, usbWifiChange: true,
          }) + '\n'));
        } });
      },
      close: async () => { second.readable = second.writable = null; },
    };
    serial.requestPort = async () => { log.selections++; return second; };
    serial.getPorts = async () => granted || log.selections ? [first, second] : [first];
  }, granted);
}

test('a remembered USB card leaves a way to choose a second cable without disconnecting Sky', async ({ page, baseURL }) => {
  await cable(page);
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  const found = page.getByTestId('usb-card');
  const where = page.getByTestId('find-card-where');
  await expect(found).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 12_000 });
  await addLotusCable(page, false);
  await shot(page, 'usb-second-port');
  const inspect = page.getByTestId('find-usb-card');
  await expect(inspect).toBeVisible({ timeout: 3500 });
  await expect(inspect).toHaveAccessibleName(/another.*USB|USB.*another|different.*USB|choose.*USB/i);
  await inspect.click();
  await expect(found.filter({ hasText: 'Found Lotus' })).toBeVisible({ timeout: 10_000 });
  const second = await page.evaluate(() => (window as any).__lotus);
  const first = await page.evaluate(() => (window as any).__cable.opens);
  expect(second.selections).toBe(1);
  expect(second.messages).toEqual(['hello']);
  await page.getByTestId('find-another-card').getByTestId('setup-connect-card').click({ timeout: 25_000 });
  await expect(page.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 35_000 });
  await expect(where).toHaveText('1 card on Wi-Fi. USB cable not checked yet.');
  await expect(found).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__lotus)).toEqual(second);
  expect(await page.evaluate(() => (window as any).__cable.opens)).toBe(first);
  expect(changes(card)).toEqual([]);
});

test('the initial disconnected Find still checks both granted cables and locks both during setup', async ({ page, baseURL }) => {
  await cable(page);
  const { card } = await studio(page, baseURL!);
  const found = page.getByTestId('usb-card');
  const where = page.getByTestId('find-card-where');
  const inspect = page.getByTestId('find-usb-card');
  await addLotusCable(page, true);
  await page.getByTestId('setup-connect-card').click({ timeout: 25_000 });
  await expect(where).toContainText(/1 card on Wi-Fi.*2 cards on (?:a )?USB/i, { timeout: 16_000 });
  await expect(found).toHaveCount(2);
  await expect(found.filter({ hasText: 'Found Lotus' })).toHaveCount(1);
  await expect(found.filter({ hasText: 'Found Mandala' })).toHaveCount(1);
  await shot(page, 'usb-both-ports');
  const second = await page.evaluate(() => (window as any).__lotus);
  expect(second.selections).toBe(0);
  expect(second.messages).toEqual(['hello']);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((s: any) => s.command === 'hello'))).toBe(true);
  const lotus = found.filter({ hasText: 'Found Lotus' }).getByTestId('usb-card-wifi-start');
  const mandalaRow = found.filter({ hasText: 'Found Mandala' });
  await mandalaRow.getByTestId('usb-card-wifi-start').click();
  await expect(mandalaRow.getByRole('combobox')).toHaveValue('Art Studio');
  await expect(lotus).toBeDisabled();
  await expect(page.getByTestId('setup-connect-card')).toBeDisabled();
  if (await inspect.isVisible()) await expect(inspect).toBeDisabled();
  await mandalaRow.getByRole('button', { name: 'Back' }).click();
  await expect(lotus).toBeEnabled();
  await expect(inspect).toBeEnabled();
  await expect(mandalaRow.getByTestId('usb-card-wifi-start')).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__lotus)).toEqual(second);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((s: any) => ['hello', 'scan'].includes(s.command)))).toBe(true);
  expect(changes(card)).toEqual([]);
});

test('the same Sky on Wi-Fi and USB is counted once and the successful cable check stays visible', async ({ page, baseURL }) => {
  await cable(page, { sameAsTree: true });
  const { card } = await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  await expect.poll(() => page.evaluate(() => (window as any).__cable.sent.map((s: any) => s.command))).toContain('hello');
  await expect(page.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 45_000 });
  await shot(page, 'usb-same-card');
  await expect(page.getByTestId('find-card-where')).toHaveText(/1 card on Wi-Fi.*(same|also|already|connected|Oxygen).*USB/i, { timeout: 2500 });
  await expect(page.getByTestId('usb-card')).toHaveCount(0);
  await expect(page.getByTestId('found-card')).toHaveCount(0);
  expect(writes(card).filter((r: any) => r.path !== '/api/owner/capability')).toEqual([]);
});

for (const manual of [true, false]) for (const problem of ['incomplete', 'interrupted'] as const) test('a USB check that is ' + problem + ' is different from a silent card, and a fresh choice recovers ' + (manual ? 'after the chooser' : 'after an automatic check'), async ({ page, baseURL }) => {
  await cable(page);
  const { card } = await studio(page, baseURL!, manual ? connectedTree : {});
  const breakRead = () => page.evaluate(problem => { (window as any).__cable.broken = problem; }, problem);
  const start = page.getByTestId(manual ? 'playback-find-another' : 'setup-connect-card');
  await expect(start).toBeVisible({ timeout: 25_000 });
  if (!manual) await breakRead();
  await start.click({ timeout: 30_000 });
  const choose = page.getByTestId('find-usb-card');
  const where = page.getByTestId('find-card-where');
  const note = page.getByTestId('find-usb-note');
  const usb = page.getByTestId('usb-card');
  if (manual) {
    await choose.click();
    await expect(usb).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 12_000 });
    await breakRead();
    await choose.click();
  }
  await expect(where).toHaveText(/1 card on Wi-Fi\. (?:USB cable check incomplete|The card on the USB cable did not answer)\./, { timeout: 14_000 });
  await shot(page, (manual ? 'usb-read-' : 'usb-auto-read-') + problem);
  expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(manual ? 2 : 0);
  await expect.soft(where).toHaveText('1 card on Wi-Fi. USB cable check incomplete.', { timeout: 1500 });
  await expect.soft(note).toContainText(problem === 'incomplete' ? /repl(ied|y)|answered/i : /interrupted|stopped|lost|disconnect/i, { timeout: 1500 });
  const panel = manual ? page.getByTestId('find-another-card') : page.locator('.find-card');
  await expect(panel).not.toContainText('Private driver failure text');
  await expect(usb).toHaveCount(0);
  // Keep the ordinary Settings link separate from advice about the failed read.
  await expect(panel).not.toContainText(/socket marked COM|Set up a new card/, { timeout: 1600 });
  await page.evaluate(() => { delete (window as any).__cable.broken; });
  await choose.click();
  await expect(usb).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 12_000 });
  await expect(where).toHaveText('1 card on Wi-Fi. 1 card on a USB cable.');
  await expect(note).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((s: any) => s.command === 'hello'))).toBe(true);
  expect(changes(card)).toEqual([]);
});

test('a fresh USB check replaces the previous success while Sky stays on Wi-Fi', async ({ page, baseURL }) => {
  await cable(page, { sameAsTree: true });
  const { card } = await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  const where = page.getByTestId('find-card-where');
  const currentSearch = page.getByTestId('find-another-card');
  const choose = page.getByTestId('find-usb-card');
  const both = '1 card on Wi-Fi. The same card also answered on the USB cable.';
  await expect(where).toHaveText(both);
  await page.evaluate(() => { (window as any).__cable.silent = true; });
  await choose.click();
  await expect.soft(where).toHaveText('1 card on Wi-Fi. Reading the USB cable.', { timeout: 1500 });
  await expect(currentSearch).toContainText('did not answer', { timeout: 14_000 });
  await shot(page, 'usb-recheck-silent');
  await expect.soft(where).toHaveText('1 card on Wi-Fi. The card on the USB cable did not answer.', { timeout: 1500 });
  await expect.soft(currentSearch).toContainText(/socket marked COM/i, { timeout: 1500 });
  await expect.soft(page.getByRole('link', { name: 'Set up a new card' })).toHaveCount(1, { timeout: 1500 });
  await page.evaluate(() => { (window as any).__cable.silent = false; });
  await choose.click();
  await expect(where).toHaveText(both);
  await expect(page.getByTestId('find-usb-note')).toHaveCount(0);
  await expect(currentSearch.getByTestId('set-up-new-card')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__cable.cancelled = true; });
  await choose.click();
  await expect(page.getByTestId('find-usb-note')).toContainText('The browser did not return a USB port');
  await expect.soft(where).toHaveText('1 card on Wi-Fi. USB cable not checked yet.', { timeout: 1500 });
  await page.evaluate(() => { (window as any).__cable.cancelled = false; });
  await choose.click();
  await expect(where).toHaveText(both);
  await expect(page.getByTestId('find-usb-note')).toHaveCount(0);
  expect(writes(card).filter((r: any) => r.path !== '/api/owner/capability')).toEqual([]);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((s: any) => s.command === 'hello'))).toBe(true);
});

test('Find another card never names the connected Tree as the piece it is seeking', async ({ page, baseURL }) => {
  await cable(page, { granted: false });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  const panel = page.getByTestId('find-another-card');
  const stop = panel.getByRole('button', { name: 'Stop', exact: true });
  for (const start of ['first', 'again']) {
    if (start === 'again') await panel.getByTestId('setup-connect-card').click();
    await expect(panel).toContainText('Looking for other cards on your Wi-Fi.');
    // Capture while it is looking. Waiting until the spinner goes away
    // would miss the misleading name and picture above it.
    const during = await panel.innerText();
    await shot(page, 'already-connected-' + start);
    expect.soft(during).not.toContain('Looking for Tree');
    expect(during).toContain('1 card on Wi-Fi');
    // A fast scan can finish while the evidence screenshot is captured.
    await expect(stop).toBeHidden({ timeout: 25_000 });
    await expect(panel).not.toContainText('Looking for other cards');
  }
  await panel.getByTestId('find-usb-card').click();
  await expect(panel.getByTestId('usb-card')).toHaveAccessibleName('Found Mandala on the USB cable');
  await expect(panel.getByTestId('find-card-where')).toHaveText('1 card on Wi-Fi. 1 card on a USB cable.');
  expect(changes(card)).toEqual([]);
});

test('a new USB reply beside live Sky cannot end with No other card answered', async ({ page, baseURL }) => {
  await cable(page);
  await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 10_000 });
  await expect(page.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 45_000 });
  await shot(page, 'usb-after-wifi-search');
  await expect(page.getByText(/No other card answered/)).toHaveCount(0, { timeout: 1500 });
  await expect(page.getByText(/Tree did not answer/)).toHaveCount(0);
  await expect(page.getByTestId('find-card-where')).toHaveText('1 card on Wi-Fi. 1 card on a USB cable.');
});

test('a remembered USB grant stays closed until an explicit choice after chooser cancellation', async ({ page, baseURL }) => {
  await cable(page, { granted: true, sameAsTree: true, holdChooser: true });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  const choose = page.getByTestId('find-usb-card');
  const where = page.getByTestId('find-card-where');
  const note = page.getByTestId('find-usb-note');
  const log = () => page.evaluate(() => {
    const { chooser, opens, sent } = (window as any).__cable;
    return [chooser, opens, sent.map((s: any) => s.command)];
  });
  const answer = (cancelled: boolean) => page.evaluate(cancel => {
    (window as any).__cable.cancelled = cancel;
    (window as any).__releaseChooser();
  }, cancelled);
  await choose.click();
  await expect(choose).toBeDisabled();
  await expect(where).toContainText('Choose the USB port in your browser, then press Connect.', { timeout: 2500 });
  await expect(choose).toHaveText('Waiting for a port…');
  expect(await log()).toEqual([1, 0, []]);
  await answer(true);
  await expect(note).toHaveText('The browser did not return a USB port. Try again. If the list was empty, check that the cable carries data.');
  await expect(choose).toBeEnabled();
  expect(await log()).toEqual([1, 0, []]);
  await choose.click();
  await expect(where).toContainText('Choose the USB port in your browser, then press Connect.');
  await expect(note).toHaveCount(0);
  expect(await log()).toEqual([2, 0, []]);
  await answer(false);
  await expect(where).toContainText('The same card also answered on the USB cable.');
  await expect(choose).toBeEnabled();
  expect(await log()).toEqual([2, 1, ['hello']]);
  expect(changes(card)).toEqual([]);
});

test('finishing Wi-Fi discovery while the USB chooser is open cannot unlock a second request', async ({ page, baseURL }) => {
  await cable(page, { granted: false, holdChooser: true });
  await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  const choose = page.getByTestId('find-usb-card');
  await choose.click();
  try {
    await expect.poll(() => page.evaluate(() => (window as any).__cable.chooser)).toBe(1);
    await expect(page.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 45_000 });
    await shot(page, 'usb-chooser-waiting');
    await expect(choose).toHaveAttribute('aria-disabled', 'true', { timeout: 1500 });
    await expect(page.getByTestId('find-card-where')).toContainText('Choose the USB port in your browser, then press Connect.');
  } finally {
    await page.evaluate(() => (window as any).__releaseChooser?.());
  }
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 10_000 });
  expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(1);
});

test('a card on the USB cable is listed beside the one on Wi-Fi, and joins the Wi-Fi from there', async ({ page, baseURL }) => {
  const usb = await cable(page);
  await page.exposeFunction('__cardJoined', () => usb.install(page, ['192.168.18.201']));
  const { card } = await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  const plugged = page.getByTestId('usb-card');
  await expect(plugged).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 10_000 });
  await expect(plugged).toContainText('It is not on your Wi-Fi yet. Its lights and patterns stay as they are.');
  await shot(page, 'usb-card');
  await plugged.getByRole('button', { name: 'Put Mandala on the Wi-Fi' }).click();
  await expect(plugged.getByLabel('Wi-Fi')).toHaveValue('Art Studio', { timeout: 10_000 });
  await plugged.getByLabel('Password').fill('lightsinwood');
  await shot(page, 'usb-wifi');
  await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
  await expect(page.getByTestId('found-card').filter({ hasText: 'Found Mandala' })).toBeVisible({ timeout: 40_000 });
  await expect(plugged).toHaveCount(0);
  await expect(page.getByTestId('found-card').filter({ hasText: 'Found Mandala' })).toContainText(/[A-Z][a-z]+ · On Wi-Fi/);
  await shot(page, 'usb-joined');
  const sent = await page.evaluate(() => (window as any).__cable.sent);
  expect(new Set(sent.map((request: any) => request.command))).toEqual(new Set(['hello', 'scan', 'provision', 'status']));
  expect(sent.find((request: any) => request.command === 'provision')).toMatchObject({ ssid: 'Art Studio', expectedCardId: MANDALA_CARD });
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('lightsinwood');
  expect([...writes(card), ...writes(usb)].filter((request: any) => request.path !== '/api/wifi/handoff-ack')).toEqual([]);
  expect(await opened(page)).toEqual([]);
});

test('a fresh tab reply after Find missed the station retires the USB setup offer without changing either card', async ({ page, baseURL }) => {
  test.setTimeout(70_000);
  const usb = await cable(page);
  const { card } = await studio(page, baseURL!, connectedTree);
  const tab = page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]');
  await expect(page.getByTestId('playback-find-another')).toBeVisible({ timeout: 25_000 });
  await page.evaluate(() => {
    (window as any).__cable.reportedWifi = {
      transition: 'station', transitionPending: false, stationIp: '192.168.18.22', handoffGeneration: 3,
    };
  });
  await page.getByTestId('playback-find-another').click();
  await page.getByTestId('find-usb-card').click();
  const panel = page.getByTestId('find-another-card');
  await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('usb-card')).toContainText('Mandala');
  await expect.soft(panel.getByRole('button', { name: 'Check Wi-Fi again' })).toBeVisible({ timeout: 2000 });
  await expect.soft(panel.getByRole('button', { name: 'Put Mandala on the Wi-Fi' })).toHaveCount(0, { timeout: 1000 });
  // The next ordinary tab poll sees a station that was unreachable during Find.
  // Neither the cable nor the active Tree changes.
  usb.state.stationIp = '192.168.18.22';
  await usb.install(page, ['192.168.18.22', 'lightweaver-ee68.local']);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(tab).toHaveAttribute('data-dot', 'on', { timeout: 10_000 });
  await expect(panel.getByRole('button', { name: 'Open Mandala' })).toBeVisible({ timeout: 2500 });
  await expect(panel.getByTestId('usb-card-wifi-start')).toHaveCount(0);
  await expect(panel.getByTestId('find-card-where')).toContainText('2 cards on Wi-Fi');
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Tree');
  await shot(page, 'found-again-on-wifi');
  // A subsequent failed poll must not leave a fresh-looking badge or
  // a replacement prompt beside a tab that has lost contact.
  const hosts = ['192.168.18.22', 'lightweaver-ee68.local'];
  const miss = (url: URL) => hosts.includes(url.hostname);
  await page.route(miss, route => route.abort('connectionrefused'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await inspectAwayCard(page, MANDALA_CARD, 'Neon', 10_000);
  await page.getByTestId('card-tabs-more').click();
  await expect(page.getByRole('dialog', { name: 'More cards' })).toHaveCount(0);
  await expect(panel.getByTestId('found-card')).toContainText('Last seen on Wi-Fi', { timeout: 2000 });
  await expect(panel.getByTestId('found-card-another')).toHaveCount(0);
  await expect(panel.getByTestId('find-card-where')).not.toContainText('2 cards on Wi-Fi');
  await page.unroute(miss);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(panel.getByTestId('found-card-another')).toBeVisible({ timeout: 10_000 });
  await expect(tab).toHaveAttribute('data-dot', 'on');
  await expect(page.getByTestId('card-tabs-more')).toHaveCount(0);
  usb.state.projectId = 'now-different';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(panel.getByTestId('found-card')).toContainText('The card or its project changed', { timeout: 3000 });
  await expect(panel.getByTestId('found-card-another')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.sent.map((s: any) => s.command))).toEqual(['hello']);
  expect([...changes(card), ...changes(usb)]).toEqual([]);
});

test('a returning station leaves a manual network draft alone until Back', async ({ page, baseURL }) => {
  const usb = await cable(page, { granted: false });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 25_000 });
  await page.evaluate(() => {
    (window as any).__cable.reportedWifi = {
      transition: 'station', transitionPending: false, stationIp: '192.168.18.22', handoffGeneration: 3,
    };
  });
  await page.getByRole('button', { name: 'It is on a USB cable' }).click();
  const plugged = page.getByTestId('usb-card');
  await plugged.getByRole('button', { name: 'Change Wi-Fi' }).click();
  await plugged.getByRole('combobox', { name: 'Wi-Fi' }).selectOption({ label: 'Another network…' }, { timeout: 6000 });
  await plugged.getByLabel('Network name').fill('Manual draft');
  usb.state.stationIp = '192.168.18.22';
  await usb.install(page, ['192.168.18.22', 'lightweaver-ee68.local']);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]')).toHaveAttribute('data-dot', 'on');
  await expect(plugged.getByLabel('Network name')).toHaveValue('Manual draft');
  await plugged.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByTestId('found-card').getByRole('button', { name: 'Open Mandala' })).toBeVisible({ timeout: 2500 });
  expect(await page.evaluate(() => (window as any).__cable.sent.some((s: any) => s.command === 'provision'))).toBe(false);
  expect([...changes(card), ...changes(usb)]).toEqual([]);
});

test('a station check from a cable offer uses Wi-Fi only and leaves the active design alone', async ({ page, baseURL }) => {
  const usb = await cable(page, { granted: false });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 25_000 });
  await page.evaluate(() => {
    (window as any).__cable.reportedWifi = {
      transition: 'station', transitionPending: false, stationIp: '192.168.18.201', handoffGeneration: 3,
    };
  });
  await page.getByRole('button', { name: 'It is on a USB cable' }).click();
  const again = page.getByTestId('usb-card').getByRole('button', { name: 'Check Wi-Fi again' });
  await expect(again).toBeVisible({ timeout: 6000 });
  await usb.install(page, ['192.168.18.201']);
  await again.click();
  await expect(page.getByTestId('found-card').getByRole('button', { name: 'Open Mandala' })).toBeVisible();
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Tree');
  expect(await page.evaluate(() => (window as any).__cable.sent.map((s: any) => s.command))).toEqual(['hello']);
  expect([...changes(card), ...changes(usb)]).toEqual([]);
});

test('a new search after reload cannot call a pending USB join connected or silently approve it', async ({ page, baseURL }) => {
  test.setTimeout(80_000);
  const usb = await cable(page);
  const { card } = await studio(page, baseURL!, connectedTree);
  await expect(page.getByTestId('playback-find-another')).toBeVisible({ timeout: 25_000 });
  Object.assign(usb.state, { wifiHandoffGeneration: 7 });
  await usb.install(page, ['192.168.18.201']);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('playback-find-another')).toBeVisible({ timeout: 25_000 });
  await page.evaluate(() => {
    (window as any).__cable.reportedWifi = {
      transition: 'handoff-ready', transitionPending: true, apActive: true, stationIp: '192.168.18.201', handoffGeneration: 7,
    };
  });
  await page.getByTestId('playback-find-another').click();
  await page.getByTestId('find-usb-card').click();
  const panel = page.getByTestId('find-another-card');
  const wifi = panel.getByTestId('found-card').filter({ hasText: 'Found Mandala' });
  await expect.poll(() => usb.requests.some(entry => entry.path === '/api/status')).toBe(true);
  await expect(panel.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 40_000 });
  await shot(page, 'usb-pending-after-reload');
  await expect.soft(wifi).not.toContainText('Neon · On Wi-Fi', { timeout: 1300 });
  await expect.soft(panel.getByTestId('find-card-where')).not.toContainText('2 cards on Wi-Fi', { timeout: 1300 });
  await expect.soft(panel).toContainText(/finishing|not finished|not confirmed|check again|wait.*join|join.*pending|still joining/i, { timeout: 1800 });
  await expect.soft(panel.getByRole('button', { name: /Open Mandala|Put Mandala on the Wi-Fi|Choose another piece/ })).toHaveCount(0, { timeout: 1500 });
  expect(writes(usb)).toEqual([]);
  // The original window can still confirm its own join. A fresh read now sees the settled station.
  usb.state.wifiHandoffGeneration = 0;
  await page.evaluate(() => {
    (window as any).__cable.reportedWifi = { transition: 'station', transitionPending: false, stationIp: '192.168.18.201' };
  });
  await panel.getByTestId('setup-connect-card').click();
  await expect(wifi).toContainText('Neon · On Wi-Fi', { timeout: 15_000 });
  await expect(panel.getByTestId('find-card-where')).toContainText('2 cards on Wi-Fi');
  await expect(panel.getByTestId('usb-card')).toHaveCount(0);
  expect(writes(usb)).toEqual([]);
  expect(changes(card)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((s: any) => s.command === 'hello'))).toBe(true);
});

test('a second search cannot interrupt a USB join between receiving the address and confirming it', async ({ page, baseURL }) => {
  const usb = await cable(page, { handoff: true });
  Object.assign(usb.state, { wifiHandoffGeneration: 3 });
  let release!: () => void;
  const pause = new Promise<void>(resolve => { release = resolve; });
  let pending = false;
  await page.exposeFunction('__cardJoined', async () => {
    await usb.install(page, ['192.168.18.201']);
    await page.route('http://192.168.18.201/api/status*', async route => {
      pending = true;
      await pause;
      await route.fallback();
    });
  });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  const plugged = page.getByTestId('usb-card');
  await plugged.getByTestId('usb-card-wifi-start').click();
  await plugged.getByRole('combobox').selectOption('Cafe', { timeout: 8000 });
  await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
  const panel = page.getByTestId('find-another-card');
  const other = panel.getByTestId('setup-connect-card');
  const choose = panel.getByTestId('find-usb-card');
  try {
    await expect.poll(() => pending, { timeout: 10_000 }).toBe(true);
    await shot(page, 'usb-busy-join');
    // A new search would discard this card before it can acknowledge the handoff.
    const available = async (button: Locator) => await button.isVisible() && await button.isEnabled();
    expect.soft(await available(choose)).toBe(false);
    const canInterrupt = await available(other);
    expect.soft(canInterrupt).toBe(false);
    if (canInterrupt) await other.click({ timeout: 1500 });
    await expect.soft(plugged).toContainText('Looking for it there', { timeout: 650 });
  } finally { release(); }
  const joined = page.getByTestId('found-card').filter({ hasText: 'Found Mandala' });
  await expect(joined).toContainText('On Wi-Fi', { timeout: 12_000 });
  await expect(other).toBeEnabled();
  expect(writes(usb).map(entry => [entry.path, entry.body])).toEqual([
    ['/api/wifi/handoff-ack', { bootId: 'boot-cable', handoffGeneration: 3 }],
  ]);
  expect(await page.evaluate(() => (window as any).__cable.sent.filter((s: any) => s.command === 'provision').length)).toBe(1);
  expect(changes(card)).toEqual([]);
});

for (const conflict of ['other card', 'build', 'version', 'address', 'restart', 'later join', 'none'] as const) {
  test('USB to Wi-Fi checks the pending handoff before confirming it: ' + conflict, async ({ page, baseURL }) => {
    const usb = await cable(page, { handoff: true });
    // Each reply describes one independent join. Only the reply to the
    // current USB attempt can authorise an acknowledgement over Wi-Fi.
    Object.assign(usb.state, {
      bootId: conflict === 'restart' ? 'new-start' : 'boot-cable',
      stationIp: conflict === 'address' ? '192.168.18.209' : '192.168.18.201',
      wifiHandoffGeneration: conflict === 'later join' ? 4 : 3,
    });
    if (conflict === 'other card') usb.state.cardId = TREE_CARD;
    if (conflict === 'build') usb.state.buildId = '1'.repeat(40);
    if (conflict === 'version') usb.state.firmwareVersion = '1.9.0';
    await page.exposeFunction('__cardJoined', () => usb.install(page, ['192.168.18.201']));
    const { card } = await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
    await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
    await page.getByTestId('find-usb-card').click();
    const plugged = page.getByTestId('usb-card');
    await plugged.getByTestId('usb-card-wifi-start').click();
    await plugged.getByRole('combobox').selectOption('Cafe', { timeout: 8000 });
    await expect(plugged.getByLabel('Password')).toHaveCount(0);
    await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
    await expect.poll(() => usb.requests.some(entry => entry.path === '/api/status')).toBe(true);
    const wifiMandala = page.getByTestId('found-card').filter({ hasText: 'Found Mandala' });
    if (conflict === 'none') {
      await expect(wifiMandala).toContainText('On Wi-Fi', { timeout: 12_000 });
      await expect(plugged).toHaveCount(0);
      expect(writes(usb).map(req => [req.path, req.body])).toEqual([
        ['/api/wifi/handoff-ack', { bootId: 'boot-cable', handoffGeneration: 3 }],
      ]);
    } else {
      const explanation = {
        'other card': /another card|different card/i,
        build: /software|firmware|build/i, version: /software|firmware|version/i,
        address: /address/i, restart: /restart|started again/i, 'later join': /another join|different join|newer|later|another Wi-Fi|connection changed/i,
      }[conflict];
      const panel = page.getByTestId('find-another-card');
      await expect.soft(panel.locator('[role="alert"],[data-testid="find-usb-note"]').filter({ hasText: explanation })).toBeVisible({ timeout: 5500 });
      await shot(page, 'handoff-' + conflict.replace(' ', '-'));
      await expect.soft(wifiMandala).toHaveCount(0, { timeout: 1200 });
      await expect.soft(plugged.getByTestId('usb-card-wifi-start')).toHaveCount(0, { timeout: 1200 });
      await expect.soft(panel).not.toContainText('It is not on your Wi-Fi yet.', { timeout: 1200 });
      await expect(page.getByTestId('setup-connect-card')).toBeEnabled();
      expect(writes(usb).map(req => req.path)).toEqual([]);
    }
    expect(writes(card).filter(req => req.path !== '/api/owner/capability')).toEqual([]);
    const sent = await page.evaluate(() => (window as any).__cable.sent.filter((req: any) => req.command === 'provision'));
    expect(sent.map((req: any) => req.expectedCardId)).toEqual([MANDALA_CARD]);
    expect(await opened(page)).toEqual([]);
  });
}

for (const [blockedCommand, busyReason, hint] of [
  ['scan', 'controller-held', /[Rr]elease control/],
  ['provision', 'firmware-update', /firmware|card software/i],
  ['provision', 'project-upload', /project|save/i],
  ['provision', 'never-publish-raw-details', /card is busy/i],
] as const) {
  test('a protected card explains why USB cannot interrupt ' + busyReason, async ({ page, baseURL }, info) => {
    const usb = await cable(page);
    const { card } = await studio(page, baseURL!, connectedTree);
    await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
    await page.getByTestId('find-usb-card').click();
    const plugged = page.getByTestId('usb-card');
    await expect(plugged).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 12_000 });
    await page.evaluate(({ blockedCommand, busyReason }) => Object.assign((window as any).__cable, {
      blockedCommand, busyReason,
    }), { blockedCommand, busyReason });
    const scan = plugged.getByTestId('usb-card-wifi-start');
    await scan.click();
    if (blockedCommand === 'provision') {
      await plugged.getByLabel('Password').fill('practice-secret');
      await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
    }
    await expect(plugged).toContainText(hint, { timeout: 10_000 });
    await expect(plugged).not.toContainText(/never-publish-raw-details|practice-secret/);
    if (blockedCommand === 'provision' && busyReason !== 'never-publish-raw-details') {
      await expect(plugged.getByLabel('Password')).toHaveValue('');
      await expect(plugged.getByRole('button', { name: 'Join this Wi-Fi' })).toBeDisabled();
    }
    await page.screenshot({ path: info.outputPath('protected-' + busyReason + '.png') });
    expect(await page.evaluate(cmd => (window as any).__cable.sent.filter((m: any) => m.command === cmd).length, blockedCommand)).toBe(1);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('practice-secret');
    expect(writes(card).filter(req => req.path !== '/api/owner/capability')).toEqual([]);
    expect(writes(usb)).toEqual([]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(TREE_CARD);
  });
}

test('a second cable scan sends a fresh password only for the visible network when the old choice disappears', async ({ page, baseURL }) => {
  const usb = await cable(page);
  await page.exposeFunction('__cardJoined', () => usb.install(page, ['192.168.18.201']));
  await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  const plugged = page.getByTestId('usb-card');
  const scan = plugged.getByTestId('usb-card-wifi-start');
  await scan.click();
  const list = plugged.getByLabel('Wi-Fi');
  await expect(list).toHaveValue('Art Studio');
  await plugged.getByLabel('Password').fill('old-draft');
  await plugged.getByRole('button', { name: 'Back' }).click();
  await page.evaluate(() => { (window as any).__cable.networks = [{ ssid: 'Workshop', secure: true, rssi: -48 }]; });
  await scan.click();
  await expect(list).toHaveValue('Workshop');
  await expect(plugged.getByLabel('Password')).toHaveValue('');
  await expect(plugged.getByRole('button', { name: 'Join this Wi-Fi' })).toBeDisabled();
  await plugged.getByLabel('Password').fill('new-draft');
  await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
  await expect(page.getByTestId('found-card').filter({ hasText: 'Found Mandala' })).toBeVisible({ timeout: 40_000 });
  const sent = await page.evaluate(() => (window as any).__cable.sent.filter((request: any) => request.command === 'provision'));
  expect(sent).toEqual([expect.objectContaining({ expectedCardId: MANDALA_CARD, ssid: 'Workshop', password: 'new-draft' })]);
});

test('a changed USB identity between scan and join discards the form without sending credentials', async ({ page, baseURL }) => {
  await cable(page);
  await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  const plugged = page.getByTestId('usb-card');
  await plugged.getByTestId('usb-card-wifi-start').click();
  await plugged.getByLabel('Password').fill('test-draft');
  await page.evaluate(id => { (window as any).__cable.replacementId = id; }, TREE_CARD);
  await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
  await expect(page.getByText(/different card or firmware build/)).toBeVisible();
  await expect(plugged).toHaveCount(0, { timeout: 1500 });
  await expect(page.getByTestId('usb-card-wifi')).toHaveCount(0);
  await page.getByTestId('setup-connect-card').click();
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('find-card-where')).toHaveText(/1 card on Wi-Fi.*same card.*USB/i);
  expect(await page.evaluate(() => (window as any).__cable.sent.some((request: any) => request.command === 'provision'))).toBe(false);
});

test('a fresh search cannot inherit an old handoff after the USB card has changed', async ({ page, baseURL }) => {
  const usb = await cable(page);
  const release = usb.holdNextReply('/api/status');
  await page.exposeFunction('__cardJoined', () => usb.install(page, ['192.168.18.201']));
  await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70' });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  const plugged = page.getByTestId('usb-card');
  await plugged.getByTestId('usb-card-wifi-start').click();
  await plugged.getByRole('combobox').selectOption('Cafe');
  try {
    await plugged.getByRole('button', { name: 'Join this Wi-Fi' }).click();
    await expect.poll(() => usb.requests.some(req => req.path === '/api/status')).toBe(true);
    const sent = await page.evaluate(() => (window as any).__cable.sent.filter((request: any) => request.command === 'provision'));
    expect(sent.map((request: any) => request.expectedCardId)).toEqual([MANDALA_CARD]);
    usb.goOffline();
    // The search button now protects an outstanding join. Leave entirely,
    // then bring up the same worker's connection with a different USB board.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('playback-find-another')).toBeVisible({ timeout: 25_000 });
    await page.evaluate(id => { (window as any).__cable.replacementId = id; }, TREE_CARD);
    await page.getByTestId('playback-find-another').click();
    await page.getByTestId('find-usb-card').click();
    await expect(page.getByTestId('find-card-where')).toContainText('The same card also answered');
  } finally {
    release();
  }
  await expect(page.getByTestId('setup-connect-manual')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('found-card').filter({ hasText: 'Found Mandala' })).toHaveCount(0, { timeout: 1500 });
  await expect(plugged).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((request: any) => request.command === 'hello'))).toBe(true);
  expect(writes(usb)).toEqual([]);
});

test('a cable the browser has not been shown yet takes one press and the browser’s own question', async ({ page, baseURL }) => {
  await cable(page, { granted: false, old: true });
  await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await expect(page.getByTestId('usb-card')).toHaveCount(0);
  // The cable was not looked at, and the screen says so.
  await expect(page.getByTestId('find-card-where')).toHaveText('1 card on Wi-Fi. USB cable not checked yet.', { timeout: 20_000 });
  await expect(page.getByTestId('found-card')).toContainText(/[A-Z][a-z]+ · On Wi-Fi/);
  await shot(page, 'usb-not-checked');
  await page.getByRole('button', { name: 'It is on a USB cable' }).click();
  const plugged = page.getByTestId('usb-card');
  await expect(plugged).toBeVisible({ timeout: 10_000 });
  // Older card software cannot take the Wi-Fi this way. The phone can.
  await expect(plugged).toContainText('Lightweaver-EE68');
  await expect(plugged.getByRole('button')).toHaveCount(0);
  await shot(page, 'usb-old');
});

// Read the simulated chip identity from this checkout, independently of
// the installer's browser fetch and verification of the signed firmware.
const signedRelease = JSON.parse(await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'));

// The same cable, on a card that can be erased. Only the chip's loader is
// stood in for; the signed release is fetched and checked as it is live.
async function erasableCable(page: Page, {
  cardId = MANDALA_CARD, chipId = cardId, silent = false, cancelChange = false, reportedProject, handoff = false, previous, missedConfirmation = false, refusedRelease = false,
}: { cardId?: string; chipId?: string; silent?: boolean; cancelChange?: boolean; reportedProject?: { projectId: string; projectName: string; hasProject?: boolean }; handoff?: boolean; missedConfirmation?: boolean; refusedRelease?: boolean; previous?: ReturnType<typeof createPracticeCard>['card'] } = {}) {
  const release = signedRelease;
  const { firmwareVersion, buildId, buildNumber } = release;
  const spec = { ...cardState('factory-blank'), exactWrites: true, ownerNoTouch: true, firmwareVersion, buildId, buildNumber } as any;
  const { card } = createPracticeCard(spec, {
    timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
    // LightweaverPatterns.cpp: legacy compiled presets, independent of
    // the startup look actually saved on the card in this test.
    compiledPatternIds: ['aurora', 'plasma', 'fire'],
  });
  const boot = previous ? 'boot-reinstalled' : 'boot-fresh';
  const address = previous ? '192.168.18.203' : '192.168.18.201';
  Object.assign(card.state, { bootId: boot, stationIp: address, wifiHandoffGeneration: handoff ? 1 : 0 });
  await page.exposeFunction('__cardJoined', () => card.install(page, [address]));
  if (previous) await page.exposeFunction('__oldBootEnded', () => previous.goOffline());
  await page.addInitScript(({ cardId, chipId, release, silent, cancelChange, reportedProject, handoff, boot, address, old, missedConfirmation, refusedRelease }) => {
    const log = (window as any).__cable = { sent: [] as any[], writes: [] as any[], inspections: 0, exit: [] as string[] };
    if (sessionStorage.getItem('practice-usb-disconnected')) {
      Object.defineProperty(navigator, 'serial', {
        configurable: true, value: { addEventListener() {}, removeEventListener() {}, getPorts: async () => [] },
      });
      return;
    }
    let sink: ReadableStreamDefaultController<Uint8Array>;
    let erased = false;
    let attempt = '';
    const port: any = {
      connected: true, readable: null, writable: null,
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async () => {
        let partial = '';
        port.readable = new ReadableStream({ start(controller) { sink = controller; } });
        port.writable = new WritableStream({ async write(bytes) {
          partial += new TextDecoder().decode(bytes);
          if (!partial.includes('\n')) return;
          const request = JSON.parse(partial);
          partial = '';
          log.sent.push(request);
          const { command, id } = request;
          if (silent && !erased) return;
          if (erased && missedConfirmation) {
            sessionStorage.setItem('practice-usb-disconnected', '1');
            port.connected = false;
            sink.error(new DOMException('Practice cable disconnected after writing', 'NetworkError'));
            return;
          }
          if (command === 'provision') { attempt = id; await (window as any).__cardJoined(); }
          const wifi = command === 'provision' ? { transition: 'joining', transitionPending: true, handoffGeneration: 1 }
            : attempt ? { transition: handoff ? 'handoff-ready' : 'station', transitionPending: handoff, apActive: handoff, stationIp: address, handoffGeneration: 1 }
            : !erased && old ? { transition: 'station', stationIp: old.address } : { transition: 'setup-ap', apActive: true };
          sink.enqueue(new TextEncoder().encode(JSON.stringify({
            protocol: request.protocol, version: 1, id, command, ok: true, cardId, bootId: erased ? boot : old?.boot || 'boot-old',
            buildId: release.buildId, buildNumber: release.buildNumber, firmwareVersion: release.firmwareVersion,
            usbWifiProvisioning: true, usbWifiChange: true, hasProject: !erased, freshInstallEligible: erased, wifi,
            ...(!erased && reportedProject ? reportedProject : {}),
            ...(attempt ? { attemptId: attempt } : {}),
          }) + '\n'));
        } });
      },
      close: async () => { port.readable = port.writable = null; },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      addEventListener() {}, removeEventListener() {}, getPorts: async () => [port], requestPort: async () => {
        if (cancelChange && log.inspections) throw new DOMException('No port chosen.', 'NotFoundError');
        return port;
      },
    } });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
      log.inspections += 1;
      return {
        connection: {
          loader: {
            writeFlash: async (options: any) => {
              log.writes.push({ eraseAll: options.eraseAll });
              if (old) await (window as any).__oldBootEnded();
              erased = true;
              options.reportProgress(0, 1, 1);
            },
            after: async () => { log.exit.push('extra reset'); },
            ...(missedConfirmation && {
              chip: { CHIP_NAME: 'ESP32-S3' },
              writeReg: async () => { if (erased) log.exit.push('watchdog'); },
            }),
          },
          transport: { device: port, disconnect: async () => {
            if (erased) log.exit.push('release');
            if (erased && refusedRelease) {
              sessionStorage.setItem('practice-usb-disconnected', '1');
              throw new DOMException('Could not close serial port.', 'NetworkError');
            }
            return true;
          } },
        },
        hardware: { cardId: chipId, chipName: 'ESP32-S3', chipDescription: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
      };
    };
  }, { cardId, chipId, release, silent, cancelChange, reportedProject, handoff, boot, address, missedConfirmation, refusedRelease,
    old: previous ? { address: previous.state.stationIp, boot: previous.state.bootId } : null });
  return card;
}

// Connecting asks a card for its short-lived permission. That changes nothing on it.
const changes = (card: any) => writes(card).filter((entry: any) => !['/api/owner/capability', '/api/wifi/handoff-ack'].includes(entry.path));
const connectedTree = { paired: TREE_CARD, pairedAddress: '192.168.18.70' };

async function inspectNewCard(page: Page, baseURL: string) {
  const { card } = await studio(page, baseURL, connectedTree);
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as any).__cable.inspections), { timeout: 25_000 }).toBe(1);
  return card;
}

for (const point of ['recovery record', 'firmware file read'] as const) test(`USB inspection checks the live card again after the ${point} and before erasing`, async ({ page, baseURL }) => {
  await erasableCable(page);
  const sky = await inspectNewCard(page, baseURL!);
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  // Reproduce a competing Wi-Fi handoff at either async boundary before the write.
  await page.evaluate(async ({ id, point, previous }) => {
    const url = performance.getEntriesByType('resource').map(entry => entry.name)
      .find(url => new URL(url).pathname === '/src/lib/cardLink.js');
    if (!url) throw new Error('Studio did not load its card link.');
    const { getSharedCardLink, isCardLinkConnected } = await import(url);
    const link = getSharedCardLink();
    if (link.getState().card?.id !== previous) throw new Error('The expected card is not connected before the test.');
    const change = () => {
      const card = { id, exactWritesRequired: true, firmwareVersion: '1.9.1', buildId: 'a'.repeat(40) };
      const host = '192.168.18.201';
      const readiness = { app: 'Lightweaver', provisioningContractVersion: 1, capabilities: { exactWrites: { version: 1 } },
        cardId: id, bootId: 'competing-boot', firmwareVersion: card.firmwareVersion, buildId: card.buildId,
        runtimePhase: 'ready', knownGoodProject: true, commandReady: true, outputReady: true };
      link.dispatch({ type: 'picker-identity-selected', expectedCard: card, host });
      const verified = { type: 'card-verified', via: 'direct', card, host, readiness };
      link.dispatch(verified);
      link.dispatch(verified);
      (window as any).__changedCard = isCardLinkConnected(link.getState()) ? link.getState().card?.id : link.getState().reason || link.getState().state;
    };
    if (point === 'recovery record') {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        setItem.call(this, key, value);
        if (key !== 'lw_card_commissioning_active_v2') return;
        Storage.prototype.setItem = setItem;
        change();
      };
    } else {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        const bytes = await read.call(this);
        if (/^lightweaver-.*\.bin$/.test(this.name)) {
          File.prototype.arrayBuffer = read;
          change();
        }
        return bytes;
      };
    }
  }, { id: MANDALA_CARD, point, previous: TREE_CARD });
  await page.getByRole('button', { name: 'Erase card and install Lightweaver' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__changedCard), { timeout: 5000 }).toBe(MANDALA_CARD);
  await expect(page.getByRole('alert').filter({ hasText: /Nothing was erased/i })).toBeVisible({ timeout: 3500 });
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(sky)).toEqual([]);
});

test('USB inspection refuses a chip different from the card that answered on the same port', async ({ page, baseURL }) => {
  await erasableCable(page, { chipId: 'lw-aabbccddeeff' });
  const sky = await inspectNewCard(page, baseURL!);
  expect(await page.evaluate(() => (window as any).__cable.sent.some((s: any) => s.command === 'hello'))).toBe(true);
  await shot(page, 'usb-chip-mismatch');
  await expect(page.getByRole('alert').filter({ hasText: /different card|card.*changed|does not match/i })).toBeVisible({ timeout: 3500 });
  await expect(page.getByTestId('install-card-identity')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(sky)).toEqual([]);
});

test('USB inspection keeps the running firmware reported by the same card when the optional scan finds nothing', async ({ page, baseURL }) => {
  const target = signedRelease;
  await erasableCable(page);
  const sky = await inspectNewCard(page, baseURL!);
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  const plan = page.getByTestId('install-update-plan');
  await shot(page, 'usb-answered');
  await expect(plan).toContainText(new RegExp('Current firmware[^I]*Build ' + target.buildNumber), { timeout: 3500 });
  await expect(plan).not.toContainText('Current firmwareUnknown');
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(sky)).toEqual([]);
});

test('USB inspection explains a silent runtime without reporting an installed build or requiring erase', async ({ page, baseURL }) => {
  await erasableCable(page, { silent: true });
  const sky = await inspectNewCard(page, baseURL!);
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  await expect(page.getByTestId('install-update-plan')).toContainText('Current firmwareUnknown');
  await shot(page, 'usb-silent-chipped');
  await expect(page.getByTestId('install-card-identity')).toContainText(/did not answer|could not (read|verify)|did not report/i, { timeout: 3500 });
  await expect(page.getByRole('button', { name: 'Change connected card' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(sky)).toEqual([]);
});

test('USB inspection drops consent as soon as Change connected card opens even when the picker is dismissed', async ({ page, baseURL }) => {
  await erasableCable(page, { cancelChange: true });
  const sky = await inspectNewCard(page, baseURL!);
  const check = page.getByRole('checkbox', { name: /I understand this will erase/ });
  await check.check();
  await page.getByRole('button', { name: 'Change connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  await shot(page, 'usb-picker-dismissed');
  await expect(check).not.toBeChecked({ timeout: 2500 });
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(sky)).toEqual([]);
});

test('a partial Mandala from a card is labelled incomplete before erasing even when it has lights', async ({ page, baseURL }) => {
  await erasableCable(page);
  const { card } = await studio(page, baseURL!, { ...connectedTree, partialMandala: true });
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click();
  const cable = page.getByTestId('card-on-cable');
  await expect(cable).toContainText('Mandala', { timeout: 15_000 });
  await expect(cable).toContainText('only a partial copy', { timeout: 2500 });
  await expect(cable).not.toContainText('has a saved copy');
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(card)).toEqual([]);
});

for (const evidence of ['chip only', 'name only', 'empty'] as const) test('a USB check distinguishes a remembered Mandala from the current contents: ' + evidence, async ({ page, baseURL }) => {
  await erasableCable(page, {
    silent: evidence === 'chip only',
    reportedProject: { projectId: '', projectName: evidence === 'name only' ? 'Mandala' : '', hasProject: evidence !== 'empty' },
  });
  const sky = await inspectNewCard(page, baseURL!);
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  const banner = page.getByTestId('card-on-cable');
  await expect(banner).toBeVisible();
  await shot(page, 'usb-evidence-' + evidence.replace(' ', '-'));
  await expect.soft(banner).not.toContainText('This is Mandala’s card.', { timeout: 1200 });
  if (evidence === 'empty') await expect(banner).toContainText(/empty|no project/i, { timeout: 1500 });
  else if (evidence === 'name only') await expect(banner).toContainText(/no confirmed copy|cannot confirm|could not verify/i, { timeout: 1500 });
  else await expect(banner).toContainText(/cannot (tell|confirm|verify)|could not (tell|confirm|verify|read)|not verified|not confirm/i, { timeout: 1500 });
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  expect(changes(sky)).toEqual([]);
});

for (const known of [true, false]) test('the live USB project outranks the remembered Mandala before and after a reset: ' + (known ? 'Tree' : 'unsaved Lotus'), async ({ page, baseURL }) => {
  test.setTimeout(110_000);
  const reportedProject = known ? { projectId: tree.id, projectName: 'Tree' } : { projectId: 'lwproj-lotus', projectName: 'Lotus' };
  const fresh = await erasableCable(page, { reportedProject });
  const sky = await inspectNewCard(page, baseURL!);
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  const before = page.getByTestId('card-on-cable');
  await expect(before).toBeVisible();
  await shot(page, 'usb-live-' + reportedProject.projectName);
  await expect.soft(before).toContainText(reportedProject.projectName, { timeout: 2000 });
  await expect.soft(before).not.toContainText(/has a saved copy of Mandala|This is Mandala’s card/, { timeout: 1500 });
  if (known) await expect.soft(before).toContainText('saved copy of Tree', { timeout: 1500 });
  else await expect.soft(before).toContainText('no confirmed copy', { timeout: 1500 });
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  await page.getByTestId('usb-wifi-ssid').fill('Test network');
  await page.getByTestId('usb-wifi-password').fill('test-only-fake');
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await page.getByRole('button', { name: 'Erase card and install Lightweaver' }).click();
  const ready = page.getByTestId('new-card-ready').getByTestId('found-card');
  await expect(ready).toBeVisible({ timeout: 60_000 });
  await shot(page, 'usb-restore-' + reportedProject.projectName);
  const offer = ready.getByTestId('found-card-put-back');
  if (known) await expect(offer).toHaveText('Put Tree back', { timeout: 2000 });
  else await expect(offer).toHaveCount(0, { timeout: 2000 });
  await expect(ready).not.toContainText('This was Mandala’s card.');
  await expect(ready.getByTestId('found-card-another')).toBeEnabled();
  expect(changes(sky)).toEqual([]);
  expect(changes(fresh)).toEqual([]);
});

test('a manual artwork link cannot promise a backup before erasing or offer the wrong project after', async ({ page, baseURL }) => {
  const fresh = await erasableCable(page);
  const { card } = await studio(page, baseURL!, { ...connectedTree, manualLinkOnly: true });
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  const cable = page.getByTestId('card-on-cable');
  await expect(cable).toContainText('Mandala', { timeout: 15_000 });
  await expect(cable).toContainText('Studio has no confirmed copy');
  await expect(cable).not.toContainText('stays saved');
  await expect(cable.locator('svg')).toHaveCount(0);
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  await page.getByTestId('usb-wifi-ssid').fill('Art Studio');
  await page.getByTestId('usb-wifi-password').fill('lightsinwood');
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await page.getByRole('button', { name: 'Erase card and install Lightweaver' }).click();
  const ready = page.getByTestId('new-card-ready').getByTestId('found-card');
  await expect(ready).toContainText('empty card', { timeout: 60_000 });
  await expect(ready.getByTestId('found-card-put-back')).toHaveCount(0);
  await ready.getByRole('button', { name: 'Choose a piece' }).click();
  await expect(ready.getByRole('button', { name: /^Tree/ })).toBeVisible();
  expect(changes(card)).toEqual([]);
  expect(changes(fresh)).toEqual([]);
});

test('a silent card without a saved design can start a fresh project without adopting Tree', async ({ page, baseURL }, info) => {
  test.setTimeout(210_000);
  // The legacy place has an entry called Mandala, but both rows use Tree.
  // Only the simulated loader is disposable here.
  const fresh = await erasableCable(page, { silent: true, handoff: true });
  const { card, library } = await studio(page, baseURL!, { ...connectedTree, manualLinkOnly: true });
  const target = page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]');
  const sky = page.locator('.ct-tab[data-card="' + TREE_CARD + '"]');
  const source = structuredClone(library.projects.get('c-tree')!.document);
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 20_000 });
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD, { timeout: 25_000 });
  await expect(page.getByTestId('card-on-cable')).not.toContainText(/stays saved|has a saved copy/);
  await expect(page.getByTestId('install-update-plan')).toContainText('Current firmwareUnknown');
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toBeDisabled();
  await page.getByTestId('usb-wifi-ssid').fill('Art Studio');
  await page.getByTestId('usb-wifi-password').fill('practice-only');
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await page.getByRole('button', { name: 'Erase card and install Lightweaver' }).click();
  const ready = page.getByTestId('new-card-ready').getByTestId('found-card');
  await expect(ready).toBeVisible({ timeout: 60_000 });
  await expect(ready.getByTestId('found-card-put-back')).toHaveCount(0);
  await expect(ready).not.toContainText('Put Tree back');
  expect(writes(fresh).filter((r: any) => r.path === '/api/wifi/handoff-ack').map((r: any) => r.body))
    .toEqual([{ bootId: 'boot-fresh', handoffGeneration: 1 }]);
  await page.screenshot({ path: info.outputPath('fresh-choice.png') });
  await ready.getByRole('button', { name: 'Create a new piece' }).click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Untitled Project', { timeout: 25_000 });
  // A new draft is not installed anywhere. The setup prompt must still
  // distinguish this blank controller from the existing one alongside it.
  await expect(target).toHaveAttribute('data-dot', 'on', { timeout: 12_000 });
  await expect(target).not.toHaveAttribute('data-edited', 'true');
  await expect(page.getByTestId('card-tabs').locator('[data-card]')).toHaveCount(2);
  await expect(page.getByTestId('card-tabs').locator('.card-status-state')).toHaveText('Needs project');
  await expect(page.getByTestId('layout-primitive-picker')).toBeVisible();
  await page.screenshot({ path: info.outputPath('fresh-target.png') });
  await expect.soft(page.getByTestId('card-tabs').locator('.card-status-name')).toHaveText('Neon', { timeout: 2200 });
  await expect.soft(page.getByTestId('card-tabs').getByTestId('card-link-status')).toHaveAccessibleName(/Neon.*Needs project/i, { timeout: 1200 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(MANDALA_CARD);
  await expect(sky).toContainText('Tree');
  expect(changes(fresh)).toEqual([]);
  expect(changes(card)).toEqual([]);
  const title = 'Spirit Test';
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill(title);
  await page.getByTestId('project-name-input').press('Enter');
  const shape = page.getByTestId('layout-primitive-picker');
  await shape.getByRole('button', { name: 'Circle', exact: true }).click({ timeout: 6_000 });
  await shape.getByLabel('Starting strip LEDs').fill('12');
  await shape.getByRole('button', { name: 'Create circle', exact: true }).click();
  const project = () => Array.from(library.projects.values()).find(p => p.document.name === title);
  await expect.poll(() => project()?.document.layout.strips[0]?.pixelCount, { timeout: 20_000 }).toBe(12);
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  const created = project()!.document.id;
  expect(created).toBeTruthy();
  expect(created).not.toBe(tree.id);
  expect(library.projects.get('c-tree')!.document).toEqual(source);
  await page.screenshot({ path: info.outputPath('fresh-online.png') });
  const setup = page.getByTestId('layout-check-and-install').first();
  await expect(setup).toBeEnabled({ timeout: 6000 });
  await setup.click();
  await page.screenshot({ path: info.outputPath('fresh-setup.png') });
  const save = page.getByTestId('blank-card-save');
  await expect(save).toBeEnabled({ timeout: 15_000 });
  expect(changes(fresh)).toEqual([]);
  expect(changes(card)).toEqual([]);
  await save.click();
  await expect.poll(() => fresh.state.projectId, { timeout: 40_000 }).toBe(created);
  const check = page.getByRole('dialog', { name: 'Check the lights' });
  await check.getByRole('button', { name: 'Return to Card' }).click({ timeout: 35_000 });
  await expect(check).toBeHidden();
  await expect(page.getByText('Lights checked.', { exact: true })).toHaveCount(0);
  await expect.soft(page.getByTestId('card-tabs')).not.toContainText('Needs project', { timeout: 3000 });
  await expect.soft(target).toContainText(title, { timeout: 3000 });
  await page.screenshot({ path: info.outputPath('fresh-confirmed.png') });
  await expect.poll(() => fresh.state.projectStore?.projectId, { timeout: 15_000 }).toBe(created);
  const copy = JSON.parse(fresh.state.projectStore!.text);
  expect(copy.project.backup.kind).toBe('layout-only');
  expect(copy.project.name).toBe(title);
  expect(copy.project.layout.strips[0].pixelCount).toBe(12);
  expect(writes(fresh).filter((r: any) => r.path === '/api/projects/commit')).toHaveLength(1);
  await page.evaluate(() => sessionStorage.setItem('practice-usb-disconnected', '1'));
  fresh.reboot();
  await page.reload({ waitUntil: 'domcontentloaded' });
  for (const [tab, name] of [[target, title], [sky, 'Tree']] as const) {
    await expect(tab).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
    await expect(tab).toContainText(name);
  }
  await page.screenshot({ path: info.outputPath('fresh-reopen.png') });
  expect(fresh.state.projectName).toBe(title);
  expect(fresh.state.pixels).toBe(12);
  const configs = writes(fresh).filter((r: any) => r.path === '/api/config');
  expect(configs).toHaveLength(1);
  expect(configs[0].exact).toEqual({ cardId: MANDALA_CARD, bootId: 'boot-fresh' });
  expect(fresh.state.currentId).toBe(configs[0].body.startupPatternId);
  expect(changes(card)).toEqual([]);
  expect(library.projects.get('c-tree')!.document).toEqual(source);
  expect(await page.evaluate(() => (window as any).__cable)).toEqual({ sent: [], writes: [], inspections: 0, exit: [] });
  // Start with an independent profile, no account, no browser copy, no USB
  // and the same practice controller. The worker must recover the circle
  // from the card itself, not a fallback row inferred from the output pin.
  await page.goto('about:blank');
  const worker = await page.context().browser()!.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 860 } });
  try {
    await worker.route('**/*', route => route.abort('connectionrefused'));
    const reopen = await worker.newPage();
    await reopen.addInitScript(() => {
      Object.defineProperty(navigator, 'serial', { configurable: true, value: {
        addEventListener() {}, removeEventListener() {}, getPorts: async () => [],
        requestPort: async () => { throw new Error('No cable for this worker'); },
      } });
    });
    const offline = new LibraryFixture(null);
    await installHttpsStudio(reopen, baseURL!);
    await offline.install(reopen);
    await fresh.install(reopen, [fresh.state.stationIp!]);
    await allowLocalNetwork(reopen);
    const first = fresh.requests.length;
    await reopen.goto(`${STUDIO_ORIGIN}/#screen=layout`, { waitUntil: 'domcontentloaded' });
    await reopen.getByRole('button', { name: 'Connect Lightweaver' }).click({ timeout: 20_000 });
    const picker = reopen.getByRole('region', { name: 'Lightweaver cards' });
    await picker.getByLabel('Card address').fill(fresh.state.stationIp!);
    await picker.getByRole('button', { name: 'Check address' }).click();
    const row = picker.locator(`[data-card-id="${MANDALA_CARD}"]`);
    await expect(row).toContainText(title, { timeout: 12_000 });
    await row.getByRole('button', { name: /^Connect / }).click();
    await expect.poll(() => reopen.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id), { timeout: 15_000 }).toBe(MANDALA_CARD);
    const read = () => reopen.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}'));
    await expect.poll(async () => (await read()).id, { timeout: 25_000 }).toBe(created);
    const restored = await read();
    expect(restored.origin?.kind).toBe('card-partial');
    expect(restored.name).toBe(title);
    expect(restored.layout.strips).toHaveLength(1);
    expect(restored.layout.strips[0].pixelCount).toBe(12);
    expect(restored.layout.strips[0].pixels).toEqual(project()!.document.layout.strips[0].pixels);
    expect(fresh.requests.slice(first).some(r => r.path === '/api/projects/read')).toBe(true);
    expect(fresh.requests.slice(first).filter(r => r.method === 'POST' && /^\/api\/(?:config|projects\/|wiring\/)/.test(r.path))).toEqual([]);
    expect(offline.projects.size).toBe(0);
    await reopen.getByRole('dialog', { name: 'Connect Lightweaver' }).getByRole('button', { name: 'Done', exact: true }).click();
    await expect(reopen.getByTestId('project-name-edit')).toHaveText(title);
    await reopen.screenshot({ path: info.outputPath('fresh-from-card.png') });
  } finally {
    await worker.close();
  }
});

for (const state of ['later join', 'restart', 'matching join'] as const) test('new card checks the USB join before offering restore: ' + state, async ({ page, baseURL }) => {
  const fresh = await erasableCable(page, { handoff: true, reportedProject: { projectId: mandala.id, projectName: 'Mandala' } });
  const changed = state !== 'matching join';
  if (state === 'later join') fresh.state.wifiHandoffGeneration = 2;
  if (state === 'restart') fresh.state.bootId = 'boot-after-a-restart';
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('set-up-new-card').first().click();
  await page.getByRole('button', { name: 'Find the card on USB' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  await page.getByTestId('usb-wifi-ssid').fill('Art Studio');
  await page.getByTestId('usb-wifi-password').fill('practice-only');
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await page.getByRole('button', { name: 'Erase card and install Lightweaver' }).click();
  const ready = page.getByTestId('new-card-ready');
  const acks = () => writes(fresh).filter(req => req.path === '/api/wifi/handoff-ack').map(req => req.body);
  await expect(ready).toBeVisible({ timeout: 30_000 });
  if (changed) {
    await expect.soft(ready.getByRole('alert')).toBeVisible({ timeout: 7000 });
    if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'new-card-' + state.replace(' ', '-'));
    await expect.soft(ready.getByTestId('found-card')).toHaveCount(0, { timeout: 1200 });
    expect(acks()).toEqual([]);
    // Correct the conflicting reply. Only the read can be repeated here.
    fresh.state.wifiHandoffGeneration = 0;
    await ready.getByRole('button', { name: 'Look again' }).click({ timeout: 5000 });
  }
  await expect(ready.getByTestId('found-card-put-back')).toBeVisible({ timeout: 12_000 });
  expect(acks()).toEqual(changed ? [] : [{ bootId: 'boot-fresh', handoffGeneration: 1 }]);
  expect(changes(fresh)).toEqual([]);
  expect(changes(card)).toEqual([]);
  expect(await page.evaluate(() => [(window as any).__cable.writes.length,
    (window as any).__cable.sent.filter((r: any) => r.command === 'provision').length])).toEqual([1, 1]);
});

for (const end of ['a new piece', 'a saved piece', 'a second USB reinstall via Choose another piece', 'Mandala via Choose another piece', 'a linked Mandala at a new Wi-Fi address', 'a linked restore with project swap and a shared pattern', 'a linked restore with project swap under two controller leases'] as const) test(`with the tree connected, a new card on USB is erased and gets ${end}, and the tree is not touched during setup`, async ({ page, baseURL }, info) => {
  const guarded = end === 'a linked restore with project swap under two controller leases';
  const full = guarded || end === 'a linked restore with project swap and a shared pattern';
  const repeat = end === 'a second USB reinstall via Choose another piece';
  const linkedRestore = full || repeat || end === 'a linked Mandala at a new Wi-Fi address';
  const quietMs = defaultTimingName() === 'real' ? 300_000 : 6_000;
  test.setTimeout(full || repeat ? 450_000 + quietMs : linkedRestore ? 245_000 : end === 'a new piece' ? 120_000 : 180_000);
  let fresh = await erasableCable(page, { reportedProject: { projectId: mandala.id, projectName: 'Mandala' }, handoff: full || repeat });
  // Keep both firmware generations in the rehearsal. On a supporting board
  // every restart invalidates the previous controller, including during a swap.
  const sky = new ControllerGuard();
  const spirit = new ControllerGuard();
  const retiredBoots = new Map<string, string>();
  if (guarded) fresh.state.controllerGuard = spirit;
  const { card, library } = await studio(page, baseURL!, { ...connectedTree, linkedRestore,
    beforeOpen: async target => { if (guarded) target.state.controllerGuard = sky; },
  });
  if (full) {
    Object.assign(fresh.state, { sharedClock: true });
    Object.assign(card.state, { sharedClock: true });
  }
  await expect(page.getByTestId('set-up-new-card').first()).toBeVisible({ timeout: 30_000 });
  await shot(page, 'new-card-1-door');
  await page.getByTestId('set-up-new-card').first().click();
  await expect(page.getByRole('heading', { name: 'Set up a new card' })).toBeVisible();
  await expect(page.getByTestId('new-card-other-stays')).toContainText('Tree is not touched.');
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  // Which card it is stands there before the erase can be pressed.
  await expect(page.getByTestId('card-on-cable')).toContainText('This is Mandala’s card.', { timeout: 15_000 });
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  const erase = page.getByRole('button', { name: 'Erase card and install Lightweaver' });
  await expect(erase).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
  await page.getByTestId('usb-wifi-ssid').fill('Art Studio');
  await page.getByTestId('usb-wifi-password').fill('lightsinwood');
  await page.getByRole('checkbox', { name: /I understand this will erase/ }).check();
  await shot(page, 'new-card-2-check');
  await erase.click();
  const ready = page.getByTestId('new-card-ready').getByTestId('found-card');
  await expect(ready).toContainText('This was Mandala’s card. It is empty now.', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Restore saved project' })).toHaveCount(0);
  await shot(page, 'new-card-3-ready');
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([{ eraseAll: true }]);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('lightsinwood');
  // Nothing goes on the new card before the choice.
  expect(changes(fresh)).toEqual([]);
  if (full) {
    expect(writes(fresh).filter((r: any) => r.path === '/api/wifi/handoff-ack').map((r: any) => r.body))
      .toEqual([{ bootId: 'boot-fresh', handoffGeneration: 1 }]);
    expect(await page.evaluate(() => (window as any).__cable.sent.filter((r: any) => r.command === 'provision').length)).toBe(1);
  }

  if (end === 'a new piece') {
    await ready.getByRole('button', { name: 'Create a new piece' }).click();
    await expect(page).toHaveURL(/screen=layout/, { timeout: 30_000 });
    expect(writes(fresh).filter((entry: any) => entry.path === '/api/config')).toEqual([]);
  } else {
    if (end === 'a saved piece' || linkedRestore) {
      await ready.getByRole('button', { name: 'Put Mandala back' }).click();
    } else {
      await ready.getByRole('button', { name: 'Choose another piece' }).click();
      await ready.getByTestId('piece-picker').getByRole('button', { name: /Mandala/ }).click();
      await ready.getByRole('button', { name: 'Put Mandala on this card' }).click();
    }
    // The drawing already has wiring. Its single first save precedes the
    // light check, so Studio must take it to Verify, not strip discovery.
    await expect(page.getByRole('heading', { name: 'Test and save to card' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('setup-phase-verify')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('setup-phase-lights')).toHaveCount(0);
    await expect(page.getByTestId('blank-card-save')).toHaveAccessibleName('Save to card');
    await expect(page.getByRole('region', { name: 'Current project and lights' })).toContainText('Mandala');
    expect(changes(fresh)).toEqual([]);
  }
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(MANDALA_CARD);
  await shot(page, `new-card-4-${end.replaceAll(' ', '-')}`);
  expect(changes(card)).toEqual([]);
  if (end !== 'a new piece') {
    // Do not end the acceptance check at the selection screen.
    const save = page.getByTestId('blank-card-save');
    await expect(save).toBeEnabled({ timeout: 8_000 });
    await save.click();
    await expect.poll(() => fresh.state.projectId, { timeout: 40_000 }).toBe(mandala.id);
    const check = page.getByRole('dialog', { name: 'Check the lights' });
    const row = check.getByRole('button', { name: 'red, green, blue' });
    await expect(row).toBeEnabled({ timeout: 45_000 });
    const delivered = fresh.requests.filter(r => r.path === '/api/stream/frame').length;
    // The handoff refreshes the connection after several working frames.
    // A single successful frame can hide a permanently disabled check.
    await page.waitForTimeout(10_000);
    await expect(row).toBeEnabled({ timeout: 5_000 });
    expect(fresh.requests.filter(r => r.path === '/api/stream/frame').length).toBeGreaterThan(delivered);
    await check.getByRole('button', { name: 'Return to Card' }).click();
    await expect(check).toBeHidden();
    await expect(page.getByText('Lights checked.', { exact: true })).toHaveCount(0);
    expect(fresh.state.projectName).toBe('Mandala');
    await expect(page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]')).toContainText('Mandala');
    await expect(page.locator('.ct-tab[data-card="' + TREE_CARD + '"]')).toContainText('Tree');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').cardBinding?.cardId)).toBe(MANDALA_CARD);
    expect(writes(fresh).filter((entry: any) => entry.path === '/api/config')).toHaveLength(1);
    expect(changes(card)).toEqual([]);
    // Now the only route to the restored card is the address learned
    // during setup. Reopen Studio without USB, then switch away and back.
    await page.evaluate(() => sessionStorage.setItem('practice-usb-disconnected', '1'));
    const saved = writes(fresh).find((entry: any) => entry.path === '/api/config').body;
    expect(saved.startupPatternId).toBeTruthy();
    expect(saved.looks.some((look: any) => look.id === saved.startupPatternId)).toBe(true);
    // Switch the practice card's boot as the returning document commits.
    // Previously the still-live old document could renew its lease on the
    // new boot before Chrome even started navigating.
    async function reopenAfterPowerCycle() {
      const before = fresh.state.bootId;
      const onCommit = (frame: Frame) => {
        if (frame !== page.mainFrame()) return;
        page.off('framenavigated', onCommit);
        fresh.reboot();
        retiredBoots.set(before, fresh.state.bootId);
      };
      page.on('framenavigated', onCommit);
      try { await page.reload({ waitUntil: 'domcontentloaded' }); }
      finally { page.off('framenavigated', onCommit); }
      expect(fresh.state.bootId).not.toBe(before);
    }
    await reopenAfterPowerCycle();
    expect(fresh.state.currentId).toBe(saved.startupPatternId);
    const tab = (id: string) => page.locator('.ct-tab[data-card="' + id + '"]');
    for (const [id, name] of [[MANDALA_CARD, 'Mandala'], [TREE_CARD, 'Tree']]) {
      await expect(tab(id)).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
      await expect(tab(id)).toContainText(name);
    }
    for (const [id, design] of [[TREE_CARD, tree.id], [MANDALA_CARD, mandala.id]]) {
      await tab(id).locator('.ct-main').click({ timeout: 10_000 });
      await expect(tab(id)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id)).toBe(design);
    }
    if (repeat) {
      // A new tab in the same profile starts with the original project library.
      // Keep the old network address live until the second USB install starts.
      await expect.poll(() => fresh.state.projectStore?.projectId).toBe(mandala.id);
      await tab(TREE_CARD).locator('.ct-main').click();
      await expect(tab(TREE_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(TREE_CARD);
      const previous = fresh;
      const before = structuredClone(library.projects.get('c-mandala')!.document);
      const reopened = await page.context().newPage();
      await page.close();
      page = reopened;
      await installHttpsStudio(page, baseURL!, { reuseModules: true });
      await library.install(page);
      await allowLocalNetwork(page);
      await card.install(page, [connectedTree.pairedAddress]);
      await previous.install(page, [previous.state.stationIp!]);
      fresh = await erasableCable(page, {
        previous, handoff: true, reportedProject: { projectId: previous.state.projectId, projectName: previous.state.projectName },
      });
      Object.assign(fresh.state, { sharedClock: true });
      await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'domcontentloaded' });
      await expect(tab(TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
      await expect(tab(MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
      await page.getByTestId('set-up-new-card').first().click();
      await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 20_000 });
      await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD, { timeout: 25_000 });
      const again = page.getByRole('button', { name: 'Erase card and install Lightweaver' });
      const consent = page.getByRole('checkbox', { name: /I understand this will erase/ });
      await expect(consent).not.toBeChecked();
      await expect(again).toBeDisabled();
      await expect(page.getByTestId('usb-wifi-password')).toHaveValue('');
      await page.getByTestId('usb-wifi-ssid').fill('Art Studio');
      await page.getByTestId('usb-wifi-password').fill('practice-only');
      await consent.check();
      await again.click();
      const blank = page.getByTestId('new-card-ready').getByTestId('found-card');
      await expect(blank).toContainText('This was Mandala’s card. It is empty now.', { timeout: 60_000 });
      await expect(blank.getByRole('button', { name: 'Put Mandala back' })).toBeVisible();
      expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([{ eraseAll: true }]);
      expect(writes(fresh).filter((r: any) => r.path === '/api/wifi/handoff-ack').map((r: any) => r.body))
        .toEqual([{ bootId: 'boot-reinstalled', handoffGeneration: 1 }]);
      expect(changes(fresh)).toEqual([]);
      // The previous IP answered with Mandala before the erase. The new,
      // empty Spirit must replace that answer even while Sky stays active.
      const waiting = tab(MANDALA_CARD).locator('.ct-main');
      await expect(waiting).toHaveAttribute('title', /Nothing is on it yet/, { timeout: 3500 });
      await expect(waiting).not.toHaveAccessibleName(/Mandala/);
      await expect(tab(MANDALA_CARD)).toHaveAttribute('data-dot', 'on');
      await expect(tab(TREE_CARD)).toContainText('Tree');
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(TREE_CARD);
      await page.screenshot({ path: info.outputPath('second-empty.png') });
      await blank.getByRole('button', { name: 'Choose another piece' }).click();
      await blank.getByTestId('piece-picker').getByRole('button', { name: /Mandala/ }).click();
      await blank.getByRole('button', { name: 'Put Mandala on this card' }).click();
      await page.getByTestId('blank-card-save').click({ timeout: 25_000 });
      const checkAgain = page.getByRole('dialog', { name: 'Check the lights' });
      await checkAgain.getByRole('button', { name: 'Return to Card' }).click({ timeout: 40_000 });
      await expect.poll(() => fresh.state.projectStore?.projectId, { timeout: 20_000 }).toBe(mandala.id);
      const writesTo = (c: typeof card) => writes(c).filter((r: any) => r.path === '/api/config').map((r: any) => r.exact);
      expect(writesTo(previous)).toEqual([{ cardId: MANDALA_CARD, bootId: 'boot-fresh' }]);
      expect(writesTo(fresh)).toEqual([{ cardId: MANDALA_CARD, bootId: 'boot-reinstalled' }]);
      expect(writesTo(card)).toEqual([]);
      expect(library.projects.get('c-mandala')!.document.layout).toEqual(before.layout);
      expect(library.projects.get('c-tree')!.document.name).toBe('Tree');
      expect(fresh.state.projectName).toBe('Mandala');
      expect(fresh.state.pixels).toBe(previous.state.pixels);
      expect(fresh.state.stationIp).not.toBe(previous.state.stationIp);
      await page.evaluate(() => sessionStorage.setItem('practice-usb-disconnected', '1'));
      await reopenAfterPowerCycle();
      expect(fresh.state.currentId).toBe(saved.startupPatternId);
      await expect(tab(TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
      await expect(tab(MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
      await expect(tab(MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
      await expect(page.getByTestId('card-tabs').locator('[data-card]')).toHaveCount(2);
      await page.screenshot({ path: info.outputPath('second-reopen.png') });
    }
    if (full) {
      // Keep the same browser, account and two controllers throughout. A stale
      // artwork address must not make a swap target the editor's active card.
      const configs = () => writes(fresh).filter((r: any) => ['/api/config', '/api/wiring/candidate'].includes(r.path));
      const put = async (project: typeof tree, previous: typeof tree, count: number) => {
        const fromBoot = fresh.state.bootId;
        const start = writes(fresh).length;
        await expect(page.getByTestId('card-menu-confirm'))
          .toContainText(`Neon will play ${project.name} instead of ${previous.name}`);
        expect(configs()).toHaveLength(count - 1);
        await page.getByTestId('card-menu-put-confirm').click();
        // Only the simulated controller has a predetermined wiring answer.
        const simulatedCheck = page.getByRole('button', { name: 'The lights look correct' });
        await expect(simulatedCheck).toBeVisible({ timeout: 45_000 });
        await expect(page.getByRole('heading', { name: 'Neon', level: 1 })).toBeVisible();
        await simulatedCheck.click();
        await expect(page.getByText('Installed on card', { exact: true })
          .or(page.getByRole('button', { name: 'On the card · Installed project' })).first()).toBeVisible({ timeout: 45_000 });
        expect(configs()).toHaveLength(count);
        const wiring = writes(fresh).slice(start).filter((r: any) => r.path.startsWith('/api/wiring/'));
        expect(wiring.map((r: any) => r.path)).toEqual(['/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/confirm']);
        expect(wiring.map((r: any) => r.exact)).toEqual([fromBoot, fromBoot, fresh.state.bootId]
          .map(bootId => ({ cardId: MANDALA_CARD, bootId })));
        expect(wiring[1].body.activationId).toBeTruthy();
        expect(wiring[2].body.activationId).toBe(wiring[1].body.activationId);
        expect([fresh.state.projectId, fresh.state.projectName]).toEqual([project.id, project.name]);
        expect(changes(card)).toEqual([]);
        await expect(tab(MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
        await expect(tab(MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
        await expect(tab(MANDALA_CARD)).toContainText(project.name);
        await expect(tab(TREE_CARD)).toContainText('Tree');
        await expect.poll(() => fresh.state.projectStore?.projectId, { timeout: 25_000 }).toBe(project.id);
        const copy = JSON.parse(fresh.state.projectStore!.text);
        expect(copy.project.backup.kind).toBe('layout-only');
        expect(copy.project.name).toBe(project.name);
        expect(copy.project.layout.strips.map((s: any) => s.pixelCount)).toEqual(project.layout.strips.map(s => s.pixelCount));
        await page.screenshot({ path: info.outputPath(`swap-${project.name}.png`) });
        await expect.soft(page.getByTestId('card-holds')).toHaveCount(0, { timeout: 3000 });
      };
      await tab(TREE_CARD).locator('.ct-main').click();
      await expect(tab(TREE_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
      await tab(MANDALA_CARD).getByTestId('card-tab-menu').click();
      await page.getByTestId('card-menu-put').click();
      await put(tree, mandala, 2);
      await tab(MANDALA_CARD).locator('.ct-main').click();
      await page.getByTestId('card-menu-choose').click();
      await page.getByTestId('piece-picker').getByRole('button', { name: /Mandala/ }).click();
      await put(mandala, tree, 3);
      const restored = configs().at(-1).body.candidate;
      expect(restored.startupPatternId).toBeTruthy();
      expect(restored.looks.some((look: any) => look.id === restored.startupPatternId)).toBe(true);
      await reopenAfterPowerCycle();
      expect(fresh.state.currentId).toBe(restored.startupPatternId);
      for (const [id, name] of [[TREE_CARD, 'Tree'], [MANDALA_CARD, 'Mandala']]) {
        await expect(tab(id)).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
        await expect(tab(id)).toContainText(name);
      }
      await expect(tab(MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
      expect(library.projects.get('c-tree')?.document.name).toBe('Tree');
      expect(library.projects.get('c-mandala')?.document.name).toBe('Mandala');
    }
    await page.getByRole('button', { name: 'Patterns', exact: true }).first().click({ timeout: 8_000 });
    await page.getByTestId('pattern-tile-plasma').click({ timeout: 10_000 });
    await fresh.waitForPlaying('plasma', 8_000);
    expect(writes(fresh).filter((r: any) => r.path === '/api/control' && r.body?.patternId).map((r: any) => r.body.patternId)).toEqual(['plasma']);
    expect(writes(fresh).filter((entry: any) => entry.path === '/api/config')).toHaveLength(1);
    expect(writes(fresh).filter((entry: any) => entry.path === '/api/wiring/candidate')).toHaveLength(full ? 2 : 0);
    expect(changes(card)).toEqual([]);
    expect(await page.evaluate(() => (window as any).__cable)).toEqual({ sent: [], writes: [], inspections: 0, exit: [] });
    if (linkedRestore) {
      // The group needs to find Spirit independent of the editor's active
      // connection. The same named looks have different ids on each card.
      await tab(TREE_CARD).locator('.ct-main').click();
      await expect(tab(TREE_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
      await page.getByTestId('topbar-brand').click();
      const projects = page.getByRole('dialog', { name: 'Projects' });
      await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
      await projects.getByRole('button', { name: 'All together' }).click();
      const group = page.getByTestId('place-panel');
      await expect(group.getByTestId('place-finding')).toContainText(/of 2 found/, { timeout: 20_000 });
      await page.screenshot({ path: info.outputPath('group-after-usb.png') });
      await expect(group.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 1_500 });
      const look = (label: string) => group.getByTestId('wall-looks').getByRole('button', { name: label, exact: true });
      const target = (name: string) => group.getByTestId('place-chooser').getByRole('radio', { name, exact: true }).click();
      const controls = (c: typeof card) => writes(c).filter((r: any) => r.path === '/api/control' && r.body?.patternId)
        .map((r: any) => r.body.patternId);
      const installedId = (label: string) => fresh.state.patterns.find(p => p.label === label)?.id;
      expect(installedId('Fire')).toBeTruthy();
      expect(installedId('Fire')).not.toBe('fire');
      await target('All');
      await look('Fire').click({ timeout: 6_000 });
      await expect(group.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
      expect([card.state.currentId, fresh.state.currentId]).toEqual(['fire', installedId('Fire')]);
      await page.screenshot({ path: info.outputPath('both-after-usb.png') });
      await target('2, Right, Mandala');
      await look('Aurora').click({ timeout: 6_000 });
      await expect(group.getByTestId('place-sentence')).toContainText('Changed on Mandala.');
      await target('1, Left, Tree');
      await look('Plasma').click({ timeout: 6_000 });
      await expect(group.getByTestId('place-sentence')).toContainText('Changed on Tree.');
      await group.getByRole('button', { name: 'Close', exact: true }).click();
      await projects.getByRole('button', { name: 'Close Projects' }).click();
      await page.waitForTimeout(2_500);
      expect(controls(card)).toEqual(['fire', 'plasma']);
      expect(controls(fresh)).toEqual(['plasma', installedId('Fire'), installedId('Aurora')]);
      expect([card.state.currentId, fresh.state.currentId]).toEqual(['plasma', installedId('Aurora')]);
      expect([card.state.projectId, fresh.state.projectId]).toEqual([tree.id, mandala.id]);
      expect(library.projects.get('c-mandala')?.document.name).toBe('Mandala');
      expect(changes(card).filter((r: any) => r.path === '/api/config')).toHaveLength(0);
      expect(changes(fresh).filter((r: any) => r.path === '/api/config')).toHaveLength(1);
      expect(changes(fresh).filter((r: any) => r.path === '/api/wiring/candidate')).toHaveLength(full ? 2 : 0);
      expect(await page.evaluate(() => (window as any).__cable)).toEqual({ sent: [], writes: [], inspections: 0, exit: [] });
      await page.screenshot({ path: info.outputPath('separate-after-usb.png') });
      if (full) {
        // Reopen after independent playback. More → Look on all is Studio's
        // in-step command, distinct from the default left-to-right wall.
        await page.getByTestId('topbar-brand').click();
        await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
        await projects.getByRole('button', { name: 'All together' }).click();
        await expect(group.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 20_000 });
        await target('All');
        await group.getByTestId('place-more').locator('summary').click();
        const both = [card, fresh];
        const before = both.map(c => changes(c).length);
        await group.getByTestId('place-look-all').selectOption('Fire');
        await expect(group.getByTestId('place-sentence')).toContainText('Changed on 2 of 2. 2 pieces are in step.', { timeout: 15_000 });
        const until = Date.now() + quietMs;
        do {
          await expect(group.getByTestId('place-playing')).toHaveText('Playing Fire on every piece');
          expect(controls(card)).toEqual(['fire', 'plasma', 'fire']);
          expect(controls(fresh)).toEqual(['plasma', installedId('Fire'), installedId('Aurora'), installedId('Fire')]);
          expect(both.map(c => c.state.currentId)).toEqual(['fire', installedId('Fire')]);
          expect(both.map(c => c.state.projectId)).toEqual([tree.id, mandala.id]);
          both.forEach((c, index) => {
            const last = changes(c).slice(before[index])
              .filter((r: any) => !guarded || r.path !== '/api/controller');
            expect(last.map((r: any) => r.path)).toEqual(['/api/control', '/api/control']);
            expect(last.map((r: any) => r.exact)).toEqual(Array(2).fill({ cardId: c.state.cardId, bootId: c.state.bootId }));
            expect(last[1].body).toEqual({ clockMs: 600_000 });
            expect((c.state as any).sharedClockMs).toBe(600_000);
          });
          if (Date.now() >= until) break;
          await page.waitForTimeout(Math.min(2500, until - Date.now()));
        } while (true);
        expect(await page.evaluate(() => (window as any).__cable)).toEqual({ sent: [], writes: [], inspections: 0, exit: [] });
        if (guarded) {
          // The page being closed can attempt to relinquish its old controller
          // once, after our deliberate reboot. Correct behavior is 409, no
          // effect on the next boot and no repeats. All other refusals fail.
          const expected = new Set();
          for (const { cardId, oldBoot, newBoot, visit } of spirit.retiredReleases) {
            expect(cardId).toBe(MANDALA_CARD);
            expect(retiredBoots.get(oldBoot)).toBe(newBoot);
            retiredBoots.delete(oldBoot);
            expect(visit).toMatchObject({ generation: 0, status: 409, reason: 'binding-changed', action: 'release' });
            expected.add(visit);
          }
          for (const [i, guard] of [sky, spirit].entries()) {
            expect(guard.visits.filter(v => (v.status >= 400 && !expected.has(v)) || v.action === 'take')).toEqual([]);
            expect(guard.visits.some(v => v.action === 'claim' && v.status === 200)).toBe(true);
            expect(guard.status(both[i].state)).toMatchObject({ active: true, busy: false });
            const playing = guard.visits.filter(v => v.path === '/api/control').at(-1);
            expect(playing).toMatchObject({ status: 200, generation: guard.status(both[i].state).generation });
          }
        }
        await page.screenshot({ path: info.outputPath('together-final.png') });
      }
    }
  }
});

test('the connected card on the cable is refused before anything restarts or is erased', async ({ page, baseURL }, info) => {
  await erasableCable(page, { cardId: TREE_CARD });
  const { card } = await studio(page, baseURL!, {
    ...connectedTree, beforeOpen: async current => { current.state.bootId = 'boot-old'; },
  });
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  await expect(page.getByRole('alert').filter({ hasText: 'the one you are connected to. Nothing was erased.' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('connected-usb-identity')).toContainText(TREE_CARD);
  await page.screenshot({ path: info.outputPath('connected-usb-identity.png') });
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable)).toMatchObject({ inspections: 0, writes: [] });
  expect(changes(card)).toEqual([]);
});

test('a stale USB boot is still protected but never claims a fresh cable match', async ({ page, baseURL }) => {
  await erasableCable(page, { cardId: TREE_CARD });
  const { card } = await studio(page, baseURL!, connectedTree);
  expect(card.state.bootId).not.toBe('boot-old');
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  const alert = page.getByRole('alert').filter({ hasText: 'Nothing was erased.' });
  await expect(alert).toContainText('Check the USB port again.', { timeout: 15_000 });
  await expect(page.getByTestId('connected-usb-identity')).toHaveCount(0);
  await expect(alert.getByRole('button', { name: 'Card settings' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable)).toMatchObject({ inspections: 0, writes: [] });
  expect(changes(card)).toEqual([]);
});

test('one press of Open installer after the same USB card warning reaches the installer without a reset', async ({ page, baseURL }, info) => {
  const id = 'lw-012345670099';
  await erasableCable(page, { cardId: id });
  const { firmwareVersion, buildId, buildNumber } = signedRelease;
  const { card } = await studio(page, baseURL!, {
    ...connectedTree, paired: id, cardId: id, release: { firmwareVersion, buildId, buildNumber },
    beforeOpen: async current => { current.state.bootId = 'boot-old'; },
  });
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  await expect(page.getByRole('alert').filter({ hasText: 'the one you are connected to. Nothing was erased.' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Back to Card', exact: true }).first().click();
  const flash = page.getByRole('button', { name: 'Flash card and start fresh', exact: true });
  const settings = page.getByRole('button', { name: 'Card settings', exact: true });
  await expect(flash.or(settings).first()).toBeVisible();
  if (await settings.isVisible() && !await flash.isVisible()) await settings.click();
  await flash.click();
  const dialog = page.getByRole('dialog', { name: 'Flash card and start fresh' });
  await expect(dialog).toContainText(id);
  await dialog.getByRole('button', { name: 'Open installer' }).click();
  await expect(page).toHaveURL(/section=install/);
  await expect(page.getByText('Need another way?', { exact: true })).toBeVisible({ timeout: 12_000 });
  await page.screenshot({ path: info.outputPath('same-board-installer.png') });
  expect(await page.evaluate(() => (window as any).__cable)).toMatchObject({ inspections: 0, writes: [] });
  expect(changes(card)).toEqual([]);
});

for (const [outcome, title] of [
  ['normal', 'the selected Spirit can be reformatted and choose the saved Mandala on the new boot without diverging from its tab'],
  ['lost', 'after a missed USB confirmation the same blank Spirit can restore Mandala on Wi-Fi without another erase'],
  ['close', 'after a failed USB release the same blank Spirit can restore Mandala on Wi-Fi without another erase'],
] as const) test(title, async ({ page, baseURL }, info) => {
  const missedConfirmation = outcome !== 'normal';
  const refusedRelease = outcome === 'close';
  test.setTimeout(210_000);
  const address = '192.168.18.22';
  const { firmwareVersion, buildId, buildNumber } = signedRelease;
  let next!: Awaited<ReturnType<typeof erasableCable>>;
  const { card, library } = await studio(page, baseURL!, {
    paired: MANDALA_CARD, pairedAddress: address, host: address, cardId: MANDALA_CARD,
    priorPiece: mandala, release: { firmwareVersion, buildId, buildNumber },
    beforeOpen: async previous => {
      previous.state.stationIp = address;
      next = await erasableCable(page, { previous, missedConfirmation, refusedRelease, reportedProject: { projectId: mandala.id, projectName: mandala.name } });
    },
  });
  const chip = page.locator('.ct-tab[data-card="' + MANDALA_CARD + '"]');
  await expect(chip).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
  await expect(chip).toContainText('Mandala');
  const flash = page.getByRole('button', { name: 'Flash card and start fresh', exact: true });
  const settings = page.getByRole('button', { name: 'Card settings', exact: true });
  await expect(flash.or(settings).first()).toBeVisible();
  if (await settings.isVisible() && !await flash.isVisible()) await settings.click();
  await flash.click();
  const dialog = page.getByRole('dialog', { name: 'Flash card and start fresh' });
  await expect(dialog).toContainText(MANDALA_CARD);
  await dialog.getByRole('button', { name: 'Open installer' }).click();
  await page.getByText('Need another way?', { exact: true }).click({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Factory reset and reinstall', exact: true }).click();
  await page.getByRole('button', { name: 'Find connected card', exact: true }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(MANDALA_CARD);
  const consent = page.getByRole('checkbox', { name: /I understand this will erase/ });
  const erase = page.getByRole('button', { name: 'Erase card and install Lightweaver' });
  await expect(consent).not.toBeChecked();
  await expect(erase).toBeDisabled();
  if (!missedConfirmation) {
    await page.getByTestId('usb-wifi-ssid').fill('Art Studio');
    await page.getByTestId('usb-wifi-password').fill('practice-only');
  }
  await consent.check();
  await expect(erase).toBeEnabled();
  await erase.click();
  if (missedConfirmation) {
    if (refusedRelease) {
      const warning = page.getByRole('alert').filter({ hasText: 'USB release could not be confirmed' }).first();
      await expect(warning).toContainText('The firmware write finished.', { timeout: 55_000 });
      await expect(warning).toContainText('Do not erase it again.');
      await expect(warning).not.toContainText('USB was released.');
    } else {
      await expect(page.getByText(/The firmware write finished. Studio lost USB/).first()).toBeVisible({ timeout: 55_000 });
    }
    expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([{ eraseAll: true }]);
    // One S3 reset sequence and exactly one port release, even if the
    // first USB hello never reaches the newly installed firmware.
    expect(await page.evaluate(() => (window as any).__cable.exit))
      .toEqual(['watchdog', 'watchdog', 'watchdog', 'watchdog', 'release']);
    expect(await page.evaluate(() => (window as any).__cable.sent.some((m: any) => m.command === 'provision'))).toBe(false);
    await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    // The card has joined separately. The old host and the USB cable stay gone.
    await next.install(page, ['192.168.18.203']);
    const task = page.getByTestId('setup-active-task');
    await expect(task).toContainText('The software write finished.', { timeout: 30_000 });
    if (refusedRelease) await expect(task).not.toContainText('USB was released.');
    await expect(task.getByRole('button', { name: 'Resume USB setup' })).toBeVisible();
    await expect(task.getByRole('button', { name: 'Install or update firmware' })).toHaveCount(0);
    await task.getByRole('button', { name: 'Find my card' }).click();
  }
  const ready = missedConfirmation ? page.getByTestId('found-card')
    : page.getByTestId('new-card-ready').getByTestId('found-card');
  await expect(ready.getByRole('button', { name: 'Choose another piece' })).toBeVisible({ timeout: 55_000 });
  await page.screenshot({ path: info.outputPath('reformatted-choice.png') });
  await expect(chip).toHaveCount(1);
  if (!missedConfirmation) {
    await expect(chip.locator('.ct-main')).toHaveAttribute('title', /Nothing is on it yet/);
    await expect.soft(page.getByTestId('project-on-card')).toHaveText('for Neon', { timeout: 2000 });
  }
  expect(changes(card)).toEqual([]);
  expect(changes(next)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual(missedConfirmation ? [] : [{ eraseAll: true }]);
  expect(await page.evaluate(() => (window as any).__cable.sent.filter((m: any) => m.command === 'provision').length)).toBe(missedConfirmation ? 0 : 1);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('practice-only');
  await ready.getByRole('button', { name: 'Choose another piece' }).click();
  await ready.getByTestId('piece-picker').getByRole('button', { name: /Mandala/ }).click();
  await ready.getByRole('button', { name: 'Put Mandala on this card' }).click();
  const save = page.getByTestId('blank-card-save');
  await expect(save).toBeEnabled({ timeout: 30_000 });
  expect(changes(next)).toEqual([]);
  await save.click();
  const check = page.getByRole('dialog', { name: 'Check the lights' });
  await check.getByRole('button', { name: 'Return to Card' }).click({ timeout: 40_000 });
  await expect.poll(() => next.state.projectStore?.projectId, { timeout: 20_000 }).toBe(mandala.id);
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText('Mandala');
  await expect(chip).toHaveAttribute('data-dot', 'on');
  await expect(page.getByText(/USB connection is in use|cable did not answer/i)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('reformatted-restored.png') });
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
  expect(changes(card)).toEqual([]);
  expect(writes(next).filter((r: any) => r.path === '/api/config').map((r: any) => r.exact))
    .toEqual([{ cardId: MANDALA_CARD, bootId: 'boot-reinstalled' }]);
  expect(library.projects.get('c-mandala')?.document.id).toBe(mandala.id);
  expect(library.projects.get('c-tree')?.document.id).toBe(tree.id);
  if (missedConfirmation) {
    // Only the restored card is reachable. The other account entry
    // remains available, with its own identity and no live actions.
    const other = await inspectAwayCard(page, TREE_CARD, 'Oxygen');
    await other.click();
    await expect(page.getByTestId('card-summary-id')).toHaveText(TREE_CARD);
    await expect(page.getByTestId('card-summary').getByRole('button', { name: /^Update/ })).toHaveCount(0);
    await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
    expect(await page.evaluate(() => (window as any).__cable.writes)).toEqual([]);
    expect(await page.evaluate(() => (window as any).__cable.sent)).toEqual([]);
  }
});

test('a card on the cable that says nothing is named as such, never as no card', async ({ page, baseURL }) => {
  await cable(page, { silent: true });
  await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await expect(page.getByTestId('find-card-where')).toContainText('The card on the USB cable did not answer.', { timeout: 20_000 });
  await expect(page.locator('.find-card').getByTestId('set-up-new-card')).toBeVisible();
  await expect(page.locator('.find-card')).toContainText(/socket marked COM/i, { timeout: 1500 });
  await shot(page, 'usb-silent');
});

for (const reason of ['in use', 'denied', 'opening'] as const) test('the automatic USB check distinguishes a port that never opened from a silent board: ' + reason, async ({ page, baseURL }) => {
  await cable(page);
  await studio(page, baseURL!);
  await expect(page.getByTestId('setup-connect-card')).toBeVisible({ timeout: 25_000 });
  await page.evaluate(reason => {
    const cable = (window as any).__cable;
    if (reason === 'in use') localStorage.setItem('test_cable_held', '1');
    else if (reason === 'denied') cable.denied = true;
    else cable.pendingOpen = true;
    cable.sent.length = 0;
  }, reason);
  await page.getByTestId('setup-connect-card').click();
  const panel = page.locator('.find-card');
  const where = page.getByTestId('find-card-where');
  const description = reason === 'denied' ? /permission|allow.*USB/i
    : reason === 'opening' ? /still opening|did not open|open.*time|taking too long|could not open/i
      : /could not open|using.*cable|in use|USB.*busy/i;
  await expect.soft(panel).toContainText(description, { timeout: 9500 });
  await shot(page, 'usb-unopened-' + reason.replace(' ', '-'));
  await expect.soft(where).not.toContainText(/did not answer|same card.*USB/i, { timeout: 900 });
  await expect.soft(panel).not.toContainText('socket marked COM', { timeout: 900 });
  expect(await page.evaluate(() => (window as any).__cable.sent.length)).toBe(0);
  expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(0);
  await page.evaluate(() => {
    const cable = (window as any).__cable;
    localStorage.removeItem('test_cable_held');
    cable.denied = false;
    cable.pendingOpen = false;
    cable.finishOpen?.();
  });
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName(/Found Mandala/, { timeout: 12_000 });
  await expect(page.getByTestId('find-usb-note')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.sent.every((s: any) => s.command === 'hello'))).toBe(true);
});

test('a manual USB open that stalls never tells the worker the card went silent', async ({ page, baseURL }) => {
  await cable(page, { granted: false });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('playback-find-another').click({ timeout: 25_000 });
  await page.evaluate(() => { (window as any).__cable.pendingOpen = true; });
  const inspect = page.getByTestId('find-usb-card');
  await inspect.click();
  const panel = page.getByTestId('find-another-card');
  await expect.soft(panel).toContainText(/still opening|did not open|open.*time|taking too long|could not open/i, { timeout: 14_000 });
  await shot(page, 'usb-unopened-manual');
  await expect.soft(panel).not.toContainText(/did not answer|socket marked COM/i, { timeout: 900 });
  await expect.soft(panel.getByTestId('set-up-new-card')).toHaveCount(0, { timeout: 900 });
  expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(1);
  expect(await page.evaluate(() => (window as any).__cable.sent)).toEqual([]);
  await page.evaluate(() => {
    const cable = (window as any).__cable;
    cable.pendingOpen = false;
    cable.finishOpen();
  });
  await inspect.click();
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName(/Found Mandala/, { timeout: 15_000 });
  await expect(page.getByTestId('find-usb-note')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(2);
  expect(await page.evaluate(() => (window as any).__cable.sent.map((command: any) => command.command))).toEqual(['hello']);
  expect(changes(card)).toEqual([]);
});

test('a cable this page left open is let go by itself, and the card is read', async ({ page, baseURL }) => {
  await cable(page, { granted: false, held: 'left-open' });
  await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName(/Found Mandala/, { timeout: 15_000 });
  await expect(page.getByTestId('find-usb-note')).toHaveCount(0);
});

test('a cable this page cannot let go of offers a reload, and another program is named as one', async ({ page, baseURL }) => {
  await cable(page, { granted: false, held: 'stuck' });
  await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('find-usb-note')).toContainText('This page still holds the cable', { timeout: 15_000 });
  await expect(page.getByTestId('find-usb-reload')).toBeVisible();
  await shot(page, 'usb-stuck');
  await cable(page, { granted: false, held: 'other-program' });
  await page.getByTestId('find-usb-reload').click();
  await page.getByTestId('setup-connect-card').click({ timeout: 30_000 });
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('find-usb-note')).toContainText('Another program may be using it', { timeout: 15_000 });
  await expect(page.getByTestId('find-usb-reload')).toHaveCount(0);
  await expect(page.locator('.find-card').getByTestId('set-up-new-card')).toHaveCount(0);
});

test('a second Studio window that left the cable open gives it to this one', async ({ page, baseURL, context }) => {
  await cable(page, { granted: false });
  await studio(page, baseURL!);
  await page.evaluate(() => localStorage.setItem('test_cable_held', '1'));
  const other = await context.newPage();
  await cable(other, { held: 'left-open' });
  await studio(other, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await page.getByTestId('find-usb-card').click();
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName(/Found Mandala/, { timeout: 25_000 });
});

for (const held of ['left-open', 'stuck'] as const) {
  test('a slow Studio window answers about its cable before another program is blamed: ' + held, async ({ page, baseURL, context }) => {
    await cable(page, { granted: false });
    const { card } = await studio(page, baseURL!);
    await page.evaluate(() => localStorage.setItem('test_cable_held', '1'));
    const other = await context.newPage();
    await cable(other, { held });
    const peer = await studio(other, baseURL!);
    await page.getByTestId('setup-connect-card').click();
    // A live peer heard the question, but Chrome's port list takes longer
    // than the window in which a silent peer is normally ruled out.
    await other.evaluate(() => {
      const serial = (navigator as any).serial;
      const original = serial.getPorts.bind(serial);
      (window as any).__delayedLists = 0;
      serial.getPorts = async () => {
        (window as any).__delayedLists += 1;
        await new Promise(resolve => setTimeout(resolve, 600));
        return original();
      };
    });
    await page.getByTestId('find-usb-card').click();
    const cardRow = page.getByTestId('usb-card');
    const note = page.getByTestId('find-usb-note');
    await expect(cardRow.or(note.filter({ hasText: /another program|another Studio window/i })).first())
      .toBeVisible({ timeout: 25_000 });
    expect(await other.evaluate(() => (window as any).__delayedLists)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).__cable.chooser)).toBe(1);
    if (held === 'left-open') {
      await expect(cardRow).toHaveAccessibleName(/Found Mandala/);
      await expect(note).toHaveCount(0);
      expect(await page.evaluate(() => (window as any).__cable.sent.map((r: any) => r.command))).toEqual(['hello']);
    } else {
      await expect(note).toContainText(/another Studio window/i);
      await expect(note).not.toContainText(/another program|unplug|close that window/i);
      await expect(cardRow).toHaveCount(0);
      expect(await page.evaluate(() => (window as any).__cable.sent)).toEqual([]);
      expect(await other.evaluate(() => localStorage.getItem('test_cable_held'))).toBe('1');
    }
    expect(changes(card)).toEqual([]);
    expect(changes(peer.card)).toEqual([]);
  });
}
