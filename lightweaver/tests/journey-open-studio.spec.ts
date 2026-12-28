// F24 — Edit in Studio returns through the actual cross-origin practice popup.
// No injected authorization. The card must prove the project Studio has open.
import { test, expect, type Page } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { cardProjectFingerprint } from '../src/lib/cardProjectResolver.js';
import { createCardSimulator } from './harness/cardSimulator';
import {
  cardState, MATRIX_CARD_ID, MATRIX_BUILD_ID, MATRIX_FIRMWARE_VERSION, MATRIX_HOST,
} from './harness/cardStates';
import { installHttpsStudio, installPracticeCardPopup, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { isPrivateHost, isLoopbackHost } from './harness/networkGuard';
import { testBaseURL } from './testPort.mjs';
import { blockMainFrameServiceWorkers } from './harness/mainFrameServiceWorkerBlock';

test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ page }) => { await blockMainFrameServiceWorkers(page); });

const CONNECT_BUDGET_MS = 15000;

async function openBridge(page: Page, matching = true) {
  const project = createDefaultProject();
  project.id = 'lwproj-open-studio-piece';
  project.name = 'Open Studio piece';
  project.layout.starterPending = false;
  const fingerprint = cardProjectFingerprint(project);
  expect(fingerprint).toMatch(/^[a-f0-9]{16,64}$/);
  const card = createCardSimulator({
    ...cardState('installed-match'), projectId: project.id, projectName: project.name,
    projectFingerprint: matching ? fingerprint : (fingerprint[0] === 'a' ? 'b' : 'a') + fingerprint.slice(1),
  });
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await installHttpsStudio(page, testBaseURL);
  await installPracticeCardPopup(page, card, { hosts: [MATRIX_HOST] });

  // Reattach to the same named window as the remembered bridge in [T2].
  const prior = `${STUDIO_ORIGIN}/prior-bridge-session`;
  await page.route(prior, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Prior card session</title>' }));
  await page.goto(prior);
  await page.evaluate(({ project, identity, host }) => {
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    localStorage.setItem('lw_autosave_v3_backup', JSON.stringify(project));
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', host);
    localStorage.setItem('lw_chip_card_host', host);
  }, { project, host: MATRIX_HOST, identity: {
    version: 1, id: MATRIX_CARD_ID, firmwareVersion: MATRIX_FIRMWARE_VERSION, buildId: MATRIX_BUILD_ID,
  } });
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(host => { window.open(`http://${host}/#studioBridge=1`, 'lightweaver-card-bridge'); }, MATRIX_HOST),
  ]);
  await expect(popup).toHaveURL(url => url.hostname === MATRIX_HOST);
  await page.goto(`${STUDIO_ORIGIN}/?cardBridge=1&cardHost=${MATRIX_HOST}&studioTakeover=0#screen=card&section=overview`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const { state, card, readiness } = getSharedCardLink().getState();
    return [state, card?.id, readiness?.projectId, readiness?.projectFingerprint];
  }), { timeout: CONNECT_BUDGET_MS }).toEqual(['connected-bridge', MATRIX_CARD_ID, project.id, card.state.projectFingerprint]);
  return { popup, card, fingerprint };
}

// The firmware's lwOpenStudio posts this shape. Do not navigate the Studio tab,
// seed an edit grant or fake the event source.
async function returnFire(popup: Page) {
  await popup.evaluate(studio => {
    window.opener.postMessage({
      app: 'LightweaverCardBridge', type: 'open-studio', version: 7, editPattern: 'fire', editLook: '',
      href: `${studio}/?cardBridge=1&cardHost=${location.hostname}&editPattern=fire#screen=card&section=overview`,
    }, studio);
  }, STUDIO_ORIGIN);
}

test('[J24-open-studio] a verified open-studio bridge message applies the intent on Patterns without reloading the tab', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', error => crashes.push(error.message));
  const { popup, card } = await openBridge(page);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const fire = page.getByTestId('pattern-tile-fire');
  await expect(fire).toHaveAttribute('aria-pressed', 'false', { timeout: CONNECT_BUDGET_MS });
  await expect(page.locator('.pm-cards .pmcard[aria-pressed="true"]')).toBeVisible();
  await page.evaluate(() => {
    const focus = window.focus.bind(window);
    const marker = window as unknown as { __lwFocusCalls: number };
    marker.__lwFocusCalls = 0;
    window.focus = () => { marker.__lwFocusCalls++; focus(); };
  });
  await returnFire(popup);

  await expect(fire).toHaveAttribute('aria-pressed', 'true', { timeout: CONNECT_BUDGET_MS });
  await expect(page.getByTestId('pattern-preview-meta')).toContainText('Fire');
  await expect(page).toHaveURL(url => url.hash.startsWith('#screen=pattern') && !url.searchParams.has('editPattern'));
  // A reload would also lose this in-memory focus probe.
  expect(await page.evaluate(() => (window as unknown as { __lwFocusCalls?: number }).__lwFocusCalls)).toBeGreaterThan(0);
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
  expect(crashes).toEqual([]);
});

test('[J24-open-studio-mismatch] the tracked popup cannot change a different copy of the same project', async ({ page }) => {
  const { popup, card, fingerprint } = await openBridge(page, false);
  await returnFire(popup);
  await expect(page.getByTestId('pattern-gate-notice')).toContainText('That tap was not sent to the card.');
  await expect(page.getByTestId('pattern-tile-fire')).toHaveAttribute('aria-pressed', 'false');
  await expect(page).toHaveURL(url => url.hash.startsWith('#screen=pattern') && !url.searchParams.has('editPattern'));
  card.state.projectFingerprint = fingerprint;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return getSharedCardLink().getState().readiness?.projectFingerprint;
  }), { timeout: CONNECT_BUDGET_MS }).toBe(fingerprint);
  await expect(page.getByTestId('pattern-tile-fire')).toHaveAttribute('aria-pressed', 'false');
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
});

test('[J24-open-studio-ignored] an open-studio message from a window other than the tracked bridge is ignored', async ({ page }) => {
  const { card } = await openBridge(page);
  const [other] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(host => { window.open(`http://${host}/`, '_blank'); }, MATRIX_HOST),
  ]);
  await expect(other).toHaveURL(url => url.hostname === MATRIX_HOST);
  const before = page.url();
  await page.evaluate(() => {
    window.addEventListener('message', event => {
      if (event.data?.type === 'open-studio') (window as unknown as { __lwReturnSeen: boolean }).__lwReturnSeen = true;
    });
  });
  await returnFire(other);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lwReturnSeen?: boolean }).__lwReturnSeen)).toBe(true);
  expect(page.url()).toBe(before);
  expect(new URL(page.url()).searchParams.has('editPattern')).toBe(false);
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
});
