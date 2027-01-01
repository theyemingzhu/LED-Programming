// Pieces of a place as one wall: the row of buttons (All, 1, 2, 3) in "All
// together", and the maker's full screen wall view (`wall=<place id>`).
// Contract: docs/place-set.md. Three square pieces of 400 lights, and a tree
// with a round mandala, each piece on its own practice card.
import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './studioTest';

import { LibraryFixture, portable } from './harness/libraryFixture';
import { createPracticeCard } from './harness/practiceTiming';
import { cardState } from './harness/cardStates';
import { mandalaProject, treeProject } from './harness/wallShapes.js';
import { ControllerGuard } from './harness/controllerGuard';

test.describe.configure({ timeout: 150000 });

const LOOKS = [{ id: 'ember', label: 'Ember' }, { id: 'ocean', label: 'Ocean' }, { id: 'aurora', label: 'Aurora' }, { id: 'plasma', label: 'Plasma' }];

// A square traced by 400 lights, starting at its top left corner.
function squareProject(name: string) {
  const project = portable(name) as any;
  const side = 300;
  const pixels = Array.from({ length: 400 }, (_, index) => {
    const edge = Math.floor(index / 100); const along = ((index % 100) / 100) * side;
    return [{ x: along, y: 0 }, { x: side, y: along }, { x: side - along, y: side }, { x: 0, y: side - along }][edge];
  });
  project.layout.strips = [{ id: 'square', name: 'Square', pixels, pts: pixels, pixelCount: 400 }];
  return project;
}

const SQUARES = ['Lotus', 'Tree', 'Rings'].map(name => ({ name, project: squareProject(name) }));
// One hex digit, so a wall may have up to 16 cards.
const cardIdAt = (position: number) => `lw-0123456789b${position.toString(16)}`;
const NAMES = ['Lotus', 'Tree', 'Mandala', 'Rings', 'Fern', 'Moon', 'River', 'Star', 'Shell', 'Leaf', 'Wave', 'Dune'];
const squares = (count: number) => NAMES.slice(0, count).map(name => ({ name, project: squareProject(name) }));
const TREE_AND_MANDALA = [{ name: 'Tree', project: treeProject() }, { name: 'Mandala', project: mandalaProject() }];

async function wallFixture(page: Page, role: 'owner' | 'worker' | 'customer', { sharedClock = false, made = SQUARES as { name: string; project: any }[] } = {}) {
  const fixture = new LibraryFixture(role === 'customer' ? 'customer' : role, role === 'owner' ? undefined : 'person@example.test');
  if (role !== 'owner') fixture.addAccount('person', role, { displayName: 'Person', mustChangePassword: false });
  const place = fixture.seedPlace('Austin wall');
  const cards = made.map(({ name, project: drawing }, position) => {
    const cardId = cardIdAt(position);
    const project = fixture.seed(name, { revisions: [drawing] });
    const artwork = fixture.seedArtwork({ name, placeId: place.id, projectId: project.id, cardId, position, publishedRevision: 1, installedRevision: 1, cardHostname: `${cardId}.local`, cardAddress: `192.168.1.${30 + position}` });
    if (role === 'customer') fixture.grantArtworks('person', { artworkId: artwork.id });
    return createPracticeCard({
      ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: LOOKS, currentIndex: 0, currentId: LOOKS[0].id, sharedClock,
    } as any, { cardId }).card;
  });
  await fixture.install(page);
  for (const [index, card] of cards.entries()) await card.install(page, [`${cardIdAt(index)}.local`, `192.168.1.${30 + index}`]);
  return { fixture, cards, place };
}

const controls = (card: any) => card.requests.filter((request: any) => request.path === '/api/control' && request.method === 'POST');
const found = (page: Page) => expect(page.getByTestId('place-panel').getByTestId('place-chooser')).toBeVisible({ timeout: 30000 });
const choice = (view: Locator, name: string) => view.getByTestId('place-chooser').getByRole('radio', { name, exact: true });
const order = (page: Page) => page.getByTestId('wall-card').locator('strong').allTextContents();

async function openPanel(page: Page) {
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'All together' }).click();
  await found(page);
  return page.getByTestId('place-panel');
}

test('opening group control details identifies both firmware builds and boots without taking control', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA });
  cards.forEach((card, i) => {
    card.state.bootId = 'boot-0012abe' + i + '-123456789abc';
    card.state.buildNumber = 3500 + i;
  });
  const panel = await openPanel(page);
  const list = panel.getByTestId('place-controllers');
  await list.getByText('Who has control?', { exact: true }).click();
  for (const [i, card] of cards.entries()) {
    const row = list.locator('[data-card-id="' + cardIdAt(i) + '"]');
    await expect(row).toContainText('Firmware build ' + (3500 + i) + ' · Boot 0012ABE' + i);
    await expect(row).not.toContainText('123456789abc');
    await expect(row.getByTestId('status-samples')).toContainText(/This tab · \d+ status reading/);
    const output = row.getByTestId('output-samples');
    await expect(output).toContainText('Last output sample · 60 fps · local');
    await output.scrollIntoViewIfNeeded();
    await expect(output).toBeInViewport();
    await expect(output).toContainText('0 at zero fps');
    await expect(output).not.toContainText('loop');
    expect(controls(card)).toEqual([]);
  }
  cards[0].state.bootId = 'boot-abcddcba-123456789abc';
  await panel.getByRole('button', { name: 'Look again' }).click();
  const first = list.locator('[data-card-id="' + cardIdAt(0) + '"]');
  await expect(first).toContainText('Boot ABCDDCBA');
  await expect(first.getByTestId('status-samples')).toContainText('Longest gap');
  await expect(first.getByTestId('status-samples')).toContainText('1 boot change');
  await expect(list.locator('[data-card-id="' + cardIdAt(1) + '"]')).not.toContainText('boot change');
  expect(cards.map(controls)).toEqual([[], []]);
});

async function openCustomerPanel(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  return page.getByTestId('place-panel');
}

async function openWall(page: Page, placeId: string, count = 3) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#screen=layout&home=artworks&wall=${placeId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('wall-found')).toHaveText(`${count} of ${count} found`, { timeout: 30000 });
  return page.getByTestId('wall-view');
}

for (const role of ['owner', 'worker'] as const) test('unpublished assigned artwork has a wall preview for the ' + role, async ({ page }, info) => {
  const { cards, place, fixture } = await wallFixture(page, role, { made: TREE_AND_MANDALA });
  for (const artwork of fixture.artworks.values()) {
    artwork.installedRevision = artwork.publishedRevision = null;
  }
  const wall = await openWall(page, place.id, 2);
  await expect(wall.getByTestId('wall-card').nth(0)).toContainText('554 lights · found');
  await expect(wall.getByTestId('wall-card').nth(1)).toContainText('300 lights · found');
  await expect.soft(wall.locator('.wall-piece:not([data-placeholder])')).toHaveCount(2, { timeout: 4_000 });
  await page.screenshot({ path: info.outputPath('assigned-wall-' + role + '.png') });
  expect(Array.from(fixture.artworks.values(), a => [a.installedRevision, a.publishedRevision])).toEqual([[null, null], [null, null]]);
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
});

test('All shows the pressed look as pending until both cards confirm it', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const view = await openPanel(page);
  const looks = view.getByTestId('wall-looks');
  const ocean = looks.getByRole('button', { name: 'Ocean', exact: true });
  const summary = view.getByTestId('place-control-summary');
  const sent = () => cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId));
  const release = cards[1].holdNextReply('/api/control');
  try {
    await ocean.click();
    await expect.poll(sent).toEqual([['ocean'], ['ocean']]);
    await expect(ocean).toHaveAttribute('aria-busy', 'true', { timeout: 1_000 });
    await expect(looks.locator('[aria-busy="true"]')).toHaveCount(1);
    await expect(ocean).toHaveAttribute('aria-pressed', 'false');
    await expect(ocean).toBeDisabled();
    await expect(summary).not.toContainText('2 accepted · 2 verified');
  } finally {
    release();
  }
  await expect(summary).toContainText('2 accepted · 2 verified');
  await expect(looks.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(ocean).toHaveAttribute('aria-pressed', 'true');
  expect(sent()).toEqual([['ocean'], ['ocean']]);
});

test('returning to All after a successful solo change shows status until the next group command', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const view = await openPanel(page);
  const summary = view.getByTestId('place-control-summary');
  const play = (name: string) => view.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  const sent = () => cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId));
  await play('Ocean');
  await expect(summary).toContainText('2 accepted · 2 verified');
  await view.getByRole('button', { name: 'Look again' }).click();
  await expect(summary).toHaveText('2 discovered · 2 available · Status only');
  await choice(view, '2, Right, Mandala').click();
  await play('Aurora');
  await expect(view.getByTestId('place-sentence')).toContainText('Changed on Mandala');
  expect(sent()).toEqual([['ocean'], ['ocean', 'aurora']]);
  await choice(view, 'All').click();
  await expect(summary).toHaveText('2 discovered · 2 available · Status only');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'aurora']);
  expect(sent()).toEqual([['ocean'], ['ocean', 'aurora']]);
  await play('Plasma');
  await expect(summary).toContainText('2 accepted · 2 verified');
  expect(sent()).toEqual([['ocean', 'plasma'], ['ocean', 'aurora', 'plasma']]);
});

for (const surface of ['panel', 'wall'] as const) {
  test('a group refresh shows status, keeps the playing look and sends nothing in the ' + surface, async ({ page }) => {
    const { place, cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
    const view = surface === 'panel' ? await openPanel(page) : await openWall(page, place.id, 2);
    const summary = view.getByTestId('place-control-summary');
    const requests = () => cards.map(card => controls(card).map(r => r.body.patternId));
    const ocean = view.getByTestId('wall-looks').getByRole('button', { name: 'Ocean', exact: true });
    const checked = '2 discovered · 2 available · Status only';
    await expect(summary).toHaveText(checked);
    expect(requests()).toEqual([[], []]);
    await ocean.click();
    await expect(summary).toContainText('2 accepted · 2 verified');
    expect(requests()).toEqual([['ocean'], ['ocean']]);
    await view.getByRole('button', { name: 'Look again' }).click();
    await expect(summary).toHaveText(checked);
    await expect(ocean).toHaveAttribute('aria-pressed', 'true');
    expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean']);
    expect(requests()).toEqual([['ocean'], ['ocean']]);
  });
}

async function wallWithStagePC(page: Page) {
  const { cards, place } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const guards = cards.map(card => card.state.controllerGuard = new ControllerGuard());
  const [left, right] = cards;
  const external = (action: 'claim' | 'release') => {
    const s = right.state;
    const before = guards[1].status(s);
    const answer = guards[1].handle(s, '/api/controller', { action, cardId: s.cardId, bootId: s.bootId,
      expectedProjectHead: s.projectStore?.head || s.projectFingerprint || '', expectedGeneration: before.generation,
      controllerId: 'practice-other-stage-0001', label: 'Stage PC', screen: 'Patterns' }, {}, () => {
        throw Error('A controller message must not reach playback');
      }, () => {});
    expect(answer.status).toBe(200);
  };
  const stageLook = () => {
    external('claim');
    right.state.currentId = 'plasma';
    right.state.currentIndex = LOOKS.findIndex(look => look.id === right.state.currentId);
  };
  // A prior discovery GET can finish during the click. Associate the
  // evidence with a newly issued request after the remote change.
  const readMandala = async () => {
    const request = await page.waitForRequest(request => {
      const url = new URL(request.url());
      return request.method() === 'GET' && url.pathname === '/api/status'
        && [cardIdAt(1) + '.local', '192.168.1.31'].includes(url.hostname);
    }, { timeout: 10_000 });
    const response = await request.response();
    expect(response?.ok()).toBe(true);
    return response?.json();
  };
  return { cards, place, guards, left, right, external, stageLook, readMandala };
}

test('All respects a second computer and never silently sends to an incomplete group', async ({ page }, info) => {
  const { cards, guards, left, right, external, stageLook, readMandala } = await wallWithStagePC(page);
  const panel = await openPanel(page);
  const title = panel.getByTestId('place-sentence');
  const summary = panel.getByTestId('place-control-summary');
  const play = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(guards.map((guard, i) => guard.status(cards[i].state).active)).toEqual([false, false]);
  // This acquisition happens after discovery, not before opening the dialog.
  external('claim');
  await play('Ocean');
  await expect(title).toContainText('No change sent.');
  await expect(title).toContainText('Stage PC controls Mandala');
  await expect(summary).toHaveText('2 discovered · 1 available · 0 accepted · 0 verified');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
  expect(guards[0].status(left.state).active).toBe(false);
  await page.screenshot({ path: info.outputPath('group-viewer.png') });
  await panel.getByRole('button', { name: 'Play on available pieces' }).click();
  await expect(title).toContainText('Changed on 1 of 2.');
  await expect(title).toContainText('Stage PC controls Mandala');
  await expect(summary).toHaveText('2 discovered · 1 available · 1 accepted · 1 verified');
  expect(cards.map(card => controls(card).map(r => r.body.patternId))).toEqual([['ocean'], []]);
  expect(guards[1].status(right.state).label).toBe('Stage PC');
  await choice(panel, '2, Right, Mandala').click();
  await play('Plasma');
  await expect(title).toContainText('Stage PC controls Mandala');
  expect(controls(right)).toHaveLength(0);
  expect(guards[1].visits.filter(v => v.action === 'take')).toEqual([]);
  external('release');
  await choice(panel, 'All').click();
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(controls(right)).toHaveLength(0);
  await play('Aurora');
  await expect(title).toContainText('Changed on 2 of 2.');
  await expect(summary).toHaveText('2 discovered · 2 available · 2 accepted · 2 verified');
  expect(cards.map(card => card.state.currentId)).toEqual(['aurora', 'aurora']);
  expect(cards.map(card => controls(card).filter(req => req.body.patternId).map(r => r.body.patternId)))
    .toEqual([['ocean', 'aurora'], ['aurora']]);
  await page.screenshot({ path: info.outputPath('group-recovered.png') });

  // The member was free when its button appeared. A second controller
  // can acquire it just before the operator tries to bring it back.
  const list = panel.getByTestId('place-controllers');
  await list.getByText('Who has control?', { exact: true }).click();
  const member = list.locator('[data-card-id="' + cardIdAt(1) + '"]');
  await member.getByTestId('controller-row-release').click();
  const take = member.getByRole('button', { name: /Take control/ });
  await expect(take).toBeEnabled();
  // The other computer also changes the look before our rejoin reads
  // status. Discovery and the last successful All still said Aurora.
  stageLook();
  const [fresh] = await Promise.all([readMandala(), take.click()]);
  expect(fresh).toMatchObject({ cardId: cardIdAt(1), bootId: right.state.bootId, currentLookId: 'plasma',
    controller: { label: 'Stage PC' } });
  await expect(title).toContainText('Stage PC controls Mandala');
  await expect(member).toContainText('Stage PC');
  await expect(take).toHaveCount(0);
  await expect(summary).toContainText('1 available · 0 accepted · 0 verified');
  expect(guards[1].visits.filter(v => v.action === 'take')).toEqual([]);
  expect(guards[1].status(right.state).label).toBe('Stage PC');
  expect(cards.map(card => controls(card).filter(req => req.body.patternId).map(r => r.body.patternId)))
    .toEqual([['ocean', 'aurora'], ['aurora']]);
  await page.screenshot({ path: info.outputPath('handoff-peer.png') });
  await expect(panel.getByTestId('place-playing')).toHaveText('Mandala · Look not confirmed');
  const aurora = panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora', exact: true });
  await expect(aurora).toHaveAttribute('aria-pressed', 'false');
  const rightRow = panel.getByTestId('place-row').filter({ hasText: 'Mandala' });
  await expect(rightRow).toContainText('Look not confirmed');
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(rightRow).toContainText('Plasma');
  await expect(panel.getByTestId('place-row').filter({ hasText: 'Tree' })).toContainText('Aurora');
  await expect(aurora).toHaveAttribute('aria-pressed', 'false');
  expect(cards.map(card => controls(card).filter(req => req.body.patternId).map(r => r.body.patternId)))
    .toEqual([['ocean', 'aurora'], ['aurora']]);
});

test('a blocked All press on the full wall retires the old shared look after a peer change', async ({ page }, info) => {
  const { cards, place, guards, right, stageLook, readMandala } = await wallWithStagePC(page);
  const wall = await openWall(page, place.id, 2);
  const option = (name: string) => wall.getByTestId('wall-looks').getByRole('button', { name, exact: true });
  const summary = wall.getByTestId('place-control-summary');
  await expect(option('Ember')).toHaveAttribute('aria-pressed', 'true');
  stageLook();
  const [fresh] = await Promise.all([readMandala(), option('Ocean').click()]);
  expect(fresh).toMatchObject({ cardId: cardIdAt(1), bootId: right.state.bootId, currentLookId: 'plasma',
    controller: { label: 'Stage PC' } });
  await expect(summary).toHaveText('2 discovered · 1 available · 0 accepted · 0 verified');
  await expect(wall.getByTestId('wall-sentence')).toContainText('Stage PC controls Mandala');
  expect(cards.map(controls)).toEqual([[], []]);
  await page.screenshot({ path: info.outputPath('wall-peer-changed.png') });
  await expect(option('Ember')).toHaveAttribute('aria-pressed', 'false');
  await expect(option('Ocean')).toHaveAttribute('aria-pressed', 'false');
  await expect(wall.getByTestId('wall-card').nth(1)).toContainText('Look not confirmed');
  await expect(wall.getByTestId('wall-card').nth(0)).not.toContainText('Look not confirmed');
  await wall.getByRole('button', { name: 'Look again' }).click();
  await expect(wall.getByTestId('wall-card').nth(1)).not.toContainText('Look not confirmed');
  await expect(option('Ember')).toHaveAttribute('aria-pressed', 'false');
  expect(guards[1].status(right.state).label).toBe('Stage PC');
  expect(cards.map(controls)).toEqual([[], []]);
});

for (const previous of ['off', 'studio'] as const) test('a peer change retires the old ' + previous + ' report without sending anything', async ({ page }, info) => {
  const { cards, right, stageLook, readMandala } = await wallWithStagePC(page);
  if (previous === 'off') right.state.currentId = 'blackout';
  else {
    const { response } = await right.handleBridge('status', {});
    right.refuse('/api/status', { status: 200, times: Infinity, body: {
      ...(response as object), streaming: true, studioStream: true, frameSource: 'studio',
    } });
  }
  const panel = await openPanel(page);
  const sentence = panel.getByTestId('place-playing');
  const member = panel.getByTestId('place-row').filter({ hasText: 'Mandala' });
  await expect(sentence).toContainText(previous === 'off' ? 'Mandala is off' : 'Mandala · Studio stream');
  if (previous === 'studio') right.refuse('/api/status', { status: 200, times: 0 });
  stageLook();
  const [fresh] = await Promise.all([
    readMandala(), panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean', exact: true }).click(),
  ]);
  expect(fresh).toMatchObject({ cardId: cardIdAt(1), bootId: right.state.bootId, currentLookId: 'plasma',
    streaming: false, controller: { label: 'Stage PC' } });
  await expect(panel.getByTestId('place-sentence')).toContainText('Stage PC controls Mandala');
  await expect(panel.getByTestId('place-control-summary')).toHaveText('2 discovered · 1 available · 0 accepted · 0 verified');
  expect(cards.map(controls)).toEqual([[], []]);
  await page.screenshot({ path: info.outputPath('prior-' + previous + '.png') });
  await expect(sentence).toHaveText('Mandala · Look not confirmed');
  await expect(member).toContainText('Look not confirmed');
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(member).toContainText('Plasma');
  expect(cards.map(controls)).toEqual([[], []]);
});

test('a covering Studio stream is separate from the installed look in both views until Look again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA });
  const tree = cards[0].state;
  cards[0].refuse('/api/status', { status: 200, times: Infinity, body: {
    cardId: tree.cardId, bootId: tree.bootId, currentPatternId: 'ember', currentLookId: 'ember',
    streaming: true, studioStream: true, frameSource: 'studio',
  } });
  const panel = await openPanel(page);
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await expect(panel.getByTestId('place-playing')).toHaveText('Tree · Studio stream · card look Ember');
  await expect(panel.getByTestId('place-row').filter({ hasText: 'Tree' })).toContainText('Studio stream · card look Ember');
  await expect(panel.getByTestId('wall-looks').getByRole('button', { name: 'Ember' })).toHaveAttribute('aria-pressed', 'false');
  await panel.getByTestId('place-open-wall').click();
  const wall = page.getByTestId('wall-view');
  await expect(wall.getByTestId('wall-found')).toHaveText('2 of 2 found');
  await expect(wall.getByTestId('wall-card').first()).toContainText('Studio stream · card look Ember');
  const ember = wall.getByTestId('wall-looks').getByRole('button', { name: 'Ember' });
  await expect(ember).toHaveAttribute('aria-pressed', 'false');
  cards[0].refuse('/api/status', { status: 200, times: 0 });
  await wall.getByRole('button', { name: 'Look again' }).click();
  await expect(ember).toHaveAttribute('aria-pressed', 'true');
  await expect(wall.getByTestId('wall-card').first()).not.toContainText('Studio stream');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
});

for (const lease of [false, true]) test('Rejoin a released group member without a reload ' + (lease ? 'with a card lease' : 'in this browser'), async ({ page }, info) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  if (lease) for (const card of cards) card.state.controllerGuard = new ControllerGuard();
  const panel = await openPanel(page);
  const list = panel.getByTestId('place-controllers');
  const summary = panel.getByTestId('place-control-summary');
  const row = (i: number) => list.locator('[data-card-id="' + cardIdAt(i) + '"]');
  const play = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  const sent = () => cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId));
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await play('Ocean');
  await expect(summary).toContainText('2 accepted · 2 verified');
  await list.getByText('Who has control?', { exact: true }).click();
  await row(1).getByTestId('controller-row-release').click();
  await expect(row(1)).toHaveAttribute('data-owned', 'false');
  await expect(row(0)).toHaveAttribute('data-owned', 'true');
  if (!lease) {
    await panel.getByRole('button', { name: 'Look again' }).click();
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
    await expect(row(1)).toHaveAttribute('data-owned', 'false');
  }
  await play('Aurora');
  await expect(panel.getByTestId('place-sentence')).toContainText('Take control of Mandala first.');
  await expect(summary).toContainText('1 available · 0 accepted · 0 verified');
  expect(sent()).toEqual([['ocean'], ['ocean']]);
  const take = row(1).getByRole('button', { name: /Take control/ });
  await expect(take).toBeEnabled({ timeout: 3000 });
  await page.screenshot({ path: info.outputPath('released-member.png') });
  await take.click();
  await expect(row(1)).toHaveAttribute('data-owned', 'true');
  await expect(row(0)).toHaveAttribute('data-owned', 'true');
  await expect(summary).toContainText('2 available · 0 accepted · 0 verified');
  await expect(panel.getByTestId('place-sentence')).not.toContainText('Take control of Mandala first.');
  await expect(panel.getByTestId('place-run-available')).toHaveCount(0);
  expect(sent()).toEqual([['ocean'], ['ocean']]);
  await play('Aurora');
  await expect(summary).toContainText('2 accepted · 2 verified');
  expect(sent()).toEqual([['ocean', 'aurora'], ['ocean', 'aurora']]);
});

test('All starts both installed looks and their clocks in one exact command per card', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  cards.forEach((card, i) => {
    card.state.controllerGuard = new ControllerGuard();
    card.state.lookWithClockIds = ['ocean', 'plasma'];
    card.state.projectFingerprint = (i ? 'b' : 'a').repeat(64);
    card.state.projectStore = { projectId: card.state.projectId, head: (i ? 'd' : 'c').repeat(64), text: '{}' };
  });
  const panel = await openPanel(page);
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  const sentence = panel.getByTestId('place-sentence');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
  for (const [i, name] of ['Ocean', 'Plasma'].entries()) {
    await panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
    await expect(panel.getByTestId('place-control-summary')).toHaveText('2 discovered · 2 available · 2 accepted · 2 verified');
    await expect(sentence).toContainText('Changed on 2 of 2. Playing left to right.');
    await expect(panel.getByTestId('place-playing')).toHaveText('Playing ' + name + ' on every piece');
    for (const card of cards) {
      const sent = controls(card);
      expect(sent).toHaveLength(i + 1);
      expect(sent[i].body).toEqual({ patternId: name.toLowerCase(), syncZones: true, clockMs: expect.any(Number),
        projectFingerprint: card.state.projectFingerprint, expectedHead: card.state.projectStore?.head });
      expect(sent[i].exact).toEqual({ cardId: card.state.cardId, bootId: card.state.bootId });
      expect(card.state.currentId).toBe(name.toLowerCase());
      expect(card.frames).toHaveLength(0);
    }
    const values = cards.map(card => (card.state as any).sharedClockMs);
    expect(values[0] - values[1]).toBe(600);
  }
});

test('Rejoin a group member after a second tab takes and releases it', async ({ page }, info) => {
  const { fixture, cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const panel = await openPanel(page);
  const list = panel.getByTestId('place-controllers');
  const summary = panel.getByTestId('place-control-summary');
  const sentence = panel.getByTestId('place-sentence');
  const row = (i: number) => list.locator('[data-card-id="' + cardIdAt(i) + '"]');
  const play = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  const sent = () => cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId));
  const expectLastCommand = async () => {
    await expect(summary).toHaveText('2 discovered · 1 available · Last command · 2 accepted · 2 verified');
    await expect(sentence).toHaveText('Control changed. Check who has control before playing again.');
    await expect(panel.getByTestId('place-playing')).toHaveText('Last reported look · Ocean');
    await expect(panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean', exact: true })).toHaveAttribute('aria-pressed', 'false');
    expect(sent()).toEqual([['ocean'], ['ocean']]);
  };
  const other = await page.context().newPage();
  await fixture.install(other);
  const id = cardIdAt(1), address = '192.168.1.31';
  const { firmwareVersion, buildId } = cards[1].state;
  await cards[1].install(other, [id + '.local', address]);
  await other.addInitScript(identity => {
    if (window.top !== window) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(identity));
    localStorage.setItem('lw_card_host', identity.address);
    localStorage.setItem('lw_chip_card_host', identity.address);
    localStorage.setItem('lw_layout_lights_down_v1', 'off');
  }, { version: 1, id, address, firmwareVersion, buildId, exactWritesRequired: true });
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await play('Ocean');
  await expect(summary).toHaveText('2 discovered · 2 available · 2 accepted · 2 verified');
  await expect(sentence).toContainText('Changed on 2 of 2. Playing left to right.');
  await list.getByText('Who has control?', { exact: true }).click();
  await other.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const menu = other.getByTestId('controller-menu');
  await expect(menu).toHaveAttribute('data-card-id', id, { timeout: 22000 });
  await expect(menu).toHaveAttribute('data-state', 'other');
  await menu.click();
  await other.getByTestId('controller-take').click({ timeout: 8000 });
  await expect(menu).toHaveAttribute('data-state', 'owned');
  await expect(row(1)).toHaveAttribute('data-owned', 'false');
  const take = row(1).getByRole('button', { name: /Take control/ });
  await expect(take).toHaveCount(0);
  await expectLastCommand();
  await other.getByTestId('controller-release').click({ timeout: 8000 });
  await expect(menu).not.toHaveAttribute('data-state', 'owned');
  await page.bringToFront();
  // The peer is gone, but the released card is still parked until a deliberate rejoin.
  await expect(row(1)).toContainText('No one has control');
  await expectLastCommand();
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await play('Aurora');
  await expect(panel.getByTestId('place-sentence')).toContainText('Take control of Mandala first.');
  await expect(summary).toContainText('1 available · 0 accepted · 0 verified');
  expect(sent()).toEqual([['ocean'], ['ocean']]);
  await page.screenshot({ path: info.outputPath('peer-handoff.png') });
  await expect(take).toBeEnabled({ timeout: 3000 });
  await take.click();
  await expect(row(1)).toHaveAttribute('data-owned', 'true');
  await expect(summary).toContainText('2 available · 0 accepted · 0 verified');
  expect(sent()).toEqual([['ocean'], ['ocean']]);
  await play('Aurora');
  await expect(summary).toHaveText('2 discovered · 2 available · 2 accepted · 2 verified');
  await expect(sentence).toContainText('Changed on 2 of 2. Playing left to right.');
  expect(sent()).toEqual([['ocean', 'aurora'], ['ocean', 'aurora']]);
  await page.screenshot({ path: info.outputPath('peer-rejoined.png') });
});

test('An idle group with an unchanged expired local lease can play again on the next press', async ({ page }, info) => {
  await page.clock.install();
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const panel = await openPanel(page);
  const summary = panel.getByTestId('place-control-summary');
  const play = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  const sent = () => cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId));
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await play('Ocean');
  await expect(summary).toContainText('2 accepted · 2 verified');
  await panel.getByText('Who has control?', { exact: true }).click();
  // A late timer may run once after the browser wakes. Recheck both
  // members without refreshing the page or sending any queued command.
  await page.clock.fastForward(310_000);
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(sent()).toEqual([['ocean'], ['ocean']]);
  await play('Aurora');
  await expect(summary).toContainText('2 accepted · 2 verified', { timeout: 6000 });
  expect(sent()).toEqual([['ocean', 'aurora'], ['ocean', 'aurora']]);
  await page.screenshot({ path: info.outputPath('wake-and-play.png') });
});

test('sleep during a shared clock request offers explicit control without replaying a look', async ({ page }, info) => {
  await page.clock.install();
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const panel = await openPanel(page);
  const list = panel.getByTestId('place-controllers');
  const summary = panel.getByTestId('place-control-summary');
  const play = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  const sent = () => cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId));
  let resume!: () => void;
  const wait = new Promise<void>(done => { resume = done; });
  let clocks = 0;
  await page.route('**/api/exact/v1/control*', async route => {
    const request = route.request();
    if (request.method() === 'POST' && Number.isInteger(request.postDataJSON().clockMs)) {
      clocks++;
      await wait;
    }
    await route.fallback();
  });
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await list.getByText('Who has control?', { exact: true }).click();
  try {
    await play('Ocean');
    await expect.poll(() => clocks).toBe(2);
    await expect(summary).not.toContainText('2 accepted · 2 verified');
    await page.clock.fastForward(310_000);
  } finally {
    resume();
  }
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await page.screenshot({ path: info.outputPath('clock-interrupted.png') });
  for (const index of [0, 1]) {
    const row = list.locator('[data-card-id="' + cardIdAt(index) + '"]');
    const take = row.getByRole('button', { name: /Take control/ });
    await expect(take).toBeEnabled({ timeout: 5000 });
    await take.click();
    await expect(row).toHaveAttribute('data-owned', 'true');
  }
  expect(sent()).toEqual([['ocean'], ['ocean']]);
  expect(clocks).toBe(2);
  await play('Aurora');
  await expect(summary).toContainText('2 accepted · 2 verified');
  expect(sent()).toEqual([['ocean', 'aurora'], ['ocean', 'aurora']]);
});

test('Wall control follows the artwork order when the maker swaps the two sides', async ({ page }, info) => {
  const { place, cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA });
  const wall = await openWall(page, place.id, 2);
  const list = wall.getByTestId('place-controllers');
  await list.getByText('Who has control?', { exact: true }).click();
  const rows = list.getByTestId('controller-row');
  await expect(rows).toHaveCount(2);
  await wall.getByTestId('wall-piece').nth(1).press('ArrowLeft');
  await expect(wall.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(await order(page)).toEqual(['Mandala', 'Tree']);
  await expect(wall.getByTestId('wall-found')).toHaveText('2 of 2 found');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('data-card-id', cardIdAt(1), { timeout: 3000 });
  await expect(rows.last()).toHaveAttribute('data-card-id', cardIdAt(0));
  await page.screenshot({ path: info.outputPath('control-order.png') });
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
});

test('A closed control list on the wall opens when an idle member needs explicit control', async ({ page }, info) => {
  const { place, cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const wall = await openWall(page, place.id, 2);
  const list = wall.getByTestId('place-controllers');
  const header = list.getByText('Who has control?', { exact: true });
  const row = list.locator('[data-card-id="' + cardIdAt(0) + '"]');
  const play = (name: string) => wall.getByTestId('wall-looks').getByRole('button', { name, exact: true }).click();
  const summary = wall.getByTestId('place-control-summary');
  await play('Ocean');
  await expect(summary).toContainText('2 accepted · 2 verified');
  await header.click();
  await row.getByTestId('controller-row-release').click();
  await expect(row).toHaveAttribute('data-owned', 'false');
  await header.click();
  await expect(row).toBeHidden();
  await play('Aurora');
  await expect(wall.getByTestId('wall-sentence')).toContainText('Take control of Tree first.');
  const take = row.getByRole('button', { name: /Take control/ });
  await expect(take).toBeVisible({ timeout: 3000 });
  await take.click();
  await expect(row).toHaveAttribute('data-owned', 'true');
  await expect(summary).toContainText('2 available · 0 accepted · 0 verified');
  await expect(wall.getByTestId('place-run-available')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('control-return.png') });
  await play('Aurora');
  await expect(summary).toContainText('2 accepted · 2 verified');
  expect(cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId)))
    .toEqual([['ocean', 'aurora'], ['ocean', 'aurora']]);
});

test('Who has control lists both IDs, releases just one and retires a closed group', async ({ page }, info) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const guards = cards.map(card => card.state.controllerGuard = new ControllerGuard());
  const state = () => guards.map((guard, i) => guard.status(cards[i].state).active);
  const panel = await openPanel(page);
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  const list = panel.getByTestId('place-controllers');
  await list.getByText('Who has control?', { exact: true }).click();
  const rows = list.getByTestId('controller-row');
  await expect(rows).toHaveCount(2);
  const row = (i: number) => list.locator('[data-card-id="' + cardIdAt(i) + '"]');
  for (let i = 0; i < 2; i++) {
    await expect(row(i)).toContainText(TREE_AND_MANDALA[i].name);
    await expect(row(i)).toContainText(cardIdAt(i));
    await expect(row(i)).toContainText('No one has control');
    await expect(row(i)).toHaveAttribute('data-stale', 'false');
    await expect(row(i)).toHaveAttribute('data-owned', 'false');
  }
  expect(state()).toEqual([false, false]);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean', exact: true }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  for (let i = 0; i < 2; i++) {
    await expect(row(i)).toHaveAttribute('data-owned', 'true');
    await expect(row(i)).toContainText('This window');
    await expect(row(i)).toContainText(/All together|Wall/i);
    await expect(row(i)).toContainText('Ocean');
    await expect(row(i).getByTestId('controller-row-release')).toBeEnabled();
  }
  await page.screenshot({ path: info.outputPath('both-owners.png') });
  // With two members on desktop, the first release control must never
  // appear to be the only one. Show both together without a nested scroll.
  for (let i = 0; i < 2; i++) {
    await expect.soft(row(i).getByTestId('controller-row-release')).toBeInViewport({ ratio: 1, timeout: 1600 });
  }
  expect(state()).toEqual([true, true]);
  await row(1).getByTestId('controller-row-release').click();
  await expect(row(1)).toHaveAttribute('data-owned', 'false');
  await expect(row(1)).toContainText('No one has control');
  await expect(row(0)).toHaveAttribute('data-owned', 'true');
  expect(state()).toEqual([true, false]);
  // The open group may renew only the member that is still held.
  await expect.poll(() => guards[0].visits.filter(v => v.action === 'renew' && v.status === 200).length,
    { timeout: 11_000 }).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await row(0).getByTestId('controller-row-release').scrollIntoViewIfNeeded();
  await expect(row(0).getByTestId('controller-row-release')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('both-owners-narrow.png') });
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect.poll(state, { timeout: 23_000, intervals: [800, 2000] }).toEqual([false, false]);
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean']);
  expect(cards.map(card => controls(card).filter(r => r.body.patternId).map(r => r.body.patternId)))
    .toEqual([['ocean'], ['ocean']]);
  expect(guards[1].visits.filter(v => v.action === 'release' && v.status === 200)).toHaveLength(1);
});

test('All names only the responding piece until the other card is found again', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  cards[1].goOffline();
  const panel = await openPanel(page);
  const look = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name });
  await look('Ocean').click();
  await expect(panel.getByTestId('place-sentence')).toHaveText('Tree ready. No change sent. Mandala was not found on this network.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
  await panel.getByRole('button', { name: 'Play on available pieces' }).click();
  await expect(panel.getByTestId('place-sentence')).toHaveText('Changed on 1 of 2. Mandala was not found on this network.');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree');
  await expect(panel.getByTestId('place-finding')).toHaveText('1 of 2 found');
  await choice(panel, '2, Right, Mandala').click();
  await expect(panel.getByTestId('place-controls')).toHaveCount(0);
  await choice(panel, 'All').click();
  expect(cards.map(card => controls(card).length)).toEqual([1, 0]);
  cards[1].goOnline();
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await expect(panel.getByTestId('place-playing')).toContainText('different looks');
  await look('Aurora').click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Aurora on every piece');
  expect(cards.map(card => card.state.currentId)).toEqual(['aurora', 'aurora']);
});

test('a returning worker can alternate All, Tree and Mandala across a Mandala restart without replaying an old press', async ({ page }) => {
  const { cards } = await wallFixture(page, 'worker', { made: TREE_AND_MANDALA });
  const expected = [[], []] as string[][];
  const looks = () => cards.map(card => controls(card).map(request => request.body?.patternId));
  const names = ['All', '1, Left, Tree', '2, Right, Mandala'];
  const panel = await openPanel(page);
  for (const round of [1, 2]) {
    if (round === 2) {
      // A same-hash navigation leaves the previous dialog open. Reopen
      // Studio from a new document and let it rediscover the restarted card.
      cards[1].reboot();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'All together' }).click({ timeout: 20_000 });
      await found(page);
    }
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
    await expect(choice(panel, names[round === 1 ? 0 : 2])).toHaveAttribute('aria-checked', 'true');
    expect(looks()).toEqual(expected);
    for (const [target, look] of [[0, 'Ocean'], [1, 'Aurora'], [2, 'Plasma'], [0, 'Ember'], [2, 'Aurora']] as const) {
      await choice(panel, names[target]).click();
      await expect(choice(panel, names[target])).toHaveAttribute('aria-checked', 'true');
      expect(looks()).toEqual(expected);
      await panel.getByTestId('wall-looks').getByRole('button', { name: look }).click();
      await expect(panel.getByTestId('place-sentence')).toContainText(['Changed on 2 of 2.', 'Changed on Tree.', 'Changed on Mandala.'][target]);
      for (const i of [0, 1]) if (!target || target === i + 1) expected[i].push(look.toLowerCase());
      expect(looks()).toEqual(expected);
      expect(cards.map(card => card.state.currentId)).toEqual(expected.map(log => log.at(-1)));
    }
  }
  for (const card of cards) {
    expect(card.requests.filter(r => r.method === 'POST' && /\/(config|projects|wiring|update)(\/|$)/.test(r.path))).toEqual([]);
  }
});

test('All explains two unfinished Wi-Fi joins and waits for a fresh press', async ({ page }, testInfo) => {
  const { cards } = await wallFixture(page, 'worker', { made: TREE_AND_MANDALA });
  cards.forEach((card, i) => Object.assign(card.state, { stationIp: '192.168.1.' + (30 + i), wifiHandoffGeneration: 5 + i }));
  await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'All together' }).click();
  const panel = page.getByTestId('place-panel');
  await expect(panel.getByTestId('place-finding')).toHaveText('0 of 2 found', { timeout: 20_000 });
  await page.screenshot({ path: testInfo.outputPath('pending-group-both.png') });
  await expect(panel.getByTestId('place-sentence')).toContainText(/joining Wi-Fi|finishing.*Wi-Fi/i);
  await expect(panel.getByTestId('place-controls')).toHaveCount(0);
  await expect(panel.getByText(/No pieces were found/)).toHaveCount(0);
  for (const card of cards) {
    expect(card.requests.some(r => r.path === '/api/wifi/handoff-ack')).toBe(false);
    card.state.wifiHandoffGeneration = 0;
  }
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  // An empty notice disappears entirely after a successful check.
  await expect(panel).not.toContainText(/joining Wi-Fi/i);
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  expect(cards.map(card => controls(card).map(r => r.body.patternId))).toEqual([['ocean'], ['ocean']]);
});

test('All keeps a pending Wi-Fi join separate until the worker checks again', async ({ page }, testInfo) => {
  const { cards } = await wallFixture(page, 'worker', { made: TREE_AND_MANDALA });
  Object.assign(cards[1].state, { stationIp: '192.168.1.31', wifiHandoffGeneration: 7 });
  const panel = await openPanel(page);
  const look = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name });
  await page.screenshot({ path: testInfo.outputPath('pending-group.png') });
  await expect.soft(panel.getByTestId('place-finding')).toHaveText('1 of 2 found', { timeout: 1400 });
  await look('Ocean').click();
  await expect(panel.getByTestId('place-sentence')).toHaveText('Tree ready. No change sent. Mandala is still joining Wi-Fi.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0]);
  await panel.getByTestId('place-run-available').click();
  await expect.soft(panel.getByTestId('place-sentence')).toContainText('Changed on 1 of 2.', { timeout: 3500 });
  await expect.soft(panel.getByTestId('place-sentence')).toContainText(/Mandala.*(joining|finishing|confirm|Wi-Fi)/i, { timeout: 1500 });
  await expect.soft(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree', { timeout: 1400 });
  await page.screenshot({ path: testInfo.outputPath('pending-group-press.png') });
  expect(controls(cards[0]).map(r => r.body.patternId)).toEqual(['ocean']);
  expect.soft(controls(cards[1]).map(r => r.body.patternId)).toEqual([]);
  expect(cards[1].requests.some(r => r.path === '/api/wifi/handoff-ack')).toBe(false);
  cards[1].state.wifiHandoffGeneration = 0;
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(controls(cards[1]).map(r => r.body.patternId)).toEqual([]);
  await look('Plasma').click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  expect(controls(cards[1]).map(r => r.body.patternId)).toEqual(['plasma']);
});

for (const failure of ['reboot', 'new card at address'] as const) test('All detects a change after 2 of 2 found and never replays during recovery: ' + failure, async ({ page }) => {
  const { cards } = await wallFixture(page, 'worker', { made: TREE_AND_MANDALA });
  const panel = await openPanel(page);
  const look = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name });
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  const [left, right] = cards;
  const previousId = right.state.cardId;
  const previousBoot = right.state.bootId;
  if (failure === 'reboot') right.reboot();
  else right.state.cardId = 'lw-0123456789ff';
  const rightRequests: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && [cardIdAt(1) + '.local', '192.168.1.31'].includes(url.hostname)) rightRequests.push(url.pathname);
  });
  await look('Ocean').click();
  const problem = failure === 'reboot' ? 'Mandala restarted.' : 'A different card answered for Mandala.';
  await expect(panel.getByTestId('place-sentence')).toContainText('Tree ready. No change sent. ' + problem);
  await expect(panel.getByTestId('place-finding')).toHaveText('1 of 2 found');
  expect(controls(left)).toHaveLength(0);
  expect(rightRequests).toEqual([]);
  await panel.getByTestId('place-run-available').click();
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree');
  expect(controls(left).map(req => req.body.patternId)).toEqual(['ocean']);
  expect(controls(right)).toHaveLength(0);
  expect(rightRequests).toEqual([]);
  // Bring the intended card back. Only a new press may contact it for a write.
  right.state.cardId = previousId;
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(rightRequests).toEqual([]);
  expect(controls(right)).toHaveLength(0);
  await look('Plasma').click();
  await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
  expect(controls(left).map(req => req.body.patternId)).toEqual(['ocean', 'plasma']);
  expect(controls(right).map(req => req.body.patternId)).toEqual(['plasma']);
  expect(controls(right)[0].exact).toEqual({ cardId: previousId, bootId: right.state.bootId });
  if (failure === 'reboot') expect(right.state.bootId).not.toBe(previousBoot);
  expect(cards.map(card => card.state.currentId)).toEqual(['plasma', 'plasma']);
});

for (const timing of ['before choosing', 'after a partial offer', 'while claiming', 'after dispatch'] as const) {
  test('a reassignment with All together open cannot replay or relabel the old card: ' + timing, async ({ page }, info) => {
    const { cards, fixture, place } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA });
    const replacementId = cardIdAt(2);
    const replacement = createPracticeCard({
      ...cardState('installed-match'), ownerNoTouch: true, exactWrites: true, patterns: LOOKS, currentIndex: 0, currentId: LOOKS[0].id,
    } as any, { cardId: replacementId }).card;
    await replacement.install(page, [replacementId + '.local', '192.168.1.32']);
    const boards = [...cards, replacement];
    const guards = boards.map(card => card.state.controllerGuard = new ControllerGuard());
    const sent = () => boards.map(card => controls(card).map(request => request.body.patternId));

    await page.goto('/#screen=layout&home=artworks', { waitUntil: 'domcontentloaded' });
    const projects = page.getByTestId('artworks-list');
    const refresh = projects.getByRole('button', { name: 'Check for new versions' });
    await expect(refresh).toBeEnabled({ timeout: 30_000 });
    let finishRefresh!: () => void;
    const holdRefresh = new Promise<void>(done => { finishRefresh = done; });
    let held = false;
    await page.route('**/api/library/artworks', async route => {
      if (route.request().method() === 'GET' && !held) {
        held = true;
        await holdRefresh;
      }
      return route.fallback();
    });
    const panel = page.getByTestId('place-panel');
    const look = (name: string) => panel.getByTestId('wall-looks').getByRole('button', { name, exact: true });
    let unblock = () => {};
    try {
      // Let an account update arrive while the group panel stays mounted.
      await refresh.click();
      await expect.poll(() => held).toBe(true);
      await projects.getByRole('button', { name: 'All together' }).click();
      await found(page);
      await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
      if (timing === 'after a partial offer') {
        guards[1].critical = true;
        await look('Ocean').click();
        await expect(panel.getByRole('button', { name: 'Play on available pieces' })).toBeVisible();
        guards[1].critical = false;
      } else if (timing === 'while claiming') {
        unblock = cards[0].holdNextReply('/api/controller');
        await look('Ocean').click();
        await expect.poll(() => guards[0].visits.some(v => v.action === 'claim' && v.status === 200)).toBe(true);
      } else if (timing === 'after dispatch') {
        unblock = cards[1].holdNextReply('/api/control');
        await look('Ocean').click();
        await expect.poll(sent).toEqual([['ocean'], ['ocean'], []]);
      }
      const right = Array.from(fixture.artworks.values()).find(row => row.name === 'Mandala')!;
      Object.assign(right, { cardId: replacementId, cardHostname: replacementId + '.local', cardAddress: '192.168.1.32' });
      place.name = 'Austin wall updated';
      finishRefresh();
      await expect(panel.getByRole('heading', { name: place.name })).toBeVisible({ timeout: 5000 });
    } finally {
      finishRefresh();
      unblock();
    }
    const again = panel.getByRole('button', { name: 'Look again' });
    await expect(again).toBeEnabled();
    await expect.soft(panel.getByTestId('place-finding')).toHaveText('1 of 2 found', { timeout: 1700 });
    await expect(panel.getByTestId('place-sentence').filter({ hasText: 'Changed on 2 of 2.' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Play on available pieces' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('assignment-changed.png') });
    const original = timing === 'after dispatch' ? [['ocean'], ['ocean'], []] : [[], [], []];
    expect(sent()).toEqual(original);
    if (timing === 'before choosing' && await look('Plasma').isVisible() && await look('Plasma').isEnabled()) {
      await look('Plasma').click();
      await expect(again).toBeEnabled();
      expect(sent()).toEqual(original);
    }
    if (timing === 'while claiming') await expect.poll(() => guards.map((guard, i) => guard.status(boards[i].state).active),
      { timeout: 3000 }).toEqual([false, false, false]);
    await expect(panel).toContainText('The card for Mandala changed. Look again.', { timeout: 2000 });
    await again.click();
    await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
    await look('Aurora').click();
    await expect(panel.getByTestId('place-sentence')).toContainText('Changed on 2 of 2.');
    expect(sent()).toEqual([[...original[0], 'aurora'], original[1], ['aurora']]);
    await page.screenshot({ path: info.outputPath('assignment-verified.png') });
  });
}

test('a late reply about Tree cannot confirm a change on the Mandala screen', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA });
  const panel = await openPanel(page);
  await choice(panel, '1, Left, Tree').click();
  const release = cards[0].holdNextReply('/api/control');
  try {
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
    await expect.poll(() => controls(cards[0]).length).toBe(1);
    await choice(panel, '2, Right, Mandala').click();
  } finally {
    release();
  }
  const aurora = panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' });
  await expect(aurora).toBeEnabled();
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ember on Mandala');
  await expect(panel.getByTestId('place-sentence')).toHaveCount(0);
  await aurora.click();
  await expect(panel.getByTestId('place-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'aurora']);
  expect(cards.map(card => controls(card).length)).toEqual([1, 1]);
  await choice(panel, '1, Left, Tree').click();
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree', { timeout: 3000 });
  expect(cards.map(card => controls(card).length)).toEqual([1, 1]);
});

for (const reply of ['bare ok', 'echo only']) test('All requires a matching applied look from a current exact-write card: ' + reply, async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const panel = await openPanel(page);
  const posts: string[] = [];
  await page.route('**/api/exact/v1/control*', async route => {
    const request = route.request();
    const host = new URL(request.url()).hostname;
    if (request.method() !== 'POST' || ![cardIdAt(1) + '.local', '192.168.1.31'].includes(host)) return route.fallback();
    const { patternId } = request.postDataJSON();
    posts.push(patternId || 'other');
    const json = reply === 'bare ok' ? { ok: true } : { ok: true, cardId: cardIdAt(1), patternId };
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect.poll(() => posts.length).toBeGreaterThan(0);
  await expect(panel.getByTestId('place-sentence')).toHaveText('Changed on 1 of 2. Mandala did not confirm the change.', { timeout: 4_000 });
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree');
  await expect(panel.getByTestId('place-finding')).toHaveText('1 of 2 found');
  expect(posts).toEqual(['ocean']);
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ember']);
});

test('an incomplete reply never counts as a change or triggers a clock write or automatic retry', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const panel = await openPanel(page);
  cards[1].truncateNext('/api/control');
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  // Readback can establish what plays. Preserve the missing first reply in
  // the outcome and do not issue a clock command or a second look press.
  await expect(panel.getByTestId('place-sentence')).toHaveText('Changed on 1 of 2. Mandala now reports the requested change, but its reply was lost.');
  await expect(panel.getByTestId('place-control-summary')).toHaveText('2 discovered · 2 available · 1 accepted · 2 verified');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on every piece', { timeout: 3500 });
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean']);
  expect(cards.map(card => controls(card).length)).toEqual([1, 1]);
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  expect(cards.map(card => controls(card).length)).toEqual([1, 1]);
});

test('the wall names its only live target after a card drops during a press', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA, sharedClock: true });
  const wall = await openWall(page, place.id, 2);
  cards[1].goOffline();
  await wall.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(wall.getByTestId('wall-sentence')).toHaveText('Tree ready. No change sent. Mandala did not answer. Look again.');
  expect(controls(cards[0])).toHaveLength(0);
  await wall.getByRole('button', { name: 'Play on available pieces' }).click();
  await expect.poll(() => controls(cards[0]).map(r => r.body.patternId)).toEqual(['ocean']);
  await expect(wall.getByTestId('wall-found')).toHaveText('1 of 2 found');
  await choice(wall, '2, Right, Mandala').click();
  await expect(wall.getByTestId('wall-looks')).toHaveCount(0);
  await choice(wall, 'All').click();
  await expect(wall.getByTestId('wall-sentence')).toHaveText('Looks and brightness go to Tree only.');
  expect(controls(cards[0])).toHaveLength(1);
});

test('an individual card restarting after discovery requires a fresh check before the next press', async ({ page }) => {
  const { cards } = await wallFixture(page, 'owner', { made: TREE_AND_MANDALA });
  const panel = await openPanel(page);
  await choice(panel, '2, Right, Mandala').click();
  cards[1].reboot();
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(panel.getByTestId('place-sentence')).toHaveText('Mandala restarted. Look again before sending another change.');
  await expect(panel.getByTestId('place-playing')).toHaveCount(0);
  await expect(panel.getByTestId('place-controls')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Look again' }).click();
  await expect(panel.getByTestId('place-finding')).toHaveText('2 of 2 found');
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(panel.getByTestId('place-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ember', 'ocean']);
  expect(controls(cards[0])).toHaveLength(0);
});

test('from a phone: All plays every piece, a number plays that piece alone, and the choice is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer', { sharedClock: true });
  const panel = await openCustomerPanel(page);
  const sentence = page.getByTestId('place-sentence');
  await expect(panel.getByTestId('place-open-wall')).toHaveCount(0);
  await expect(panel.getByTestId('place-wall-strip')).toBeVisible();
  await expect(panel.getByRole('radio')).toHaveCount(4);
  await expect(choice(panel, 'All')).toHaveAttribute('aria-checked', 'true');
  await expect(choice(panel, '1, Left, Lotus')).toHaveAttribute('title', 'Lotus');
  await expect(choice(panel, '3, Right, Rings')).toHaveAttribute('aria-checked', 'false');
  await expect(panel.getByTestId('place-row')).toHaveCount(3);
  await expect(panel.getByTestId('place-row').first()).toContainText('1 · Left');
  // Four buttons, one row, inside the screen.
  const boxes = await panel.getByRole('radio').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  expect(new Set(boxes.map(box => box.y)).size).toBe(1);
  expect(boxes[3].x + boxes[3].width).toBeLessThanOrEqual(390);
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
  // Opening and choosing send nothing.
  for (const card of cards) expect(controls(card)).toHaveLength(0);

  // All: one press reaches every piece, and the look passes from left to right.
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(sentence).toHaveText('Changed on 3 of 3. Playing left to right. A seamless picture across the pieces needs the next card update.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean', 'ocean']);
  const clocks = cards.map(card => (card.state as any).sharedClockMs);
  expect([clocks[0] - clocks[1], clocks[1] - clocks[2]]).toEqual([600, 600]);
  await expect(panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on every piece');
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(sentence).toHaveText('Changed on 3 of 3.');
  for (const card of cards) expect(controls(card).at(-1).body).toEqual({ brightness: 0.4 });

  // Piece 2 alone: its look, its brightness, play and off, and not one word to the others.
  const before = cards.map(card => controls(card).length);
  await choice(panel, '2, Middle, Tree').click();
  await expect(choice(panel, '2, Middle, Tree')).toHaveAttribute('aria-checked', 'true');
  await expect(sentence).toHaveCount(0);
  await expect(panel.getByTestId('place-row')).toHaveCount(0);
  await expect(panel.getByTestId('place-more')).toHaveCount(0);
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on Tree');
  await expect(panel.getByLabel('Brightness of Tree')).toHaveValue('40');
  expect(cards.map(card => controls(card).length)).toEqual(before);
  const strip = panel.getByTestId('place-wall-strip').locator('[data-chosen]');
  expect(await strip.evaluateAll(items => items.map(item => (item as HTMLElement).dataset.chosen))).toEqual(['no', 'yes', 'no']);

  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Plasma' }).click();
  await expect(sentence).toHaveText('Changed on Tree.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'plasma', 'ocean']);
  await panel.getByLabel('Brightness of Tree').fill('25');
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ brightness: 0.25 });
  await panel.getByRole('button', { name: /^(Play|Pause) Tree$/ }).click();
  await expect.poll(() => Object.keys(controls(cards[1]).at(-1).body)).toEqual(['playlist']);
  await panel.getByRole('button', { name: 'Turn off' }).click();
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ blackout: true });
  await panel.getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ blackout: false });
  expect(controls(cards[0])).toHaveLength(before[0]);
  expect(controls(cards[2])).toHaveLength(before[2]);

  // The slider follows the choice; a press on the drawing chooses too, and so do the arrow keys.
  await panel.getByTestId('place-wall-strip').locator('.wall-piece').nth(2).click();
  await expect(choice(panel, '3, Right, Rings')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByLabel('Brightness of Rings')).toHaveValue('40');
  await choice(panel, '3, Right, Rings').press('ArrowRight');
  await expect(choice(panel, 'All')).toBeFocused();
  await expect(choice(panel, 'All')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByTestId('place-playing')).toContainText('different looks');
  await choice(panel, 'All').press('ArrowLeft');
  await choice(panel, '3, Right, Rings').press('ArrowLeft');
  await expect(choice(panel, '2, Middle, Tree')).toBeFocused();

  // The page is read again: piece 2 is still the one.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  await expect(choice(panel, '2, Middle, Tree')).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByLabel('Brightness of Tree')).toHaveValue('25');
});

test('on a small phone the open fold scrolls and squeezes nothing flat', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await wallFixture(page, 'customer', { sharedClock: true });
  const panel = await openCustomerPanel(page);
  await panel.getByTestId('place-more').locator('summary').click();
  await expect(panel.getByLabel('Look for Lotus')).toBeVisible();
  const height = async (id: string) => (await panel.getByTestId(id).boundingBox())!.height;
  expect(await height('place-chooser')).toBeGreaterThanOrEqual(44);
  expect(await height('place-wall-strip')).toBeGreaterThanOrEqual(80);
  expect(await height('wall-looks')).toBeGreaterThanOrEqual(48);
});

test('a chosen piece that is not there says so, and the others are not touched', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer');
  await cards[1].goOffline();
  const panel = await openCustomerPanel(page);
  await choice(panel, '2, Middle, Tree').click();
  await expect(panel.getByTestId('place-row')).toHaveText(/Open Tree.*not found on this network/);
  await expect(panel.getByTestId('place-controls')).toHaveCount(0);
  await choice(panel, '1, Left, Lotus').click();
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Lotus.');
  // The slider came and went with the choice, and still sends once.
  await panel.getByLabel('Brightness of Lotus').fill('30');
  await expect.poll(() => controls(cards[0]).slice(1).map((request: any) => request.body)).toEqual([{ brightness: 0.3 }]);
  await choice(panel, 'All').click();
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
  await expect(panel.getByTestId('place-sentence')).toContainText('No change sent.');
  expect(cards.map(card => controls(card).length)).toEqual([2, 0, 0]);
  await panel.getByTestId('place-run-available').click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 2 of 3. Tree was not found on this network.');
  expect(controls(cards[1])).toHaveLength(0);
});

test('two pieces of any shape hang as one wall: a tree and a mandala, true to size, one picture across both', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { sharedClock: true, made: TREE_AND_MANDALA });
  const wall = await openWall(page, place.id, 2);
  await expect(wall.getByTestId('wall-card').nth(0)).toContainText('1 · Left');
  await expect(wall.getByTestId('wall-card').nth(0)).toContainText('554 lights · found');
  await expect(wall.getByTestId('wall-card').nth(1)).toContainText('2 · Right');
  await expect(wall.getByTestId('wall-card').nth(1)).toContainText('300 lights · found');
  const [tree, mandala] = await wall.getByTestId('wall-piece').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  // 900 x 1200 mm beside 600 x 600 mm, level with each other.
  expect(tree.width / mandala.width).toBeCloseTo(1.5, 1);
  expect(tree.height / mandala.height).toBeCloseTo(2, 1);
  expect(tree.y + tree.height / 2).toBeCloseTo(mandala.y + mandala.height / 2, 0);
  expect(tree.x + tree.width).toBeLessThan(mandala.x);

  await wall.getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on 2 of 2. Playing left to right. A seamless picture across the pieces needs the next card update.');
  expect(cards.map(card => card.state.currentId)).toEqual(['aurora', 'aurora']);
  // Both pieces are drawn lit.
  const lit = await wall.getByTestId('wall-piece').locator('canvas').evaluateAll(items => items.map(item => {
    const canvas = item as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return data.some((value, index) => index % 4 !== 3 && value > 100);
  }));
  expect(lit).toEqual([true, true]);

  await choice(wall, '2, Right, Mandala').click();
  await wall.getByRole('button', { name: 'Ember' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => card.state.currentId)).toEqual(['aurora', 'ember']);
});

test('an owner opens the wall, says how it plays, and reorders the pieces', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { fixture, cards } = await wallFixture(page, 'owner', { sharedClock: true });
  const panel = await openPanel(page);
  await panel.getByTestId('place-open-wall').click();
  const wall = page.getByTestId('wall-view');
  await expect(page).toHaveURL(/wall=/);
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('wall-found')).toHaveText('3 of 3 found', { timeout: 30000 });
  await expect(wall.getByTestId('wall-card').first()).toContainText('400 lights · found');

  // A press on a piece chooses it and moves nothing; All brings the ways of playing back.
  await wall.getByTestId('wall-piece').nth(1).click();
  await expect(choice(wall, '2, Middle, Tree')).toHaveAttribute('aria-checked', 'true');
  await expect(wall.getByTestId('wall-own')).toHaveText('Only Tree is chosen. Choose All to play the pieces together.');
  expect(await order(page)).toEqual(['Lotus', 'Tree', 'Rings']);
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on Tree.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 1, 0]);
  await wall.getByTestId('wall-piece').nth(2).press('Enter');
  await expect(choice(wall, '3, Right, Rings')).toHaveAttribute('aria-checked', 'true');
  await choice(wall, 'All').click();
  await expect(wall.getByTestId('wall-way-one')).toHaveAttribute('aria-pressed', 'true');
  await wall.getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('wall-sentence')).toContainText('Playing left to right.');
  await wall.getByTestId('wall-way-same').click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('3 pieces are in step.');
  expect(new Set(cards.map(card => (card.state as any).sharedClockMs)).size).toBe(1);

  // Blink touches one piece only and puts its brightness back.
  const before = cards.map(card => controls(card).length);
  await wall.getByRole('button', { name: 'Blink Tree' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Tree dipped and came back.', { timeout: 15000 });
  expect(controls(cards[0])).toHaveLength(before[0]);
  expect(controls(cards[1]).length).toBeGreaterThan(before[1]);

  // Drag the first piece past the last one.
  const boxes = await wall.getByTestId('wall-piece').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  await page.mouse.move(boxes[0].x + boxes[0].width / 2, boxes[0].y + 40);
  await page.mouse.down();
  await page.mouse.move(boxes[2].x + boxes[2].width, boxes[0].y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(await order(page)).toEqual(['Tree', 'Rings', 'Lotus']);
  const saved = () => [...fixture.artworks.values()].sort((a, b) => a.position - b.position).map(artwork => artwork.name);
  expect(saved()).toEqual(['Tree', 'Rings', 'Lotus']);

  // The arrow keys do the same. A refused save leaves the order as it was, on screen and in the library.
  const lotus = [...fixture.artworks.values()].find(artwork => artwork.name === 'Lotus')!;
  let refuse = true;
  await page.route(`**/api/library/artworks/${lotus.id}`, route => (refuse && route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'The library is not available.' } }) }) : route.fallback()));
  await wall.getByTestId('wall-piece').nth(2).press('ArrowLeft');
  await expect(page.getByTestId('wall-sentence')).toContainText('The order was not saved, so it is as it was.');
  expect(await order(page)).toEqual(['Tree', 'Rings', 'Lotus']);
  expect(saved()).toEqual(['Tree', 'Rings', 'Lotus']);
  refuse = false;
  await wall.getByTestId('wall-piece').nth(2).press('ArrowLeft');
  await expect(page.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(saved()).toEqual(['Tree', 'Lotus', 'Rings']);

  // Close goes back to All together of the same place.
  await wall.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('place-panel')).toBeVisible();
  await expect(page).not.toHaveURL(/wall=/);
});

test('a worker sees the order but cannot change it, and cards of today are told apart honestly', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'worker');
  const wall = await openWall(page, place.id);
  await expect(wall.getByTestId('wall-piece').first()).not.toHaveAttribute('data-movable', 'true');
  await wall.getByTestId('wall-piece').first().click();
  await expect(choice(wall, '1, Left, Lotus')).toHaveAttribute('aria-checked', 'true');
  await choice(wall, 'All').click();
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on 3 of 3. Not playing left to right yet. Lotus, Tree and Rings need a card update first.');
  for (const card of cards) expect(controls(card)).toHaveLength(1);
});

test('the wall address gives a customer nothing but their own list', async ({ page }) => {
  const { place } = await wallFixture(page, 'customer');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#screen=layout&home=artworks&wall=${place.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('wall-view')).toHaveCount(0);
});

const linkCards = (panel: Locator) => panel.getByTestId('link-card').locator('strong');
const plays = (panel: Locator, name: string) => panel.getByRole('switch', { name: `${name} plays with the others` });
const idsOf = (fixture: LibraryFixture, names: string[]) => names.map(name => [...fixture.artworks.values()].find(artwork => artwork.name === name)!.id);
async function openLinking(panel: Locator) {
  await panel.getByRole('button', { name: 'Linked pieces', exact: true }).click();
  await expect(panel.getByTestId('link-step')).toBeVisible();
}

test('a customer links two of three pieces: All reaches those two, and the third keeps its own controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, cards } = await wallFixture(page, 'customer', { sharedClock: true });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('your-pieces-linked')).toHaveText('3 pieces play together', { timeout: 60000 });
  const panel = await openCustomerPanel(page);
  await openLinking(panel);
  await expect(panel.getByTestId('link-card')).toHaveCount(3);
  await expect(panel.getByTestId('link-card').nth(1)).toContainText('2 · Middle · found');

  // Blink shows which piece on the wall it is: that one dips, the others are told nothing.
  await panel.getByRole('button', { name: 'Blink Tree' }).click();
  await expect(panel.getByTestId('link-sentence')).toHaveText('Tree dipped and came back.', { timeout: 15000 });
  expect(cards.map(card => controls(card).length > 0)).toEqual([false, true, false]);

  await plays(panel, 'Tree').click();
  await expect(panel.getByTestId('link-card').nth(1)).toContainText('On its own · found');
  await expect(panel.getByTestId('link-card').nth(2)).toContainText('2 · Right');
  expect(fixture.linkSaves).toEqual([]);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-step')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Linked pieces', exact: true })).toBeFocused();
  expect(fixture.linkSaves).toEqual([idsOf(fixture, ['Lotus', 'Rings'])]);

  await expect(panel.getByRole('radio')).toHaveCount(3);
  await expect(choice(panel, '2, Right, Rings')).toBeVisible();
  await expect(panel.getByTestId('place-wall-strip').locator('.wall-piece')).toHaveCount(2);
  const treeSaw = controls(cards[1]).length;
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 2 of 2. Playing left to right.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ember', 'ocean']);
  await panel.getByLabel('Brightness on all').fill('40');
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on 2 of 2.');
  await expect(panel.getByTestId('place-playing')).toHaveText('Playing Ocean on the linked pieces');
  await panel.getByRole('button', { name: 'All off' }).click();
  await expect(panel.getByRole('button', { name: 'All on' })).toBeVisible();
  expect(controls(cards[1])).toHaveLength(treeSaw);

  // The third piece, on its own: its look, its brightness, off, and not one word to the two.
  const own = panel.getByTestId('own-piece');
  await expect(own).toHaveCount(1);
  const before = [0, 2].map(index => controls(cards[index]).length);
  await own.getByLabel('Look for Tree').selectOption({ label: 'Plasma' });
  await expect.poll(() => cards[1].state.currentId).toBe('plasma');
  await expect(own.getByLabel('Brightness of Tree')).toBeEnabled();
  await own.getByLabel('Brightness of Tree').fill('25');
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ brightness: 0.25 });
  await expect(own.getByLabel('Brightness of Tree')).toHaveValue('25');
  await own.getByRole('button', { name: 'Turn off Tree' }).click();
  await expect.poll(() => controls(cards[1]).at(-1).body).toEqual({ blackout: true });
  expect([0, 2].map(index => controls(cards[index]).length)).toEqual(before);

  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('your-pieces-linked')).toHaveText('2 pieces play together');
});

test('the order of the linked pieces is dragged or moved with the arrow keys, and is there after a reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture } = await wallFixture(page, 'customer', { sharedClock: true });
  let panel = await openCustomerPanel(page);
  await openLinking(panel);
  const box = async (index: number) => (await panel.getByTestId('link-card').nth(index).boundingBox())!;
  const [first, last] = [await box(0), await box(2)];
  await page.mouse.move(first.x + 20, first.y + 20);
  await page.mouse.down();
  await page.mouse.move(first.x + 20, last.y + last.height, { steps: 6 });
  await page.mouse.up();
  await expect(linkCards(panel)).toHaveText(['Tree', 'Rings', 'Lotus']);
  // The handle keeps the focus, so a second press moves the same piece again.
  const handle = panel.getByRole('button', { name: /^Move Lotus/ });
  await handle.press('ArrowLeft');
  await expect(linkCards(panel)).toHaveText(['Tree', 'Lotus', 'Rings']);
  await expect(handle).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(linkCards(panel)).toHaveText(['Tree', 'Lotus', 'Rings']);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(choice(panel, '1, Left, Tree')).toBeVisible();
  expect(fixture.linkSaves).toEqual([idsOf(fixture, ['Tree', 'Lotus', 'Rings'])]);
  // The place itself is the maker's: where the pieces hang there did not move.
  expect([...fixture.artworks.values()].map(artwork => artwork.position)).toEqual([0, 1, 2]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  panel = page.getByTestId('place-panel');
  await expect(choice(panel, '1, Left, Tree')).toBeVisible();
  await expect(choice(panel, '2, Middle, Lotus')).toBeVisible();
  // Done with nothing changed saves nothing.
  await openLinking(panel);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-step')).toHaveCount(0);
  expect(fixture.linkSaves).toHaveLength(1);
});

test('with nothing linked each piece has its own controls, and a save that fails changes nothing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { fixture, cards } = await wallFixture(page, 'customer');
  const panel = await openCustomerPanel(page);
  await openLinking(panel);
  for (const name of ['Lotus', 'Tree', 'Rings']) await plays(panel, name).click();
  // Everything fits the small screen, and a thumb can press it.
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  for (const name of ['Blink Tree', 'Done', 'Cancel']) expect((await panel.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);

  let refuse = true;
  await page.route('**/api/library/places/*/link', route => (refuse && route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'The library is not available.' } }) }) : route.fallback()));
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('link-sentence')).toHaveText('Not saved, so the pieces are linked as they were. The library is not available.');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(4);
  refuse = false;

  await openLinking(panel);
  for (const name of ['Lotus', 'Tree', 'Rings']) await plays(panel, name).click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByTestId('place-not-linked')).toHaveText('Link pieces to play them together.');
  await expect(panel.getByTestId('place-chooser')).toHaveCount(0);
  await expect(panel.getByTestId('place-wall-strip')).toHaveCount(0);
  await expect(panel.getByTestId('own-piece')).toHaveCount(3);
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  await panel.getByLabel('Look for Rings').selectOption({ label: 'Aurora' });
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Rings.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1]);
  expect(fixture.linkSaves).toEqual([[]]);
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('your-pieces-linked')).toHaveCount(0);

  // And back again.
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click();
  await openLinking(panel);
  for (const name of ['Rings', 'Lotus']) await plays(panel, name).click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByRole('radio')).toHaveCount(3);
});

test('someone who sees only some of the linked pieces sees those, and is not offered a change', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, place } = await wallFixture(page, 'customer');
  fixture.placeLinks.set(place.id, idsOf(fixture, ['Rings', 'Tree', 'Lotus']));
  const lotus = idsOf(fixture, ['Lotus'])[0];
  fixture.artworkGrants = fixture.artworkGrants.filter(grant => grant.artworkId !== lotus);
  const panel = await openCustomerPanel(page);
  await expect(panel.getByRole('radio')).toHaveCount(3);
  await expect(choice(panel, '1, Left, Rings')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Linked pieces', exact: true })).toHaveCount(0);
  await expect(panel).not.toContainText('Lotus');
});

test('the wall view shows the linked pieces, and an owner who moves one keeps the list and the place in one order', async ({ page }) => {
  const { fixture, place } = await wallFixture(page, 'owner', { sharedClock: true });
  fixture.placeLinks.set(place.id, idsOf(fixture, ['Rings', 'Lotus']));
  const wall = await openWall(page, place.id, 2);
  expect(await order(page)).toEqual(['Rings', 'Lotus']);
  await wall.getByTestId('wall-piece').nth(0).press('ArrowRight');
  await expect(page.getByTestId('wall-sentence')).toHaveText('The order is saved.');
  expect(await order(page)).toEqual(['Lotus', 'Rings']);
  expect(fixture.placeLinks.get(place.id)).toEqual(idsOf(fixture, ['Lotus', 'Rings']));
  await wall.getByTestId('wall-piece').nth(0).press('ArrowRight');
  await expect.poll(() => fixture.placeLinks.get(place.id)).toEqual(idsOf(fixture, ['Rings', 'Lotus']));
  const hung = [...fixture.artworks.values()].sort((a, b) => a.position - b.position).map(artwork => artwork.name);
  expect(hung.indexOf('Rings')).toBeLessThan(hung.indexOf('Lotus'));
});

// The tiles of a wall of four pieces or more: top and left of each, without the All button.
const tileBoxes = (view: Locator) => view.getByTestId('place-chooser').getByRole('radio')
  .evaluateAll(items => items.slice(1).map(item => item.getBoundingClientRect().toJSON()));

test('three pieces keep the row of words, four get tiles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fixture, place } = await wallFixture(page, 'customer', { made: squares(4) });
  const panel = await openCustomerPanel(page);
  await expect(panel.getByRole('radio')).toHaveText(['All 4', '1', '2', '3', '4']);
  fixture.placeLinks.set(place.id, idsOf(fixture, NAMES.slice(0, 3)));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('your-pieces').getByRole('button', { name: 'All together' }).click({ timeout: 60000 });
  await found(page);
  await expect(panel.getByRole('radio')).toHaveText(['All', '1Left', '2Middle', '3Right']);
  await expect(panel.getByTestId('place-who')).toHaveCount(0);
  await expect(panel.locator('.place-tiles')).toHaveCount(0);
});

test('six pieces: numbered tiles in the linked order, one or all, and a look reaches only who is chosen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { fixture, cards, place } = await wallFixture(page, 'customer', { sharedClock: true, made: squares(6) });
  // The saved order is not the order they hang in, and it wins.
  fixture.placeLinks.set(place.id, idsOf(fixture, ['Tree', 'Lotus', 'Mandala', 'Rings', 'Fern', 'Moon']));
  await cards[5].goOffline();
  const panel = await openCustomerPanel(page);
  const who = panel.getByTestId('place-who');
  const radios = panel.getByRole('radiogroup', { name: 'Which pieces' }).getByRole('radio');
  await expect(radios).toHaveText(['All 6', '1', '2', '3', '4', '5', '6']);
  await expect(choice(panel, 'Piece 1, Tree')).toHaveAttribute('title', 'Tree');
  await expect(choice(panel, 'Piece 2, Lotus')).toBeVisible();
  await expect(choice(panel, 'Piece 6, Moon, not found on this network')).toHaveAttribute('data-found', 'no');
  await expect(choice(panel, 'All 6')).toHaveAttribute('aria-checked', 'true');
  await expect(who).toHaveText('5 of 6 found');
  // One row, inside a small screen, each big enough for a thumb.
  const boxes = await tileBoxes(panel);
  expect(new Set(boxes.map(box => box.y)).size).toBe(1);
  for (const box of boxes) { expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44); }
  expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  const edge = (name: string) => choice(panel, name).evaluate(item => getComputedStyle(item).borderColor);
  const included = await edge('Piece 1, Tree');

  // Piece 3 alone. Choosing sends nothing, and the look goes to that card only.
  await choice(panel, 'Piece 3, Mandala').click();
  await expect(who).toHaveText('Playing on 3 · Mandala');
  await expect(panel.getByRole('radio', { checked: true })).toHaveText(['3']);
  expect(await edge('Piece 1, Tree')).not.toBe(included);
  for (const card of cards) expect(controls(card)).toHaveLength(0);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Plasma' }).click();
  await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1, 0, 0, 0]);
  await expect(panel.getByTestId('place-playing')).toHaveText('Look: Plasma');

  // The arrow keys walk the tiles in order and come round through All.
  await choice(panel, 'Piece 3, Mandala').press('ArrowRight');
  await expect(choice(panel, 'Piece 4, Rings')).toBeFocused();
  await expect(who).toHaveText('Playing on 4 · Rings');
  await page.keyboard.press('End');
  await expect(choice(panel, 'Piece 6, Moon, not found on this network')).toBeFocused();
  await expect(who).toHaveText('6 · Moon was not found');
  await expect(panel.getByTestId('place-row')).toHaveText(/Open Moon.*not found on this network/);
  await page.keyboard.press('ArrowRight');
  await expect(choice(panel, 'All 6')).toBeFocused();
  await expect(who).toHaveText('5 of 6 found');

  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('No change sent. Moon was not found on this network.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1, 0, 0, 0]);
  await panel.getByRole('button', { name: 'Play on available pieces' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 5 of 6.');
  expect(cards.map(card => card.state.currentId)).toEqual(['ocean', 'ocean', 'ocean', 'ocean', 'ocean', 'ember']);
});

test('twelve pieces make two rows of six, and All reaches every one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { cards } = await wallFixture(page, 'customer', { sharedClock: true, made: squares(12) });
  // The chooser is already interactive while the preview and looks are loading.
  // Hold back those lazy modules until the first measurement. A fast cache must
  // not hide a missing style dependency on the first visit.
  let release!: () => void;
  const lazy = new Promise<void>(ready => { release = ready; });
  await page.route(/\/Wall(?:Strip|Looks)(?:-[\w-]+)?\.jsx?(?:\?.*)?$/, async route => {
    await lazy;
    await route.fallback();
  });
  const panel = await openCustomerPanel(page);
  await expect(panel.getByRole('radio')).toHaveText(['All 12', ...NAMES.map((_, index) => `${index + 1}`)]);
  const boxes = await tileBoxes(panel).finally(release);
  for (const box of boxes) { expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44); }
  const rows = [...new Set(boxes.map(box => box.y))];
  expect(rows.map(y => boxes.filter(box => box.y === y).length)).toEqual([6, 6]);
  await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
  await expect(page.getByTestId('place-sentence')).toContainText('Changed on 12 of 12.', { timeout: 30000 });
  expect(cards.map(card => card.state.currentId)).toEqual(NAMES.map(() => 'aurora'));
  await choice(panel, 'Piece 12, Dune').click();
  await expect(panel.getByTestId('place-who')).toHaveText('Playing on 12 · Dune');
});

test('the wall view has the same tiles, in the side panel, and the bar stays one row', async ({ page }) => {
  const { cards, place } = await wallFixture(page, 'owner', { sharedClock: true, made: squares(6) });
  const wall = await openWall(page, place.id, 6);
  await expect(wall.locator('.wall-bar').getByRole('radio')).toHaveCount(0);
  const boxes = await tileBoxes(wall.locator('.wall-side'));
  expect(new Set(boxes.map(box => box.y)).size).toBe(1);
  for (const box of boxes) expect(box.width).toBeGreaterThanOrEqual(44);
  await wall.getByTestId('wall-piece').nth(2).press('Enter');
  await expect(choice(wall, 'Piece 3, Mandala')).toHaveAttribute('aria-checked', 'true');
  await expect(wall.getByTestId('place-who')).toHaveText('Playing on 3 · Mandala');
  await wall.getByRole('button', { name: 'Ocean' }).click();
  await expect(page.getByTestId('wall-sentence')).toHaveText('Changed on Mandala.');
  expect(cards.map(card => controls(card).length)).toEqual([0, 0, 1, 0, 0, 0]);
});

test.describe('wall screenshots', () => {
  test.skip(!process.env.LW_SHOT, 'screenshots are made on request');
  test.use({ deviceScaleFactor: 2 });
  const dir = process.env.LW_SHOT_DIR || '/mnt/project-files/three-as-one-1226/';

  // `made` pieces on the wall with a look on all; then, if asked, one piece chosen.
  async function shootWall(page: Page, name: string, made = SQUARES as { name: string; project: any }[], one: [string, string] | null = null) {
    const { place } = await wallFixture(page, 'owner', { sharedClock: true, made });
    const wall = await openWall(page, place.id, made.length);
    await wall.getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('wall-sentence')).toContainText('Playing left to right.');
    if (one) {
      await choice(wall, one[0]).click();
      await wall.getByRole('button', { name: one[1] }).click();
      await expect(page.getByTestId('wall-sentence')).toContainText('Changed on');
    }
    await page.mouse.move(5, 500);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${dir}${name}.png` });
  }

  test('screenshot the wall, all chosen', ({ page }) => shootWall(page, 'built-wall-all'));
  test('screenshot the wall, one piece chosen', ({ page }) => shootWall(page, 'built-wall-one-piece', SQUARES, ['2, Middle, Tree', 'Ocean']));
  test('screenshot a tree and a mandala', ({ page }) => shootWall(page, 'built-wall-tree-mandala', TREE_AND_MANDALA));

  test('screenshot the phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await wallFixture(page, 'customer', { sharedClock: true });
    const panel = await openCustomerPanel(page);
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-phone-all.png` });
    await choice(panel, '2, Middle, Tree').click();
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
    await expect(page.getByTestId('place-sentence')).toHaveText('Changed on Tree.');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-phone-one-piece.png` });
  });

  for (const [count, name, one] of [[3, 'built-chooser-3', ''], [6, 'built-chooser-6-one', 'Piece 3, Mandala'], [12, 'built-chooser-12-all', '']] as [number, string, string][]) {
    test(`screenshot the chooser with ${count} pieces`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await wallFixture(page, 'customer', { sharedClock: true, made: squares(count) });
      const panel = await openCustomerPanel(page);
      await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
      await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.', { timeout: 30000 });
      if (one) {
        await choice(panel, one).click();
        await panel.getByTestId('wall-looks').getByRole('button', { name: 'Ocean' }).click();
        await expect(page.getByTestId('place-sentence')).toContainText('Changed on');
      }
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${dir}${name}.png` });
    });
  }
  test('screenshot the wall view with 6 pieces', ({ page }) => shootWall(page, 'built-chooser-wall-6', squares(6), ['Piece 3, Mandala', 'Ocean']));

  test('screenshot linking', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await wallFixture(page, 'customer', { sharedClock: true });
    const panel = await openCustomerPanel(page);
    await panel.getByTestId('wall-looks').getByRole('button', { name: 'Aurora' }).click();
    await expect(page.getByTestId('place-sentence')).toContainText('Playing left to right.');
    await openLinking(panel);
    await plays(panel, 'Rings').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-link-step.png` });
    await panel.getByRole('button', { name: 'Done' }).click();
    await expect(panel.getByRole('radio')).toHaveCount(3);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-link-done.png` });
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('your-pieces-linked')).toHaveText('2 pieces play together');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}built-your-pieces-linked.png` });
  });
});
