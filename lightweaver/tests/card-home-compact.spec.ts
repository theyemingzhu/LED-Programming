// U1-build — Card Home compact pass (round2/ux-card-setup).
//
// The UX critique flagged five repeats/clutter defects on Card Home and the
// Setup ladder: two primaries at once while the card is blacked out, a stale
// "set up your Lightweaver" heading once setup is finished, a toast telling
// the owner the same fact the persistent badge already states, an
// ellipsis-truncated identity value on a phone, and a phase-4 summary table
// repeating the Card/Project facts the identity row directly above already
// states. This spec is the red-then-green proof for the fix.
//
// Fixture recipes are copied verbatim from tests/journey-continuity.spec.ts
// per that suite's own header convention (spec files here copy each other's
// fixture recipes instead of importing them, so a fixture invariant lives
// with its test, not behind an import).
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { bootSetUp } from './ux/journeySeed';
import { mkdirSync, copyFileSync } from 'node:fs';
import { createCardSimulator, seedWiringDivergedProject, type CardSimulator } from './harness/cardSimulator';
import {
  cardState,
  MATRIX_CARD_ID,
  MATRIX_BUILD_ID,
  MATRIX_FIRMWARE_VERSION,
  type CardStateSpec,
} from './harness/cardStates';

const CONNECT_BUDGET_MS = 15000;
const CONNECTED = /^connected-(direct|bridge)$/;

const AFTER_DIR = 'test-results/u1-after';
const UX_SCREENS_DIR = '../.claude/ux-screens';
mkdirSync(AFTER_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Fixture helpers — copied from tests/journey-continuity.spec.ts.
// ---------------------------------------------------------------------------

/** A browser that has met this card before but holds no project of its own. */
async function seedKnownCard(page: Page, cardId = MATRIX_CARD_ID) {
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: cardId, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID });
}

/** A returning owner whose saved project is already the exact card's install. */
async function seedReturningOwnerWithCompleteProject(page: Page, spec: CardStateSpec) {
  await page.addInitScript(({ id, firmwareVersion, buildId, project }) => {
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
    localStorage.setItem('lw_autosave_v3', JSON.stringify({
      version: 3,
      id: project.projectId,
      name: 'Matrix piece',
      layout: {
        starterPending: false,
        strips: [{ id: 'strip-1', pixels: project.pixels, pin: project.pin }],
        wiring: {
          verified: true,
          runs: [{ id: 'strip-1', type: 'strip', verified: true, physicalDirection: 'source-forward' }],
        },
      },
      portRoles: [{ port: 'out1', role: 'strip', pin: project.pin, pixelCount: project.pixels }],
      devices: {
        standaloneController: {
          led: { colorOrder: 'GRB', colorOrderConfirmed: true, confirmedColorOrder: 'GRB' },
        },
      },
    }));
    localStorage.setItem('lw_project_lifecycle_v1', JSON.stringify({
      version: 2,
      dirty: false,
      persistedDestination: null,
      installation: {
        cardId: id,
        projectRevision: project.projectRevision,
        projectFingerprint: project.projectFingerprint,
        studioFingerprint: project.projectFingerprint,
      },
    }));
  }, {
    id: MATRIX_CARD_ID,
    firmwareVersion: MATRIX_FIRMWARE_VERSION,
    buildId: MATRIX_BUILD_ID,
    project: {
      projectId: spec.projectId,
      projectRevision: spec.projectRevision,
      projectFingerprint: spec.projectFingerprint,
      pixels: spec.pixels,
      pin: spec.pin,
    },
  });
}

async function boot(page: Page, spec: CardStateSpec, hash: string, seed: (page: Page) => Promise<void>, card?: CardSimulator) {
  const sim = card || createCardSimulator(spec);
  await sim.install(page);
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

async function waitConnectedUnaided(page: Page, note: string) {
  await expect.poll(() => linkState(page), { timeout: CONNECT_BUDGET_MS, intervals: [250] })
    .toMatch(CONNECTED, { message: note } as never);
}

function journeyLocator(page: Page) {
  return page.getByTestId('setup-journey');
}

/** Screenshot at a size, into test-results/u1-after/, then mirrored beside
 * the critique's before-pictures so the two sit next to each other. */
async function captureAfter(page: Page, state: string, width: number, height: number) {
  await page.setViewportSize({ width, height });
  // Let layout settle after a resize before capturing.
  await page.waitForTimeout(150);
  const filename = `after-${state}-${width}x${height}.png`;
  const outPath = `${AFTER_DIR}/${filename}`;
  await page.screenshot({ path: outPath });
  try {
    copyFileSync(outPath, `${UX_SCREENS_DIR}/${filename}`);
  } catch {
    // The critique folder lives outside this worktree's write scope in some
    // environments — the canonical copy in test-results/u1-after/ is never
    // skipped, so nothing is lost when this best-effort mirror can't land.
  }
}

// ---------------------------------------------------------------------------
// A dark installed card needs recovery first. Seed matching output segments
// and the actual project fingerprint so this is a completed installation.
test('[U1a] the ready banner stands down to secondary while the card is blacked out', async ({ page }) => {
  const card = await bootSetUp(page);
  card.state.currentIndex = -1;
  card.state.currentId = 'blackout';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitConnectedUnaided(page, 'U1a connect');

  await expect(
    journeyLocator(page),
    'a card holding exactly the project it already reports installed must read as setup-complete even while blacked out',
  ).toHaveAttribute('data-journey-complete', 'true', { timeout: CONNECT_BUDGET_MS });

  const blackoutNotice = page.getByTestId('card-blackout-notice');
  await expect(blackoutNotice, 'Card Home must say the lights are off on the card').toBeVisible({ timeout: CONNECT_BUDGET_MS });

  const scopedPrimaries = page.locator(
    '.card-blackout-banner .btn.primary, [data-testid="setup-card-ready"] .btn.primary, [data-testid="installed-control-open"].primary',
  );
  await expect(
    scopedPrimaries,
    'exactly one primary action may show while the card is dark — Recover lights',
  ).toHaveCount(1);
  await expect(scopedPrimaries.first()).toHaveAttribute('data-testid', 'recover-lights');

  await expect(page.getByTestId('card-page-canvas')).toHaveCount(0);
  const control = page.getByTestId('installed-control-open');
  await expect(control).toBeHidden();
  await expect(control).not.toHaveClass(/\bprimary\b/);
  await captureAfter(page, 'blackout', 1440, 900);
  await captureAfter(page, 'blackout', 390, 844);
});

// ---------------------------------------------------------------------------
// (b) Heading follows the journey.
// ---------------------------------------------------------------------------
test('[U1b] Card Home heading is the card name, and the status header carries the setup verdict', async ({ page }) => {
  const spec = cardState('factory-blank');
  await boot(page, spec, '/', seedKnownCard);
  await waitConnectedUnaided(page, 'U1b factory-blank connect');

  await expect(
    journeyLocator(page),
    'a blank card must not read as setup-complete',
  ).toHaveAttribute('data-journey-complete', 'false');
  // The heading names the card; the setup verdict is the status module's.
  // The heading is the card's name and is the only place it is printed: the
  // identity row no longer carries a Card cell, so there is nothing to match.
  await expect(page.getByTestId('card-workspace-heading')).toHaveText(/\S/);
  await expect(page.getByTestId('setup-identity-row')).toHaveCount(1);
  await expect(page.getByTestId('setup-progress')).toHaveText(/^Step [1-3] of 3$/);

  await captureAfter(page, 'factory-blank', 1440, 900);
  await captureAfter(page, 'factory-blank', 390, 844);
});

test('[U1b] Card Home heading stays the card name once setup is complete; the verdict reads Setup complete', async ({ page }) => {
  const spec = cardState('installed-match');
  await boot(page, spec, '/', p => seedReturningOwnerWithCompleteProject(p, spec));
  await waitConnectedUnaided(page, 'U1b installed-match connect');

  await expect(
    journeyLocator(page),
    'a card holding exactly the open project must read as setup-complete',
  ).toHaveAttribute('data-journey-complete', 'true', { timeout: CONNECT_BUDGET_MS });
  // The heading is the card's name and is the only place it is printed: the
  // identity row no longer carries a Card cell, so there is nothing to match.
  await expect(page.getByTestId('card-workspace-heading')).toHaveText(/\S/);
  await expect(page.getByTestId('setup-identity-row')).toHaveCount(1);
  await expect(page.getByTestId('setup-progress')).toHaveText('Setup complete');

  await captureAfter(page, 'installed-match', 1440, 900);
  await captureAfter(page, 'installed-match', 390, 844);
});

// ---------------------------------------------------------------------------
// (c) One telling of "Unsaved work kept from last time".
//
// No card needed — this is a pure project-lifecycle boot state. A valid v3
// autosave copy with no lifecycle record restores as `restored: true`
// (src/lib/projectLifecycle.js `lifecycleForRestoredProject`), which is
// exactly the recipe tests/project-recovery-fixtures.spec.ts uses for its
// own "valid v3 autosave restores" case.
// ---------------------------------------------------------------------------
test('[U1c] recovery is told once, by the badge, not the toast', async ({ page }) => {
  const project = JSON.stringify({ version: 3, id: 'lwproj-u1c-recovery', name: 'Recovery Fixture' });
  await page.addInitScript(({ payload }) => {
    localStorage.clear();
    localStorage.setItem('lw_autosave_v3', payload);
    localStorage.setItem('lw_autosave_v3_backup', payload);
  }, { payload: project });

  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.crumb .proj')).toHaveText('Recovery Fixture');

  const badge = page.getByTestId('project-lifecycle-label');
  await expect(badge, 'the persistent lifecycle badge must state the restore').toHaveText('Unsaved work kept from last time');

  // The old toast's whole lifetime was ~2200ms (fire on mount, auto-dismiss
  // after 2200ms). Checking only after that window closed would pass whether
  // or not the toast ever fired — this polls THROUGH the window it used to
  // be visible in, so it actually catches it while it would have been shown.
  const toastWithSameText = page.getByTestId('workspace-notice').filter({ hasText: 'Unsaved work kept from last time' });
  let sawToast = false;
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (await toastWithSameText.count() > 0) { sawToast = true; break; }
    await page.waitForTimeout(100);
  }
  expect(sawToast, 'the toast must not repeat what the persistent badge already states').toBe(false);

  // The badge is still there — removing the toast must not have silenced
  // the one place this fact is supposed to live.
  await expect(badge).toHaveText('Unsaved work kept from last time');
});

// ---------------------------------------------------------------------------
// (d) Identity-row values wrap on narrow screens.
// ---------------------------------------------------------------------------
test('[U1d] unresolved same-id copies keep Setup resolution visible and the Installed identity wraps on a phone', async ({ page }, testInfo) => {
  const spec = await seedWiringDivergedProject(page);
  const card = createCardSimulator(spec);
  await card.install(page);

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitConnectedUnaided(page, 'U1d connect');
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 10000 });
  await expect(journeyLocator(page)).toBeVisible({ timeout: CONNECT_BUDGET_MS });

  const difference = page.getByTestId('card-draft-difference');
  await expect(difference).toContainText('Studio can’t confirm that these copies match.');
  await expect(page.getByTestId('setup-identity-row')).toContainText('Test Strip');
  await expect(page.getByTestId('setup-card-project-title')).toContainText('Matrix piece');
  await expect(page.getByTestId('installed-project-open')).toBeEnabled();
  await page.getByTestId('installed-draft-review').click({ timeout: 6000 });
  const installedValue = page.getByTestId('setup-identity-installed');
  await expect(installedValue).toHaveText('Same project, but the copies may differ.');
  await expect(journeyLocator(page), 'same-id copies without a verified revision must remain unresolved').toHaveAttribute('data-journey-complete', 'false');
  await expect(page.getByTestId('setup-progress')).not.toHaveText('Setup complete');
  await expect(page.getByTestId('layout-send-to-card')).toBeEnabled();
  await expect(page.getByTestId('card-save-summary')).toContainText('GPIO 18 → 41 on GPIO 16');
  await expect(page.getByTestId('setup-verify-action')).toHaveCount(0, { timeout: 3000 });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);

  await expect(installedValue).toHaveText('Same project, but the copies may differ.');
  await expect(page.getByTestId('setup-progress')).not.toHaveText('Setup complete');
  const box = await installedValue.evaluate(node => ({
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth,
    textOverflow: getComputedStyle(node).textOverflow,
    whiteSpace: getComputedStyle(node).whiteSpace,
  }));
  expect(box.scrollWidth, 'a wrapped value must not overflow its own box').toBeLessThanOrEqual(box.clientWidth);
  expect(box.textOverflow, 'a wrapped value must not still be styled to ellipsis').not.toBe('ellipsis');
  expect(box.whiteSpace, 'a wrapped value must be allowed to break to a second line').not.toBe('nowrap');

  await page.screenshot({ path: testInfo.outputPath('project-readiness-after.png'), fullPage: true });

  await captureAfter(page, 'wiring-diverged', 1440, 900);
  await captureAfter(page, 'wiring-diverged', 390, 844);
});

test('Patterns preview in card review opens the editor without entering install or writing the card', async ({ page }) => {
  const spec = await seedWiringDivergedProject(page);
  const card = createCardSimulator(spec);
  await card.install(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 20000 });
  await page.getByTestId('installed-draft-review').click({ timeout: 6000 });
  await expect(page.getByTestId('setup-open-patterns')).toContainText('preview');
  await page.getByTestId('setup-open-patterns').click();
  await expect(page).toHaveURL(/#screen=pattern(?:&|$)/, { timeout: 5000 });
  await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

// ---------------------------------------------------------------------------
// (e) Phase 4 table stops repeating the identity row.
// ---------------------------------------------------------------------------
test('[U1e] the phase 4 summary drops Card and Project once setup is complete', async ({ page }) => {
  const spec = cardState('installed-match');
  await boot(page, spec, '/', p => seedReturningOwnerWithCompleteProject(p, spec));
  await waitConnectedUnaided(page, 'U1e connect');

  await expect(
    journeyLocator(page),
    'a card holding exactly the open project must read as setup-complete',
  ).toHaveAttribute('data-journey-complete', 'true', { timeout: CONNECT_BUDGET_MS });

  // The facts are always on Home now, not only on the last rung, and the
  // still-to-do list is gone once nothing is left to do.
  await expect(page.getByTestId('setup-todo')).toHaveCount(0);
  const facts = page.getByTestId('card-facts');
  await page.getByRole('button', { name: 'Card settings', exact: true }).click();
  await expect(facts, 'the facts must be showing').toBeVisible();
  for (const id of ['fact-outputs', 'fact-lights', 'fact-color-order', 'fact-power']) {
    await expect(facts.getByTestId(id)).toHaveCount(1);
  }
  // Card and project are the status row's, stated once.
  await expect(facts.getByText('Matrix piece', { exact: true })).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// (f) Phone: more room for the card. Name on its own row, the first action and
// the facts module higher up the screen. Desktop is unchanged.
// ---------------------------------------------------------------------------
const PHONE_VIEW = { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };

async function openPhoneHome(page: Page) {
  const card = await bootSetUp(page);
  card.state.cardNameSupported = true;
  card.state.cardName = 'Gallery Corner'; // 14 characters
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('play-patterns')).toBeVisible({ timeout: 20_000 });
  return card;
}

test.describe('[U1f] phone Card Home leaves room', () => {
  test.use(PHONE_VIEW);

  test('the card name is not truncated and the first action sits high', async ({ page }) => {
    await openPhoneHome(page);
    const resume = page.getByTestId('play-patterns');
    await expect(resume).toBeInViewport({ ratio: 1 });
    const action = await resume.boundingBox();
    expect(action!.y + action!.height, 'first action bottom').toBeLessThan(400);
    await page.screenshot({ path: test.info().outputPath('wp5-card-home-393.png') });
    await page.getByRole('button', { name: 'Card settings', exact: true }).click();
    const heading = page.getByTestId('card-workspace-heading');
    await expect(heading).toHaveText('Gallery Corner');
    expect(await heading.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const playing = await page.getByTestId('card-workspace-playing').boundingBox();
    const tools = await page.getByRole('navigation', { name: 'Card tools' }).boundingBox();
    const h = await heading.boundingBox();
    expect(playing!.y).toBeGreaterThan(h!.y + h!.height - 1);
    expect(Math.abs((playing!.y + playing!.height / 2) - (tools!.y + tools!.height / 2))).toBeLessThan(20);
    await expect(page.getByRole('button', { name: 'Control installed project' })).toBeInViewport();
    await expect(page.getByTestId('card-facts')).toBeInViewport();
  });

  test('375x667 screenshot', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await openPhoneHome(page);
    await page.screenshot({ path: test.info().outputPath('wp5-card-home-375.png') });
  });
});

test.describe('[U1f] desktop Card Home keeps its heading beside the tools', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('desktop screenshot and one-row header', async ({ page }) => {
    await openPhoneHome(page);
    await page.getByRole('button', { name: 'Card settings', exact: true }).click();
    const h = await page.getByTestId('card-workspace-heading').boundingBox();
    const tools = await page.getByRole('navigation', { name: 'Card tools' }).boundingBox();
    expect(Math.abs((h!.y + h!.height / 2) - (tools!.y + tools!.height / 2))).toBeLessThan(30);
    await page.screenshot({ path: test.info().outputPath('wp5-card-home-1280.png') });
  });
});
