// The cards on the bottom bar: two cards on one Wi-Fi, one Studio. Which one is
// being edited, switching, swapping, and what never happens without a press that
// names it. Contract: docs/cards-bar.md.
import { expect, test, type Page, type Request } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createDefaultProject, migrateProject } from '../src/lib/projectModel.js';
import { layoutBackupFromProject } from '../src/lib/cardLayoutBackup.js';
import { projectSkeletonFromCardStatus } from '../src/lib/discoveryCommit.js';
import { canonicalProjectJson, createProjectEnvelope } from '../src/lib/projectRepository.js';
import { cardProjectConfig, cardProjectFingerprint } from '../src/lib/cardProjectResolver.js';
import { normalizeGroupings, playWholeLook } from '../src/lib/groupings.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { cardState } from './harness/cardStates';
import { ControllerGuard } from './harness/controllerGuard';
import { openCarryGroup } from './harness/carryGroup';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard, defaultTimingName } from './harness/practiceTiming';
import { guardLaunchOptions, isLoopbackHost, isPrivateHost, physicalCardAllowed } from './harness/networkGuard';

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

async function studio(page: Page, baseURL: string, {
  linked = false, extra = 0, mandalaOn = true, mandalaSaved = true, mandalaRemembered = true,
  realTiming = false, hash = '#screen=layout', installedTogether = false, cleanWorker = false,
  sharedProject = null as typeof tree | null, sharedRingRevision = 0,
  spiritJoining = false, trackWiring = false, signedOut = false, installedMandala = '', mandalaDocument = mandala,
  mixedHints = false, sameSuffix = false, sameElement = false, durablePair = false, guarded = false,
  localStudio = false, mixedFirmware = false, accountOnlyName = '',
  mandalaBackup = null as typeof mandala | null,
  mandalaRevision = null as number | null,
  patternsReady = null as Promise<void> | null,
} = {}) {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const firmware = (id: string) => mixedFirmware && id === MANDALA_CARD
    ? { firmwareVersion: '1.9.2', buildNumber: 3576 }
    : { firmwareVersion: '1.9.1', buildNumber: 3500 };
  const make = (project: typeof tree, cardId: string) => createPracticeCard({
    ...cardState('installed-different'), projectId: (sharedProject ?? project).id, projectName: (sharedProject ?? project).name, exactWrites: true, ownerNoTouch: true,
    ...(sharedRingRevision ? { pin: 16, pixels: 44 } : {}),
    ...(durablePair ? { ...firmware(cardId), patternBank: 4, lookZoneSets: true,
      studioStreamPriority: true, segmentsSaveDirectly: true, supportsWarmFade: true } : {}),
    ...(mixedFirmware ? { sharedClock: true, buildId: cardId === TREE_CARD
      ? '39d0821f8182173362b4e1c14243c8c68f815296' : 'a163b6834fd348a49735a7c5ed3e0bf6837c55d4' } : {}),
    ...(signedOut ? { pixels: cardId === TREE_CARD ? 553 : 12, cardNameSupported: true, cardName: cardId === TREE_CARD ? 'Sky' : 'Spirit' } : {}),
  } as any, {
    timing: realTiming ? 'real' : 'fast', cardId, previewPlayback: { syncZones: false, zones: [] },
    independentLayoutHead: durablePair,
    resumeStartupOnSave: durablePair,
    // LightweaverPatterns.cpp accepts these even when the saved look list is shorter.
    ...(durablePair ? { compiledPatternIds: ['aurora', 'plasma', 'fire', 'ocean', 'ripple', 'warm-fade'] } : {}),
    // Keep the shape of each saved section, even with one GPIO. The small
    // default simulator reports every zone as the entire strip.
    ...(trackWiring && cardId === MANDALA_CARD ? { initialOutputs: [{
      id: 'out1', pin: 18, pixels: 41, segments: [{ id: 'run-strip-1', count: 41, direction: 'forward' }],
    }] } : {}),
    ...(sharedRingRevision && sharedProject ? { initialOutputs: [{
      id: 'out1', pin: 16, pixels: 44, segments: sharedProject.layout.strips.map(strip => ({
        id: 'run-' + strip.id, count: strip.pixelCount, direction: 'forward' as const,
      })),
    }] } : {}),
    overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
  }).card;
  const cards = { tree: make(tree, TREE_CARD), mandala: make(mandala, sameSuffix ? 'lw-00000000ee68' : MANDALA_CARD) };
  if (guarded) for (const card of Object.values(cards)) card.state.controllerGuard = new ControllerGuard();
  if (mixedFirmware) Object.assign(cards.mandala.state, {
    controllerGuard: new ControllerGuard(), liveLookSave: true, streamLeaseFrame: true, streamSolidFrame: true,
    lookWithClockIds: ['aurora', 'ocean', 'fire', 'plasma', 'ripple'],
  });
  // Two real cards never share a start-up id.
  cards.mandala.state.bootId = 'boot-mandala-1';
  if (sharedProject) Object.assign(cards.tree.state, { projectFingerprint: cardProjectFingerprint(sharedProject), projectRevision: 5 });
  if (sharedRingRevision && sharedProject) {
    cards.mandala.state.projectRevision = sharedRingRevision;
    for (const card of Object.values(cards)) Object.assign(card.state, { ledType: sharedProject.devices.standaloneController.led.type });
  }
  if (installedMandala) cards.mandala.state.projectFingerprint = installedMandala;
  if (mandalaBackup) {
    const copy = createProjectEnvelope(layoutBackupFromProject(mandalaBackup, { at: 1 }),
      { source: { kind: 'card', cardId: MANDALA_CARD } });
    cards.mandala.state.projectStore = { projectId: copy.projectId, head: copy.contentHash, text: canonicalProjectJson(copy) };
    if (mandalaRevision !== null) {
      const { defaultLook, led } = mandalaBackup.devices.standaloneController;
      const [output] = cardProjectConfig(mandalaBackup).led.outputs;
      Object.assign(cards.mandala.state, { currentId: defaultLook.patternId, brightnessLimit: led.brightnessLimit,
        pin: output.pin, pixels: output.pixels, projectRevision: mandalaRevision });
    }
  }
  if (spiritJoining) Object.assign(cards.mandala.state, { stationIp: MANDALA_HOST, wifiHandoffGeneration: 7 });
  await installHttpsStudio(page, baseURL, { reuseModules: true });
  if (patternsReady) await page.route(/\/(?:src\/v3\/lw-pattern\.jsx|assets\/lw-pattern-[\w-]+\.js)(?:\?.*)?$/, async route => {
    await patternsReady;
    if (!page.isClosed()) return route.fallback();
  });
  const library = new LibraryFixture(signedOut ? null : cleanWorker ? 'worker' : 'owner');
  await library.install(page);
  for (const [id, document] of [['c-tree', sharedProject ?? tree], ['c-mandala', mandalaDocument]] as const) {
    if (id === 'c-mandala' && !mandalaSaved) continue;
    library.projects.set(id, {
      id, title: document.name, document: structuredClone(document), archived: false, revision: 1,
      createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', createdBy: library.email, lastEditor: library.email,
      revisions: installedTogether ? [{ revision: 1, archived: false, createdAt: '2026-12-20T10:00:00.000Z',
        editor: library.email, document: structuredClone(document) }] : [],
    } as any);
  }
  const row = (id: string, project: typeof tree | null, address: string, created: number) => ({
    cardId: id, name: null, hostname: `lightweaver-${id.slice(-4)}.local`, address, ...firmware(id),
    projectId: project?.id || null, projectTitle: project?.name || null, lastSeenAt: '2026-12-25T10:00:00.000Z', createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0, created)).toISOString(),
  });
  library.accountCards = [row(TREE_CARD, sharedProject ?? tree, TREE_HOST, 1), ...(mandalaRemembered ? [row(MANDALA_CARD, sharedProject ?? mandala, MANDALA_HOST, 2)] : []),
    ...Array.from({ length: extra }, (_, index) => {
      const id = sameElement ? `lw-ff${index.toString(16).padStart(6, '0')}4f7c` : `lw-0000000000${10 + index}`;
      return { ...row(id, null, `192.168.18.${100 + index}`, 3 + index), name: accountOnlyName || null };
    })];
  if (mixedHints) {
    // Sky moved. Its artwork has the good route. Spirit has only its full
    // card ID. Its four-letter network name is a hint, never an identity.
    Object.assign(library.accountCards[0], { address: '192.168.18.146', hostname: null });
    Object.assign(library.accountCards[1], { address: null, hostname: null });
    cards.mandala.state.stationIp = MANDALA_HOST;
  }
  if (linked) {
    const home = library.seedPlace('Studio wall');
    const pieces = [library.seedArtwork({ placeId: home.id, name: 'Tree', projectId: 'c-tree', cardId: TREE_CARD } as any),
      // Legacy New place assigned the open Tree project to both rows.
      library.seedArtwork({ placeId: home.id, name: 'Mandala', projectId: mandalaSaved ? 'c-mandala' : 'c-tree', cardId: MANDALA_CARD } as any)];
    library.placeLinks.set(home.id, pieces.map(item => item.id));
    if (installedTogether) pieces.forEach((piece, position) => {
      Object.assign(piece, {
        cardAddress: position ? (mixedHints ? null : MANDALA_HOST) : TREE_HOST, position, installedRevision: 1, publishedRevision: 1,
      });
    });
  }
  await cards.tree.install(page, [TREE_HOST]);
  if (mandalaOn) await cards.mandala.install(page, [mixedHints ? 'lightweaver-ee68.local' : MANDALA_HOST]);
  if (!cleanWorker) await page.addInitScript(({ id, address, document, exact }) => {
    window.open = () => null;
    if (localStorage.getItem('lw_card_identity_v1')) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address,
      ...(exact ? { exactWritesRequired: true, pickerSelectionId: 'worker-picked-sky' } : {}),
    }));
    localStorage.setItem('lw_chip_card_host', address);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(document));
    localStorage.setItem('lw_layout_lights_down_v1', 'off');
  }, { id: TREE_CARD, address: TREE_HOST, document: tree, exact: realTiming });
  await allowLocalNetwork(page);
  await page.goto(`${localStudio ? baseURL : STUDIO_ORIGIN}/${hash}`, { waitUntil: 'domcontentloaded' });
  if (!cleanWorker) await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 45_000 });
  return { cards, library };
}

const tab = (page: Page, id: string) => page.locator(`.ct-tab[data-card="${id}"]`);
const press = (page: Page, id: string) => tab(page, id).locator('.ct-main').click();
const openMenu = (page: Page, id: string) => tab(page, id).getByTestId('card-tab-menu').click();
const menu = (page: Page) => page.getByTestId('card-summary');
// A card known only from the account moves to More after a missed
// lookup. Inspect the named row without selecting it or probing again.
async function inspectAwayNeon(page: Page, timeout = 15_000) {
  const more = page.getByTestId('card-tabs-more');
  await expect(more).toHaveText('1 more', { timeout });
  await expect(tab(page, MANDALA_CARD)).toHaveCount(0);
  await more.click();
  const row = page.getByRole('dialog', { name: 'More cards' }).getByRole('button', { name: /Neon/ });
  await expect(row).toHaveAttribute('data-dot', 'off', { timeout });
  await expect(row).toContainText('Not connected here');
  await expect(row).not.toContainText('Update');
  return row;
}
// Anything that would change what a card plays or how its lights are wired.
const PROJECT_WRITES = ['/api/config', '/api/wiring/candidate', '/api/wiring/activate', '/api/projects/commit'];
const configWrites = (card: any) => card.requests.filter((request: any) => request.method === 'POST' && PROJECT_WRITES.includes(request.path));
const openId = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id);
async function shot(page: Page, name: string) { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } }

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });

for (const [width, other] of [[390, 'available'], [1280, 'missing'], [390, 'joining']] as const) {
  test(`first visit points to usable account cards without requiring a cable at ${width} with Spirit ${other}`, async ({ page, baseURL }, info) => {
    await page.setViewportSize({ width, height: 812 });
    const { cards } = await studio(page, baseURL!, {
      cleanWorker: true, hash: '', realTiming: true, linked: true, installedTogether: true, mandalaOn: other !== 'missing',
      spiritJoining: other === 'joining',
    });
    const start = page.getByTestId('first-run-guide');
    await expect(start).toBeVisible({ timeout: 18_000 });
    await expect.poll(() => cards.tree.requests.some(r => r.path === '/api/status')).toBe(true);
    await page.waitForTimeout(4_000);
    await page.screenshot({ path: info.outputPath('first-visit-' + other + '.png') });
    await expect.soft(start).toContainText(/Oxygen/, { timeout: 1_000 });
    await expect.soft(start).toContainText(/Tree/, { timeout: 1_000 });
    if (other === 'available') await expect.soft(start).toContainText(/Neon.*Mandala|Mandala.*Neon/, { timeout: 1_000 });
    else await expect.soft(start).not.toContainText(/Neon|Mandala/);
    await expect.soft(start).not.toContainText('Connect your card', { timeout: 1_000 });
    await expect(start.getByTestId('first-run-card-door')).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    const commands = [cards.tree, cards.mandala].flatMap(c => c.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability'));
    expect(commands).toHaveLength(0);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    const choose = start.getByRole('button', { name: other === 'available' ? /Neon.*Mandala|Mandala.*Neon/ : /Oxygen.*Tree|Tree.*Oxygen/ });
    await expect(choose).toBeInViewport({ timeout: 2_000 });
    await choose.click();
    const chosen = other === 'available' ? MANDALA_CARD : TREE_CARD;
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id))
      .toBe(chosen);
    await expect.poll(() => openId(page)).toBe(chosen === TREE_CARD ? tree.id : mandala.id);
    expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
  });
}

test('first visit rechecks a card that dropped off Wi-Fi and still lets a worker choose the other one', async ({ page, baseURL }, info) => {
  test.setTimeout(80_000);
  const { cards } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', realTiming: true, linked: true, installedTogether: true,
  });
  const start = page.getByTestId('first-run-guide');
  const spirit = start.getByRole('button', { name: /Neon.*Mandala|Mandala.*Neon/ });
  const sky = start.getByRole('button', { name: /Oxygen.*Tree|Tree.*Oxygen/ });
  await expect(spirit).toBeEnabled();
  await expect(sky).toBeEnabled();
  cards.mandala.goOffline();
  await spirit.click();
  await expect(page.getByRole('alert').filter({ hasText: /Neon|Mandala|card|connect/i }).first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: info.outputPath('first-visit-lost.png') });
  expect(await openId(page)).not.toBe(mandala.id);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toEqual([]);
  await sky.click({ timeout: 7_000 });
  await expect.poll(() => openId(page)).toBe(tree.id);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

test('a different full ID at the default Spirit address cannot be selected as Mandala or receive commands', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', realTiming: true, linked: true, installedTogether: true, mixedHints: true, sameSuffix: true,
  });
  await expect.poll(() => cards.mandala.requests.some(r => r.path === '/api/status'), { timeout: 25_000 }).toBe(true);
  const guide = page.getByTestId('first-run-guide');
  const choose = guide.getByRole('button', { name: /Oxygen.*Tree|Tree.*Oxygen/ });
  await expect(choose).toBeEnabled();
  await expect(guide.getByRole('button', { name: /Neon.*Mandala|Mandala.*Neon/ })).toHaveCount(0);
  await expect(tab(page, MANDALA_CARD)).not.toHaveAttribute('data-dot', 'on');
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  await choose.click();
  await expect.poll(() => openId(page)).toBe(tree.id);
  expect(cards.mandala.requests.filter(r => !['GET', 'OPTIONS'].includes(r.method))).toEqual([]);
  expect(configWrites(cards.tree)).toEqual([]);
});

for (const mixedHints of [false, true]) test(mixedHints
  ? 'a clean worker can use the artwork address and the card name from the ID, then play All'
  : 'a clean worker can reach both account cards on the first ordinary visit, play each and then All', async ({ page, baseURL }, info) => {
  test.setTimeout(100_000);
  // Deliberately no cached card, active project, route fragment, or earlier
  // session. The signed-in worker has only the account library and addresses.
  const { cards } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', realTiming: true, linked: true, installedTogether: true, mixedHints,
  });
  const patternIds = (c: typeof cards.tree) => c.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)
    .map(r => r.body.patternId);
  const playing = () => [patternIds(cards.tree), patternIds(cards.mandala)];
  const linked = () => [TREE_CARD, MANDALA_CARD].map(id => tab(page, id).getAttribute('data-dot'));
  await expect.poll(() => Promise.all(linked()), { timeout: 25_000 }).toEqual(['on', 'on']);
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: info.outputPath('fresh-worker-both.png') });
  await expect.soft(page.getByTestId('first-run-guide')).toContainText(/Neon.*Mandala|Mandala.*Neon/, { timeout: 1_500 });
  expect(playing()).toEqual([[], []]);
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect([cards.tree, cards.mandala].flatMap(c => c.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability'))).toEqual([]);
  for (const [id, project, pattern] of [[MANDALA_CARD, mandala, 'plasma'], [TREE_CARD, tree, 'fire']] as const) {
    if (mixedHints && id === MANDALA_CARD) {
      await page.getByTestId('first-run-guide').getByRole('button', { name: /Neon.*Mandala|Mandala.*Neon/ }).click();
    } else await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 14_000 });
    await expect.poll(() => openId(page)).toBe(project.id);
    await page.getByRole('button', { name: 'Patterns', exact: true }).first().click({ timeout: 5_000 });
    await page.getByTestId('pattern-tile-' + pattern).click({ timeout: 8_000 });
    await (id === TREE_CARD ? cards.tree : cards.mandala).waitForPlaying(pattern, 6_000);
    expect(playing()).toEqual([id === TREE_CARD ? ['fire'] : [], ['plasma']]);
  }
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click({ timeout: 6_000 });
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 12_000 });
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: info.outputPath('fresh-worker-together.png') });
  expect(playing()).toEqual([['fire', 'aurora'], ['plasma', 'aurora']]);
  expect([cards.tree.state.currentId, cards.mandala.state.currentId]).toEqual(['aurora', 'aurora']);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
  expect(page.context().pages()).toHaveLength(1);
});

test('two cards: each has a tab, the edited one is marked, and Edit switches without writing to either', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!);
  await expect(tab(page, TREE_CARD)).toContainText('Oxygen');
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await expect(tab(page, MANDALA_CARD)).toContainText('Neon');
  await expect(tab(page, MANDALA_CARD)).not.toHaveAttribute('data-edited', 'true');
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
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
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on');
  await expect(tab(page, TREE_CARD)).not.toHaveAttribute('data-edited', 'true');
  await shot(page, '3-switched');
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a card tab opens the one installed browser copy over a same-ID online draft', async ({ page, baseURL }) => {
  const online = createDefaultProject();
  online.id = mandala.id;
  online.name = mandala.name;
  online.layout.starterPending = false;
  online.devices.standaloneController.defaultLook.patternId = 'aurora';
  const local = structuredClone(online);
  local.devices.standaloneController.defaultLook.patternId = 'ocean';
  const fingerprint = cardProjectFingerprint(local);
  expect(fingerprint).toMatch(/^[a-f0-9]{16,64}$/);
  expect(cardProjectFingerprint(online)).toMatch(/^[a-f0-9]{16,64}$/);
  expect(fingerprint).not.toBe(cardProjectFingerprint(online));
  await page.addInitScript(project => {
    if (window.top !== window) return;
    localStorage.setItem('lw_project_library_v1', JSON.stringify({
      version: 1, records: [{ id: 'local-installed', name: project.name, createdAt: 1, updatedAt: 1,
        projectVersion: project.version, project }],
    }));
  }, local);
  const { cards, library } = await studio(page, baseURL!, { installedMandala: fingerprint, mandalaDocument: online });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const original = structuredClone(library.projects.get('c-mandala'));
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
  await expect.poll(() => openId(page)).toBe(mandala.id);
  const openLook = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')
    .devices?.standaloneController?.defaultLook?.patternId);
  await expect.poll(openLook).toBe('ocean');
  expect(library.projects.get('c-mandala')).toEqual(original);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

test('a card tab opens the verified installed layout when the online drawing and browser copy are older', async ({ page, baseURL }) => {
  const online = createDefaultProject();
  online.id = mandala.id;
  online.name = mandala.name;
  online.layout.starterPending = false;
  online.devices.standaloneController.defaultLook.patternId = 'aurora';
  const installed = structuredClone(online);
  installed.devices.standaloneController.defaultLook.patternId = 'plasma';
  installed.devices.standaloneController.led.brightnessLimit = 0.53;
  const earlier = structuredClone(online);
  earlier.devices.standaloneController.defaultLook.patternId = 'fire';
  await page.addInitScript(project => {
    if (window.top !== window || localStorage.getItem('lw_project_library_v1')) return;
    localStorage.setItem('lw_project_library_v1', JSON.stringify({
      version: 1, records: [{ id: 'prior-copy', name: project.name, createdAt: 1, updatedAt: 1,
        projectVersion: project.version, project }],
    }));
  }, earlier);
  const fingerprint = cardProjectFingerprint(installed);
  expect(fingerprint).not.toBe(cardProjectFingerprint(online));
  const { cards, library } = await studio(page, baseURL!, {
    installedMandala: fingerprint, mandalaDocument: online, mandalaBackup: installed, durablePair: true,
    mandalaRevision: cardState('installed-different').projectRevision,
    realTiming: defaultTimingName() === 'real',
  });
  const original = structuredClone(library.projects.get('c-mandala'));
  const previous = structuredClone(cards.mandala.state.projectStore);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await expect.poll(() => page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3')!);
    const controller = project.devices.standaloneController;
    return [project.origin?.kind, project.origin?.cardId, controller.defaultLook.patternId, controller.led.brightnessLimit];
  })).toEqual(['card-partial', MANDALA_CARD, 'plasma', 0.53]);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
  expect(library.projects.get('c-mandala')).toEqual(original);
  expect(cards.mandala.state.projectStore).toEqual(previous);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

for (const artwork of ['none', 'card', 'library']) test(artwork === 'none'
  ? 'the installed partial survives a reload and return when an old binding left a second copy'
  : 'a tab returns with the SVG from the ' + artwork + ' after reload, without changing either older copy', async ({ page, baseURL }) => {
  const online = createDefaultProject();
  online.id = mandala.id;
  online.name = mandala.name;
  online.layout.starterPending = false;
  online.devices.standaloneController.defaultLook.patternId = 'aurora';
  online.devices.standaloneController.led.brightnessLimit = 0.45;
  const installed = structuredClone(online);
  if (artwork !== 'none') {
    const paths = online.layout.strips.map(strip => strip.pathData);
    online.layout.svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><g id="rings">${paths.map(d => `<path d="${d}"/>`).join('')}</g></svg>`;
    online.layout.layers = [{ layerId: 'rings', name: 'Rings', pathData: paths.join(' '),
      subPaths: paths.map((pathData, index) => ({ pathId: 'rings-p' + index, pathData })) }];
    online.layout.layerOrder = [{ type: 'layer', id: 'rings' }];
    const { strips, wiring, patchBoard } = projectSkeletonFromCardStatus({
      cardId: MANDALA_CARD, projectId: installed.id, outputReady: true, knownGoodProject: true,
      outputs: [{ id: 'out1', pin: 16, pixels: 44, segments: online.layout.strips.map((strip, index) =>
        ({ id: 'run-strip-' + (index + 1), count: strip.pixelCount, direction: 'forward' })) }],
    });
    online.layout.strips = online.layout.strips.map(({ generatedLayout, ...strip }, index) => ({
      ...strip, id: strips[index].id, sourceLayerId: 'rings', sourcePathId: 'rings-p' + index, calibratedFromArtwork: true,
    }));
    Object.assign(installed.layout, { strips, wiring, patchBoard });
    Object.assign(online.layout, { wiring, patchBoard });
  }
  installed.origin = { kind: 'card-partial', cardId: MANDALA_CARD, at: 1 };
  installed.devices.standaloneController.defaultLook.patternId = 'plasma';
  installed.devices.standaloneController.led.brightnessLimit = 0.53;
  const receipt = { cardId: MANDALA_CARD, projectRevision: cardState('installed-different').projectRevision, at: 2 };
  const records = [installed, { ...installed, cardBinding: receipt }].map((project, index) => ({
    id: 'partial-' + index, name: project.name, createdAt: 1, updatedAt: 1,
    projectVersion: project.version, project: migrateProject(project),
  }));
  await page.addInitScript(rows => {
    if (window.top !== window || localStorage.getItem('lw_project_library_v1')) return;
    localStorage.setItem('lw_project_library_v1', JSON.stringify({ version: 1, records: rows }));
  }, records);
  const onCard = structuredClone(installed);
  if (artwork === 'card') onCard.layout = structuredClone(online.layout);
  const { cards, library } = await studio(page, baseURL!, {
    installedMandala: cardProjectFingerprint(onCard), mandalaDocument: online, mandalaBackup: onCard, durablePair: true,
    mandalaRevision: receipt.projectRevision,
    realTiming: defaultTimingName() === 'real',
  });
  const original = structuredClone(library.projects.get('c-mandala'));
  const readCopies = () => page.evaluate(id => JSON.parse(localStorage.getItem('lw_project_library_v1')!).records
    .filter((row: any) => row.project.id === id).sort((a: any, b: any) => a.id.localeCompare(b.id)), installed.id);
  const before = await readCopies();
  expect(before).toHaveLength(2);
  const openInstalled = async () => {
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await press(page, MANDALA_CARD);
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
    await expect.poll(() => openId(page)).toBe(installed.id);
    if (artwork !== 'none') {
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3')!).layout.svgText))
        .toBe(online.layout.svgText);
      await expect(page.locator('[data-strip-hit="strip-1"]').first()).toHaveAttribute('d', online.layout.strips[0].pathData);
    }
    const opened = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3')!));
    const hw = opened.devices.standaloneController;
    expect([opened.origin?.kind, opened.origin?.cardId, hw.defaultLook.patternId, hw.led.brightnessLimit])
      .toEqual(['card-partial', MANDALA_CARD, 'plasma', 0.53]);
    const rows = await readCopies();
    for (const row of before) expect(rows.find((item: any) => item.id === row.id)).toEqual(row);
    return rows;
  };
  expect(await openInstalled()).toEqual(before);
  async function returnAfterReload() {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await press(page, TREE_CARD);
    await expect.poll(() => openId(page)).toBe(tree.id);
    return openInstalled();
  }
  const first = await returnAfterReload();
  if (artwork === 'none') expect(first).toEqual(before);
  else {
    // The original browser records are both missing the artwork. A switch
    // after reload must keep the complete drawing once, without more forks.
    const added = first.filter((row: any) => !before.some((item: any) => item.id === row.id));
    expect(added.map((row: any) => row.project.layout.svgText)).toEqual([online.layout.svgText]);
    expect(added[0].project.devices.standaloneController.led.brightnessLimit).toBe(0.53);
    expect(added[0].project.devices.standaloneController.defaultLook.patternId).toBe('plasma');
    expect(await returnAfterReload()).toEqual(first);
  }
  expect(library.projects.get('c-mandala')).toEqual(original);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
  expect(cards.tree.frames.length + cards.mandala.frames.length).toBe(0);
});

for (const clean of [true, false]) test('a deliberate card switch views the installed layout without choosing among edited same-ID copies, clean=' + clean, async ({ page, baseURL }) => {
  if (physicalCardAllowed || !baseURL || !isLoopbackHost(new URL(baseURL).hostname)) throw Error('Local practice cards only');
  await page.context().route('**/*', route => route.abort('connectionrefused'));
  await page.context().routeWebSocket('**/*', socket => socket.close());
  const drawing = createDefaultProject();
  drawing.id = mandala.id;
  drawing.name = mandala.name;
  drawing.layout.starterPending = false;
  drawing.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><circle cx="30" cy="30" r="25"/></svg>';
  drawing.devices.standaloneController.defaultLook.patternId = 'aurora';
  drawing.devices.standaloneController.led.brightnessLimit = 0.45;
  const installed = structuredClone(drawing);
  installed.layout.svgText = null;
  installed.devices.standaloneController.defaultLook.patternId = 'plasma';
  installed.devices.standaloneController.led.brightnessLimit = 0.53;
  installed.origin = { kind: 'card-partial', cardId: MANDALA_CARD, at: 1 };
  installed.cardBinding = { cardId: MANDALA_CARD, projectRevision: 18, at: 1 };
  const copies = [5, 4, 3, 2, 1].map(index => {
    const local = structuredClone(installed);
    if (index >= 4) {
      delete local.cardBinding;
      local.origin.at = index;
      if (index === 5) local.layout.svgText = '';
    } else if (index === 3) local.devices.standaloneController.defaultLook.patternId = 'fire';
    else {
      local.cardBinding.projectRevision = 20;
      local.layout.svgText = drawing.layout.svgText.replace('25', String(index));
    }
    return { id: 'browser-' + index, name: local.name, createdAt: index === 5 && clean ? index + 1 : 1, updatedAt: index + 1,
      projectVersion: local.version, project: migrateProject(local) };
  });
  const fingerprint = cardProjectFingerprint(installed);
  expect(fingerprint).toBeTruthy();
  expect(copies.map(row => cardProjectFingerprint(row.project) === fingerprint)).toEqual([true, true, false, true, true]);
  await page.addInitScript(rows => {
    if (window.top === window && !localStorage.getItem('lw_project_library_v1')) {
      localStorage.setItem('lw_project_library_v1', JSON.stringify({ version: 1, records: rows }));
    }
  }, copies);
  const { cards, library } = await studio(page, baseURL, {
    hash: '#screen=card&section=overview', installedMandala: fingerprint, mandalaDocument: drawing,
    mandalaBackup: installed, mandalaRevision: 20, durablePair: true, realTiming: true,
  });
  const online = structuredClone(library.projects.get('c-mandala'));
  const stored = structuredClone(cards.mandala.state.projectStore);
  const local = () => page.evaluate(id => JSON.parse(localStorage.getItem('lw_project_library_v1')!).records
    .filter((row: any) => row.project.id === id), installed.id);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const before = await local();
  expect(before).toHaveLength(5);
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
  await expect.poll(() => openId(page)).toBe(installed.id);
  const opened = await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3')!));
  const hw = opened.devices.standaloneController;
  expect([opened.origin?.kind, opened.origin?.cardId, Boolean(opened.layout.svgText), hw.defaultLook.patternId, hw.led.brightnessLimit])
    .toEqual(['card-partial', MANDALA_CARD, false, 'plasma', 0.53]);
  await expect(page.getByTestId('card-draft-difference')).toHaveText('Playback matches. This copy lacks the original artwork.');
  expect(await local()).toEqual(before);
  const leave = async () => {
    await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await press(page, TREE_CARD);
    await expect.poll(() => openId(page)).toBe(tree.id);
    const rows = await local();
    expect(rows).toHaveLength(clean ? 5 : 6);
    for (const saved of before) expect(rows.find((r: any) => r.id === saved.id)).toEqual(saved);
    return rows;
  };
  const first = await leave();
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await press(page, MANDALA_CARD);
  await expect.poll(() => openId(page)).toBe(installed.id);
  await expect(page.getByTestId('card-draft-difference')).toHaveText('Playback matches. This copy lacks the original artwork.');
  expect(await leave()).toEqual(first);
  expect(library.projects.get('c-mandala')).toEqual(online);
  expect(cards.mandala.state.projectStore).toEqual(stored);
  expect([cards.tree, cards.mandala].flatMap(card => card.requests.filter(r =>
    r.method === 'POST' && r.path !== '/api/owner/capability'))).toEqual([]);
  expect(cards.tree.frames.length + cards.mandala.frames.length).toBe(0);
});

async function recoverPartialWithOlderCopies(page: Page, baseURL: string | undefined, preview = false) {
  if (physicalCardAllowed || !baseURL || !isLoopbackHost(new URL(baseURL).hostname)) throw Error('Local practice cards only');
  await page.context().route('**/*', route => route.abort('connectionrefused'));
  await page.context().routeWebSocket('**/*', socket => socket.close());
  const drawing = createDefaultProject();
  drawing.id = mandala.id;
  drawing.name = mandala.name;
  drawing.layout.starterPending = false;
  drawing.layout.svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><circle cx="30" cy="30" r="25"/></svg>';
  drawing.devices.standaloneController.defaultLook.patternId = 'aurora';
  drawing.devices.standaloneController.led.brightnessLimit = 0.45;
  const installed = structuredClone(drawing);
  installed.devices.standaloneController.defaultLook.patternId = 'plasma';
  installed.devices.standaloneController.led.brightnessLimit = 0.53;
  if (preview) {
    // Playwright defaults to the legacy inspector. The owner editor offers
    // GPIO rows on a recovered partial and previews the comp with frames.
    await page.addInitScript(() => localStorage.setItem('lw_layout_owner_mode', '1'));
    // Make both designs previewable on the same wires. A wiring mismatch
    // would independently suppress frames and conceal an inherited grant.
    const { layout } = drawing;
    layout.groupings = playWholeLook(normalizeGroupings({ activeId: 'g1', groupings: [
      { id: 'g1', name: 'Rings', layers: [{ id: 'rings', name: 'Rings', children: layout.strips.map(strip => ({ stripId: strip.id })) }] },
    ] }, layout.strips), 'g1', { swatchId: 'aurora' });
  }
  const fingerprint = cardProjectFingerprint(installed);
  expect(fingerprint).toBeTruthy();
  expect(fingerprint).not.toBe(cardProjectFingerprint(drawing));

  // An older recovery already names the same card and revision. A title,
  // project ID or card binding alone cannot tell these three copies apart.
  const older = structuredClone(drawing);
  older.layout.svgText = null;
  older.devices.standaloneController.defaultLook.patternId = 'fire';
  older.origin = { kind: 'card-partial', cardId: MANDALA_CARD, at: 1 };
  older.cardBinding = { cardId: MANDALA_CARD, projectRevision: 18, at: 1 };
  const records = [older, drawing].map((project, index) => ({
    id: 'prior-' + index, name: project.name, createdAt: 1, updatedAt: 1,
    projectVersion: project.version, project: migrateProject(project),
  }));
  await page.addInitScript(rows => {
    if (window.top === window && !localStorage.getItem('lw_project_library_v1')) {
      localStorage.setItem('lw_project_library_v1', JSON.stringify({ version: 1, records: rows }));
    }
  }, records);
  const { cards, library } = await studio(page, baseURL, {
    hash: '#screen=pattern', installedMandala: fingerprint, mandalaDocument: drawing,
    mandalaBackup: drawing, durablePair: true, realTiming: true,
  });
  const original = structuredClone(library.projects.get('c-mandala'));
  const stored = structuredClone(cards.mandala.state.projectStore);
  Object.assign(cards.mandala.state, { currentId: 'plasma', currentIndex: 1, brightnessLimit: 0.53, projectRevision: 18 });
  if (preview) {
    const outputs = cardProjectConfig(drawing)?.led.outputs;
    expect(outputs).toHaveLength(1);
    Object.assign(cards.mandala.state, { pin: outputs[0].pin, pixels: outputs[0].pixels });
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
  const settings = async () => {
    await button('Card').click();
    await button('Card settings').click();
  };
  const select = async (id: string, project: string) => {
    await expect(tab(page, id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
    await expect.poll(() => openId(page)).toBe(project);
  };
  const snapshot = () => page.evaluate(() => {
    const read = (key: string) => JSON.parse(localStorage.getItem(key) || '{}');
    const copies = ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(key => {
      const project = read(key);
      const hardware = project.devices.standaloneController;
      return { id: project.id, origin: project.origin?.kind, card: project.cardBinding?.cardId,
        revision: project.cardBinding?.projectRevision, artwork: Boolean(project.layout.svgText),
        strips: project.layout.strips, pattern: hardware.defaultLook.patternId, limit: hardware.led.brightnessLimit };
    });
    const rows = read('lw_project_library_v1').records.filter((row: any) => row.project.id === copies[0].id);
    return { copies, rows, installation: read('lw_project_lifecycle_v1').installation };
  });

  const switches = () => page.evaluate(() =>
    (JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}').recent || [])
      .filter((event: any) => event.kind === 'switch' && event.step !== 'start' && event.step !== 'waiting')
      .map((event: any) => [event.step, event.code]));
  await select(MANDALA_CARD, mandala.id);
  await expect(page.getByTestId('installed-project-chip')).toHaveText('Draft kept separately');
  await settings();
  await expect.poll(switches).toEqual([['draft', 'mismatch']]);
  const refused = await page.evaluate(() => JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1')!).recent
    .find((event: any) => event.kind === 'switch' && event.step === 'draft'));
  expect(refused).toMatchObject({ tabReason: 'layout-differs', tabCopies: 2, tabMatches: 0 });
  await page.getByTestId('installed-project-open').click();
  const match = 'Playback matches. This copy lacks the original artwork.';
  await expect(page.getByTestId('card-draft-difference')).toHaveText(match);
  const before = await snapshot();
  expect(before.copies[0]).toMatchObject({ origin: 'card-partial', card: MANDALA_CARD, revision: 18,
    artwork: false, pattern: 'plasma', limit: 0.53 });
  expect(before.installation.projectFingerprint).toBe(fingerprint);
  expect(before.installation.studioFingerprint).not.toBe(fingerprint);
  expect(before.rows).toHaveLength(3);
  await button('Patterns').click();
  return { cards, library, original, stored, button, settings, select, snapshot, switches, before, match };
}

test('a tab returns to the verified reconstruction when the same drawing has older browser, online and layout copies', async ({ page, baseURL }) => {
  const { cards, library, original, stored, button, settings, select, snapshot, switches, before, match } = await recoverPartialWithOlderCopies(page, baseURL);
  await settings();
  await select(TREE_CARD, tree.id);
  await button('Patterns').click();
  // The other practice card starts with installed-different as well.
  // Its online project ID is right, but its playback fingerprint is not.
  await expect(page.getByTestId('installed-project-chip')).toHaveText('Draft kept separately');
  await select(MANDALA_CARD, mandala.id);
  await expect(page.getByTestId('installed-project-chip')).toHaveText('On the card · Partial copy');
  await settings();
  await expect(page.getByTestId('card-draft-difference')).toHaveText(match);
  await expect.poll(switches).toEqual([['draft', 'mismatch'], ['draft', 'mismatch'], ['ok', 'opened']]);
  expect(await snapshot()).toEqual(before);
  expect(library.projects.get('c-mandala')).toEqual(original);
  expect(cards.mandala.state.projectStore).toEqual(stored);
  expect([cards.tree, cards.mandala].flatMap(card => card.requests.filter(r =>
    r.method === 'POST' && r.path !== '/api/owner/capability'))).toEqual([]);
  expect(cards.tree.frames.length + cards.mandala.frames.length).toBe(0);
});

test('a live grant cannot preview a different same-ID draft on passive tab return', async ({ page, baseURL }) => {
  const { cards, library, original, stored, button, settings, select, snapshot, before } =
    await recoverPartialWithOlderCopies(page, baseURL, true);
  const card = cards.mandala;
  const control = page.getByTestId('controller-menu');
  const follow = page.getByTestId('piece-status');
  await control.click();
  await page.getByTestId('controller-claim').click();
  await expect(control).toHaveAttribute('data-state', 'owned');
  await page.getByTestId('controller-panel').getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => card.frames.length, { timeout: 12_000 }).toBeGreaterThan(1);
  await settings();
  await expect.poll(() => card.requests.some(r => r.path === '/api/stream/stop')).toBe(true);
  await select(TREE_CARD, tree.id);
  await button('Patterns').click();

  // Only the saved browser copy changes while the other card is open.
  // The original grant, runtime, stale layout and online drawing remain.
  const sources = before.rows.filter((r: any) => r.project.origin?.kind === 'card-partial'
    && r.project.devices.standaloneController.led.brightnessLimit === 0.53);
  expect(sources).toHaveLength(1);
  const expires = await page.evaluate(({ key, id }) => {
    const store = JSON.parse(localStorage.getItem('lw_project_library_v1')!);
    const row = store.records.find((r: any) => r.id === key);
    row.project.devices.standaloneController.led.brightnessLimit = 0.41;
    row.updatedAt = Date.now();
    localStorage.setItem('lw_project_library_v1', JSON.stringify(store));
    return JSON.parse(localStorage.getItem('lw_card_controller_v1:' + id)!).expiresAt;
  }, { key: sources[0].id, id: MANDALA_CARD });
  const frames = card.frames.length;
  const start = card.requests.length;
  await select(MANDALA_CARD, mandala.id);
  await expect(page.getByTestId('installed-project-chip')).toHaveText('Draft kept separately');
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'aurora');
  const draft = await snapshot();
  expect(draft.copies[0]).toMatchObject({ id: mandala.id, artwork: true, pattern: 'aurora', limit: 0.45 });
  expect(draft.installation).toBeFalsy();
  await page.waitForTimeout(2_000); // Give the automatic preview several real frame intervals.
  expect(expires).toBeGreaterThan(Date.now());
  expect(card.frames).toHaveLength(frames);
  expect(card.requests.slice(start).filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  await expect(follow).not.toHaveAttribute('data-follow', 'follows');
  expect(library.projects.get('c-mandala')).toEqual(original);

  // A deliberate choice can still preview on this card alone.
  await page.getByTestId('pattern-tile-ocean').click();
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'ocean');
  await expect.poll(() => card.frames.length, { timeout: 12_000 }).toBeGreaterThan(frames + 1);
  await expect(follow).toHaveAttribute('data-follow', 'follows');
  expect(card.requests.filter(r => r.method === 'POST' && !r.path.startsWith('/api/stream/') && r.path !== '/api/owner/capability')).toEqual([]);
  expect(card.state.projectStore).toEqual(stored);
  expect(card.state.projectFingerprint).toBe(before.installation.projectFingerprint);
  expect(cards.tree.frames).toHaveLength(0);
  expect(cards.tree.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('a late second card is found on startup before the ordinary poll without stealing the editor', async ({ page, baseURL }, info) => {
  test.setTimeout(65_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  const active = tab(page, TREE_CARD);
  const other = tab(page, MANDALA_CARD);
  await expect(other).toHaveAttribute('data-dot', 'on', { timeout: 16_000 });
  const both = [cards.tree, cards.mandala];
  const baseline = both.map(card => ({ requests: card.requests.length, frames: card.frames.length }));
  const passive = () => both.forEach((card, i) => {
    expect(card.frames.length).toBe(baseline[i].frames);
    expect(card.requests.slice(baseline[i].requests)
      .filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toEqual([]);
  });

  // The same profile reopens while Wi-Fi is coming up. Gate replies on
  // actual reads so the two misses are deterministic even on a slow host.
  let activeReady = false, otherReady = false;
  let activeMiss = false, otherMiss = false, activeReturned = false, secondMiss = false;
  let freshReads = 0;
  // The library's catch-all /api fixture would otherwise return its own
  // HTTP 404 for a missing local name. Here no card answers that name.
  await page.route(url => url.hostname === 'lightweaver-ee68.local' && url.pathname === '/api/status',
    route => route.abort('connectionrefused'));
  await page.route(url => [TREE_HOST, MANDALA_HOST].includes(url.hostname) && url.pathname === '/api/status', route => {
    const host = new URL(route.request().url()).hostname;
    if (host === TREE_HOST) {
      if (activeReady) { activeReturned = true; return route.fallback(); }
      activeMiss = true;
    } else {
      if (otherReady) { freshReads++; return route.fallback(); }
      otherMiss = true;
      if (activeReturned) secondMiss = true;
    }
    return route.abort('connectionrefused');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => activeMiss && otherMiss, { timeout: 10_000 }).toBe(true);
  // Leave the network unavailable through the first scheduled reads,
  // including those from loading the account's list of cards.
  await page.waitForTimeout(3_800);
  activeReady = true;
  await expect(active).toHaveAttribute('data-dot', 'on', { timeout: 18_000 });
  await expect.poll(() => secondMiss, { timeout: 6_000 }).toBe(true);
  await inspectAwayNeon(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'More cards' })).toHaveCount(0);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  // The inactive card becomes ready later, after any reads already
  // triggered by returning to the first project have completed.
  await page.waitForTimeout(1_700);
  otherReady = true;
  await expect(other).toHaveAttribute('data-dot', 'on', { timeout: 10_000 });
  await expect(page.getByTestId('card-tabs-more')).toHaveCount(0);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  expect(await openId(page)).toBe(tree.id);
  expect(freshReads).toBe(1);
  passive();
  await page.screenshot({ path: info.outputPath('late-card-ready.png') });
  await press(page, MANDALA_CARD);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon', { timeout: 15_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await expect(menu(page)).not.toBeVisible();
  passive();
  await page.screenshot({ path: info.outputPath('late-card-open.png') });
});

test('a pending Wi-Fi join cannot take live controls from Sky after a reload', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  const spirit = tab(page, MANDALA_CARD);
  await expect(spirit).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  Object.assign(cards.mandala.state, { stationIp: MANDALA_HOST, wifiHandoffGeneration: 9 });
  const replies = () => cards.mandala.requests.filter(req => req.path === '/api/status').length;
  const before = replies();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 28_000 });
  await expect.poll(replies, { timeout: 16_000 }).toBeGreaterThan(before);
  await page.waitForTimeout(1250);
  await shot(page, '29-pending-wifi');
  await expect.soft(spirit).not.toHaveAttribute('data-dot', 'on', { timeout: 1000 });
  await press(page, MANDALA_CARD);
  await expect.soft(menu(page)).toContainText(/wi-fi|not finished|still joining|check again/i, { timeout: 6000 });
  await shot(page, '30-pending-wifi-chosen');
  await expect.soft(page.getByTestId('project-on-card')).toHaveText('on Oxygen', { timeout: 1200 });
  expect.soft(await openId(page)).toBe(tree.id);
  expect(cards.mandala.requests.filter(req => req.method === 'POST' && req.path !== '/api/owner/capability')).toHaveLength(0);
  await expect.soft(menu(page)).toContainText('still joining Wi-Fi', { timeout: 1500 });
  // Finish the join on the new status request. Finishing ahead of the
  // click can hide the button. Finishing after it can miss the reply.
  const retry = menu(page).getByRole('button', { name: 'Check again' });
  await expect(retry).toBeEnabled();
  await page.route(url => url.hostname === MANDALA_HOST && url.pathname === '/api/status', route => {
    cards.mandala.state.wifiHandoffGeneration = 0;
    return route.fallback();
  }, { times: 1 });
  await retry.click({ timeout: 5000 });
  await expect(spirit).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  await page.keyboard.press('Escape');
  await press(page, MANDALA_CARD);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon', { timeout: 15_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

test('five switches from Patterns send each look only to the chosen card, with no save or reconnect press', async ({ page, baseURL }, info) => {
  test.setTimeout(135_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, linked: true, hash: '#screen=pattern' });
  const looks = (card: typeof cards.tree) => card.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)
    .map(r => r.body.patternId);
  const sent = { tree: [] as string[], mandala: [] as string[] };
  const timings: string[] = ['Practice card,Pattern,Switch and open (ms),Press through confirmation (ms),Before tab click (ms),Click through open (ms)'];
  // A stalled browser can spend most of a switch waiting for the target
  // to become clickable. Capture the actual tab click separately from the
  // time to load the chosen project and confirm the next pattern.
  await page.evaluate(() => {
    document.addEventListener('click', event => {
      if (event.isTrusted && (event.target as Element)?.closest('.ct-tab .ct-main')) {
        (window as any).__lastPracticeTabClick = Date.now();
      }
    }, true);
  });
  for (const [who, pattern] of [
    ['mandala', 'plasma'], ['tree', 'fire'], ['mandala', 'aurora'], ['tree', 'plasma'], ['mandala', 'fire'],
  ] as const) {
    const spirit = who === 'mandala';
    const id = spirit ? MANDALA_CARD : TREE_CARD;
    await expect(tab(page, id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    const started = Date.now();
    await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('project-on-card')).toHaveText(spirit ? 'on Neon' : 'on Oxygen');
    await expect.poll(() => openId(page)).toBe(spirit ? mandala.id : tree.id);
    const changed = Date.now();
    await page.getByTestId('pattern-tile-' + pattern).click({ timeout: 8_000 });
    sent[who].push(pattern);
    await expect.poll(() => looks(cards[who]), { timeout: 8_000 }).toEqual(sent[who]);
    await cards[who].waitForPlaying(pattern, 8_000);
    const confirmed = Date.now();
    const clicked = await page.evaluate(() => (window as any).__lastPracticeTabClick as number);
    expect(clicked).toBeGreaterThanOrEqual(started);
    expect(clicked).toBeLessThanOrEqual(changed);
    timings.push([spirit ? 'Neon' : 'Oxygen', pattern, changed - started, confirmed - changed,
      clicked - started, changed - clicked].join(','));
    expect.soft(changed - started, `${who} switch, including ${clicked - started}ms before click`).toBeLessThan(8_000);
    expect.soft(confirmed - changed, `${who} confirmation of ${pattern}`).toBeLessThan(8_000);
    expect(looks(cards.tree)).toEqual(sent.tree);
    expect(looks(cards.mandala)).toEqual(sent.mandala);
    expect(configWrites(cards.tree)).toEqual([]);
    expect(configWrites(cards.mandala)).toEqual([]);
  }
  await shot(page, '12-switched-five');
  await writeFile(info.outputPath('practice-switch-times.csv'), timings.join('\n') + '\n');
});

test('a delayed Patterns connection check cannot displace a newer All selection', async ({ page, baseURL }, info) => {
  // The hosted fixture loads more scripts than Chrome keeps in its initial
  // resource timing buffer. Keep the real module URL, including any Vite key.
  await page.addInitScript(() => performance.setResourceTimingBufferSize(4096));
  const { cards } = await studio(page, baseURL!, { linked: true, installedTogether: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await expect(page.getByTestId('pattern-tile-plasma')).toBeVisible();
  // As in the first-tap tests, lose the cached route and hold only the
  // HTTPS route check. Other status reads and All together stay available.
  await page.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map(e => e.name)
      .find(u => new URL(u).pathname === '/src/lib/cardTransport.js');
    if (!url) throw new Error('No card transport module');
    (await import(url)).revokeActiveCardTransportAuthority();
  });
  let release: (() => void) | undefined;
  await page.route(url => url.hostname === TREE_HOST && url.pathname === '/api/status', async route => {
    const r = route.request();
    if (!release && r.method() === 'GET' && r.headers()['accept'] === 'application/json') {
      release = cards.tree.holdNextReply('/api/status');
    }
    await route.fallback();
  });
  const commands = () => [cards.tree, cards.mandala].map(card => card.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)
    .map(r => r.body.patternId));
  const projects = page.getByRole('dialog', { name: 'Projects' });
  const panel = page.getByTestId('place-panel');
  const start = Date.now();
  try {
    await page.getByTestId('pattern-tile-plasma').click();
    await expect.poll(() => Boolean(release), { timeout: 2_000, intervals: [25] }).toBe(true);
    expect(commands()).toEqual([[], []]);
    await page.getByTestId('topbar-brand').click();
    await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await projects.getByRole('button', { name: 'All together' }).click();
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 3_000 });
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Fire' }).click();
    await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.', { timeout: 3_000 });
    expect(commands()).toEqual([['fire'], ['fire']]);
    expect(Date.now() - start, 'Group press must finish before the 4 s probe timeout').toBeLessThan(4000);
  } finally {
    release?.();
  }
  await page.waitForTimeout(2_000);
  await page.screenshot({ path: info.outputPath('later-group-fire.png') });
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await projects.getByRole('button', { name: 'Close Projects' }).click();
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: info.outputPath('earlier-plasma-probe.png') });
  expect.soft(commands()).toEqual([['fire'], ['fire']]);
  expect.soft([cards.tree.state.currentId, cards.mandala.state.currentId]).toEqual(['fire', 'fire']);
  await expect(page.getByTestId('pattern-tile-fire')).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 });
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

test('Patterns to All together and back keeps both choices through a quiet period without an extra command', async ({ page, baseURL }, testInfo) => {
  const quietMs = defaultTimingName() === 'real' ? 300_000 : 5_000;
  // A stale pending Plasma edit must not come back two minutes after
  // closing the wall and replace the more recent group selection.
  const editorMs = defaultTimingName() === 'real' ? 150_000 : 0;
  test.setTimeout(quietMs + editorMs + 90_000);
  const { cards } = await studio(page, baseURL!, {
    linked: true, installedTogether: true, hash: '#screen=pattern', realTiming: true,
  });
  const pair = [cards.tree, cards.mandala];
  const looks = () => pair.map(card => card.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)
    .map(r => r.body.patternId));
  const edited = (id: string) => expect(tab(page, id)).toHaveAttribute('data-edited', 'true');
  const now = () => pair.map(card => card.state.currentId);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await press(page, MANDALA_CARD);
  await edited(MANDALA_CARD);
  await page.getByTestId('pattern-tile-plasma').click();
  await cards.mandala.waitForPlaying('plasma', 8_000);
  expect(looks()).toEqual([[], ['plasma']]);
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 20_000 });
  const pick = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name }).click();
  const target = (name: string) => panel.getByTestId('place-chooser').getByRole('radio', { name, exact: true }).click();
  await target('All');
  await pick('Fire');
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  expect(now()).toEqual(['fire', 'fire']);
  await page.screenshot({ path: testInfo.outputPath('together-from-patterns.png') });
  await target('1, Left, Tree');
  await pick('Plasma');
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on Tree.');
  expect(now()).toEqual(['plasma', 'fire']);
  await target('2, Right, Mandala');
  await pick('Aurora');
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on Mandala.');
  const expected = [['fire', 'plasma'], ['plasma', 'fire', 'aurora']];
  const verifyChoices = () => {
    expect(looks()).toEqual(expected);
    expect(now()).toEqual(['plasma', 'aurora']);
    for (const card of pair) expect(configWrites(card)).toEqual([]);
  };
  verifyChoices();
  const started = Date.now();
  while (Date.now() - started < quietMs) {
    await page.waitForTimeout(2_500);
    verifyChoices();
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
    await expect(panel.getByTestId('place-playing')).toHaveText('Playing Aurora on Mandala');
  }
  await target('All');
  await expect(panel.getByTestId('place-playing')).toContainText('different looks');
  await page.screenshot({ path: testInfo.outputPath('different-after-quiet.png') });
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await projects.getByRole('button', { name: 'Close Projects' }).click();
  await edited(MANDALA_CARD);
  await expect.poll(() => openId(page)).toBe(mandala.id);
  verifyChoices();
  await page.waitForTimeout(2_000);
  verifyChoices();
  await page.screenshot({ path: testInfo.outputPath('group-back-to-spirit.png') });
  // All together is a second controller in this same window. The latest
  // acknowledged command on Spirit is Aurora. The old Plasma tap must not
  // still be described as following the screen.
  const showsCardLook = async (playing: string, draft?: string) => {
    const status = page.getByTestId('physical-preview-status');
    const preview = page.getByTestId('pattern-piece-preview');
    await expect(status).not.toHaveText('Preview sent to card', { timeout: 2_000 });
    await expect(page.getByTestId('pattern-tile-' + playing)).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 });
    // Pick a new live look without rewriting a working draft. A label
    // saying Aurora over a Plasma render is also a failure.
    const actual = (await preview.getAttribute('data-preview-patterns'))!.split(',');
    const displayed = draft || actual[0];
    expect(new Set(actual)).toEqual(new Set([displayed]));
    await expect(page.getByTestId('pattern-preview-meta')).toContainText(new RegExp(displayed, 'i'));
    if (displayed !== playing) {
      await expect(status).toContainText(new RegExp(playing, 'i'));
      await expect(page.getByText('The piece follows your screen', { exact: true })).toHaveCount(0);
    }
  };
  await showsCardLook('aurora', 'plasma');
  verifyChoices();
  const backAt = Date.now();
  while (Date.now() - backAt < editorMs) {
    await page.waitForTimeout(5_000);
    verifyChoices();
    await showsCardLook('aurora', 'plasma');
  }
  await press(page, TREE_CARD);
  await edited(TREE_CARD);
  await expect.poll(() => openId(page)).toBe(tree.id);
  verifyChoices();
  await page.waitForTimeout(2_000);
  verifyChoices();
  await page.screenshot({ path: testInfo.outputPath('group-back-to-sky.png') });
  await showsCardLook('plasma');
  await page.getByTestId('pattern-tile-fire').click();
  await cards.tree.waitForPlaying('fire', 8_000);
  expect(looks()).toEqual([['fire', 'plasma', 'fire'], ['plasma', 'fire', 'aurora']]);
  expect(now()).toEqual(['fire', 'aurora']);
  for (const card of pair) expect(configWrites(card)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('back-to-sky.png') });
});

for (const missing of ['Tree', 'Mandala']) {
  test(`returning from a partial All updates only the card that confirmed Fire when ${missing} gave no confirmation`, async ({ page, baseURL }) => {
    test.setTimeout(80_000);
    const { cards } = await studio(page, baseURL!, {
      linked: true, installedTogether: true, hash: '#screen=pattern', realTiming: true,
    });
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await press(page, MANDALA_CARD);
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
    await page.getByTestId('pattern-tile-plasma').click();
    await cards.mandala.waitForPlaying('plasma', 8_000);
    await page.getByTestId('topbar-brand').click();
    const projects = page.getByRole('dialog', { name: 'Projects' });
    await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await projects.getByRole('button', { name: 'All together' }).click();
    const panel = page.getByTestId('place-panel');
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 20_000 });
    const spiritHeard = missing === 'Tree';
    let refused = 0;
    await page.route('**/api/exact/v1/control*', async route => {
      const request = route.request();
      if (request.method() !== 'POST' || new URL(request.url()).hostname !== (spiritHeard ? TREE_HOST : MANDALA_HOST)) {
        return route.fallback();
      }
      refused++;
      await route.fulfill({ json: { ok: true }, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Fire' }).click();
    await expect(panel.getByTestId('place-sentence')).toContainText(`Changed on 1 of 2. ${missing} did not confirm the change.`);
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await projects.getByRole('button', { name: 'Close Projects' }).click();
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
    await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
    const status = page.getByTestId('physical-preview-status');
    if (spiritHeard) {
      await expect(status).toContainText(/fire/i, { timeout: 4_000 });
      await expect(page.getByText('The piece follows your screen', { exact: true })).toHaveCount(0);
    } else {
      await expect(status).not.toContainText(/fire/i);
    }
    await expect(page.getByTestId('pattern-tile-' + (spiritHeard ? 'fire' : 'plasma'))).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('pattern-preview-meta')).toContainText('Plasma');
    await expect(page.getByTestId('pattern-piece-preview')).toHaveAttribute('data-preview-patterns', 'plasma,plasma,plasma');
    expect(refused).toBe(1);
    expect([cards.tree, cards.mandala].map(card => card.requests.filter(r => r.method === 'POST' && r.path === '/api/control' && r.body.patternId).map(r => r.body.patternId)))
      .toEqual(spiritHeard ? [[], ['plasma', 'fire']] : [['fire'], ['plasma']]);
    for (const card of [cards.tree, cards.mandala]) expect(configWrites(card)).toEqual([]);
  });
}

test('a tap while Spirit is loading cannot stream the still-visible Tree project to Spirit', async ({ page, baseURL }) => {
  test.setTimeout(65_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdRead('c-mandala');
  try {
    await press(page, MANDALA_CARD);
    await library.delayedReadStarted;
    await expect.poll(() => openId(page)).toBe(tree.id);
    const plasma = page.getByTestId('pattern-tile-plasma');
    await shot(page, '13-switching');
    if (await plasma.isVisible() && await plasma.isEnabled()) {
      // A blocking overlay also correctly prevents a tap while the new layout loads.
      const box = await plasma.boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    // Cover a real debounce and one complete delayed card command.
    await page.waitForTimeout(1_600);
    expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual([]);
    expect(configWrites(cards.mandala)).toEqual([]);
  } finally {
    library.releaseRead();
  }
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await page.getByTestId('pattern-tile-fire').click();
  await cards.mandala.waitForPlaying('fire', 8_000);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual(['fire']);
  expect(configWrites(cards.tree)).toEqual([]);
});

test('a failed Mandala load never leaves Spirit under the old Tree controls and the next switch can recover', async ({ page, baseURL }) => {
  test.setTimeout(80_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.projectReadFailures.push(503, 503, 503, 503);
  await press(page, MANDALA_CARD);
  await expect(menu(page)).toBeVisible({ timeout: 25_000 });
  await shot(page, '14-switch-failed');
  await expect.poll(() => openId(page)).toBe(tree.id);
  await page.keyboard.press('Escape');
  const plasma = page.getByTestId('pattern-tile-plasma');
  if (await plasma.isVisible() && await plasma.isEnabled()) {
    const box = await plasma.boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await page.waitForTimeout(1_600);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
  library.projectReadFailures.length = 0;
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 15_000 });
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await page.getByTestId('pattern-tile-fire').click();
  await cards.mandala.waitForPlaying('fire', 8_000);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual(['fire']);
  expect(configWrites(cards.tree)).toEqual([]);
});

test('a failed switch with Sky now unreachable cannot turn Tree into controls for Spirit', async ({ page, baseURL }) => {
  test.setTimeout(85_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.projectReadFailures.push(503, 503, 503, 503);
  cards.tree.silenceFor(70_000);
  await press(page, MANDALA_CARD);
  await expect.poll(() => library.projectReadFailures.length, { timeout: 20_000 }).toBeLessThan(4);
  await expect(menu(page)).toBeVisible({ timeout: 36_000 });
  await page.keyboard.press('Escape');
  await expect.poll(() => openId(page)).toBe(tree.id);
  const plasma = page.getByTestId('pattern-tile-plasma');
  if (await plasma.isVisible() && await plasma.isEnabled()) {
    const box = await plasma.boundingBox();
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await page.waitForTimeout(1_600);
  await shot(page, '15-switch-offline');
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
  expect(configWrites(cards.tree)).toEqual([]);
  await expect(page.getByTestId('piece-status')).not.toHaveAttribute('data-follow', 'follows');
});

for (const waitForSave of [true, false]) test('after two Spirit restarts and browser reloads the first pattern on each card stays on its own card ' + (waitForSave ? 'after saving' : 'on an immediate reload'), async ({ page, baseURL }) => {
  test.setTimeout(125_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  for (const [spiritLook, skyLook] of [['plasma', 'fire'], ['fire', 'aurora']]) {
    cards.mandala.reboot();
    const oldSky = cards.tree.state.currentId;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await press(page, MANDALA_CARD);
    await expect(page.getByTestId('project-on-card')).toHaveText('on Neon', { timeout: 15_000 });
    await page.getByTestId('pattern-tile-' + spiritLook).click();
    await cards.mandala.waitForPlaying(spiritLook, 8_000);
    expect(cards.tree.state.currentId).toBe(oldSky);
    await press(page, TREE_CARD);
    await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen', { timeout: 15_000 });
    await page.getByTestId('pattern-tile-' + skyLook).click();
    await cards.tree.waitForPlaying(skyLook, 8_000);
    if (waitForSave) await expect(page.getByTestId('project-online-status')).toHaveText('Saved online', { timeout: 15_000 });
    expect(cards.mandala.state.currentId).toBe(spiritLook);
    expect(configWrites(cards.tree)).toEqual([]);
    expect(configWrites(cards.mandala)).toEqual([]);
  }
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
  await expect(page.getByTestId('card-menu-confirm')).toContainText('Neon will play Tree instead of Mandala. Mandala stays saved');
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
  await expect(page.getByRole('heading', { name: 'Neon', level: 1 })).toBeVisible();
  await shot(page, '9-light-check');
  expect(configWrites(cards.tree)).toEqual([]);
});

test('if Spirit changes after the put prompt, cancelling the failed swap cannot leave Sky controls on Spirit', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-put').click();
  await expect(page.getByTestId('card-menu-confirm')).toContainText('Neon will play Tree instead of Mandala');
  Object.assign(cards.mandala.state, {
    projectId: 'lwproj-unexpected', projectName: 'Another design', projectFingerprint: 'd'.repeat(64),
    projectRevision: 3, bootId: 'after-another-install',
  });
  await page.getByTestId('card-menu-put-confirm').click();
  await expect(menu(page)).toContainText(/project on this card changed|piece on this card changed|card changed/i, { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect.poll(() => openId(page)).toBe(tree.id);
  const plasma = page.getByTestId('pattern-tile-plasma');
  if (await plasma.isVisible() && await plasma.isEnabled()) await plasma.click();
  await page.waitForTimeout(1_600);
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual([]);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  await cards.tree.waitForPlaying('plasma', 8_000);
});

test('a background search must not take Spirit back to Sky during the wiring restart', async ({ page, baseURL }, info) => {
  test.setTimeout(95_000);
  await page.clock.install();
  const { cards } = await studio(page, baseURL!, { linked: true, trackWiring: true });
  const spirit = tab(page, MANDALA_CARD);
  await expect(spirit).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-put').click();
  await expect(page.getByTestId('card-menu-confirm')).toContainText('Neon will play Tree instead of Mandala');
  let afterActivation: number | undefined;
  let readings = 0;
  // Make the five-second discovery timer expire between the two status
  // readings of the new boot. No identity or reply is injected.
  let paused = false;
  let resume!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  await page.route(url => url.hostname === MANDALA_HOST && url.pathname === '/api/status', async route => {
    if (route.request().method() === 'GET' && cards.mandala.state.wiringTestActive) {
      afterActivation ??= cards.tree.requests.length;
      if (++readings > 1) { paused = true; await blocked; }
    }
    await route.fallback();
  });
  try {
    await page.getByTestId('card-menu-put-confirm').click();
    await expect.poll(() => paused, { timeout: 25_000, intervals: [25, 50, 80] }).toBe(true);
    await page.clock.fastForward(5100);
    await page.waitForTimeout(950);
  } finally {
    resume();
  }
  await expect(page.getByTestId('wiring-test-confirm')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1400);
  await page.screenshot({ path: info.outputPath('wiring-restart-target.png') });
  await expect(page.getByRole('heading', { name: 'Neon', level: 1 })).toBeVisible({ timeout: 2200 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(MANDALA_CARD);
  // An active Tree preview must release its lease on the way out. Once
  // Spirit restarts, even a late startup search may no longer write to Sky.
  expect(afterActivation).toBeDefined();
  expect(cards.tree.requests.slice(afterActivation).filter(r => r.method === 'POST').map(r => r.path)).toEqual([]);
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala).map(r => r.path)).toEqual(['/api/wiring/candidate', '/api/wiring/activate']);
});

for (const timing of ['right away', 'after backup', 'during backup', 'foreign backup'] as const)
test('Spirit can take Tree, return to Mandala through Choose another, then reconnect with both names intact: ' + timing, async ({ page, baseURL }, info) => {
  test.setTimeout(220_000);
  const { cards, library } = await studio(page, baseURL!, { linked: true, realTiming: true, trackWiring: true });
  const waitForCopy = async (project: typeof tree) => {
    await expect.poll(() => cards.mandala.state.projectStore?.projectId, { timeout: 25_000 }).toBe(project.id);
    const copy = JSON.parse(cards.mandala.state.projectStore!.text);
    expect(copy.project.backup.kind).toBe('layout-only');
    expect(copy.project.name).toBe(project.name);
    expect(copy.project.layout.strips.map((s: any) => s.pixelCount)).toEqual(project.layout.strips.map(s => s.pixelCount));
  };
  // Finish this browser's own layout copy while the worker considers
  // the second prompt. The installed design itself has not changed.
  let releaseCopy!: () => void;
  let copying = false;
  if (timing === 'during backup') {
    const allowed = new Promise<void>(resolve => { releaseCopy = resolve; });
    await page.route(url => url.hostname === MANDALA_HOST && url.pathname.endsWith('/projects/commit'), async route => {
      if (route.request().method() === 'POST' && !copying) {
        copying = true;
        await allowed;
      }
      await route.fallback();
    });
  }
  const installed = async (project: typeof tree) => {
    await page.getByTestId('card-menu-put-confirm').click();
    // This is the practice card's wiring check, never an observation of real lights.
    const check = page.getByRole('button', { name: 'The lights look correct' });
    const refused = menu(page).getByText(/project on this card changed|piece on this card changed|card changed/i);
    await expect(check.or(refused).first()).toBeVisible({ timeout: 45_000 });
    if (await refused.isVisible()) await page.screenshot({ path: info.outputPath('refused-' + timing.replace(' ', '-') + '.png') });
    await expect(check).toBeVisible({ timeout: 1500 });
    await expect(page.getByRole('heading', { name: 'Neon', level: 1 })).toBeVisible();
    await check.click();
    await expect(page.getByText('Installed on card', { exact: true })
      .or(page.getByRole('button', { name: 'On the card · Installed project' })).first()).toBeVisible({ timeout: 45_000 });
    expect(cards.mandala.state.projectId).toBe(project.id);
    expect(cards.mandala.state.projectName).toBe(project.name);
    expect(configWrites(cards.tree)).toEqual([]);
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
    await expect(tab(page, MANDALA_CARD)).toContainText(project.name);
    await expect(tab(page, TREE_CARD)).toContainText('Tree');
  };
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-put').click();
  await expect(page.getByTestId('card-menu-confirm')).toContainText('Neon will play Tree instead of Mandala');
  expect(configWrites(cards.mandala)).toEqual([]);
  await installed(tree);
  if (timing === 'after backup' || timing === 'foreign backup') await waitForCopy(tree);
  const afterFirst = configWrites(cards.mandala).length;
  expect(afterFirst).toBeGreaterThan(0);
  // The active tab is itself the menu button. Only the other card has an arrow.
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
  await tab(page, MANDALA_CARD).locator('.ct-main').click({ timeout: 8_000 });
  await page.getByTestId('card-menu-choose').click({ timeout: 8_000 });
  await page.getByTestId('piece-picker').getByRole('button', { name: /Mandala/ }).click();
  await expect(page.getByTestId('card-menu-confirm')).toContainText('Neon will play Mandala instead of Tree');
  expect(configWrites(cards.mandala)).toHaveLength(afterFirst);
  if (timing === 'during backup') {
    try {
      await expect.poll(() => copying, { timeout: 12_000 }).toBe(true);
    } finally {
      releaseCopy();
    }
    await waitForCopy(tree);
  }
  if (timing === 'foreign backup') {
    // Same project, same boot and wiring. A different app changed the backup.
    // Only a matching, successful local commit may explain a new head.
    cards.mandala.state.projectStore!.head = 'c'.repeat(64);
    await page.getByTestId('card-menu-put-confirm').click();
    await expect(menu(page)).toContainText(/project on this card changed|piece on this card changed|card changed/i, { timeout: 15_000 });
    expect(configWrites(cards.mandala)).toHaveLength(afterFirst);
    expect(configWrites(cards.tree)).toEqual([]);
    expect(cards.mandala.state.projectId).toBe(tree.id);
    await page.screenshot({ path: info.outputPath('refused-foreign-backup.png') });
    return;
  }
  await installed(mandala);
  if (timing !== 'right away') await waitForCopy(mandala);
  await page.screenshot({ path: info.outputPath('restored-' + timing.replace(' ', '-') + '.png') });
  await expect.soft(page.getByTestId('card-holds')).toHaveCount(0, { timeout: 3000 });
  const afterRestore = configWrites(cards.mandala).length;
  expect(afterRestore).toBeGreaterThan(afterFirst);
  await page.reload({ waitUntil: 'domcontentloaded' });
  for (const [id, name] of [[TREE_CARD, 'Tree'], [MANDALA_CARD, 'Mandala']]) {
    await expect(tab(page, id)).toHaveAttribute('data-dot', 'on', { timeout: 30_000 });
    await expect(tab(page, id)).toContainText(name);
    await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
    await expect.poll(() => openId(page)).toBe(id === TREE_CARD ? tree.id : mandala.id);
  }
  expect(library.projects.get('c-tree')?.document.name).toBe('Tree');
  expect(library.projects.get('c-mandala')?.document.name).toBe('Mandala');
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toHaveLength(afterRestore);
});

test('a card tab warns when Spirit reports Mandala but Studio has no backup', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, { mandalaSaved: false, realTiming: true });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-put').click();
  const confirm = page.getByTestId('card-menu-confirm');
  await expect(confirm).toContainText('Mandala');
  await shot(page, '10-no-backup');
  await expect(confirm).not.toContainText('Mandala stays saved', { timeout: 1500 });
  await expect(confirm).toContainText(/no (confirmed )?copy of Mandala/i);
  await page.getByRole('button', { name: 'Keep Mandala' }).click();
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a manually linked offline Spirit stays on the bar without taking control from Sky', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, {
    linked: true, mandalaOn: false, mandalaRemembered: false, mandalaSaved: false, realTiming: true,
  });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'off', { timeout: 8_000 });
  await expect(tab(page, MANDALA_CARD)).toContainText('Neon');
  await expect(tab(page, MANDALA_CARD).locator('.ct-main')).not.toHaveAttribute('title', /(?:Mandala|Tree) is on it/);
  await expect(tab(page, MANDALA_CARD)).not.toHaveAttribute('data-edited', 'true');
  await press(page, MANDALA_CARD);
  await expect(menu(page)).toContainText('Check that it has power');
  await expect(page.getByTestId('card-menu-edit-anyway')).toHaveCount(0);
  await expect(page.getByTestId('card-menu-put')).toHaveCount(0);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  await expect.poll(() => openId(page)).toBe(tree.id);
  await shot(page, '11-linked-offline');
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('an unavailable account-only card stays in More cards while both local cards are shown', async ({ page, baseURL }, info) => {
  const { cards, library } = await studio(page, baseURL!, { extra: 1, accountOnlyName: 'Rhodium' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const more = page.getByTestId('card-tabs-more');
  await expect(more).toHaveText('1 more', { timeout: 8_000 });
  await expect(tab(page, 'lw-000000000010')).toHaveCount(0);
  for (const id of [TREE_CARD, MANDALA_CARD]) await expect(tab(page, id)).toBeInViewport();
  await more.click();
  const away = page.getByRole('dialog', { name: 'More cards' }).getByRole('button', { name: /Rhodium/ });
  await expect(away).toContainText('Not connected here');
  await page.screenshot({ path: info.outputPath('shop-and-account.png') });
  await away.click();
  await expect(menu(page)).toContainText('Rhodium');
  await expect(menu(page)).toContainText('lw-000000000010');
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  expect(library.accountCards.some(row => row.name === 'Rhodium')).toBe(true);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

test('a second card with a verified blank name keeps its browser label in the tab and picker after a blank restart', async ({ page, baseURL }) => {
  test.setTimeout(80_000);
  const { cards } = await studio(page, baseURL!, { extra: 1 });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await page.evaluate(({ id, host }) => {
    localStorage.setItem('lw_card_picker_card_v1:' + id, JSON.stringify({
      id, address: host, host, exactWrites: true, cardName: 'Spirit'
    }));
    localStorage.setItem('lw_card_picker_label_v1:' + id, 'Sodium');
  }, { id: MANDALA_CARD, host: MANDALA_HOST });
  Object.assign(cards.mandala.state, { bootId: 'boot-mandala-2', cardNameSupported: true, cardName: '' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 25_000 });
  await expect.soft(tab(page, MANDALA_CARD).locator('.ct-name')).toHaveText('Sodium', { timeout: 3_000 });
  await expect(tab(page, TREE_CARD).locator('.ct-name')).toHaveText('Oxygen');
  const offline = 'lw-000000000010';
  await expect(page.getByTestId('card-tabs-more')).toHaveText('1 more', { timeout: 20_000 });
  await page.getByTestId('card-tabs-more').click();
  const away = page.getByRole('dialog', { name: 'More cards' }).getByRole('button');
  await expect(away).toHaveAttribute('data-dot', 'off');
  await away.click();
  await expect(menu(page)).toContainText(offline);
  await page.getByTestId('card-menu-connect').click({ timeout: 6500 });
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  const row = picker.locator('[data-card-id="' + MANDALA_CARD + '"]');
  await expect(row.locator('.card-picker__facts strong')).toHaveText('Sodium', { timeout: 7500 });
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a card is renamed from its menu, also one Studio is not linked to, and the other names stay', async ({ page, baseURL }) => {
  await studio(page, baseURL!);
  await openMenu(page, MANDALA_CARD);
  await page.getByTestId('card-menu-rename').click();
  await page.getByTestId('card-menu-name').fill('Hall');
  await page.getByTestId('card-menu-name').press('Enter');
  await expect(tab(page, MANDALA_CARD)).toContainText('Hall');
  await expect(tab(page, TREE_CARD)).toContainText('Oxygen');
});

for (const local of [false, true]) test(local
  ? 'a locally remembered card with no power stays on the bar and opens its draft'
  : 'a card with no power is gray, says what to do, and its layout can still be edited', async ({ page, baseURL }) => {
  if (local) await page.addInitScript(({ id, host, projectId }) => {
    if (window.top !== window) return;
    localStorage.setItem('lw_card_picker_card_v1:' + id, JSON.stringify({
      id, address: host, host, projectId, exactWrites: true, lastSeenAt: new Date().toISOString(),
    }));
  }, { id: MANDALA_CARD, host: MANDALA_HOST, projectId: mandala.id });
  const { cards } = await studio(page, baseURL!, { mandalaOn: false });
  if (local) {
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'off');
    await expect(page.getByTestId('card-tabs-more')).toHaveCount(0);
    await press(page, MANDALA_CARD);
  } else {
    const away = await inspectAwayNeon(page);
    await away.click();
  }
  await expect(page.getByTestId('card-summary-id')).toHaveText(MANDALA_CARD);
  await expect(menu(page)).toContainText('Check that it has power');
  await expect(page.getByTestId('card-menu-connect')).toBeVisible();
  await expect(page.getByTestId('card-menu-put')).toHaveCount(0);
  await shot(page, local ? '5-no-power-local' : '5-no-power');
  await page.getByTestId('card-menu-edit-anyway').click();
  await expect.poll(() => openId(page), { timeout: 20_000 }).toBe(mandala.id);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'off');
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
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
  await expect(menu(page)).toContainText('Rhenium');
  await expect(menu(page)).toContainText('lw-000000000025');
});

test('after 118 card names the next two are Oxygen 2 and Neon 2 across reload and selection', async ({ page, baseURL }) => {
  test.setTimeout(75_000);
  const { cards } = await studio(page, baseURL!, { extra: 118, sameElement: true });
  const more = page.getByTestId('card-tabs-more');
  const list = page.getByRole('dialog', { name: 'More cards' });
  for (const [name, id] of [['Oxygen 2', 'lw-ff0000744f7c'], ['Neon 2', 'lw-ff0000754f7c']] as const) {
    if (name === 'Neon 2') await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tab(page, TREE_CARD).locator('.ct-name')).toHaveText('Oxygen');
    await expect(tab(page, MANDALA_CARD).locator('.ct-name')).toHaveText('Neon');
    await more.click();
    const all = page.locator('.ct-tab .ct-name, .ct-list strong');
    await expect(all).toHaveCount(120);
    const names = await all.allTextContents();
    expect(new Set(names).size).toBe(120);
    expect(names.filter(value => / \d+$/.test(value)).sort()).toEqual(['Neon 2', 'Oxygen 2']);
    await list.getByText(name, { exact: true }).click();
    await expect(menu(page)).toContainText(name);
    await expect(menu(page)).toContainText(id);
    expect(configWrites(cards.tree)).toHaveLength(0);
    expect(configWrites(cards.mandala)).toHaveLength(0);
  }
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

async function expectBothNames(page: Page) {
  await expect(page.getByTestId('card-tabs-more')).toHaveCount(0);
  for (const card of [TREE_CARD, MANDALA_CARD]) {
    const name = tab(page, card).locator('.ct-name');
    await expect(name).toBeInViewport({ ratio: 1 });
    await expect.poll(() => name.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  for (const control of ['studio-freshness', 'controller-menu', 'card-tabs-add']) {
    await expect(page.getByTestId(control)).toBeInViewport({ ratio: 1 });
  }
}

test('on a phone the tabs sit in the status line and the menu is a sheet from below', async ({ page, baseURL }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await studio(page, baseURL!, { hash: '#screen=layout' });
  // Two cards are both in sight beside the Studio number, never "1 more".
  await expect(tab(page, MANDALA_CARD)).toBeVisible();
  await expectBothNames(page);
  await page.screenshot({ path: info.outputPath('both-tabs-390.png') });
  await page.setViewportSize({ width: 320, height: 740 });
  await expectBothNames(page);
  await page.screenshot({ path: info.outputPath('both-tabs-320.png') });
  await page.setViewportSize({ width: 390, height: 844 });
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
async function keeping(page: any, baseURL: string, linked = false, durablePair = false, { localStudio = false, realTiming = false, guarded = false, mixedFirmware = false } = {}) {
  await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ ||= 600_000; });
  const mandalaDocument = durablePair ? piece('Mandala', 36, 'ring') : mandala;
  if (durablePair) {
    const layout = mandalaDocument.layout;
    layout.strips = layout.strips.slice(0, 1);
    layout.groupings = playWholeLook(normalizeGroupings({ activeId: 'g1', groupings: [
      { id: 'g1', name: 'By GPIO', layers: [{ id: 'p16', name: 'GPIO 16', children: [{ stripId: layout.strips[0].id }] }] },
    ] }, layout.strips), 'g1', { swatchId: 'ripple' });
  }
  const { cards, library } = await studio(page, baseURL!, { linked, installedTogether: linked, durablePair, mandalaDocument, trackWiring: durablePair, localStudio, realTiming, guarded, mixedFirmware });
  const quiet = (ms: number) => page.evaluate(value => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = value; }, ms);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const edited = async (id: string) => {
    await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 30_000 });
  };
  // Each design is saved to its own card once, by hand, as the first save always is.
  // The first install produces exactly one recovery copy. Its final commit can
  // arrive after the installed badge. Check the copy and count it separately
  // from any later automatic install, regardless of which reply arrived first.
  const checkCopy = async (card: any) => {
    const source = card === cards.tree ? tree : mandalaDocument;
    await expect.poll(() => card.state.projectStore?.projectId, { timeout: 25_000 }).toBe(source.id);
    const copy = JSON.parse(card.state.projectStore.text);
    expect(copy.project.backup.kind).toBe('layout-only');
    expect(copy.project.name).toBe(source.name);
    expect(copy.project.layout.strips.map((s: any) => s.pixelCount)).toEqual(source.layout.strips.map(s => s.pixelCount));
    expect(configWrites(card).filter((r: any) => r.path === '/api/projects/commit')).toHaveLength(1);
  };
  const firstSave = async (card: any, { waitForCopy = true } = {}) => {
    await page.getByTestId('layout-check-and-install').click();
    const correct = page.getByRole('button', { name: 'The lights look correct' });
    await expect(correct).toBeVisible({ timeout: 40_000 });
    await correct.click();
    // Answered at once after the card's restart, also on a card opened from its
    // tab. A finished first save says so, or already opens Patterns.
    await expect(page.getByText('Installed on card', { exact: true })
      .or(page.getByRole('button', { name: 'On the card · Installed project' })).first()).toBeVisible({ timeout: 40_000 });
    // A successful save is not a request for continuous editor control.
    // Reopening Layout stays passive until an input on the selected piece.
    const frames = () => card.requests.filter((r: any) => r.path === '/api/stream/frame').length;
    const atSave = frames();
    await page.evaluate(() => { window.location.hash = '#screen=layout'; });
    await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'viewing', { timeout: 40_000 });
    expect(frames()).toBe(atSave);
    const install = configWrites(card).filter((r: any) => r.path !== '/api/projects/commit');
    if (waitForCopy) await checkCopy(card);
    return install.length + 1;
  };
  const change = async (swatch: string, { follows = true } = {}) => {
    await page.getByTestId('mode-arrange').click();
    await page.getByTestId('layers-panel').locator('.lyr-scroll .lyr-row').first().click();
    await page.getByTestId(`pattern-swatch-${swatch}`).click();
    if (follows) await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows');
    else await expect(page.locator('[data-follow="follows"]')).toHaveCount(0);
  };
  return { cards, quiet, edited, firstSave, checkCopy, change, library };
}

// Both cards support the same stock patterns without listing them as
// installed owner looks. No storage, power or brightness command is needed.
test('All can play a verified built-in pattern with no common saved look', async ({ page, baseURL }, info) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { cards } = await studio(page, baseURL!, { linked: true, installedTogether: true, durablePair: true });
  const pair = [cards.tree, cards.mandala];
  for (const [index, card] of pair.entries()) {
    const id = index ? 'ring-only' : 'tree-only';
    Object.assign(card.state, { currentIndex: 0, currentId: id, patterns: [{ id, label: index ? 'Crown' : 'Branches' }] });
  }
  const starts = pair.map(c => c.requests.length);
  const before = pair.map(c => structuredClone(c.state.patterns));
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 15_000 });
  await panel.getByTestId('place-chooser').getByRole('radio', { name: 'All', exact: true }).click();
  await expect(panel.getByTestId('wall-live-patterns')).toContainText('Live only', { timeout: 6_000 });
  const aurora = panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora', exact: true });
  const controls = (c: typeof cards.tree, i: number) => c.requests.slice(starts[i]).filter(r => r.method === 'POST' && r.path === '/api/control');
  expect(pair.map(controls)).toEqual([[], []]);
  await aurora.click({ timeout: 7000 });
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  await expect(aurora).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByTestId('place-playing')).toContainText('Aurora');
  expect(pair.map(c => c.state.currentId)).toEqual(['aurora', 'aurora']);
  for (const [i, card] of pair.entries()) {
    const posts = controls(card, i);
    expect(posts).toHaveLength(1);
    expect(posts[0].exact).toEqual({ cardId: card.state.cardId, bootId: card.state.bootId });
    expect(posts[0].body).toMatchObject({ patternId: 'aurora' });
    expect(posts[0].body).not.toHaveProperty('brightness');
    expect(configWrites(card)).toHaveLength(0);
    expect(card.state.patterns).toEqual(before[i]);
  }
  await page.screenshot({ path: info.outputPath('live-built-in.png') });
});

for (const fault of ['lost reply', 'new boot', 'different look'] as const) {
  test(`a group keeps its verified memory after a delayed read with a ${fault}`, async ({ page }) => {
    if (physicalCardAllowed) throw Error('Practice cards only');
    const { panel, cards, fixture, place, artworks } = await openCarryGroup(page);
    const looks = panel.getByTestId('wall-looks');
    const record = (index: number) => fixture.ownerSets.get(artworks[index].id);
    await looks.getByRole('button', { name: 'Aurora' }).click();
    for (const i of [0, 1]) await expect.poll(() => record(i)?.set.resume?.look).toBe('aurora');
    const trusted = structuredClone(fixture.placePlaying.get(place.id));
    expect(trusted.all.look).toBe('Aurora');
    const right = structuredClone(record(1));

    const other = cards[1];
    let reads = 0;
    await page.route('**/api/zones', route => {
      const host = new URL(route.request().url()).hostname;
      if (host === 'lw-0123456789b1.local' || host === '192.168.1.31') {
        reads++;
        if (fault === 'lost reply') return route.abort();
      }
      return route.fallback();
    });
    // Both cards accept the command. Only the later read for the library
    // is affected. It must not replace an earlier verified restore point.
    await looks.getByRole('button', { name: 'Ocean' }).click();
    await expect(looks.getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
    expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean']);
    expect(reads).toBe(0);
    if (fault === 'new boot') other.state.bootId += '-again';
    if (fault === 'different look') Object.assign(other.state, { currentId: 'ember', currentIndex: 0 });
    // The verified partner is saved after the group's memory decision.
    await expect.poll(() => record(0)?.set.resume?.look, { timeout: 15000 }).toBe('ocean');
    expect(reads).toBeGreaterThan(0);
    expect(fixture.placePlaying.get(place.id)).toEqual(trusted);
    expect(record(1)).toEqual(right);
    for (const card of cards) expect(card.requests.filter(r => r.method === 'POST'
      && r.path === '/api/control' && (r.body as any)?.brightness !== undefined)).toEqual([]);
    expect(fixture.linkSaves).toEqual([]);
  });
}

test('All refuses a live-only mood after Look again when the cards share a saved look', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { cards, library } = await studio(page, baseURL!, { linked: true, installedTogether: true, durablePair: true });
  const pair = [cards.tree, cards.mandala];
  const starts = pair.map(card => card.requests.length);
  // An installed look may use a built-in ID. Matching names on both cards
  // mean All offers the saved look instead of the live pattern buttons.
  for (const [i, card] of pair.entries()) {
    const id = i ? 'ring-dusk' : 'aurora';
    Object.assign(card.state, { currentIndex: 0, currentId: id, playlistPlaying: false, patterns: [{ id, label: 'Dusk' }] });
  }
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 15_000 });
  await panel.getByTestId('place-chooser').getByRole('radio', { name: 'All', exact: true }).click();
  const dusk = panel.getByTestId('wall-looks').getByRole('button', { name: 'Dusk', exact: true });
  await expect(dusk).toHaveAttribute('aria-pressed', 'true');
  const saveMood = async (name: string) => {
    await panel.getByRole('button', { name: 'Save as mood' }).click();
    await panel.getByLabel('Mood name').fill(name);
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
  };
  await saveMood('Evening');
  await expect(panel.getByTestId('place-sentence')).toHaveText('Evening is saved.');
  const saved = structuredClone([...library.scenes.values()]);
  expect(saved).toHaveLength(1);
  expect(saved[0].payload.pieces.map(piece => piece.lookId).sort()).toEqual(['aurora', 'ring-dusk']);

  // Another controller selects compiled Fire on just one card, leaving
  // its installed list untouched. Studio learns this only from Look again.
  Object.assign(cards.mandala.state, { currentIndex: -1, currentId: 'fire' });
  const refresh = pair.map(card => card.requests.length);
  const before = library.requestLog.length;
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(dusk).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  for (const [i, card] of pair.entries()) {
    expect(card.requests.slice(refresh[i]).some(r => r.method === 'GET' && r.path === '/api/patterns')).toBe(true);
  }
  await expect(panel.getByTestId('wall-live-patterns')).toHaveCount(0);
  await saveMood('Bonfire');
  const warning = panel.getByTestId('place-sentence');
  await expect(warning).toHaveText('Built-in patterns are live only. Choose a saved look before saving a mood.');
  await expect(warning).toBeVisible();
  expect(library.requestLog.slice(before).filter(line => /^(POST|PUT|DELETE) \/places\/[^/]+\/scenes/.test(line))).toEqual([]);
  expect([...library.scenes.values()]).toEqual(saved);
  for (const [i, card] of pair.entries()) {
    expect(card.requests.slice(starts[i]).filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    expect(card.frames).toHaveLength(0);
  }
});

test('All keeps built-ins out of an incomplete set of saved looks', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { cards } = await studio(page, baseURL!, { linked: true, installedTogether: true, durablePair: true });
  Object.assign(cards.tree.state, { currentIndex: 0, currentId: 'branches', patterns: [{ id: 'branches', label: 'Branches' }] });
  Object.assign(cards.mandala.state, { currentIndex: 0, currentId: 'crown', patternsReadBackLimit: 1,
    patterns: [{ id: 'crown', label: 'Crown' }, { id: 'aurora', label: 'Other owner look' }] });
  const pair = [cards.tree, cards.mandala];
  const last = pair.map(c => c.requests.length);
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 15_000 });
  await panel.getByTestId('place-chooser').getByRole('radio', { name: 'All', exact: true }).click();
  await expect(panel.getByTestId('wall-looks-empty')).toBeVisible();
  await expect(panel.getByTestId('wall-live-patterns')).toHaveCount(0);
  for (const [i, card] of pair.entries()) {
    const events = card.requests.slice(last[i]);
    expect(events.some(e => e.method === 'GET' && e.path === '/api/firmware-info')).toBe(true);
    expect(events.filter(e => e.method === 'POST' && e.path !== '/api/owner/capability')).toHaveLength(0);
  }
});

// A row belongs to the project in which it was chosen. Another project
// with no saved comp keeps its own whole-piece editor and individual sections.
test('a Mandala row cannot select a new composition on Tree', async ({ page, baseURL }, info) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { cards, edited, library } = await keeping(page, baseURL!, true, true);
  await edited(TREE_CARD);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const section = page.getByTestId('section-target-all');
  await expect(section).toBeVisible();
  const whole = page.getByTestId('comp-cell-c1-whole');
  await edited(MANDALA_CARD);
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await whole.click({ timeout: 5_000 });
  await edited(TREE_CARD);
  await expect.poll(() => openId(page)).toBe(tree.id);
  await page.getByTestId('pattern-tile-plasma').click({ timeout: 5_000 });
  await page.screenshot({ path: info.outputPath('back-on-tree.png') });
  await expect(page.getByTestId('section-pattern-all')).toHaveText('Plasma', { timeout: 3_000 });
  await expect(section).toBeVisible();
  await expect(whole).toHaveCount(0);
  // Before an installation, section edits are in the open design. Later
  // coverage checks the compiled patches after the quiet save.
  await expect.poll(() => library.projects.get('c-tree')!.document.pattern.activePatternId).toBe('plasma');
  expect(library.projects.get('c-tree')!.document.layout.groupings?.groupings?.[0]?.whole?.look?.swatchId).toBeFalsy();
  expect(library.projects.get('c-mandala')!.document.layout.groupings.groupings[0].whole.look.swatchId).toBe('ripple');
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a stopped practice socket expires but an independent live lease still blocks', async ({ page }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { card } = createPracticeCard(cardState('installed-different'), {
    timing: 'fast', previewPlayback: { syncZones: false, zones: [] },
  });
  await card.install(page, ['127.0.0.1']);
  await page.goto('data:text/html,<title>Practice socket</title>');
  const status = () => card.handleBridge('status', {}).response as { streaming: boolean };
  const frame = async () => {
    const seen = card.frames.length;
    await page.evaluate(() => {
      const socket = new WebSocket('ws://127.0.0.1:81/ws');
      socket.onopen = () => {
        socket.send(JSON.stringify({ seg: [{ i: ['0000ff'] }] }));
        setTimeout(() => socket.close(), 100);
      };
    });
    await expect.poll(() => card.frames.length, { timeout: 1800 }).toBe(seen + 1);
    expect(status().streaming).toBe(true);
  };
  await frame();
  await expect.poll(() => status().streaming, { intervals: [150], timeout: 3100 }).toBe(false);
  await frame();
  card.reboot();
  expect(status().streaming).toBe(false);
  await frame();
  card.takeLeaseAs('different-window', 'patterns');
  await page.waitForTimeout(2200);
  expect(status().streaming).toBe(true);
});

test('the practice HTTP stream keeps the most recent frame for its full lease', async ({ page }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { card } = createPracticeCard(cardState('installed-different'), {
    timing: 'fast', previewPlayback: { syncZones: false, zones: [] },
  });
  await card.install(page, ['127.0.0.1']);
  await page.route('http://127.0.0.1/check', route => route.fulfill({ contentType: 'text/html', body: '<title>Local lease test</title>' }));
  await page.goto('http://127.0.0.1/check');
  const status = () => card.handleBridge('status', {}).response as { streaming: boolean };
  const post = (path: string, body: object) => page.evaluate(async ({ path, body }) => {
    const answer = await fetch('/api/stream/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { code: answer.status, data: await answer.json() };
  }, { path, body });
  const { data } = await post('lease', {});
  expect(data.expiresInMs).toBe(6000);
  expect(status().streaming).toBe(false);
  const frame = { leaseId: data.leaseId, sequence: 1, pixels: ['ff0000'] };
  expect((await post('frame', frame)).code).toBe(200);
  const at = Date.now();
  await page.waitForTimeout(2400);
  expect(status().streaming).toBe(true);
  expect((await post('frame', { ...frame, sequence: 2 })).code).toBe(200);
  await page.waitForTimeout(3900);
  expect(Date.now() - at).toBeGreaterThan(6000);
  expect(status().streaming).toBe(true);
  await expect.poll(() => status().streaming, { intervals: [140], timeout: 3600 }).toBe(false);
  expect((await post('frame', { ...frame, sequence: 3 })).code).toBe(409);
  card.takeLeaseAs('another-window', 'Layout');
  expect((await post('stop', { leaseId: data.leaseId })).code).toBe(409);
  expect(status().streaming).toBe(true);
  card.reboot();
  expect(status().streaming).toBe(false);
});

test('a foreground return during a pending direct check gets a fresh status without a command', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  const sky = cards.tree;
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 16_000 });
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  const previous = await page.evaluateHandle(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const link = getSharedCardLink();
    const start = link.getState().readiness;
    return () => {
      const current = link.getState().readiness;
      return [current !== start, current?.cardId, current?.bootId];
    };
  });
  const hold = sky.holdNextReply('/api/status');
  const from = sky.requests.length;
  const reads = () => sky.requests.slice(from).filter(r => r.path === '/api/status').length;
  const visit = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  try {
    await visit();
    await expect.poll(reads, { timeout: 2_400 }).toBe(1);
    await visit();
    expect(reads()).toBe(1);
  } finally { hold(); }
  await expect.poll(() => previous.evaluate(check => check()), { timeout: 2_400 })
    .toEqual([true, TREE_CARD, sky.state.bootId]);
  expect(reads()).toBe(2);
  expect([...configWrites(sky), ...configWrites(cards.mandala)]).toEqual([]);
  expect(sky.frames.length + cards.mandala.frames.length).toBe(0);
});

test('a planned restart never labels a verified returning card as another card', async ({ page, baseURL }, info) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  test.setTimeout(95_000);
  // Local HTTP also has a background discovery loop. A previous visit
  // left another piece in its list of remembered addresses.
  await page.addInitScript(hosts => localStorage.setItem('lw_chip_card_host_history', JSON.stringify(hosts)), [TREE_HOST, MANDALA_HOST]);
  const { cards, firstSave, quiet } = await keeping(page, baseURL!, true, true, { localStudio: true });
  const active = cards.tree, other = cards.mandala;
  await firstSave(active);
  active.setRestartSilence(14_200);
  await quiet(4_000);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const chip = page.getByTestId('installed-project-chip');
  await expect(chip).toHaveText('On the card · Installed project');
  const previous = active.state.bootId;
  const start = active.requests.length, inactive = other.requests.length;
  // Record all changes to the visible tab. A green badge at the end
  // cannot tell us whether Studio briefly warned about another card.
  const history = await page.evaluateHandle(async id => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const link = getSharedCardLink();
    const states: string[] = [];
    const links: string[] = [];
    const record = () => {
      const { state, reason } = link.getState();
      const row = [state, reason].join('|');
      if (links.at(-1) !== row) links.push(row);
    };
    const stop = link.subscribe(record);
    const observe = () => {
      const tab = document.querySelector('.ct-tab[data-card="' + id + '"]');
      const value = [tab?.getAttribute('data-dot'), tab?.querySelector('[data-lifecycle-state]')?.getAttribute('data-lifecycle-state'), tab?.querySelector('.ct-main')?.getAttribute('aria-label')].join('|');
      if (states.at(-1) !== value) states.push(value);
    };
    const watcher = new MutationObserver(observe);
    watcher.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'data-dot', 'data-lifecycle-state'] });
    record(); observe();
    return () => { watcher.disconnect(); stop(); return { states, links }; };
  }, TREE_CARD);
  const requests = (path: string) => active.requests.slice(start).filter(r => r.path === path);
  const startedAt = Date.now();
  const navigations: number[] = [];
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(Date.now() - startedAt); });
  // Requests rejected by the boot guard or lost in restart silence never
  // reach the simulated store. Keep only the stage and HTTP result.
  const projectReplies: Array<[number, string, number | 'no reply']> = [];
  const recordReply = (request: Request, result: number | 'no reply') => {
    const stage = /^\/api\/(?:exact\/v1\/)?projects\/([a-z-]+)$/.exec(new URL(request.url()).pathname)?.[1];
    if (stage && request.method() !== 'OPTIONS') projectReplies.push([Date.now() - startedAt, stage, result]);
  };
  page.on('response', response => recordReply(response.request(), response.status()));
  page.on('requestfailed', request => recordReply(request, 'no reply'));
  let observed: { states: string[], links: string[] } | null = null;
  try {
    await page.getByTestId('pattern-tile-ocean').click();
    await expect(chip).toHaveText('Save pending');
    await expect.poll(() => requests('/api/config').length, { timeout: 16_000 }).toBe(1);
    await expect.poll(() => requests('/api/projects/commit').length, { timeout: 38_000 }).toBe(1);
    await expect(chip).toHaveText('On the card · Installed project');
    // A commit request alone does not prove that the new layout could be read.
    await expect.poll(() => page.evaluate(async () => {
      const { readCardActionTrail } = await import('/src/lib/cardActionTrail.js');
      const lastSave = readCardActionTrail().recent.filter(e => e.kind === 'save').at(-1);
      return [lastSave?.step, lastSave?.layoutStage, lastSave?.layoutResult];
    })).toEqual(['layout', 'readback', 'verified']);
  } finally {
    observed = await history.evaluate(stop => stop()).catch(() => null);
    const saves = await page.evaluate(async () => {
      const { readCardActionTrail } = await import('/src/lib/cardActionTrail.js');
      return readCardActionTrail().recent.filter(e => e.kind === 'save')
        .map(({ step, layoutStage, layoutResult }) => ({ step, layoutStage, layoutResult }));
    }).catch(() => []);
    const reads = active.requests.slice(start)
      .filter(r => ['/api/status', '/api/config', '/api/reboot', '/api/firmware-info', '/api/owner/capability'].includes(r.path)
        || r.path.startsWith('/api/projects/'))
      .map(r => [r.at - startedAt, r.method, r.path]);
    await writeFile(info.outputPath('return-timeline.json'), JSON.stringify({
      ...observed, navigations, reads, saves, projectReplies, restarted: active.state.bootId !== previous,
    }, null, 2));
    if (!page.isClosed()) await page.screenshot({ path: info.outputPath('return-status.png'), timeout: 2_000 }).catch(() => {});
  }
  if (!observed) throw Error('The original editor did not survive the planned restart');
  expect(active.state.bootId).not.toBe(previous);
  expect(requests('/api/config')[0].exact).toEqual({ cardId: TREE_CARD, bootId: previous });
  const copy = requests('/api/projects/commit')[0];
  expect(copy.exact).toEqual({ cardId: TREE_CARD, bootId: active.state.bootId });
  await expect.poll(() => active.state.projectStore?.head).toBe(copy.body.contentHash);
  expect(active.state.installedStartupPatternId).toBe('ocean');
  expect(other.requests.slice(inactive).filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  expect(observed.states.some(state => state.startsWith('busy|'))).toBe(true);
  expect(observed.states.filter(state => /wrong-card|Wrong card/.test(state))).toEqual([]);
  expect(observed.links.filter(state => state.includes('wrong-card'))).toEqual([]);
});

// A project's edit counter starts over when it is opened again. On each
// visit the library can finish one save before the card has its final look.
test('two visits with the same edit number keep the last installed look online', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  test.setTimeout(145_000);
  const { cards, edited, quiet, firstSave, library } = await keeping(page, baseURL!, true, true);
  const { tree: sky, mandala: spirit } = cards;
  await firstSave(sky);
  sky.setRestartSilence(1_400, 3_400);
  await quiet(4_000);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const online = () => library.projects.get('c-tree')!.document;
  const chip = page.getByTestId('installed-project-chip');
  const copies = () => configWrites(sky).filter((r: any) => r.path === '/api/projects/commit');
  const writes = () => configWrites(sky).filter((r: any) => r.path === '/api/config');
  const selectTree = async () => {
    await edited(MANDALA_CARD);
    await expect.poll(() => openId(page)).toBe(mandala.id);
    await edited(TREE_CARD);
    await expect.poll(() => openId(page)).toBe(tree.id);
    await expect(chip).toHaveText('On the card · Installed project', { timeout: 15_000 });
  };
  const playback = (d: any) => [d.devices.standaloneController.defaultLook.patternId,
    d.devices.standaloneController.playlist[0]?.patternId, ...d.layout.patchBoard.patches.map((p: any) => p.playback.patternId)];
  for (const choice of ['ocean', 'plasma']) {
    await selectTree();
    // An accepted tap can briefly be labelled as refused during the expected
    // storage restart. Checking only the final badge misses this interruption.
    const refusal = await page.evaluateHandle(() => {
      const messages = new Set<string>();
      const watch = new MutationObserver(() => {
        const notice = document.querySelector('[data-testid="pattern-gate-notice"]');
        if (notice) messages.add((notice as HTMLElement).innerText);
      });
      watch.observe(document.body, { childList: true, subtree: true, characterData: true });
      return () => { watch.disconnect(); return [...messages]; };
    });
    const count = copies().length, before = writes().length;
    const reboots = () => sky.requests.filter(r => r.path === '/api/reboot').length;
    const seen = reboots();
    const boot = sky.state.bootId, previous = sky.state.projectFingerprint;
    const fallback = choice === 'plasma';
    // Cover both orders. On the first visit the explicit restart goes out
    // before the first status with the new fingerprint. On the return the
    // status wins, so the old command binding must not be used again.
    const release = sky.holdNextReply(fallback ? '/api/config' : '/api/reboot');
    let resumeStatus: (() => void) | undefined;
    const duringConfig = (request: Request) => {
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.hostname === TREE_HOST && url.pathname === '/api/exact/v1/config') {
        resumeStatus = sky.holdNextReply('/api/status');
      }
    };
    if (!fallback) page.on('request', duringConfig);
    const held = process.env.LW_DURABLE_PAIR === 'delayed' && fallback;
    if (held) library.holdNextUpdate();
    // The previous layout is still visible while this commit is in flight.
    if (fallback) sky.answerAfter('/api/projects/commit', 1_250);
    try {
      await page.getByTestId('pattern-tile-' + choice).click();
      await expect(chip).toHaveText('Save pending');
      if (held) await library.delayedUpdateStarted;
      else await expect.poll(() => online().pattern.activePatternId).toBe(choice);
      if (fallback) {
        await expect.poll(() => sky.state.projectFingerprint, { intervals: [50], timeout: 15_000 }).not.toBe(previous);
      } else {
        await expect.poll(reboots, { intervals: [100], timeout: 15_000 }).toBe(seen + 1);
        resumeStatus?.();
      }
      expect(writes()[before].exact).toEqual({ cardId: TREE_CARD, bootId: boot });
      // Check what the foreground editor actually received, rather than
      // counting a request that may still be waiting or already obsolete.
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => page.evaluate(async () => {
        const { getCardLinkState } = await import('/src/lib/cardLink.js');
        const { cardId, bootId, projectFingerprint } = getCardLinkState().readiness || {};
        return { cardId, bootId, projectFingerprint };
      }), { intervals: [80], timeout: 2_400 }).toEqual({ cardId: TREE_CARD, bootId: boot,
        projectFingerprint: sky.state.projectFingerprint });
      await page.screenshot({ path: test.info().outputPath('saving-' + choice + '.png') });
      release();
      await expect.poll(() => sky.state.bootId, { timeout: 15_000 }).not.toBe(boot);
      expect(reboots()).toBe(seen + (fallback ? 0 : 1));
      await expect.poll(() => copies().length, { timeout: 35_000 }).toBe(count + 1);
      await expect(chip).toHaveText('On the card · Installed project');
      const backup = copies()[count];
      expect(backup.exact).toEqual({ cardId: TREE_CARD, bootId: sky.state.bootId });
      expect(backup.body.projectId).toBe(tree.id);
      expect(backup.body.contentHash).toBeTruthy();
      await expect.poll(() => sky.state.projectStore?.head).toBe(backup.body.contentHash);
      expect(copies()).toHaveLength(count + 1);
      expect(writes()).toHaveLength(before + 1);
      expect(sky.state.installedStartupPatternId).toBe(choice);
      expect(playback(JSON.parse(sky.state.projectStore!.text).project)).toEqual(Array(7).fill(choice));
      expect(await refusal.evaluate(stop => stop())).toEqual([]);
      expect(reboots()).toBe(seen + (fallback ? 0 : 1));
    } finally {
      page.off('request', duringConfig);
      resumeStatus?.();
      release();
      if (held) library.releaseUpdate();
    }
    await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
    await expect.poll(() => playback(online()), { timeout: 5_000 }).toEqual(Array(7).fill(choice));
    expect(configWrites(spirit)).toHaveLength(0);
  }
  const after = configWrites(sky).length;
  await selectTree();
  await expect(page.getByTestId('section-pattern-all')).toHaveText('Plasma');
  expect(configWrites(sky)).toHaveLength(after);
  expect(configWrites(spirit)).toHaveLength(0);
});

test('the first exact preview arrives with the lease and the next picture continues from two', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  test.setTimeout(100_000);
  const { cards, firstSave, change } = await keeping(page, baseURL!, true, true, { guarded: true });
  const card = cards.tree;
  card.state.streamLeaseFrame = true;
  await firstSave(card);
  const boot = card.state.bootId;
  const baseline = [cards.mandala.frames.length, cards.mandala.httpLeaseLog.length, configWrites(cards.mandala).length];
  const offset = card.requests.length;
  const count = card.frames.length;
  await change('ocean');
  await expect.poll(() => card.frames.length).toBeGreaterThan(count + 1);
  const requests = card.requests.slice(offset);
  const leases = requests.filter(r => r.method === 'POST' && r.path === '/api/stream/lease');
  expect(leases).toHaveLength(1);
  const first = card.httpLeaseLog.at(-1)!;
  expect(first).toMatchObject({ sequence: 1, start: 0, lwPhysical: 1, cardId: TREE_CARD, bootId: boot, screen: 'layout' });
  const packet = Buffer.from(String(first.rgbBase64), 'base64');
  expect(packet.length).toBe(card.state.pixels * 3);
  expect(packet.toString('hex')).toBe(card.frames[count].join(''));
  expect(requests.find(r => r.method === 'POST' && r.path === '/api/stream/frame')?.body?.sequence).toBe(2);
  expect(requests.filter(r => r.method === 'GET' && r.path === '/api/firmware-info')).toHaveLength(0);
  expect(requests.filter(r => r.method === 'POST' && PROJECT_WRITES.includes(r.path))).toHaveLength(0);
  expect(card.state.bootId).toBe(boot);
  expect([cards.mandala.frames.length, cards.mandala.httpLeaseLog.length, configWrites(cards.mandala).length]).toEqual(baseline);
});

test('a guarded editor sends a solid fill between packed pictures on the same exact lease', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  test.setTimeout(120_000);
  const { cards, firstSave, edited, change } = await keeping(page, baseURL!, true, true, { guarded: true });
  const card = cards.mandala;
  card.state.streamLeaseFrame = true;
  card.state.streamSolidFrame = true;
  await edited(MANDALA_CARD);
  await firstSave(card);
  expect(card.state.pixels).toBe(12);
  const bootId = card.state.bootId;
  const baseline = card.frames.length, start = card.requests.length, other = cards.tree.frames.length;
  const exactStream = (request: Request, path: string) => request.method() === 'POST'
    && request.url() === `http://${MANDALA_HOST}/api/exact/v1/stream/${path}`;
  const opening = page.waitForResponse(r => exactStream(r.request(), 'lease'));
  await change('ocean');
  const lease = await (await opening).json();
  expect(lease).toMatchObject({ ok: true, cardId: MANDALA_CARD, bootId, solidFrameVersion: 1,
    acceptedPixels: 12, acceptedSequence: 1, nextSequence: 2 });

  // One GPIO, one strip and a single solid layer produce identical calibrated
  // bytes at every address. The first press still carries a complete image.
  await page.getByTestId('pattern-new').click();
  const builder = page.getByTestId('pattern-builder');
  await builder.getByTestId('builder-layer-remove-2').click();
  await builder.getByTestId('builder-layer-remove-1').click();
  const kind = builder.getByTestId('builder-kind-0');
  const fill = page.waitForResponse(r => exactStream(r.request(), 'frame') && !!r.request().postDataJSON().solidRgb);
  await kind.selectOption('solid');
  const response = await fill;
  const packet = response.request().postDataJSON();
  expect(packet).toMatchObject({ cardId: MANDALA_CARD, bootId, leaseId: lease.leaseId,
    start: 0, lwPhysical: 1, pixelCount: 12, solidRgb: expect.stringMatching(/^[0-9A-F]{6}$/) });
  expect(packet.rgbBase64).toBeUndefined();
  expect(packet.sequence).toBeGreaterThan(1);
  expect(await response.json()).toMatchObject({ ok: true, solidFrame: true, cardId: MANDALA_CARD, bootId,
    leaseId: lease.leaseId, acceptedPixels: 12, acceptedSequence: packet.sequence, nextSequence: packet.sequence + 1 });
  expect(card.frames[baseline + packet.sequence - 1]).toEqual(Array(12).fill(packet.solidRgb.toLowerCase()));

  const packed = page.waitForResponse(r => exactStream(r.request(), 'frame') && !!r.request().postDataJSON().rgbBase64);
  await kind.selectOption('wave');
  const next = await packed;
  const body = next.request().postDataJSON();
  expect(next.ok()).toBe(true);
  expect(body.leaseId).toBe(lease.leaseId);
  expect(body.sequence).toBeGreaterThan(packet.sequence);
  expect(Buffer.from(body.rgbBase64, 'base64').toString('hex')).toBe(card.frames[baseline + body.sequence - 1].join(''));
  const writes = card.requests.slice(start).filter(r => r.method === 'POST');
  expect(writes.filter(r => r.path === '/api/stream/lease')).toHaveLength(1);
  expect(writes.filter(r => PROJECT_WRITES.includes(r.path))).toHaveLength(0);
  expect(cards.tree.frames).toHaveLength(other);
});

test('a negotiated 503 keeps the pending look without claiming a layout save', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  test.setTimeout(130_000);
  const { cards, firstSave, quiet } = await keeping(page, baseURL!, true, true, { guarded: true });
  const card = cards.tree;
  card.state.liveLookSave = true;
  await firstSave(card);
  await quiet(2500);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  await expect(page.getByTestId('installed-project-chip')).toHaveText('On the card · Installed project', { timeout: 18_000 });
  const offset = card.requests.length;
  const previous = card.state.projectFingerprint;
  const head = card.state.projectStore!.head;
  card.refuse('/api/config', { status: 503, body: { ok: false, error: 'could not verify the saved project after rollback; check the card before saving' } });
  const response = page.waitForResponse(r => r.request().method() === 'POST' &&
    new URL(r.url()).pathname === '/api/exact/v1/config', { timeout: 25_000 });
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill('ocean');
  await page.getByTestId('pattern-tile-ocean').click();
  const reply = await response;
  expect(reply.status()).toBe(503);
  expect(reply.request().headers()['x-lightweaver-live-look']).toBe(previous);
  await expect(page.getByTestId('pattern-card-status')).toContainText('Studio could not confirm this save.');
  const pending = await page.evaluate(id => {
    const key = 'lw_pending_card_save_v2:' + encodeURIComponent(id);
    return JSON.parse(localStorage.getItem(key + ':' + localStorage.getItem(key)) || 'null');
  }, TREE_CARD);
  const config = reply.request().postDataJSON();
  expect(pending).toMatchObject({ cardId: TREE_CARD, projectId: tree.id, projectRevision: config.projectRevision,
    projectFingerprint: config.projectFingerprint });
  expect(card.state.projectStore!.head).toBe(head);
  expect(card.requests.slice(offset).filter(r => r.method === 'POST' && [...PROJECT_WRITES, '/api/reboot'].includes(r.path))
    .map(r => r.path)).toEqual(['/api/config']);
});

for (const section of [false, true]) test(section
  ? 'a section keeps its combined look and a project rename takes one normal restart'
  : 'a confirmed look edit saves twice on one boot with an exact fresh editable copy each time', async ({ page, baseURL }) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  const real = !section && process.env.LW_LIVE_LOOK_TIMING === 'real';
  test.setTimeout(real ? 430_000 : 130_000);
  const { cards, firstSave, quiet } = await keeping(page, baseURL!, true, true, { realTiming: real, guarded: true });
  const card = cards.tree;
  card.state.liveLookSave = true;
  await firstSave(card);
  card.setRestartSilence(real ? 14_000 : 1_400);
  const boot = card.state.bootId;
  const originalLed = structuredClone(card.state.installedLed);
  const idle = () => [cards.mandala.state.bootId, cards.mandala.state.projectStore?.head,
    cards.mandala.frames.length, configWrites(cards.mandala).length];
  const expected = idle();
  expect(originalLed?.outputs).toBeTruthy();
  if (real) await page.evaluate(() => { delete (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__; });
  else await quiet(2500);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const badge = page.getByTestId('installed-project-chip');
  await expect(badge).toHaveText('On the card · Installed project', { timeout: 18_000 });
  const target = section ? page.getByTestId(/^section-target-(?!all$)/).first() : page.getByTestId('section-target-all');
  if (section) await target.click();
  for (const pattern of ['ocean', 'plasma']) {
    const rename = section && pattern === 'plasma';
    const head = card.state.projectStore!.head;
    const previous = card.state.projectFingerprint;
    const offset = card.requests.length;
    const frames = card.frames.length;
    const response = page.waitForResponse(r => r.request().method() === 'POST' &&
      new URL(r.url()).pathname === '/api/exact/v1/config', { timeout: real ? 155_000 : 25_000 });
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    if (rename) {
      expect(card.state.projectName).toBe(tree.name);
      await page.getByTestId('project-name-edit').click();
      const input = page.getByTestId('project-name-input');
      await input.fill('Tree at dusk');
      await input.press('Enter');
      await expect(page.getByTestId('project-name-edit')).toHaveText('Tree at dusk');
    }
    await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(pattern);
    const selected = Date.now();
    await page.getByTestId('pattern-tile-' + pattern).click();
    await expect(badge).toHaveText('Save pending');
    const receipt = await response;
    const configAt = Date.now();
    const body = receipt.request().postDataJSON();
    expect(receipt.request().headers()).toMatchObject({
      'x-lightweaver-expected-head': head, 'x-lightweaver-live-look': previous,
      'x-lightweaver-card-id': TREE_CARD, 'x-lightweaver-boot-id': boot,
    });
    expect(await receipt.json()).toMatchObject(rename ? {
      ok: true, requiresReboot: true, liveLookSaved: false, bootId: boot, cardId: TREE_CARD,
    } : {
      ok: true, requiresReboot: false, liveLookSaved: true, bootId: boot, cardId: TREE_CARD,
      projectId: tree.id, projectRevision: body.projectRevision, projectFingerprint: body.projectFingerprint,
      patternId: body.startupPatternId,
    });
    if (section) {
      const startup = body.looks.find((look: any) => look.id === body.startupPatternId);
      expect(startup.mode).toBe('combo');
      expect(startup.zones).toHaveLength(tree.layout.strips.length);
      expect(startup.zones.filter((zone: any) => zone.patternId === pattern)).toHaveLength(1);
    }
    await expect(badge).toHaveText('On the card · Installed project', { timeout: rename ? 50_000 : 20_000 });
    await expect.poll(() => page.evaluate(() => {
      const log = JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}').recent || [];
      const last = log.filter((e: any) => e.kind === 'save' && e.step === 'start').at(-1);
      return last?.code === 'quiet-save' && log.some((e: any) => e.kind === 'save' && e.click === last.click &&
        e.step === 'layout' && e.layoutResult === 'verified' && e.layoutStage === 'readback');
    }), { timeout: 15_000 }).toBe(true);
    const requests = card.requests.slice(offset);
    const mutations = requests.filter(r => r.method === 'POST' && [...PROJECT_WRITES, '/api/reboot'].includes(r.path));
    expect(mutations.map(r => r.path)).toEqual(rename
      ? ['/api/config', '/api/reboot', '/api/projects/commit'] : ['/api/config', '/api/projects/commit']);
    const afterConfig = requests.slice(requests.indexOf(mutations[0]) + 1);
    expect(afterConfig.filter(r => r.method === 'POST' && r.path === '/api/control')).toHaveLength(0);
    if (rename) {
      expect(mutations[1].exact).toEqual({ bootId: boot, cardId: TREE_CARD });
      expect(card.state.bootId).not.toBe(boot);
      expect(card.state.projectName).toBe('Tree at dusk');
      expect(JSON.parse(card.state.projectStore!.text).project.name).toBe('Tree at dusk');
    } else expect(card.state.bootId).toBe(boot);
    const copy = mutations.at(-1)!;
    expect(copy.exact).toEqual({ bootId: card.state.bootId, cardId: TREE_CARD });
    expect(copy.body).toMatchObject({ projectId: tree.id, contentHash: card.state.projectStore!.head });
    expect(card.state.projectStore!.head).not.toBe(head);
    expect(card.state.projectFingerprint).not.toBe(previous);
    expect(card.state.projectFingerprint).toBe(body.projectFingerprint);
    expect(card.state.installedLed).toEqual(originalLed);
    expect(card.state.currentId).toBe(body.startupPatternId);
    expect(JSON.stringify(body)).toContain(pattern);
    expect(card.frames.length > frames || requests.some(r => r.path === '/api/control' && r.body?.patternId === pattern)).toBe(true);
    expect(idle()).toEqual(expected);
    if (real) {
      console.log('Look saved', pattern, { configReceiptMs: configAt - selected, confirmedByMs: Date.now() - selected });
      expect(configAt - selected).toBeGreaterThanOrEqual(120_000);
    }
  }
});

// The legacy test server edits Tree's five separate patches. In the owner
// editor a whole-piece edit makes one comp zone over the same five runs.
// LW_DURABLE_PAIR_MIXED=check (5 s) or real (120 s), then
// npx playwright test tests/cards-bar.spec.ts --project=chromium -g 'mixed firmware' --workers=1 --retries=0
const ownerGrid = process.env.LW_DURABLE_PAIR_OWNER === '1';
const mixedTiming = process.env.LW_DURABLE_PAIR_MIXED;
const pairCases = [];
if (process.env.LW_DURABLE_PAIR || ownerGrid) pairCases.push({ ownerGridPair: ownerGrid, mixed: false, timing: process.env.LW_DURABLE_PAIR });
if (mixedTiming) pairCases.push({ ownerGridPair: true, mixed: true, timing: mixedTiming });
for (const { ownerGridPair, mixed, timing } of pairCases) test('two independent cards keep five quiet saves and reopen for All'
  + (ownerGridPair ? ' · owner grid' : '') + (mixed ? ' · mixed firmware' : ''), async ({ page, baseURL }, info) => {
  if (physicalCardAllowed) throw Error('Practice cards only');
  if (mixed) {
    if (!baseURL || !isLoopbackHost(new URL(baseURL).hostname) || !guardLaunchOptions.proxy) throw Error('Local guarded Studio required');
    expect(info.project.use.launchOptions?.proxy).toEqual(guardLaunchOptions.proxy);
    expect(['check', 'real']).toContain(timing);
  }
  const real = timing === 'real';
  const delay = real ? 120_000 : 5_000;
  test.setTimeout(real ? 1_175_000 : 310_000);
  await page.setViewportSize({ width: 1370, height: 900 });
  if (ownerGridPair) await page.addInitScript(() => localStorage.setItem('lw_layout_owner_mode', '1'));
  const { cards, edited, quiet, firstSave, library } = await keeping(page, baseURL!, true, true, { mixedFirmware: mixed, realTiming: mixed && real });
  const sky = cards.tree, spirit = cards.mandala;
  // Build 3500 accepts an independent clock command after the installed look.
  if (ownerGridPair) for (const card of [sky, spirit]) card.state.sharedClock = true;
  const configs = (c: typeof sky) => configWrites(c).filter((r: any) => r.path === '/api/config');
  const backups = (c: typeof sky) => configWrites(c).filter((r: any) => r.path === '/api/projects/commit');
  const observe = async () => console.log('Last actions', await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}').recent?.slice(-12)
      .map(({ kind, step, layoutResult, layoutStage, saveReason, code }: any) =>
        [kind, step, layoutResult, layoutStage, saveReason, code].filter(Boolean).join('/'))));
  await firstSave(sky);
  await edited(MANDALA_CARD);
  await firstSave(spirit);
  console.log('Initial copies', [sky, spirit].map(c => [c.state.projectId, c.state.projectStore?.projectId, backups(c).length]));
  for (const c of [sky, spirit]) {
    expect(c.state.explicitOutputs?.flatMap(o => o.segments).map(r => r.count)).toEqual(c === sky ? [60, 60, 60, 60, 60] : [12]);
  }
  for (const c of [sky, spirit]) c.setRestartSilence(real ? 14_000 : 1_400);
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const chip = page.getByTestId('installed-project-chip');
  const menu = page.getByTestId('controller-menu');
  const whole = page.getByTestId('comp-cell-c1-whole');
  const button = page.locator('header').getByTestId('pattern-install-on-card');
  const stored = new Map<string, string>();
  // Observe Studio's own reads, scoped to the card and boot at dispatch.
  // An earlier response or the config body itself cannot satisfy readback.
  const reads: { id: string; boot: string; path: string; body: any; seq: number }[] = [];
  const watermark = new Map<string, number>();
  let sequence = 0;
  if (ownerGridPair) page.on('request', async request => {
    const { hostname, pathname } = new URL(request.url());
    const card = hostname === TREE_HOST ? sky : hostname === MANDALA_HOST ? spirit : null;
    if (!card) return;
    const { cardId, bootId } = card.state;
    // Same boot across two saves. A slow response to a pre-save request must never count.
    if (mixed && request.method() === 'POST' && pathname === '/api/exact/v1/config') watermark.set(cardId, sequence);
    if (request.method() !== 'GET' || !['/api/status', '/api/zones', '/api/projects/read'].includes(pathname)) return;
    const seq = ++sequence;
    const response = await request.response();
    const body = response?.ok() && await response.json().catch(() => null);
    if (body) reads.push({ id: cardId, boot: bootId, path: pathname, body, seq });
  });
  const verifyOwnerCopy = async (id: string, pattern: string) => {
    const isTree = id === TREE_CARD;
    const card = isTree ? sky : spirit;
    const project = isTree ? tree : mandala;
    const piece = { id: project.id, name: project.name };
    const count = isTree ? 300 : 12;
    const runs = isTree ? [60, 60, 60, 60, 60] : [12];
    const stripIds = runs.map((_, i) => `${project.name}-${i + 1}`);
    const output = { id: 'out1', pin: 16, pixels: count, segments: runs.map((n, i) => ({
      id: 'run-' + stripIds[i].toLowerCase(), count: n, direction: 'forward',
    })) };
    const zones = [expect.objectContaining({
      id: 'layer-whole', label: 'Whole piece', patternId: pattern, ranges: [{ start: 0, count }],
    })];
    const { state } = card;
    expect(state).toMatchObject({ cardId: id, projectId: piece.id, projectName: piece.name });
    expect(state.explicitOutputs).toEqual([output]);
    expect(state.installedZones).toEqual(zones);
    const installed = configs(card).at(-1).body;
    expect(installed.piece).toEqual(piece);
    expect(installed.led.outputs).toEqual([expect.objectContaining(output)]);
    // Both projects start with plain Aurora. Only the four other edits
    // need Current sections to prevent Aurora replacing the authored zone.
    const startup = pattern === 'aurora' ? 'aurora' : 'lightweaver-section-layout';
    expect(installed.startupPatternId).toBe(startup);
    expect(installed.looks.map((look: any) => look.id)).toEqual(pattern === 'aurora' ? ['aurora'] : ['aurora', startup]);
    if (pattern !== 'aurora') expect(installed.looks[1]).toMatchObject({
      mode: 'combo', zones: [{ id: 'layer-whole', patternId: pattern }],
    });
    expect(state.installedStartupPatternId).toBe(startup);
    expect(state.currentId).toBe(startup);
    expect(installed.zones).toEqual(zones);
    const byPath = (path: string) => reads.filter(row => row.id === id && row.boot === state.bootId &&
      row.path === path && row.seq > (watermark.get(id) ?? 0));
    await expect.poll(() => byPath('/api/status').map(row => row.body)).toContainEqual(expect.objectContaining({
      cardId: id, bootId: state.bootId, projectId: piece.id, piece: expect.objectContaining(piece),
      ...(mixed ? { firmwareVersion: isTree ? '1.9.1' : '1.9.2', buildNumber: isTree ? 3500 : 3576, buildId: state.buildId } : {}),
      projectRevision: installed.projectRevision, projectFingerprint: installed.projectFingerprint,
      currentLookId: startup, currentPatternId: startup, commandReady: true, playbackReady: true,
    }));
    if (mixed && !isTree) {
      // 1.9.2 verifies a live save without restarting or requiring another Studio zone request.
      await expect(whole).toHaveAttribute('data-swatch-id', pattern);
      await expect(whole).toHaveAttribute('data-playing', 'true');
      const fresh = byPath('/api/status').find(r => r.body.projectFingerprint === installed.projectFingerprint &&
        r.body.projectRevision === installed.projectRevision)!;
      for (const row of byPath('/api/zones')) if (row.seq > fresh.seq) expect(row.body.zones).toEqual(zones);
      // The full timing profile delays this independent bridge read. Keep it separate from browser evidence.
      const result = await card.handleBridge('zones', {});
      expect(result).toMatchObject({ ok: true, response: { blackout: false, zones } });
    } else await expect.poll(() => byPath('/api/zones').map(row => row.body.zones)).toContainEqual(zones);
    const copy = JSON.parse(state.projectStore!.text);
    expect(copy).toMatchObject({ projectId: piece.id, contentHash: state.projectStore!.head, project: { backup: { kind: 'layout-only' } } });
    await expect.poll(() => byPath('/api/projects/read').map(row => row.body)).toContainEqual(copy);
    if (mixed) expect(byPath('/api/projects/read').sort((a, b) => b.seq - a.seq)[0].body).toEqual(copy);
    const online = () => library.projects.get(isTree ? 'c-tree' : 'c-mandala')!.document;
    const wholeLook = (doc: any) => doc.layout.groupings?.groupings.find((g: any) => g.id === doc.layout.groupings.activeId)?.whole?.look?.swatchId;
    await expect.poll(() => wholeLook(online())).toBe(pattern);
    for (const doc of [online(), copy.project]) {
      expect(doc).toMatchObject(piece);
      expect(wholeLook(doc)).toBe(pattern);
      expect(doc.layout.strips.map((s: any) => [s.id, s.pixelCount])).toEqual(stripIds.map((strip, i) => [strip, runs[i]]));
      expect(doc.layout.wiring.outputs).toEqual([expect.objectContaining({ pin: 16, runIds: stripIds.map(strip => 'run-' + strip) })]);
      expect(doc.layout.wiring.runs.map((r: any) => r.source)).toEqual(stripIds.map((stripId, i) => ({ stripId, from: 0, to: runs[i] - 1 })));
    }
  };
  if (real) await page.evaluate(() => { delete (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__; });
  else await quiet(delay);
  const checkOpen = async (id: string, project: typeof tree) => {
    await expect(menu).toHaveAttribute('data-card-id', id, { timeout: 20_000 });
    await expect.poll(() => openId(page)).toBe(project.id);
    await expect(chip).toHaveText('On the card · Installed project', { timeout: 18_000 });
    if (ownerGridPair) {
      await expect(page.getByTestId('project-name-edit')).toHaveText(project.name);
      await expect(page.getByTestId('project-on-card')).toHaveText(id === TREE_CARD ? 'on Oxygen' : 'on Neon');
      await expect(whole).toBeVisible();
      await expect(whole).toHaveAttribute('data-cell-label', 'Whole piece in By GPIO');
      await expect(whole).toHaveAttribute('data-playing', 'true');
      if (stored.has(id)) {
        await expect(whole).toHaveAttribute('data-swatch-id', stored.get(id)!);
        await verifyOwnerCopy(id, stored.get(id)!);
      }
      return;
    }
    if (stored.has(id) && id === MANDALA_CARD) await expect(whole).toHaveAttribute('data-swatch-id', stored.get(id)!);
    if (stored.has(id) && id === TREE_CARD) await expect(page.getByTestId('section-pattern-all')).toHaveText(new RegExp('^' + stored.get(id)! + '$', 'i'));
  };
  try {
    for (const [id, pattern] of [
      [TREE_CARD, 'ocean'], [MANDALA_CARD, 'aurora'], [TREE_CARD, 'plasma'], [MANDALA_CARD, 'fire'], [TREE_CARD, 'ripple'],
    ] as const) {
      const a = id === TREE_CARD ? sky : spirit, b = a === sky ? spirit : sky;
      const project = a === sky ? tree : mandala;
      console.log('Switch', project.name, pattern, new Date().toISOString());
      const choices = (c: typeof a) => c.requests.filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId).map(r => r.body.patternId);
      const state = (c: typeof a) => [c.state.bootId, c.state.projectId, c.state.projectFingerprint, c.state.projectStore?.head,
        configWrites(c).length, c.frames.length, choices(c), ...(mixed ? structuredClone([c.state.projectRevision,
          c.state.installedLooks, c.state.installedZones, c.state.explicitOutputs, c.state.projectStore]) : [])];
      const other = state(b);
      const initial = configs(a).length, previous = backups(a).length, boot = a.state.bootId, copy = a.state.projectStore?.head;
      await edited(id);
      await checkOpen(id, project);
      if (pattern === 'plasma') a.answerAfter('/api/projects/commit', 1_250);
      await page.screenshot({ path: info.outputPath('before-' + pattern + '.png') });
      const frames = a.frames.length;
      const commands = choices(a).length;
      if (ownerGridPair || id === MANDALA_CARD) await whole.click({ timeout: 5_000 });
      else await expect(page.getByTestId('section-target-all')).toHaveAttribute('aria-pressed', 'true');
      if (ownerGridPair) await expect(whole).toHaveClass(/\bis-target\b/);
      await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(pattern, { timeout: 5_000 });
      const fingerprint = a.state.projectFingerprint;
      // Keep only binding checks and the firmware result. Never record controller credentials.
      const receipt = mixed && page.waitForResponse(r => r.request().method() === 'POST' &&
        r.url() === 'http://' + (a === sky ? TREE_HOST : MANDALA_HOST) + '/api/exact/v1/config',
        { timeout: delay + 22_000 }).then(async response => {
        const body = await response.json();
        const at = Date.now();
        const request = response.request();
        return { at, body, status: response.status(),
          liveBound: await request.headerValue('x-lightweaver-live-look') === (a === spirit ? fingerprint : null),
          headBound: await request.headerValue('x-lightweaver-expected-head') === copy,
          generation: Number(await request.headerValue('x-lightweaver-controller-generation')) };
      }).catch(() => null);
      const chosen = Date.now();
      await page.getByTestId('pattern-tile-' + pattern).click({ timeout: 5_000 });
      if (ownerGridPair || id === MANDALA_CARD) await expect(whole).toHaveAttribute('data-swatch-id', pattern);
      else await expect(page.getByTestId('section-pattern-all')).toHaveText(new RegExp('^' + pattern + '$', 'i'));
      await expect.poll(() => a.frames.length > frames || choices(a).length > commands, { timeout: 9000 }).toBe(true);
      if (choices(a).length > commands) {
        expect(choices(a).slice(commands)).toEqual([pattern]);
        await a.waitForPlaying(pattern, 5000);
      }
      await expect(chip).toHaveText('Save pending');
      console.log('Confirmed preview after', Date.now() - chosen);
      await expect.poll(() => configs(a).length, { timeout: delay + 22_000 }).toBe(initial + 1);
      const req = configs(a)[initial];
      expect(req.exact).toEqual({ cardId: id, bootId: boot });
      expect(req.at - chosen).toBeGreaterThanOrEqual(delay);
      expect(JSON.stringify(req.body)).toContain(pattern);
      await expect(button).toHaveAttribute('data-save-state', 'on-card', { timeout: 50_000 });
      await expect(chip).toHaveText('On the card · Installed project', { timeout: 8_000 });
      await expect.poll(() => backups(a).length, { timeout: 16_000 }).toBe(previous + 1);
      const ack = await receipt;
      if (mixed) {
        if (!ack) throw Error('Missing exact firmware acknowledgement for ' + pattern);
        expect(ack).toMatchObject({ status: 200, liveBound: true, body: { ok: true, requiresReboot: a === sky } });
        if (a === spirit) {
          expect(ack.headBound).toBe(true);
          expect(ack.generation).toBeGreaterThan(0);
          expect(a.state.controllerGuard!.visits.filter(v => v.path === '/api/config').at(-1))
            .toMatchObject({ status: 200, generation: ack.generation });
          expect(ack.body).toMatchObject({ liveLookSaved: true, cardId: id, bootId: boot, projectId: project.id,
            projectRevision: req.body.projectRevision, projectFingerprint: req.body.projectFingerprint,
            patternId: req.body.startupPatternId });
        }
      }
      if (mixed && a === spirit) expect(a.state.bootId).toBe(boot);
      else expect(a.state.bootId).not.toBe(boot);
      const backup = backups(a)[previous];
      expect(backup.exact).toEqual({ cardId: id, bootId: a.state.bootId });
      expect(backup.body.projectId).toBe(project.id);
      expect(backup.body.contentHash).toBeTruthy();
      expect(backup.body.contentHash).not.toBe(copy);
      expect(a.state.projectFingerprint).toBe(req.body.projectFingerprint);
      await expect.poll(() => page.evaluate(() => {
        const entries = JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}').recent || [];
        const last = entries.filter((r: any) => r.kind === 'save' && r.step === 'start').at(-1);
        return last?.code === 'quiet-save' && entries.some((r: any) => r.kind === 'save' && r.click === last.click &&
          r.step === 'layout' && r.layoutResult === 'verified' && r.layoutStage === 'readback');
      }), { timeout: 8000 }).toBe(true);
      if (ack) {
        const { press, verified } = await page.evaluate(() => {
          const events = JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1')!).recent;
          const last = events.findLast((r: any) => r.kind === 'save' && r.step === 'layout' && r.layoutResult === 'verified');
          return { press: events.find((r: any) => r.click === last.click - 1 && r.step === 'start').at, verified: last.at };
        });
        expect(press).toBeGreaterThanOrEqual(chosen);
        expect(verified).toBeGreaterThanOrEqual(ack.at);
        console.log('From selection (ms)', project.name, pattern, { request: req.at - press,
          configReceipt: ack.at - press, layoutVerified: verified - press });
      }
      expect(a.state.projectStore?.head).toBe(backup.body.contentHash);
      expect(a.state.projectStore?.projectId).toBe(project.id);
      expect(backups(a)).toHaveLength(previous + 1);
      await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
      const document = () => library.projects.get(a === sky ? 'c-tree' : 'c-mandala')!.document;
      if (ownerGridPair) {
        await verifyOwnerCopy(id, pattern);
      } else if (a === sky) {
        await expect.poll(() => document().layout.patchBoard.patches.map((p: any) => p.playback.patternId)).toEqual(Array(5).fill(pattern));
        expect(document().devices.standaloneController.defaultLook.patternId).toBe(pattern);
        expect(document().devices.standaloneController.playlist[0].patternId).toBe(pattern);
      } else {
        await expect.poll(() => document().layout.groupings.groupings[0].whole.look.swatchId).toBe(pattern);
      }
      expect(a.state.installedZones?.map(z => z.patternId)).toEqual(Array(!ownerGridPair && a === sky ? 5 : 1).fill(pattern));
      expect(req.body.zones?.map((z: any) => z.patternId)).toEqual(a.state.installedZones?.map(z => z.patternId));
      expect(configs(a)).toHaveLength(initial + 1);
      expect(state(b)).toEqual(other);
      stored.set(id, pattern);
      console.log('Saved', project.name, pattern, req.at - chosen, Date.now() - chosen, 'ms');
      await page.screenshot({ path: info.outputPath('kept-' + pattern + '.png') });
    }
    const totals = () => [configWrites(sky).length, configWrites(spirit).length];
    const before = totals();
    await page.reload({waitUntil:'domcontentloaded'});
    await checkOpen(TREE_CARD, tree);
    await edited(MANDALA_CARD);
    await checkOpen(MANDALA_CARD, mandala);
    await page.getByTestId('topbar-brand').click();
    const projects = page.getByRole('dialog', { name: 'Projects' });
    await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await projects.getByRole('button', { name: 'All together' }).click();
    const panel = page.getByTestId('place-panel');
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 15_000 });
    await panel.getByTestId('place-chooser').getByRole('radio', { name: 'All', exact: true }).click();
    if (ownerGridPair) {
      // Both installations still have the original plain Aurora, alongside
      // different Current sections looks. Playing it must not replace either.
      const pair = [sky, spirit];
      const saved = () => pair.map(({ state }, index) => ({
        boot: state.bootId, revision: state.projectRevision, fingerprint: state.projectFingerprint,
        startup: state.installedStartupPatternId, looks: state.installedLooks, zones: state.installedZones,
        outputs: state.explicitOutputs, copy: state.projectStore,
        online: library.projects.get(index ? 'c-mandala' : 'c-tree')!.document,
      }));
      const originals = structuredClone(saved());
      const offsets = pair.map(card => card.requests.length);
      const aurora = panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora', exact: true });
      await expect(aurora).toBeVisible();
      await expect(panel.getByTestId('wall-live-patterns')).toHaveCount(0);
      for (const card of pair) expect(card.state.installedLooks?.[0]).toMatchObject({ id: 'aurora', label: 'Aurora' });
      await aurora.click({ timeout: 8000 });
      await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2. Playing left to right.');
      await expect(panel.getByTestId('place-playing')).toHaveText('Playing Aurora on every piece');
      await expect(aurora).toHaveAttribute('aria-pressed', 'true');
      for (const [i, card] of pair.entries()) {
        const exact = { cardId: i ? MANDALA_CARD : TREE_CARD, bootId: originals[i].boot };
        const clockMs = i ? 599400 : 600000;
        const sent = card.requests.slice(offsets[i]).filter(r => r.method === 'POST' && r.path === '/api/control');
        expect(sent.map(({ exact, body }) => ({ exact, body }))).toEqual([
          { exact, body: { patternId: 'aurora', syncZones: true } },
          { exact, body: { clockMs } },
        ]);
        expect(card.state).toMatchObject({ currentId: 'aurora', sharedClockMs: clockMs });
      }
      expect(saved()).toEqual(originals);
    } else {
      await expect(panel.getByTestId('wall-live-patterns')).toContainText('Live only', { timeout: 8000 });
      await panel.getByTestId('wall-looks').getByRole('button', { name: 'Warm Fade', exact: true }).click({ timeout: 8000 });
      await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
      expect([sky.state.currentId, spirit.state.currentId]).toEqual(['warm-fade', 'warm-fade']);
    }
    expect(totals()).toEqual(before);
    await page.screenshot({ path: info.outputPath('group-return.png') });
  } catch (error) {
    if (!page.isClosed()) { await observe(); await page.screenshot({ path: info.outputPath('stopped.png') }); }
    throw error;
  }
});

// A Layout save installs playback, then stores the editable copy. A commit
// contains hashes, not the actual look. Check the payload and its readback.
async function checkMandalaChange(card: Awaited<ReturnType<typeof keeping>>['cards']['mandala'],
  start: number, bootId: string, patternId: string) {
  const writes = () => configWrites(card).slice(start);
  await expect.poll(() => writes().map((r: any) => r.path), { timeout: 20_000 })
    .toEqual(['/api/config', '/api/projects/commit']);
  const [playback, backup] = writes();
  expect(playback.exact).toEqual({ cardId: MANDALA_CARD, bootId });
  expect(playback.body.piece.id).toBe(mandala.id);
  expect(playback.body.startupPatternId).toBe('lightweaver-section-layout');
  expect(playback.body.zones).toEqual([
    expect.objectContaining({ id: 'layer-whole', patternId, ranges: [{ start: 0, count: 402 }] }),
  ]);
  expect(backup.exact).toEqual({ cardId: MANDALA_CARD, bootId: card.state.bootId });
  expect(backup.body.projectId).toBe(mandala.id);
  await expect.poll(() => card.state.projectStore?.head).toBe(backup.body.contentHash);
  const { project } = JSON.parse(card.state.projectStore!.text);
  expect(project.id).toBe(mandala.id);
  expect(project.backup.kind).toBe('layout-only');
  const { activeId, groupings } = project.layout.groupings;
  expect(groupings.find((g: any) => g.id === activeId)?.whole?.look?.swatchId).toBe(patternId);
  expect(project.layout.strips.map((s: any) => s.pixelCount)).toEqual(mandala.layout.strips.map(s => s.pixelCount));
  expect(writes()).toHaveLength(2);
}

// Use the existing guarded practice cards. Stop at the first wrong recipient,
// wrong stored project or missing acknowledgement. The test clock never runs
// on a physical board. A separate real-time journey covers elapsed playback.
for (const pendingRenewal of [false, true]) test(pendingRenewal
  ? 'quick two-card check · store, reload during renewal and play All'
  : 'switch, store, reopen and play All after a normal reload', async ({ page, baseURL }, info) => {
  test.setTimeout(100_000);
  await page.clock.install();
  const { cards, quiet, edited, firstSave, change } = await keeping(page, baseURL!, true);
  const { tree: sky, mandala: spirit } = cards;
  const looks = (card: typeof sky) => card.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)
    .map(r => r.body.patternId);
  const onBoth = () => [sky.state.currentId, spirit.state.currentId];
  const writes = () => [configWrites(sky).length, configWrites(spirit).length];
  let stored = '';
  let saved = 0;
  await test.step('Open both cards and select Spirit once', async () => {
    expect([sky.state.projectId, spirit.state.projectId]).toEqual([tree.id, mandala.id]);
    expect(writes()).toEqual([0, 0]);
    await edited(MANDALA_CARD);
    await expect.poll(() => openId(page)).toBe(mandala.id);
    await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
    expect(writes()).toEqual([0, 0]);
  });
  await test.step('Establish the installation and change Spirit only', async () => {
    const initial = await firstSave(spirit);
    const saves = () => page.evaluate(() => {
      const trail = JSON.parse(sessionStorage.getItem('lw_card_action_trail_v1') || '{}');
      type Entry = { kind: string; step: string; click: number; code: string; cardId?: string };
      const events: Entry[] = (trail.recent || []).filter((e: Entry) => e.kind === 'save');
      return events.filter(e => e.step === 'ok' && e.code === 'stored').map(e => ({
        trigger: events.find(x => e.click === x.click && x.step === 'start')?.code,
        checked: events.some(x => e.click === x.click && x.step === 'verified' && x.cardId && x.cardId === e.cardId),
      }));
    });
    await expect.poll(saves, { timeout: 4000 }).toEqual([{ trigger: 'manual-save', checked: true }]);
    await quiet(1200);
    const boot = spirit.state.bootId;
    await change('ocean');
    await checkMandalaChange(spirit, initial, boot, 'ocean');
    await expect(page.locator('[data-save-state="on-card"]').first()).toBeVisible({ timeout: 25_000 });
    expect(configWrites(sky)).toEqual([]);
    expect(looks(sky)).toEqual([]);
    expect(await saves()).toEqual([
      { trigger: 'manual-save', checked: true }, { trigger: 'quiet-save', checked: true },
    ]);
    stored = spirit.state.projectFingerprint;
    expect(stored).toBeTruthy();
    saved = initial + 2;
  });
  await test.step('Reload and verify both installed identities before group play', async () => {
    const reads = spirit.requests.filter(r => r.path === '/api/status').length;
    if (pendingRenewal) {
      // Suspend only the next local renewal, after an exact acknowledgement.
      // Reload discards this old document with that callback still pending.
      await page.evaluate(({ id, boot, rev, fingerprint }) => {
        const key = 'lw_card_controller_v1:' + id;
        const locks = navigator.locks;
        const request = locks.request.bind(locks);
        Object.defineProperty(locks, 'request', { configurable: true, value: (name: string, ...args: any[]) => {
          if (name === key) {
            const current = JSON.parse(localStorage.getItem(key) || '{}');
            const hint = JSON.parse(localStorage.getItem('lw_saved_controller_v1:' + id) || '{}');
            const required = JSON.parse(hint.required || '[]');
            if (current.active && !current.busy && current.screen === 'Layout'
              && current.bootId === boot && current.owner === hint.owner && current.generation === hint.generation
              && required[0] === id && required[1] === boot && required[4] === rev && required[5] === fingerprint) {
              (window as any).__heldRenewal = true;
              return new Promise<void>(() => {});
            }
          }
          return Reflect.apply(request, locks, [name, ...args]);
        } });
      }, { id: MANDALA_CARD, boot: spirit.state.bootId, rev: spirit.state.projectRevision, fingerprint: stored });
      await page.waitForFunction(() => (window as any).__heldRenewal === true, null, { timeout: 8000 });
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    for (const id of [MANDALA_CARD, TREE_CARD]) await expect(tab(page, id)).toHaveAttribute('data-dot', 'on', { timeout: 15_000 });
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
    await expect.poll(() => openId(page)).toBe(mandala.id);
    await expect.poll(() => spirit.requests.filter(r => r.path === '/api/status').length).toBeGreaterThan(reads);
    expect([sky.state.projectId, spirit.state.projectId, spirit.state.projectFingerprint]).toEqual([tree.id, mandala.id, stored]);
    expect(writes()).toEqual([0, saved]);
  });
  await test.step('Play to both once and resume after five simulated minutes', async () => {
    await page.getByTestId('topbar-brand').click();
    const projects = page.getByRole('dialog', { name: 'Projects' });
    await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await projects.getByRole('button', { name: 'All together' }).click();
    const panel = page.getByTestId('place-panel');
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found', { timeout: 15_000 });
    const select = (name: string) => panel.getByTestId('place-chooser').getByRole('radio', { name, exact: true }).click({ timeout: 5000 });
    const play = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click({ timeout: 5000 });
    // The deliberate first installation sets the available looks. It did
    // not include Fire, so only the left piece can use that look.
    const beforeSolo = looks(spirit).length;
    await select('1, Left, Tree');
    const alone = spirit.state.currentId;
    await play('Fire');
    await expect(panel.getByTestId('place-sentence')).toContainText('Changed on Tree.');
    expect(onBoth()).toEqual(['fire', alone]);
    await select('All');
    await expect(panel.getByTestId('wall-looks').getByRole('button', { name: 'Fire', exact: true })).toHaveCount(0);
    expect(looks(spirit)).toHaveLength(beforeSolo);
    const before = [looks(sky).length, looks(spirit).length];
    await play('Aurora');
    await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
    expect(onBoth()).toEqual(['aurora', 'aurora']);
    await page.clock.fastForward(300_001);
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
    expect(onBoth()).toEqual(['aurora', 'aurora']);
    expect([looks(sky).slice(before[0]), looks(spirit).slice(before[1])]).toEqual([['aurora'], ['aurora']]);
    expect(writes()).toEqual([0, saved]);
    await page.screenshot({ path: info.outputPath('both-verified.png') });
  });
  await test.step('Read the local action receipts without exposing the card identifiers', async () => {
    await page.goto(STUDIO_ORIGIN + '/#screen=card&section=support&tool=connection-log', { waitUntil: 'domcontentloaded' });
    const report = page.getByTestId('card-action-text');
    await expect(report).toBeVisible();
    const text = await report.inputValue();
    for (const step of ['switch', 'save', 'group']) expect(text.toLowerCase()).toContain(step);
    for (const privateValue of [TREE_CARD, MANDALA_CARD, TREE_HOST, MANDALA_HOST, tree.id, mandala.id]) {
      expect(text).not.toContain(privateValue);
    }
    // Capture the proposed text inside this browser. Leave the real clipboard alone.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async (value: string) => { (window as any).__checkedTrail = value; },
      } });
    });
    const log = page.getByTestId('card-action-trail');
    await log.getByRole('button', { name: 'Copy recent check' }).click();
    await expect(log.getByRole('status')).toContainText('Copied');
    expect(await page.evaluate(() => (window as any).__checkedTrail)).toBe(text);
    await page.screenshot({ path: info.outputPath('receipts.png') });
    await log.getByRole('button', { name: 'Clear recent check' }).click();
    await expect(report).toHaveCount(0);
    await expect(log.getByRole('button', { name: 'Copy recent check' })).toHaveCount(0);
    await expect(log.getByTestId('card-action-summary')).toContainText('No card actions recorded in this tab.');
    expect(await page.evaluate(() => sessionStorage.getItem('lw_card_action_trail_v1'))).toBeNull();
    expect([sky.state.projectId, spirit.state.projectId, spirit.state.projectFingerprint]).toEqual([tree.id, mandala.id, stored]);
    expect(onBoth()).toEqual(['aurora', 'aurora']);
    expect(writes()).toEqual([0, saved]);
  });
});

test('Following never moves the other card, Control or Add under a pointer', async ({ page, baseURL }, info) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1331, height: 940 });
  const { cards, firstSave, change } = await keeping(page, baseURL!);
  await firstSave(cards.tree);
  const selectors = [`.ct-tab[data-card="${TREE_CARD}"]`, `.ct-tab[data-card="${MANDALA_CARD}"]`,
    '[data-testid="controller-menu"]', '[data-testid="card-tabs-add"]'];
  // The verified backup can remount Control. Read all four current boxes
  // and hit targets in one frame, with no handle held across that change.
  type Box = { x: number; y: number; width: number; height: number };
  const bounds = (idle: Box[] = []) => page.evaluate(({ selectors, idle }) => selectors.map((selector, i) => {
    const matches = document.querySelectorAll(selector);
    const node = matches[0];
    if (matches.length !== 1 || !node.isConnected) throw Error('Expected one attached ' + selector);
    const { x, y, width, height } = node.getBoundingClientRect();
    if (!width || !height || !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      throw Error('Expected visible ' + selector);
    }
    const box = idle[i] ?? { x, y, width, height };
    const hit = node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    return { x, y, width, height, hit };
  }), { selectors, idle });
  await expect(tab(page, TREE_CARD).locator('.ct-live')).toHaveCount(0);
  const idle = await bounds();
  await page.screenshot({ path: info.outputPath('controls-before.png') });
  await change('ocean');
  await expect(tab(page, TREE_CARD).locator('.ct-live')).toBeVisible();
  const active = await bounds(idle);
  await page.screenshot({ path: info.outputPath('controls-following.png') });
  for (const [i, before] of idle.entries()) {
    expect.soft(before.hit, 'original target at ' + i).toBe(true);
    expect.soft(active[i].hit, 'same target at ' + i).toBe(true);
    expect.soft(Math.abs(active[i].x - before.x), 'horizontal movement at ' + i).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(active[i].width - before.width), 'width change at ' + i).toBeLessThanOrEqual(1);
  }
});

test('Following keeps both card names and controls reachable on a narrow phone', async ({ page, baseURL }, info) => {
  test.setTimeout(100_000);
  const { cards, firstSave, change } = await keeping(page, baseURL!);
  await firstSave(cards.tree);
  await change('ocean');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expectBothNames(page);
    const following = tab(page, TREE_CARD).locator('.ct-live');
    await expect(following).toBeInViewport({ ratio: 1 });
    await expect(tab(page, MANDALA_CARD).locator('.ct-live')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`phone-following-${width}.png`) });
  }
});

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
  const boot = cards.mandala.state.bootId;
  await change('fire');
  await checkMandalaChange(cards.mandala, onMandala, boot, 'fire');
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
  expect(configWrites(cards.mandala)).toHaveLength(onMandala + 2);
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
  await change('fire', { follows: false });
  await page.waitForTimeout(6000);
  expect(configWrites(cards.tree), 'the other piece stays on its card').toHaveLength(before);
  await expect(page.locator('[data-follow="follows"]')).toHaveCount(0);
  const frames = () => cards.tree.requests.filter((request: any) => request.path === '/api/stream/frame').length;
  const sent = frames();
  await page.waitForTimeout(2000);
  expect(frames(), 'and its lights are left alone').toBe(sent);
  expect(cards.mandala.requests.filter((request: any) => request.method === 'POST' && request.path === '/api/config')).toEqual([]);
});

test('Control remembers failed inactive tab lookups before the first reading without granting control', async ({ page, baseURL }, info) => {
  const { cards } = await studio(page, baseURL!, { linked: true, installedTogether: true, spiritJoining: true });
  const other = tab(page, MANDALA_CARD);
  const panel = page.getByTestId('controller-panel');
  const row = (id: string) => panel.locator(`[data-testid="controller-row"][data-card-id="${id}"]`);
  const read = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await expect(other.locator('.ct-main')).toHaveAttribute('aria-label', /Still joining Wi-Fi/);
  await page.getByTestId('controller-menu').click();
  await expect(row(TREE_CARD)).toBeVisible();
  await expect(row(MANDALA_CARD)).toHaveCount(0);
  cards.mandala.goOffline();
  await read();
  await expect(other).toHaveAttribute('data-dot', 'off');
  await expect(row(MANDALA_CARD)).toHaveCount(0);
  cards.mandala.state.wifiHandoffGeneration = 0;
  cards.mandala.goOnline();
  await read();
  await expect(other).toHaveAttribute('data-dot', 'on');
  const early = row(MANDALA_CARD).getByTestId('before-first-status');
  await expect(early).toContainText(/Before first reading · 1 failed lookup · Wi-Fi pending × [1-9]/);
  await expect(row(TREE_CARD).getByTestId('before-first-status')).toHaveCount(0);
  await expect(row(MANDALA_CARD)).toHaveAttribute('data-stale', 'false');
  await expect(row(MANDALA_CARD)).toHaveAttribute('data-owned', 'false');
  await early.scrollIntoViewIfNeeded();
  await expect(early).toBeInViewport();
  await page.screenshot({ path: info.outputPath('control-first-lookup.png') });
  cards.mandala.goOffline();
  await read();
  await expect(row(MANDALA_CARD)).toHaveAttribute('data-stale', 'true');
  await expect(early).toContainText('1 failed lookup');
  cards.mandala.goOnline();
  await read();
  await expect(other).toHaveAttribute('data-dot', 'on');
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByTestId('topbar-brand').click();
  const projects = page.getByRole('dialog', { name: 'Projects' });
  await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  await projects.getByRole('button', { name: 'All together' }).click();
  const list = page.getByTestId('place-controllers');
  await list.getByText('Who has control?', { exact: true }).click();
  const returned = list.locator(`[data-card-id="${MANDALA_CARD}"]`);
  await expect(returned.getByTestId('before-first-status')).toContainText('1 failed lookup');
  await expect(returned.getByTestId('status-samples')).toContainText('1 missed lookup');
  await returned.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('group-first-lookup.png') });
  expect(cards.mandala.requests.filter(r => r.method === 'POST')).toEqual([]);
  expect(configWrites(cards.tree)).toEqual([]);
});

test('a late alternate-card poll cannot replace a newer offline answer or hide recovery', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, { realTiming: true });
  const spirit = tab(page, MANDALA_CARD);
  await expect(spirit).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const read = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const statusReads = () => cards.mandala.requests.filter(request => request.path === '/api/status').length;
  const count = statusReads();
  const release = cards.mandala.holdNextReply('/api/status');
  try {
    await read();
    await expect.poll(statusReads).toBeGreaterThan(count);
    cards.mandala.goOffline();
    await read();
    await inspectAwayNeon(page, 2500);
  } finally {
    release();
  }
  await cards.mandala.drainReplies();
  await page.waitForTimeout(350);
  const away = page.getByRole('dialog', { name: 'More cards' }).getByRole('button', { name: /Neon/ });
  await expect(away).toHaveAttribute('data-dot', 'off', { timeout: 1200 });
  await expect(spirit).toHaveCount(0);
  await page.keyboard.press('Escape');
  cards.mandala.goOnline();
  await read();
  await expect(spirit).toHaveAttribute('data-dot', 'on');
  await expect(page.getByTestId('card-tabs-more')).toHaveCount(0);
  expect(configWrites(cards.mandala)).toEqual([]);
});

for (const changed of ['card', 'library']) test('the selected Mandala must still match the ' + changed + ' when a slow project arrives', async ({ page, baseURL }) => {
  test.setTimeout(55_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdRead('c-mandala');
  try {
    await press(page, MANDALA_CARD);
    await library.delayedReadStarted;
    await expect(page.getByTestId('card-opening')).toHaveText('Opening Mandala on Neon…');
    if (changed === 'card') {
      cards.mandala.reboot();
      Object.assign(cards.mandala.state, { projectId: 'lwproj-other', projectName: 'Other' });
    } else {
      library.projects.get('c-mandala')!.document = structuredClone(tree);
    }
  } finally {
    library.releaseRead();
  }
  await expect(page.getByTestId('card-opening')).toHaveCount(0);
  await expect(menu(page)).toBeVisible({ timeout: 2500 });
  await expect.poll(() => openId(page)).toBe(tree.id);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

for (const change of ['project', 'revision', 'restart']) test('a failed switch must not resume Tree controls after a change to Sky: ' + change, async ({ page, baseURL }) => {
  test.setTimeout(75_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdRead('c-mandala');
  try {
    await press(page, MANDALA_CARD);
    await library.delayedReadStarted;
    await expect(page.getByTestId('card-opening')).toHaveText('Opening Mandala on Neon…');
    // The next document fails its identity check while another worker
    // changes what is installed on the previous card, at its same address.
    library.projects.get('c-mandala')!.document = structuredClone(tree);
    if (change === 'project') Object.assign(cards.tree.state, { projectId: 'lwproj-other', projectName: 'Different project' });
    if (change === 'revision') Object.assign(cards.tree.state, { projectRevision: 777, projectFingerprint: '9'.repeat(32) });
    if (change === 'restart') cards.tree.reboot();
  } finally {
    library.releaseRead();
  }
  await expect(menu(page)).toBeVisible({ timeout: 25_000 });
  await shot(page, '16-return-changed-' + change);
  await expect.soft(menu(page)).toContainText('Studio disconnected', { timeout: 1500 });
  await expect.poll(() => openId(page)).toBe(tree.id);
  // A disconnection during loading should explain the failed switch.
  // Nobody has asked for a pattern or for recovery yet.
  await expect(page.getByText('That tap was not sent to the card.', { exact: true })).toHaveCount(0, { timeout: 1500 });
  await page.keyboard.press('Escape');
  await page.getByTestId('pattern-tile-plasma').click();
  await page.waitForTimeout(1_600);
  for (const card of [cards.tree, cards.mandala]) {
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual([]);
    expect(configWrites(card)).toEqual([]);
  }
  await expect(page.locator('[data-follow="follows"]')).toHaveCount(0);
});

test('reloading after both the new project and the old card fail keeps the Tree controls away from Spirit', async ({ page, baseURL }) => {
  test.setTimeout(75_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.projectReadFailures.push(503, 503, 503, 503);
  cards.tree.goOffline();
  await press(page, MANDALA_CARD);
  await expect(menu(page)).toBeVisible({ timeout: 30_000 });
  await expect(menu(page)).toContainText('Studio disconnected');
  library.projectReadFailures.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('pattern-tile-plasma')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => openId(page)).toBe(tree.id);
  await page.getByTestId('pattern-tile-plasma').click();
  await page.waitForTimeout(1600);
  await expect(page.locator('[data-follow="follows"]')).toHaveCount(0);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('Keep editing still works when opening another artwork would discard the unsaved Tree', async ({ page, baseURL }) => {
  test.setTimeout(55_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, linked: true });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdNextUpdate();
  try {
    await page.getByTestId('project-name-edit').click();
    await page.getByTestId('project-name-input').fill('Tree draft');
    await page.getByTestId('project-name-input').press('Enter');
    await page.getByTestId('topbar-brand').click();
    const projects = page.getByRole('dialog', { name: 'Projects' });
    await projects.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await projects.getByTestId('artwork-row').filter({ hasText: 'Mandala' }).locator('.artworks-pick').click();
    const prompt = page.getByRole('dialog', { name: 'Replace current project?' });
    await prompt.getByRole('button', { name: 'Keep editing' }).click({ timeout: 6500 });
    await expect(prompt).toBeHidden();
    await expect(page.getByTestId('card-opening')).toHaveCount(0);
    await expect(page.getByTestId('project-name-edit')).toHaveText('Tree draft');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(TREE_CARD);
    expect(configWrites(cards.mandala)).toEqual([]);
    expect(configWrites(cards.tree)).toEqual([]);
  } finally {
    library.releaseUpdate();
  }
});

test('an expired session after replacement never reconnects the new document to the old card', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, { realTiming: true });
  const outcome = await page.evaluate(async card => {
    const { openOnCard } = await import('/src/v3/useFoundCard.js');
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    // The library's explicit failure result if sign-in expires between
    // replacing the editor and associating the resulting online revision.
    const result = await openOnCard(card, async () => ({
      ok: false, replacementCommitted: true, reason: 'stale-session',
    }));
    return { result, state: getCardLinkState().state, cardId: getCardLinkState().card?.id || '' };
  }, { id: MANDALA_CARD, host: MANDALA_HOST });
  expect(outcome.result.reason).toBe('stale-session');
  expect(outcome.state).toBe('disconnected');
  expect(outcome.cardId).toBe('');
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a failed swap retains the preparation error and restores only the original card', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, { realTiming: true });
  const outcome = await page.evaluate(async card => {
    const { openOnCard } = await import('/src/v3/useFoundCard.js');
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    const result = await openOnCard(card, async () => ({
      ok: false, reason: 'no-copy', message: 'The project on this card changed.',
    }), { preserveFailureMessage: true });
    return { result, cardId: getCardLinkState().card?.id };
  }, { id: MANDALA_CARD, host: MANDALA_HOST });
  expect(outcome.result.reason).toBe('no-copy');
  expect(outcome.result.message).toBe('The project on this card changed. Studio returned to the previous card.');
  expect(outcome.cardId).toBe(TREE_CARD);
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

async function emptyLayout(page: Page, baseURL: string) {
  const { cards } = await studio(page, baseURL, { realTiming: true });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-new-layout').click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Untitled Project');
  await expect(tab(page, TREE_CARD)).not.toHaveAttribute('data-edited', 'true');
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  return cards;
}

for (const view of ['Layout', 'compact Layout', 'Patterns']) test('an empty layout cannot replace Tree from ' + view, async ({ page, baseURL }) => {
  const cards = await emptyLayout(page, baseURL!);
  if (view === 'compact Layout') await page.setViewportSize({ width: 390, height: 844 });
  if (view === 'Patterns') await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const put = page.getByTestId(view === 'Patterns' ? 'pattern-install-on-card' : 'layout-check-and-install').first();
  await expect(put).toBeVisible();
  await expect(put).toBeDisabled({ timeout: 2000 });
  await expect(put).not.toHaveClass(/\bprimary\b/);
  await expect(put).toHaveAttribute('title', /add lights/i);
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('renaming an empty layout does not make it available to Put on another card', async ({ page, baseURL }) => {
  const cards = await emptyLayout(page, baseURL!);
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Tomorrow');
  await page.getByTestId('project-name-input').press('Enter');
  await openMenu(page, MANDALA_CARD);
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId('card-menu-put')).toHaveCount(0, { timeout: 2000 });
  await expect(page.getByTestId('card-menu-choose')).toBeEnabled();
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

for (const width of [390, 820, 1440]) test('Layout names the edited card and saves to it when controls are elsewhere at ' + width, async ({ page, baseURL }) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width, height: width < 600 ? 844 : 965 });
  await page.addInitScript(() => localStorage.setItem('lw_layout_owner_mode', '1'));
  const { cards } = await studio(page, baseURL!, { realTiming: true });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  // Manage cards only changes the live controls. Tree is still open.
  const connected = await page.evaluate(async card => {
    const { linkToCard } = await import('/src/v3/useFoundCard.js');
    return linkToCard(card);
  }, { id: MANDALA_CARD, host: MANDALA_HOST });
  expect(connected.ok).toBe(true);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  await expect(tab(page, MANDALA_CARD).getByTestId('card-project-chip')).toBeVisible();
  const save = page.getByTestId('layout-check-and-install').first();
  await expect(save).toBeEnabled();
  await shot(page, '25-save-button-' + width);
  await expect.soft(save).toHaveAccessibleName('Save to Oxygen', { timeout: 2000 });
  if (width < 600) await expect.soft(save).toHaveText('Save to Oxygen', { timeout: 1000 });
  await expect(save).toHaveAttribute('title', /Save to Oxygen/);
  await expect(save).not.toHaveAttribute('title', /connected card|Neon/);
  await expect(save).toBeInViewport({ ratio: 0.95 });
  if (width < 600) expect(await save.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await save.click();
  try {
    await expect(page.getByRole('heading', { name: 'Oxygen', level: 1 })).toBeVisible({ timeout: 14_000 });
    await expect(page.getByRole('button', { name: 'The lights look correct' })).toBeVisible({ timeout: 30_000 });
    expect(configWrites(cards.tree).length).toBeGreaterThan(0);
  } finally {
    await shot(page, '26-save-target-' + width);
    expect(configWrites(cards.mandala)).toEqual([]);
  }
});

test('a replacement and a save distinguish both cards with the same nickname', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!);
  for (const id of [MANDALA_CARD, TREE_CARD]) {
    await tab(page, id).locator('.ct-main').click({ button: 'right' });
    await page.getByTestId('card-menu-rename').click();
    await page.getByTestId('card-menu-name').fill('Gallery artwork');
    await page.getByTestId('card-menu-name').press('Enter');
    await expect(tab(page, id)).toContainText('Gallery artwork');
    await page.keyboard.press('Escape');
  }
  await expect(tab(page, TREE_CARD).locator('.ct-name')).toContainText('Oxygen');
  await expect(tab(page, MANDALA_CARD).locator('.ct-name')).toContainText('Neon');
  const result = await page.evaluate(async card => {
    const { linkToCard } = await import('/src/v3/useFoundCard.js');
    return linkToCard(card);
  }, { id: MANDALA_CARD, host: MANDALA_HOST });
  expect(result.ok).toBe(true);
  await expect(tab(page, MANDALA_CARD).getByTestId('card-project-chip')).toBeVisible();
  await shot(page, '27-alias-edit');
  await expect.soft(page.getByTestId('project-on-card')).toContainText('Oxygen', { timeout: 1500 });
  await expect.soft(page.getByTestId('layout-check-and-install').first()).toHaveAccessibleName(/Save to Oxygen/, { timeout: 1500 });
  await expect(page.getByTestId('layout-check-and-install').first()).toHaveAttribute('title', /Oxygen.*Gallery artwork/);
  await tab(page, MANDALA_CARD).locator('.ct-main').click({ button: 'right' });
  await expect.soft(page.getByTestId('card-summary-name')).toContainText('Neon', { timeout: 1500 });
  await page.getByTestId('card-menu-put').click();
  await expect(menu(page)).toContainText(/will play Tree instead of Mandala/);
  await shot(page, '28-alias-put');
  await expect(page.getByTestId('card-menu-confirm')).toContainText(/Neon.*will play Tree instead of Mandala/, { timeout: 1500 });
  await menu(page).getByRole('button', { name: 'Keep Mandala' }).click();
  await page.getByTestId('card-menu-rename').click();
  await expect(page.getByTestId('card-menu-name')).toHaveValue('Gallery artwork');
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

for (const change of ['rename', 'new layout', 'card changed', 'newer revision', 'reboot', 'none']) test('a delayed Save to Sky is bound to the original layout and edit: ' + change, async ({ page, baseURL }) => {
  test.setTimeout(65_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  // Work on Tree while connected elsewhere. Save to Sky must reconnect Sky
  // before it can act, and that reply can arrive after another edit.
  const connected = await page.evaluate(async card => {
    const { linkToCard } = await import('/src/v3/useFoundCard.js');
    return linkToCard(card);
  }, { id: MANDALA_CARD, host: MANDALA_HOST });
  expect(connected.ok).toBe(true);
  const save = page.getByTestId('layout-check-and-install').first();
  await expect(save).toHaveText('Save to Oxygen');
  let release!: () => void;
  let paused = false;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  await page.route(url => url.hostname === TREE_HOST && url.pathname === '/api/status', async route => {
    paused = true;
    await barrier;
    await route.fallback();
  });
  try {
    await save.click();
    await expect.poll(() => paused).toBe(true);
    await expect(save).toContainText('Connecting Oxygen');
    if (change === 'rename') {
      await page.getByTestId('project-name-edit').click();
      await page.getByTestId('project-name-input').fill('Different edit');
      await page.getByTestId('project-name-input').press('Enter');
      await expect(page.getByTestId('project-name-edit')).toHaveText('Different edit');
    } else if (change === 'new layout') {
      await page.getByTestId('card-tabs-add').click();
      await page.getByTestId('card-tabs-new-layout').click();
      await expect(page.getByTestId('project-name-edit')).toHaveText('Untitled Project');
    } else if (change === 'card changed') {
      Object.assign(cards.tree.state, { projectId: 'lwproj-other', projectName: 'Different project' });
    } else if (change === 'newer revision') {
      Object.assign(cards.tree.state, { projectRevision: 777, projectFingerprint: '9'.repeat(32) });
    } else if (change === 'reboot') {
      cards.tree.reboot();
    }
  } finally {
    release();
  }
  if (change === 'none') {
    await expect(page.getByRole('button', { name: 'The lights look correct' })).toBeVisible({ timeout: 35_000 });
    await expect(page.getByRole('heading', { name: 'Oxygen', level: 1 })).toBeVisible();
  } else {
    await page.waitForTimeout(2400);
    expect(new URL(page.url()).hash).toContain('screen=layout');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(MANDALA_CARD);
    expect(configWrites(cards.tree)).toEqual([]);
  }
  expect(configWrites(cards.mandala)).toEqual([]);
});

async function watchCrossSave(page: Page) {
  // A final-state assertion alone misses the dangerous few frames seen in Guest.
  await page.evaluate(() => {
    const leaks = new Set<string>();
    const inspect = () => {
      for (const item of Array.from(document.querySelectorAll('button, [role="button"]'))) {
        const label = item.textContent?.trim() || '';
        if (/keep (Tree|Mandala) and save to card|put (Tree|Mandala) on it|replace (Tree|Mandala)/i.test(label)
          && (item as HTMLElement).offsetWidth && (item as HTMLElement).offsetHeight) leaks.add(label);
      }
    };
    const observer = new MutationObserver(inspect);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    (window as any).__stopCheckingCrossSave = () => { observer.disconnect(); return Array.from(leaks); };
  });
}

function installCardCopies(cards: Awaited<ReturnType<typeof studio>>['cards']) {
  for (const [card, source] of [[cards.tree, tree], [cards.mandala, mandala]] as const) {
    const envelope = createProjectEnvelope(
      layoutBackupFromProject(source, { owner: { accountId: 'owner', name: 'owner@example.test' }, at: 1 }),
      { source: { kind: 'card', cardId: card.state.cardId } },
    );
    card.state.projectStore = { projectId: envelope.projectId, head: envelope.contentHash, text: canonicalProjectJson(envelope) };
  }
}

test('a second Connect in the address picker opens the selected backup without offering the first project', async ({ page, baseURL }, info) => {
  test.setTimeout(90_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
  installCardCopies(cards);
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  const find = async (host: string, id: string) => {
    await picker.getByLabel('Card address').fill(host);
    await picker.getByRole('button', { name: 'Check address' }).click();
    const row = picker.locator('[data-card-id="' + id + '"]');
    await expect(row).toContainText('Reachable');
    return row.getByRole('button', { name: /^Connect / });
  };
  await (await find(MANDALA_HOST, MANDALA_CARD)).click();
  await expect(page.getByRole('heading', { name: 'Mandala is connected' })).toBeVisible({ timeout: 25_000 });
  const connectTree = await find(TREE_HOST, TREE_CARD);
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  await page.route('http://' + TREE_HOST + '/api/projects/read**', async route => {
    reading = true;
    await hold;
    await route.fallback();
  });
  await watchCrossSave(page);
  try {
    await connectTree.click();
    await expect.poll(() => reading, { timeout: 12_000 }).toBe(true);
    await page.screenshot({ path: info.outputPath('second-connect-pending.png') });
  } finally {
    release();
  }
  const connected = page.getByRole('heading', { name: 'Tree is connected' });
  await expect.soft(connected).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => (window as any).__stopCheckingCrossSave())).toEqual([]);
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(connected).toBeVisible({ timeout: 20_000 });
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST'
    && r.path !== '/api/owner/capability')).toEqual([]);
});

for (const openMenuInstead of [false, true]) test('a remembered card opens on the first tab press while its Wi-Fi check is pending'
  + (openMenuInstead ? ' unless the worker then chooses its menu' : ''), async ({ page, baseURL }, info) => {
  test.setTimeout(75_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=card' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  await page.route('http://' + MANDALA_HOST + '/api/status**', async route => {
    reading = true;
    await hold;
    await route.fallback();
  });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Tree is connected' })).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => reading, { timeout: 12_000 }).toBe(true);
    await press(page, MANDALA_CARD);
    await expect(tab(page, MANDALA_CARD).locator('.ct-main')).toHaveAttribute('aria-busy', 'true');
    if (openMenuInstead) {
      await openMenu(page, MANDALA_CARD);
      await expect(menu(page)).toBeVisible();
    }
    await page.screenshot({ path: info.outputPath('first-tab-while-reading.png') });
  } finally {
    release();
  }
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 15_000 });
  await expect(tab(page, openMenuInstead ? TREE_CARD : MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: openMenuInstead ? 'Tree is connected' : 'Mandala is connected' })).toBeVisible();
  if (openMenuInstead) await expect(menu(page)).toBeVisible();
  expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST'
    && r.path !== '/api/owner/capability')).toEqual([]);
});

test('a pending Fire edit stays with Oxygen after opening Neon', async ({ page, baseURL }, info) => {
  const { cards } = await studio(page, baseURL!, {
    realTiming: true, hash: '?editPattern=fire#screen=pattern',
  });
  const notice = page.getByTestId('pattern-gate-notice');
  await expect(notice).toContainText('That tap was not sent to the card.');
  expect(new URL(page.url()).searchParams.get('editPattern')).toBe('fire');
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on');
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await expect(page).not.toHaveURL(/editPattern=|editLook=/);
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId('pattern-tile-ripple')).toBeVisible();
  await expect(page.getByText(/Opened Fire from the card/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('different-card-no-old-edit.png') });
  for (const card of [cards.tree, cards.mandala]) {
    expect(configWrites(card)).toEqual([]);
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toEqual([]);
  }
});

test('Guest opens the offline piece even if the card needs 2.2 seconds to answer after the transfer', async ({ page, baseURL }, info) => {
  test.setTimeout(80_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
  for (const card of [cards.mandala, cards.tree]) Object.assign(card.state, { firmwareVersion: '1.9.1', buildNumber: 3500 });
  installCardCopies(cards);
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  await picker.getByLabel('Card address').fill(TREE_HOST);
  await picker.getByRole('button', { name: 'Check address' }).click();
  await picker.locator('[data-card-id="' + TREE_CARD + '"]').getByRole('button', { name: /^Connect / }).click();
  const connected = (name: string) => expect(page.getByRole('heading', { name: name + ' is connected' })).toBeVisible({ timeout: 20_000 });
  await connected('Tree');
  await page.keyboard.press('Escape');
  await page.getByTestId('playback-find-another').click();
  const panel = page.getByTestId('find-another-card');
  const open = panel.getByRole('button', { name: 'Open Mandala', exact: true });
  await expect(open).toBeVisible({ timeout: 20_000 });
  let copied = false, checks = 0;
  await page.route(url => url.hostname === MANDALA_HOST && url.pathname === '/api/projects/read', async route => {
    if (route.request().method() === 'GET') copied = true;
    await route.fallback();
  });
  await page.route(url => url.hostname === MANDALA_HOST && url.pathname === '/api/status', async route => {
    if (copied && route.request().method() === 'GET') {
      checks++;
      // Both verification reads exceed the usual short probe. Only the
      // second one has the extra time to prove this card is still current.
      await new Promise(resolve => setTimeout(resolve, 2200));
    }
    await route.fallback();
  });
  await watchCrossSave(page);
  await open.click();
  await connected('Mandala');
  expect(copied).toBe(true);
  expect(checks).toBeGreaterThanOrEqual(2);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  expect(await page.evaluate(() => (window as any).__stopCheckingCrossSave())).toEqual([]);
  expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST'
    && r.path !== '/api/owner/capability')).toEqual([]);
  await page.screenshot({ path: info.outputPath('slow-reply-verified.png') });
});

test('Find another card keeps Open in place and retains both guest tabs after a first pairing by IP', async ({ page, baseURL }, info) => {
  test.setTimeout(110_000);
  await page.setViewportSize({ width: 1333, height: 1282 });
  const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
  for (const card of [cards.mandala, cards.tree]) Object.assign(card.state, { firmwareVersion: '1.9.1', buildNumber: 3500 });
  await page.getByRole('button', { name: 'Wi-Fi or firmware' }).click({ timeout: 18000 });
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
  await dialog.getByText('Connection details', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Enter a known card IP' }).click();
  await dialog.getByLabel('Card hostname').fill(MANDALA_HOST);
  await dialog.getByRole('button', { name: 'Find at this address' }).click();
  await expect(dialog).toContainText(MANDALA_CARD);
  await dialog.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await dialog.getByRole('button', { name: 'Continue in Setup' }).click();
  const connected = (name: string) => expect(page.getByRole('heading', { name: name + ' is connected' })).toBeVisible({ timeout: 20_000 });
  await expect(tab(page, MANDALA_CARD)).toContainText('Mandala');
  // Return to the ordinary Card page once the paired design has opened.
  await expect(page.getByText('Mandala is on this card', { exact: true })).toBeAttached({ timeout: 20_000 });
  await page.goto(STUDIO_ORIGIN + '/#screen=card', { waitUntil: 'domcontentloaded' });
  await connected('Mandala');
  // Keep the last few batches in flight while the first result appears.
  await page.route(url => /^192\.168\.18\.2[0-4]\d$/.test(url.hostname), async route => {
    await new Promise(resolve => setTimeout(resolve, 325));
    await route.abort('connectionrefused');
  });
  await page.getByTestId('playback-find-another').click();
  const panel = page.getByTestId('find-another-card');
  const open = panel.getByRole('button', { name: 'Open Tree', exact: true });
  await expect(open).toBeVisible({ timeout: 25_000 });
  const stop = panel.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible({ timeout: 2000 });
  const box = await open.boundingBox();
  if (!box) throw Error('Missing Open Tree while searching');
  await page.screenshot({ path: info.outputPath('looking-for-second.png') });
  await expect(stop).toBeHidden({ timeout: 25_000 });
  await page.screenshot({ path: info.outputPath('found-second.png') });
  const after = await open.boundingBox();
  if (!after) throw Error('Missing Open Tree after searching');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  expect.soft(Math.abs(after.y - box.y), 'Do not slide Create into the Open position').toBeLessThan(1);
  const original = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent, { x, y });
  expect.soft(original).toBe('Open Tree');
  await watchCrossSave(page);
  if (original === 'Open Tree') await page.mouse.click(x, y);
  else await open.click(); // Also diagnose loss of the first tab when the button moved.
  await connected('Tree');
  await page.screenshot({ path: info.outputPath('opened-second.png') });
  expect(await page.evaluate(() => (window as any).__stopCheckingCrossSave())).toEqual([]);
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  await expect(tab(page, MANDALA_CARD)).toContainText('Mandala', { timeout: 4000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await connected('Tree');
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20000 });
  await press(page, MANDALA_CARD);
  await connected('Mandala');
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST'
    && r.path !== '/api/owner/capability')).toEqual([]);
});

for (const timing of ['while searching', 'after a lost check', 'without an offline backup'] as const) {
  test(timing === 'without an offline backup'
    ? 'Connect holds Tree apart until the worker opens Spirit without an offline backup'
    : 'Connect opens a found Spirit in one press ' + timing, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000);
    const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
    if (timing !== 'without an offline backup') installCardCopies(cards);
    const add = async () => {
      await page.getByTestId('card-tabs-add').click();
      await page.getByTestId('card-tabs-find').click();
    };
    const picker = page.getByRole('region', { name: 'Lightweaver cards' });
    const row = (id: string) => picker.locator('[data-card-id="' + id + '"]');
    const connect = (id: string) => row(id).getByRole('button', { name: /^Connect / });
    const connected = (name: string) => expect(page.getByRole('heading', { name: name + ' is connected' })).toBeVisible({ timeout: 20_000 });
    await add();
    await picker.getByLabel('Card address').fill(TREE_HOST);
    await picker.getByRole('button', { name: 'Check address' }).click();
    await expect(row(TREE_CARD)).toContainText('Reachable');
    await connect(TREE_CARD).click();
    await connected('Tree');
    await page.keyboard.press('Escape');
    await add();
    // Keep unrelated addresses unanswered after Spirit has already replied.
    if (timing === 'while searching') {
      await page.route(url => /^192\.168\.18\.(?:1\d\d|2[0-4]\d)$/.test(url.hostname), async route => {
        await new Promise(resolve => setTimeout(resolve, 590));
        await route.abort('connectionrefused');
      });
    }
    await picker.getByRole('button', { name: 'Find cards', exact: true }).click();
    await expect(row(MANDALA_CARD)).toContainText('Reachable', { timeout: 20_000 });
    const target = connect(MANDALA_CARD);
    let lost = 0;
    if (timing === 'while searching') {
      await expect(picker.getByRole('button', { name: /Finding cards/ })).toBeVisible();
      expect(await target.isEnabled(), 'A verified result can be selected before the scan finishes').toBe(true);
    } else {
      await expect(picker).toContainText('2 cards found.', { timeout: 20_000 });
      if (timing === 'after a lost check') await page.route(url => url.hostname === MANDALA_HOST && url.pathname === '/api/status', async route => {
        expect(route.request().method()).toBe('GET');
        lost++;
        await route.abort('connectionreset');
      }, { times: 1 });
    }
    await watchCrossSave(page);
    await target.click();
    if (timing === 'without an offline backup') {
      await expect(row(MANDALA_CARD)).toContainText('Connected', { timeout: 15_000 });
      await expect(page.getByText('Tree plays on another card.', { exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Open installed project', exact: true }).click();
    }
    await connected('Mandala');
    await page.screenshot({ path: info.outputPath('spirit-after-one-press.png') });
    expect(lost).toBe(timing === 'after a lost check' ? 1 : 0);
    expect(await page.evaluate(() => (window as any).__stopCheckingCrossSave())).toEqual([]);
    await expect(tab(page, MANDALA_CARD)).toContainText('Mandala');
    await expect(tab(page, TREE_CARD)).toContainText('Tree');
    expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST'
      && r.path !== '/api/owner/capability')).toEqual([]);
  });
}

test('a Guest reload never shows Spirit as Tree while waiting for the installed name', async ({ page, baseURL }, info) => {
  test.setTimeout(75_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, signedOut: true, hash: '#screen=card' });
  // Copies may share the embedded project ID but have different names on the
  // two cards. The browser's saved title is not evidence about either board.
  Object.assign(cards.mandala.state, { projectId: tree.id, projectName: 'Mandala Test' });
  await page.evaluate(({ card, host, project }) => {
    localStorage.setItem('lw_project_library_v1', JSON.stringify({ version: 1, records: [
      { id: 'saved-tree', name: project.name, createdAt: 1, updatedAt: 1, projectVersion: project.version, project },
    ] }));
    localStorage.setItem('lw_card_picker_card_v1:' + card, JSON.stringify({
      id: card, cardName: 'Spirit', name: 'Mandala Test', projectId: project.id,
      address: host, host, exactWrites: true, lastSeenAt: new Date().toISOString(),
    }));
  }, { card: MANDALA_CARD, host: MANDALA_HOST, project: tree });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  await page.route('http://' + MANDALA_HOST + '/api/status**', async route => {
    reading = true;
    await hold;
    await route.fallback();
  });
  const spirit = tab(page, MANDALA_CARD);
  const control = page.getByTestId('controller-menu');
  const add = page.getByTestId('card-tabs-add');
  const bounds = () => Promise.all([control, add].map(target => target.boundingBox()));
  let before: Awaited<ReturnType<typeof bounds>> = [];
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tab(page, TREE_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 18_000 });
    await expect.poll(() => reading).toBe(true);
    await expect(spirit).toContainText('Spirit');
    before = await bounds();
    await page.screenshot({ path: info.outputPath('before-spirit-answers.png') });
    expect.soft(await spirit.innerText(), 'never borrow a saved Tree title').not.toContain('Tree');
    expect.soft(await spirit.locator('.ct-main').getAttribute('title')).not.toContain('Tree is on it');
  } finally {
    release();
  }
  await expect(spirit).toHaveAttribute('data-dot', 'on', { timeout: 18_000 });
  await expect(spirit).toContainText('Mandala Test');
  await expect(tab(page, TREE_CARD)).toContainText('Tree');
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  const after = await bounds();
  await page.screenshot({ path: info.outputPath('after-spirit-answers.png') });
  for (const [index, target] of [control, add].entries()) {
    const original = before[index];
    if (!original || !after[index]) throw Error('Missing card controls');
    expect.soft(await target.evaluate((el, box) => el.contains(document.elementFromPoint(
      box.x + box.width / 2, box.y + box.height / 2)), original), 'retain the original button ' + index).toBe(true);
    expect.soft(Math.abs(original.x - after[index]!.x), 'movement of card control ' + index).toBeLessThanOrEqual(1);
  }
  expect([...configWrites(cards.mandala), ...configWrites(cards.tree)]).toEqual([]);
});

test('a clean signed-out switch never flashes a proposal to replace one recovered project with the other', async ({ page, baseURL }, info) => {
  test.setTimeout(95_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  for (const [id, host] of [[MANDALA_CARD, MANDALA_HOST], [TREE_CARD, TREE_HOST]]) {
    await picker.getByLabel('Card address').fill(host);
    await picker.getByRole('button', { name: 'Check address' }).click();
    await expect(picker.locator('[data-card-id="' + id + '"]')).toContainText('Reachable');
  }
  await picker.locator('[data-card-id="' + MANDALA_CARD + '"]').getByRole('button', { name: /^Connect / }).click();
  const connected = (name: string) => expect(page.getByRole('heading', { name: name + ' is connected' })).toBeVisible({ timeout: 25_000 });
  await connected('Mandala');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Card settings' }).click();
  await expect(page.getByText('Mandala is on this card', { exact: true })).toBeVisible();
  for (const [next, piece] of [[TREE_CARD, 'Tree'], [MANDALA_CARD, 'Mandala']]) {
    await watchCrossSave(page);
    await press(page, next);
    await connected(piece);
    await expect(tab(page, next)).toHaveAttribute('data-edited', 'true');
    const leaks = await page.evaluate(() => (window as any).__stopCheckingCrossSave());
    await page.screenshot({ path: info.outputPath('guest-switched-to-' + piece + '.png') });
    expect.soft(leaks, 'Do not offer the previous design while opening ' + piece).toEqual([]);
    if (next === TREE_CARD) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await connected('Tree');
    }
  }
  expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST'
    && r.path !== '/api/owner/capability')).toEqual([]);
});

test('opening Mandala after Tree never offers to keep Tree or replace its project on the next card', async ({ page, baseURL }, info) => {
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=card' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdRead('c-mandala');
  try {
    await press(page, MANDALA_CARD);
    await library.delayedReadStarted;
    await expect(page.getByTestId('card-opening')).toHaveText('Opening Mandala on Neon…');
    await page.screenshot({ path: info.outputPath('opening-no-old-actions.png') });
    for (const id of ['setup-journey', 'card-project-link-primary', 'card-project-link-secondary', 'replace-card-project', 'setup-install-slot']) {
      await expect(page.locator('[data-testid="' + id + '"]:visible')).toHaveCount(0, { timeout: 400 });
    }
    await expect(page.getByRole('button', { name: /keep tree|put tree on|replace tree/i })).toHaveCount(0);
  } finally { library.releaseRead(); }
  await expect(page.getByRole('heading', { name: 'Mandala is connected' })).toBeVisible();
  await expect(tab(page, MANDALA_CARD).locator('.ct-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => openId(page)).toBe(mandala.id);
  expect(configWrites(cards.tree)).toEqual([]);
  expect(configWrites(cards.mandala)).toEqual([]);
});

test('a stalled Mandala project read gives the controls back and a late answer cannot replace Tree', async ({ page, baseURL }) => {
  test.setTimeout(95_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdRead('c-mandala');
  try {
    await press(page, MANDALA_CARD);
    await library.delayedReadStarted;
    await expect(page.getByTestId('card-opening')).toHaveText('Opening Mandala on Neon…');
    // A request that never returns must not lock the modal indefinitely.
    // Releasing the read below must not be necessary to end the switch.
    await expect(page.getByTestId('card-opening')).toHaveCount(0, { timeout: 38_000 });
    await expect(menu(page)).toContainText(/timed out|taking too long|did not open|did not finish/i);
    await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  } finally {
    await shot(page, '17-slow-read');
    library.releaseRead();
  }
  await page.waitForTimeout(1500);
  await expect.poll(() => openId(page)).toBe(tree.id);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Oxygen');
  await page.keyboard.press('Escape');
  await page.getByTestId('pattern-tile-plasma').click();
  await cards.tree.waitForPlaying('plasma', 8_000);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control')).toEqual([]);
  expect([...configWrites(cards.mandala), ...configWrites(cards.tree)]).toEqual([]);
  await press(page, MANDALA_CARD);
  await expect(page.getByTestId('project-on-card')).toHaveText('on Neon');
  await expect.poll(() => openId(page)).toBe(mandala.id);
});

for (const change of ['changes the installed revision', 'starts another Wi-Fi join']) test(`when Spirit ${change} during a slow switch the old controls cannot take it over`, async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const { cards, library } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  library.holdRead('c-mandala');
  try {
    await press(page, MANDALA_CARD);
    await library.delayedReadStarted;
    await expect(page.getByTestId('card-opening')).toHaveText('Opening Mandala on Neon…');
    if (change === 'starts another Wi-Fi join') {
      Object.assign(cards.mandala.state, { stationIp: MANDALA_HOST, wifiHandoffGeneration: 9 });
    } else {
      Object.assign(cards.mandala.state, { projectRevision: 778, projectFingerprint: '9'.repeat(32) });
    }
  } finally {
    library.releaseRead();
  }
  await expect(page.getByTestId('card-opening')).toHaveCount(0);
  await shot(page, change === 'starts another Wi-Fi join' ? '31-late-wifi-join' : '18-target-revision');
  await expect.soft(menu(page)).toBeVisible({ timeout: 2500 });
  await expect.soft(page.getByTestId('project-on-card')).toHaveText('on Oxygen', { timeout: 2500 });
  await page.keyboard.press('Escape');
  await page.getByTestId('pattern-tile-plasma').click();
  await page.waitForTimeout(1800);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path === '/api/control').map(r => r.body?.patternId)).toEqual([]);
  expect([...configWrites(cards.mandala), ...configWrites(cards.tree)]).toEqual([]);
  await expect.poll(() => openId(page)).toBe(tree.id);
});

test('choosing an installed Fire after a Plasma draft still shows Fire after leaving Patterns', async ({ page, baseURL }, info) => {
  const idle = defaultTimingName() === 'real' ? 150_000 : 2_000;
  test.setTimeout(60_000 + idle);
  const { cards } = await studio(page, baseURL!, { realTiming: true, linked: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const controls = () => [cards.tree, cards.mandala].map(card => card.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId)
    .map(r => r.body.patternId));
  await page.getByTestId('pattern-tile-plasma').click();
  await cards.tree.waitForPlaying('plasma', 8_000);
  await press(page, TREE_CARD);
  await page.getByTestId('card-menu-controls').click();
  const select = page.getByTestId('card-control-pattern');
  await expect(select).toBeEnabled();
  await select.selectOption('fire');
  await cards.tree.waitForPlaying('fire', 8_000);
  await expect(select).toBeEnabled();
  await expect(select).toHaveValue('fire');
  await page.getByRole('button', { name: 'Close card controls' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath('installed-fire-after-draft.png') });
  const check = async () => {
    await expect.soft(page.getByTestId('pattern-tile-fire')).toHaveAttribute('aria-pressed', 'true', { timeout: 2_000 });
    await expect.soft(page.getByTestId('pattern-preview-meta')).toContainText(/Plasma/i);
    await expect.soft(page.getByTestId('physical-preview-status')).toContainText(/Fire/i, { timeout: 2_000 });
    await expect.soft(page.getByText('The piece follows your screen', { exact: true })).toHaveCount(0, { timeout: 2_000 });
    expect(controls()).toEqual([['plasma', 'fire'], []]);
    expect([...configWrites(cards.mandala), ...configWrites(cards.tree)]).toEqual([]);
  };
  await check();
  await page.waitForTimeout(idle);
  await check();
  await page.getByRole('button', { name: 'Card', exact: true }).first().click();
  await page.waitForTimeout(2_500);
  await page.screenshot({ path: info.outputPath('installed-fire-on-card.png') });
  expect(controls()).toEqual([['plasma', 'fire'], []]);
  expect(cards.tree.state.currentId).toBe('fire');
  expect([...configWrites(cards.mandala), ...configWrites(cards.tree)]).toEqual([]);
});

test('an earlier Layout edit cannot auto-save over the newer choice in card controls', async ({ page, baseURL }, info) => {
  const quietMs = defaultTimingName() === 'real' ? 120_000 : 10_000;
  test.setTimeout(105_000 + quietMs);
  const { cards, quiet, firstSave, checkCopy, change } = await keeping(page, baseURL!);
  // Let the worker edit and press Next while this installation's backup may
  // still be in flight. Waiting for the copy here would hide a dropped press.
  const expected = await firstSave(cards.tree, { waitForCopy: false });
  await quiet(quietMs);
  await change('ocean');
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', 'follows');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_keep_on_piece_v1'))).toContain(tree.id);
  const from = cards.tree.requests.length;
  await press(page, TREE_CARD);
  await page.getByTestId('card-menu-controls').click({ timeout: 6_000 });
  const next = page.getByRole('button', { name: 'Next pattern', exact: true });
  await expect(next).toBeEnabled();
  await next.click();
  const commands = () => cards.tree.requests.slice(from).filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId);
  await expect.poll(commands, { timeout: 6_000 }).toHaveLength(1);
  await expect(next).toBeEnabled();
  await page.screenshot({ path: info.outputPath('keep-instead-of-saving.png') });
  await page.getByRole('button', { name: 'Close card controls' }).click();
  const installed = commands()[0].body.patternId;
  await checkCopy(cards.tree);
  expect(configWrites(cards.tree)).toHaveLength(expected);
  await page.waitForTimeout(quietMs + 4_000);
  await page.screenshot({ path: info.outputPath('kept-after-quiet.png') });
  expect.soft(configWrites(cards.tree).length).toBe(expected);
  expect.soft(configWrites(cards.mandala)).toHaveLength(0);
  expect.soft(commands().map(r => r.body.patternId)).toEqual([installed]);
  expect.soft(cards.tree.state.currentId).toBe(installed);
  await expect.soft(page.getByTestId('card-project-chip').locator('.ct-live')).toHaveCount(0, { timeout: 1_000 });
  expect.soft(await page.evaluate(() => localStorage.getItem('lw_keep_on_piece_v1'))).toContain(tree.id);
});

for (const [reason, reply] of [
  ['preview kept', { streamKept: true }],
  ['zero outputs', { affectedOutputCount: 0 }],
  ['lights still off', { blackout: true }],
  ['changed boot', { bootId: 'another-boot' }],
] as const) test('the installed pattern menu does not accept an inconsistent confirmation: ' + reason, async ({ page, baseURL }, info) => {
  const { cards } = await studio(page, baseURL!, { realTiming: true, linked: true, hash: '#screen=pattern' });
  await press(page, TREE_CARD);
  await page.getByTestId('card-menu-controls').click();
  const select = page.getByTestId('card-control-pattern');
  await expect(select).toHaveValue('aurora');
  cards.tree.refuse('/api/control', { status: 200, body: {
    ok: true, cardId: TREE_CARD, bootId: cards.tree.state.bootId, patternId: 'fire', appliedPatternId: 'fire',
    confirmedLook: { patternId: 'fire' }, ...reply,
  } });
  await select.selectOption('fire');
  const drawer = page.locator('#card-control-drawer');
  await expect.soft(drawer.getByRole('alert')).toBeVisible({ timeout: 4_000 });
  await page.screenshot({ path: info.outputPath('installed-' + reason.replaceAll(' ', '-') + '.png') });
  await expect.soft(select).toHaveValue('aurora', { timeout: 1_500 });
  const controls = (card: typeof cards.tree) => card.requests.filter(r => r.method === 'POST' && r.body?.patternId);
  expect(controls(cards.tree)).toHaveLength(1);
  expect(controls(cards.mandala)).toHaveLength(0);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

for (const scenario of ['when the zone confirms Fire', 'even when a manual refresh is needed', 'before Patterns opens'])
test('a lost reply to an installed pattern sends it once ' + scenario, async ({ page, baseURL }, info) => {
  const readZones = scenario !== 'even when a manual refresh is needed';
  const cold = scenario === 'before Patterns opens';
  let showPatterns!: () => void;
  const patternsReady = cold ? new Promise<void>(resolve => {
    showPatterns = resolve;
    page.once('close', () => resolve());
  }) : null;
  const { cards } = await studio(page, baseURL!, { linked: true, realTiming: true, hash: '#screen=pattern', patternsReady });
  await press(page, TREE_CARD);
  await page.getByTestId('card-menu-controls').click();
  const drawer = page.locator('#card-control-drawer');
  const select = page.getByTestId('card-control-pattern');
  await expect(select).toHaveValue('aurora');
  cards.tree.respondThenDrop('/api/control', { times: 1 });
  // The active screen also polls zones. It can use up a single empty
  // response before the command. Keep evidence missing until Refresh.
  if (!readZones) cards.tree.refuse('/api/zones', { status: 200, body: { zones: [] }, times: Infinity });
  const start = cards.tree.requests.length;
  await select.selectOption('fire');
  await cards.tree.waitForPlaying('fire', 8_000);
  const zoneReadSince = (index: number) => cards.tree.requests.slice(index)
    .some(r => r.method === 'GET' && r.path === '/api/zones');
  const command = cards.tree.requests.findIndex((r, index) => index >= start && r.method === 'POST'
    && r.path === '/api/control' && r.body?.patternId === 'fire');
  expect(command).toBeGreaterThanOrEqual(start);
  await expect.poll(() => zoneReadSince(command + 1)).toBe(true);
  if (!readZones) {
    await expect(drawer.getByRole('alert')).toContainText('Result not confirmed', { timeout: 5_000 });
    await expect(select).toBeDisabled();
    await page.screenshot({ path: info.outputPath('installed-fire-uncertain.png') });
    const refresh = cards.tree.requests.length;
    cards.tree.refuse('/api/zones', { status: 200, times: 0 });
    await drawer.getByRole('button', { name: 'Refresh card controls' }).click();
    await expect.poll(() => zoneReadSince(refresh)).toBe(true);
  }
  await expect(select).toBeEnabled({ timeout: 6_000 });
  await expect(select).toHaveValue('fire');
  await expect(drawer.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close card controls' }).click();
  if (cold) {
    await expect(page.getByTestId('pattern-tile-fire')).toHaveCount(0);
    showPatterns();
  }
  await page.waitForTimeout(2_000);
  await page.screenshot({ path: info.outputPath(readZones ? 'fire-confirmed-once.png' : 'fire-after-refresh.png') });
  const patterns = (card: typeof cards.tree) => card.requests
    .filter(r => r.method === 'POST' && r.path === '/api/control' && r.body?.patternId).map(r => r.body.patternId);
  expect(patterns(cards.tree)).toEqual(['fire']);
  expect(patterns(cards.mandala)).toEqual([]);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
  await expect(page.getByTestId('pattern-tile-fire')).toHaveAttribute('aria-pressed', 'true', { timeout: 3_000 });
  await expect(page.getByTestId('pattern-tile-aurora')).toHaveAttribute('aria-pressed', 'false');
});

test('a clean worker can cancel USB and select a verified Wi-Fi project without an unassigned reset prompt', async ({ page, baseURL }, info) => {
  await page.addInitScript(() => {
    (window as any).__usbCancellations = 0;
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => [],
      requestPort: async () => {
        (window as any).__usbCancellations++;
        throw new DOMException('No port chosen', 'NotFoundError');
      },
    } });
  });
  const { cards } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', realTiming: true, linked: true, installedTogether: true,
  });
  const choice = page.getByTestId('first-run-guide');
  const spirit = choice.getByRole('button', { name: /Mandala.*Neon/ });
  const sky = choice.getByRole('button', { name: /Tree.*Oxygen/ });
  await expect(spirit).toBeEnabled({ timeout: 18_000 });
  await expect(sky).toBeEnabled();
  const another = choice.getByRole('button', { name: 'Find another card' });
  await another.click();
  await expect.poll(() => page.evaluate(() => (window as any).__usbCancellations)).toBe(1);
  await expect(spirit).toBeEnabled();
  await expect(sky).toBeEnabled();
  await page.screenshot({ path: info.outputPath('cancel-usb-then-wifi.png') });
  const home = page.locator('.card-workspace-body');
  await expect.soft(home.getByRole('button', { name: 'Flash card and start fresh' })).toBeHidden({ timeout: 600 });
  await expect.soft(home.getByRole('region', { name: 'This card' })).toBeHidden({ timeout: 600 });
  await expect.soft(home.getByText('Set up this card', { exact: true })).toBeHidden({ timeout: 600 });
  await expect.soft(home.locator('.card-workspace-chip')).not.toContainText('Not connected', { timeout: 600 });
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  await spirit.click();
  await expect.poll(() => openId(page)).toBe(mandala.id);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true');
  expect(await page.evaluate(() => (window as any).__usbCancellations)).toBe(1);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

test('a clean worker can leave the Wi-Fi choices and still reach saved work without selecting either card', async ({ page, baseURL }) => {
  const { cards } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', realTiming: true, linked: true, installedTogether: true,
  });
  const choice = page.getByTestId('first-run-guide');
  await expect(choice.getByRole('button', { name: /Mandala.*Neon/ })).toBeEnabled({ timeout: 18_000 });
  await choice.getByRole('button', { name: 'Not now' }).click();
  await expect(choice).toBeHidden();
  const open = page.getByRole('button', { name: 'Open saved work', exact: true });
  await expect(open).toBeVisible();
  await open.click();
  await expect(page.getByRole('dialog', { name: 'Projects', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

async function emptyGuestPicker(page: Page, baseURL: string) {
  await page.setViewportSize({ width: 1333, height: 1282 });
  const { cards } = await studio(page, baseURL, {
    realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup',
  });
  await page.getByTestId('card-tabs-add').click({ timeout: 20_000 });
  await page.getByTestId('card-tabs-find').click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  const address = picker.getByLabel('Card address');
  const check = picker.getByRole('button', { name: 'Check address' });
  const row = (id: string) => picker.locator('[data-card-id="' + id + '"]');
  const changes = () => [...cards.tree.requests, ...cards.mandala.requests]
    .filter(r => r.method === 'POST' && r.path !== '/api/owner/capability');
  return { picker, address, check, row, changes, cards };
}

async function holdFirstNetworkPermission(page: Page, host: string) {
  // Pause just this one practice-card GET as a native question would.
  await page.evaluate(host => {
    const permission = Object.assign(new EventTarget(), { state: 'prompt' });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => String(descriptor.name).startsWith('local-network')
      ? Promise.resolve(permission as PermissionStatus) : query(descriptor);
    const original = window.fetch;
    const read = (window as any).__addressRead = { requests: 0, aborts: 0, answer: () => {
      permission.state = 'granted';
      permission.dispatchEvent(new Event('change'));
    } };
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.hostname === host && url.pathname === '/api/status' && init?.redirect === 'error') {
        read.requests++;
        if (permission.state === 'prompt') {
          await new Promise<void>((resolve, reject) => {
            permission.addEventListener('change', () => resolve(), { once: true });
            init?.signal?.addEventListener('abort', () => {
              read.aborts++;
              reject(new DOMException('Cancelled', 'AbortError'));
            }, { once: true });
          });
        }
      }
      return original(input, init);
    };
  }, host);
}

test('Guest Find cards keeps the first request alive through a slow Allow without pairing', async ({ page, baseURL }, info) => {
  const { picker, row, changes, cards } = await emptyGuestPicker(page, baseURL!);
  const shared = 'lightweaver.local';
  await cards.mandala.install(page, [shared]);
  await holdFirstNetworkPermission(page, shared);
  await picker.getByRole('button', { name: 'Find cards' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__addressRead.requests)).toBe(1);
  try {
    // Cross the normal four-second deadline while Chrome is deciding.
    await page.waitForTimeout(5_200);
    await page.screenshot({ path: info.outputPath('pending-find-permission.png') });
    await expect(picker).toContainText('Waiting for local network access. Choose Allow in your browser.', { timeout: 1_500 });
    expect(await page.evaluate(() => (window as any).__addressRead.aborts)).toBe(0);
  } finally {
    await page.evaluate(() => (window as any).__addressRead.answer());
  }
  await expect(row(MANDALA_CARD)).toContainText('Reachable', { timeout: 8_000 });
  await expect(row(MANDALA_CARD).getByRole('button', { name: /^Connect / })).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__addressRead.requests)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect(changes()).toEqual([]);
  await page.screenshot({ path: info.outputPath('after-find-permission.png') });
});

test('Check address gives the worker time to allow the local network before timing the card', async ({ page, baseURL }, info) => {
  const { picker, address, check, row, changes } = await emptyGuestPicker(page, baseURL!);
  await holdFirstNetworkPermission(page, MANDALA_HOST);
  await address.fill(MANDALA_HOST);
  await check.click();
  await expect.poll(() => page.evaluate(() => (window as any).__addressRead.requests)).toBe(1);
  await page.waitForTimeout(5200);
  await page.screenshot({ path: info.outputPath('pending-permission.png') });
  expect.soft(await picker.innerText()).not.toContain('No card replied');
  await expect(picker).toContainText('Waiting for local network access. Choose Allow in your browser.');
  await expect(picker.getByRole('button', { name: 'Cancel check' })).toBeVisible();
  expect.soft(await page.evaluate(() => (window as any).__addressRead.aborts)).toBe(0);
  await page.evaluate(() => (window as any).__addressRead.answer());
  await expect(row(MANDALA_CARD)).toContainText('Reachable', { timeout: 8000 });
  await expect(picker).toContainText(MANDALA_CARD);
  await page.screenshot({ path: info.outputPath('after-permission.png') });
  expect(changes()).toEqual([]);
});

test('A new typed address cannot inherit the previous result or a late reply', async ({ page, baseURL }, info) => {
  const { picker, address, check, row, changes } = await emptyGuestPicker(page, baseURL!);
  await address.fill(MANDALA_HOST);
  await check.click();
  await expect(picker).toContainText(MANDALA_CARD);
  await address.fill(TREE_HOST);
  await page.screenshot({ path: info.outputPath('address-changed.png') });
  await expect.soft(picker).not.toContainText('Card found at this address.', { timeout: 800 });
  await expect(row(MANDALA_CARD)).toContainText('Reachable');
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  await page.route('http://' + TREE_HOST + '/api/status**', async route => {
    reading = true;
    await hold;
    await route.fallback();
  }, { times: 1 });
  try {
    await check.click();
    await expect.poll(() => reading).toBe(true);
    await address.fill(MANDALA_HOST);
  } finally {
    release();
  }
  await expect(check).toBeEnabled();
  await page.screenshot({ path: info.outputPath('previous-reply.png') });
  await expect.soft(picker).not.toContainText('Card found at this address.', { timeout: 800 });
  await expect(address).toHaveValue(MANDALA_HOST);
  await check.click();
  await expect(picker).toContainText(MANDALA_CARD);
  expect(changes()).toEqual([]);
});

test('A second press at the same position cannot connect to the other Wi-Fi card', async ({ page, baseURL }, info) => {
  const { address, check, row, changes } = await emptyGuestPicker(page, baseURL!);
  for (const [host, id] of [[MANDALA_HOST, MANDALA_CARD], [TREE_HOST, TREE_CARD]]) {
    await address.fill(host);
    await check.click();
    await expect(row(id)).toContainText('Reachable');
  }
  const target = row(MANDALA_CARD).getByRole('button', { name: /^Connect / });
  const box = await target.boundingBox();
  if (!box) throw Error('Missing Spirit connection button');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.screenshot({ path: info.outputPath('before-connecting.png') });
  await page.mouse.click(x, y);
  await expect(row(MANDALA_CARD)).toContainText('Connected', { timeout: 16_000 });
  await expect(page.getByRole('heading', { name: 'Mandala is connected' })).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: info.outputPath('after-connecting.png') });
  const under = await page.evaluate(({ x, y }) => {
    const button = document.elementFromPoint(x, y)?.closest('button');
    return button && {
      id: button.closest('[data-card-id]')?.getAttribute('data-card-id'),
      text: button.textContent,
    };
  }, { x, y });
  expect(under?.id, 'A second press must not target a different card').not.toBe(TREE_CARD);
  await expect(row(TREE_CARD)).toContainText('Reachable');
  expect(changes()).toEqual([]);
});

for (const width of [390, 1333]) test('Adding Spirit does not replace the Sky Connect button under the pointer at ' + width, async ({ page, baseURL }, info) => {
  const { address, check, row, changes } = await emptyGuestPicker(page, baseURL!);
  if (width < 500) await page.setViewportSize({ width, height: 844 });
  await address.fill(TREE_HOST);
  await check.click();
  await expect(row(TREE_CARD)).toContainText('Reachable');
  const sky = row(TREE_CARD).getByRole('button', { name: /^Connect / });
  const before = await sky.boundingBox();
  if (!before) throw Error('Missing Sky');
  await page.screenshot({ path: info.outputPath('one-result.png') });
  await address.fill(MANDALA_HOST);
  await check.click();
  await expect(row(MANDALA_CARD)).toContainText('Reachable');
  await page.screenshot({ path: info.outputPath('two-results.png') });
  const x = before.x + before.width / 2, y = before.y + before.height / 2;
  const under = await page.evaluate(({ x, y }) =>
    document.elementFromPoint(x, y)?.closest('button')?.closest('[data-card-id]')?.getAttribute('data-card-id'), { x, y });
  expect(under, 'A later result must not move another Connect into the first target').toBe(TREE_CARD);
  expect(changes()).toEqual([]);
});

test('New layout from Patterns waits for its first real strip without previewing on either card', async ({ page, baseURL }, info) => {
  test.setTimeout(65_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, hash: '#screen=pattern' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await expect(page.getByTestId('pattern-tile-fire')).toBeVisible();
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-new-layout').click();
  await expect(page.getByTestId('project-name-edit')).toHaveText('Untitled Project');
  await expect(page.getByTestId('layout-primitive-picker')).toBeVisible();
  const patterns = page.getByRole('button', { name: 'Patterns', exact: true }).first();
  await patterns.click();
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeDisabled();
  await page.screenshot({ path: info.outputPath('new-layout-patterns.png') });
  const empty = page.getByTestId('patterns-empty');
  await expect(empty).toBeVisible({ timeout: 3000 });
  await expect(save).toHaveText('Add lights first');
  await expect(page.getByTestId('pattern-project-preview')).toHaveCount(0);
  await expect(page.getByTestId('pattern-tile-fire')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/Outer circle|Inner circle|Playing Fire on the card|Studio preview/);
  await empty.getByRole('button', { name: 'Open Layout' }).click();
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.locator('[data-strip-hit]')).toHaveCount(1);
  await patterns.click();
  await expect(empty).toHaveCount(0);
  await expect(page.getByTestId('pattern-project-preview')).toHaveAttribute('data-preview-led-count', /^[1-9]\d*$/);
  await expect(page.getByTestId('pattern-tile-fire')).toBeVisible();
  for (const card of [cards.tree, cards.mandala]) {
    expect(configWrites(card)).toEqual([]);
    expect(card.requests.filter(request => request.method === 'POST'
      && ['/api/control', '/api/stream/start', '/api/stream/frame'].includes(request.path))).toEqual([]);
  }
});

test('Guest can recover from an empty search by card ID and last four without pairing either card', async ({ page, baseURL }, info) => {
  const { picker, address, check, row, changes, cards } = await emptyGuestPicker(page, baseURL!);
  const first = 'lightweaver-' + MANDALA_CARD.slice(-4) + '.local';
  const second = 'lightweaver-' + TREE_CARD.slice(-4) + '.local';
  await cards.mandala.install(page, [first]);
  await cards.tree.install(page, [second]);
  await picker.getByRole('button', { name: 'Find cards' }).click();
  await expect(picker).toContainText('No cards replied.');
  await page.screenshot({ path: info.outputPath('recover-by-id.png') });
  await expect.soft(picker).toContainText(/card ID.*last 4/i, { timeout: 1000 });
  const hosts: string[] = [];
  await page.route(/^http:\/\/[^/]+\.local\/api\/status/, async route => {
    if (route.request().method() === 'GET') hosts.push(new URL(route.request().url()).hostname);
    await route.fallback();
  });
  for (const [input, id, host] of [
    [MANDALA_CARD.toUpperCase(), MANDALA_CARD, first],
    [TREE_CARD.slice(-4).toUpperCase(), TREE_CARD, second],
  ]) {
    await address.fill(input);
    await check.click();
    await expect(picker).toContainText(id);
    await expect(row(id)).toContainText('Reachable');
    await expect(row(id).getByRole('button', { name: /^Connect / })).toBeEnabled();
    expect(hosts.splice(0)).toEqual([host]);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(changes()).toEqual([]);
  }
  await page.screenshot({ path: info.outputPath('both-returned.png') });
  await row(MANDALA_CARD).getByRole('button', { name: /^Connect / }).click();
  await expect(row(MANDALA_CARD)).toContainText('Connected', { timeout: 16_000 });
  await expect(page.getByRole('heading', { name: 'Mandala is connected' })).toBeVisible({ timeout: 20_000 });
  await expect(row(TREE_CARD)).toContainText('Reachable');
  expect(changes()).toEqual([]);
});

test('A different card sharing the requested suffix cannot become a Connect choice', async ({ page, baseURL }, info) => {
  const { picker, address, check, row, changes, cards } = await emptyGuestPicker(page, baseURL!);
  const host = 'lightweaver-' + TREE_CARD.slice(-4) + '.local';
  await cards.tree.install(page, [host]);
  await address.fill('lw-99999999' + TREE_CARD.slice(-4));
  await check.click();
  await expect(picker).toContainText(/different card answered/i);
  await expect(row(TREE_CARD)).toHaveCount(0);
  await expect(picker.getByRole('button', { name: /^Connect / })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  await page.screenshot({ path: info.outputPath('same-suffix-wrong-card.png') });
  await address.fill(TREE_CARD);
  await check.click();
  await expect(picker).toContainText(TREE_CARD);
  await expect(row(TREE_CARD)).toContainText('Reachable');
  expect(changes()).toEqual([]);
});

for (const shared of [false, true]) test('Guest reopening a card from its strips keeps both projects separate'
  + (shared ? ' even with a shared ID and Escape during the read' : ' after a normal switch'), async ({ page, baseURL }, info) => {
  test.setTimeout(85_000);
  const { picker, address, check, row, changes, cards } = await emptyGuestPicker(page, baseURL!);
  // One card can supply an offline layout. The other can supply only the
  // installed strips, which used to keep the previous project's title.
  installCardCopies(cards);
  for (const card of [cards.mandala, cards.tree]) Object.assign(card.state, { firmwareVersion: '1.9.1', buildNumber: 3500 });
  const spiritId = shared ? tree.id : mandala.id;
  Object.assign(cards.mandala.state, {
    projectStore: null, projectId: spiritId, projectName: 'Mandala Test', projectFingerprint: 'c'.repeat(32),
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  const connect = async (host: string, card: string) => {
    await address.fill(host);
    await check.click();
    await expect(row(card)).toContainText('Reachable');
    await row(card).getByRole('button', { name: /^Connect / }).click();
    if (shared && card === TREE_CARD) {
      try {
        await expect.poll(() => reading, { timeout: 12_000 }).toBe(true);
        await expect(page.locator('.ct-opening')).toBeVisible();
        expect.soft(await row(card).textContent()).not.toContain('Connected');
        await page.keyboard.press('Escape');
        await expect(picker).toBeVisible({ timeout: 2000 });
        expect(changes()).toEqual([]);
      } finally {
        release();
      }
    }
    await expect(row(card)).toContainText('Connected', { timeout: 16000 });
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
  };
  const home = (name: string) => page.getByRole('heading', { name: name + ' is connected' });
  await connect(MANDALA_HOST, MANDALA_CARD);
  await expect(home('Mandala Test')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Card settings' }).click();
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Mandala Test');
  if (shared) await page.route('http://' + TREE_HOST + '/api/projects/read**', async route => {
    reading = true;
    await hold;
    await route.fallback();
  });
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  await connect(TREE_HOST, TREE_CARD);
  const offline = page.getByRole('button', { name: 'Open the offline copy', exact: true });
  await expect(offline.or(home('Tree'))).toBeVisible({ timeout: 20000 });
  if (await offline.isVisible()) await offline.click();
  await expect(home('Tree')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Card settings' }).click();
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Tree');
  await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
  await press(page, MANDALA_CARD);
  await expect(home('Mandala Test')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  for (const phase of ['switched', 'reopened']) {
    if (phase === 'reopened') await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 16000 });
    await expect(page.getByTestId('pattern-project-preview')).toBeVisible();
    const title = page.getByTestId('project-name-edit');
    await expect(title).toBeVisible();
    await page.screenshot({ path: info.outputPath('same-editor-' + phase + '.png') });
    expect.soft(await title.innerText()).toBe('Mandala Test');
    expect.soft(await openId(page)).toBe(spiritId);
    const stored = await page.evaluate(() => {
      const get = (key: string) => JSON.parse(localStorage.getItem(key) || '{}');
      const identify = (doc: any) => [doc.id, doc.name, doc.origin?.cardId, doc.layout?.strips?.length];
      const copies = ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(key => {
        const p = get(key);
        return [...identify(p), p.cardBinding?.cardId];
      });
      const records = get('lw_project_library_v1').records.map((r: any) => identify(r.project));
      return { copies, records };
    });
    const partial = [spiritId, 'Mandala Test', MANDALA_CARD, 1];
    expect.soft(stored.copies).toEqual([[...partial, MANDALA_CARD], [...partial, MANDALA_CARD]]);
    expect.soft(stored.records).toHaveLength(2);
    expect.soft(stored.records).toContainEqual(partial);
    expect.soft(stored.records).toContainEqual([tree.id, 'Tree', TREE_CARD, tree.layout.strips.length]);
    expect(changes()).toEqual([]);
  }
});

test('Card settings separates a local title from the name Spirit actually reports', async ({ page, baseURL }, info) => {
  test.setTimeout(65_000);
  const { cards } = await studio(page, baseURL!, { realTiming: true, signedOut: true, hash: '#screen=card' });
  Object.assign(cards.mandala.state, { firmwareVersion: '1.9.1', buildNumber: 3500, projectName: 'Mandala Test' });
  // The browser may still have a rename and the binding of a different
  // board with this same project. Neither is an installation receipt.
  await page.evaluate(({ spirit, host, local }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id: spirit, firmwareVersion: '1.9.1', buildId: 'b'.repeat(40), address: host,
      exactWritesRequired: true, pickerSelectionId: 'worker-picked-spirit',
    }));
    localStorage.setItem('lw_chip_card_host', host);
    localStorage.setItem('lw_autosave_v3', JSON.stringify(local));
    localStorage.setItem('lw_autosave_v3_backup', JSON.stringify(local));
  }, { spirit: MANDALA_CARD, host: MANDALA_HOST,
    local: { ...mandala, name: 'Tree', cardBinding: { cardId: TREE_CARD, at: 1, projectRevision: 1 } } });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 18_000 });
  await page.getByRole('button', { name: 'Card settings' }).click();
  await expect(page.getByTestId('setup-card-project-title').locator('strong')).toHaveText('Mandala Test');
  await expect(page.getByTestId('setup-project-name-edit').locator('strong')).toHaveText('Tree');
  const line = page.getByTestId('card-project-link-line');
  await expect(line).toBeVisible();
  await page.screenshot({ path: info.outputPath('reported-and-local.png') });
  expect.soft(await line.innerText()).toContain('Mandala Test is on this card');
  await expect.soft(page.getByText('Tree plays on another card.', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Find another card', exact: true }).first()).toBeVisible();
  expect([...cards.tree.requests, ...cards.mandala.requests]
    .filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

for (const width of [1333, 390, 320]) {
  test('a new worker can verify an ID from Wi-Fi or firmware before starting a search at ' + width, async ({ page, baseURL }, info) => {
    test.setTimeout(80_000);
    await page.setViewportSize({ width, height: width === 320 ? 650 : 800 });
    const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
    const { firmwareVersion, buildNumber, buildId } = JSON.parse(
      await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'),
    );
    Object.assign(cards.mandala.state, { firmwareVersion, buildNumber, buildId });
    await cards.mandala.install(page, ['lightweaver-' + MANDALA_CARD.slice(-4) + '.local']);
    const calls = () => [...cards.tree.requests, ...cards.mandala.requests];
    const settings = page.getByRole('button', { name: 'Wi-Fi or firmware' });
    await settings.click({ timeout: 18000 });
    const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
    const entry = dialog.getByRole('button', { name: 'Enter card ID or address' });
    await expect(entry).toBeVisible({ timeout: 5_000 });
    // A first visit has no saved card-specific host. Make the direct path
    // apparent before the worker spends time trying generic addresses.
    await expect(dialog.getByText(/Already on Wi-Fi\?.*last four characters.*IP address/)).toBeVisible({ timeout: 2_000 });
    const usb = dialog.getByRole('button', { name: 'Inspect card over USB' });
    const search = dialog.getByRole('button', { name: 'Find card already on Wi-Fi' });
    expect((await usb.boundingBox())!.y).toBeLessThan((await entry.boundingBox())!.y);
    expect((await entry.boundingBox())!.y).toBeLessThan((await search.boundingBox())!.y);
    const picker = dialog.getByRole('region', { name: 'Lightweaver cards' });
    const field = picker.getByLabel('Card address');
    const fits = async () => {
      await expect(dialog).toBeInViewport({ ratio: .99 });
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    };
    await fits();
    const initial = calls().length;
    await entry.press('Enter');
    await expect(field).toBeFocused();
    await fits();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(entry).toBeFocused();
    await entry.click();
    await expect(field).toBeFocused();
    expect(calls()).toHaveLength(initial);
    await field.fill(width === 320 ? MANDALA_CARD : MANDALA_CARD.slice(-4));
    await picker.getByRole('button', { name: 'Check address' }).click();
    const row = picker.locator('[data-card-id="' + MANDALA_CARD + '"]');
    await expect(row).toContainText('Reachable');
    await expect(picker.getByRole('status')).toContainText('Spirit · ' + MANDALA_CARD);
    const connect = row.getByRole('button', { name: /^Connect / });
    await connect.scrollIntoViewIfNeeded();
    await expect(connect).toBeInViewport({ ratio: .99 });
    await fits();
    await page.screenshot({ path: info.outputPath('checked-id-' + width + '.png') });
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    if (width === 390) {
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(settings).toBeFocused();
      expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    } else {
      await connect.click();
      await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on', { timeout: 18_000 });
      await expect(picker).toBeHidden();
      await page.screenshot({ path: info.outputPath('connected-id-' + width + '.png') });
      await expect(dialog.getByText('Update this card before setup continues.', { exact: true })).toBeHidden();
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(MANDALA_CARD);
    }
    expect(calls().filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  });
}

test('a Guest can check a card ID after a Wi-Fi miss and close during a late reply', async ({ page, baseURL }, info) => {
  test.setTimeout(105_000);
  await page.setViewportSize({ width: 390, height: 800 });
  const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
  await page.route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  const settings = page.getByRole('button', { name: 'Wi-Fi or firmware' });
  await settings.click({ timeout: 18_000 });
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  const entry = dialog.getByRole('button', { name: 'Enter card ID or address', exact: true });
  await expect(entry).toBeVisible();
  await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
  await expect(entry).toBeEnabled({ timeout: 2_500 });
  await expect(dialog.getByRole('heading', { name: 'Use the card ID or address' })).toBeVisible({ timeout: 9_000 });
  await expect(dialog).not.toContainText('Check its power');
  await page.screenshot({ path: info.outputPath('empty-wifi-result.png') });
  await entry.click();
  const picker = dialog.getByRole('region', { name: 'Lightweaver cards' });
  const field = picker.getByLabel('Card address');
  await expect(field).toBeFocused();
  const host = 'lightweaver-' + MANDALA_CARD.slice(-4) + '.local';
  await cards.mandala.install(page, [host]);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  await page.route('http://' + host + '/api/status**', async route => {
    requested = true;
    await waiting;
    await route.fallback();
  });
  try {
    await field.fill(MANDALA_CARD);
    await picker.getByRole('button', { name: 'Check address' }).click();
    await expect.poll(() => requested).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(settings).toBeFocused();
  } finally {
    release();
  }
  await settings.click();
  await entry.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await expect(picker.locator('[data-card-id]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect([...cards.tree.requests, ...cards.mandala.requests]
    .filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

for (const enter of [true, false]) {
  test('a Guest can ' + (enter ? 'check an exact ID while the default Wi-Fi name is waiting' : 'let the default Wi-Fi name answer before entering an ID'), async ({ page, baseURL }) => {
    const { cards } = await studio(page, baseURL!, { realTiming: true, cleanWorker: true, signedOut: true, hash: '#screen=card&section=setup' });
    await page.getByRole('button', { name: 'Wi-Fi or firmware' }).click({ timeout: 18_000 });
    const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
    await cards.mandala.install(page, ['lightweaver-' + MANDALA_CARD.slice(-4) + '.local']);
    await cards.tree.install(page, ['lightweaver.local']);
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let requested = false;
    let answered = false;
    await page.route('http://lightweaver.local/api/status**', async route => {
      requested = true;
      await hold;
      await route.fallback();
      answered = true;
    });
    const entry = dialog.getByRole('button', { name: 'Enter card ID or address', exact: true });
    const picker = dialog.getByRole('region', { name: 'Lightweaver cards' });
    try {
      await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
      await expect.poll(() => requested).toBe(true);
      await expect(entry).toBeEnabled({ timeout: 2_500 });
      if (enter) {
        await entry.click();
        const field = picker.getByLabel('Card address');
        await expect(field).toBeFocused();
        await field.fill(MANDALA_CARD);
        await picker.getByRole('button', { name: 'Check address' }).click();
        await expect(picker.getByRole('status')).toContainText('Spirit · ' + MANDALA_CARD);
      }
    } finally { release(); }
    await expect.poll(() => answered).toBe(true);
    if (enter) {
      await expect(picker.getByRole('status')).toContainText('Spirit · ' + MANDALA_CARD);
      await expect(dialog).not.toContainText(TREE_CARD);
      await dialog.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(entry).toBeFocused();
      await expect(dialog.getByRole('button', { name: 'Find card already on Wi-Fi' })).toBeEnabled();
    } else {
      await expect(dialog).toContainText(TREE_CARD);
      await expect(dialog.getByRole('button', { name: 'Connect this card', exact: true })).toBeEnabled();
      await expect(entry).toHaveCount(0);
    }
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect([...cards.tree.requests, ...cards.mandala.requests].filter(r => r.method === 'POST')).toEqual([]);
  });
}

test('Guest Connect in Patterns follows the checked layout from untouched strips with a different project ID', async ({ page, baseURL }, info) => {
  test.setTimeout(75_000);
  const { picker, address, check, row, changes, cards } = await emptyGuestPicker(page, baseURL!);
  installCardCopies(cards);
  for (const card of [cards.mandala, cards.tree]) Object.assign(card.state, { firmwareVersion: '1.9.1', buildNumber: 3500 });
  Object.assign(cards.mandala.state, {
    projectStore: null, projectId: mandala.id, projectName: 'Mandala Test', projectFingerprint: 'c'.repeat(32),
  });
  const connect = async (host: string, id: string) => {
    await address.fill(host);
    await check.click();
    await expect(row(id)).toContainText('Reachable');
    await row(id).getByRole('button', { name: /^Connect / }).click();
    await expect(row(id)).toContainText('Connected', { timeout: 16000 });
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
  };
  await connect(MANDALA_HOST, MANDALA_CARD);
  await expect(page.getByRole('heading', { name: 'Mandala Test is connected' })).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const title = page.getByTestId('project-name-edit');
  await expect(title).toHaveText('Mandala Test');
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  await watchCrossSave(page);
  await connect(TREE_HOST, TREE_CARD);
  // No "Open the offline copy" or additional tab selection to finish a switch.
  for (const phase of ['connected', 'reload']) {
    if (phase === 'reload') {
      // Check before startup can repair a stale recovery copy from the card.
      await page.addInitScript(() => {
        if (window === window.top) (window as any).__recoveredId = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').id;
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      expect(await page.evaluate(() => (window as any).__recoveredId)).toBe(tree.id);
    }
    await expect(page.getByTestId('pattern-project-preview')).toBeVisible({ timeout: 16000 });
    await page.screenshot({ path: info.outputPath('guest-strips-' + phase + '.png') });
    await expect(title).toHaveText('Tree');
    await expect(tab(page, TREE_CARD)).toHaveAttribute('data-edited', 'true');
    await expect(tab(page, MANDALA_CARD)).toBeVisible();
    await expect(page.getByText(/Open (Hardware|Card) and verify that this exact Studio project/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Save to (Spirit|Mandala)/ })).toHaveCount(0);
    // The recovery write is debounced. Keep watching for cross-card actions
    // while it settles, with no extra interaction or retry of Connect.
    if (phase === 'connected') {
      await expect.poll(() => openId(page)).toBe(tree.id);
      expect(await page.evaluate(() => (window as any).__stopCheckingCrossSave())).toEqual([]);
    } else expect(await openId(page)).toBe(tree.id);
    expect(changes()).toEqual([]);
  }
});

test('switching cards keeps the active online project and its newer composition over an older installed browser copy', async ({ page, baseURL }) => {
  const older = createDefaultProject();
  older.id = tree.id;
  older.name = tree.name;
  older.layout.starterPending = false;
  older.devices.standaloneController.defaultLook.patternId = 'ocean';
  const shared = structuredClone(older);
  shared.devices.standaloneController.defaultLook.patternId = 'aurora';
  shared.layout.groupings = {
    version: 3, activeId: 'g1', swatches: {},
    groupings: [{ id: 'g1', name: 'Original', stripLooks: {}, layers: [{
      id: 'p1', name: 'Ring', mirrorOf: null, look: { swatchId: 'fire' },
      children: shared.layout.strips.map(strip => ({ stripId: strip.id })),
    }] }],
  };
  const installedMandala = cardProjectFingerprint(older);
  expect(installedMandala).toMatch(/^[a-f0-9]{16,64}$/);
  expect(cardProjectFingerprint(shared)).toMatch(/^[a-f0-9]{16,64}$/);
  expect(cardProjectFingerprint(shared)).not.toBe(installedMandala);
  const { cards, library } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', realTiming: true, sharedProject: shared, mandalaSaved: false, installedMandala,
  });
  const active = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_cloud_active_project_v1') || 'null'));
  const installed = () => [cards.tree, cards.mandala].map(c => [c.state.projectId, c.state.projectRevision, c.state.projectFingerprint]);
  const before = installed();
  for (const id of [TREE_CARD, MANDALA_CARD]) await expect(tab(page, id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await press(page, TREE_CARD);
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', TREE_CARD);
  await expect.poll(active).toMatchObject({ id: 'c-tree', projectId: shared.id, principal: 'worker:worker:ready' });
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  await page.getByTestId('comp-add').click();
  await page.keyboard.type('Winter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('comp-name-c2')).toHaveText('Winter');
  const online = () => library.projects.get('c-tree')!.document.layout.groupings;
  await expect.poll(() => online()?.groupings[0].columns?.[1]?.name).toBe('Winter');
  await expect(page.getByTestId('project-online-status')).toHaveText('Saved online');
  const association = await active();
  const design = structuredClone(online());

  // Spirit's exact older installation exists locally. It is valid recovery
  // evidence, but switching the output must not replace this open document.
  await page.evaluate(project => {
    const local = JSON.parse(localStorage.getItem('lw_project_library_v1') || '{"version":1,"records":[]}');
    local.records.push({ id: 'spirit-installed', name: project.name, createdAt: 1, updatedAt: 1, projectVersion: project.version, project });
    localStorage.setItem('lw_project_library_v1', JSON.stringify(local));
  }, older);
  await press(page, MANDALA_CARD);
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
  await expect(tab(page, MANDALA_CARD)).toHaveAttribute('data-dot', 'on');
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', MANDALA_CARD);
  await expect(page.getByTestId('card-opening')).toHaveCount(0);
  expect(await active()).toMatchObject({ id: 'c-tree', projectId: shared.id, principal: association.principal });
  await expect(page.getByTestId('comp-name-c2')).toHaveText('Winter');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout?.groupings)).toEqual(design);
  expect(online()).toEqual(design);
  expect([...library.projects.keys()]).toEqual(['c-tree']);
  expect(installed()).toEqual(before);
  expect(cards.mandala.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
});

for (const start of ['unsaved', 'saved', 'control only'] as const) test(
  'quick return to the shared composition keeps the other card’s edit off this card until a new press' +
    (start === 'unsaved' ? '' : ' (' + start + ')'), async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const shared = createDefaultProject();
  shared.id = tree.id;
  shared.name = tree.name;
  shared.layout.starterPending = false;
  shared.layout.symmetryOfferDismissed = true;
  shared.layout.wiring.locked = true;
  shared.layout.wiring.verified = true;
  shared.devices.standaloneController.defaultLook.patternId = 'fire';
  shared.layout.groupings = {
    version: 3, activeId: 'g1', swatches: {},
    groupings: [{ id: 'g1', name: 'By GPIO', seeded: true, stripLooks: {}, whole: { look: { swatchId: 'fire' } }, layers: [{
      id: 'p16', name: 'GPIO 16', mirrorOf: null, look: null, children: shared.layout.strips.map(strip => ({ stripId: strip.id })),
    }] }],
  };
  const older = structuredClone(shared);
  older.devices.standaloneController.defaultLook.patternId = 'aurora';
  older.layout.groupings.groupings[0].whole.look.swatchId = 'aurora';
  const installedMandala = cardProjectFingerprint(older);
  expect(installedMandala).toMatch(/^[a-f0-9]{16,64}$/);
  expect(installedMandala).not.toBe(cardProjectFingerprint(shared));
  await page.addInitScript(ms => {
    localStorage.setItem('lw_layout_owner_mode', '1');
    (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = ms;
  }, start === 'saved' ? 2500 : 600_000);
  const { cards, library } = await studio(page, baseURL!, {
    cleanWorker: true, hash: '', sharedProject: shared, mandalaSaved: false, sharedRingRevision: 4, installedMandala,
  });
  const whole = page.getByTestId('layer-effect-whole');
  const status = page.getByTestId('piece-status');
  const grant = () => page.evaluate(id => JSON.parse(localStorage.getItem('lw_card_controller_v1:' + id) || '{}'), TREE_CARD);
  const markers = () => page.evaluate(() => JSON.parse(localStorage.getItem('lw_keep_on_piece_edits_v1') || '[]'));
  const configs = () => configWrites(cards.tree).filter((request: any) => request.path === '/api/config');
  const select = async (id: string) => {
    await press(page, id);
    await expect(tab(page, id)).toHaveAttribute('data-edited', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', id);
    await expect(page.getByTestId('card-opening')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_cloud_active_project_v1') || 'null')))
      .toMatchObject({ id: 'c-tree', projectId: shared.id, principal: 'worker:worker:ready' });
  };
  const edit = async (id: string) => {
    await page.getByTestId('layers-whole-piece').click();
    await page.getByTestId('pattern-swatch-' + id).click();
    await expect(whole).toHaveAttribute('data-pattern', id);
    await expect(status).toHaveAttribute('data-follow', 'follows', { timeout: 15_000 });
  };
  for (const id of [TREE_CARD, MANDALA_CARD]) await expect(tab(page, id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await select(TREE_CARD);
  await page.getByTestId('room-switch').getByRole('button', { name: 'Layout', exact: true }).click();
  await page.getByTestId('mode-arrange').click();
  await expect(whole).toHaveAttribute('data-pattern', 'fire');
  await expect(page.getByTestId('layout-check-and-install')).toHaveAttribute('data-save-state', 'on-card');
  if (start === 'control only') {
    const controls = page.getByTestId('controller-menu');
    await controls.click();
    await page.getByTestId('controller-claim').click();
    await expect(controls).toHaveAttribute('data-state', 'owned');
    await page.getByTestId('controller-panel').getByRole('button', { name: 'Close' }).click();
    await expect(status).toHaveAttribute('data-follow', 'follows');
  } else {
    await edit('ocean');
    await expect.poll(markers).toHaveLength(1);
  }
  await expect.poll(() => cards.tree.frames.length).toBeGreaterThan(1);
  if (start === 'saved') {
    await expect.poll(() => configs().length, { timeout: 32_000 }).toBe(1);
    expect(JSON.stringify(configs()[0].body)).toContain('ocean');
    await expect.poll(markers, { timeout: 32_000 }).toEqual([]);
    await expect(page.getByTestId('layout-check-and-install')).toHaveAttribute('data-save-state', 'on-card');
    await page.evaluate(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 600_000; });
  }
  if (start !== 'unsaved') expect(await markers()).toEqual([]);
  const firstWrites = configWrites(cards.tree);
  if (start !== 'saved') expect(firstWrites).toEqual([]);
  const generation = (await grant()).generation;
  expect(generation).toBeGreaterThan(0);
  await select(MANDALA_CARD);
  await expect(whole).toHaveAttribute('data-pattern', start === 'control only' ? 'fire' : 'ocean');
  await edit('ripple');
  await expect.poll(() => cards.mandala.frames.length).toBeGreaterThan(1);
  const expectedMarkers = start === 'unsaved' ? [TREE_CARD, MANDALA_CARD] : [MANDALA_CARD];
  await expect.poll(markers).toHaveLength(expectedMarkers.length);
  const unsaved = await markers();
  expect(unsaved.map((item: any) => item.cardId).sort()).toEqual(expectedMarkers.sort());

  // A still has its original grant. A passive return must neither stream B's
  // latest edit nor spend A's outstanding save on that shared picture.
  const before = cards.tree.frames.length;
  const quietMs = 2500;
  await page.evaluate(ms => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = ms; }, quietMs);
  await select(TREE_CARD);
  await expect(whole).toHaveAttribute('data-pattern', 'ripple');
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-state', 'owned');
  expect((await grant()).generation).toBe(generation);
  expect((await grant()).expiresAt).toBeGreaterThan(Date.now());
  expect([...library.projects.keys()]).toEqual(['c-tree']);
  await expect.poll(() => library.projects.get('c-tree')!.document.layout.groupings.groupings[0].whole.look.swatchId).toBe('ripple');
  await page.waitForTimeout(quietMs + 1600);
  expect(cards.tree.frames).toHaveLength(before);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual(firstWrites);
  expect(await markers()).toEqual(unsaved);
  if (start !== 'unsaved') return;
  await expect(status).toHaveAttribute('data-follow', 'paused');

  // A deliberate repeat auditions this picture on A without authorizing
  // storage. A genuine subsequent change must still save on A alone.
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'ripple');
  await expect(status).toHaveAttribute('data-follow', 'paused');
  expect(cards.tree.frames).toHaveLength(before);
  await page.getByTestId('pattern-tile-ripple').click();
  await expect.poll(() => cards.tree.frames.length, { timeout: 10_000 }).toBeGreaterThan(before + 2);
  await expect(status).toHaveAttribute('data-follow', 'follows');
  await page.waitForTimeout(quietMs + 1200);
  expect([...configWrites(cards.tree), ...configWrites(cards.mandala)]).toEqual([]);
  expect(await markers()).toEqual(unsaved);
  await page.getByTestId('pattern-tile-plasma').click();
  await expect(page.getByTestId('comp-cell-c1-whole')).toHaveAttribute('data-swatch-id', 'plasma');
  await expect.poll(() => configs().length, { timeout: 25_000 }).toBe(1);
  expect(JSON.stringify(configs()[0].body)).toContain('plasma');
  expect(configWrites(cards.mandala)).toEqual([]);
});
