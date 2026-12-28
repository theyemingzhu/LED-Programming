import { expect, test, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { createDefaultPatchBoard } from '../src/lib/patchBoard.js';
import { makeDefaultWiring } from '../src/lib/wiringModel.js';
import { layoutBackupFromProject } from '../src/lib/cardLayoutBackup.js';
import { canonicalProjectJson, createProjectEnvelope } from '../src/lib/projectRepository.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { cardState } from './harness/cardStates';
import { LibraryFixture } from './harness/libraryFixture';
import { isLoopbackHost, physicalCardAllowed } from './harness/networkGuard';
import { createPracticeCard } from './harness/practiceTiming';

const spirit = { id: 'lw-00112233b012', host: 'lightweaver-b012.local', ip: '10.241.7.12',
  name: 'Spirit', projectId: 'lwproj-guest-mandala', title: 'Mandala Test', pins: [[16, 12]] };
const sky = { id: 'lw-00112233a553', host: 'lightweaver-a553.local', ip: '10.241.7.53',
  name: 'Sky', projectId: 'lwproj-guest-tree', title: 'Tree', pins: [[16, 155], [15, 127], [18, 126], [17, 145]] };

function practiceCard(piece: typeof spirit, oldTree = false) {
  const outputs = piece.pins.map(([pin, pixels]) => ({
    id: 'out' + pin, pin, pixels, segments: [{ id: 'run-s' + pin, count: pixels, direction: 'forward' as const }],
  }));
  const installed = {
    ...cardState('installed-different'), exactWrites: true, ownerNoTouch: true, firmwareVersion: '1.9.1', buildNumber: 3500,
    cardNameSupported: true, cardName: piece.name, projectId: piece.projectId, projectName: piece.title,
    stationIp: piece.ip, pin: 16, pixels: outputs.reduce((sum, output) => sum + output.pixels, 0),
    currentId: 'fire', currentIndex: 2, projectFingerprint: (piece === sky ? 'a' : 'c').repeat(32),
  };
  const { card } = createPracticeCard(installed, {
    cardId: piece.id, initialOutputs: outputs, timing: 'real', previewPlayback: { syncZones: false, zones: [] },
    overrides: { spontaneousSilence: null, unsettledAfterRestart: null },
  });
  card.state.bootId = 'boot-' + piece.name;
  // In the original failure only Sky provided a saved layout. In the
  // second case both have copies, but Sky last saved playback separately.
  if (piece === sky || oldTree) {
    const tree = createDefaultProject();
    tree.id = piece.projectId;
    tree.name = piece.title;
    if (oldTree) {
      tree.devices.standaloneController.defaultLook.patternId = piece === sky ? 'plasma' : 'fire';
      Object.assign(card.state, {
        installedStartupPatternId: 'fire',
        installedLooks: card.state.patterns.map(p => ({ ...p, preset: p.id, mode: 'procedural' })),
      });
    }
    const strips = outputs.map(({ pin, pixels: count }, column) => {
      const pixels = Array.from({ length: count }, (_, i) => ({ x: 100 + column * 110, y: 30 + i * 2 }));
      return { ...tree.layout.strips[0], id: 's' + pin, name: 'Branch ' + pin, pixels, pixelCount: count,
        pathData: 'M ' + pixels.map(p => p.x + ' ' + p.y).join(' L ') };
    });
    const wiring = makeDefaultWiring(strips);
    wiring.outputs = outputs.map(({ id, pin }) => ({ id, pin, name: 'Output ' + pin, runIds: ['run-s' + pin] }));
    Object.assign(tree.layout, { starterPending: false, strips, wiring,
      patchBoard: { ...createDefaultPatchBoard(strips), dataWireCount: outputs.length } });
    const envelope = createProjectEnvelope(
      layoutBackupFromProject(tree, { owner: { accountId: 'owner', name: 'owner@example.test' }, at: 1 }),
      { source: { kind: 'card', cardId: piece.id } },
    );
    card.state.projectStore = { projectId: envelope.projectId, head: envelope.contentHash, text: canonicalProjectJson(envelope) };
  }
  return card;
}

async function guestStart(page: Page, baseURL: string | undefined, first = spirit) {
  test.setTimeout(110_000);
  if (physicalCardAllowed || !baseURL || !isLoopbackHost(new URL(baseURL).hostname)) throw Error('Requires guarded local practice mode');
  // Only the explicit page routes below can answer away from loopback.
  await page.context().route(url => !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await installHttpsStudio(page, baseURL);
  const guest = new LibraryFixture(null);
  guest.markFrontDoorSeen = false;
  await guest.install(page);
  await page.addInitScript(() => { (window as any).__lwFrontDoor = 'on'; });
  await allowLocalNetwork(page);
  const a = practiceCard(spirit, first === sky), b = practiceCard(sky, first === sky);
  await a.install(page, [spirit.host, spirit.ip]);
  await b.install(page, [sky.host, sky.ip]);
  const unchanged = () => {
    for (const card of [a, b]) {
      expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path)).toEqual([]);
      expect(card.frames).toHaveLength(0);
    }
  };
  const tab = (id: string) => page.locator('.ct-tab[data-card="' + id + '"]');
  const home = page.getByTestId('card-playback-home');
  const heading = (title: string) => home.getByRole('heading', { name: title + ' is connected', exact: true });
  await page.goto(STUDIO_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('front-door-studio').click();
  await page.getByTestId('first-run-guide').getByRole('button', { name: 'Wi-Fi or firmware' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
  const known = dialog.getByRole('button', { name: 'Enter a known card IP' });
  if (!await known.isVisible()) await dialog.getByText('Connection details', { exact: true }).click();
  await known.click();
  await dialog.getByLabel('Card hostname').fill(first.host);
  await dialog.getByRole('button', { name: 'Find at this address' }).click();
  await expect(dialog).toContainText(first.id);
  return { dialog, tab, unchanged, home, heading, a, b };
}

async function returnToSpirit(page: Page, baseURL: string | undefined) {
  const { dialog, tab, unchanged, home, heading, b } = await guestStart(page, baseURL);
  await dialog.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await dialog.getByRole('button', { name: /^(Continue in Setup|Done)$/ }).click();
  await expect(tab(spirit.id)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
  if (new URLSearchParams(new URL(page.url()).hash.slice(1)).has('task')) {
    await page.getByRole('button', { name: 'Card', exact: true }).first().click();
  }
  await expect(heading(spirit.title)).toBeVisible({ timeout: 20_000 });
  await expect(home).toContainText('12 lights');
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  await picker.getByLabel('Card address').fill(sky.host);
  await picker.getByRole('button', { name: 'Check address' }).click();
  const row = picker.locator('[data-card-id="' + sky.id + '"]');
  await expect(row).toContainText('Reachable');
  await row.getByRole('button', { name: /^Connect / }).click();
  await expect(row).toContainText('Connected', { timeout: 16_000 });
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  const offline = page.getByRole('button', { name: 'Open the offline copy', exact: true });
  await expect(offline.or(heading(sky.title))).toBeVisible({ timeout: 20_000 });
  if (await offline.isVisible()) await offline.click();
  await expect(heading(sky.title)).toBeVisible({ timeout: 20_000 });
  await expect(home).toContainText('553 lights');
  await expect(tab(sky.id)).toHaveAttribute('data-edited', 'true');
  expect(b.requests.some(r => r.path === '/api/projects/read')).toBe(true);
  unchanged();

  await tab(spirit.id).locator('.ct-main').click();
  await expect(heading(spirit.title)).toBeVisible({ timeout: 20_000 });
  await expect(home).toContainText('12 lights');
  await home.getByTestId('play-patterns').click();
  const drawer = page.locator('#card-control-drawer');
  await expect(drawer.getByRole('heading', { name: spirit.title, exact: true })).toBeVisible();
  await expect(drawer.getByTestId('card-control-pattern')).toHaveValue('fire');
  await drawer.getByRole('button', { name: 'Close card controls' }).click();
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  return { tab, unchanged, skyCard: b };
}

test('Guest returns from Sky’s offline Tree to Spirit’s installed Mandala through Play patterns and reload', async ({ page, baseURL }, info) => {
  const { tab, unchanged } = await returnToSpirit(page, baseURL);
  for (const phase of ['returned', 'reloaded']) {
    if (phase === 'reloaded') await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(tab(spirit.id)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
    await expect(tab(spirit.id)).toContainText(spirit.title);
    await expect(page.getByTestId('pattern-project-preview')).toHaveAttribute('data-preview-led-count', '12');
    await expect.soft(page.getByTestId('project-name-edit'), phase).toHaveText(spirit.title);
    await expect.soft(page.getByTestId('patterns-artwork-name'), phase).toHaveText(spirit.title);
    await page.screenshot({ path: info.outputPath('guest-' + phase + '.png') });
    const copies = await page.evaluate(() => {
      const read = (key: string) => JSON.parse(localStorage.getItem(key) || '{}');
      const describe = (p: any) => [p.id, p.name, p.origin?.cardId,
        p.layout?.strips?.reduce((n: number, s: any) => n + s.pixelCount, 0)];
      return {
        autosaves: ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(key => {
          const p = read(key);
          return [...describe(p), p.cardBinding?.cardId];
        }),
        library: read('lw_project_library_v1').records?.map((r: any) => describe(r.project)),
      };
    });
    const mandala = [spirit.projectId, spirit.title, spirit.id, 12];
    expect.soft(copies.autosaves, phase).toEqual([[...mandala, spirit.id], [...mandala, spirit.id]]);
    expect.soft(copies.library, phase).toHaveLength(2);
    expect.soft(copies.library, phase).toContainEqual(mandala);
    expect.soft(copies.library, phase).toContainEqual([sky.projectId, sky.title, sky.id, 553]);
    unchanged();
  }
});

test('Guest returning to Sky from Patterns keeps Spirit when Tree’s saved layout cannot be read', async ({ page, baseURL }, info) => {
  const { tab, unchanged, skyCard } = await returnToSpirit(page, baseURL);
  const heading = page.getByTestId('patterns-artwork-name');
  const preview = page.getByTestId('pattern-project-preview');
  const skyButton = tab(sky.id).locator('.ct-main');
  const copies = () => page.evaluate(() => {
    const read = (key: string) => JSON.parse(localStorage.getItem(key) || '{}');
    const shape = (p: any) => {
      const first = p.layout?.strips?.[0];
      return { id: p.id, name: p.name, origin: p.origin?.cardId, binding: p.cardBinding?.cardId,
        strip: first?.name, start: first?.pixels?.[0], end: first?.pixels?.at(-1) };
    };
    return {
      saves: ['lw_autosave_v3', 'lw_autosave_v3_backup'].map(key => shape(read(key))),
      library: read('lw_project_library_v1').records.map((r: any) => shape(r.project)),
      installed: read('lw_project_lifecycle_v1').installation?.cardId,
    };
  });
  const mandala = { id: spirit.projectId, name: spirit.title, origin: spirit.id, binding: spirit.id };
  // The real first branch runs vertically from (100,30) to (100,338).
  // A generated horizontal strip would still have the right name and LED total for the piece.
  const tree = { id: sky.projectId, name: sky.title, origin: sky.id, strip: 'Branch 16',
    start: { x: 100, y: 30 }, end: { x: 100, y: 338 } };
  await expect(heading).toHaveText(spirit.title);
  await page.reload({ waitUntil: 'domcontentloaded' }); // Drop the in-memory layout read.
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', spirit.id, { timeout: 20_000 });
  await expect(heading).toHaveText(spirit.title);
  await expect(tab(sky.id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const before = await copies();
  expect(before.saves).toMatchObject([mandala, mandala]);
  expect(before.library.filter((p: any) => p.id === sky.projectId)).toMatchObject([tree]);
  expect(skyCard.state.projectStore?.projectId).toBe(sky.projectId);

  // Only the advertised Tree document fails. All other reads, including
  // its nonempty list, installed looks and wiring, continue to answer.
  let refused = 0;
  const readTree = (url: URL) => [sky.host, sky.ip].includes(url.hostname)
    && url.pathname === '/api/projects/read' && url.searchParams.get('id') === sky.projectId;
  await page.route(readTree, route => {
    if (route.request().method() !== 'GET') return route.fallback();
    refused++;
    return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: false } });
  });
  await skyButton.click();
  const notice = page.getByTestId('card-summary').locator('.cs-message');
  await expect.poll(async () => refused > 0 || await notice.isVisible()
    || await tab(sky.id).getAttribute('data-edited') === 'true', { timeout: 20_000 }).toBe(true);
  await expect(skyButton).not.toHaveAttribute('aria-busy', 'true', { timeout: 20_000 });
  const after = await copies();
  await info.attach('Tree read and recovered shapes', {
    contentType: 'application/json', body: JSON.stringify({ refused, ...after }),
  });
  unchanged();
  expect(refused, 'Sky must attempt to read its saved Tree layout').toBeGreaterThan(0);
  expect.soft(after.installed).not.toBe(sky.id);
  expect.soft(after.saves).toEqual(before.saves);
  expect.soft(after.library.filter((p: any) => p.id === sky.projectId)).toMatchObject([tree]);
  await expect(heading).toHaveText(spirit.title);
  await expect(preview).toHaveAttribute('data-preview-led-count', '12');
  await expect(tab(spirit.id)).toHaveAttribute('data-edited', 'true');
  await expect(notice).toContainText('Studio could not read the saved layout. Try opening the card again.');
  await page.keyboard.press('Escape');

  await page.unroute(readTree);
  const retry = skyCard.requests.length;
  await expect(tab(sky.id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  await skyButton.click();
  await expect(heading).toHaveText(sky.title, { timeout: 20_000 });
  await expect(preview).toHaveAttribute('data-preview-led-count', '553');
  await expect(tab(sky.id)).toHaveAttribute('data-edited', 'true');
  expect(skyCard.requests.slice(retry).some(r => r.path === '/api/projects/read')).toBe(true);
  await expect.poll(async () => (await copies()).saves).toMatchObject([tree, tree]);
  unchanged();
});

test('Guest returns to the verified Fire installation when the last offline layout still contains Plasma', async ({ page, baseURL }, info) => {
  const { dialog, tab, unchanged, heading, b } = await guestStart(page, baseURL, sky);
  const old = b.state.projectStore!;
  expect(JSON.parse(old.text).project.devices.standaloneController.defaultLook.patternId).toBe('plasma');
  // Reproduce the two independent saves. The first worker recovered the
  // installed strips while the old offline copy was unavailable. Its head
  // remains valid and unchanged even after the second card is opened.
  let refused = 0;
  await page.route(url => [sky.host, sky.ip].includes(url.hostname) && url.pathname === '/api/projects/read', route => {
    if (route.request().method() !== 'GET' || refused) return route.fallback();
    refused++;
    return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' }, json: { ok: false } });
  });
  await dialog.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await dialog.getByRole('button', { name: /^(Continue in Setup|Done)$/ }).click();
  await expect(tab(sky.id)).toHaveAttribute('data-edited', 'true', { timeout: 20_000 });
  if (new URLSearchParams(new URL(page.url()).hash.slice(1)).has('task')) {
    await page.getByRole('button', { name: 'Card', exact: true }).first().click();
  }
  await expect(heading(sky.title)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  const title = page.getByTestId('project-name-edit');
  const preview = page.getByTestId('pattern-project-preview');
  const copy = () => page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    return { card: doc.origin?.cardId, binding: doc.cardBinding?.cardId, name: doc.name,
      startup: doc.devices?.standaloneController?.defaultLook?.patternId,
      strips: doc.layout?.strips?.map((s: any) => [s.name, s.pixelCount, s.pixels[0], s.pixels.at(-1)]) };
  });
  await expect(preview).toHaveAttribute('data-preview-led-count', '553');
  await expect.poll(copy).toMatchObject({ card: sky.id, binding: sky.id, name: 'Tree', startup: 'fire' });
  const recovered = await copy();
  expect(refused).toBe(1);
  expect(b.state.projectStore?.head).toBe(old.head);
  await page.screenshot({ path: info.outputPath('installed-fire.png') });
  await page.getByTestId('card-tabs-add').click();
  await page.getByTestId('card-tabs-find').click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  await picker.getByLabel('Card address').fill(spirit.host);
  await picker.getByRole('button', { name: 'Check address' }).click();
  const row = picker.locator('[data-card-id="' + spirit.id + '"]');
  await expect(row).toContainText('Reachable');
  await row.getByRole('button', { name: /^Connect / }).click();
  await expect(row).toContainText('Connected', { timeout: 16_000 });
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(title).toHaveText(spirit.title);
  await expect(preview).toHaveAttribute('data-preview-led-count', '12');
  await expect(tab(spirit.id)).toHaveAttribute('data-edited', 'true');
  unchanged();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(title).toHaveText(spirit.title);
  await expect(tab(sky.id)).toHaveAttribute('data-dot', 'on', { timeout: 20_000 });
  const before = b.requests.length;
  await tab(sky.id).locator('.ct-main').click();
  await expect(title).toHaveText(sky.title);
  await expect(tab(sky.id)).toHaveAttribute('data-edited', 'true');
  await expect(preview).toHaveAttribute('data-preview-led-count', '553');
  await page.screenshot({ path: info.outputPath('returned-fire.png') });
  expect(b.requests.slice(before).some(r => r.path === '/api/projects/read')).toBe(true);
  await expect.poll(copy).toEqual(recovered);
  expect(b.state.projectStore?.head).toBe(old.head);
  unchanged();
});
