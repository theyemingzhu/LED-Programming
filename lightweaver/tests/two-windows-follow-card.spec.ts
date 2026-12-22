// Two windows are two remotes; the last tap wins. But window A must show what
// the card is really playing soon after window B taps.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION } from './harness/cardStates';

async function open(browser, card) {
  const ctx = await browser.newContext(); const page: Page = await ctx.newPage();
  await card.install(page);
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('pattern-install-on-card')).toBeEnabled({ timeout: 25000 });
  return { ctx, page };
}
const pressed = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.pmcard[aria-pressed="true"]')].map(e => e.getAttribute('data-pattern-id')));

for (const otherChoice of ['aurora', 'fire']) {
  test('a status read during a preview cannot undo the tap but a fresh reading still counts for ' + otherChoice, async ({ browser }) => {
    const card = createCardSimulator(cardState('playing'));
    const { page, ctx } = await open(browser, card);
    let pending = false;
    let finish!: () => void;
    const hold = new Promise<void>(resolve => { finish = resolve; });
    await page.route('**/api/control', async route => {
      if (route.request().method() === 'POST' && route.request().postDataJSON()?.patternId === 'plasma') {
        pending = true;
        await hold;
      }
      await route.fallback();
    });
    // A different remote can choose the very same pattern as either the
    // initial status or the status reported while the preview was in flight.
    const report = (id: string) => page.evaluate(async currentPatternId => {
      const { getCardLinkState, getSharedCardLink } = await import('/src/lib/cardLink.js');
      const { card, host, readiness } = getCardLinkState();
      getSharedCardLink().dispatch({ type: 'card-verified', via: 'direct', card, host,
        readiness: { ...readiness, currentPatternId } });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return getCardLinkState().readiness?.currentPatternId;
    }, id);
    try {
      await expect.poll(() => pressed(page)).toEqual(['fire']);
      await page.getByTestId('pattern-tile-plasma').click();
      await expect.poll(() => pending).toBe(true);
      expect(await report('aurora')).toBe('aurora');
      expect(await pressed(page)).toEqual(['plasma']);
    } finally {
      finish();
    }
    await expect.poll(() => card.state.currentId).toBe('plasma');
    await expect(page.getByTestId('physical-preview-status')).toHaveText('Preview sent to card');
    await expect.poll(() => pressed(page)).toEqual(['plasma']);
    expect(await report(otherChoice)).toBe(otherChoice);
    await expect.poll(() => pressed(page)).toEqual([otherChoice]);
    await expect(page.getByTestId('physical-preview-status')).not.toHaveText('Preview sent to card');
    expect(card.requests.filter(req => req.path === '/api/control')).toHaveLength(1);
    await ctx.close();
  });
}

test('a status requested before the tap and returned after delivery cannot undo it', async ({ browser }) => {
  const card = createCardSimulator(cardState('playing'));
  const { page, ctx } = await open(browser, card);
  const reading = () => page.evaluate(async () => {
    const { getCardLinkState } = await import('/src/lib/cardLink.js');
    return getCardLinkState().acknowledgedAt;
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let captured!: () => void;
  const snapshot = new Promise<void>(resolve => { captured = resolve; });
  await expect.poll(() => pressed(page)).toEqual(['fire']);
  await page.route('**/api/status', async route => {
    const json = card.handleBridge('status', {}).response;
    captured();
    await hold;
    await route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  }, { times: 1 });
  let previous: string;
  try {
    await snapshot;
    await page.getByTestId('pattern-tile-plasma').click();
    await expect.poll(() => card.state.currentId).toBe('plasma');
    await expect(page.getByTestId('physical-preview-status')).toHaveText('Preview sent to card');
    previous = await reading();
  } finally {
    release();
  }
  await expect.poll(reading).not.toBe(previous);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await pressed(page)).toEqual(['plasma']);
  await expect(page.getByTestId('physical-preview-status')).toHaveText('Preview sent to card');
  await ctx.close();
});

test('window A follows the card after window B taps', async ({ browser }) => {
  const card = createCardSimulator(cardState('playing'));
  const A = await open(browser, card);
  const B = await open(browser, card);
  await B.page.locator('[data-pattern-id="aurora"]').first().click();
  await expect.poll(() => card.state.currentId, { timeout: 10000 }).toBe('aurora');
  const t0 = Date.now();
  let seen: string[] = [];
  await expect.poll(async () => { seen = await pressed(A.page); return seen; }, { timeout: 15000 }).toEqual(['aurora']);
  await test.info().attach('follow', { contentType: 'application/json', body: JSON.stringify({ ms: Date.now() - t0, seen }) });
  await A.ctx.close(); await B.ctx.close();
});

test('window A follows the card even after it tapped something itself', async ({ browser }) => {
  const card = createCardSimulator(cardState('playing'));
  const A = await open(browser, card);
  const B = await open(browser, card);
  await A.page.locator('[data-pattern-id="plasma"]').first().click();
  await expect.poll(() => card.state.currentId, { timeout: 10000 }).toBe('plasma');
  await A.page.waitForTimeout(2000);
  await B.page.locator('[data-pattern-id="aurora"]').first().click();
  await expect.poll(() => card.state.currentId, { timeout: 10000 }).toBe('aurora');
  await expect.poll(() => pressed(A.page), { timeout: 15000 }).toEqual(['aurora']);
  await expect(A.page.getByTestId('physical-preview-status')).not.toHaveText('Preview sent to card');
  await A.ctx.close(); await B.ctx.close();
});
