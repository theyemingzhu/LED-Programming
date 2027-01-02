import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createDefaultProject } from '../src/lib/projectModel.js';
import { allowLocalNetwork, installHttpsStudio, STUDIO_ORIGIN } from './harness/bridgeTransport';
import { createCardSimulator } from './harness/cardSimulator';
import { cardState } from './harness/cardStates';
import { LibraryFixture } from './harness/libraryFixture';
import { useOwnerLayout } from './harness/ownerLayout';
import { isLoopbackHost, isPrivateHost, physicalCardAllowed } from './harness/networkGuard';

const release = JSON.parse(await readFile(new URL('../public/firmware/release-manifest.json', import.meta.url), 'utf8'));
const oxygen = { id: 'lw-222222222222', name: 'Oxygen', title: 'Tree', host: '192.168.41.52' };
const neon = { id: 'lw-333333333333', name: 'Neon', title: 'Mandala', host: '192.168.41.53' };
const tab = (page: Page, card: typeof oxygen) => page.locator('.ct-tab[data-card="' + card.id + '"]');
const tile = (page: Page, card: typeof oxygen) => page.getByTestId('controller-panel')
  .getByRole('group', { name: card.name + ' · ' + card.id, exact: true });

async function setup(page: Page, baseURL: string, old = neon, screen = 'card', away = false) {
  if (physicalCardAllowed) throw Error('Use simulated cards only.');
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname), route => route.abort('connectionrefused'));
  await installHttpsStudio(page, baseURL);
  const library = new LibraryFixture('owner');
  await library.install(page);
  const boards = [];
  for (const card of [oxygen, neon]) {
    const project = createDefaultProject();
    project.id = 'lwproj-' + card.name.toLowerCase();
    project.name = card.title;
    project.layout.starterPending = false;
    const when = '2026-12-20T10:00:00.000Z';
    library.projects.set('p-' + card.name, {
      id: 'p-' + card.name, title: project.name, document: project, archived: false, revision: 1,
      createdAt: when, updatedAt: when, createdBy: library.email, lastEditor: library.email, revisions: [],
    } as any);
    // Deliberately misleading remembered builds. Only actual replies can inform the chips.
    library.accountCards.push({
      cardId: card.id, name: card.name, hostname: 'lightweaver-' + card.id.slice(-4) + '.local', address: card.host,
      firmwareVersion: '1.0.0', buildNumber: 101, projectId: project.id, projectTitle: project.name, lastSeenAt: when, createdAt: when,
    });
    const { firmwareVersion, buildId, buildNumber } = card === old
      ? { firmwareVersion: '1.9.1', buildNumber: 3500, buildId: 'b'.repeat(40) } : release;
    const board = createCardSimulator({
      ...cardState('installed-different'), projectId: project.id, projectName: project.name, exactWrites: true,
      firmwareVersion, buildNumber, buildId, ownerNoTouch: true, cardNameSupported: true, cardName: card.name,
    }, { cardId: card.id });
    board.state.bootId = 'boot-' + card.name;
    boards.push(board);
    await board.install(page, [card.host]);
    if (card === oxygen) await page.addInitScript(({ id, host, project }) => {
      if (window !== window.top) return;
      localStorage.setItem('lw_card_identity_v1', JSON.stringify({
        version: 1, id, firmwareVersion: '1.0.0', buildId: 'c'.repeat(40), address: host,
        exactWritesRequired: true, pickerSelectionId: 'worker-picked-' + id,
      }));
      localStorage.setItem('lw_first_run_guide_v1', 'done');
      localStorage.setItem('lw_chip_card_host', host);
      localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
      localStorage.setItem('lw_layout_lights_down_v1', 'off');
    }, { id: card.id, host: card.host, project });
  }
  if (away) library.accountCards.push({
    cardId: 'lw-444444444444', name: 'Rhodium', hostname: 'lightweaver-4444.local', address: '192.168.41.54',
    firmwareVersion: '1.9.1', buildNumber: 3500, projectId: null, projectTitle: null,
    lastSeenAt: '2026-12-21T10:00:00.000Z', createdAt: '2026-12-21T10:00:00.000Z',
  });
  await allowLocalNetwork(page);
  await page.goto(STUDIO_ORIGIN + '/#screen=' + screen, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', oxygen.id, { timeout: 20_000 });
  if (!away) await expect(tab(page, neon)).toHaveAttribute('data-dot', 'on');
  return boards;
}

function readOnly(boards: Awaited<ReturnType<typeof setup>>) {
  expect(boards.flatMap(board => board.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')
    .map(r => r.path))).toEqual([]);
}

for (const where of ['bar', 'control']) for (const card of [neon, oxygen]) {
  test(where + ' Update reviews only ' + card.name + ' with its own live version', async ({ page, baseURL }, info) => {
    const grants: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/firmware/update-grant') grants.push('grant');
    });
    await page.addInitScript(() => {
      (window as any).__updateStarts = 0;
      window.addEventListener('lw-hardware-operation-active', () => { (window as any).__updateStarts++; });
    });
    const boards = await setup(page, baseURL!, card);
    const current = card === neon ? oxygen : neon;
    const row = (c: typeof oxygen) => where === 'bar' ? tab(page, c) : tile(page, c);
    if (where === 'control') await page.getByTestId('controller-menu').press('Enter');
    for (const [c, version, build] of [[card, '1.9.1', 3500], [current, release.firmwareVersion, release.buildNumber]] as const) {
      const installed = row(c).getByTestId('card-chip-firmware');
      await expect(installed).toBeVisible();
      await expect(installed).toContainText(String(version));
      await expect(installed).toContainText(String(build));
      await expect(row(c)).toContainText(c.title);
    }
    await expect(row(current).getByRole('button', { name: /^Update/ })).toHaveCount(0);
    const update = row(card).getByRole('button', { name: /^Update/ });
    await expect(update).toHaveText(/Update/);
    await page.screenshot({ path: info.outputPath(where + '-desktop.png') });
    await page.setViewportSize({ width: 320, height: 760 });
    await expect(update).toBeInViewport();
    for (const c of [oxygen, neon]) {
      expect(await row(c).getByTestId('card-chip-firmware').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.screenshot({ path: info.outputPath(where + '-phone.png') });
    if (card === oxygen) await update.press('Enter');
    else await update.click();
    await expect(page).toHaveURL(/#screen=card&section=install$/);
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', card.id);
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-state', 'free');
    await expect(page.getByTestId('preserving-update-panel')).toBeVisible();
    await expect(page.getByTestId('preserving-update-panel')).toContainText('3500');
    expect(await page.evaluate(() => (window as any).__updateStarts)).toBe(0);
    expect(grants).toEqual([]);
    readOnly(boards);
  });
}

test('an absent card cannot offer an update from the previous status or account', async ({ page, baseURL }) => {
  const boards = await setup(page, baseURL!);
  await page.getByTestId('controller-menu').click();
  await expect(tile(page, neon).getByRole('button', { name: /^Update/ })).toBeVisible();
  await page.route('http://' + neon.host + '/api/status**', route => route.abort('connectionrefused'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(tile(page, neon)).toHaveAttribute('data-stale', 'true');
  await expect(tile(page, neon).getByRole('button', { name: /^Update/ })).toHaveCount(0);
  await expect(tab(page, neon)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('card-tabs-more').click();
  const offline = page.getByRole('dialog', { name: 'More cards' }).getByRole('button', { name: /Neon/ });
  await expect(offline).toContainText('Not connected here');
  await offline.click();
  await expect(page.getByTestId('card-summary-id')).toHaveText(neon.id);
  await expect(tab(page, neon)).toHaveCount(0);
  await expect(page.getByTestId('card-summary').getByRole('button', { name: /^Update/ })).toHaveCount(0);
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', oxygen.id);
  readOnly(boards);
});

test('an open Control panel retires both chip readings after 35s without a fresh reply', async ({ page, baseURL }) => {
  await page.clock.install();
  const boards = await setup(page, baseURL!, oxygen);
  await page.getByTestId('controller-menu').click();
  const update = tile(page, oxygen).getByRole('button', { name: /^Update/ });
  await expect(update).toBeVisible();
  await expect(tab(page, oxygen).getByTestId('footer-firmware-status')).toHaveRole('button');
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/api/status**', async route => { await pending; await route.abort('connectionrefused'); });
  try {
    await page.clock.fastForward(35_001);
    for (const card of [oxygen, neon]) {
      await expect(tile(page, card)).toHaveAttribute('data-stale', 'true');
      await expect(tile(page, card).getByTestId('card-chip-firmware')).toHaveCount(0);
      await expect(tab(page, card).getByTestId('card-chip-firmware')).toHaveCount(0);
    }
    await expect(update).toHaveCount(0);
    await expect(page.getByTestId('footer-firmware-status')).not.toHaveRole('button');
    readOnly(boards);
  } finally { resume(); }
});

test('one Update press refuses a changed boot before selecting the other card', async ({ page, baseURL }) => {
  const boards = await setup(page, baseURL!);
  const update = tab(page, neon).getByTestId('card-tab-update');
  await expect(update).toBeVisible();
  boards[1].state.bootId = 'different-boot';
  await update.click();
  await expect(page.getByTestId('card-summary')).toContainText('The project on this card changed');
  await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', oxygen.id);
  await expect(page).not.toHaveURL(/section=install/);
  await expect(page.getByTestId('preserving-update-panel')).toHaveCount(0);
  readOnly(boards);
});

test.describe('touch firmware review', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 740 } });

  test('two local chips stay readable beside one away card', async ({ page, baseURL }, info) => {
    await useOwnerLayout(page);
    const boards = await setup(page, baseURL!, oxygen, 'layout', true);
    const more = page.getByTestId('card-tabs-more');
    await expect(tab(page, oxygen).getByTestId('card-chip-firmware')).toBeVisible();
    await expect(tab(page, neon)).toHaveAttribute('data-dot', 'on');
    for (const width of [390, 381, 375, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(more).toBeVisible();
      await expect(more).toHaveText('1 more', { timeout: 6000 }).catch(async error => {
        await page.screenshot({ path: info.outputPath('two-here-one-away-' + width + '.png') });
        throw error;
      });
      for (const card of [oxygen, neon]) {
        const slot = tab(page, card);
        const label = slot.locator('.ct-name');
        const version = slot.getByTestId('card-chip-firmware');
        await expect(label).toHaveText(card.name);
        await expect(version).toContainText(String(card === oxygen ? 3500 : release.buildNumber));
        for (const field of [label, version]) {
          await expect(field).toBeInViewport({ ratio: 1 });
          expect.soft(await field.evaluate(el => el.scrollWidth - el.clientWidth), card.name + ' ' + width).toBeLessThanOrEqual(1);
        }
      }
      for (const field of [tab(page, oxygen).getByRole('button', { name: /^Update/ }), more,
        page.getByTestId('controller-menu'), page.getByTestId('card-tabs-add'), page.getByTestId('studio-freshness'),
        ...[oxygen, neon].flatMap(c => [tab(page, c).locator('.ct-name'), tab(page, c).getByTestId('card-chip-firmware')])]) {
        await expect(field).toBeInViewport({ ratio: 1 });
        expect.soft(await field.evaluate(n => {
          const b = n.getBoundingClientRect();
          return n.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
        }), String(field) + ' ' + width).toBe(true);
      }
      await expect(tab(page, neon).getByRole('button', { name: /^Update/ })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath('two-here-one-away-' + width + '.png') });
    }
    await more.tap();
    const entry = page.getByRole('dialog', { name: 'More cards' }).getByRole('button', { name: /Rhodium/ });
    await expect(entry).toContainText('Not connected here');
    await expect(entry).not.toContainText(/Update/);
    readOnly(boards);
  });

  test('one tap on the second Layout chip reviews only Neon and leaves control free', async ({ page, baseURL }, info) => {
    const boards = await setup(page, baseURL!, neon, 'layout');
    const update = tab(page, neon).getByTestId('card-tab-update');
    await expect(update).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('touch-before.png') });
    const clipped = await page.locator('.ct-slot :is(.ct-name, .ct-piece, .ct-firmware)').evaluateAll(items =>
      items.filter(item => item.scrollWidth > item.clientWidth + 1 || !item.clientWidth).map(item => item.textContent));
    expect(clipped).toEqual([]);
    await update.tap();
    await expect(page).toHaveURL(/#screen=card&section=install$/);
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-card-id', neon.id);
    await expect(page.getByTestId('controller-menu')).toHaveAttribute('data-state', 'free');
    await expect(page.getByTestId('preserving-update-panel')).toContainText('3500');
    await page.screenshot({ path: info.outputPath('touch-review.png') });
    readOnly(boards);
  });
});

test('Layout retains two readable names, versions and a reachable Update beside Studio', async ({ page, baseURL }, info) => {
  const boards = await setup(page, baseURL!, neon, 'layout');
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const update = tab(page, neon).getByTestId('card-tab-update');
    await expect(update).toBeInViewport({ ratio: 1 });
    await page.locator('.status-bar').screenshot({ path: info.outputPath('layout-' + width + '.png') });
    for (const el of [update, page.getByTestId('controller-menu'), page.getByTestId('card-tabs-add'), page.getByTestId('studio-freshness'),
      ...[oxygen, neon].flatMap(c => [tab(page, c).locator('.ct-name'), tab(page, c).getByTestId('card-chip-firmware')])]) {
      await expect(el).toBeInViewport({ ratio: 1 });
      expect.soft(await el.evaluate(n => n.scrollWidth - n.clientWidth), String(el) + ' ' + width).toBeLessThanOrEqual(1);
      expect.soft(await el.evaluate(n => {
        const b = n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      }), String(el) + ' ' + width).toBe(true);
    }
  }
  readOnly(boards);
});
