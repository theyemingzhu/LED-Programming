import { test, expect } from '@playwright/test';
import { openCardFromBar } from './harness/cardTab';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { cardState } from './harness/cardStates';
import { seedKnownCard, waitForCardProject } from './harness/falseFailureWatch';
import { createPracticeCard } from './harness/practiceTiming';
import { openStudioPlace } from './harness/rooms';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';

// Connect is one action: you either reach the card or you don't. The LED
// triage ("look at the lights and choose what you see") was a second connect
// surface stacked on "Connect this card". This spec pins the collapsed path
// and the pull-vs-overwrite choice when Studio and the card disagree.

test.beforeEach(async ({ page }) => {
  await page.route('http://lightweaver.local/**', route => route.abort());
  await page.route('http://192.168.4.1/**', route => route.abort());
});

function readyStatus(cardId: string, overrides = {}) {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId, firmwareVersion: '1.4.0', buildId: 'a'.repeat(40),
    bootId: 'boot-connect-simple', runtimePhase: 'ready', knownGoodProject: true,
    commandReady: true, outputReady: true, playbackReady: true,
    ...overrides,
  };
}

test('first-run card setup leads with USB inspection and keeps Wi-Fi paths secondary', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Set up this card' })).toBeVisible();
  await expect(dialog).toContainText('Plug the card into this computer by USB');
  await expect(dialog).toContainText('plug the data cable into COM only');
  await expect(dialog).toContainText('Studio will inspect it');
  await expect(dialog.getByRole('button', { name: 'Inspect card over USB' })).toHaveClass(/primary/);
  await expect(dialog.getByRole('button', { name: 'Use Lightweaver setup Wi-Fi' })).not.toHaveClass(/primary/);
  await expect(dialog.getByRole('button', { name: 'Find card already on Wi-Fi' })).not.toHaveClass(/primary/);
  await expect(dialog).not.toContainText('never run Lightweaver');
  await expect(dialog.getByRole('button', { name: 'Connect this card' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'My card already lights up' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Blank or not responding' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Eight lights flash twice, then pause' })).toHaveCount(0);
  await expect(dialog.locator('.card-condition-choices')).toHaveCount(0);
});

test('a blind background probe cannot replace fresh USB setup with a connecting dead end', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Set up this card' })).toBeVisible();
  await page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    const button = document.querySelector('[data-testid="setup-connect-card"]');
    if (!(button instanceof HTMLButtonElement)) throw new Error('fresh card entry missing');
    button.click();
    getSharedCardLink().dispatch({ type: 'connecting', via: 'direct', host: 'lightweaver.local' });
  });
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog.getByRole('heading', { name: 'Set up this card' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Inspect card over USB' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connecting…' })).toHaveCount(0);
});

test('a stored setup-AP host opens join steps without asking about the lights', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('lw_chip_card_host', '192.168.4.1');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });

  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog.getByRole('button', { name: 'My card already lights up' })).toHaveCount(0);
  await expect(dialog).toContainText('name starts with');
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('a connected card with a different project offers recovery and a separate draft review', async ({ page }) => {
  const draft = createDefaultProject();
  draft.id = 'studio-open-work';
  draft.name = 'Studio open work';
  draft.layout.starterPending = false;
  draft.portRoles = [{ pin: 5, role: 'strip', pixelCount: 30, controlKind: '' }];
  await page.addInitScript(project => localStorage.setItem('lw_autosave_v3', JSON.stringify(project)), draft);
  const { card } = createPracticeCard(cardState('installed-different'));
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=card&section=setup');

  await expect(page.getByRole('region', { name: 'Project playback' })).toHaveCount(0);
  const installed = page.getByRole('region', { name: 'Installed project' });
  await expect(installed.getByTestId('card-draft-difference')).toContainText('The project in Studio differs from the one on the card.');
  await expect(installed.getByTestId('card-draft-difference')).toContainText(draft.name);
  await expect(installed.getByRole('button', { name: 'Review before saving to card', exact: true })).toBeEnabled();
  await expect(installed.getByRole('button', { name: 'Control installed project', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^(Find my card|Connect this card|Set up this card)$/ })).toHaveCount(0);
  await expect(page.getByTestId('setup-connect-card')).toHaveText('Find another card');
  await expect(page.getByTestId('setup-connect-card')).toBeEnabled();
  await waitForCardProject(page, draft.id);

  await installed.getByRole('button', { name: 'Open installed project', exact: true }).click();
  await waitForCardProject(page, card.state.projectId);
  await page.getByTestId('topbar-brand').click();
  await page.getByRole('button', { name: `Open ${draft.name}`, exact: true }).click();
  await waitForCardProject(page, draft.id);
  expect(card.requests.filter(request => !['GET', 'HEAD', 'OPTIONS'].includes(request.method))).toEqual([]);
});

test('an already-set-up card offers installed control and opens Patterns from Studio navigation', async ({ page }) => {
  const { card } = createPracticeCard(cardState('installed-match'));
  await card.install(page);
  await seedKnownCard(page);
  await page.goto('/#screen=card&section=setup');

  const playback = page.getByRole('region', { name: 'Project playback' });
  await expect(playback.getByRole('button', { name: 'Play patterns' })).toBeEnabled();
  await playback.getByRole('button', { name: 'Card settings' }).click();
  const installed = page.getByRole('region', { name: 'Installed project' });
  await expect(installed.getByRole('button', { name: 'Control installed project', exact: true })).toBeEnabled();
  await waitForCardProject(page, card.state.projectId);
  // This fresh browser knows the card, but has no project file or saved artwork.
  // A matching playback copy must never be presented as a full restoration.
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').origin,
  )).toMatchObject({ kind: 'card-partial', cardId: card.state.cardId });
  await expect(installed.getByTestId('card-draft-difference')).toHaveText('Playback matches. This copy lacks the original artwork.');
  await expect(installed.getByRole('button', { name: 'Open installed project', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-testid^="setup-phase-"]')).toHaveCount(0);

  await openStudioPlace(page, 'Patterns');
  await expect(page).toHaveURL(/#screen=pattern/);
  await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
  await waitForCardProject(page, card.state.projectId);
  expect(card.requests.filter(request => !['GET', 'HEAD', 'OPTIONS'].includes(request.method))).toEqual([]);
});

test('Studio Patterns loads with no card and does not nag a four-phase setup', async ({ page }) => {
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'Patterns', level: 1, exact: true })).toBeVisible();
  await expect(page.getByTestId('setup-journey-chip')).toHaveCount(0);
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect Lightweaver' })).toBeVisible();
});

test('same-Wi-Fi failure keeps retry, setup-network recovery, and known-IP entry', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await page.clock.install();
  await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
  await expect(dialog).toContainText(/Looking for your card|Connecting…/);
  await expect(dialog.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await page.clock.fastForward(46_000);
  await expect(dialog.getByRole('alert')).toContainText('No reply from the card');
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Use Lightweaver setup Wi-Fi' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Enter a known card IP' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Inspect card over USB' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Open local Studio' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Open the card’s own page' })).toHaveCount(0);
  await expect(dialog.locator('.card-condition-choices')).toHaveCount(0);
  await expect(dialog.locator('.card-connection-action')).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test(`a clean worker can use a known card IP before the first discovery timeout at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 780 });
    const host = '192.168.18.50';
    const cardId = 'lw-40402bad4f7c';
    const { card } = createPracticeCard({
      ...cardState('installed-different'), projectName: 'Tree', exactWrites: true, ownerNoTouch: true,
    } as any, { timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
    await card.install(page, [host]);
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
    await expect(dialog.getByRole('button', { name: 'Find card already on Wi-Fi' })).toBeVisible();
    const picker = dialog.getByRole('region', { name: 'Lightweaver cards' });
    await page.screenshot({ path: testInfo.outputPath(`first-address-${width}.png`) });
    const field = picker.getByLabel('Card address');
    await expect(picker.getByRole('button', { name: 'Check address' })).toBeEnabled();
    await field.fill(host);
    expect(card.requests).toHaveLength(0);
    await field.press('Enter');
    const result = picker.locator(`[data-card-id="${cardId}"]`);
    const pair = result.getByRole('button', { name: /^Connect / });
    await expect(pair).toBeVisible({ timeout: 9_000 });
    await expect(result).toContainText('Tree');
    await expect(result.getByTitle(cardId)).toContainText('Reachable');
    await expect(picker).toContainText('Card found at this address.');
    await expect(picker.getByRole('status')).toContainText('Oxygen');
    await expect(picker.getByRole('status')).toContainText(cardId);
    await page.screenshot({ path: testInfo.outputPath(`first-address-verify-${width}.png`) });
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
    await pair.click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id), { timeout: 12_000 }).toBe(cardId);
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  });
}

for (const next of ['offline', 'reassigned'] as const) {
  test(`Check address retires an older Reachable result when the address is ${next}`, async ({ page }, testInfo) => {
    const sky = 'lw-40402bad4f7c', spirit = 'lw-283e4e8fee68';
    const address = '192.168.18.50', other = '192.168.18.51';
    const tree = createPracticeCard({
      ...cardState('installed-different'), projectName: 'Tree', exactWrites: true, ownerNoTouch: true,
    } as any, { timing: 'fast', cardId: sky }).card;
    const mandala = createPracticeCard({
      ...cardState('installed-different'), projectName: 'Mandala', exactWrites: true, ownerNoTouch: true,
    } as any, { timing: 'fast', cardId: spirit }).card;
    await tree.install(page, [address]);
    await mandala.install(page, [other]);
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
    const picker = page.getByRole('region', { name: 'Lightweaver cards' });
    const field = picker.getByLabel('Card address');
    const read = async (host: string) => {
      await field.fill(host);
      await field.press('Enter');
      await expect(picker.getByRole('button', { name: 'Check address' })).toBeVisible();
    };
    const row = (id: string) => picker.locator(`[data-card-id="${id}"]`);
    await read(address);
    await expect(row(sky)).toContainText('Reachable');
    await read(other);
    await expect(row(spirit)).toContainText('Reachable');
    if (next === 'offline') await page.route('http://' + address + '/**', route => route.abort());
    else await mandala.install(page, [address]);
    const requests = mandala.requests.length;
    await read(address);
    if (next === 'offline') await expect(picker).toContainText('No card replied at this address.');
    else await expect.poll(() => mandala.requests.length).toBeGreaterThan(requests);
    await page.screenshot({ path: testInfo.outputPath(`address-${next}.png`) });
    await expect(row(sky)).not.toContainText('Reachable');
    await expect(row(sky)).toContainText('Tree');
    await expect(row(spirit)).toContainText('Reachable');
    if (next === 'reassigned') {
      await expect(picker.getByRole('status')).toContainText('Neon');
      await expect(picker.getByRole('status')).toContainText(spirit);
      await row(sky).getByRole('button', { name: /^Connect / }).click();
      await expect(picker.getByRole('alert')).toContainText('A different card answered at this address.');
    }
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect([...tree.requests, ...mandala.requests].filter(r => r.method === 'POST')).toEqual([]);
    await tree.install(page, [address]);
    await read(address);
    await expect(row(sky)).toContainText('Reachable');
    await expect(picker.getByRole('status')).toContainText(sky);
    await expect(picker.getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    await row(sky).getByRole('button', { name: /^Connect / }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(sky);
    expect(mandala.requests.filter(r => r.method === 'POST')).toEqual([]);
    expect(tree.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
  });
}

test('Check address keeps the other verified route when a card loses its most recent address', async ({ page }) => {
  const first = '192.168.18.50', latest = 'sky.local';
  const cardId = 'lw-40402bad4f7c';
  const { card } = createPracticeCard({
    ...cardState('installed-different'), projectName: 'Tree', exactWrites: true, ownerNoTouch: true,
  } as any, { timing: 'fast', cardId });
  await card.install(page, [first, latest]);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const picker = page.getByRole('region', { name: 'Lightweaver cards' });
  const field = picker.getByLabel('Card address');
  const check = picker.getByRole('button', { name: 'Check address' });
  for (const host of [first, latest]) {
    const before = card.requests.length;
    await field.fill(host);
    await check.click();
    await expect.poll(() => card.requests.length).toBeGreaterThan(before);
    await expect(picker).toContainText('Card found at this address.');
  }
  await page.route('http://' + latest + '/**', route => route.abort());
  await check.click();
  await expect(picker).toContainText('No card replied at this address.');
  await expect(picker.locator('[data-card-id]')).toHaveCount(1);
  await expect(picker.locator('[data-card-id]')).toContainText('Reachable');
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
  await picker.getByRole('button', { name: /^Connect / }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id)).toBe(cardId);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('a new worker can leave a slow Wi-Fi search for one exact address without pairing either card', async ({ page }) => {
  const host = '192.168.8.24';
  const cardId = 'lw-123411112222';
  const other = 'lw-123411113333';
  const { card } = createPracticeCard({
    ...cardState('installed-different'), projectName: 'Reeds', stationIp: host, exactWrites: true, ownerNoTouch: true,
  } as any, { timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
  await card.install(page, [host]);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let requested = 0;
  let answered = 0;
  await page.route('http://lightweaver.local/api/status', async route => {
    requested += 1;
    await hold;
    try {
      await route.fulfill({ json: readyStatus(other) });
    } finally {
      answered += 1;
    }
  });
  try {
    await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
    await expect.poll(() => requested).toBeGreaterThan(0);
    await expect(dialog.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
    const shortcut = dialog.getByRole('button', { name: 'Enter a known card IP' });
    await expect(shortcut).toBeVisible({ timeout: 3_000 });
    await shortcut.click();
    const address = dialog.getByLabel('Card hostname');
    await expect(address).toBeFocused();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await address.fill(host);
    expect(card.requests).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Find at this address' }).click();
    await expect(dialog).toContainText(cardId);
    // A local HTTP page also polls independently. Make that read race the
    // cancelled dialog search instead of relying on the runner being slow.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => requested).toBeGreaterThan(1);
    release();
    await expect.poll(() => answered >= 2 && answered === requested).toBe(true);
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await expect(dialog).not.toContainText(other);
    await expect(dialog).toContainText(cardId);
    await expect(dialog.getByRole('button', { name: 'Connect this card', exact: true })).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
    expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
  } finally {
    release();
  }
});

test('a new worker can ignore the address shortcut and finish automatic discovery', async ({ page }) => {
  const cardId = 'lw-123411114444';
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route('http://lightweaver.local/api/status', async route => {
    await hold;
    await route.fulfill({ json: readyStatus(cardId) });
  });
  try {
    await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
    const shortcut = dialog.getByRole('button', { name: 'Enter a known card IP' });
    await expect(shortcut).toBeVisible({ timeout: 3_000 });
    release();
    await expect(dialog.getByRole('button', { name: 'Connect this card', exact: true })).toBeEnabled();
    await expect(dialog).toContainText(cardId);
    await expect(shortcut).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  } finally {
    release();
  }
});

for (const granted of [true, false]) test(`ordinary Guest search clears a silent result on short ID lookup · ${granted ? 'granted' : 'unconfirmed'}`, async ({ page, baseURL }, info) => {
  const id = 'lw-40402bad4f7c';
  const { card } = createPracticeCard({
    ...cardState('installed-different'), projectName: 'Tree', exactWrites: true, ownerNoTouch: true,
  } as any, { timing: 'real', cardId: id, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
  // The public HTTPS origin must request local access. Local HTTP can
  // reach the network directly and has no permission result to rely on.
  if (granted) {
    await allowLocalNetwork(page);
    await installHttpsStudio(page, baseURL!);
  }
  await page.goto((granted ? STUDIO_ORIGIN : '') + '/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  const picker = dialog.getByRole('region', { name: 'Lightweaver cards' });
  const field = picker.getByLabel('Card address');
  if (!granted) await page.clock.install();
  await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
  if (granted) {
    await expect(dialog.getByRole('heading', { name: 'Use the card ID or address' })).toBeVisible({ timeout: 9_000 });
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  } else {
    await expect(dialog).toContainText(/Looking for your card|Connecting…/);
    await page.clock.fastForward(46_000);
    await expect(dialog.getByRole('alert')).toContainText('No reply from the card');
  }
  await expect(field).toBeEnabled();
  await card.install(page, ['lightweaver-4f7c.local']);
  await field.fill('4f7c');
  await picker.getByRole('button', { name: 'Check address' }).click();
  const row = picker.locator(`[data-card-id="${id}"]`);
  await expect(row).toContainText('Reachable', { timeout: 9_000 });
  await expect(row).toContainText('Oxygen');
  await expect(dialog).not.toContainText(/Card not found|No reply from the card|Use the card ID or address/);
  await page.screenshot({ path: info.outputPath('guest-reachable.png') });
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  await row.getByRole('button', { name: /^Connect / }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id), { timeout: 12_000 }).toBe(id);
  await expect(dialog).not.toContainText(/Card not found|No reply from the card|Use the card ID or address/);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('a clean worker can find a known IP in one submission after local-name discovery fails', async ({ page }) => {
  test.setTimeout(85_000);
  const host = '192.168.18.50';
  const cardId = 'lw-40402bad4f7c';
  const { card } = createPracticeCard({
    ...cardState('installed-different'), projectName: 'Tree', stationIp: host, exactWrites: true, ownerNoTouch: true,
  } as any, { timing: 'real', cardId, overrides: { spontaneousSilence: null, unsettledAfterRestart: null } });
  await card.install(page, [host]);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  const realTime = process.env.LW_PRACTICE_TIMING === 'real';
  if (!realTime) await page.clock.install();
  await dialog.getByRole('button', { name: 'Find card already on Wi-Fi' }).click();
  await expect(dialog).toContainText(/Looking for your card|Connecting…/);
  if (!realTime) await page.clock.fastForward(46_000);
  await expect(dialog.getByRole('alert')).toContainText('No reply from the card', { timeout: realTime ? 50_000 : 5_000 });
  await dialog.getByRole('button', { name: 'Enter a known card IP' }).click();
  const address = dialog.getByLabel('Card hostname');
  await expect(address).toBeFocused();
  const find = dialog.getByRole('button', { name: 'Find at this address' });
  await expect(find).toBeVisible();
  await address.fill('example.com');
  await find.click();
  await expect(dialog.getByRole('alert')).toContainText('valid local Lightweaver hostname');
  expect(await page.evaluate(() => localStorage.getItem('lw_chip_card_host'))).not.toBe('example.com');
  await address.fill(host);
  // Typing the address and pressing Enter must actually check that address.
  await address.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Connect this card', exact: true })).toBeVisible({ timeout: 9_000 });
  await expect(dialog).toContainText(cardId);
  expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  expect(card.requests.filter(r => r.method === 'POST')).toEqual([]);
  await dialog.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || '{}').id), { timeout: 12_000 }).toBe(cardId);
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
});

test('both fresh public card entry points open the same USB-first flow without opening lightweaver.local', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    (window as any).__openedUrls = [];
    window.open = ((url?: string | URL) => {
      (window as any).__openedUrls.push(String(url || ''));
      return { closed: false, focus() {}, close() {}, postMessage() {} } as any;
    }) as any;
  });
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });

  await page.getByTestId('setup-connect-card').click();
  let dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog.getByRole('heading', { name: 'Set up this card' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close connection center' }).click();

  await page.getByTestId('setup-connect-card').click();
  dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog.getByRole('heading', { name: 'Set up this card' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__openedUrls)).toEqual([]);
});

test('setup-network route opens 192.168.4.1 only after the worker confirms joining the card Wi-Fi', async ({ page }) => {
  // The setup page must also answer before Studio opens a window. Model
  // reachability separately from the verified status needed to take control.
  let probes = 0;
  let reachable = false;
  await page.route('http://192.168.4.1/api/status', async route => {
    // A direct cross-origin read sends Origin. An opaque GET does not.
    if (route.request().method() !== 'GET' || route.request().headers().origin) return route.abort();
    probes++;
    if (!reachable) return route.abort();
    return route.fulfill({ status: 200, json: readyStatus('lw-283e4e8fee68') });
  });
  await page.addInitScript(() => {
    localStorage.clear();
    (window as any).__openedUrls = [];
    window.open = ((url?: string | URL) => {
      (window as any).__openedUrls.push(String(url || ''));
      let href = String(url || 'about:blank');
      return {
        closed: false,
        focus() {},
        close() {},
        postMessage() {},
        location: {
          get href() { return href; },
          set href(next: string) { href = next; (window as any).__openedUrls.push(next); },
        },
      } as unknown as Window;
    }) as any;
  });
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('setup-connect-card').click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await dialog.getByRole('button', { name: 'Use Lightweaver setup Wi-Fi' }).click();
  await expect(dialog).toContainText('Join the card’s own Wi-Fi network (its name starts with “Lightweaver-”)');
  await expect.poll(() => page.evaluate(() => (window as any).__openedUrls)).toEqual([]);
  expect(probes).toBe(0);
  await dialog.getByRole('button', { name: 'Continue after joining' }).click();
  await expect.poll(() => probes).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__openedUrls)).toEqual([]);
  reachable = true;
  await expect.poll(() => page.evaluate(() => (window as any).__openedUrls.filter(Boolean))).toEqual([
    expect.stringMatching(/^http:\/\/192\.168\.4\.1\//),
  ]);
});

for (const decision of ['deny', 'refuse prompt', 'allow', 'cancel', 'Safari', 'blocked popup', 'Safari blocked popup',
  'unknown', 'unknown answered', 'unknown cancel', 'Safari cancel'] as const) {
  test('setup Wi-Fi keeps the network question in Studio · ' + decision, async ({ page, baseURL }, info) => {
    const safari = decision.startsWith('Safari');
    const blocked = decision.endsWith('blocked popup');
    const unknown = decision.startsWith('unknown');
    const manual = safari || (unknown && decision !== 'unknown answered');
    if (safari) await page.setViewportSize({ width: 390, height: 844 });
    if (unknown) await page.setViewportSize({ width: 320, height: 650 });
    const setup = 'http://192.168.4.1';
    const popups: string[] = [];
    let present = false, reads = 0, writes = 0, documents = 0, opaque = 0;
    // All addresses in this fresh HTTPS browser, including any popup,
    // stay inside the fixture. Never reach a real setup network.
    await page.context().route('**/*', route => {
      const request = route.request();
      if (new URL(request.url()).origin === setup && request.isNavigationRequest()) {
        documents++;
        if (present) return route.fulfill({ contentType: 'text/html', body: '<title>Unverified page</title><p>Practice only</p>' });
      }
      return route.abort('addressunreachable');
    });
    await installHttpsStudio(page, baseURL!);
    await page.route(setup + '/**', route => {
      const req = route.request();
      if (req.method() === 'POST') writes++;
      if (req.method() === 'GET' && req.url().endsWith('/api/status')) {
        reads++;
        if (!req.headers().origin) opaque++;
        if (present && !req.headers().origin) return route.fulfill({ status: 200, body: 'unverified' });
      }
      return route.abort('addressunreachable');
    });
    if (safari) await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1' });
    });
    if (blocked) await page.addInitScript(() => {
      const open = window.open.bind(window);
      (window as any).attempts = 0;
      window.open = (...args) => ++(window as any).attempts === 1 ? null : open(...args);
    });
    await page.addInitScript(state => {
      const question = Object.assign(new EventTarget(), { state });
      (window as any).answerQuestion = (answer: string) => {
        question.state = answer;
        question.dispatchEvent(new Event('change'));
      };
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = ((descriptor: PermissionDescriptor) => {
        if (!String(descriptor.name).startsWith('local-network')) return query(descriptor);
        if (state === 'unknown') return Promise.reject(new TypeError('Unsupported permission'));
        return Promise.resolve(question);
      }) as any;
    }, unknown ? 'unknown' : decision === 'deny' ? 'denied' : 'prompt');
    page.on('popup', popup => popups.push(popup.url()));
    await page.goto(STUDIO_ORIGIN + '/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('setup-connect-card').click();
    const panel = page.getByRole('dialog', { name: 'Connect Lightweaver' });
    await panel.getByRole('button', { name: 'Use Lightweaver setup Wi-Fi' }).click();
    if (decision === 'unknown answered') present = true;
    await panel.getByRole('button', { name: 'Continue after joining' }).click();
    if (manual) {
      const open = panel.getByRole('button', { name: 'Open the card’s own page', exact: true });
      await expect(open).toBeVisible({ timeout: 3000 });
      await expect(open).toBeInViewport();
      await expect(panel.getByRole('status')).toContainText('setup Wi-Fi');
      expect(popups).toEqual([]);
      expect(documents).toBe(0);
      expect(opaque).toBe(unknown ? 1 : 0);
      if (blocked) expect(await page.evaluate(() => (window as any).attempts)).toBe(0);
      await page.screenshot({ path: info.outputPath('manual-choice.png') });
      if (decision.endsWith('cancel')) {
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        present = true;
        await page.waitForTimeout(1450);
        expect([documents, popups.length, writes]).toEqual([0, 0, 0]);
        expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
        return;
      }
      present = true;
      await open.click();
    } else if (decision !== 'deny' && !unknown) {
      await expect(panel).toContainText('Allow local network access if asked');
      await expect.poll(() => reads).toBeGreaterThan(0);
      // Let the first unsuccessful round finish under the open question.
      await page.waitForTimeout(650);
      expect(popups).toEqual([]);
      expect(documents).toBe(0);
      if (decision === 'cancel') await page.keyboard.press('Escape');
      await page.evaluate(answer => (window as any).answerQuestion(answer),
        decision === 'refuse prompt' ? 'denied' : 'granted');
    }
    if (decision === 'deny' || decision === 'refuse prompt') {
      await expect(panel).toContainText('This browser is not allowed to look on your Wi-Fi', { timeout: 3500 });
      await expect(panel.getByTestId('connection-open-card-page')).toBeVisible();
    } else if (!unknown && (!safari || blocked)) {
      await page.waitForTimeout(350);
      expect(popups).toEqual([]);
      present = true;
      if (blocked) {
        const attempts = () => page.evaluate(() => (window as any).attempts);
        await expect.poll(attempts, { timeout: 6500 }).toBe(1);
        const status = panel.getByRole('status').filter({ hasText: 'The card page did not open' });
        await expect(status).toBeVisible({ timeout: 1500 });
        await expect(status).toContainText('Allow pop-ups');
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await page.screenshot({ path: info.outputPath('blocked.png') });
        expect(await attempts()).toBe(1);
        expect(documents).toBe(0);
        expect(popups).toEqual([]);
        const retry = panel.getByRole('button', { name: 'Open the card’s own page', exact: true });
        await retry.click();
        await expect(retry).toBeHidden();
        await expect(status).toBeHidden();
        await expect.poll(() => documents).toBe(1);
        await expect.poll(() => popups.length).toBe(1);
        expect(await attempts()).toBe(2);
        await expect(panel).toBeVisible();
      } else if (decision === 'allow') {
        await expect.poll(() => documents, { timeout: 6500 }).toBe(1);
        await expect.poll(() => popups.length).toBe(1);
        await expect(panel).toBeVisible();
      } else {
        await expect(panel).toBeHidden();
        await page.waitForTimeout(1450);
      }
    }
    await page.screenshot({ path: info.outputPath('setup-decision.png') });
    if (decision !== 'allow' && !safari && !unknown && !blocked) {
      expect(popups).toEqual([]);
      expect(documents).toBe(0);
    }
    if (decision === 'deny') {
      present = true;
      await panel.getByTestId('connection-open-card-page').click();
    }
    if (decision === 'deny' || unknown || (safari && !blocked)) {
      await expect.poll(() => documents).toBe(1);
      await expect.poll(() => popups.length).toBe(1);
      if (unknown) expect(opaque).toBe(1);
      await expect(panel).toBeVisible();
    }
    if (decision === 'Safari' || decision === 'unknown') {
      // The separate page closed before it could identify any card.
      const popup = page.context().pages().find(p => p !== page)!;
      const closedAt = Date.now();
      await popup.close();
      await expect(panel.getByRole('status')).toContainText('card page closed', { timeout: 1500 });
      const reopen = panel.getByRole('button', { name: 'Open the card’s own page', exact: true });
      await expect(reopen).toBeInViewport();
      info.annotations.push({ type: 'Reopen available', description: (Date.now() - closedAt) + ' ms' });
      expect([documents, popups.length]).toEqual([1, 1]);
      await page.screenshot({ path: info.outputPath('page-closed.png') });
      await reopen.click();
      await expect.poll(() => documents).toBe(2);
      await expect.poll(() => popups.length).toBe(2);
      await expect(reopen).toBeHidden();
    }
    expect(writes).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('lw_card_identity_v1'))).toBeNull();
  });
}

test('USB inspection does not ask the worker to know the board firmware history', async ({ page }) => {
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('setup-connect-card').click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog).not.toContainText('never run Lightweaver');
  await dialog.getByRole('button', { name: 'Inspect card over USB' }).click();
  await expect(page).toHaveURL(/#screen=flash&mode=install$/);
});

test('lwCard=fresh does not auto-open the no-reply panel on Layout', async ({ page }) => {
  await page.goto('/?lwCard=fresh#screen=layout', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
  await expect(page.getByText('No reply from the card')).toHaveCount(0);
  await expect(page.getByText('Studio received no reply')).toHaveCount(0);
});

test('a discovered unpaired card offers one-tap pair, not another Connect this card', async ({ page }) => {
  const status = readyStatus('lw-found-unpaired', {
    projectId: 'held-piece',
    projectRevision: 1,
    projectFingerprint: 'd'.repeat(64),
  });
  await page.route('http://lightweaver.local/api/status', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(status),
  }));
  await page.route('http://lightweaver.local/api/firmware-info', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(status),
  }));
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('card-link-status')).toHaveAccessibleName('Found, pair');

  // One tap: "Found, pair" pairs (simpler-journeys C5), with no dialog and
  // no second Connect this card. On the pair surface the control's accessible
  // name is the status itself ("Found, pair"), not "Connect Lightweaver · ...".
  await page.getByRole('button', { name: 'Found, pair', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || 'null')?.id)).toBe('lw-found-unpaired');
  await expect(page.getByRole('dialog', { name: 'Connect Lightweaver' })).toHaveCount(0);
});

test('a found factory card on the setup AP can pair before opening its preserving update', async ({ page }) => {
  const cardId = 'lw-factory-ap-pair';
  const status = readyStatus(cardId, {
    runtimePhase: 'factory', mode: 'factory-flash', source: 'defaults',
    knownGoodProject: false, commandReady: false, outputReady: false,
    projectId: '', projectFingerprint: '', firmwareUpdateReady: true,
    capabilities: { firmwareUpdate: { version: 1, network: true, softwareGrant: true } },
  });
  await page.route('http://192.168.4.1/api/status', route => route.fulfill({ json: status }));
  await page.route('http://192.168.4.1/api/firmware-info', route => route.fulfill({ json: status }));
  await page.goto('/#screen=card&section=overview', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('lw_chip_card_host', '192.168.4.1');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.evaluate(async (envelope) => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    getSharedCardLink().dispatch({
      type: 'direct-status', connected: true, host: '192.168.4.1',
      card: { id: envelope.cardId, firmwareVersion: envelope.firmwareVersion, buildId: envelope.buildId },
      readiness: envelope, allowAdopt: false,
    });
  }, status);
  await expect(page.getByTestId('card-link-status')).toHaveAccessibleName('Found, pair');
  await openCardFromBar(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_card_identity_v1') || 'null')?.id)).toBe(cardId);
  await page.goto('/#screen=card&section=install', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('preserving-update-panel')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Update Lightweaver' })).toBeVisible();
});

test('Setup connect does not keep a second Card connection options door beside Find my card', async ({ page }) => {
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  await expect(page.getByTestId('setup-connect-card')).toBeVisible();
  await expect(page.getByTestId('setup-connect-manual')).toHaveCount(0);
});
