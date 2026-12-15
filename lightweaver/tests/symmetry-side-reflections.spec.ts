// A strip with reflection points inside a symmetry side: the card folds it
// inside the side's run, so Studio lets the combination through only for a card
// that reports `capabilities.sideReflections`, and keeps today's refusal
// sentence otherwise. Helpers follow symmetry-sides-card-save.spec.ts, the
// journey this one extends. The practice card does not yet report the
// capability, so `cardReportsCapabilities` adds or removes the fields on the
// card's status and firmware-info replies as the page receives them.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createPracticeCard, defaultTimingName } from './harness/practiceTiming.js';
import { cardState } from './harness/cardStates';

type StripDef = { name: string; d: string };

const REAL = defaultTimingName() === 'real';
// The real card restarts after every accepted save and comes back under a new
// boot id; Studio's read-back waits for that. 14.2 s is the measured restart
// (practiceTiming.ts REAL_PROFILE.restartSilenceMs); Fast keeps the restart
// and shortens the silence.
const RESTART_AFTER_SAVE_MS = REAL ? 14200 : 600;
const SETTLE_MS = REAL ? 150000 : 45000;
const CARD_STORAGE_BYTES = 3968;
const SIDE_IDS = ['side-1', 'side-2', 'side-3', 'side-4', 'side-5', 'side-6'];
const LEDS_PER_STRIP = 24;

test.describe.configure({ timeout: REAL ? 420000 : 180000 });

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const savedSymmetry = async (page: Page) => (await saved(page))?.layout?.symmetry ?? null;
const lifecycle = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_project_lifecycle_v1') || 'null'));

async function linkConnected(page: Page) {
  return page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return /^connected-/.test(String(getSharedCardLink().getState()?.state || ''));
  });
}

async function cardReportsCapabilities(page: Page, { symmetrySides, sideReflections }: { symmetrySides: boolean; sideReflections: boolean }) {
  await page.addInitScript((on: { symmetrySides: boolean; sideReflections: boolean }) => {
    const cardFetch = window.fetch.bind(window);
    window.fetch = async (input: any, init?: any) => {
      const response = await cardFetch(input, init);
      const url = String(typeof input === 'string' ? input : input?.url || '');
      if (!/\/api\/(status|firmware-info)(\?|$)/.test(url) || !response.ok) return response;
      try {
        const body = await response.clone().json();
        const capabilities = { ...(body.capabilities || {}) };
        if (on.symmetrySides) capabilities.symmetrySides = 1; else delete capabilities.symmetrySides;
        if (on.sideReflections) capabilities.sideReflections = 1; else delete capabilities.sideReflections;
        return new Response(JSON.stringify({ ...body, capabilities }), { status: response.status, headers: response.headers });
      } catch {
        return response;
      }
    };
  }, { symmetrySides, sideReflections });
}

// Same seeding as layout-symmetry-by-eye.spec.ts: build through the real UI so
// the wiring and patch board are genuine, then redraw each strip's path.
async function seedPiece(page: Page, defs: StripDef[]) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.locator('.la-strip-row')).toHaveCount(1);
  const count = page.locator('.la-strip-detail .la-row-count input').first();
  await count.fill(String(LEDS_PER_STRIP));
  await count.blur();
  for (let index = 1; index < defs.length; index += 1) {
    await page.locator('.la-strip-item.is-editing .la-strip-menu > summary').click();
    await page.locator('.la-strip-item.is-editing .la-strip-menu-popover').getByRole('button', { name: 'Duplicate strip' }).click();
    await expect(page.locator('.la-strip-row')).toHaveCount(index + 1);
  }
  await expect.poll(async () => (await saved(page))?.layout?.strips?.length).toBe(defs.length);
  await expect.poll(async () => (await saved(page))?.layout?.wiring?.runs?.length).toBe(defs.length);
  await page.evaluate((stripDefs: StripDef[]) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.strips = project.layout.strips.map((strip: any, index: number) => {
      const def = stripDefs[index];
      const { pixels, ...rest } = strip;
      return { ...rest, name: def.name, pathData: def.d, x: 0, y: 0, reversed: false, sourceLayerId: null, sourcePathId: null };
    });
    // The two-sides offer is another test's subject; here it would cover the card under test.
    project.layout.symmetryOfferDismissed = true;
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, defs);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.la-strip-row')).toHaveCount(defs.length);
  const ids: string[] = await page.evaluate(() => (JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.layout?.strips || [])
    .map((strip: any) => strip.id));
  return Object.fromEntries(defs.map((def, index) => [def.name, ids[index]]));
}


const SIDE_STRIPS: StripDef[] = [
  { name: 'Left a', d: 'M 100 100 L 220 100' },
  { name: 'Left b', d: 'M 100 140 L 220 140' },
  { name: 'Right c', d: 'M 380 100 L 500 100' },
];

// Two sides: side 1 is A then B, and B carries four reflection points; side 2
// is C. Written into the saved project, as the Layout sides control would for
// a strip without reflection points.
async function pieceWithReflectionInSide(page: Page, { sideReflections }: { sideReflections: boolean }) {
  const { card, profile } = createPracticeCard(cardState('factory-blank'), { restartAfterSaveMs: RESTART_AFTER_SAVE_MS, seed: 7 });
  card.state.explicitOutputs = [];
  await card.install(page);
  await cardReportsCapabilities(page, { symmetrySides: true, sideReflections });
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  const ids = await seedPiece(page, SIDE_STRIPS);
  await page.evaluate(({ a, b, c }) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.strips = project.layout.strips.map((strip: any) => (strip.id === b
      ? { ...strip, kaleidoscope: { enabled: true, pointCount: 4, startLed: 0, offsets: [0, 0, 0, 0] } }
      : strip));
    project.layout.symmetry = {
      fold: 2,
      orientation: 'mirror',
      sides: [
        { id: 'side-1', label: 'Side 1', stripIds: [a, b] },
        { id: 'side-2', label: 'Side 2', stripIds: [c] },
      ],
    };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, { a: ids['Left a'], b: ids['Left b'], c: ids['Right c'] });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => linkConnected(page), { timeout: SETTLE_MS, message: 'the practice card must be connected before the save' }).toBe(true);
  return { card, profile, ids };
}

const configPosts = (card: { requests: { method: string; path: string; body: unknown }[] }) =>
  card.requests.filter(entry => entry.method === 'POST' && entry.path === '/api/config');
const writes = (card: { requests: { method: string; path: string }[] }) =>
  card.requests.filter(entry => entry.method === 'POST').map(entry => entry.path);

test('a card that reports sideReflections receives the strip folded inside its side', async ({ page }) => {
  const { card, ids } = await pieceWithReflectionInSide(page, { sideReflections: true });
  await page.getByTestId('layout-check-and-install').click();
  await expect(page).toHaveURL(/#screen=card&section=setup&task=install-project/);
  const blankSave = page.getByTestId('blank-card-save');
  await expect(blankSave).toBeVisible({ timeout: SETTLE_MS });
  await blankSave.click();
  // The card accepts the project and restarts holding it. The first-install
  // light check that follows is the other spec's subject.
  await expect.poll(() => card.state.projectId, { timeout: SETTLE_MS }).not.toBe('');
  await expect(page.getByTestId('blank-card-save-status')).not.toHaveAttribute('role', 'alert');

  const posts = configPosts(card);
  expect(posts, 'one press, one write').toHaveLength(1);
  const config = posts[0].body as Record<string, any>;
  const sideOne = (config.zones as Record<string, any>[]).find(zone => zone.id === 'side-1');
  expect(sideOne?.continuous, 'side 1 plays as one run').toBe(true);
  expect(config.kaleidoscopeMappings).toHaveLength(1);
  expect(config.kaleidoscopeMappings[0].id).toBe(ids['Left b']);
  expect(config.kaleidoscopeMappings[0].zoneId, 'the fold is bound to the side').toBe('side-1');
  expect((card.state.installedZones || []).find(zone => zone.id === 'side-1')?.continuous, 'the card kept the side as one run').toBe(true);
  expect(card.unhandled).toEqual([]);
});

test('a card without sideReflections keeps the refusal sentence, and the sides are not sent', async ({ page }) => {
  const { card } = await pieceWithReflectionInSide(page, { sideReflections: false });
  const saved2 = await saved(page);
  expect(saved2.layout.symmetry.sides[0].stripIds).toHaveLength(2);
  await expect(page.getByText(/Turn off Kaleidoscope on .* first\./).first()).toBeVisible({ timeout: SETTLE_MS });
  expect(writes(card), 'looking at the problem writes nothing').toEqual([]);
});
