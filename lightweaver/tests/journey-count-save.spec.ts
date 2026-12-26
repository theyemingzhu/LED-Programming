// F14 — a LED-count save must be bulletproof (Phase G,
// docs/plans/2026-09-06-unified-card-journey-execution.md).
//
// Real firmware rule (firmware/lightweaver-controller/src/LightweaverStorage.cpp,
// runtimeConfigJsonChangesWiring): a changed pixel count on the SAME outputs is
// NOT a rewire — the card saves it and restarts at once, answering
// `{ok:true, requiresReboot:true}` before the reboot, and the HTTP reply that
// would tell Studio that is exactly what a real card loses mid-restart. This
// spec drives that exact shape through the real UI: edit the LED count on
// Layout, save it from there, and prove Studio recovers from the
// lost reply by reading the card back — never by resending the write, and
// never by reporting "Push failed".
//
// Same conventions as journey-edits.spec.ts (copied, not imported — that
// file's helpers are local to it): assert card facts on `card.state` /
// `card.requests`, screen facts on `data-testid` only, one simulated card per
// test.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createCardSimulator, CARD_HOSTS, type CardSimulator } from './harness/cardSimulator';
import {
  cardState,
  MATRIX_CARD_ID,
  MATRIX_BUILD_ID,
  MATRIX_FIRMWARE_VERSION,
  type CardStateSpec,
} from './harness/cardStates';

// ---------------------------------------------------------------------------
// Shared boot/read helpers — copied from journey-edits.spec.ts.
// ---------------------------------------------------------------------------

async function seedKnownCard(page: Page, cardId = MATRIX_CARD_ID) {
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: cardId, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
}

async function boot(page: Page, spec: CardStateSpec, hash: string, seed: (page: Page) => Promise<void>, host = 'lightweaver.local') {
  const sim = createCardSimulator(spec);
  await sim.install(page);
  for (const other of CARD_HOSTS) {
    if (other === host) continue;
    await page.route(`http://${other}/**`, route => route.abort('connectionrefused'));
    await page.route(`https://${other}/**`, route => route.abort('connectionrefused'));
  }
  await seed(page);
  await page.goto(hash, { waitUntil: 'domcontentloaded' });
  return sim;
}

async function linkState(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return String(getSharedCardLink().getState()?.state || '');
  });
}

const CONNECTED = /^connected-(direct|bridge)$/;
const CONNECT_BUDGET_MS = 15000;

async function waitConnectedUnaided(page: Page, note: string) {
  await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] })
    .toMatch(CONNECTED, { message: note } as never);
}

function journeyLocator(page: Page) {
  return page.getByTestId('setup-journey');
}

// ---------------------------------------------------------------------------
// [F14] — a length-only save on an already-installed card.
// ---------------------------------------------------------------------------
test('[F14] a length-only Layout save survives the card losing its own reboot reply, with no resend and no Push failed', async ({ page }) => {
  const spec = cardState('installed-match'); // pin 18, 41 pixels — matches the project Studio adopts on first sight.
  const card = await boot(page, spec, '/', seedKnownCard);
  await waitConnectedUnaided(page, 'F14 connect');
  // The draft already matches the installed project (both carry the same
  // power ceiling now), so there is no card copy to open: Card Home offers
  // control of the installed project instead.
  await expect(page.getByTestId('play-patterns')).toBeVisible();
  await expect(page.getByTestId('installed-project-open')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null')?.id; }
    catch { return null; }
  })).toBe(spec.projectId);
  await expect(
    journeyLocator(page),
    'explicitly opening the installed card copy completes setup',
  ).toHaveAttribute('data-journey-complete', 'true', { timeout: CONNECT_BUDGET_MS });

  const STARTING_PIXELS = spec.pixels; // 41
  const NEXT_PIXELS = STARTING_PIXELS + 1; // change the LED count by one

  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await waitConnectedUnaided(page, 'F14 layout entry');

  const strip = page.locator('[data-strip-id]').first();
  if (!await strip.locator('.la-strip-detail').isVisible()) await strip.locator('.la-strip-row').click();
  const countInput = strip.getByRole('spinbutton', { name: /LED count$/ });
  await expect(countInput).toHaveValue(String(STARTING_PIXELS));
  await countInput.fill(String(NEXT_PIXELS));
  await countInput.blur();

  // Let the edit settle into the autosaved project before touching the card
  // — same discipline tests/layout-led-count-save.spec.ts uses.
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    return saved?.layout?.strips?.[0]?.pixelCount ?? null;
  }), { message: 'the typed LED count must land in the autosaved project before the save' }).toBe(NEXT_PIXELS);

  // This edit only changes the pixel count on the SAME pin (18) — F14's rule
  // says the card applies and reboots at once, no wiring candidate — so the
  // explanation stays available on demand without filling the editing surface:
  // on a wide window it rides on Save to card's tooltip (the header toolbar is a
  // toolkit, with no "i" explainer); narrower, the "i" still opens it.
  await expect(page.getByTestId('layout-change-kind')).not.toBeVisible();
  const helpToggle = page.getByTestId('layout-change-help-toggle');
  if (await helpToggle.count()) {
    await helpToggle.click();
    await expect(page.getByTestId('layout-change-kind')).toBeVisible();
    await expect(page.getByTestId('layout-change-kind')).toContainText('length-only change');
    await helpToggle.click();
  } else {
    await expect(page.getByTestId('layout-check-and-install')).toHaveAttribute('title', /length-only change/);
  }

  await page.getByTestId('layout-check-and-install').click();

  // The save runs where the owner is. The simulator knows it restarted, but
  // Studio lost that acknowledgement: the button stays busy until the card has
  // been read back, and only then says the piece is on the card.
  const save = page.getByTestId('layout-check-and-install');
  await expect(save, 'a lost reply must show pending until the exact project answers').toHaveAttribute('aria-busy', 'true');
  await expect(save, 'verified readback ends the save').toHaveAttribute('data-save-state', 'on-card', { timeout: CONNECT_BUDGET_MS });
  await expect(page, 'an edit saves without leaving Layout').toHaveURL(/#screen=layout$/);

  // Never the generic failure copy: a lost reply after a real write is not a
  // failed write.
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('Push failed', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Could not save', { exact: false })).toHaveCount(0);

  // The card genuinely holds the new count now — not a UI guess.
  expect(card.state.pixels, 'the card must hold the exact new LED count').toBe(NEXT_PIXELS);
  expect(card.state.wiringTestActive, 'a length-only change must never open a wiring candidate').toBe(false);

  // Exactly one /api/config POST, start to finish — the lost reply must
  // settle by reading the card back, never by resending the write.
  const configPosts = card.requests.filter(entry => entry.method === 'POST' && entry.path === '/api/config');
  expect(
    configPosts.length,
    `a lost /api/config reply after a real write must not duplicate the send — Studio sent it ${configPosts.length} times. `
    + `Timeline: ${JSON.stringify(card.requests.map(entry => [entry.at - card.requests[0].at, entry.method, entry.path]))}`,
  ).toBe(1);
  expect(
    card.requests.some(entry => entry.method === 'POST' && entry.path === '/api/wiring/candidate'),
    'a length-only change must never stage a wiring candidate',
  ).toBe(false);
});
