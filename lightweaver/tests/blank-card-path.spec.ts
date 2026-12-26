// From a blank card to two saved pieces playing together: pick the piece, press
// once, type the Wi-Fi once, and Studio does the rest. The USB board and its
// chooser are faked; the signed release check, the practice cards, the library
// and every Studio step are real. Contract: docs/blank-card-path.md.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { LibraryFixture, portable } from './harness/libraryFixture';
import { installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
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

test('a card Studio cannot reach stops the list at that line, with the ordinary steps behind it', async ({ page, request }) => {
  const { library, cards } = await open(page, request, { reach: false });
  await start(page);
  await pick(page, 'Tree');
  await page.getByTestId('piece-install').click();
  await page.getByTestId('usb-wifi-ssid').fill(SSID);
  await page.getByTestId('usb-wifi-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Join Wi-Fi over USB' }).click();
  const steps = page.getByTestId('piece-progress');
  await expect(steps.locator('[data-step="load"]')).toHaveAttribute('data-state', 'stopped', { timeout: 90000 });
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

test('a card that holds the piece but stays dark is never called lit', async ({ page, request }) => {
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
  return library.seedArtwork({ name: 'Tree', placeId: place.id, projectId: tree.id, cardId: BOARDS[0].cardId, position: 0 });
};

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
