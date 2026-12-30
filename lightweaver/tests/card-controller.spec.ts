// Two separate Studio installations share only a practice board. HTTP routes
// never leave this test. The app's own requests drive every controller change.
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { cardState } from './harness/cardStates';
import { createCardSimulator } from './harness/cardSimulator';
import { ControllerGuard } from './harness/controllerGuard';
import { isPrivateHost, isLoopbackHost, physicalCardAllowed } from './harness/networkGuard';

test.describe.configure({ timeout: 75_000 });
const ID = 'lw-010203040516';
const HOST = 'lightweaver.local';
const menu = (page: Page) => page.getByTestId('controller-menu');
const panel = (page: Page) => page.getByTestId('controller-panel');
const controls = (page: Page, state: string) => expect(menu(page)).toHaveAttribute('data-state', state, { timeout: 14_000 });

function board(legacy = false, { matchingStrip = false } = {}) {
  const spec = { ...cardState('playing'), cardNameSupported: true, cardName: 'Spirit', projectName: 'Mandala Test',
    pin: 16, pixels: 12, patternBank: 3, lookZoneSets: true, ownerNoTouch: true,
    exactWrites: true, studioStreamPriority: true };
  const project = createDefaultProject();
  const pixels = Array.from({ length: 12 }, (_, index) => ({ x: 25 + 12 * index, y: 40 + index }));
  project.id = spec.projectId;
  project.name = spec.projectName;
  Object.assign(project.layout, {
    starterPending: false, symmetryOfferDismissed: true,
    strips: [{ ...project.layout.strips[0], id: 's16', name: 'Circle', pixelCount: pixels.length, pixels,
      pathData: 'M 25 40 L 157 51' }],
    wiring: { version: 1, outputs: [{ id: 'out16', name: 'GPIO 16', pin: 16, runIds: ['run-s16'] }],
      runs: [{ id: 'run-s16', type: 'strip', source: { stripId: 's16', from: 0, to: 11 },
        directionPolicy: 'flexible', physicalDirection: 'source-forward', seamLed: null }] },
    groupings: { version: 3, activeId: 'g1', swatches: {},
      groupings: [{ id: 'g1', name: 'By GPIO', seeded: true, stripLooks: {},
        layers: [{ id: 'p16', name: 'GPIO 16', mirrorOf: null, look: { swatchId: 'fire' }, children: [{ stripId: 's16' }] }],
      }],
    },
  });
  const card = createCardSimulator(spec, { cardId: ID, latencyMs: { read: 15, write: 20 },
    previewPlayback: { syncZones: false, zones: [] },
    initialOutputs: [{ id: 'out16', pin: 16, pixels: 12, segments: [{ id: 'run-s16', count: 12, direction: 'forward' }] }],
  });
  // Match the practice board's already installed strip. A change of LED
  // type would correctly take the separate wiring-test path instead.
  if (matchingStrip) {
    const led = project.devices.standaloneController.led;
    led.type = 'WS2812B';
    led.colorOrder = 'GRB';
    led.colorOrderConfirmed = true;
    led.confirmedColorOrder = 'GRB';
    project.layout.wiring.locked = true;
    project.layout.wiring.verified = true;
    project.layout.wiring.runs.forEach(run => { run.verified = true; });
  }
  const guard = new ControllerGuard();
  if (!legacy) card.state.controllerGuard = guard;
  const open = async (page: Page, screen = 'pattern') => {
    if (physicalCardAllowed) throw Error('Use the isolated engineering test configuration.');
    await page.setViewportSize({ width: 1340, height: 890 });
    await page.route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
    await card.install(page, [HOST]);
    await page.addInitScript(({ project, identity }) => {
      if (window.top !== window || localStorage.getItem('lw_autosave_v3')) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
      localStorage.setItem('lw_card_host', identity.address);
      localStorage.setItem('lw_chip_card_host', identity.address);
      localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
      localStorage.setItem('lw_layout_lights_down_v1', 'off');
    }, { project, identity: { version: 1, id: ID, address: HOST, firmwareVersion: spec.firmwareVersion,
      buildId: spec.buildId, exactWritesRequired: true } });
    await page.goto('/#screen=' + screen, { waitUntil: 'domcontentloaded' });
    await expect(menu(page)).toHaveAttribute('data-card-id', ID, { timeout: 22_000 });
  };
  return { guard, card, open };
}

// Same browser executable, independent storage and messages, like two PCs.
async function independent(browser: Browser, info: TestInfo) {
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, serviceWorkers: 'block' });
  return context.newPage();
}

async function openMenu(page: Page, label?: string) {
  if (!await panel(page).isVisible()) await menu(page).click();
  await expect(panel(page)).toBeVisible();
  if (label) {
    const input = page.getByTestId('controller-label');
    await input.fill(label);
    await input.press('Enter');
  }
}

async function dismiss(page: Page) {
  if (await panel(page).isVisible()) await panel(page).getByRole('button', { name: 'Close' }).click();
}

async function press(page: Page, action: 'claim' | 'take' | 'release' | 'view') {
  await page.getByTestId('controller-' + action).click();
  if (action === 'claim' || action === 'take') await controls(page, 'owned');
  if (action === 'view') await controls(page, 'view');
}

async function pick(page: Page, name: string) {
  await dismiss(page);
  await page.getByPlaceholder(/^Search (\d+ )?patterns?$/).fill(name);
  await page.locator('.pmcard').first().click();
}

const persisted = (path: string) => /^\/api\/(config|projects|wiring|update|wifi|reboot)\b/.test(path);

test('two isolated editors can inspect, claim, take and release without a stale preview or a late save', async ({ page, browser }, info) => {
  const { card, guard, open } = board();
  const stage = await independent(browser, info);
  try {
    await open(page);
    await controls(page, 'free');
    await openMenu(page, 'Workbench');
    await expect(panel(page)).not.toContainText('This browser only');
    await dismiss(page);
    // Reading the wiring can request a short-lived read capability. It
    // grants neither a controller nor permission to send a frame.
    expect(guard.visits.filter(v => v.path !== '/api/owner/capability')).toEqual([]);
    expect(guard.status(card.state).active).toBe(false);
    await pick(page, 'Forge');
    await controls(page, 'owned');
    await expect.poll(() => guard.status(card.state).label).toContain('Workbench');
    await expect.poll(() => guard.status(card.state).screen, { timeout: 9500 }).toMatch(/pattern/i);
    await expect.poll(() => guard.visits.filter(v => v.path.endsWith('/stream/frame') && v.status === 200).length,
      { timeout: 11_000 }).toBeGreaterThan(1);
    await open(stage);
    await controls(stage, 'other');
    await openMenu(stage, 'Stage PC');
    await expect(stage.getByTestId('controller-owner')).toContainText('Workbench');
    await expect(stage.getByTestId('controller-owner')).toContainText(/Pattern/i);
    await stage.screenshot({ path: info.outputPath('other-controller.png') });
    await press(stage, 'view');
    await pick(stage, 'Ocean');
    expect(guard.status(card.state).label).toContain('Workbench');
    expect(guard.visits.filter(v => ['claim', 'take'].includes(v.action))).toHaveLength(1);
    await openMenu(stage);
    await press(stage, 'take');
    const afterTake = guard.visits.length;
    await expect.poll(() => guard.status(card.state).label).toContain('Stage PC');
    await pick(stage, 'Plasma');
    await expect.poll(() => guard.visits.slice(afterTake).some(v => v.label.includes('Stage PC')
      && v.path.endsWith('/stream/frame') && v.status === 200), { timeout: 12_000 }).toBe(true);
    await expect(menu(page)).not.toHaveAttribute('data-state', 'owned', { timeout: 15_000 });
    await page.bringToFront();
    await pick(page, 'Rainbow');
    await expect.poll(() => guard.visits.slice(afterTake).filter(v => v.action === 'renew' && v.status === 200).length,
      { timeout: 9_000 }).toBeGreaterThan(0);
    expect(guard.status(card.state).label).toContain('Stage PC');
    expect(guard.visits.slice(afterTake).filter(v => v.status === 200
      && (['claim', 'take', 'release'].includes(v.action) || persisted(v.path)))).toEqual([]);
    await openMenu(stage);
    await press(stage, 'release');
    await expect.poll(() => guard.status(card.state).active).toBe(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await controls(page, 'free');
    expect(guard.status(card.state).active).toBe(false);
    expect(card.requests.filter(r => r.method === 'POST' && persisted(r.path))).toEqual([]);
  } finally {
    await stage.context().close();
  }
});

test('a named stream in another browser survives ordinary navigation in the old editor', async ({ page, browser }, info) => {
  const { open, card } = board(true, { matchingStrip: true });
  const other = await independent(browser, info);
  const name = () => card.httpLeaseLog.at(-1)?.windowId;
  const lastLease = () => card.requests.filter(r => r.path === '/api/stream/frame').at(-1)?.body?.leaseId;
  const received = () => card.frames.length;
  const changes = () => card.requests.filter(r => r.method === 'POST'
    && (persisted(r.path) || ['/api/stream/lease', '/api/stream/stop', '/api/control'].includes(r.path)));
  try {
    await Promise.all([open(page), open(other)]);
    for (const operator of [page, other]) {
      await openMenu(operator);
      await expect(panel(operator)).toContainText('This browser only. Other computers can still control this card.');
      await dismiss(operator);
    }
    await pick(page, 'Forge');
    await expect.poll(received).toBeGreaterThan(2);
    const first = name(), oldLease = lastLease();
    expect(first).toBeTruthy();
    expect(oldLease).toBeTruthy();
    await pick(other, 'Ocean');
    await expect.poll(name).not.toBe(first);
    const second = name();
    expect(second).toBeTruthy();
    const afterSwitch = received();
    await expect.poll(received).toBeGreaterThan(afterSwitch + 5);
    // A new binding on this generation of firmware rejects every later
    // frame with A's former lease, leaving B in place.
    const secondLeaseIndex = card.requests.findIndex(r => r.path === '/api/stream/lease' && r.body?.windowId === second);
    expect(secondLeaseIndex).toBeGreaterThan(0);
    await expect.poll(() => card.requests.slice(secondLeaseIndex + 1)
      .some(r => r.path === '/api/stream/frame' && r.body?.leaseId === oldLease)).toBe(true);
    const previous = changes().length;
    const accepted = received();
    await expect.poll(received).toBeGreaterThan(accepted + 4);
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
    await expect(page.getByPlaceholder(/^Search (\d+ )?patterns?$/)).toBeVisible();
    await page.screenshot({ path: info.outputPath('old-operator-return.png') });
    const atReturn = received();
    await expect.poll(() => changes().length > previous || received() >= atReturn + 6).toBe(true);
    expect(changes().slice(previous).map(r => r.path), 'Navigation cannot take back the lights or store an old look').toEqual([]);
    expect(received()).toBeGreaterThanOrEqual(atReturn + 6);
    expect(name()).toBe(second);
    expect(card.requests.filter(r => r.method === 'POST' && persisted(r.path))).toEqual([]);
    await controls(page, 'view');
    await openMenu(page);
    await expect(panel(page)).toContainText('Another Studio window took the lights.');
    await other.screenshot({ path: info.outputPath('new-operator-playing.png') });
    await panel(page).getByRole('button', { name: 'Take control', exact: true }).click();
    await controls(page, 'owned');
    await pick(page, 'Plasma');
    const regained = received();
    await expect.poll(name).toBe(first);
    await expect.poll(received).toBeGreaterThan(regained + 3);
    await controls(other, 'view');
    expect(card.requests.filter(r => r.method === 'POST' && persisted(r.path))).toEqual([]);
  } finally {
    await other.context().close();
  }
});

test('a copied window label cannot take a replacement stream back by changing editors', async ({ page, browser }, info) => {
  const { open, card } = board(true, { matchingStrip: true });
  const other = await independent(browser, info);
  const changes = () => card.requests.filter(r => r.method === 'POST'
    && (persisted(r.path) || ['/api/stream/lease', '/api/stream/stop', '/api/control'].includes(r.path)));
  try {
    // A newly opened child can inherit the opener's sessionStorage. Isolate
    // the two tabs here so only the actual lease refusal can stop the first.
    for (const tab of [page, other]) await tab.addInitScript(() => {
      sessionStorage.setItem('lw.studioWindowId', 'copied-label');
    });
    await Promise.all([open(page), open(other)]);
    await pick(page, 'Forge');
    await expect.poll(() => card.frames.length).toBeGreaterThan(3);
    const first = card.requests.filter(r => r.path === '/api/stream/frame').at(-1)?.body?.leaseId;
    expect(first).toBeTruthy();
    await pick(other, 'Ocean');
    await expect.poll(() => card.httpLeaseLog.length).toBe(2);
    for (const lease of card.httpLeaseLog) expect(lease).toMatchObject({ windowId: 'copied-label', screen: 'pattern' });
    const second = card.requests.findLastIndex(r => r.path === '/api/stream/lease');
    await expect.poll(() => card.requests.slice(second + 1)
      .some(r => r.path === '/api/stream/frame' && r.body?.leaseId === first)).toBe(true);
    const after = card.frames.length;
    await expect.poll(() => card.frames.length).toBeGreaterThan(after + 5);
    await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
    await page.getByTestId('mode-arrange-tab').or(page.getByTestId('mode-arrange')).first().click();
    await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
    await expect(page.getByRole('textbox', { name: 'Search patterns', exact: true })).toBeVisible();
    const atReturn = card.frames.length;
    await expect.poll(() => card.frames.length).toBeGreaterThan(atReturn + 5);
    expect(changes().map(r => r.path)).toEqual(['/api/stream/lease', '/api/stream/lease']);
    await controls(page, 'view');
    await controls(other, 'owned');
    await openMenu(page);
    await expect(panel(page)).toContainText('The card is using a different preview.');
    await panel(page).getByRole('button', { name: 'Take control', exact: true }).click();
    await controls(page, 'owned');
    await pick(page, 'Plasma');
    const regained = card.frames.length;
    await expect.poll(() => card.frames.length).toBeGreaterThan(regained + 3);
    await controls(other, 'view');
    expect(changes().map(r => r.path)).toEqual(Array(3).fill('/api/stream/lease'));
  } finally {
    await other.context().close();
  }
});

test('old firmware names its browser-only limit and coordinates two tabs without a controller endpoint', async ({ page }, info) => {
  const { open, card } = board(true);
  const other = await page.context().newPage();
  await open(page);
  await openMenu(page, 'Studio desk');
  await expect(panel(page)).toContainText('This browser only. Other computers can still control this card.');
  await press(page, 'claim');
  await expect(page.getByTestId('controller-owner')).toContainText('Studio desk');
  await open(other);
  await controls(other, 'other');
  await openMenu(other);
  await expect(other.getByTestId('controller-owner')).toContainText('Studio desk');
  await other.screenshot({ path: info.outputPath('browser-limited.png') });
  await press(other, 'take');
  await controls(page, 'other');
  const former = await page.getByTestId('controller-owner').innerText();
  expect(former).not.toContain('This window');
  await press(other, 'release');
  await expect(menu(page)).not.toHaveAttribute('data-state', 'owned');
  expect(card.requests.filter(r => r.path === '/api/controller')).toEqual([]);
});

for (const travel of ['idle editor', 'private draft', 'pending save'] as const) test('a deliberate pattern press checks control in the same browser during ' + travel, async ({ page }, info) => {
  const { open, card } = board(true, { matchingStrip: true });
  const writes = () => card.requests.filter(r => r.method === 'POST' && persisted(r.path));
  const frames = (sender: Page) => {
    let count = 0;
    sender.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/stream/frame')) count++;
    });
    return () => count;
  };
  const original = frames(page);
  await open(page);
  await pick(page, 'Ocean');
  await controls(page, 'owned');
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toHaveAttribute('data-save-state', 'differs');
  await save.click();
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
  await expect(save).not.toContainText('Saving layout');
  const persistedCount = writes().length;
  expect(card.state.projectFingerprint).toBeTruthy();
  const other = await page.context().newPage();
  const picked = frames(other);
  await open(other);
  await expect(other.getByRole('button', { name: 'On the card · Installed project', exact: true })).toBeVisible();
  // After the verified save both tabs have the same installed evidence.
  // Only the first operator has played anything in this new installation.
  await page.bringToFront();
  const before = original();
  await pick(page, 'Ripple');
  await controls(page, 'owned');
  await expect.poll(original).toBeGreaterThan(before + 3);
  await expect(menu(page)).toHaveAccessibleName(/Ripple/);
  await other.bringToFront();
  await controls(other, 'other');
  expect(picked()).toBe(0);
  if (travel === 'private draft') {
    await openMenu(other);
    await press(other, 'view');
    await pick(other, 'Plasma');
    // Observe longer than the maximum consent window so a delayed transfer
    // cannot be mistaken for a protected draft.
    await other.waitForTimeout(1_500);
    await controls(other, 'view');
    await controls(page, 'owned');
    expect(picked()).toBe(0);
    expect(writes()).toHaveLength(persistedCount);
    return;
  }
  if (travel === 'pending save') {
    await page.bringToFront();
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    let saving = 0;
    await page.route(url => url.hostname === HOST && /^\/api\/(exact\/v1\/)?config$/.test(url.pathname), async route => {
      if (route.request().method() === 'POST') { saving++; await wait; }
      await route.fallback();
    });
    try {
      await save.click();
      await expect.poll(() => saving).toBe(1);
      await other.bringToFront();
      await pick(other, 'Plasma');
      await other.waitForTimeout(1_500);
      await controls(page, 'owned');
      await controls(other, 'other');
      expect(picked()).toBe(0);
    } finally { release(); }
    await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
    expect(saving).toBe(1);
    expect(picked()).toBe(0);
    expect(card.requests.filter(r => r.path === '/api/controller')).toEqual([]);
    return;
  }
  await pick(other, 'Plasma');
  await controls(other, 'owned');
  await controls(page, 'other');
  await expect.poll(picked).toBeGreaterThan(3);
  await expect(menu(other)).toHaveAccessibleName(/Plasma/);
  const stopped = original();
  await expect.poll(picked).toBeGreaterThan(6);
  expect(original()).toBe(stopped);
  await page.bringToFront();
  await controls(page, 'other');
  await pick(page, 'Forge');
  await controls(page, 'owned');
  await controls(other, 'other');
  await expect.poll(original).toBeGreaterThan(stopped + 3);
  await expect(menu(page)).toHaveAccessibleName(/Forge/);
  const previous = picked();
  await expect.poll(original).toBeGreaterThan(stopped + 6);
  expect(picked()).toBe(previous);
  expect(writes()).toHaveLength(persistedCount);
  expect(card.requests.filter(r => r.path === '/api/controller')).toEqual([]);
  await page.screenshot({ path: info.outputPath('pattern-handoff.png') });
});

test('a second tab cannot take an old card during the first tab’s pending save', async ({ page }, info) => {
  const { open, card } = board(true, { matchingStrip: true });
  const other = await page.context().newPage();
  let allowSave!: () => void;
  const waiting = new Promise<void>(resolve => { allowSave = resolve; });
  let started = 0;
  try {
    const counters = new Map<Page, number>();
    const sentBy = (sender: Page) => counters.get(sender) || 0;
    for (const sender of [page, other]) sender.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/stream/frame')) {
        counters.set(sender, sentBy(sender) + 1);
      }
    });
    await open(page);
    await open(other);
    await pick(page, 'Ocean');
    await controls(page, 'owned');
    await controls(other, 'other');
    await openMenu(other);
    const takeover = other.getByTestId('controller-take');
    await expect(takeover).toBeEnabled();
    // An ownership receipt can precede playback. Establish who is sending
    // before the save so even a slow first frame cannot skip this proof.
    await expect.poll(() => sentBy(page), { timeout: 14_000 }).toBeGreaterThan(0);
    expect(sentBy(other)).toBe(0);
    await page.route(url => url.hostname === HOST && /^\/api\/(exact\/v1\/)?config$/.test(url.pathname), async route => {
      if (route.request().method() === 'POST') {
        started++;
        await waiting;
      }
      await route.fallback();
    });
    const save = page.getByTestId('pattern-install-on-card');
    await expect(save).toHaveAttribute('data-save-state', 'differs');
    await save.click();
    await expect.poll(() => started).toBe(1);
    await expect(takeover).toBeDisabled({ timeout: 4_000 });
    await expect(other.getByTestId('controller-message')).toContainText('Wait for the save or test to finish.');
    await controls(page, 'owned');
    await other.screenshot({ path: info.outputPath('waiting-for-the-first-save.png') });
    allowSave();
    await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 30_000 });
    expect(started).toBe(1);
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
    // Neither the config nor the exact backup retired this editor. It is
    // still playing on the same boot. Wait for fresh frames, not just the
    // green receipt, before trying to take over from the second window.
    expect(sentBy(other)).toBe(0);
    const priorSends = sentBy(page);
    const savedFrames = card.frames.length;
    await expect.poll(() => Math.min(sentBy(page) - priorSends, card.frames.length - savedFrames),
      { timeout: 14_000 }).toBeGreaterThan(3);
    expect(sentBy(other)).toBe(0);
    await controls(page, 'owned');
    await controls(other, 'other');
    // Keep the viewer’s open menu through both the config and backup reads.
    // Closing it makes Take vanish just as it becomes safe to use.
    await expect(panel(other)).toBeVisible();
    await expect(takeover).toBeEnabled();
    await other.screenshot({ path: info.outputPath('available-after-the-first-save.png') });
    await press(other, 'take');
    await controls(page, 'other');
    await expect(page.getByTestId('piece-status')).not.toHaveAttribute('data-follow', 'follows');
    // The new owner can send its own comp. Count each source so a correct
    // handoff cannot hide an old tab still issuing requests.
    const oldOwnerAtTake = sentBy(page);
    const newOwnerAtTake = sentBy(other);
    await expect.poll(() => sentBy(other), { timeout: 10_000 }).toBeGreaterThan(newOwnerAtTake + 4);
    expect(sentBy(page)).toBe(oldOwnerAtTake);
    await controls(page, 'other');
    await openMenu(other);
    await press(other, 'release');
    // Neither window should resume the other editor’s abandoned preview.
    // A released or replaced controller must deliberately claim again.
    await controls(page, 'view');
    await controls(other, 'view');
    await openMenu(other);
    await expect(other.getByTestId('controller-claim')).toBeEnabled();
    await press(other, 'claim');
    await controls(page, 'other');
    expect(started).toBe(1);
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
  } finally {
    allowSave();
    await other.close();
  }
});

// A compact status can omit the title. Both forms of the same installation
// must put the cable button under the same place on the screen.
for (const width of [1331, 390]) test('a matching card title never moves the USB button at width ' + width, async ({ page }, info) => {
  const { card, open } = board(true, { matchingStrip: true });
  const position = async (name: string) => {
    card.state.projectName = name;
    await open(page, 'card&section=overview');
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1280 });
    await page.getByRole('button', { name: 'Card settings', exact: true }).click({ timeout: 12_000 });
    await expect(page.getByTestId('card-draft-difference')).toContainText('Studio can’t confirm that these copies match.');
    await expect(page.getByTestId('setup-card-project-title')).toContainText(name || 'Installed project');
    await expect(page.getByTestId('find-card-where')).toContainText('This card is connected on Wi-Fi. No USB check for this connection.');
    const cable = page.getByTestId('find-usb-card');
    await expect(cable).toBeVisible();
    await cable.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(name ? 'matching-title.png' : 'pending-title.png') });
    return cable.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return [Math.round(rect.x + window.scrollX), Math.round(rect.y + window.scrollY), Math.round(rect.height)];
    });
  };
  const pending = await position('');
  await page.goto('about:blank');
  await card.drainReplies();
  await page.unrouteAll({ behavior: 'wait' });
  const matched = await position('Mandala Test');
  expect(matched).toEqual(pending);
  await expect(page.getByTestId('setup-card-project-title')).toContainText('Mandala Test');
  expect(card.requests.filter(r => r.method === 'POST' && persisted(r.path))).toEqual([]);
});

test('the same tile after a reload previews the unsent comp only after a new press', async ({ page }, info) => {
  const { card, open } = board(true, { matchingStrip: true });
  const cell = page.getByTestId('comp-cell-c1-whole');
  const status = page.getByTestId('piece-status');
  const writes = () => card.requests.filter(r => r.method === 'POST' && persisted(r.path));
  await open(page);
  await controls(page, 'free');
  await pick(page, 'Plasma');
  await controls(page, 'owned');
  await expect.poll(() => card.frames.length, { timeout: 9_000 }).toBeGreaterThan(3);
  await expect.poll(() => page.evaluate(() => JSON.stringify(
    JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.layout?.groupings || {},
  ).includes('plasma'))).toBe(true);
  expect(writes()).toEqual([]);

  // Reload cannot turn an unsaved draft into a write or a preview. After
  // that, shorten the quiet period to expose an accidental new save.
  await page.addInitScript(() => { (window as any).__LW_KEEP_QUIET_MS_FOR_TEST__ = 900; });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(menu(page)).toHaveAttribute('data-card-id', ID);
  await controls(page, 'free');
  await expect(cell).toHaveAttribute('data-swatch-id', 'plasma');
  const start = card.frames.length;
  await expect(status).toHaveAttribute('data-follow', 'viewing');
  await expect(page.getByTestId('pattern-tile-plasma')).toBeVisible();
  await page.screenshot({ path: info.outputPath('reload-held.png') });
  expect(card.frames.length).toBe(start);
  await pick(page, 'Plasma');
  await expect.poll(() => card.frames.length, { timeout: 9_000 }).toBeGreaterThan(start + 2);
  await controls(page, 'owned');
  await expect(status).toHaveAttribute('data-follow', 'follows');
  const replaying = card.frames.length;
  await page.waitForTimeout(1_800);
  expect(card.frames.length).toBeGreaterThan(replaying);
  await expect(cell).toHaveAttribute('data-swatch-id', 'plasma');
  expect(writes()).toEqual([]);
  await page.screenshot({ path: info.outputPath('same-tile-resumed.png') });
});

test('controller unavailable on an occupied card leaves Patterns and Layout as drafts with no takeover', async ({ page, browser }, info) => {
  const { open, card, guard } = board();
  const viewer = await independent(browser, info);
  try {
    await open(page);
    await openMenu(page, 'Stage PC');
    await press(page, 'claim');
    guard.critical = true;
    await open(viewer, 'layout');
    await openMenu(viewer);
    await expect(viewer.getByTestId('controller-take')).toBeDisabled();
    await viewer.screenshot({ path: info.outputPath('busy-controller.png') });
    await dismiss(viewer);
    await viewer.getByRole('button', { name: 'Patterns', exact: true }).first().click();
    await pick(viewer, 'Forge');
    expect(guard.visits.filter(v => v.action === 'take')).toEqual([]);
    expect(guard.status(card.state).label).toContain('Stage PC');
  } finally {
    guard.critical = false;
    await viewer.context().close();
  }
});

test('What plays identifies the active editor and stays a draft after another computer takes over', async ({ page, browser }, info) => {
  const { card, guard, open } = board();
  const viewer = await independent(browser, info);
  const what = (p: Page) => p.getByTestId('what-plays-panel');
  const status = (p: Page) => what(p).getByTestId('what-plays-source');
  try {
    await open(page);
    await controls(page, 'free');
    await openMenu(page, 'Workbench');
    await pick(page, 'Forge');
    await controls(page, 'owned');
    await page.getByTestId('what-plays').click();
    await expect(status(page)).toHaveText('Sending from Patterns', { timeout: 10_000 });
    // Public labels may lag until the next renewal. They must identify the
    // accepted look, without exposing the grant or another window's draft.
    await expect.poll(() => guard.status(card.state).source, { timeout: 12_000 }).toContain('Forge');
    await open(viewer);
    await controls(viewer, 'other');
    await viewer.getByTestId('what-plays').click();
    await expect(status(viewer)).toContainText(/Draft.*Workbench.*has control/);
    await expect(what(viewer).getByTestId('what-plays-reported')).toContainText(/Patterns.*By GPIO.*Forge/);
    await expect(what(viewer).getByTestId('what-plays-coverage')).toContainText('Fire');
    await viewer.screenshot({ path: info.outputPath('what-plays-viewer.png') });
    await what(viewer).getByRole('button', { name: 'Close What plays' }).click();
    await openMenu(viewer, 'Installation');
    await expect(viewer.getByTestId('controller-owner')).toContainText(/Workbench.*Patterns.*By GPIO.*Forge/);
    await expect(panel(viewer).getByTestId('controller-row')).toContainText('Mandala Test');
    await viewer.screenshot({ path: info.outputPath('controller-showing-forge.png') });
    await press(viewer, 'take');
    const after = guard.visits.length;
    await pick(viewer, 'Ocean');
    await viewer.getByTestId('what-plays').click();
    await expect(status(viewer)).toHaveText('Sending from Patterns', { timeout: 11_000 });
    await expect.poll(() => guard.status(card.state).source, { timeout: 12_000 }).toContain('Ocean');
    await expect(status(page)).toContainText('Draft', { timeout: 12_000 });
    await expect(status(page)).not.toContainText('Sending');
    await expect(what(page).getByTestId('what-plays-reported')).toContainText(/Patterns.*By GPIO.*Ocean/, { timeout: 18_000 });
    await expect(what(page).getByTestId('what-plays-coverage')).toContainText('Forge');
    await page.screenshot({ path: info.outputPath('what-plays-demoted.png') });
    await what(page).getByRole('button', { name: 'Close What plays' }).click();
    await openMenu(page);
    await expect(page.getByTestId('controller-owner')).toContainText(/Installation.*Patterns.*By GPIO.*Ocean/, { timeout: 20_000 });
    await expect(page.getByTestId('controller-owner')).not.toContainText('Forge');
    await page.screenshot({ path: info.outputPath('controller-showing-ocean.png') });
    await expect(panel(page).getByTestId('controller-row')).toContainText(ID);
    await expect(panel(page).getByTestId('controller-row')).toHaveAttribute('data-owned', 'false');
    expect(guard.visits.slice(after).filter(v => v.status === 200 && (v.label.includes('Workbench') || persisted(v.path)))).toEqual([]);
    expect(guard.status(card.state).label).toContain('Installation');
  } finally {
    await viewer.context().close();
  }
});

for (const legacy of [true, false]) {
  test('fresh starts retire the previous idle document and do not replay it: ' + (legacy ? 'local browser' : 'card controller'), async ({ page }, info) => {
    const { guard, card, open } = board(legacy);
    await open(page);
    await controls(page, 'free');
    await openMenu(page, 'Reload desk');
    await press(page, 'claim');
    for (const [round, pattern] of ['Ocean', 'Plasma'].entries()) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(menu(page)).toHaveAttribute('data-card-id', ID, { timeout: 22_000 });
      // Do not let a stale 15 s grant silently expire and call the reload a pass.
      await expect(menu(page)).toHaveAttribute('data-state', 'free', { timeout: 3500 });
      if (!legacy) {
        expect(guard.status(card.state).active).toBe(false);
        expect(guard.visits.filter(v => v.action === 'release' && v.status === 200)).toHaveLength(round + 1);
        expect(guard.visits.filter(v => v.action === 'take')).toHaveLength(0);
        expect(guard.visits.filter(v => v.action === 'claim')).toHaveLength(round + 1);
      }
      await page.screenshot({ path: info.outputPath('ready-after-reload-' + round + '.png') });
      await pick(page, pattern);
      await controls(page, 'owned');
      await page.getByTestId('what-plays').click();
      await expect(page.getByTestId('what-plays-source')).toHaveText('Sending from Patterns', { timeout: 12_000 });
      if (!legacy) expect(guard.status(card.state).label).toContain('Reload desk');
      await page.getByTestId('what-plays-panel').getByRole('button', { name: 'Close What plays' }).click();
    }
    expect(card.requests.filter(r => r.method === 'POST' && persisted(r.path))).toHaveLength(0);
  });
}

test('two simultaneous claims accept a single owner and a delayed old request cannot replace the winner', async ({ page, browser }, info) => {
  const { card, guard, open } = board();
  const stage = await independent(browser, info);
  try {
    await Promise.all([open(page), open(stage)]);
    await Promise.all([controls(page, 'free'), controls(stage, 'free')]);
    await Promise.all([openMenu(page, 'Studio desk'), openMenu(stage, 'Stage')]);
    // Keep the first contender in flight while a second, independent window plays.
    let release!: () => void;
    let waiting = false;
    const delay = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.hostname === HOST && url.pathname === '/api/controller', async route => {
      if (route.request().method() === 'POST' && !waiting) {
        waiting = true;
        await delay;
      }
      await route.fallback();
    });
    try {
      await page.getByTestId('controller-claim').click();
      await expect.poll(() => waiting).toBe(true);
      await press(stage, 'claim');
    } finally { release(); }
    await expect.poll(() => guard.visits.filter(v => v.action === 'claim').length).toBe(2);
    const attempts = guard.visits.filter(v => v.action === 'claim');
    expect(attempts.map(v => v.status)).toEqual([200, 409]);
    expect(attempts.at(-1)?.reason).toBe('controller-changed');
    await expect(menu(page)).not.toHaveAttribute('data-state', 'owned');
    await expect(page.getByTestId('controller-owner')).toContainText('Stage', { timeout: 17_000 });
    await page.screenshot({ path: info.outputPath('claim-race.png') });
    expect(guard.status(card.state).label).toContain('Stage');
    expect(guard.visits.filter(v => v.action === 'take' || persisted(v.path))).toHaveLength(0);
  } finally { await stage.context().close(); }
});

test('a window that was offline past expiry watches the new controller when its Wi-Fi returns', async ({ page, browser }, info) => {
  test.setTimeout(110_000);
  const { card, guard, open } = board();
  const stage = await independent(browser, info);
  let absent = false;
  let dropped = 0;
  let resumed = 0;
  try {
    await open(page);
    await controls(page, 'free');
    await openMenu(page, 'Desk');
    await pick(page, 'Forge');
    await controls(page, 'owned');
    await expect.poll(() => guard.status(card.state).source, { timeout: 12_000 }).toContain('Forge');
    await open(stage);
    await controls(stage, 'other');
    await openMenu(stage, 'Stage');
    await expect(stage.getByTestId('controller-owner')).toContainText('Desk');
    // Drop only the link to this practice card. The project and library
    // stay mounted on both machines. Use the entire normal lease interval.
    absent = true;
    await page.route(url => url.hostname === HOST, route => {
      if (absent) {
        dropped++;
        return route.abort('connectionrefused');
      }
      if (route.request().method() === 'GET') resumed++;
      return route.fallback();
    });
    await expect.poll(() => dropped, { timeout: 8_000 }).toBeGreaterThan(0);
    await expect.poll(() => guard.status(card.state).active, { timeout: 20_000 }).toBe(false);
    await expect(menu(stage)).toHaveAttribute('data-state', 'free', { timeout: 12_000 });
    await expect(menu(page)).not.toHaveAttribute('data-state', 'owned');
    await press(stage, 'claim');
    await pick(stage, 'Ocean');
    await expect.poll(() => guard.status(card.state).source, { timeout: 14_000 }).toContain('Ocean');
    const after = guard.visits.length;
    const generation = guard.status(card.state).generation;
    absent = false;
    await page.bringToFront();
    await expect.poll(() => resumed, { timeout: 21_000 }).toBeGreaterThan(0);
    await expect(menu(page)).toHaveAttribute('data-state', 'other', { timeout: 15_000 });
    await page.getByTestId('what-plays').click();
    const panel = page.getByTestId('what-plays-panel');
    await expect(panel.getByTestId('what-plays-source')).toContainText('Stage');
    await expect(panel.getByTestId('what-plays-reported')).toContainText('Ocean', { timeout: 12_000 });
    await expect(panel.getByTestId('what-plays-coverage')).toContainText('Forge');
    await page.screenshot({ path: info.outputPath('after-wifi-return.png') });
    await expect.poll(() => guard.visits.slice(after).some(v => v.label.includes('Stage') && v.status === 200 && v.action === 'renew'),
      { timeout: 8000 }).toBe(true);
    const final = guard.status(card.state);
    expect(final.generation).toBe(generation);
    expect(final.label).toContain('Stage');
    expect(final.source).toContain('Ocean');
    expect(guard.visits.slice(after).filter(v => v.status === 200 &&
      (['take', 'claim', 'release'].includes(v.action) || v.path.endsWith('/stream/stop') || persisted(v.path)))).toEqual([]);
    expect(guard.visits.filter(v => ['take', 'claim'].includes(v.action) && v.status === 200).map(v => v.action))
      .toEqual(['claim', 'claim']);
  } finally {
    absent = false;
    await stage.context().close();
  }
});

test('a reboot during a pending claim cannot silently reacquire on a new boot', async ({ page }, info) => {
  const { card, guard, open } = board();
  await open(page);
  await controls(page, 'free');
  await openMenu(page, 'Front desk');
  card.answerAfter('/api/controller', 1200);
  await page.getByTestId('controller-claim').click();
  await expect.poll(() => card.requests.some(r => r.method === 'POST' && r.path === '/api/controller')).toBe(true);
  card.reboot();
  await expect.poll(() => guard.visits.filter(v => v.action === 'claim').length).toBe(1);
  expect(guard.visits.filter(v => v.action === 'claim').map(v => v.reason)).toEqual(['binding-changed']);
  await expect(menu(page)).not.toHaveAttribute('data-state', 'owned');
  await page.screenshot({ path: info.outputPath('stale-boot.png') });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await controls(page, 'free');
  expect(guard.status(card.state).active).toBe(false);
  expect(guard.visits.filter(v => v.action === 'claim' || v.action === 'take')).toHaveLength(1);
  expect(card.requests.filter(r => r.method === 'POST' && persisted(r.path))).toEqual([]);
  await openMenu(page);
  await press(page, 'claim');
  await expect.poll(() => guard.status(card.state).active).toBe(true);
  await press(page, 'release');
  await expect.poll(() => guard.status(card.state).active).toBe(false);
});
