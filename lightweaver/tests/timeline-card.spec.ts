// What the Playlist screen did with a card, now done from the Timeline: the
// card chip's menu (Play on the card, Carry on, Stay, Next, Previous) and a
// Moment's Tune. Retargeted from playlist-timed.spec.ts against the same
// simulated card. Saving the project to the card is Layout's Save to card.
import { test, expect } from './studioTest';
import type { Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { cardStorageJson } from '../src/lib/cardPushClient.js';
import { DEFAULT_CARD_PATTERN_BANK } from '../src/lib/cardRuntimeContract.js';
import { createCardSimulator, type CardSimulator } from './harness/cardSimulator';

function makeProject() {
  const project = createDefaultProject();
  project.id = 'timeline-card-project';
  project.name = 'Timeline card project';
  project.devices.standaloneController.led.type = 'WS2812B';
  project.devices.standaloneController.led.maxMilliamps = 2000;
  const patterns = DEFAULT_CARD_PATTERN_BANK.slice(0, 2);
  project.devices.standaloneController.playlist = patterns.map((pattern, order) => ({
    id: pattern.id, label: pattern.label, type: 'pattern', patternId: pattern.id, enabled: true, dwellSeconds: 30, createdAt: order,
  }));
  project.devices.standaloneController.controls.encoder.patternCycleIds = patterns.map(pattern => pattern.id);
  return project;
}

const deployment = project => prepareCardDeployment({
  projectId: project.id,
  projectName: project.name,
  projectRevision: 0,
  strips: project.layout.strips,
  patchBoard: project.layout.patchBoard,
  wiring: project.layout.wiring,
  standaloneController: project.devices.standaloneController,
});

async function connectedCard(page: Page, project, cardId: string): Promise<CardSimulator> {
  await page.addInitScript(identity => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id: identity }));
  }, cardId);
  const config = deployment(project).runtimePackage.config;
  const outputs = config.led?.outputs || [];
  const patterns = DEFAULT_CARD_PATTERN_BANK.map(pattern => ({ id: pattern.id, label: pattern.label }));
  const card = createCardSimulator({
    id: 'timeline-card', describe: 'card holding the timeline project under test',
    projectId: config.piece.id, projectName: config.piece.name, projectRevision: config.projectRevision,
    projectFingerprint: config.projectFingerprint, provisionalSetup: false,
    pin: outputs[0]?.pin ?? 18, pixels: config.led.pixels, patterns,
    currentIndex: 0, currentId: config.startupPatternId, wiringTransactionOpen: false,
    buildId: 'a'.repeat(40), buildNumber: 1, firmwareVersion: '1.0.0', dropFirstRequests: 0,
  }, { cardId, initialOutputs: config.led.outputs });
  await card.install(page);
  return card;
}

const savedController = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').devices?.standaloneController);

test('Timeline Next rechecks the installed project after its menu opens', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const project = makeProject();
  const card = await connectedCard(page, project, 'lw-020202020218');
  await page.addInitScript(saved => {
    if (window === window.top) localStorage.setItem('lw_autosave_v3', JSON.stringify(saved));
  }, project);
  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');
  card.state.playlistEntries = project.devices.standaloneController.playlist.map(item => ({ patternId: item.id, dwellSeconds: 30 }));
  card.state.playlistPlaying = true;
  card.state.playlistEntryIndex = 0;
  card.state.playlistRemainingSeconds = 30;
  await page.getByTestId('timeline-card').click();
  const next = page.getByTestId('timeline-card-next');
  await expect(next).toBeEnabled();
  const before = card.requests.length;
  card.state.projectId = 'other-artwork';
  await next.click({ timeout: 2500 });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: info.outputPath('late-timeline-next.png') });
  expect.soft(card.requests.slice(before).filter(r => r.path === '/api/control' && r.method === 'POST')).toEqual([]);
  expect(card.state.playlistEntryIndex).toBe(0);
});

test('the card chip carries the playlist on, stays, steps next and back, on a connected card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const project = makeProject();
  const card = await connectedCard(page, project, 'lw-020202020219');
  await page.addInitScript(saved => { localStorage.setItem('lw_autosave_v3', JSON.stringify(saved)); }, project);
  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');

  // The card holds the playlist and plays it (what an installed, enabled playlist is).
  card.state.playlistEntries = [{ patternId: project.devices.standaloneController.playlist[0].id, dwellSeconds: 30 }, { patternId: project.devices.standaloneController.playlist[1].id, dwellSeconds: 30 }];
  card.state.playlistPlaying = true;
  card.state.playlistEntryIndex = 0;
  card.state.playlistRemainingSeconds = 30;

  const choose = async (testId: string) => { await page.getByTestId('timeline-card').click(); await page.getByTestId(testId).click(); };
  await expect(page.getByTestId('timeline-card')).toBeVisible();
  await choose('timeline-card-stay');
  await expect.poll(() => card.state.playlistPlaying).toBe(false);
  await choose('timeline-card-carry');
  await expect.poll(() => card.state.playlistPlaying).toBe(true);
  await choose('timeline-card-next');
  await expect.poll(() => card.state.playlistEntryIndex).toBe(1);
  await choose('timeline-card-previous');
  await expect.poll(() => card.state.playlistEntryIndex).toBe(0);
});

test('Play on the card and a Tune are saved, and reach the card config for that Moment only', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const project = makeProject();
  const [auroraId, plasmaId] = project.devices.standaloneController.playlist.map(item => item.id);
  await page.addInitScript(saved => { if (!localStorage.getItem('lw_autosave_v3')) localStorage.setItem('lw_autosave_v3', JSON.stringify(saved)); }, project);
  await page.goto('/#screen=playlist', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('timeline')).toHaveAttribute('data-open', 'true');

  // Play on the card, from the chip's menu (it works before any card is connected).
  await page.getByTestId('timeline-card').click();
  await page.getByTestId('timeline-card-play-on').click();
  await expect.poll(async () => (await savedController(page)).controls.playlist.enabled).toBe(true);

  // Tune the first Moment: speed 2x, half brightness.
  await page.getByTestId(`timeline-more-${auroraId}`).click();
  await page.getByTestId('timeline-menu-tune').click();
  const tune = page.getByTestId('timeline-tune');
  await tune.getByRole('slider', { name: /^Speed for/ }).fill('1');
  await tune.getByRole('slider', { name: /^Brightness for/ }).fill('50');
  await expect(tune.locator('output').first()).toHaveText('2.00x');
  await expect.poll(async () => (await savedController(page)).playlist[0].tuning).toEqual({ speed: 2, hueShift: 0, brightness: 0.5 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await savedController(page)).playlist[0].tuning).toEqual({ speed: 2, hueShift: 0, brightness: 0.5 });

  // The compiled config carries it on that Moment's look only.
  const saved = await savedController(page);
  const body = deployment({ ...project, devices: { ...project.devices, standaloneController: saved } }).runtimePackage.config;
  expect(body.playlist.enabled).toBe(true);
  const tuned = body.looks.find(look => look.id === auroraId);
  const plain = body.looks.find(look => look.id === plasmaId);
  expect(tuned.zones.length).toBeGreaterThan(0);
  for (const zone of tuned.zones) {
    expect(zone.speed).toBe(2);
    expect(zone.brightness).toBeLessThanOrEqual(0.5);
  }
  expect(plain.zones).toBeUndefined();

  // Reset puts the Moment back exactly as it was.
  await page.getByTestId(`timeline-more-${auroraId}`).click();
  await page.getByTestId('timeline-menu-tune').click();
  await page.getByTestId('timeline-tune').getByRole('menuitem', { name: 'Reset' }).click();
  await expect.poll(async () => Object.hasOwn((await savedController(page)).playlist[0], 'tuning')).toBe(false);
});

// "Copy card config" and "Download card config" lived on the Playlist screen. The same
// export is Patterns' Card tools > Copy setup and Download setup.
test('Copy setup and Download setup on Patterns equal the canonical card payload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const project = makeProject();
  // Patterns builds the setup JSON before any install, so it carries no revision or fingerprint yet.
  const { projectRevision: _revision, projectFingerprint: _fingerprint, ...canonical } = JSON.parse(cardStorageJson(deployment(project).runtimePackage));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as any).__copiedSetup = text; } } });
  });
  await page.addInitScript(saved => { localStorage.setItem('lw_autosave_v3', JSON.stringify(saved)); }, project);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Card tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy setup' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__copiedSetup || '')).not.toBe('');
  const copied = await page.evaluate(() => (window as any).__copiedSetup as string);
  const { piece, looks, zones, startupPatternId } = JSON.parse(copied);
  expect({ piece, looks, zones, startupPatternId }).toEqual({ piece: canonical.piece, looks: canonical.looks, zones: canonical.zones, startupPatternId: canonical.startupPatternId });
  expect(copied).not.toContain('\n');
  await page.getByRole('button', { name: 'Card tools', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download setup' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/-chip-config\.json$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString('utf8')).toBe(copied);
});
