// The card state matrix — docs/card-state-matrix.md.
//
// Every cell drives ONE journey and asserts exactly the three things Adrian
// named, and nothing else:
//
//   A  Click connect, the card connects.        (within 15s)
//   B  A problem resolves itself.               (zero clicks, no blocker)
//   C  Click a pattern, it plays.               (the CARD's playing id changes)
//
// C is asserted against the simulated card, not the screen. A tile that lights
// up while the strip stays dark is a fail.
//
// The point of the matrix is that it cannot forget a state. Every bug in the
// setup flow so far was a state nobody had put the card in; hand-walking one
// path and calling it "the journey works" is how each of them shipped.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createCardSimulator, type CardSimulator } from './harness/cardSimulator';
import { blockMainFrameServiceWorkers } from './harness/mainFrameServiceWorkerBlock';

// Patterns renders authored patterns in opaque sandboxed frames (no same
// origin). Playwright's serviceWorkers=block getter and any fixture touching
// localStorage throw inside those frames, and the matrix counted that as the
// screen crashing. Block registration in the main frame only, as screen-smoke
// does since 718d33b5, and keep every seed script out of child frames.
test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ page }) => { await blockMainFrameServiceWorkers(page); });
import {
  CARD_STATES,
  cardState,
  MATRIX_CARD_ID,
  MATRIX_BUILD_ID,
  MATRIX_FIRMWARE_VERSION,
  MATRIX_HOST,
  MATRIX_PATTERNS,
  type CardStateSpec,
} from './harness/cardStates';

/** Where Adrian actually lands. */
const ENTRIES = [
  { id: 'bare', hash: '/' },
  { id: 'install', hash: '/#screen=card&section=install' },
  { id: 'patterns', hash: '/#screen=pattern' },
];

/** What Studio remembers when he opens it. */
type BrowserState = { id: string; describe: string; seed: (page: Page) => Promise<void> };

async function seedKnownCard(page: Page) {
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
}

export const BROWSER_STATES: BrowserState[] = [
  {
    id: 'fresh',
    describe: 'a browser that has never seen this card',
    seed: async () => {},
  },
  {
    id: 'remembers-card',
    describe: 'a browser that remembers the card but holds no project',
    seed: seedKnownCard,
  },
  {
    id: 'other-project-open',
    describe: 'a browser with someone else’s work open, which must not be replaced',
    seed: async (page: Page) => {
      await seedKnownCard(page);
      await page.addInitScript(() => {
    if (window !== window.top) return;
        // `version` is what makes this a project Studio will OPEN. Without it
        // migrateProject discards the payload and boots a fresh default, so the
        // "work that must not be replaced" was never actually open — the
        // assertion below passed against stored bytes nobody had loaded.
        localStorage.setItem('lw_autosave_v3', JSON.stringify({
          version: 3,
          id: 'lwproj-open-work',
          name: 'Open work',
          layout: { starterPending: false, strips: [{ id: 'strip-a', pixels: 60, pin: 21 }] },
        }));
      });
    },
  },
];

async function boot(page: Page, spec: CardStateSpec, hash: string, browser: BrowserState) {
  const card = createCardSimulator(spec);
  await card.install(page);
  await browser.seed(page);
  await page.goto(hash, { waitUntil: 'domcontentloaded' });
  return card;
}

/** A — the transport is connected. Read from the card link, not from text. */
async function linkState(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return String(getSharedCardLink().getState()?.state || '');
  });
}

const CONNECTED = /^connected-(direct|bridge)$/;
/** CARD_LINK_CONNECT_TIMEOUT_MS in src/lib/cardLink.js. */
const CONNECT_BUDGET_MS = 15000;

async function settlesConnected(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (CONNECTED.test(await linkState(page))) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

async function connectionPanelOpen(page: Page): Promise<boolean> {
  const panel = page.locator('#card-connection-center');
  return (await panel.count()) > 0 && panel.first().isVisible();
}

/**
 * A — "click connect and the card connects".
 *
 * ONE click is the whole budget, and it is spent on the connect affordance.
 * A browser that already knows the card should need none; a browser meeting it
 * for the first time gets exactly one. Anything beyond that is the chunky
 * workaround this suite exists to stop, so the click count is returned and the
 * caller asserts on it.
 *
 * Two affordances count, because the owner does not care which screen he is
 * on: Setup's own connect button, and the footer status chip that every screen
 * carries. A screen offering neither is a dead end, and says so.
 */
async function expectConnects(page: Page, note: string): Promise<{ clicks: number; panelOpenedItself: boolean }> {
  // The whole 15s, not a tighter "it should feel instant" window. The claim
  // being made is "no click was needed", not "it was quick" — and on a loaded
  // host a tighter budget turns that claim into a coin flip, which is how a
  // suite starts inventing failures and stops being believed.
  if (await settlesConnected(page, CONNECT_BUDGET_MS)) {
    return { clicks: 0, panelOpenedItself: await connectionPanelOpen(page) };
  }

  // Read the panel BEFORE clicking: a panel this test opened is not a panel
  // that opened itself, and only the second one is a defect.
  const panelOpenedItself = await connectionPanelOpen(page);

  const setupConnect = page.getByTestId('setup-connect-card');
  const footerChip = page.getByTestId('card-link-status');
  const target = (await setupConnect.count()) ? setupConnect : footerChip;
  if (!(await target.count())) {
    throw new Error(`${note}: not connected, and this screen offers nothing to click to connect`);
  }
  await target.first().click();
  await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] }).toMatch(CONNECTED);
  return { clicks: 1, panelOpenedItself };
}

/**
 * B — nothing asked him to intervene. Two separate failures are covered:
 * a raised alert, and a modal that opened itself. Both are "chunky workaround"
 * in his words, and both have shipped before.
 */
async function expectUnaided(page: Page, note: string, panelOpenedItself = false) {
  const alerts = await page.getByRole('alert').all();
  const raised: string[] = [];
  for (const alert of alerts) {
    if (await alert.isVisible()) raised.push(((await alert.textContent()) || '').trim().slice(0, 120));
  }
  expect(raised, `${note}: Studio raised an alert before the owner did anything — ${JSON.stringify(raised)}`).toEqual([]);
  expect(panelOpenedItself, `${note}: the connection panel opened itself`).toBe(false);
}

/**
 * D — the screen is not STUCK.
 *
 * The weakest thing about A–C: a screen can be completely broken without
 * raising an alert or crashing. The fault Adrian actually hit was a disabled
 * "Verifying project…" that never resolved — connected, no alert, no crash,
 * and useless. Every assertion above would have passed it.
 *
 * This codebase marks in-progress states with a trailing ellipsis ("Looking…",
 * "Connecting…", "Sending to Lightweaver", "Verifying project…"). A busy label
 * is fine; a busy label that never goes away is the defect. So: give the screen
 * the connect budget to settle, then require that nothing is still announcing
 * work, and that at least one control can actually be pressed.
 */
async function expectNotStuck(page: Page, note: string) {
  const busyText = /(…|\.\.\.)\s*$/;
  const stillBusy = async () => {
    const candidates = await page.locator('button, [role="status"], [aria-busy="true"]').all();
    const busy: string[] = [];
    for (const candidate of candidates) {
      if (!(await candidate.isVisible())) continue;
      const text = ((await candidate.textContent()) || '').trim();
      if (!text || !busyText.test(text)) continue;
      // The ellipsis on this idle button promises a file chooser. Still fail
      // if the action is disabled, busy, or no longer has its file input.
      if (text === 'Open project file…' && await candidate.evaluate(node =>
        node.matches('button[data-testid="setup-import-project"]:enabled')
        && !node.closest('[aria-busy="true"], [aria-disabled="true"]')
        && Boolean(node.ownerDocument.querySelector('input[type=file][data-testid="setup-import-input"]:enabled')))) continue;
      busy.push(text.slice(0, 60));
    }
    return busy;
  };

  const deadline = Date.now() + CONNECT_BUDGET_MS;
  let lastBusy = await stillBusy();
  while (lastBusy.length && Date.now() < deadline) {
    await page.waitForTimeout(500);
    lastBusy = await stillBusy();
  }
  expect(lastBusy, `${note}: still announcing work after ${CONNECT_BUDGET_MS}ms — ${JSON.stringify(lastBusy)}`)
    .toEqual([]);

  const pressable = await page.locator('button:not([disabled])').all();
  const visiblePressable: string[] = [];
  for (const button of pressable) {
    if (await button.isVisible()) visiblePressable.push(((await button.textContent()) || '').trim().slice(0, 40));
  }
  expect(visiblePressable.length, `${note}: every control on this screen is disabled — the owner cannot do anything`)
    .toBeGreaterThan(0);
}

/** C — the CARD is playing what was tapped. */
async function expectTapPlays(page: Page, card: CardSimulator, patternId: string) {
  const tile = page.locator(`.pm-cards .pmcard[data-pattern-id="${patternId}"]`);
  await expect(tile, `no pattern tile for "${patternId}"`).toHaveCount(1, { timeout: 15000 });
  await tile.click();
  await card.waitForPlaying(patternId, 5000);
}

// ---------------------------------------------------------------------------
// Tier 1 — every card state, at every entry Adrian uses, on the direct
// transport. 36 cells per screen size.
// ---------------------------------------------------------------------------
const remembers = BROWSER_STATES.find(state => state.id === 'remembers-card')!;

// A paired card can return on a compatible build that is newer or older
// than the local record. Exercise the same journeys on both screen sizes.
// The exact card and the running configuration must still be verified.

async function expectUpdatedIdentity(page: Page, spec: CardStateSpec) {
  if (spec.id !== 'stale-firmware') return;
  // A green connection alone is insufficient. A second start will use
  // the persisted ID, version and build as a single expectation.
  await expect.poll(() => page.evaluate(() => JSON.parse(
    localStorage.getItem('lw_card_identity_v1') || 'null',
  ))).toMatchObject({
    id: MATRIX_CARD_ID, firmwareVersion: spec.firmwareVersion,
    buildId: spec.buildId, buildNumber: spec.buildNumber,
  });
}

for (const spec of CARD_STATES) {
  for (const entry of ENTRIES) {
    test(`[T1] ${spec.id} @ ${entry.id} — a card ${spec.describe} connects, unaided`, async ({ page }) => {
      const crashes: string[] = [];
      page.on('pageerror', error => crashes.push(String(error.message)));

      const card = await boot(page, spec, entry.hash, remembers);
      // A browser that already knows this card must need no click at all.
      const { clicks, panelOpenedItself } = await expectConnects(page, `${spec.id} @ ${entry.id}`);
      expect(clicks, 'a remembered card should reconnect on its own').toBe(0);
      await expectUnaided(page, `${spec.id} @ ${entry.id}`, panelOpenedItself);
      await expectNotStuck(page, `${spec.id} @ ${entry.id}`);
      await expectUpdatedIdentity(page, spec);

      expect(crashes, 'the screen crashed').toEqual([]);
      expect(card.unhandled, 'Studio called a card endpoint the simulator does not model').toEqual([]);
    });
  }
}

// ---------------------------------------------------------------------------
// Tier 1C — tapping a pattern reaches the card, for every state where the card
// has something to play. This is the assertion the whole suite exists for.
// ---------------------------------------------------------------------------
for (const spec of CARD_STATES) {
  if (!spec.patterns.length || !spec.projectId || spec.provisionalSetup) continue;
  // A card that is not command-ready is SUPPOSED to refuse. Asserting that it
  // plays would be asserting the firmware's safety gate away. What it owes the
  // owner instead — a message with something to press — is [T5].
  if (spec.commandReady === false) continue;
  test(`[T1C] ${spec.id} — tapping a pattern plays it on the card`, async ({ page }) => {
    const card = await boot(page, spec, '/#screen=pattern', remembers);
    await expectConnects(page, `${spec.id} @ patterns`);
    await expectUpdatedIdentity(page, spec);
    // Tap something the card is definitely NOT already playing, so a pass
    // cannot be an accident of the starting state.
    const target = MATRIX_PATTERNS.find(pattern => pattern.id !== spec.currentId) || MATRIX_PATTERNS[0];
    await expectTapPlays(page, card, target.id);
  });
}

// ---------------------------------------------------------------------------
// Tier 3 — what Studio remembers, crossed with what the card holds. The cell
// that matters most is open work + a card holding something else: adopting
// must never silently replace it.
// ---------------------------------------------------------------------------
const TIER3_CARD_STATES = ['installed-match', 'installed-different', 'provisional'];

for (const browser of BROWSER_STATES) {
  for (const stateId of TIER3_CARD_STATES) {
    const spec = cardState(stateId);
    test(`[T3] ${stateId} + ${browser.id} — connects with ${browser.describe}`, async ({ page }) => {
      const card = await boot(page, spec, '/', browser);
      const { clicks, panelOpenedItself } = await expectConnects(page, `${stateId} + ${browser.id}`);
      // Meeting the card for the first time costs one click. Knowing it costs none.
      expect(clicks).toBeLessThanOrEqual(browser.id === 'fresh' ? 1 : 0);
      await expectUnaided(page, `${stateId} + ${browser.id}`, panelOpenedItself);

      if (browser.id === 'other-project-open') {
        const open = await page.evaluate(() => {
          try { return JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.id || ''; }
          catch { return ''; }
        });
        expect(open, 'Studio replaced the owner’s open work without being asked').toBe('lwproj-open-work');
      }
      expect(card.unhandled).toEqual([]);
    });
  }
}

// ---------------------------------------------------------------------------
// Tier 2 — the https lane. Check Find on the same screen when Wi-Fi is
// allowed, reuse of an already-open bridge, and the explicit card-page
// fallback when the browser refuses direct local network access.
// ---------------------------------------------------------------------------
import { allowLocalNetwork, installHttpsStudio, installPracticeCardPopup, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';
import { testBaseURL } from './testPort.mjs';

async function serveHttpsCardPage(page: Page, card: CardSimulator) {
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await installHttpsStudio(page, testBaseURL);
  return installPracticeCardPopup(page, card, { hosts: [MATRIX_HOST] });
}

async function storedCardId(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || 'null')?.id || null);
}

for (const spec of CARD_STATES) {
  test(`[T2] ${spec.id} over the card page — a card ${spec.describe} connects, unaided`, async ({ page }) => {
    const crashes: string[] = [];
    page.on('pageerror', error => crashes.push(String(error.message)));

    const card = createCardSimulator(spec);
    const bridge = await serveHttpsCardPage(page, card);
    await remembers.seed(page);

    // A remembered bridge comes from a preceding card-page session. Create
    // that real named window before loading Studio, then require Studio to
    // reattach and verify it without a new popup or recovery click.
    const previousPage = `${STUDIO_ORIGIN}/matrix-prior-bridge-session`;
    await page.route(previousPage, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Prior card session</title>' }));
    await page.goto(previousPage, { waitUntil: 'domcontentloaded' });
    const [cardPage] = await Promise.all([
      page.waitForEvent('popup'),
      page.evaluate(host => { window.open(`http://${host}/#studioBridge=1`, 'lightweaver-card-bridge'); }, MATRIX_HOST),
    ]);
    await expect(cardPage).toHaveURL(url => url.hostname === MATRIX_HOST);

    const newPopups: Page[] = [];
    page.on('popup', tab => newPopups.push(tab));
    await page.goto(`${STUDIO_ORIGIN}/?cardBridge=1&cardHost=${MATRIX_HOST}&studioTakeover=0`, { waitUntil: 'domcontentloaded' });

    await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] }).toBe('connected-bridge');
    await expectUnaided(page, `${spec.id} over the bridge`, await connectionPanelOpen(page));
    await expectNotStuck(page, `${spec.id} over the bridge`);
    await expectUpdatedIdentity(page, spec);
    expect(newPopups, 'the remembered bridge should not require another popup').toHaveLength(0);
    expect(await storedCardId(page)).toBe(MATRIX_CARD_ID);
    expect(bridge.relays.map(relay => relay.type)).toEqual(expect.arrayContaining(['firmware-info', 'status']));
    expect(card.requests.filter(request => !['GET', 'OPTIONS'].includes(request.method))).toEqual([]);
    expect(card.unhandled).toEqual([]);
    expect(crashes, 'the screen crashed').toEqual([]);
  });
}

test('[T2] a remembered factory card resumes on one Find over allowed Wi-Fi without a popup', async ({ page }) => {
  const card = createCardSimulator(cardState('factory-blank'));
  await allowLocalNetwork(page);
  const bridge = await serveHttpsCardPage(page, card);
  await remembers.seed(page);
  const popups: Page[] = [];
  page.on('popup', tab => popups.push(tab));
  await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'domcontentloaded' });
  const find = page.getByTestId('setup-connect-card');
  await expect(find).toHaveAccessibleName(/Find my card|Reconnect this card/);
  expect(await storedCardId(page)).toBe(MATRIX_CARD_ID);
  expect(await linkState(page)).not.toMatch(CONNECTED);
  // The card has just rejoined Wi-Fi. One press must reach it directly.
  await card.install(page, [MATRIX_HOST]);
  await find.click();
  await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] }).toBe('connected-direct');
  await expect(page.getByRole('button', { name: 'Connect this card', exact: true })).toHaveCount(0);
  await expectUnaided(page, 'remembered card on Wi-Fi');
  expect(popups).toHaveLength(0);
  expect(bridge.navigations).toHaveLength(0);
  expect(await storedCardId(page)).toBe(MATRIX_CARD_ID);
  expect(card.requests.filter(request => !['GET', 'OPTIONS'].includes(request.method))).toEqual([]);
  expect(card.unhandled).toEqual([]);
});

test('[T2] a remembered factory card resumes on one explicit page open when the network is denied', async ({ page }) => {
  await allowLocalNetwork(page, 'denied');
  const card = createCardSimulator(cardState('factory-blank'));
  const bridge = await serveHttpsCardPage(page, card);
  await remembers.seed(page);
  const popups: Page[] = [];
  page.on('popup', tab => popups.push(tab));
  await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'domcontentloaded' });
  const find = page.getByTestId('setup-connect-card');
  await expect(find).toHaveAccessibleName(/Find my card|Reconnect this card/);
  expect(await storedCardId(page)).toBe(MATRIX_CARD_ID);
  expect(await linkState(page)).not.toMatch(CONNECTED);
  expect(popups, 'Studio opened a card page without permission').toHaveLength(0);

  await find.click();
  const open = page.getByTestId('setup-open-card-page');
  await expect(open).toBeVisible({ timeout: CONNECT_BUDGET_MS });
  expect(popups, 'Find must stay in Studio').toHaveLength(0);
  expect(bridge.navigations).toHaveLength(0);
  await open.click();
  await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] }).toBe('connected-bridge');
  await expect(page.getByRole('button', { name: 'Connect this card', exact: true })).toHaveCount(0);
  await expectUnaided(page, 'remembered card with a closed card page');
  expect(popups, 'one explicit press opens one card page').toHaveLength(1);
  expect(bridge.navigations.filter(navigation => navigation.served)).toHaveLength(1);
  expect(await storedCardId(page)).toBe(MATRIX_CARD_ID);
  expect(card.requests.filter(request => !['GET', 'OPTIONS'].includes(request.method))).toEqual([]);
  expect(card.unhandled).toEqual([]);
});

test('[T2] a fresh factory card on the card page waits for explicit pairing', async ({ page }) => {
  await allowLocalNetwork(page, 'denied');
  const popups: Page[] = [];
  page.on('popup', tab => popups.push(tab));
  const card = createCardSimulator(cardState('factory-blank'));
  const bridge = await serveHttpsCardPage(page, card);
  await page.goto(`${STUDIO_ORIGIN}/#screen=card&section=setup`, { waitUntil: 'domcontentloaded' });
  const connect = page.getByRole('button', { name: 'Set up this card', exact: true });
  await expect(connect).toBeVisible();
  await connect.click();
  const panel = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await panel.getByRole('button', { name: 'Find card already on Wi-Fi', exact: true }).click();
  const open = panel.getByTestId('connection-open-card-page');
  await expect(open).toBeVisible({ timeout: CONNECT_BUDGET_MS });
  expect(popups, 'Find must stay in Studio').toHaveLength(0);
  expect(bridge.navigations).toHaveLength(0);
  await open.click();
  const pair = panel.getByRole('button', { name: 'Connect this card', exact: true });
  await expect(pair).toBeVisible();
  expect(popups, 'one explicit press opens one card page').toHaveLength(1);
  await expect(panel.getByText(MATRIX_CARD_ID, { exact: true })).toBeVisible();
  expect(await storedCardId(page)).toBeNull();
  expect(await linkState(page)).not.toMatch(CONNECTED);
  expect(card.requests.filter(request => !['GET', 'OPTIONS'].includes(request.method))).toEqual([]);

  await pair.click();
  await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] }).toBe('connected-bridge');
  expect(await storedCardId(page)).toBe(MATRIX_CARD_ID);
  expect(bridge.navigations.filter(navigation => navigation.served)).toHaveLength(1);
  expect(card.requests.filter(request => !['GET', 'OPTIONS'].includes(request.method))).toEqual([]);
  expect(card.unhandled).toEqual([]);
});

// ---------------------------------------------------------------------------
// Tier 5 — a card that is answering but NOT well.
//
// This is the state behind every HTTP 423 the firmware returns, and it was not
// expressible in a fixture until now, so none of Studio's behaviour on refusal
// was tested. The specific fault: Patterns says "Recover and verify it before
// sending lights" and its button routes to Card Home, where the Checks &
// recovery section was hidden for exactly this card. The one stated remedy
// landed on a screen that did not show it.
// ---------------------------------------------------------------------------
test('[T5] a card that is not ready still offers the recovery it was sent for', async ({ page }) => {
  const spec = cardState('not-ready');
  const card = await boot(page, spec, '/#screen=card&section=overview', remembers);
  await expectConnects(page, 'not-ready @ overview');

  // The remedy Patterns names must exist on the screen Patterns sends you to.
  await expect(
    page.getByRole('button', { name: /Recover lights/i }),
    'a card that is answering but not ready must still offer Recover lights',
  ).toBeVisible({ timeout: 15000 });

  expect(card.unhandled).toEqual([]);
});

test('[T5] a refused pattern command does not leave the owner with nothing to press', async ({ page }) => {
  const card = await boot(page, cardState('blackout'), '/#screen=pattern', remembers);
  await expectConnects(page, 'refused control @ patterns');

  // The card accepts the read, then refuses the write — the commonest real
  // sequence, because readiness is polled far less often than taps happen.
  card.refuse('/api/control', { status: 423, times: 3 });

  const tile = page.locator('.pm-cards .pmcard[data-pattern-id="aurora"]');
  await expect(tile).toHaveCount(1, { timeout: 15000 });
  await tile.click();
  await page.waitForTimeout(3000);

  // Whatever Studio says, it must leave a way forward. A message with no
  // control is where the owner stops.
  const pressable = await page.locator('button:not([disabled])').all();
  const visible: string[] = [];
  for (const button of pressable) {
    if (await button.isVisible()) visible.push(((await button.textContent()) || '').trim().slice(0, 40));
  }
  expect(visible.length, 'a refused command left no enabled control on screen').toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------
// Tier 6 — Setup must be able to FINISH.
//
// Phase 4 ("Test and save to card") completes only when a `verification`
// object says the send, the exact readback and a visible confirmation all
// happened — and no production code supplies that object. Its only real exit
// is the "installed match" shortcut, so if that check misses by one field the
// install succeeds and the ladder still says phase 4. An owner doing the right
// thing repeatedly and never finishing is the shape of the last several weeks.
//
// This asserts the exit exists for a card and a project that genuinely agree.
// ---------------------------------------------------------------------------
test('[T6] a card holding exactly this project finishes Setup', async ({ page }) => {
  const spec = cardState('installed-match');
  const card = createCardSimulator(spec);
  await card.install(page);
  await seedKnownCard(page);
  await page.addInitScript((seed) => {
    if (window !== window.top) return;
    localStorage.setItem('lw_autosave_v3', JSON.stringify({
      id: seed.projectId,
      name: 'Matrix piece',
      layout: {
        starterPending: false,
        strips: [{ id: 'strip-1', pixels: seed.pixels, pin: seed.pin }],
        wiring: {
          verified: true,
          runs: [{ id: 'strip-1', type: 'strip', verified: true, physicalDirection: 'source-forward' }],
        },
      },
      portRoles: [{ port: 'out1', role: 'strip', pin: seed.pin, pixelCount: seed.pixels }],
      devices: {
        standaloneController: {
          led: { colorOrder: 'GRB', colorOrderConfirmed: true, confirmedColorOrder: 'GRB' },
        },
      },
    }));
    // The record an install writes: this card, this revision, this fingerprint.
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({
      generation: 1,
      editedRevision: 1,
      installedRevision: 1,
      dirty: false,
      installation: {
        cardId: seed.cardId,
        projectRevision: seed.projectRevision,
        projectFingerprint: seed.projectFingerprint,
        studioFingerprint: seed.projectFingerprint,
        verified: true,
      },
    }));
  }, {
    projectId: spec.projectId,
    projectRevision: spec.projectRevision,
    projectFingerprint: spec.projectFingerprint,
    pixels: spec.pixels,
    pin: spec.pin,
    cardId: MATRIX_CARD_ID,
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectConnects(page, 'finished setup');

  // The two things an owner reads to know they are done.
  await expect(
    page.getByTestId('setup-progress'),
    'a card holding exactly this project must be able to finish Setup',
  // Since 415368a9 a card holding exactly this project opens on its installed
  // home, whose status reads "Installed project": that IS setup finished.
  ).toHaveText(/Installed project/i, { timeout: 15000 });
  // The installed home's one next step is controlling the installed project
  // (415368a9); its Patterns door is not shown there.
  await expect(
    page.getByTestId('installed-control-open'),
    'finishing Setup must offer the way on to the installed project',
  ).toBeEnabled();
  // …exactly once. The ladder's last rung used to print the same button a
  // second time directly beneath the ready banner's copy.
  // At most once: the installed home shows none (its next step is the
  // installed controls), and the doubled button must never come back.
  expect(
    await page.getByRole('button', { name: 'Open Patterns', exact: true }).count(),
    'a finished Setup never offers Open Patterns twice',
  ).toBeLessThanOrEqual(1);
});

test('[T5] a tap that lands while the card is still starting resolves itself', async ({ page }) => {
  const card = await boot(page, cardState('blackout'), '/#screen=pattern', remembers);
  await expectConnects(page, 'booting card @ patterns');

  // Exactly what a real card does for a second or two after a boot or a config
  // write: it answers the reads, and refuses the write. Readiness is polled far
  // less often than an owner taps, so the tap goes out and gets 423.
  card.refuse('/api/control', { status: 423, times: 2 });

  const tile = page.locator('.pm-cards .pmcard[data-pattern-id="aurora"]');
  await expect(tile).toHaveCount(1, { timeout: 15000 });
  await tile.click();

  // No message, no button, no second tap: the moment passes and the pattern
  // plays. This is the whole point — an error about a moment must not become
  // a message to somebody who will still be reading it afterwards.
  await card.waitForPlaying('aurora', 8000);

  const alerts: string[] = [];
  for (const alert of await page.getByRole('alert').all()) {
    if (await alert.isVisible()) alerts.push(((await alert.textContent()) || '').trim().slice(0, 100));
  }
  expect(alerts, 'a transient refusal that resolved itself must not leave a message behind').toEqual([]);
});
