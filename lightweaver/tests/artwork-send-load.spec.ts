// Sending a version of an artwork, and loading it near the card.
// Practice card, Fast timing: this is rules and wording, not timing.
// Contract: docs/remote-artworks.md section 5.
import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { openCardHome } from './harness/cardHomeSetup';
import { MATRIX_PROJECT_ID, cardState } from './harness/cardStates';
import { readFile } from 'node:fs/promises';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { normalizeOwnerSet } from '../src/lib/ownerSetShape.js';
import { useOwnerLayout } from './harness/ownerLayout';

test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

test.describe.configure({ timeout: 150000 });

// The library only accepts a real card id (lw- and twelve hex digits).
const CARD_ID = 'lw-0123456789ab';

// The default project made ready for the install control, as the card's own
// topology: one document, used for the library and for the browser alike.
function readyProject(name: string) {
  const project: any = createDefaultProject();
  project.id = MATRIX_PROJECT_ID;
  project.name = name;
  project.layout.starterPending = false;
  project.layout.wiring.verified = true;
  project.layout.wiring.locked = true;
  project.layout.wiring.runs.forEach((run: Record<string, any>) => { run.verified = true; });
  const led = project.devices.standaloneController.led;
  led.colorOrder = led.colorOrder || 'GRB';
  led.colorOrderConfirmed = true;
  led.confirmedColorOrder = led.colorOrder;
  return project;
}

function practiceCardFor(project: any, firmware: Record<string, unknown> = {}) {
  const { card } = createPracticeCard({ ...cardState('installed-match'), ownerNoTouch: true, ...firmware } as any, { timing: 'fast', cardId: CARD_ID });
  const prepared = prepareCardDeployment({
    projectId: project.id, projectName: project.name, projectRevision: 0, strips: project.layout.strips,
    patchBoard: project.layout.patchBoard, wiring: project.layout.wiring, standaloneController: project.devices.standaloneController,
  });
  card.state.explicitOutputs = prepared.config.led.outputs;
  card.state.pin = prepared.config.led.outputs[0].pin;
  card.state.pixels = prepared.config.led.pixels;
  return card;
}

// A library with one place, one artwork and a project that has two versions.
function seedLibrary(fixture: LibraryFixture, { cardId, publishedRevision = null, installedRevision = null }: { cardId: string | null; publishedRevision?: number | null; installedRevision?: number | null }) {
  const first = readyProject('Matrix piece');
  const second = readyProject('Matrix piece');
  second.layout.strips[0].name = 'Second version strip';
  const project = fixture.seed('Matrix piece', { revisions: [first, second] });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId, publishedRevision, installedRevision });
  return { project, place, artwork, first, second };
}

async function openProjects(page: Page) {
  await page.getByTestId('topbar-brand').click();
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
  return dialog;
}

const rowText = async (page: Page) => {
  const dialog = await openProjects(page);
  const text = await dialog.getByTestId('artwork-status').first().textContent();
  await page.keyboard.press('Escape');
  return text;
};

// A card whose wiring differs from the project asks for the light check before
// it keeps the new setup. The person at the card answers it.
async function confirmLightsIfAsked(page: Page) {
  const confirm = page.getByTestId('wiring-test-confirm');
  const start = page.getByTestId('wiring-test-start');
  await expect(confirm.or(start)).toBeVisible({ timeout: 60000 }).catch(() => {});
  if (await start.isVisible().catch(() => false)) await start.click();
  if (await confirm.isVisible().catch(() => false) || await confirm.waitFor({ timeout: 30000 }).then(() => true).catch(() => false)) {
    await confirm.click();
  }
}

test('an owner saves to the artwork card and the row reads the version that is now on it', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { project, artwork, second } = seedLibrary(fixture, { cardId: CARD_ID });
  const card = practiceCardFor(second);
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);

  // Pick the artwork: its project opens from the library and it becomes the current one.
  let dialog = await openProjects(page);
  await dialog.getByTestId('artwork-row').getByRole('button', { name: /Lotus/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15000 });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(page.getByRole('button', { name: /Matrix piece\s*Rename/ })).toBeVisible({ timeout: 30000 });

  // One edit that the online copy may still be saving when the card save ends.
  await page.getByRole('button', { name: /Matrix piece\s*Rename/ }).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Matrix piece, edited');
  await page.keyboard.press('Enter');

  await page.getByRole('button', { name: 'Review before saving to card' }).click();
  await expect(page.getByTestId('layout-send-to-card')).toBeEnabled({ timeout: 60000 });
  await page.getByTestId('layout-send-to-card').click();
  await confirmLightsIfAsked(page);

  // The version sent is a library revision whose content is what the card was given.
  await expect.poll(() => fixture.artworks.get(artwork.id)!.installedRevision, { timeout: 90000 }).not.toBeNull();
  const stored = fixture.artworks.get(artwork.id)!;
  expect(stored.publishedRevision).toBe(stored.installedRevision);
  const sent = fixture.projects.get(project.id)!.revisions.find(item => item.revision === stored.publishedRevision)!;
  expect(sent.document.name).toBe('Matrix piece, edited');
  expect(sent.document.layout.strips[0].name).toBe('Second version strip');
  // The card holds the very project the library sent.
  expect(card.state.projectName).toBe('Matrix piece, edited');
  // The card save is not shown as failed, and nothing quiet is added.
  await expect(page.getByTestId('artwork-send-notice')).toHaveCount(0);
  expect(fixture.reports.some(report => report.installedRevision === stored.installedRevision)).toBe(true);

  dialog = await openProjects(page);
  await expect(dialog.getByTestId('artwork-status').first()).toHaveText(new RegExp(`^version ${stored.publishedRevision}(,|$)`));
});

test('a new card in a piece carries on with the look and brightness the old one had', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { artwork, second } = seedLibrary(fixture, { cardId: CARD_ID });
  // What the old card last told the website; it was off when it died.
  Object.assign(artwork, { resume: { look: 'fire', brightness: 0.4, state: 'off' } });
  const card = practiceCardFor(second, { resumeState: true });
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  const dialog = await openProjects(page);
  await dialog.getByTestId('artwork-row').getByRole('button', { name: /Lotus/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15000 });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await page.getByRole('button', { name: /Matrix piece\s*Rename/ }).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Matrix piece, edited');
  await page.keyboard.press('Enter');
  const takeovers = () => card.requests.filter(r => r.method === 'POST' && r.path === '/api/control' && (r.body as any)?.resume);
  expect(takeovers()).toEqual([]);

  await page.getByRole('button', { name: 'Review before saving to card' }).click();
  await expect(page.getByTestId('layout-send-to-card')).toBeEnabled({ timeout: 60000 });
  await page.getByTestId('layout-send-to-card').click();
  await confirmLightsIfAsked(page);

  await expect.poll(() => takeovers().length, { timeout: 90000 }).toBe(1);
  // Lit, because a card that was just plugged in is.
  expect(takeovers()[0].body).toEqual({ resume: { look: 'fire', brightness: 0.4, state: 'playing' }, expectedCardId: CARD_ID });
  await expect.poll(() => fixture.artworks.get(artwork.id)!.installedRevision, { timeout: 90000 }).not.toBeNull();
  await expect(page.getByTestId('artwork-send-notice')).toHaveCount(0);
  expect(takeovers()).toHaveLength(1);
  // The new card's silence never replaced what the website kept.
  expect(fixture.reports.every(report => report.resume !== null)).toBe(true);
});

test('a card reconnect during a slow artwork selection leaves the explicit project in control', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { second } = seedLibrary(fixture, { cardId: CARD_ID });
  const card = practiceCardFor(second);
  const selected = fixture.seed('Selected drawing', { revisions: [{ ...second, id: 'lwproj-selected', name: 'Selected drawing' }] });
  fixture.seedArtwork({ name: 'Selected artwork', placeId: [...fixture.places.keys()][0], projectId: selected.id });
  card.goOffline();
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  const dialog = await openProjects(page);
  fixture.holdRead(selected.id);
  await dialog.getByTestId('artwork-row').getByRole('button', { name: /Selected artwork/ }).click();
  await fixture.delayedReadStarted;
  try {
    card.goOnline();
    await expect(page.getByTestId('setup-identity-connection')).toContainText('Connected', { timeout: 28000 });
    await expect(dialog).toBeVisible();
  } finally {
    fixture.releaseRead();
  }
  await expect(dialog).toBeHidden({ timeout: 8000 });
  await expect(page.getByRole('button', { name: 'Continue Selected drawing' })).toBeVisible();
  expect(fixture.updateCount).toBe(0);
  expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toEqual([]);
});

test('when the version cannot be recorded online the card save still reads as saved, with one quiet line and a retry', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { project, artwork, second } = seedLibrary(fixture, { cardId: CARD_ID });
  const card = practiceCardFor(second);
  await fixture.install(page);
  await card.install(page);
  let failures = 1;
  // Registered after the fixture's own handler, so it runs first.
  await page.route('**/api/library/artworks/*/publish', async route => {
    if (failures > 0) { failures -= 1; await route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Try later.' } } }); return; }
    await route.fallback();
  });
  await openCardHome(page, card);
  const dialog = await openProjects(page);
  await dialog.getByTestId('artwork-row').getByRole('button', { name: /Lotus/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15000 });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await page.getByRole('button', { name: 'Review before saving to card' }).click();
  await expect(page.getByTestId('layout-send-to-card')).toBeEnabled({ timeout: 60000 });
  await page.getByTestId('layout-send-to-card').click();
  await confirmLightsIfAsked(page);

  const notice = page.getByTestId('artwork-send-notice');
  await expect(notice).toContainText('The card has this version, but it could not be recorded online yet.', { timeout: 90000 });
  expect(card.state.projectName).toBe('Matrix piece');
  await expect(page.locator('.la-card-push-banner.is-err')).toHaveCount(0);
  expect(fixture.artworks.get(artwork.id)!.publishedRevision).toBeNull();

  // First install links the drawing to this exact card once. The failed
  // publication leaves that saved revision intact for the retry.
  expect(project.revision).toBe(3);
  expect((project.document as any).cardBinding.cardId).toBe(CARD_ID);
  expect((project.document as any).layout.strips[0].name).toBe('Second version strip');
  const writes = () => card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability').map(r => r.path);
  const beforeRetry = writes();
  expect(beforeRetry.filter(path => path === '/api/wiring/confirm')).toHaveLength(1);
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => fixture.artworks.get(artwork.id)!.installedRevision, { timeout: 30000 }).toBe(3);
  expect(fixture.artworks.get(artwork.id)!.publishedRevision).toBe(3);
  expect(project.revision).toBe(3);
  expect(writes()).toEqual(beforeRetry);
  await expect(notice).toHaveCount(0);
});

test('an owner away from the card sends the latest version and the row reads that it is ready', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { artwork } = seedLibrary(fixture, { cardId: CARD_ID });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });

  const dialog = await openProjects(page);
  const row = dialog.getByTestId('artwork-row');
  await expect(row.getByTestId('artwork-status')).toHaveText('not sent yet');
  await row.getByTestId('artwork-send').click();
  await expect(row.getByTestId('artwork-status')).toHaveText('version 2 ready');
  expect(fixture.artworks.get(artwork.id)!.publishedRevision).toBe(2);
  expect(fixture.artworks.get(artwork.id)!.installedRevision).toBeNull();
  // Nothing new to send now.
  await expect(row.getByTestId('artwork-send')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/keeper|grant|publish/i);
});

async function customerAtCard(page: Page, { publishedRevision = 2, installedRevision = null as number | null, firmware = {} as Record<string, unknown> } = {}) {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const seeded = seedLibrary(fixture, { cardId: CARD_ID, publishedRevision, installedRevision });
  fixture.grantArtworks('client', { artworkId: seeded.artwork.id });
  const card = practiceCardFor(seeded.second, firmware);
  await fixture.install(page);
  await card.install(page);
  await openCardHome(page, card);
  // A customer lands on Your pieces and opens the piece to reach its card.
  // The piece opens on its Looks; the card (versions, updates) is one tab over.
  await page.getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page).toHaveURL(/screen=piece(&|$)/);
  await page.locator('aside.rail').getByRole('button', { name: 'Card' }).click();
  await expect(page).toHaveURL(/screen=card/);
  return { fixture, card, ...seeded };
}

test('a customer at the card sees the new version, loads it in one press, and the row then reads that version', async ({ page }) => {
  const { fixture, card, artwork } = await customerAtCard(page);

  await expect(page.getByTestId('card-project-link-line')).toHaveText('New version from the maker', { timeout: 60000 });
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Load version 2');
  await expect(page.getByTestId('card-project-link-secondary')).toHaveCount(0);
  // What the piece was last told to play (docs/owner-looks.md, "Carrying on where it left off").
  const resume = { look: 'aurora', brightness: 0.3, on: true, mode: 'look', updatedAt: '2026-12-20T10:00:00.000Z' };
  fixture.ownerSets.set(artwork.id, { set: { ...normalizeOwnerSet(null), resume }, version: 1, updatedAt: null });

  await page.getByTestId('card-project-link-primary').click();
  await confirmLightsIfAsked(page);
  // The card receives the project (or already holds it) and the version is recorded as installed.
  await expect.poll(() => fixture.artworks.get(artwork.id)!.installedRevision, { timeout: 90000 }).toBe(2);
  // Back on Card Home, with the offer gone.
  await expect(page).toHaveURL(/screen=card/);
  await expect(page.getByTestId('card-project-link-primary')).toHaveCount(0, { timeout: 30000 });
  // The row reads the version now on the card.
  await page.locator('aside.rail').getByRole('button', { name: 'Your pieces' }).click();
  await expect(page.getByTestId('your-pieces-row').first()).toContainText(/Version 2/);
  expect(fixture.reports.some(report => report.installedRevision === 2)).toBe(true);
  await expect(page.getByTestId('piece-resume')).toContainText('Lotus picked up where it left off: Aurora, 30%', { timeout: 30000 });
  await expect(page.getByTestId('piece-resume').getByRole('button', { name: 'Start fresh instead' })).toBeVisible();
  const levels = card.requests.filter(request => request.path === '/api/control' && (request.body as any)?.brightness !== undefined).map(request => (request.body as any).brightness);
  expect(levels).toEqual([0.3]);
});

test('a customer holding a version cannot reach Layout or Patterns, and nothing is saved online', async ({ page }) => {
  const { fixture, artwork } = await customerAtCard(page);
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Load version 2', { timeout: 60000 });
  await page.getByTestId('card-project-link-primary').click();
  await confirmLightsIfAsked(page);
  await expect.poll(() => fixture.artworks.get(artwork.id)!.installedRevision, { timeout: 90000 }).toBe(2);
  await expect(page.getByTestId('card-project-link-primary')).toHaveCount(0, { timeout: 30000 });

  // No rail entry for Layout or Play. Looks is the piece's own remote, not the maker's Patterns.
  const rail = page.locator('aside.rail');
  await expect(rail.getByRole('button', { name: 'Card' })).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Layout' })).toHaveCount(0);
  await expect(rail.getByRole('button', { name: 'Play' })).toHaveCount(0);

  for (const target of ['#screen=layout&mode=draw', '#screen=pattern', '#screen=pattern-lab']) {
    await page.evaluate(hash => { window.location.hash = hash; }, target);
    await expect.poll(() => page.evaluate(() => window.location.hash), { timeout: 10000 }).toMatch(/screen=(piece|card)(&|$)/);
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { window.location.hash = '#screen=layout'; });
  await expect.poll(() => page.evaluate(() => window.location.hash), { timeout: 10000 }).toMatch(/screen=(piece|card)(&|$)/);

  // Give any autosave time to try. No write reached the library, and no prompt appeared.
  await page.waitForTimeout(3000);
  const writes = fixture.requestLog.filter(entry => /^(POST|PUT|DELETE) \/projects/.test(entry));
  expect(writes).toEqual([]);
  await expect(page.getByText(/save online|could not be saved online/i)).toHaveCount(0);
});

test('a customer who opens an artwork nothing has been sent to is told so', async ({ page }) => {
  const fixture = new LibraryFixture('customer', 'client@example.test');
  fixture.addAccount('client', 'customer', { displayName: 'Client One', mustChangePassword: false });
  const { artwork } = seedLibrary(fixture, { cardId: CARD_ID });
  fixture.grantArtworks('client', { artworkId: artwork.id });
  await fixture.install(page);
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });

  await page.getByTestId('your-pieces-row').getByRole('button', { name: 'Open Lotus' }).click();
  await expect(page.getByRole('alert')).toHaveText('Nothing has been sent to this artwork yet.');
});

// Check for a new version: one press, one sentence. Contract: docs/artwork-refresh.md, section 1.
const release = JSON.parse(await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'));
const onRelease = { buildId: release.buildId, buildNumber: release.buildNumber, firmwareVersion: release.firmwareVersion };
const olderRelease = { buildId: 'a'.repeat(40), buildNumber: release.buildNumber - 4, firmwareVersion: release.firmwareVersion };

test('a press on Check for a new version reads up to date when nothing is waiting', async ({ page }) => {
  await customerAtCard(page, { publishedRevision: 2, installedRevision: 2, firmware: onRelease });
  const result = page.getByTestId('card-check-version-result');
  await expect(page.getByTestId('card-check-version-button')).toBeVisible({ timeout: 60000 });
  await expect(result).toHaveCount(0);
  await page.getByTestId('card-check-version-button').click();
  await expect(result).toHaveText('This piece is up to date. Checked just now.', { timeout: 30000 });
  await expect(page.getByTestId('card-check-version-update')).toHaveCount(0);
});

test('a press reads that a version is ready, and the New version row stays as it was', async ({ page }) => {
  const { fixture } = await customerAtCard(page, { publishedRevision: 2, installedRevision: null, firmware: onRelease });
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Load version 2', { timeout: 60000 });
  const listReads = () => fixture.requestLog.filter(entry => entry === 'GET /artworks').length;
  const before = listReads();
  await page.getByTestId('card-check-version-button').click();
  await expect(page.getByTestId('card-check-version-result')).toHaveText('Version 2 is ready.', { timeout: 30000 });
  // One press, one read of the list. Nothing repeats by itself.
  expect(listReads()).toBe(before + 1);
  await page.waitForTimeout(1500);
  expect(listReads()).toBe(before + 1);
  await expect(page.getByTestId('card-project-link-primary')).toHaveText('Load version 2');
});

test('a press names a card update and carries the button that starts it', async ({ page }) => {
  await customerAtCard(page, { publishedRevision: 2, installedRevision: 2, firmware: olderRelease });
  await page.getByTestId('card-check-version-button').click();
  const result = page.getByTestId('card-check-version-result');
  await expect(result).toContainText('A card update is ready.', { timeout: 30000 });
  await page.getByTestId('card-check-version-update').click();
  await expect(page).toHaveURL(/intent=update-card/);
});

test('when the website cannot be reached the press says so, plainly', async ({ page }) => {
  await customerAtCard(page, { publishedRevision: 2, installedRevision: 2, firmware: onRelease });
  // The list has loaded once the control shows. Then the device goes offline.
  await expect(page.getByTestId('card-check-version-button')).toBeVisible({ timeout: 60000 });
  await page.route('**/api/library/artworks', route => route.abort('internetdisconnected'));
  await page.getByTestId('card-check-version-button').click();
  await expect(page.getByTestId('card-check-version-result')).toHaveText('Could not check. Try again when this device is online.', { timeout: 30000 });
});

test('the Artworks list has a refresh in each place that re-reads the list once', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  seedLibrary(fixture, { cardId: CARD_ID });
  await fixture.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const dialog = await openProjects(page);
  await expect(dialog.getByTestId('artwork-row')).toHaveCount(1);
  const reads = () => fixture.requestLog.filter(entry => entry === 'GET /artworks').length;
  const before = reads();
  await dialog.getByRole('button', { name: 'Check for new versions' }).click();
  await expect.poll(reads).toBe(before + 1);
  await page.waitForTimeout(1000);
  expect(reads()).toBe(before + 1);
});
