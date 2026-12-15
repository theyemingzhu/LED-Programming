// The phone player loads a new version onto the piece with a private link.
// Practice card, Fast timing: this is rules and wording, not timing.
// Contract: docs/artwork-refresh.md, "The private link".
import { expect, test } from '@playwright/test';

import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { MATRIX_PROJECT_ID, cardState } from './harness/cardStates';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { createDefaultProject } from '../src/lib/projectModel.js';

test.describe.configure({ timeout: 120000 });

const CARD_ID = 'lw-0123456789ab';

function readyProject(name: string) {
  const project: any = createDefaultProject();
  project.id = MATRIX_PROJECT_ID;
  project.name = name;
  project.layout.starterPending = false;
  project.layout.wiring.verified = true;
  project.layout.wiring.locked = true;
  project.layout.wiring.runs.forEach((run: Record<string, any>) => { run.verified = true; });
  const led = project.devices.standaloneController.led;
  led.type = 'WS2812B';
  led.colorOrder = led.colorOrder || 'GRB';
  led.colorOrderConfirmed = true;
  led.confirmedColorOrder = led.colorOrder;
  return project;
}

function practiceCardFor(project: any, firmware: Record<string, unknown>) {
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

// One artwork whose version 2 is sent and whose card holds version 1.
function seedPiece(fixture: LibraryFixture) {
  const first = readyProject('Matrix piece');
  const second = readyProject('Matrix piece, new');
  const project = fixture.seed('Matrix piece', { revisions: [first, second] });
  const place = fixture.seedPlace('Austin');
  const artwork = fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, publishedRevision: 2, installedRevision: 1 });
  const token = fixture.nextLinkToken();
  fixture.links.set(artwork.id, { token, createdAt: '2026-12-15T10:00:00.000Z' });
  return { first, second, artwork, token };
}

test('with a private link the player checks, loads the new version, and reports it', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { first, artwork, token } = seedPiece(fixture);
  const card = practiceCardFor(first, { clientProjectLoad: true });
  await fixture.installPiece(page);
  await card.install(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/client.html#link=${token}`);
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible({ timeout: 30000 });

  await page.getByRole('button', { name: 'Check for a new version' }).click();
  await expect(page.getByText('Version 2 is ready.')).toBeVisible();
  if (process.env.LW_SHOT_DIR) await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/player-update-ready.png` });
  await page.getByRole('button', { name: 'Update my piece' }).click();
  await expect(page.getByText('Version 2 is on your piece.')).toBeVisible({ timeout: 60000 });

  expect(card.state.projectName).toBe('Matrix piece, new');
  expect(fixture.reports.some(report => report.via === 'piece' && report.revision === 2)).toBe(true);
  expect(fixture.artworks.get(artwork.id)!.installedRevision).toBe(2);
  // The private link rides in a header, never in an address.
  expect(fixture.pieceLog.length).toBeGreaterThan(0);
  for (const entry of fixture.pieceLog) {
    expect(entry.search).toBe('');
    expect(entry.path).not.toContain(token);
    if (entry.method !== 'OPTIONS') expect(entry.authorization).toBe(`Bearer ${token}`);
  }
});

test('a card without the project load ability is told it needs a card update and is never written', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { first, token } = seedPiece(fixture);
  const card = practiceCardFor(first, {});
  await fixture.installPiece(page);
  await card.install(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/client.html#link=${token}`);
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible({ timeout: 30000 });

  await page.getByRole('button', { name: 'Check for a new version' }).click();
  await expect(page.getByText('Version 2 is ready.')).toBeVisible();
  await expect(page.getByText('This piece needs a card update first.')).toBeVisible();
  if (process.env.LW_SHOT_DIR) await page.screenshot({ path: `${process.env.LW_SHOT_DIR}/player-needs-card-update.png` });
  await expect(page.getByRole('button', { name: 'Update my piece' })).toHaveCount(0);
  expect(card.requests.filter((request: any) => request.method === 'POST' && /\/api\/config/.test(request.path ?? ''))).toHaveLength(0);
  expect(fixture.pieceLog.some(entry => entry.path === '/api/piece/project')).toBe(false);
});

test('a link that was turned off says so in one sentence', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { first, artwork, token } = seedPiece(fixture);
  fixture.links.delete(artwork.id);
  const card = practiceCardFor(first, { clientProjectLoad: true });
  await fixture.installPiece(page);
  await card.install(page);
  await page.goto(`/client.html#link=${token}`);
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: 'Check for a new version' }).click();
  await expect(page.getByText('This private link no longer works. Ask the maker for a new one.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update my piece' })).toHaveCount(0);
});

test('a plated piece links to its record, and a player away from the piece points to Your pieces', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { artwork, token } = seedPiece(fixture);
  fixture.artworks.get(artwork.id)!.registryCode = 'AR-ABCD2345';
  await fixture.installPiece(page);
  await page.setViewportSize({ width: 390, height: 844 });
  // No card is installed: the piece cannot be reached from here.
  await page.goto(`/client.html#link=${token}`);
  const away = page.getByRole('link', { name: 'Not near the piece? Open Your pieces' });
  await expect(away).toBeVisible({ timeout: 30000 });
  // Nothing is asked of the website until a person presses.
  expect(fixture.pieceLog).toHaveLength(0);
  await expect(away).toHaveAttribute('href', 'https://led.mandalacodes.com/#screen=pieces');
  await expect(page.getByRole('link', { name: "This piece's record" })).toHaveCount(0);

  await page.getByRole('button', { name: 'Check for a new version' }).click();
  await expect(page.getByText('Version 2 is ready.')).toBeVisible();
  await expect(away).toHaveAttribute('href', `https://led.mandalacodes.com/#screen=pieces&piece=${artwork.id}`);
  const record = page.getByRole('link', { name: "This piece's record" });
  await expect(record).toHaveAttribute('href', 'https://adrianrasmussen.com/qr/AR-ABCD2345');
  await expect(record).toHaveAttribute('rel', /noopener/);
  // No token in any address that leaves the page (the brand link only reloads the player itself).
  for (const href of await page.locator('a[href^="https://"]').evaluateAll(links => links.map(link => (link as HTMLAnchorElement).href))) expect(href).not.toContain(token);
});

test('a piece with no plate shows no record link', async ({ page }) => {
  const fixture = new LibraryFixture('owner');
  const { first, token } = seedPiece(fixture);
  const card = practiceCardFor(first, { clientProjectLoad: true });
  await fixture.installPiece(page);
  await card.install(page);
  await page.goto(`/client.html#link=${token}`);
  await expect(page.getByText('Lights connected', { exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: 'Check for a new version' }).click();
  await expect(page.getByText('Version 2 is ready.')).toBeVisible();
  await expect(page.getByRole('link', { name: "This piece's record" })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open Your pieces/ })).toHaveCount(0);
});
