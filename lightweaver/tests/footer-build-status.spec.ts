import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const release = JSON.parse(await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'));
const studioRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const studioBuild = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim());

function currentStudioMarker() {
  return {
    schemaVersion: 1,
    sourceRevision: studioRevision,
    buildId: studioRevision.slice(0, 12),
    buildNumber: studioBuild,
  };
}

function studioBuildGraph(marker) {
  const markerText = `${JSON.stringify(marker)}\n`;
  return {
    schemaVersion: 1,
    files: [
      { path: 'assets/footer-ready.js', bytes: 1, sha256: '1'.repeat(64) },
      { path: 'index.html', bytes: 1, sha256: '2'.repeat(64) },
      { path: 'studio-release.json', bytes: Buffer.byteLength(markerText), sha256: createHash('sha256').update(markerText).digest('hex') },
    ],
  };
}

async function openStudio(page, card = null, { marker = currentStudioMarker(), releaseUnknown = false } = {}) {
  // The first-run guide is the one thing asking on a new computer, so the card
  // summary waits behind its chip dot (c43d3733). These tests are about the
  // summary, not the guide: model a computer that has already seen it.
  await page.addInitScript(() => localStorage.setItem('lw_first_run_guide_v1', 'done'));
  if (card) {
    await page.addInitScript(({ buildNumber, buildId }) => {
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({
        version: 1,
        id: 'lw-aabbccddeeff',
        name: 'Gallery card',
        firmwareVersion: '1.0.0',
        buildNumber,
        buildId,
      }));
    }, card);
  }
  await page.route('**/studio-release.json', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'cache-control': 'no-store' },
    body: `${JSON.stringify(marker)}\n`,
  }));
  await page.route('**/studio-build-graph.json', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'cache-control': 'no-store' },
    body: `${JSON.stringify(studioBuildGraph(marker))}\n`,
  }));
  await page.route('**/assets/footer-ready.js', route => route.fulfill({ status: 200, body: 'x' }));
  if (releaseUnknown) {
    await page.route('**/firmware/release-manifest.sig', route => route.fulfill({ status: 200, body: 'invalid' }));
  }
  // Filled in once the Studio has an autosaved project: a real card names the
  // project it holds, and the footer only shows the card's name when Studio and
  // card agree about it. Without this the fixture models a healthy card holding
  // an unnamed project, which no firmware reports, and the footer correctly
  // renders that contradiction as "Needs attention".
  let projectEvidence: Record<string, unknown> = {};
  const cardStatus = () => ({
    app: 'Lightweaver',
    provisioningContractVersion: 1,
    cardId: 'lw-aabbccddeeff',
    cardName: 'Gallery card',
    firmwareVersion: '1.0.0',
    buildNumber: card.buildNumber,
    buildId: card.buildId,
    bootId: 'footer-test-boot',
    runtimePhase: 'ready',
    knownGoodProject: true,
    commandReady: true,
    playbackReady: true,
    outputReady: true,
    ...projectEvidence,
  });
  const cardRoute = route => card
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cardStatus()) })
    : route.abort();
  await page.route('http://lightweaver.local/**', cardRoute);
  await page.route('http://192.168.4.1/**', cardRoute);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  if (!card) return;

  await expect.poll(() => page.evaluate(() => localStorage.getItem('lw_autosave_v3'))).not.toBeNull();
  projectEvidence = await page.evaluate(async () => {
    const { cardProjectFingerprint } = await import('/src/lib/cardProjectResolver.js');
    const project = JSON.parse(localStorage.getItem('lw_autosave_v3') || 'null');
    return { projectId: project.id, projectRevision: 0, projectFingerprint: cardProjectFingerprint(project) };
  });
  await page.evaluate(async readiness => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const link = getSharedCardLink();
    const event = {
      type: 'card-verified',
      via: 'direct',
      host: 'lightweaver.local',
      card: {
        id: readiness.cardId,
        name: readiness.cardName,
        firmwareVersion: readiness.firmwareVersion,
        buildId: readiness.buildId,
        buildNumber: readiness.buildNumber,
      },
      readiness,
    };
    // Two matching envelopes: the link requires a stable revalidation before it
    // treats a card as trusted.
    link.dispatch(event);
    link.dispatch(event);
  }, cardStatus());
}

test('footer reduces telemetry to card, firmware, Studio and Test strip controls', async ({ page }) => {
  await openStudio(page, { buildNumber: release.buildNumber - 1, buildId: 'a'.repeat(40) });

  const footer = page.locator('.status-bar');
  await expect(page.getByTestId('card-link-status')).toContainText('Connected');
  await expect(page.getByTestId('card-link-status')).not.toContainText('Gallery card');
  await expect(page.getByTestId('footer-firmware-status')).toHaveText('Update ready');
  await expect(page.getByTestId('footer-firmware-status')).toHaveAccessibleName(new RegExp(`Card firmware ${release.buildNumber - 1} → ${release.buildNumber}`));
  await expect(page.getByTestId('studio-freshness')).toContainText(`Studio ${studioBuild}`);
  await expect(footer).not.toContainText('GPIO');
  await expect(footer).not.toContainText('pixels');
  await expect(footer).not.toContainText('firmware 1.0.0');
  await expect(footer).not.toContainText('density');
  // On Layout the drawing's own readout stands here once; the card's part repeats no count.
  await expect(footer.locator('[data-canvas-status]').getByTestId('canvas-status-chip')).toContainText('LEDs ·');
  await expect(footer.getByText(/LEDs ·/)).toHaveCount(1);
  await expect(footer).not.toContainText('fps');

  await expect(page.getByLabel('Test strip LED count')).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview on a short strip' }).click();
  await expect(page.getByLabel('Test strip LED count')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop previewing on a short strip' })).toHaveText('Previewing 30 LEDs');
  await expect(page.getByTestId('test-strip-control')).not.toContainText('your design is unchanged');
});

// It previews a design on a short bench strip, so it belongs only where a
// preview is on screen. On the Card and setup screens it changed nothing
// anyone could see, under a name that sounds like it tests the real strip.
test('the short-strip preview control is absent from the card screen', async ({ page }) => {
  await openStudio(page, { buildNumber: release.buildNumber, buildId: release.buildId });
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('test-strip-control')).toHaveCount(0);
  // The status the footer is FOR is still there.
  await expect(page.getByTestId('studio-freshness')).toBeVisible();
});

test('desktop footer is one row in Card, Studio, Test strip order, with a card\'s update on its own tab', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudio(page, { buildNumber: release.buildNumber - 1, buildId: 'a'.repeat(40) });
  await expect(page.locator('.ct-tab[data-card]').getByTestId('footer-firmware-status')).toHaveText('Update ready');

  const layout = await page.locator('.status-bar').evaluate(node => {
    const selectors = ['.sb-card', '[data-testid="footer-firmware-status"]', '[data-testid="studio-freshness"]', '[data-testid="test-strip-control"]'];
    const boxes = selectors.map(selector => node.querySelector(selector)?.getBoundingClientRect());
    return {
      order: [...node.children].map(child => child.matches('.sb-card') ? 'card' : child.getAttribute('data-testid')).filter(Boolean),
      centers: boxes.map(box => Math.round(box.top + (box.height / 2))),
      lefts: boxes.map(box => box.left),
      tabWidth: node.querySelector('.ct-tab').getBoundingClientRect().width,
      testRight: boxes[3].right,
      footerWidth: node.getBoundingClientRect().width,
      footerRight: node.getBoundingClientRect().right,
    };
  });
  // Relative order of the controls this test is about. The footer also
  // carries the offline-update control, which renders only in some states, so
  // an exact-equality assertion here fails on an unrelated footer addition
  // rather than on the ordering it is meant to protect.
  const subjects = ['card', 'studio-freshness', 'test-strip-control'];
  expect(layout.order.filter(id => subjects.includes(id))).toEqual(subjects);
  expect(new Set(layout.centers).size).toBe(1);
  expect(layout.lefts).toEqual([...layout.lefts].sort((a, b) => a - b));
  expect(layout.tabWidth).toBeLessThan(300);
  expect(layout.footerRight - layout.testRight).toBeLessThanOrEqual(16);
});

test('outdated firmware opens the canonical install route without starting hardware work', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__hardwareOperations = 0;
    window.addEventListener('lw-hardware-operation-active', () => {
      (window as any).__hardwareOperations += 1;
    });
  });
  await openStudio(page, { buildNumber: release.buildNumber - 1, buildId: 'a'.repeat(40) });

  const firmware = page.getByTestId('footer-firmware-status');
  await expect(firmware).toHaveText('Update ready');
  await expect(firmware).toHaveRole('button');
  await firmware.click();

  await expect(page).toHaveURL(/#screen=card&section=install$/);
  expect(await page.evaluate(() => (window as any).__hardwareOperations)).toBe(0);
});

test('phone footer keeps the card and Studio visible without overflow, and says the firmware to a screen reader', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStudio(page, { buildNumber: release.buildNumber, buildId: release.buildId });

  await expect(page.getByTestId('footer-firmware-status')).toHaveText(`Card firmware ${release.buildNumber} ✓`);
  await expect(page.getByTestId('card-link-status')).toBeVisible();
  await expect(page.getByTestId('studio-freshness')).toBeVisible();
  const dimensions = await page.locator('.status-bar').evaluate(node => ({
    clientWidth: node.clientWidth,
    scrollWidth: node.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
});

for (const connected of [false, true]) test(`narrow phones show the full build numbers and copy control ${connected ? 'when an update is ready' : 'before connecting'}`, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openStudio(page, connected ? { buildNumber: release.buildNumber - 1, buildId: 'a'.repeat(40) } : null);
  const firmware = page.getByTestId('footer-firmware-status');
  await expect(firmware).toHaveText(connected
    ? 'Update ready'
    : `Card firmware unknown · latest ${release.buildNumber}`);
  await expect(page.getByTestId('studio-freshness')).toContainText(`Studio ${studioBuild}`);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 740 });
    for (const id of ['card-link-status', 'studio-freshness', 'copy-versions']) {
      const field = page.getByTestId(id);
      await expect(field).toBeInViewport({ ratio: 1 });
      const clipped = await field.evaluate(el => el.scrollWidth - el.clientWidth);
      expect(clipped, `${id} clipped at ${width}px`).toBeLessThanOrEqual(1);
    }
    const copy = page.getByTestId('copy-versions');
    expect(await copy.evaluate(el => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
    })).toBe(true);
    if (connected) await expect(firmware).toHaveAccessibleName(new RegExp(`Card firmware .*${release.buildNumber}`));
  }
});

test('footer exposes a legacy card as an actionable update', async ({ page }) => {
  await openStudio(page, { buildNumber: 0, buildId: 'a'.repeat(40) });
  await expect(page.getByTestId('footer-firmware-status')).toHaveAccessibleName(new RegExp(`Update ready.*Card firmware legacy → ${release.buildNumber}`));
});

test('footer exposes a newer development card without offering an update', async ({ page }) => {
  await openStudio(page, { buildNumber: release.buildNumber + 6, buildId: 'd'.repeat(40) });
  const status = page.getByTestId('footer-firmware-status');
  await expect(status).toHaveText(`Card firmware ${release.buildNumber + 6} · latest ${release.buildNumber}`);
  await expect(status).not.toHaveRole('button');
});

test('footer fails closed when the signed release cannot be verified', async ({ page }) => {
  await openStudio(page, { buildNumber: release.buildNumber, buildId: release.buildId }, { releaseUnknown: true });
  await expect(page.getByTestId('footer-firmware-status')).toHaveText(`Card firmware ${release.buildNumber} · latest unknown`);
  await expect(page.getByTestId('footer-firmware-status')).toHaveAttribute('data-state', 'release-unknown');
});

test('disconnected footer distinguishes the unknown card build from the latest signed release', async ({ page }) => {
  await openStudio(page);
  await expect(page.getByTestId('footer-firmware-status')).toHaveText(`Card firmware unknown · latest ${release.buildNumber}`);
});

test('update-ready Studio keeps showing the build actually open', async ({ page }) => {
  const marker = currentStudioMarker();
  await page.addInitScript(() => {
    sessionStorage.clear();
    (window as any).__LW_STUDIO_RELOAD_FOR_TEST__ = () => {};
  });
  await openStudio(page, null, { marker });
  const studio = page.getByTestId('studio-freshness');
  await expect(studio).toHaveClass(/is-current/);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lw-hardware-operation-active', { detail: { active: true } })));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  marker.sourceRevision = 'b'.repeat(40);
  marker.buildId = marker.sourceRevision.slice(0, 12);
  marker.buildNumber = studioBuild + 1;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  // The open build stays first; the arrow names the one waiting to load.
  await expect(studio).toHaveText(`Studio ${studioBuild} → ${studioBuild + 1}`);
  await expect(studio).toHaveAttribute('aria-label', new RegExp(`Build ${studioBuild + 1}.*revision ${'b'.repeat(12)}`));
  await expect(studio).toHaveAttribute('tabindex', '0');
});

for (const edit of ['committed draft', 'open rename'] as const) {
  test(`an offline update waits for a changed ${edit} during activation`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: edit === 'open rename' ? 320 : 390, height: 844 });
    const studioOrigin = new URL(baseURL!).origin;
    await context.route(url => url.origin !== studioOrigin, route => route.abort('blockedbyclient'));
    await page.route(`${studioOrigin}/studio-release.json`, route => route.fulfill({ status: 503 }));
    await page.addInitScript(origin => {
      if (window !== window.top || location.origin !== origin) return;
      localStorage.setItem('lw_first_run_guide_v1', 'done');
      const activated = sessionStorage.getItem('synthetic-offline-update-activated') === 'yes';
      const active = {};
      const waiting = {
        postMessage(message: { type: string }) {
          if (message.type === 'SKIP_WAITING') sessionStorage.setItem('synthetic-offline-update-requested', 'yes');
        },
      };
      const registration = Object.assign(new EventTarget(), { active, waiting: activated ? null : waiting });
      const serviceWorker = Object.assign(new EventTarget(), {
        controller: active, register: async () => registration, ready: Promise.resolve(registration),
      });
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
      (window as any).__finishSyntheticOfflineUpdate = () => {
        sessionStorage.setItem('synthetic-offline-update-activated', 'yes');
        registration.waiting = null;
        registration.active = waiting;
        serviceWorker.controller = waiting;
        serviceWorker.dispatchEvent(new Event('controllerchange'));
      };
    }, studioOrigin);

    try {
      await page.goto(`${studioOrigin}/#screen=layout`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('topbar-brand')).toBeVisible({ timeout: 45_000 });
      const status = page.getByTestId('offline-update-status');
      await expect(status).toHaveText('Reload for the newest Studio');
      await status.click();
      await expect(status).toHaveText('Applying update…');
      const originalLoad = await page.evaluate(() => performance.timeOrigin);

      const projectName = page.getByTestId('project-name-edit');
      await projectName.click();
      const input = page.getByLabel('Project name', { exact: true });
      await input.fill('Draft edited during update activation');
      if (edit === 'committed draft') {
        await input.press('Enter');
        await expect(projectName).toHaveText('Draft edited during update activation');
        await expect(page.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
      }
      await page.evaluate(() => (window as any).__finishSyntheticOfflineUpdate());
      await expect(status).toHaveText('Save, then update');
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(originalLoad);
      if (edit === 'open rename') {
        await expect(input).toHaveValue('Draft edited during update activation');
        await expect(input).toBeFocused();
        await input.press('Enter');
        await expect(projectName).toHaveText('Draft edited during update activation');
      }

      await expect(page.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await context.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

test('an older connected card gets a one-button update in the card summary that Later dismisses for this release', async ({ page }) => {
  await openStudio(page, { buildNumber: release.buildNumber - 1, buildId: 'a'.repeat(40) });
  // Layout keeps its panel clear: the footer chip and its dot are the only notice there.
  await expect(page.getByTestId('footer-firmware-status')).toHaveAttribute('data-state', 'update-available');
  await expect(page.getByTestId('card-summary')).toHaveCount(0);
  await expect(page.getByTestId('card-project-chip')).toHaveAttribute('data-needs-you', 'true');
  await page.evaluate(() => { window.location.hash = '#screen=card'; });
  await expect(page.getByTestId('play-patterns')).toBeVisible();
  await expect(page.getByTestId('card-summary')).toHaveCount(0);
  await page.getByTestId('card-project-chip').click();
  const summary = page.getByTestId('card-summary');
  await expect(summary).toBeVisible();
  await expect(page.getByTestId('card-summary-firmware-verdict')).toHaveText(`Update ready: build ${release.buildNumber}`);
  await expect(summary).toContainText(`build ${release.buildNumber - 1}`);
  await page.getByTestId('card-summary-later').click();
  await expect(summary).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('footer-firmware-status')).toBeAttached();
  await expect(page.getByTestId('card-summary')).toHaveCount(0);
});

test('the card summary Update button opens the update screen and offers no second prompt there', async ({ page }) => {
  await openStudio(page, { buildNumber: release.buildNumber - 1, buildId: 'a'.repeat(40) });
  await page.evaluate(() => { window.location.hash = '#screen=card'; });
  await expect(page.getByTestId('play-patterns')).toBeVisible();
  await expect(page.getByTestId('card-summary')).toHaveCount(0);
  await page.getByTestId('card-project-chip').click();
  await page.getByTestId('card-summary-update').click();
  await expect(page).toHaveURL(/#screen=card&section=install&intent=update-card$/);
  await expect(page.getByTestId('card-summary')).toHaveCount(0);
});

// A tester reporting a bug pastes one line that says which Studio, which card,
// which firmware, and whether the card was live. No hunting through hover text.
test('the copy button puts Studio, card, firmware and connection on the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openStudio(page, { buildNumber: release.buildNumber, buildId: release.buildId });
  await expect(page.getByTestId('footer-firmware-status')).toHaveText(`Card firmware ${release.buildNumber} ✓`);
  await page.getByTestId('copy-versions').click();
  await expect(page.getByTestId('copy-versions')).toHaveAttribute('aria-label', 'Copied versions');
  const line = await page.evaluate(() => navigator.clipboard.readText());
  expect(line).toContain(`Studio build ${studioBuild}`);
  expect(line).toMatch(/card \S+ live \(Connected/);
  expect(line).toContain(`firmware ${release.buildNumber} ✓`);
});
