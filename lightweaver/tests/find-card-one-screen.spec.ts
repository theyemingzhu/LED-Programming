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

// A card that is plugged in and not on the Wi-Fi. It answers over the cable
// only, and takes a network name and password there.
async function cable(page: Page, { granted = true, old = false, silent = false, held = '' }: { granted?: boolean; old?: boolean; silent?: boolean; held?: '' | 'left-open' | 'stuck' | 'other-program' } = {}) {
  const spec = { ...cardState('installed-different'), projectId: mandala.id, projectName: 'Mandala', exactWrites: true, ownerNoTouch: true } as any;
  const { card } = createPracticeCard(spec, { timing: 'real', cardId: MANDALA_CARD, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
  await page.addInitScript(({ spec, cardId, granted, old, silent, held, project }) => {
    const log = (window as any).__cable = { chooser: 0, sent: [] as any[] };
    let sink: ReadableStreamDefaultController<Uint8Array>;
    let joined = false;
    let attempt = '';
    const port: any = {
      connected: true, readable: null, writable: null,
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async () => {
        // One cable, one user, in every window of this browser.
        if (held === 'other-program' || localStorage.getItem('test_cable_held')) throw new DOMException('Failed to open serial port.', 'NetworkError');
        let partial = '';
        port.readable = new ReadableStream({ start(controller) { sink = controller; } });
        port.writable = new WritableStream({ write(bytes) {
          partial += new TextDecoder().decode(bytes);
          if (!partial.includes('\n')) return;
          const request = JSON.parse(partial);
          partial = '';
          log.sent.push(request);
          if (silent) return;
          const { command, id } = request;
          if (command === 'provision') { joined = true; attempt = id; (window as any).__cardJoined?.(); }
          const wifi = command === 'provision' ? { transition: 'joining', transitionPending: true, handoffGeneration: 3 } : joined ? { transition: 'station', transitionPending: false, stationIp: '192.168.18.201', handoffGeneration: 3 } : { transition: 'ap', apActive: true };
          sink.enqueue(new TextEncoder().encode(JSON.stringify({
            protocol: request.protocol, version: 1, id, command, ok: true, cardId, bootId: 'boot-cable',
            buildId: spec.buildId, buildNumber: spec.buildNumber, firmwareVersion: spec.firmwareVersion,
            usbWifiProvisioning: true, ...(old ? {} : { usbWifiChange: true }), hasProject: true, ...project, wifi,
            ...(attempt ? { attemptId: attempt } : {}),
            ...(command === 'scan' ? { scanning: false, networks: [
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
      requestPort: async () => { log.chooser += 1; return port; },
    } });
  }, { spec, cardId: MANDALA_CARD, granted, old, silent, held, project: { projectId: mandala.id, projectName: 'Mandala' } });
  return card;
}

test('with one card connected, the next one on the cable is still one press away', async ({ page, baseURL }) => {
  const usb = await cable(page);
  await page.exposeFunction('__cardJoined', () => usb.install(page, ['192.168.18.201']));
  await studio(page, baseURL!, { paired: TREE_CARD, pairedAddress: '192.168.18.70', signedIn: true });
  await page.getByTestId('playback-find-another').click({ timeout: 30_000 });
  await expect(page.getByTestId('find-card-where')).toHaveText('1 card on Wi-Fi. 1 card on a USB cable.', { timeout: 10_000 });
  await expect(page.getByTestId('usb-card')).toHaveAccessibleName('Found Mandala on the USB cable', { timeout: 10_000 });
  await expect(page.getByTestId('found-card')).toHaveCount(0);
  await shot(page, 'usb-while-connected');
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

// The same cable, on a card that can be erased. Only the chip's loader is
// stood in for; the signed release is fetched and checked as it is live.
async function erasableCable(page: Page, request: any, { cardId = MANDALA_CARD }: { cardId?: string } = {}) {
  const release = await (await request.get('/firmware/release-manifest.json')).json();
  const { firmwareVersion, buildId, buildNumber } = release;
  const spec = { ...cardState('factory-blank'), exactWrites: true, ownerNoTouch: true, firmwareVersion, buildId, buildNumber } as any;
  const { card } = createPracticeCard(spec, { timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
  await page.exposeFunction('__cardJoined', () => card.install(page, ['192.168.18.201']));
  await page.addInitScript(({ cardId, release }) => {
    const log = (window as any).__cable = { sent: [] as any[], writes: [] as any[], inspections: 0 };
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
          if (command === 'provision') { attempt = id; await (window as any).__cardJoined(); }
          const wifi = command === 'provision' ? { transition: 'joining', transitionPending: true, handoffGeneration: 1 }
            : attempt ? { transition: 'station', transitionPending: false, stationIp: '192.168.18.201', handoffGeneration: 1 } : { transition: 'setup-ap', apActive: true };
          sink.enqueue(new TextEncoder().encode(JSON.stringify({
            protocol: request.protocol, version: 1, id, command, ok: true, cardId, bootId: erased ? 'boot-fresh' : 'boot-old',
            buildId: release.buildId, buildNumber: release.buildNumber, firmwareVersion: release.firmwareVersion,
            usbWifiProvisioning: true, usbWifiChange: true, hasProject: !erased, freshInstallEligible: erased, wifi,
            ...(attempt ? { attemptId: attempt } : {}),
          }) + '\n'));
        } });
      },
      close: async () => { port.readable = port.writable = null; },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      addEventListener() {}, removeEventListener() {}, getPorts: async () => [port], requestPort: async () => port,
    } });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
      log.inspections += 1;
      return {
        connection: {
          loader: {
            writeFlash: async (options: any) => { log.writes.push({ eraseAll: options.eraseAll }); erased = true; options.reportProgress(0, 1, 1); },
            after: async () => {},
          },
          transport: { device: port, disconnect: async () => true },
        },
        hardware: { cardId, chipName: 'ESP32-S3', chipDescription: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
      };
    };
  }, { cardId, release });
  return card;
}

// Connecting asks a card for its short-lived permission. That changes nothing on it.
const changes = (card: any) => writes(card).filter((entry: any) => !['/api/owner/capability', '/api/wifi/handoff-ack'].includes(entry.path));
const connectedTree = { paired: TREE_CARD, pairedAddress: '192.168.18.70' };

for (const end of ['a new piece', 'a saved piece'] as const) test(`with the tree connected, a new card on USB is erased and gets ${end}, and the tree is not touched`, async ({ page, baseURL, request }) => {
  const fresh = await erasableCable(page, request);
  const { card } = await studio(page, baseURL!, connectedTree);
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

  if (end === 'a new piece') {
    await ready.getByRole('button', { name: 'Create a new piece' }).click();
    await expect(page).toHaveURL(/screen=layout/, { timeout: 30_000 });
    expect(writes(fresh).filter((entry: any) => entry.path === '/api/config')).toEqual([]);
  } else {
    await ready.getByRole('button', { name: 'Put Mandala back' }).click();
    // A blank card has its lights counted first, so the save waits for that.
    await expect(page.getByRole('heading', { name: 'Find and verify the lights' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('region', { name: 'Current project and lights' })).toContainText('Mandala');
    expect(changes(fresh)).toEqual([]);
  }
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(MANDALA_CARD);
  await shot(page, `new-card-4-${end.replaceAll(' ', '-')}`);
  expect(changes(card)).toEqual([]);
});

test('the connected card on the cable is refused before anything restarts or is erased', async ({ page, baseURL, request }) => {
  await erasableCable(page, request, { cardId: TREE_CARD });
  const { card } = await studio(page, baseURL!, connectedTree);
  await page.getByTestId('set-up-new-card').first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Find the card on USB' }).click({ timeout: 30_000 });
  await expect(page.getByRole('alert').filter({ hasText: 'the one you are connected to. Nothing was erased.' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Erase card and install Lightweaver' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cable)).toMatchObject({ inspections: 0, writes: [] });
  expect(changes(card)).toEqual([]);
});

test('a card on the cable that says nothing is named as such, never as no card', async ({ page, baseURL }) => {
  await cable(page, { silent: true });
  await studio(page, baseURL!);
  await page.getByTestId('setup-connect-card').click();
  await expect(page.getByTestId('find-card-where')).toContainText('The card on the USB cable did not answer.', { timeout: 20_000 });
  await expect(page.locator('.find-card').getByTestId('set-up-new-card')).toBeVisible();
  await shot(page, 'usb-silent');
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
