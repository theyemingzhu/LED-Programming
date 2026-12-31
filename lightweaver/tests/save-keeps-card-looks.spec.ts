// L1 (todo/plans/practice-card-interruptions.md): live Studio 2738 on the real
// card sent a project holding only Fire after "Open installed project", and
// five of the card's six looks were wiped. Whatever made the draft short, the
// save must not quietly remove looks the owner did not remove.
//
//   1. Six looks on the card, "Open installed project" reads back short (one
//      look): Save to card is stopped, nothing is sent, the card keeps six;
//      "Keep the card's looks" restores them and the next save carries six.
//   2. Deliberate deletion removes only the selected combo on this card.
//   3. A partial comparison stops both Save and an explicit replacement.
//   4. The next card retains its own protection when the owner switches.
import { openSavedLooks } from './helpers/saved-looks';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';

// Like the bench card: one stock look and five the owner made (combos).
const SIX = ['fire', 'combo-aurora', 'combo-plasma', 'combo-ocean', 'combo-ripple', 'combo-sparkle'];
const incompleteComparison = (page: Page) => page.getByText(/could not (?:read|check|verify) (?:all|every).*look/i).first();

test.describe.configure({ timeout: 150_000 });

test.beforeEach(async ({ page }) => {
  // Only intercepted card requests and the local Studio may respond.
  await page.context().route(url => !['localhost', '127.0.0.1'].includes(url.hostname), route => route.abort('connectionrefused'));
});

function sixLookCard(other = false) {
  const spec = {
    ...cardState('playing'),
    ...(other ? { projectId: 'lwproj-second-piece', projectName: 'Second piece', projectFingerprint: 'b'.repeat(32),
      exactWrites: true, ownerNoTouch: true } : {}),
    patterns: SIX.map(id => ({ id, label: id.replace(/-/g, ' ').replace(/^\w/, c => c.toUpperCase()) })),
    currentIndex: 0,
    currentId: 'fire',
  };
  const card = createCardSimulator(spec, other ? { cardId: 'lw-02a0b1c2d3f5' } : {});
  card.state.installedLooks = SIX.map(id => id === 'fire'
    ? { id, label: 'Fire', patternId: id, brightness: 0.9, speed: 1 }
    // A combo carries its sections' own patterns, as on the real card
    // (fixtures/real-card-bench-2026-11-23-patterns.json); without them its
    // section pattern reads as "combo-…", which Studio rightly calls unsupported.
    : {
      id, label: id.replace(/^combo-/, ''), mode: 'combo', preset: id.replace(/^combo-/, ''), patternId: id.replace(/^combo-/, ''), brightness: 0.9, speed: 1,
      zones: [{ id: 'zone-all', label: 'All lights', patternId: id.replace(/^combo-/, ''), brightness: 1, speed: 1 }],
    });
  return { card, spec };
}

async function connect(page: Page, card: ReturnType<typeof createCardSimulator>, { shortReadBack = false } = {}) {
  await card.install(page);
  // The draft opening short. Studio now refuses a look list it cannot read
  // whole, or one shorter than the card's own look count, so the second line
  // of defence is proved on an older card that reports no look count and
  // answers one valid look: only while Studio opens the installed project.
  const state = card.state as { omitLookCount?: boolean; patternsReadBackLimit?: number };
  if (shortReadBack) { state.omitLookCount = true; state.patternsReadBackLimit = 1; }
  await page.addInitScript(({ id, firmwareVersion, buildId }) => {
    if (localStorage.getItem('lw_card_identity_v1')) return;
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({ version: 1, id, firmwareVersion, buildId }));
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: card.state.cardId, firmwareVersion: card.state.firmwareVersion, buildId: card.state.buildId });
  await page.goto('/#screen=card', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(async () => {
    const { getSharedCardLink } = await import('/src/lib/cardLink.js');
    return /^connected-/.test(String(getSharedCardLink().getState()?.state || ''));
  }), { timeout: 30_000 }).toBe(true);
  const open = page.getByTestId('installed-project-open');
  // Never wait on a busy button without a limit: Studio may be opening the
  // card's project by itself.
  if (await open.isEnabled({ timeout: 15_000 }).catch(() => false)) {
    await open.click({ timeout: 5_000 }).catch(() => {});
  }
  await expect.poll(() => page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')?.id || ''; } catch { return ''; }
  }), { timeout: 30_000 }).toBe(card.state.projectId);
  if (shortReadBack) { delete state.omitLookCount; delete state.patternsReadBackLimit; }
}

const configWrites = (card: ReturnType<typeof createCardSimulator>) => card.requests.filter(r => r.method === 'POST' && ['/api/config', '/api/wiring/candidate'].includes(r.path));
const lookIds = (body: any) => ((body?.looks || body?.candidate?.looks || []) as { id: string }[]).map(look => look.id);

function expectOnlyOceanRemoved(card: ReturnType<typeof createCardSimulator>) {
  const sent = lookIds(configWrites(card).at(-1)?.body);
  // The five other original IDs must survive. A live stock Ocean startup
  // entry is distinct from the owner's saved combo-ocean and can be added.
  expect(sent.filter(id => SIX.includes(id)).sort()).toEqual(SIX.filter(id => id !== 'combo-ocean').sort());
  expect(sent.filter(id => !SIX.includes(id) && id !== 'ocean')).toEqual([]);
  expect(new Set(sent).size).toBe(sent.length);
}

test('six looks on the card, the project opened short: Save to card stops, and Keep the card\'s looks restores them', async ({ page }) => {
  const { card } = sixLookCard();
  await connect(page, card, { shortReadBack: true });
  const draftLooks = await page.evaluate(() => (JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').devices?.standaloneController?.looks || []).length);
  expect(draftLooks, 'fixture: the draft opened short').toBeLessThan(SIX.length - 1);

  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeEnabled({ timeout: 30_000 });
  const before = configWrites(card).length;
  await save.click();
  const guard = page.getByTestId('look-loss-guard');
  await expect(guard, 'the save that would drop looks is stopped').toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/the card holds 6 looks, and this save would send/).first()).toBeVisible();
  expect(configWrites(card).length - before, 'nothing was sent').toBe(0);
  expect(card.state.patterns.map(p => p.id).sort(), 'the card still holds its six looks').toEqual([...SIX].sort());

  await page.getByTestId('look-loss-keep').click();
  await expect(page.getByText(/Kept the card's looks/)).toBeVisible({ timeout: 20_000 });
  await save.click();
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 60_000 });
  const sent = lookIds(configWrites(card).at(-1)?.body);
  for (const id of SIX) expect.soft(sent, `the save carries ${id}`).toContain(id);
  await expect(guard).toHaveCount(0);
});

test('the owner deletes Ocean on purpose: the five other saved looks survive without a warning', async ({ page }) => {
  const { card } = sixLookCard();
  await connect(page, card);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await openSavedLooks(page);
  await page.getByTestId('project-stack-card').getByRole('button', { name: 'Edit ocean', exact: true }).click();
  await page.getByTestId('look-delete').click();
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeEnabled({ timeout: 30_000 });
  const before = configWrites(card).length;
  await save.click();
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 60_000 });
  await expect(page.getByTestId('look-loss-guard')).toHaveCount(0);
  expect(configWrites(card).length - before, 'one deliberate save').toBe(1);
  expectOnlyOceanRemoved(card);
});

for (const [screen, route, button] of [
  ['Patterns', '#screen=pattern', 'pattern-install-on-card'],
  ['Card', '#screen=card&section=setup&task=install-project', 'layout-send-to-card'],
] as const) test(screen + ' protects a known six-look installation on another short read during Save', async ({ page }, info) => {
  const { card } = sixLookCard();
  await connect(page, card, { shortReadBack: true });
  const state = card.state as { omitLookCount?: boolean; patternsReadBackLimit?: number };
  expect(state.omitLookCount).toBeUndefined();
  expect(card.state.patterns).toHaveLength(6);
  // The card now reports six in firmware-info. Its pattern reply is
  // syntactically valid but still contains only the first one.
  state.patternsReadBackLimit = 1;
  await page.evaluate(hash => { window.location.hash = hash; }, route);
  const save = page.getByTestId(button);
  await expect(save).toBeEnabled({ timeout: 30_000 });
  expect(configWrites(card)).toHaveLength(0);
  const start = card.requests.length;
  await save.click();
  await expect.poll(() => card.requests.slice(start).some(r => r.path === '/api/patterns')).toBe(true);
  const warning = incompleteComparison(page);
  await expect.poll(async () => (await warning.isVisible()) || configWrites(card).length > 0).toBe(true);
  await page.screenshot({ path: info.outputPath('unverified-look-list.png') });
  expect(configWrites(card).length, 'the comparison could not account for five looks').toBe(0);
  await expect(warning).toBeVisible();
  await expect(page.getByTestId('look-loss-replace')).toHaveCount(0);
  expect(card.state.patterns.map(p => p.id)).toEqual(SIX);
  // A normal read on the next deliberate attempt must bring back the
  // existing Keep / Replace choice without weakening the original guard.
  delete state.patternsReadBackLimit;
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByTestId('look-loss-guard')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('look-loss-keep')).toBeEnabled();
  expect(configWrites(card)).toHaveLength(0);
  if (screen === 'Card') {
    // Card uses a different save handler from Patterns. The reviewed list
    // must authorize this fresh press without making the warning loop.
    await page.getByTestId('look-loss-replace').click();
    await expect.poll(() => configWrites(card).length, { timeout: 30_000 }).toBe(1);
    await expect(page.getByTestId('look-loss-guard')).toHaveCount(0);
    expect(lookIds(configWrites(card)[0].body)).toEqual(['fire']);
    await expect.poll(() => card.state.patterns.map(p => p.id)).toEqual(['fire']);
    expect(configWrites(card)).toHaveLength(1);
  }
});

test('Replace anyway only covers a complete comparison on that press', async ({ page }, info) => {
  const { card } = sixLookCard();
  await connect(page, card, { shortReadBack: true });
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  const save = page.getByTestId('pattern-install-on-card');
  const replace = page.getByTestId('look-loss-replace');
  await expect(save).toBeEnabled({ timeout: 30_000 });
  await save.click();
  await expect(replace).toBeVisible();
  expect(configWrites(card)).toHaveLength(0);
  const state = card.state as { patternsReadBackLimit?: number };
  // The owner saw the six original looks. The list becomes incomplete
  // before the next comparison. An unreadable list is not a new choice.
  state.patternsReadBackLimit = 1;
  await replace.click();
  const warning = incompleteComparison(page);
  await expect.poll(async () => (await warning.isVisible()) || configWrites(card).length > 0).toBe(true);
  await page.screenshot({ path: info.outputPath('replace-short-read.png') });
  expect(configWrites(card).length, 'the latest comparison is incomplete').toBe(0);
  await expect(warning).toBeVisible();
  await expect(replace).toHaveCount(0);
  expect(card.state.patterns.map(p => p.id)).toEqual(SIX);
  // A new press must ask again. A fresh, deliberate replacement still works.
  delete state.patternsReadBackLimit;
  await expect(save).toBeEnabled();
  await save.click();
  await expect(replace).toBeVisible();
  expect(configWrites(card)).toHaveLength(0);
  await replace.click();
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 60_000 });
  expect(configWrites(card)).toHaveLength(1);
  expect(lookIds(configWrites(card)[0].body)).toEqual(['fire']);
});

test('deleting a saved look on the first card cannot authorize losing a look after switching cards', async ({ page }, info) => {
  const { card: first } = sixLookCard();
  const { card: second } = sixLookCard(true);
  const secondHost = 'lightweaver-d3f5.local';
  await second.install(page, [secondHost]);
  await page.addInitScript(record => {
    const key = 'lw_card_picker_card_v1:' + record.id;
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(record));
  }, { id: second.state.cardId, host: secondHost, projectId: second.state.projectId,
    projectTitle: 'Second piece', exactWrites: true, lastSeenAt: new Date().toISOString() });
  await connect(page, first);
  await page.evaluate(() => { window.location.hash = '#screen=pattern'; });
  await openSavedLooks(page);
  await page.getByTestId('project-stack-card').getByRole('button', { name: 'Edit ocean', exact: true }).click();
  await page.getByTestId('look-delete').click();
  const save = page.getByTestId('pattern-install-on-card');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toHaveAttribute('data-save-state', 'on-card', { timeout: 45_000 });
  const firstCount = configWrites(first).length;
  expect(firstCount).toBe(1);
  expectOnlyOceanRemoved(first);
  // An older card opens with one missing look. The full list is available
  // again for the last comparison immediately before Save.
  const older = second.state as { omitLookCount?: boolean; patternsReadBackLimit?: number };
  older.omitLookCount = true;
  older.patternsReadBackLimit = 5;
  const tab = page.locator(`.ct-tab[data-card="${second.state.cardId}"]`);
  await tab.locator('.ct-main').click();
  const project = () => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
    const playlist = draft.devices?.standaloneController?.playlist || [];
    return { id: draft.id, ids: playlist.map((entry: { id: string }) => entry.id) };
  });
  await expect.poll(async () => (await project()).id, { timeout: 25_000 }).toBe(second.state.projectId);
  expect((await project()).ids).toEqual(SIX.slice(0, 5));
  delete older.omitLookCount;
  delete older.patternsReadBackLimit;
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', second.state.cardId);
  if (!(await save.isVisible())) await page.getByRole('button', { name: 'Patterns', exact: true }).first().click();
  await expect(save).toBeEnabled();
  expect(configWrites(second).length).toBe(0);
  await save.click();
  const guard = page.getByTestId('look-loss-guard');
  await expect.poll(async () => (await guard.isVisible()) || configWrites(second).length > 0).toBe(true);
  await page.screenshot({ path: info.outputPath('second-card-save.png') });
  expect(configWrites(second).length, 'the first deletion belongs to the first card').toBe(0);
  await expect(guard).toBeVisible();
  await expect(guard).toContainText('1 look would be removed');
  expect(configWrites(first)).toHaveLength(firstCount);
  expect(second.state.patterns.map(p => p.id)).toEqual(SIX);
});
