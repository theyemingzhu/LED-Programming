// Sound reactions against a connected card (the practice card, docs/practice-card.md):
// the Layout pump that sends the room's loudness, the "update this card" note,
// and the save that writes a reaction table and zone `react` indexes.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createPracticeCard } from './harness/practiceTiming.js';
import { cardState } from './harness/cardStates';
import { answerFirstInstallCheck } from './ux/drivers';

test.describe.configure({ timeout: 180000 });

const SETTLE_MS = 45000;
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));
const linkConnected = (page: Page) => page.evaluate(async () => {
  const { getSharedCardLink } = await import('/src/lib/cardLink.js');
  return /^connected-/.test(String(getSharedCardLink().getState()?.state || ''));
});

async function cardReports(page: Page, capabilities: Record<string, number>) {
  await page.addInitScript((extra: Record<string, number>) => {
    const cardFetch = window.fetch.bind(window);
    window.fetch = async (input: any, init?: any) => {
      const response = await cardFetch(input, init);
      const url = String(typeof input === 'string' ? input : input?.url || '');
      if (!/\/api\/(status|firmware-info)(\?|$)/.test(url) || !response.ok) return response;
      try {
        const body = await response.clone().json();
        return new Response(JSON.stringify({ ...body, capabilities: { ...(body.capabilities || {}), ...extra } }), { status: response.status, headers: response.headers });
      } catch { return response; }
    };
  }, capabilities);
}

const PIECE = [
  { name: 'Left inner', d: 'M 100 200 L 200 200' },
  { name: 'Left tip', d: 'M 200 200 L 260 150' },
  { name: 'Right inner', d: 'M 500 200 L 400 200' },
  { name: 'Right tip', d: 'M 400 200 L 340 150' },
];

async function seedPiece(page: Page) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('layout-primitive-picker').getByRole('button', { name: 'Create line' }).click();
  await expect(page.locator('.la-strip-row')).toHaveCount(1);
  const count = page.locator('.la-strip-detail .la-row-count input').first();
  await count.fill('12');
  await count.blur();
  for (let index = 1; index < PIECE.length; index += 1) {
    await page.locator('.la-strip-item.is-editing .la-strip-menu > summary').click();
    await page.locator('.la-strip-item.is-editing .la-strip-menu-popover').getByRole('button', { name: 'Duplicate strip' }).click();
    await expect(page.locator('.la-strip-row')).toHaveCount(index + 1);
  }
  await expect.poll(async () => (await saved(page))?.layout?.wiring?.runs?.length).toBe(PIECE.length);
  await page.evaluate((defs) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.strips = project.layout.strips.map((strip: any, index: number) => {
      const { pixels, ...rest } = strip;
      return { ...rest, name: defs[index].name, pathData: defs[index].d, x: 0, y: 0, reversed: false, sourceLayerId: null, sourcePathId: null };
    });
    project.layout.symmetryOfferDismissed = true;
    const ids = project.layout.strips.map((strip: any) => strip.id);
    project.layout.groupings = { version: 3, activeId: 'g1', swatches: {}, groupings: [{
      id: 'g1', name: 'Wings', seeded: true, stripLooks: {},
      layers: [
        { id: 'l1', name: 'Left', mirrorOf: null, look: { swatchId: 'ocean' }, children: [{ stripId: ids[0] }, { stripId: ids[1] }] },
        { id: 'l2', name: 'Right', mirrorOf: null, look: { swatchId: 'fire' }, children: [{ stripId: ids[2] }, { stripId: ids[3] }] },
      ],
    }] };
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
  }, PIECE);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.la-strip-row')).toHaveCount(PIECE.length);
}

async function setUp(page: Page, { reactions, blank = false }: { reactions: boolean; blank?: boolean }) {
  const { card } = createPracticeCard({ ...cardState(blank ? 'factory-blank' : 'installed-match'), lookZoneSets: true, frameReadback: true, soundLevels: true, soundReactions: reactions } as any, { restartAfterSaveMs: 600, seed: 11 });
  if (blank) card.state.explicitOutputs = [];
  await card.install(page);
  await cardReports(page, { symmetrySides: 1, layerArrangements: 1, lookZoneSets: 1, frameReadback: 1 });
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  await seedPiece(page);
  await expect.poll(() => linkConnected(page), { timeout: SETTLE_MS, message: 'the practice card must be connected' }).toBe(true);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await page.getByTestId('layer-row-l1').click();
  await page.getByTestId('sound-pulse').click();
  await expect(page.getByTestId('layer-effect-l1').getByTestId('sound-mark')).toHaveCount(1);
  return card;
}

type Req = { method: string; path: string; body: any };
const packets = (card: { requests: Req[] }) => card.requests.filter(r => r.method === 'POST' && r.path === '/api/sound/levels').map(r => r.body?.l as number[]);

test('Layout test sound sends levels to a card that hears sound, and one zero packet when it stops', async ({ page }) => {
  const card = await setUp(page, { reactions: true });
  expect(packets(card), 'nothing is sent while no sound source is on').toHaveLength(0);
  await page.getByTestId('adjust-open-sound').click();
  await page.getByTestId('sound-test').click();
  await expect(page.getByTestId('sound-test')).toHaveAttribute('data-test-kind', 'beat');
  await expect.poll(() => packets(card).filter(l => l.some(v => v > 0)).length, { timeout: 15000 }).toBeGreaterThan(2);
  for (const l of packets(card)) { expect(l).toHaveLength(3); for (const v of l) expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true); }
  // Beat is bass heavy: the bass byte is the one that moves.
  await expect.poll(() => Math.max(0, ...packets(card).map(l => l[0])), { timeout: 15000 }).toBeGreaterThan(100);
  // Cycle Music, Room, then off.
  for (let i = 0; i < 3; i += 1) await page.getByTestId('sound-test').click();
  await expect(page.getByTestId('sound-test')).toHaveAttribute('data-test-kind', 'off');
  await expect.poll(() => packets(card).at(-1)).toEqual([0, 0, 0]);
  const count = packets(card).length;
  await page.waitForTimeout(1200);
  expect(packets(card).length, 'nothing more is sent after the stop').toBe(count);
  expect(card.unhandled).toEqual([]);
});

test('a card that cannot play reactions gets the update note; one that can does not', async ({ page }) => {
  await setUp(page, { reactions: false });
  await expect(page.getByTestId('sound-card-update')).toHaveText('Update this card to react to sound.');
  await page.getByTestId('sound-off').click();
  await expect(page.getByTestId('sound-card-update')).toHaveCount(0);
});

test('a card that plays reactions shows no update note', async ({ page }) => {
  await setUp(page, { reactions: true });
  await expect(page.getByTestId('layer-effect-l1').getByTestId('sound-mark')).toHaveCount(1);
  await expect(page.getByTestId('sound-card-update')).toHaveCount(0);
});

test('Save to card writes the reaction table and the zone index for a capable card', async ({ page }) => {
  const card = await setUp(page, { reactions: true, blank: true });
  await page.getByTestId('layout-check-and-install').click();
  await expect(page).toHaveURL(/#screen=card&section=setup&task=install-project/);
  const blankSave = page.getByTestId('blank-card-save');
  await expect(blankSave).toBeVisible({ timeout: SETTLE_MS });
  await blankSave.click();
  await answerFirstInstallCheck(page, { timeout: SETTLE_MS });
  await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: SETTLE_MS });
  const posts = card.requests.filter(r => r.method === 'POST' && r.path === '/api/config');
  expect(posts).toHaveLength(1);
  const config = posts[0].body as Record<string, any>;
  expect(config.reactions).toEqual([[64, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]]);
  const zones = config.zones as Record<string, any>[];
  expect(zones.find(zone => zone.id === 'layer-l1')?.react).toBe(1);
  expect(zones.find(zone => zone.id === 'layer-l2')).not.toHaveProperty('react');
});

test('Save to card for a card without soundReactions writes no reaction', async ({ page }) => {
  const card = await setUp(page, { reactions: false, blank: true });
  await page.getByTestId('layout-check-and-install').click();
  const blankSave = page.getByTestId('blank-card-save');
  await expect(blankSave).toBeVisible({ timeout: SETTLE_MS });
  await blankSave.click();
  await answerFirstInstallCheck(page, { timeout: SETTLE_MS });
  await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: SETTLE_MS });
  const config = card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')[0].body as Record<string, any>;
  expect(config).not.toHaveProperty('reactions');
  expect(JSON.stringify(config.zones)).not.toContain('"react"');
});
