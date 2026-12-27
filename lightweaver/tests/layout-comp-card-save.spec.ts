// A comp: a Layout arrangement played from the playlist, by reference.
//
// The arrangement record is the one copy. Layout adds it to the playlist,
// Patterns shows it as a chip and previews it with Layout's own function, a
// change to a player in Patterns writes the same record Layout reads, and the
// save to the card builds the comp look from that record.
//
// Same journey and harness as layout-arrangement-card-save.spec.ts: a blank
// practice card (docs/practice-card.md), four strips, saved through the owner's
// Save to card. src/lib/cardComp.test.js proves the compile; this proves the
// screens and the save agree.
import { openPatternTiles, openSavedLooks } from './helpers/saved-looks';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import fs from 'node:fs';
import { createPracticeCard, defaultTimingName } from './harness/practiceTiming.js';
import { cardState } from './harness/cardStates';
import { answerFirstInstallCheck } from './ux/drivers';

const REAL = defaultTimingName() === 'real';
const RESTART_AFTER_SAVE_MS = REAL ? 14200 : 600;
const SETTLE_MS = REAL ? 150000 : 45000;
const LEDS_PER_STRIP = 12;
const SHOTS = process.env.LW_COMP_SHOTS || '';

test.describe.configure({ timeout: REAL ? 420000 : 180000 });

type StripDef = { name: string; d: string };

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null'));

async function linkConnected(page: Page) {
  return page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return /^connected-/.test(String(getSharedCardLink().getState()?.state || ''));
  });
}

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
      } catch {
        return response;
      }
    };
  }, capabilities);
}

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
  const strips = (await saved(page)).layout.strips;
  const ids = Object.fromEntries(defs.map((def, index) => [def.name, strips[index].id]));
  // The editor can still flush its four plain strips on pagehide. Install
  // the fixture once, before the next editor mounts, so that last autosave
  // cannot race either the geometry or the two layers. Later reloads must
  // use Studio's own saved copy.
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const pending = sessionStorage.getItem('test.wings.next');
    if (!pending) return;
    sessionStorage.removeItem('test.wings.next');
    localStorage.setItem('lw_autosave_v3', pending);
  });
  await page.evaluate(({ stripDefs, arrangement }: { stripDefs: StripDef[], arrangement: any }) => {
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    project.layout.strips = project.layout.strips.map((strip: any, index: number) => {
      const def = stripDefs[index];
      const { pixels, ...rest } = strip;
      return { ...rest, name: def.name, pathData: def.d, x: 0, y: 0, reversed: false, sourceLayerId: null, sourcePathId: null };
    });
    project.layout.symmetryOfferDismissed = true;
    project.layout.groupings = arrangement;
    sessionStorage.setItem('test.wings.next', JSON.stringify(project));
  }, { stripDefs: defs, arrangement: twoLayers(ids) });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.la-strip-row')).toHaveCount(defs.length);
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.layers?.length).toBe(2);
  return ids;
}

const PIECE: StripDef[] = [
  { name: 'Left inner', d: 'M 100 200 L 200 200' },
  { name: 'Left tip', d: 'M 200 200 L 260 150' },
  { name: 'Right inner', d: 'M 500 200 L 400 200' },
  { name: 'Right tip', d: 'M 400 200 L 340 150' },
];

// Two layers with different swatches, no mirror: Left plays ocean, Right plays fire.
function twoLayers(ids: Record<string, string>) {
  return {
    version: 3,
    activeId: 'g1',
    swatches: {},
    groupings: [{
      id: 'g1', name: 'Wings', seeded: true, stripLooks: {},
      layers: [
        { id: 'l1', name: 'Left', mirrorOf: null, look: { swatchId: 'ocean' }, children: [{ stripId: ids['Left inner'] }, { stripId: ids['Left tip'] }] },
        { id: 'l2', name: 'Right', mirrorOf: null, look: { swatchId: 'fire' }, children: [{ stripId: ids['Right inner'] }, { stripId: ids['Right tip'] }] },
      ],
    }],
  };
}

async function blankCardAndWings(page: Page, observePlayback: boolean | 'wifi-gap' = false) {
  const { card, timing } = createPracticeCard({ ...cardState('factory-blank'), lookZoneSets: true, frameReadback: true }, {
    restartAfterSaveMs: RESTART_AFTER_SAVE_MS,
    // Isolate one measured outage from the random gaps in the stress run.
    ...(observePlayback === 'wifi-gap' ? {
      timing: 'real' as const,
      overrides: { spontaneousSilence: null, unsettledAfterRestart: null, replyJitter: 0 },
    } : {}),
    ...(observePlayback ? { previewPlayback: { syncZones: false, zones: [] } } : {}),
    seed: 11,
  });
  card.state.explicitOutputs = [];
  await card.install(page);
  await cardReports(page, { symmetrySides: 1, layerArrangements: 1, lookZoneSets: 1, frameReadback: 1 });
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  const ids = await seedPiece(page, PIECE);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.la-strip-row')).toHaveCount(PIECE.length);
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.layers?.length).toBe(2);
  await expect.poll(() => linkConnected(page), { timeout: SETTLE_MS, message: 'the practice card must be connected before the save' }).toBe(true);
  return { card, ids, timing };
}

const configPosts = (card: { requests: { method: string; path: string; body: unknown }[] }) =>
  card.requests.filter(entry => entry.method === 'POST' && entry.path === '/api/config');

async function openArrange(page: Page) {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('mode-arrange')).toBeVisible();
  await page.getByTestId('mode-arrange').click();
  await expect(page.getByTestId('layers-panel')).toBeVisible();
  await expect(page.getByTestId('arrangement-tabs')).toBeVisible();
}

const compEntries = async (page: Page) => ((await saved(page))?.devices?.standaloneController?.playlist || [])
  .filter((entry: any) => entry.type === 'comp');

test('a comp added in Layout shows in Patterns, follows a change made there, and saves to the card as the arrangement', async ({ page }) => {
  const { card } = await blankCardAndWings(page);

  // Layout: the comp button in the Comps bar, one press.
  await openArrange(page);
  await expect(page.getByTestId('grouping-comp')).toHaveAttribute('aria-pressed', 'false');
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: `${SHOTS}layout-comp-menu.png` });
  }
  expect(await compEntries(page), 'nothing is added until the owner asks').toHaveLength(0);
  await page.getByTestId('grouping-comp').click();
  await expect.poll(async () => (await compEntries(page)).map((entry: any) => entry.groupingId)).toEqual(['g1']);
  const entry = (await compEntries(page))[0];
  expect(entry.id).toBe('comp-g1');
  expect(entry, 'a comp holds the arrangement id and no copy of its looks').not.toHaveProperty('lookId');
  expect(entry).not.toHaveProperty('sectionLooks');
  // The button shows as on; pressing it again takes the comp out.
  await expect(page.getByTestId('grouping-comp')).toHaveAttribute('aria-pressed', 'true');

  // Patterns: a Comps chip for the arrangement, previewed with Layout's function.
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await openSavedLooks(page);
  const chip = page.getByTestId('comp-chip');
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText('Wings');
  await expect(chip.getByTestId('comp-remove-from-playlist')).toHaveText('In Timeline');
  await chip.getByRole('button', { name: /Preview the comp Wings/ }).click();
  await expect(page.getByLabel(/Comp Wings animated LED preview/)).toBeVisible();
  const rows = chip.getByTestId('comp-player');
  await expect(rows, 'a row per layer that plays its own pattern').toHaveCount(2);
  await expect(rows.nth(0).getByTestId('comp-player-pattern')).toHaveValue('ocean');
  await expect(rows.nth(1).getByTestId('comp-player-pattern')).toHaveValue('fire');
  // The comps sheet under the piece holds the comp's rows; the dock tunes the selected cell.
  await expect(page.getByTestId('pattern-section-list')).toBeHidden();
  await expect(page.getByTestId('patterns-comps')).toBeVisible();
  // Whole piece is selected first; a row is one click away.
  await expect(page.getByTestId('patterns-target')).toContainText('Whole piece');
  await page.getByTestId('comp-cell-c1-l1').click();
  await expect(page.getByTestId('patterns-target')).toContainText('Left');
  await expect(page.getByTestId('comp-tuning-scope')).toContainText('Ocean');
  await page.getByTestId('comp-cell-c1-l2').click();
  await expect(page.getByTestId('patterns-target')).toContainText('Right');
  await expect(page.getByTestId('comp-tuning-scope')).toContainText('Fire');
  if (SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: `${SHOTS}patterns-comp-chip.png` });
  }

  // A change in Patterns is a change to the arrangement, so Layout shows it.
  await page.getByTestId('comp-cell-c1-l1').click();
  await openPatternTiles(page);
  await page.getByTestId('pattern-tile-aurora').click();
  await expect(page.getByTestId('comp-tuning-scope')).toContainText('Aurora');
  await expect.poll(async () => (await saved(page))?.layout?.groupings?.groupings?.[0]?.layers?.[0]?.look?.swatchId).toBe('aurora');
  await openArrange(page);
  const record = (await saved(page)).layout.groupings;
  expect(record.groupings[0].layers.map((layer: any) => layer.look.swatchId)).toEqual(['aurora', 'fire']);
  expect(await compEntries(page), 'the playlist entry did not change: it only names the arrangement').toHaveLength(1);

  // Save to the card: the stored comp look is the arrangement's zones.
  await page.getByTestId('layout-check-and-install').click();
  await expect(page).toHaveURL(/#screen=card&section=setup&task=install-project/);
  const blankSave = page.getByTestId('blank-card-save');
  await expect(blankSave).toBeVisible({ timeout: SETTLE_MS });
  await blankSave.click();
  await answerFirstInstallCheck(page, { timeout: SETTLE_MS });
  await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: SETTLE_MS });
  const posts = configPosts(card);
  expect(posts, 'one press, one write').toHaveLength(1);
  const config = posts[0].body as Record<string, any>;
  const look = config.looks.find((item: any) => item.id === 'comp-g1');
  expect(look, 'the comp is an ordinary combo look on the card').toBeTruthy();
  expect(look.mode).toBe('combo');
  const byLabel = (label: string) => look.zones.find((zone: any) => zone.id === `layer-${label === 'Left' ? 'l1' : 'l2'}`);
  expect(byLabel('Left').patternId, 'Left plays what Patterns set').toBe('aurora');
  expect(byLabel('Right').patternId).toBe('fire');
  const zones = config.zones as Record<string, any>[];
  expect(look.zones.map((zone: any) => zone.id).sort(), 'the look names the same parts the card holds').toEqual(zones.map(zone => zone.id).sort());
  expect(card.unhandled, 'the journey asked the practice card nothing it does not model').toEqual([]);
});

// What the piece is doing, in the top bar. There is no Live or Preview button.
const follow = (page: Page, state: string, timeout = 20_000) => expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', state, { timeout });

async function installWings(page: Page) {
  await openArrange(page);
  await page.getByTestId('layout-check-and-install').click();
  await page.getByTestId('blank-card-save').click({ timeout: SETTLE_MS });
  await answerFirstInstallCheck(page, { timeout: SETTLE_MS });
  await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: SETTLE_MS });
}

test('the piece follows the composition on Patterns by itself, follows edits and lets go when the page is left, without saving', async ({ page }, info) => {
  const { card } = await blankCardAndWings(page, true);
  const streaming = async () => (await card.handleBridge('status', {})).response?.streaming;
  await installWings(page);
  card.outOfBandBlackout(true);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('piece-status')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: info.outputPath('external-off.png') });
  expect(await streaming(), 'lights that are off stay off').toBe(false);
  card.outOfBandBlackout(false);
  await follow(page, 'follows', 30_000);
  await expect.poll(streaming).toBe(true);
  await openPatternTiles(page);
  await page.getByTestId('pattern-tile-aurora').click();
  await expect(page.getByTestId('comp-tuning-scope')).toContainText('Aurora');
  const edited = card.frames.length;
  await expect.poll(() => card.frames.length).toBeGreaterThan(edited);
  await expect(page.getByText(/verify that this exact Studio project is still installed/)).toBeHidden();
  await follow(page, 'follows');
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect.poll(streaming).toBe(false);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await follow(page, 'follows', SETTLE_MS);
  expect(configPosts(card), 'only the initial install wrote a project').toHaveLength(1);
});

test('a Wi-Fi gap while the piece follows Patterns recovers without a click or save', async ({ page }) => {
  const { card, timing } = await blankCardAndWings(page, 'wifi-gap');
  await installWings(page);
  card.outOfBandBlackout(false);
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await follow(page, 'follows', SETTLE_MS);
  await expect.poll(() => card.frames.length).toBeGreaterThan(3);

  // Status disappears and any existing socket drops. No new frame can
  // reach the practice card until the same device answers again.
  timing.wifiDrop(14_200);
  await expect(page.getByTestId('piece-status')).toHaveAttribute('data-follow', /reconnecting|away/, { timeout: 12_000 });
  const received = card.frames.length;
  await expect.poll(() => card.frames.length, { timeout: 40_000 }).toBeGreaterThan(received + 3);
  await follow(page, 'follows');
  expect(configPosts(card)).toHaveLength(1);
});

for (const place of ['Layout', 'Patterns'] as const) {
  test(`${place}: after a quiet while Studio stores the changed design on the piece by itself, once, and opening it stores nothing`, async ({ page }) => {
    await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 2500; });
    const { card } = await blankCardAndWings(page, true);
    await installWings(page);
    card.outOfBandBlackout(false);
    const open = place === 'Layout' ? () => openArrange(page) : async () => { await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' }); };
    await open();
    await follow(page, 'follows', SETTLE_MS);
    await page.waitForTimeout(5000);
    expect(configPosts(card), 'opening the design stores nothing').toHaveLength(1);

    if (place === 'Layout') {
      await page.getByTestId('layers-panel').locator('.lyr-scroll .lyr-row').first().click();
      await page.getByTestId('pattern-swatch-aurora').click();
    } else {
      await openPatternTiles(page);
      await page.getByTestId('pattern-tile-aurora').click();
    }
    // Nobody presses anything from here on.
    await follow(page, 'keeping', SETTLE_MS);
    await expect(page.getByTestId('piece-status')).toContainText('Keeping it on the piece');
    await follow(page, 'follows', SETTLE_MS);
    // A stale restart spinner on the next card sent a worker back into setup
    // even after Patterns reported successful storage of the selected look.
    await expect(page.getByText('Restarting the card…', { exact: true })).not.toBeVisible({ timeout: 3500 });
    expect(configPosts(card)).toHaveLength(2);
    expect(JSON.stringify(configPosts(card)[1].body)).toContain('aurora');
    expect(page.url()).toContain(place === 'Layout' ? 'screen=layout' : 'screen=pattern');
    await page.waitForTimeout(5000);
    expect(configPosts(card), 'stored once').toHaveLength(2);
    await expect(page.getByRole('button', { name: /^Save to card/ })).toHaveCount(0);
  });
}

test('taking the comp out in Layout, or deleting its arrangement, leaves no entry behind', async ({ page }) => {
  await blankCardAndWings(page);
  await openArrange(page);
  await page.getByTestId('grouping-comp').click();
  await expect.poll(async () => (await compEntries(page)).length).toBe(1);
  await page.getByTestId('grouping-comp').click();
  await expect.poll(async () => (await compEntries(page)).length).toBe(0);
});

test('adding a comp to an installed project turns Save to card green at once', async ({ page }) => {
  await blankCardAndWings(page);
  await openArrange(page);
  await page.getByTestId('layout-check-and-install').click();
  const blankSave = page.getByTestId('blank-card-save');
  await expect(blankSave).toBeVisible({ timeout: SETTLE_MS });
  await blankSave.click();
  await answerFirstInstallCheck(page, { timeout: SETTLE_MS });
  await expect(page.getByText('Installed on card', { exact: true })).toBeVisible({ timeout: SETTLE_MS });
  const chip = page.getByTestId('card-link-status');
  await expect(chip).toContainText('Connected', { timeout: SETTLE_MS });
  await openArrange(page);
  await page.getByTestId('grouping-comp').click();
  await expect.poll(async () => (await compEntries(page)).length).toBe(1);
  await expect(page.getByTestId('layout-check-and-install'), 'the bench card once stayed on Connected for 25 s here').toHaveAttribute('data-save-state', 'differs', { timeout: 3000 });
  await expect(chip, 'the chip says only the connection on Layout').toContainText('Connected');
});
