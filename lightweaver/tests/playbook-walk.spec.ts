// The walk behind the project's playbook (docs/playbook.md): one person, one
// want, from the first press to done, with made-up people and a practice card.
// Every run proves the journey still works. With LW_PLAYBOOK_DIR set it also
// takes each step's screen and writes where the numbered marks go, read off the
// page itself, so pictures and marks can never drift from the app.
//
//   LW_PLAYBOOK_DIR=../docs/playbook/screens/first-evening npx playwright test tests/playbook-walk.spec.ts --project=chromium
import { type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from './studioTest';
import { prepareCardDeployment } from '../src/lib/cardDeployment.js';
import { LibraryFixture } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';

const DIR = process.env.LW_PLAYBOOK_DIR || '';
const VIEW = { width: 390, height: 844 };
const PLATE = 'AR-ABCD2345';
const CARD_ID = 'lw-0123456789a1';
const HOST = 'lw-0123456789a1.local';
const EMAIL = 'you@example.com';
const PROJECT = JSON.parse(readFileSync(new URL('./fixtures/real-card-project-2026-11-24.json', import.meta.url), 'utf8'));
const PLAYBOOK = JSON.parse(readFileSync(new URL('../../docs/playbook/playbook.json', import.meta.url), 'utf8'));
const MAKER = PROJECT.devices.standaloneController.playlist.filter((item: any) => item.enabled !== false).map((item: any) => ({ id: item.id, label: item.label }));

test.describe.configure({ timeout: 180000 });
test.use({ viewport: VIEW, deviceScaleFactor: 2 });

// Someone who was given a piece: an account they have not signed in to yet, and
// the piece itself, plugged in but not on their Wi-Fi.
async function newOwner(page: Page) {
  const fixture = new LibraryFixture(null, EMAIL);
  fixture.addAccount('client', 'customer', { displayName: EMAIL, mustChangePassword: false });
  fixture.markOwnerGuideSeen = false;
  fixture.emailSignInAs = 'client';
  const project = fixture.seed('Lotus', { revisions: [PROJECT] });
  const place = fixture.seedPlace('Home');
  fixture.seedArtwork({ name: 'Lotus', placeId: place.id, projectId: project.id, cardId: CARD_ID, position: 0, registryCode: PLATE, publishedRevision: 1, installedRevision: 1 });
  fixture.grantArtworks('client', { placeId: place.id });
  fixture.seedAccountCard({ cardId: CARD_ID, name: 'Lotus', hostname: HOST, address: '192.168.1.20' });
  const { card } = createPracticeCard({
    ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, layerRecipes: true, layerFlow: true, largeTables: true, configFileStore: true, patternBank: 3,
    patterns: MAKER, currentIndex: 0, currentId: MAKER[0].id,
  } as any, { cardId: CARD_ID });
  // The card holds the maker's version already, wired as it is.
  const held = prepareCardDeployment({
    projectId: PROJECT.id, projectName: PROJECT.name, projectRevision: 1, strips: PROJECT.layout.strips, patchBoard: PROJECT.layout.patchBoard,
    wiring: PROJECT.layout.wiring, standaloneController: PROJECT.devices.standaloneController,
  }).config;
  Object.assign(card.state, {
    projectId: PROJECT.id, explicitOutputs: held.led.outputs, pin: held.led.outputs[0].pin, pixels: held.led.pixels,
    ledType: held.led.type, maxMilliamps: held.led.maxMilliamps, maxMilliampsSource: 'config',
  });
  await fixture.install(page);
  await card.install(page, [HOST, '192.168.1.20']);
  await card.goOffline();
  // Chrome on a phone has already been told it may look for the piece.
  await page.addInitScript(() => {
    (window as any).__lwSecure = true;
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor: any) => (descriptor?.name === 'local-network-access'
      ? Promise.resolve({ state: 'granted' } as PermissionStatus) : query(descriptor));
  });
  return card;
}

// One step: every mark must be there and on the screen, or the walk fails.
const marks: Record<string, { n: number; x: number; y: number; w: number; h: number }[]> = {};
async function step(page: Page, id: string, targets: Locator[]) {
  for (const target of targets) await expect(target).toBeInViewport({ ratio: 0.9 });
  await page.waitForTimeout(DIR ? 900 : 0);
  marks[id] = [];
  for (const [index, target] of targets.entries()) {
    // The words themselves, not the empty room beside a heading.
    const box = await target.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { x, y, width, height } = (/^H\d$/.test(el.tagName) ? range : el).getBoundingClientRect();
      return { x, y, width, height };
    });
    const part = (value: number, whole: number) => Math.round((value / whole) * 10000) / 10000;
    marks[id].push({ n: index + 1, x: part(box.x, VIEW.width), y: part(box.y, VIEW.height), w: part(box.width, VIEW.width), h: part(box.height, VIEW.height) });
  }
  if (DIR) await page.screenshot({ path: `${DIR}/${id}.jpg`, type: 'jpeg', quality: 84 });
}

test('first evening: from the link to a piece that plays the look they chose', async ({ page }) => {
  if (DIR) mkdirSync(DIR, { recursive: true });
  const card = await newOwner(page);
  await page.goto(`/#screen=pieces&plate=${PLATE}`, { waitUntil: 'domcontentloaded' });

  const gate = page.getByTestId('owner-sign-in');
  const email = gate.getByRole('textbox', { name: 'Your email' });
  await email.fill(EMAIL);
  await step(page, 'open-link', [email, gate.getByRole('button', { name: 'Send my code' })]);
  await gate.getByRole('button', { name: 'Send my code' }).click();

  const code = gate.getByRole('textbox', { name: 'Six digit code' });
  await code.fill('123456');
  await step(page, 'enter-code', [code, gate.getByRole('button', { name: 'Open my piece' }), gate.getByRole('button', { name: 'Send it again' })]);
  await gate.getByRole('button', { name: 'Open my piece' }).click();

  const home = page.getByTestId('piece-new-home');
  await expect(home).toBeVisible({ timeout: 60000 });
  await step(page, 'new-home', [home.getByRole('button', { name: 'Show me how' }), page.getByTestId('piece-on-wifi')]);
  await home.getByRole('button', { name: 'Show me how' }).click();

  const guide = page.getByTestId('owner-guide');
  const next = guide.getByTestId('owner-guide-next');
  await expect(guide.getByRole('heading', { name: 'Plug it in. Wait a minute.' })).toBeVisible();
  await next.click();
  await expect(guide.getByRole('heading', { name: 'Join Lightweaver-89A1.' })).toBeVisible();
  await step(page, 'join-piece', [guide.getByRole('heading'), next]);
  await next.click();
  await next.click();
  await expect(guide.getByRole('heading', { name: 'Choose your Wi-Fi.' })).toBeVisible();
  await step(page, 'choose-wifi', [guide.getByRole('heading'), next]);
  await next.click();
  await expect(next).toHaveText('Find Lotus');
  await step(page, 'find-piece', [guide.getByRole('heading'), next]);
  await card.goOnline();
  await next.click();

  const light = page.getByTestId('piece-first-light');
  await expect(light).toBeVisible({ timeout: 60000 });
  await step(page, 'first-light', [light]);
  await light.click();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();

  const another = MAKER.find((look: any) => look.label === 'Aurora').id;
  const second = page.getByTestId(`piece-look-${another}`);
  await second.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  // Done means the piece itself plays it, not only the screen.
  await expect.poll(() => card.state.currentId).toBe(another);
  await step(page, 'choose-look', [second, page.getByTestId('piece-more-button'), page.getByTestId('piece-brightness')]);

  // The playbook says the same steps, in the same order, and a meaning for every mark.
  const journey = PLAYBOOK.journeys.find((item: any) => item.id === 'led:journey:first-evening');
  const told = journey.steps.filter((item: any) => item.screen).map((item: any) => [item.id, item.marks.map((mark: any) => mark.n)]);
  expect(told).toEqual(Object.entries(marks).map(([id, list]) => [id, list.map(mark => mark.n)]));
  if (DIR) writeFileSync(`${DIR}/marks.json`, `${JSON.stringify(marks, null, 1)}\n`);
});
