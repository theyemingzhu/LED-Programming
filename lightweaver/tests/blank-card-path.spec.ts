// From a blank card to two saved pieces playing together: pick the piece, press
// once, type the Wi-Fi once, and Studio does the rest. The USB board and its
// chooser are faked; the signed release check, the practice cards, the library
// and every Studio step are real. Contract: docs/blank-card-path.md.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { LibraryFixture, portable } from './harness/libraryFixture';
import { installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { normalizeOwnerSet } from '../src/lib/ownerSetShape.js';
import { testBaseURL } from './testPort.mjs';

test.describe.configure({ timeout: 180000 });

const SSID = 'Art Studio';
const PASSWORD = 'Only-this-page-4471';
const BOARDS = [
  { cardId: 'lw-0123456789b1', host: '192.168.18.71', bootId: 'boot-board-1' },
  { cardId: 'lw-0123456789b2', host: '192.168.18.72', bootId: 'boot-board-2' },
];
const shot = (page: Page, name: string) => (process.env.LW_SHOTS
  ? page.screenshot({ path: `${process.env.LW_SHOTS}/${name}.png` }) : Promise.resolve());

// Close the page's own requests first. unrouteAll({ behavior: 'wait' }) hands every
// request still in flight back to the network as soon as the FIRST handler ends,
// so a second card reply then failed with "Route is already handled".
test.afterEach(async ({ page }) => {
  await page.goto('about:blank');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // The private-address fallback belongs to the context. Retire it only
  // after the blank page has replaced Studio and the page routes have gone.
  // An in-flight abort can otherwise race a closed request at teardown.
  await page.context().unrouteAll({ behavior: 'ignoreErrors' });
});

// Points around rings, so the pictures in the picker look like pieces.
function piece(name: string, rings: number) {
  const project: any = portable(name);
  // Saved work, not the untouched starter a new project opens with.
  project.layout.starterPending = false;
  const strips = project.layout.strips.slice(0, 2);
  strips.forEach((strip: any, index: number) => {
    const count = strip.pixels.length;
    strip.pixels = strip.pixels.map((pixel: any, at: number) => {
      const turn = (at / count) * Math.PI * 2 * rings;
      const radius = 60 + index * 90 + (rings > 1 ? (at / count) * 80 : 0);
      return { ...pixel, x: 250 + Math.cos(turn) * radius, y: 250 + Math.sin(turn) * radius };
    });
  });
  return project;
}

async function open(page: Page, request: any, { erased = true, reach = true } = {}) {
  const release = await (await request.get('/firmware/release-manifest.json')).json();
  const library = new LibraryFixture('owner');
  const tree = library.seed('Tree', { revisions: [piece('Tree', 3)] });
  const mandala = library.seed('Mandala', { revisions: [piece('Mandala', 1)] });
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await installHttpsStudio(page, testBaseURL);
  await library.install(page);
  // No address but the two cards' own answers anything.
  await page.route(/http:\/\/(?:lightweaver\.local|192\.168\.)/, route => route.abort());
  const cards = BOARDS.map(board => {
    const { card } = createPracticeCard({
      ...cardState('factory-blank'), exactWrites: true, ownerNoTouch: true,
      firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber,
      stationIp: board.host, wifiHandoffGeneration: 1,
    } as any, { cardId: board.cardId });
    card.state.bootId = board.bootId;
    return card;
  });
  if (reach) for (const [index, card] of cards.entries()) await card.install(page, [BOARDS[index].host]);
  await page.addInitScript(({ boards, release, erased }) => {
    const usb: any = { board: 0, commands: [], flashes: [], joins: [], wrongPassword: false };
    (window as any).__board = usb;
    const joined = new Set<number>();
    let attempt = '';
    let controller: ReadableStreamDefaultController<Uint8Array>;
    let pending = '';
    const port: any = {
      readable: null, writable: null, close: async () => {},
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      open: async () => {
        port.readable = new ReadableStream({ start(value) { controller = value; } });
        port.writable = new WritableStream({ write(bytes) {
          pending += new TextDecoder().decode(bytes);
          while (pending.includes('\n')) {
            const at = pending.indexOf('\n');
            const line = pending.slice(0, at).trim();
            pending = pending.slice(at + 1);
            if (!line) continue;
            const message = JSON.parse(line);
            const board = boards[usb.board];
            usb.commands.push(message.command);
            if (message.command === 'provision') {
              attempt = message.id;
              usb.joins.push({ cardId: board.cardId, ssid: message.ssid });
              if (!usb.wrongPassword) joined.add(usb.board);
            }
            const on = joined.has(usb.board);
            controller.enqueue(new TextEncoder().encode(`${JSON.stringify({
              protocol: 'lightweaver-usb-wifi', version: 1, id: message.id, command: message.command, ok: true,
              cardId: board.cardId, bootId: board.bootId, firmwareVersion: release.firmwareVersion, buildId: release.buildId, buildNumber: release.buildNumber,
              usbWifiProvisioning: true, freshInstallEligible: !on, attemptId: attempt,
              wifi: { transition: on ? 'handoff-ready' : attempt && usb.wrongPassword ? 'failed' : 'setup-ap', transitionPending: true, stationIp: on ? board.host : '',
                handoffGeneration: on ? 1 : 0, joinFailed: Boolean(attempt && usb.wrongPassword), lastError: usb.wrongPassword ? 'authentication-failed' : '',
                failureReason: usb.wrongPassword ? 'authentication_failed' : '', driverReason: 0, apActive: true },
              ...(message.command === 'scan' ? { scanning: false, networks: [{ ssid: 'Art Studio', rssi: -42, secure: true }] } : {}),
            })}\n`));
          }
        } });
      },
    };
    // The person's "Allow" on Chrome's one question about devices on the network.
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor: any) => (String(descriptor?.name).startsWith('local-network')
      ? Promise.resolve(Object.assign(new EventTarget(), { state: 'granted' }) as any) : query(descriptor));
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { getPorts: async () => [port], requestPort: async () => port } });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
      const board = boards[usb.board];
      attempt = '';
      return {
        probeCurrentRuntime: true,
        connection: {
          loader: {
            readFlash: async (_at: number, size: number) => new Uint8Array(size).fill(erased ? 0xff : 0x12),
            writeFlash: async (options: any) => { usb.flashes.push({ cardId: board.cardId, eraseAll: options.eraseAll }); options.reportProgress(0, 1, 1); },
            after: async () => {},
          },
          transport: { device: port, disconnect: async () => true },
        },
        hardware: { cardId: board.cardId, chipName: 'ESP32-S3', chipDescription: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
      };
    };
  }, { boards: BOARDS, release, erased });
  return { library, cards, tree, mandala };
}

const start = async (page: Page, choice = '') => {
  await page.goto(`${STUDIO_ORIGIN}/#screen=flash&mode=install${choice}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('piece-picker')).toBeVisible({ timeout: 60000 });
};
const pick = async (page: Page, name: string) => {
  await page.getByTestId('piece-picker').getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
  await expect(page.getByTestId('piece-install')).toHaveText(`Install ${name} on this card`);
  await expect(page.getByTestId('piece-install')).toBeEnabled({ timeout: 30000 });
};
const writes = (card: any) => card.requests.filter((request: any) => request.path === '/api/config' && request.method === 'POST');
const everythingStored = (page: Page) => page.evaluate(async () => JSON.stringify([
  { ...localStorage }, { ...sessionStorage }, document.cookie, location.href,
  await Promise.all((await indexedDB.databases()).map(async ({ name }) => {
    const db: IDBDatabase = await new Promise((resolve, reject) => { const asked = indexedDB.open(name!); asked.onsuccess = () => resolve(asked.result); asked.onerror = () => reject(asked.error); });
    const rows = await Promise.all([...db.objectStoreNames].map(store => new Promise(resolve => {
      const all = db.transaction(store).objectStore(store).getAll(); all.onsuccess = () => resolve(all.result); all.onerror = () => resolve([]);
    })));
    db.close();
    return rows;
  })),
]));

test('two blank cards become two linked pieces: one press each, the Wi-Fi typed once', async ({ page, request }) => {
  const { library, cards, tree, mandala } = await open(page, request);
  const logs: string[] = [];
  page.on('console', message => logs.push(message.text()));
  await start(page);
  await pick(page, 'Tree');
  await shot(page, 'built-blank-1-pick');
  await page.getByTestId('piece-install').click();

  // An empty board asks for no erase tick. The Wi-Fi is the only thing typed.
  const steps = page.getByTestId('piece-progress');
  await expect(page.getByTestId('usb-wifi-setup')).toBeVisible({ timeout: 30000 });
  await expect(steps.locator('[data-step="software"]')).toHaveAttribute('data-state', 'done');
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'later');
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await expect(page.getByLabel('Use this for the next card too, until I close this page')).toBeChecked();
  await shot(page, 'built-blank-2-wifi');
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();

  await expect(steps.locator('[data-step="wifi"]')).toContainText(`Joined ${SSID}`);
  await expect(steps.locator('[data-step="wifi"]')).toHaveAttribute('data-state', 'done');
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', /now|done/);
  await shot(page, 'built-blank-3-progress');
  const lit = page.getByTestId('piece-lit');
  await expect(lit).toBeVisible({ timeout: 90000 });
  await expect(page.getByRole('heading', { name: 'Tree is playing. Do the lights look right?' })).toBeVisible();
  // The rest of Studio knows it too: the footer no longer calls the card empty.
  await expect(page.getByText('Needs project')).toHaveCount(0);
  await expect(page.getByText('Lights off')).toHaveCount(0);
  await shot(page, 'built-blank-4-lit');

  // One write, and the card holds exactly the picked project.
  expect(writes(cards[0])).toHaveLength(1);
  expect(cards[0].state.projectId).toBe(tree.document.id);
  expect(cards[0].requests.filter(item => item.path === '/api/wifi/handoff-ack')).toHaveLength(1);
  const first = [...library.artworks.values()][0];
  expect(first).toMatchObject({ name: 'Tree', projectId: tree.id, cardId: BOARDS[0].cardId, position: 0, cardAddress: BOARDS[0].host });
  expect(library.places.get(first.placeId)?.name).toBe(SSID);
  // The list learns which saved version the card now holds.
  await expect.poll(() => library.artworks.get(first.id)?.installedRevision, { timeout: 60000 }).toBe(library.projects.get(tree.id)!.revision);
  await expect(page.getByTestId('piece-together')).toHaveCount(0);

  // The next card: nothing to type.
  await page.evaluate(() => { (window as any).__board.board = 1; });
  await lit.getByRole('button', { name: 'Yes, next card' }).click();
  await expect(page.getByTestId('piece-wifi-kept')).toContainText(SSID);
  await pick(page, 'Mandala');
  await page.getByTestId('piece-install').click();
  await expect(page.getByRole('heading', { name: 'Mandala is playing. Do the lights look right?' })).toBeVisible({ timeout: 90000 });
  expect(await page.evaluate(() => (window as any).__board.joins)).toEqual(BOARDS.map(board => ({ cardId: board.cardId, ssid: SSID })));
  expect(await page.evaluate(() => (window as any).__board.flashes)).toEqual(BOARDS.map(board => ({ cardId: board.cardId, eraseAll: true })));
  expect(cards[1].state.projectId).toBe(mandala.document.id);
  expect(writes(cards[0])).toHaveLength(1);
  expect([...library.artworks.values()].map(item => [item.name, item.placeId, item.position])).toEqual([['Tree', first.placeId, 0], ['Mandala', first.placeId, 1]]);
  await expect(page.getByTestId('card-project-chip')).not.toContainText('differs', { timeout: 30000 });
  await shot(page, 'built-blank-5-link');

  // The password is in this page's memory and nowhere else.
  expect(await everythingStored(page)).not.toContain(PASSWORD);
  expect(logs.join('\n')).not.toContain(PASSWORD);

  await page.getByRole('button', { name: 'Play them together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel).toBeVisible({ timeout: 30000 });
  await expect(panel.locator('[data-testid="place-row"][data-found="yes"]')).toHaveCount(2, { timeout: 30000 });
});

test('Back to Card remembers the completed USB check without claiming the cable is still connected', async ({ page, request }) => {
  const { cards, mandala } = await open(page, request);
  await start(page);
  await pick(page, 'Mandala');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 90_000 });
  expect(cards[0].state.projectId).toBe(mandala.document.id);
  const commands = () => page.evaluate(() => (window as any).__board.commands.length);
  const before = await commands();
  // No one is with the lights to give a visual verdict.
  await page.getByRole('button', { name: 'Back to Card', exact: true }).click();
  await expect(page.getByTestId('find-card-where')).toHaveText('This card is connected on Wi-Fi. USB checked during setup.');
  expect(await commands()).toBe(before);
  expect(writes(cards[0])).toHaveLength(1);
  expect(writes(cards[1])).toHaveLength(0);
});

test('turning the tick off forgets the Wi-Fi at once', async ({ page, request }) => {
  await open(page, request);
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await page.getByRole('button', { name: 'Yes, next card' }).click({ timeout: 90000 });
  await page.getByTestId('piece-wifi-kept').getByRole('checkbox').click();
  await expect(page.getByTestId('piece-wifi-kept')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__board.board = 1; });
  await pick(page, 'Mandala');
  await page.getByTestId('piece-install').click();
  await expect(page.getByTestId('usb-wifi-ssid')).toHaveValue('');
  await expect(page.getByTestId('usb-wifi-password')).toHaveValue('');
});

test('a card taking over keeps the piece, its place and its order; a second one gets its own copy', async ({ page, request }) => {
  const { library, cards, tree } = await open(page, request);
  const place = library.seedPlace('Gallery');
  const old = library.seedArtwork({ name: 'Tree by the door', placeId: place.id, projectId: tree.id, cardId: 'lw-0123456789a9', position: 2 });
  // Hold the initial inventory read until the remembered choices have arrived.
  // The background copy now changes the head between Resume and Start fresh.
  let releaseInventory!: () => void;
  const inventory = new Promise<void>(resolve => { releaseInventory = resolve; });
  let heldInventory = false;
  await page.route(url => url.hostname === BOARDS[0].host && url.pathname.endsWith('/projects/list'), async route => {
    if (route.request().method() === 'GET' && writes(cards[0]).length && !heldInventory) {
      heldInventory = true;
      await Promise.race([inventory, new Promise(resolve => setTimeout(resolve, 2200))]);
    }
    return route.fallback();
  });
  // What it played on its old card, before someone turned it off.
  const resume = { look: 'aurora', brightness: 0.25, on: false, mode: 'look', updatedAt: '2026-12-20T10:00:00.000Z' };
  library.ownerSets.set(old.id, { set: { ...normalizeOwnerSet(null), resume }, version: 1, updatedAt: null });
  await start(page);
  await page.getByTestId('piece-picker').getByRole('button', { name: /^Tree/ }).first().click();
  const question = page.getByTestId('piece-takeover');
  await expect(question).toContainText('Is this card taking over for Tree by the door, or is it a second Tree?');
  await expect(page.getByTestId('piece-install')).toBeDisabled();
  await question.getByRole('button', { name: 'Taking over' }).click();
  await expect(page.getByTestId('piece-install')).toBeEnabled({ timeout: 30000 });
  await shot(page, 'built-blank-takeover-question');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 90000 });
  // It carries on there, never brighter; the lights stay on to be checked.
  await expect(page.getByTestId('piece-resumed')).toHaveText('Tree by the door picked up where it left off: Aurora, 25%. It was off before, and stays on so you can check the lights.');
  expect(cards[0].requests.filter(item => item.path === '/api/control' && (item.body as any)?.brightness !== undefined).map(item => (item.body as any).brightness)).toEqual([0.25]);
  releaseInventory();
  await expect.poll(() => cards[0].requests.some(item => item.path === '/api/projects/read')).toBe(true);
  expect(heldInventory).toBe(true);
  expect(cards[0].state.projectStore?.head).toBeTruthy();
  await page.getByTestId('piece-lit').getByRole('button', { name: 'Start fresh instead' }).click();
  await expect(page.getByTestId('piece-resumed')).toHaveText('Tree by the door starts fresh');
  await expect.poll(() => 'resume' in library.ownerSets.get(old.id)!.set).toBe(false);
  expect([...library.artworks.values()]).toHaveLength(1);
  expect(library.artworks.get(old.id)).toMatchObject({ cardId: BOARDS[0].cardId, placeId: place.id, position: 2 });
  expect(library.projects.size).toBe(2);

  await page.evaluate(() => { (window as any).__board.board = 1; });
  await page.getByRole('button', { name: 'Yes, next card' }).click();
  await page.getByTestId('piece-picker').getByRole('button', { name: /^Tree/ }).first().click();
  await question.getByRole('button', { name: 'A second one' }).click();
  // The answer alone copies nothing.
  expect(library.projects.size).toBe(2);
  await page.getByTestId('piece-install').click();
  await expect(page.getByRole('heading', { name: 'Tree 2 is playing. Do the lights look right?' })).toBeVisible({ timeout: 90000 });
  const copy = [...library.projects.values()].find(item => item.title === 'Tree 2')!;
  expect(cards[1].state.projectId).toBe(copy.document.id);
  expect(copy.document.id).not.toBe(tree.document.id);
  expect([...library.artworks.values()].find(item => item.name === 'Tree 2')).toMatchObject({ projectId: copy.id, cardId: BOARDS[1].cardId });
});

test('a card that is not empty waits for the erase tick', async ({ page, request }) => {
  await open(page, request, { erased: false });
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  const erase = page.getByRole('button', { name: 'Erase and install Tree' });
  await expect(erase).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__board.flashes)).toEqual([]);
  await page.getByRole('checkbox', { name: 'I understand this will erase everything currently stored on this card.' }).check();
  await erase.click();
  await expect(page.getByTestId('usb-wifi-setup')).toBeVisible({ timeout: 30000 });
});

test('a pending Wi-Fi join from another attempt cannot load the selected piece after install', async ({ page, request }) => {
  const { cards, library, tree } = await open(page, request);
  const [fresh] = cards;
  const confirmations = () => fresh.requests.filter(entry => entry.path === '/api/wifi/handoff-ack' && entry.method === 'POST');
  // Same board, same start and same Wi-Fi address. The matching USB attempt
  // is number 1. A newer operation already owns the Wi-Fi transition.
  fresh.state.wifiHandoffGeneration = 2;
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const steps = page.getByTestId('piece-progress');
  await expect.soft(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'stopped', { timeout: 10_000 });
  if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'install-later-join');
  await expect.soft(steps).not.toContainText(/about (a minute|two minutes)/i, { timeout: 1000 });
  await expect.soft(steps.getByRole('alert')).not.toContainText(/look again/i, { timeout: 1000 });
  expect.soft(confirmations().map(entry => entry.body)).toEqual([]);
  expect.soft(writes(fresh).length).toBe(0);
  expect(library.artworks.size).toBe(0);
  await expect(page.getByTestId('piece-lit')).toHaveCount(0);
  // Once the other transition is finished, Try again may read the settled
  // state. It must not send the Wi-Fi details or perform an install again.
  fresh.state.wifiHandoffGeneration = 0;
  await steps.getByRole('button', { name: 'Try again' }).click({ timeout: 5000 });
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 60_000 });
  expect(fresh.state.projectId).toBe(tree.document.id);
  expect(writes(fresh)).toHaveLength(1);
  expect(confirmations()).toHaveLength(0);
  expect(await page.evaluate(() => [(window as any).__board.flashes.length, (window as any).__board.joins.length])).toEqual([1, 1]);
});

test('a card back on its setup network cannot receive the first project until station Wi-Fi is verified', async ({ page, request }) => {
  const { cards, library } = await open(page, request);
  const [fresh] = cards;
  let station = false;
  let answers = 0;
  await page.route(`http://${BOARDS[0].host}/api/status*`, async route => {
    if (station || route.request().method() !== 'GET') return route.fallback();
    const status = fresh.handleBridge('status', {}).response as Record<string, unknown>;
    answers++;
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: {
      ...status, wifi: { transport: 'ap', transition: 'recovery-ap', transitionPending: false,
        phase: 'recovery-ap', apActive: true, ip: '192.168.4.1', stationIp: '', handoffGeneration: 0 },
    } });
  });
  await start(page);
  await pick(page, 'Mandala');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const steps = page.getByTestId('piece-progress');
  await expect.poll(() => answers).toBeGreaterThan(0);
  await expect.soft(steps.getByRole('alert')).toContainText(/setup network|setup Wi-Fi|not.*on.*Wi-Fi|not.*joined|left.*Wi-Fi/i, { timeout: 9000 });
  if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'install-back-on-ap');
  expect(writes(fresh).length).toBe(0);
  expect(library.artworks.size).toBe(0);
  // A later, complete station report can resume the existing install once.
  station = true;
  fresh.state.wifiHandoffGeneration = 0;
  await steps.getByRole('button', { name: 'Try again' }).click({ timeout: 5000 });
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 60_000 });
  expect(writes(fresh)).toHaveLength(1);
  expect(await page.evaluate(() => [(window as any).__board.flashes.length, (window as any).__board.joins.length])).toEqual([1, 1]);
});

for (const situation of ['restart while blank', 'restart with other project', 'other project on same boot'] as const) {
  test('first save rechecks before resuming a stopped join: ' + situation, async ({ page, request }) => {
    const { cards, library, mandala } = await open(page, request);
    const [fresh] = cards;
    const occupied = situation !== 'restart while blank';
    fresh.state.wifiHandoffGeneration = 2;
    await start(page);
    await pick(page, 'Mandala');
    await page.getByTestId('piece-install').click();
    await page.getByTestId('usb-wifi-ssid').fill(SSID);
    await page.getByTestId('usb-wifi-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
    const steps = page.getByTestId('piece-progress');
    await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'stopped', { timeout: 12_000 });
    expect(writes(fresh).length).toBe(0);
    const earlierReads = fresh.requests.filter(req => req.path === '/api/status').length;
    if (situation.startsWith('restart')) fresh.state.bootId = 'boot-after-restart';
    fresh.state.wifiHandoffGeneration = 0;
    if (occupied) {
      const { projectId, projectName, projectRevision, projectFingerprint, pixels, patterns, currentId, currentIndex } = cardState('installed-different');
      Object.assign(fresh.state, { projectId, projectName, projectRevision, projectFingerprint, pixels, patterns, currentId, currentIndex });
    }
    await steps.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => fresh.requests.filter(req => req.path === '/api/status').length).toBeGreaterThan(earlierReads);
    if (occupied) {
      await expect.soft(steps.getByRole('alert')).toContainText(/project|piece|no longer empty|not empty/i, { timeout: 6500 });
      if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'resume-' + situation.replaceAll(' ', '-'));
      expect(writes(fresh).length).toBe(0);
      expect(fresh.state.projectId).toBe(cardState('installed-different').projectId);
      expect(library.artworks.size).toBe(0);
    } else {
      await expect.soft(page.getByTestId('piece-lit')).toBeVisible({ timeout: 14_000 });
      if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'resume-blank');
      expect(writes(fresh).length).toBe(1);
      expect(fresh.state.projectId).toBe(mandala.document.id);
    }
    expect(fresh.requests.filter(req => req.path === '/api/wifi/handoff-ack' && req.method === 'POST')).toEqual([]);
    expect(await page.evaluate(() => [(window as any).__board.flashes.length, (window as any).__board.joins.length])).toEqual([1, 1]);
  });
}

test('a card Studio cannot reach stops the list at that line, with the ordinary steps behind it', async ({ page, request }) => {
  const { library, cards } = await open(page, request, { reach: false });
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const steps = page.getByTestId('piece-progress');
  await expect(steps.locator('[data-step="wifi"]')).toHaveAttribute('data-state', 'done');
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'now');
  // USB confirmed the join. The local connection is still being checked.
  const footer = page.getByTestId('card-tabs');
  await expect.soft(footer).not.toContainText('No Wi-Fi link', { timeout: 1500 });
  await expect.soft(footer).toContainText('Checking Wi-Fi', { timeout: 1500 });
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'stopped', { timeout: 90000 });
  await expect(footer).not.toContainText('Checking Wi-Fi');
  await expect(footer).toContainText('No Wi-Fi link');
  await expect(steps).toContainText(`Studio cannot reach it at ${BOARDS[0].host}`);
  await expect(steps.locator('[data-step="lights"]')).toHaveAttribute('data-state', 'later');
  expect(library.artworks.size).toBe(0);
  expect(writes(cards[0])).toHaveLength(0);
  // Once the card answers, the same press goes on from this line.
  await cards[0].install(page, [BOARDS[0].host]);
  await steps.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 90000 });
  expect(await page.evaluate(() => (window as any).__board.flashes)).toHaveLength(1);
});

test('a different project lighting up during verification cannot count as the requested piece', async ({ page, request }) => {
  const { library, cards } = await open(page, request);
  const [fresh] = cards;
  let switched = false;
  await page.route(`http://${BOARDS[0].host}/api/status`, route => {
    if (fresh.state.projectId && !switched) {
      fresh.state.currentId = 'blackout';
      fresh.state.currentIndex = -1;
    }
    return route.fallback();
  });
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const steps = page.getByTestId('piece-progress');
  await expect(steps.locator('[data-step="lights"]')).toHaveAttribute('data-state', 'now', { timeout: 30_000 });
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'done');
  const { projectId, projectName, projectRevision, projectFingerprint, patterns, currentId, currentIndex } = cardState('installed-different');
  switched = true;
  Object.assign(fresh.state, { projectId, projectName, projectRevision, projectFingerprint, patterns, currentId, currentIndex });
  await expect.soft(steps.getByRole('alert')).toContainText(/project|piece|changed|different|confirm/i, { timeout: 13_000 });
  if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'changed-during-light-check');
  expect(writes(fresh).length).toBe(1);
  expect(fresh.state.projectId).toBe(projectId);
  expect(library.artworks.size).toBe(0);
  await expect(page.getByTestId('piece-lit')).toHaveCount(0);
});

for (const change of ['none', 'different project', 'cleared'] as const) test(
  change === 'none' ? 'a card that holds the piece but stays dark is never called lit'
    : 'retrying a stopped light check never sends a second project after the card changed: ' + change,
  async ({ page, request }) => {
  const { library, cards } = await open(page, request);
  const card = cards[0];
  let dark = true;
  // The card's own answer, with its lights reported off.
  await page.route(`http://${BOARDS[0].host}/api/status`, async route => {
    if (!dark || !card.state.projectId) return route.fallback();
    card.state.currentId = 'blackout';
    card.state.currentIndex = -1;
    return route.fallback();
  });
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const steps = page.getByTestId('piece-progress');
  await expect(steps.locator('[data-step="lights"]')).toHaveAttribute('data-state', 'stopped', { timeout: 90000 });
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'done');
  await expect(steps).toContainText('the card says its lights are off');
  expect(library.artworks.size).toBe(0);
  expect(writes(card)).toHaveLength(1);
  if (change !== 'none') {
    dark = false;
    const replacement = cardState(change === 'cleared' ? 'factory-blank' : 'installed-different');
    const { projectId, projectName, projectRevision, projectFingerprint, pixels, patterns, currentId, currentIndex } = replacement;
    Object.assign(card.state, { projectId, projectName, projectRevision, projectFingerprint, pixels, patterns, currentId, currentIndex });
    const before = card.requests.filter(entry => entry.path === '/api/status').length;
    await steps.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => card.requests.filter(entry => entry.path === '/api/status').length).toBeGreaterThan(before);
    await expect.soft(steps.getByRole('alert')).toContainText(/project|piece|match|confirm|empty/i, { timeout: 7000 });
    if (!await page.getByTestId('usb-wifi-password').isVisible()) await shot(page, 'resume-lights-' + change.replace(' ', '-'));
    expect(writes(card).length).toBe(1);
    expect(card.state.projectId).toBe(projectId);
    expect(library.artworks.size).toBe(0);
    await expect(page.getByTestId('piece-lit')).toHaveCount(0);
    return;
  }
  // Lights on again: the same press goes on, and the card is not written twice.
  dark = false;
  card.state.currentIndex = 0;
  card.state.currentId = card.state.patterns[0].id;
  await steps.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 60000 });
  expect(writes(card)).toHaveLength(1);
});

test('"Finish by hand" opens the ordinary setup steps with the same card', async ({ page, request }) => {
  await open(page, request, { reach: false });
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await page.getByRole('button', { name: 'Finish by hand' }).click({ timeout: 90000 });
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  await expect(page.getByRole('button', { name: `Open the card at ${BOARDS[0].host}`, exact: true })).toBeVisible();
});

// A card that was wiped, and is still the Tree's in the account.
const wipedTree = (library: LibraryFixture, tree: any) => {
  const place = library.seedPlace('Gallery');
  return library.seedArtwork({ name: 'Tree', placeId: place.id, projectId: tree.id, cardId: BOARDS[0].cardId, installedRevision: 1, position: 0 });
};

test('a wiped card with only a manual link can choose a project without claiming a previous install', async ({ page, request }) => {
  const { library, tree } = await open(page, request);
  const place = library.seedPlace('Art Studio');
  library.seedArtwork({ name: 'Mandala', placeId: place.id, projectId: tree.id, cardId: BOARDS[0].cardId });
  await start(page);
  await page.getByRole('button', { name: 'Install without a saved piece' }).click();
  await page.getByRole('button', { name: 'Find connected card' }).click();
  const doors = page.getByTestId('wiped-card-doors');
  await expect(doors).toBeVisible({ timeout: 30000 });
  await expect(doors).toHaveAccessibleName('This card is empty.');
  await expect(doors.getByRole('button')).toHaveText(['Choose a piece']);
  await doors.getByRole('button').click();
  await expect(page.getByTestId('piece-choice')).not.toContainText('This was Mandala’s card.');
  await expect(page.getByTestId('piece-install')).toHaveText('Pick a piece');
  await expect(page.getByTestId('piece-picker').getByText('Picked')).toHaveCount(0);
});

test('a wiped card goes straight on to its setup, with its piece picked or with none', async ({ page, request }) => {
  const { library, cards, tree } = await open(page, request);
  const artwork = wipedTree(library, tree);
  await start(page);
  await page.getByRole('button', { name: 'Install without a saved piece' }).click();
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('wiped-card-doors')).toHaveAccessibleName('This was Tree’s card. It is empty now.', { timeout: 30000 });
  const doors = page.getByTestId('wiped-card-doors').getByRole('button');
  await expect(doors).toHaveText(['Put Tree back', 'Choose another piece']);
  // Neither is the louder one.
  await expect(doors.first()).toHaveClass(await doors.last().getAttribute('class') || '');
  await shot(page, 'built-blank-0-found-card');

  await doors.last().click();
  await expect(page.getByTestId('piece-choice')).toContainText('This was Tree’s card. Any piece can go on it.');
  await expect(page.getByTestId('piece-install')).toHaveText('Pick a piece');
  await expect(page.getByTestId('piece-picker').getByText('Picked')).toHaveCount(0);

  // The other choice, as another screen hands it over: by the address alone.
  await page.evaluate(({ card, piece }) => { window.location.hash = `screen=flash&mode=install&card=${card}&piece=${piece}`; }, { card: BOARDS[0].cardId, piece: tree.document.id });
  await expect(page.getByTestId('piece-picker').getByRole('button', { name: /^Tree/ })).toContainText('Picked');
  await expect(page.getByTestId('piece-install')).toHaveText('Install Tree on this card');
  // It is the Tree's own card, so nobody is asked whether it is a second Tree.
  await expect(page.getByTestId('piece-takeover')).toHaveCount(0);
  await expect(page.getByTestId('piece-install')).toBeEnabled({ timeout: 30000 });
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await expect(page).toHaveURL(/#screen=flash&mode=install$/);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.getByTestId('piece-lit')).toBeVisible({ timeout: 90000 });
  expect(cards[0].state.projectId).toBe(tree.document.id);
  expect([...library.artworks.keys()]).toEqual([artwork.id]);
  // The next card starts with nothing picked.
  await page.getByRole('button', { name: 'Yes, next card' }).click();
  await expect(page.getByTestId('piece-install')).toHaveText('Pick a piece');
});

test('the piece a card last held is picked by the card alone, and any other can go on it', async ({ page, request }) => {
  const { library, cards, tree, mandala } = await open(page, request);
  wipedTree(library, tree);
  await start(page, `&card=${BOARDS[0].cardId}`);
  await expect(page.getByTestId('piece-install')).toHaveText('Install Tree on this card', { timeout: 30000 });
  await expect(page.getByTestId('piece-choice')).toContainText('Tree is picked, but any piece can go on it.');

  // The cable holds a different card: now it matters which Tree this is.
  await page.evaluate(() => { (window as any).__board.board = 1; });
  await expect(page.getByTestId('piece-install')).toBeEnabled({ timeout: 30000 });
  await page.getByTestId('piece-install').click();
  await expect(page.getByTestId('piece-choice')).toContainText('The card on the cable is not the one that played Tree.', { timeout: 30000 });
  await expect(page.getByTestId('piece-takeover')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__board.flashes)).toEqual([]);

  await pick(page, 'Mandala');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(page.getByRole('heading', { name: 'Mandala is playing. Do the lights look right?' })).toBeVisible({ timeout: 90000 });
  expect(cards[1].state.projectId).toBe(mandala.document.id);
  expect(library.artworks.size).toBe(2);
});

test('rejected Wi-Fi pauses setup without claiming a join or writing a project', async ({ page, request }) => {
  const { cards } = await open(page, request);
  await start(page);
  await pick(page, 'Mandala');
  await page.getByTestId('piece-install').click();
  const steps = page.getByTestId('piece-progress');
  const wifi = steps.locator('[data-step="wifi"]');
  await expect(page.getByTestId('usb-wifi-setup')).toBeVisible({ timeout: 30_000 });
  await expect(wifi).toContainText('Waiting for Wi-Fi details');
  await page.evaluate(() => { (window as any).__board.wrongPassword = true; });
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  await expect(wifi).toHaveAttribute('data-state', 'stopped', { timeout: 30_000 });
  await expect(wifi).toContainText('Wi-Fi setup paused');
  await expect(steps).not.toContainText('Joined ');
  await expect(steps.locator('[data-step="software"]')).toHaveAttribute('data-state', 'done');
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'later');
  await expect(page.getByTestId('piece-lit')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__board.flashes)).toHaveLength(1);
  expect(writes(cards[0])).toHaveLength(0);
  expect(writes(cards[1])).toHaveLength(0);
});

for (const lostReply of [false, true]) test(lostReply
  ? 'a lost playback reply never repeats setup or a remembered command'
  : 'the live artwork look and the saved composition remain distinct after setup', async ({ page, request }) => {
  const { cards, library } = await open(page, request);
  const project = piece('Mandala Test', 1);
  project.layout.groupings = {
    version: 3, activeId: 'g1', swatches: {},
    groupings: [{ id: 'g1', name: 'By GPIO', seeded: true, stripLooks: {}, whole: { look: { swatchId: 'ripple' } }, layers: [{
      id: 'p16', name: 'GPIO 16', mirrorOf: null, look: null, children: project.layout.strips.map((strip: { id: string }) => ({ stripId: strip.id })),
    }] }],
  };
  const saved = library.seed('Mandala Test', { revisions: [project] });
  const place = library.seedPlace('Gallery');
  const art = library.seedArtwork({ name: 'Mandala', placeId: place.id, projectId: saved.id, cardId: 'lw-0123456789a9', position: 2 });
  const resume = { look: 'aurora', brightness: 0.25, on: true, mode: 'look', updatedAt: '2026-12-20T10:00:00.000Z' };
  library.ownerSets.set(art.id, { set: { ...normalizeOwnerSet(null), resume }, version: 1, updatedAt: null });
  let attempts = 0;
  await page.route(url => url.hostname === BOARDS[0].host && url.pathname === '/api/exact/v1/control', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON()?.brightness === resume.brightness) {
      attempts++;
      if (lostReply) return route.abort('connectionreset');
    }
    return route.fallback();
  });
  await start(page);
  await page.getByTestId('piece-picker').getByRole('button', { name: /^Mandala Test/ }).click();
  await page.getByTestId('piece-takeover').getByRole('button', { name: 'Taking over' }).click();
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const lit = page.getByTestId('piece-lit');
  await expect(lit).toBeVisible({ timeout: 90_000 });
  await expect(lit).toContainText('Saved in Artworks and places as Mandala.');
  await expect(lit.getByTestId('piece-resumed')).toHaveText(lostReply
    ? 'Studio could not confirm the remembered look. Check playback on the card.'
    : 'Live look for Mandala · Aurora, 25%. Your saved composition stays the same.');
  await expect(lit.getByRole('button', { name: 'Start fresh instead' })).toHaveCount(lostReply ? 0 : 1);
  expect(attempts).toBe(1);
  expect(writes(cards[0])).toHaveLength(1);
  expect(cards[0].state.projectId).toBe(saved.document.id);
  expect(library.projects.get(saved.id)!.document.layout.groupings).toEqual(project.layout.groupings);
  expect(writes(cards[1])).toHaveLength(0);
});
