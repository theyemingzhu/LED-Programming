// The recovery drill at the screen: what a person presses after losing the
// online library, a project, or a card. The library is the real one, on a
// throwaway copy; the cards are practice cards. docs/recovery.md
import { type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { test, expect } from './studioTest';

import { createPracticeCard } from './harness/practiceTiming';
import { createPracticeLibrary } from './harness/practiceLibrary';
import { openCardHome } from './harness/cardHomeSetup';
import { cardState } from './harness/cardStates';
import { chooseProjectAction } from './harness/projectActions';
import { useOwnerLayout } from './harness/ownerLayout';
import { createCloudLibraryClient } from '../src/lib/cloudLibraryClient.js';
import { createDefaultProject } from '../src/lib/projectModel.js';

test.describe.configure({ timeout: 180000 });
test.beforeEach(async ({ page }) => { await useOwnerLayout(page); });

const OLD_CARD = 'lw-b0fe81f61b44';
const NEW_CARD = 'lw-0123456789ab';

type Library = Awaited<ReturnType<typeof createPracticeLibrary>>;

function piece(id: string, name: string) {
  const project: any = createDefaultProject();
  project.id = id;
  project.name = name;
  project.layout.starterPending = false;
  project.layout.wiring.verified = true;
  project.layout.wiring.locked = true;
  project.layout.wiring.runs.forEach((run: Record<string, any>) => { run.verified = true; });
  const led = project.devices.standaloneController.led;
  led.colorOrder = led.colorOrder || 'GRB';
  led.colorOrderConfirmed = true;
  led.confirmedColorOrder = led.colorOrder;
  return project;
}

const clientOf = (library: Library) => createCloudLibraryClient({ fetchImpl: (url: string, init: any) => library.call(url, init) } as any);

async function openHome(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  if (!(await dialog.isVisible())) await page.getByTestId('topbar-brand').click();
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the full backup, saved from one library, fills an empty one', async ({ page }, testInfo) => {
  const studio = await createPracticeLibrary();
  const empty = await createPracticeLibrary();
  try {
    const client = clientOf(studio);
    const moon = await client.createProject({ title: 'Moon mandala', project: piece('lwproj-moon', 'Moon mandala') });
    await client.updateProject(moon.id, { baseRevision: 1, project: { ...piece('lwproj-moon', 'Moon mandala'), notes: 'second' } });
    const place = await client.createPlace({ name: 'Austin' });
    await client.createArtwork({ name: 'Moon', placeId: place.id, projectId: moon.id, cardId: OLD_CARD, position: 0 });

    await studio.install(page);
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    let dialog = await openHome(page);
    await dialog.getByRole('button', { name: 'Online library' }).click();
    await dialog.getByText('Backups and import', { exact: true }).click();
    await expect(dialog.getByTestId('last-full-backup')).toContainText('No full backup saved from this browser yet.');
    const saving = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download full backup' }).click();
    const download = await saving;
    const file = testInfo.outputPath('backup.json');
    await download.saveAs(file);
    await expect(dialog.getByTestId('last-full-backup')).toContainText('Last saved from this browser on');
    expect(JSON.parse(await readFile(file, 'utf8')).tables.project_revisions).toHaveLength(2);

    // The library is gone. The same browser now meets an empty one.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await empty.install(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    dialog = await openHome(page);
    await dialog.getByRole('button', { name: 'Online library' }).click();
    await dialog.getByText('Backups and import', { exact: true }).click();
    const choosing = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Restore from a backup' }).click();
    await (await choosing).setFiles(file);
    await expect(dialog.getByText(/^Put back 1 project, 1 piece/)).toBeVisible({ timeout: 30000 });

    const back = clientOf(empty);
    expect((await back.listRevisions(moon.id)).length).toBe(2);
    await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await expect(dialog.getByTestId('artwork-row')).toContainText('Moon');
  } finally {
    await studio.dispose();
    await empty.dispose();
  }
});

test('a project deleted by mistake is put back from Recently deleted', async ({ page }) => {
  const studio = await createPracticeLibrary();
  try {
    const client = clientOf(studio);
    const old = await client.createProject({ title: 'Old sketch', project: piece('lwproj-old', 'Old sketch') });
    await client.setArchived(old.id, true, { baseRevision: 1 });
    await studio.install(page);
    await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
    const dialog = await openHome(page);
    await dialog.getByRole('button', { name: 'Archived', exact: true }).click();
    const card = dialog.locator('.home-gallery').getByText('Old sketch', { exact: true });
    await expect(card).toBeVisible();
    await chooseProjectAction(page, 'Delete');
    const confirm = page.getByRole('dialog', { name: 'Delete Old sketch?' });
    await expect(confirm).toContainText('You can put it back for 30 days.');
    await confirm.getByRole('textbox').fill('Old sketch');
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();

    const deleted = dialog.getByTestId('recently-deleted');
    await expect(deleted).toContainText('Old sketch');
    await expect(card).toHaveCount(0);
    await deleted.getByRole('button', { name: 'Put back Old sketch' }).click();
    await expect(deleted).toHaveCount(0);
    await expect(card).toBeVisible();
    expect((await client.readProject(old.id)).document.name).toBe('Old sketch');
  } finally {
    await studio.dispose();
  }
});

for (const returnEarly of [false, true]) test('a lost card: the piece moves to a blank new one, and its project goes onto it'
  + (returnEarly ? ' with immediate Return to Card' : ''), async ({ page }, testInfo) => {
  const studio = await createPracticeLibrary();
  try {
    const client = clientOf(studio);
    const moon = await client.createProject({ title: 'Moon mandala', project: piece('lwproj-moon', 'Moon mandala') });
    const place = await client.createPlace({ name: 'Austin' });
    const artwork = await client.createArtwork({ name: 'Moon', placeId: place.id, projectId: moon.id, cardId: OLD_CARD, position: 0 });
    await client.publishArtwork(artwork.id, { revision: 1 });
    await client.reportArtwork(artwork.id, { installedRevision: 1, firmwareVersion: '1.8.1', buildNumber: 3424 });

    // The old card never answers again. A new one, with nothing on it, does.
    // Real timing: the first save restarts it, and the version must still be recorded.
    const { card } = createPracticeCard({ ...cardState('factory-blank'), ownerNoTouch: true } as any, { timing: 'real', restartAfterSaveMs: 14200, cardId: NEW_CARD });
    await studio.install(page);
    await card.install(page);
    await openCardHome(page, card);

    await expect(page.getByRole('button', { name: 'Load an existing project' })).toBeVisible({ timeout: 40000 });
    let dialog = await openHome(page);
    await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
    await expect(dialog.getByTestId('artwork-status')).toContainText('Online version 1 reported installed');
    const offer = dialog.getByTestId('attach-card');
    await offer.getByLabel('Artwork for the connected card').selectOption({ label: 'Austin: Moon (replace its card)' });
    await offer.getByRole('button', { name: 'Replace card' }).click();
    // The online version remains ready. The old card's installation report must not carry over.
    await expect(dialog.getByTestId('artwork-status')).toContainText('Online version 1 ready');
    await dialog.getByTestId('artwork-row').getByRole('button', { name: /^Moon/ }).click();
    await expect(dialog).toBeHidden({ timeout: 15000 });

    // Opening the saved design on a blank replacement never sends it by itself.
    expect(card.state.projectId).toBe('');
    expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/owner/capability')).toEqual([]);
    await page.getByRole('button', { name: 'Card setup and settings', exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath('replacement-first-save.png') });
    // Observe the actual setup panel through the first restart. A worker
    // reading "restarting" must not also be prompted to reconnect manually.
    await page.evaluate(() => {
      const samples: string[] = [];
      const watcher = new MutationObserver(() => {
        const body = document.querySelector<HTMLElement>('.card-workspace-body');
        if (!body) return;
        if (!/restart|checking (the )?(card|save|project)/i.test(body.textContent || '')) return;
        const text = body.innerText;
        if (!/restart|checking (the )?(card|save|project)/i.test(text)) return;
        const offered = Array.from(body.querySelectorAll('button'))
          .filter(b => !b.disabled && b.getClientRects().length && b.innerText.trim() === 'Reconnect this card');
        const label = offered.length ? 'restart + manual reconnect'
          : text.includes('Checking the save') ? 'verifying automatically' : 'restarting';
        if (samples.at(-1) !== label) samples.push(label);
      });
      watcher.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
      (window as any).__stopRestartSample = () => { watcher.disconnect(); return samples; };
    });
    // The report is part of the worker's actual save. Observe that request
    // instead of polling a second client all the way through a 14 s restart.
    const reported: number[] = [];
    page.on('response', response => {
      if (response.request().method() === 'POST' && response.url().endsWith('/artworks/' + artwork.id + '/report')
        && response.request().postDataJSON()?.installedRevision != null) reported.push(response.status());
    });
    await page.getByTestId('blank-card-save').click({ timeout: 30000 });
    await expect.poll(() => card.state.projectName, { timeout: 90000 }).toBe('Moon mandala');
    await page.getByRole('heading', { name: 'Checking the save', exact: true }).waitFor({ timeout: 32_000 });
    await page.screenshot({ path: testInfo.outputPath('replacement-restarting.png') });
    const returnButton = page.getByRole('button', { name: 'Return to Card', exact: true });
    if (returnEarly) {
      await returnButton.click({ timeout: 60_000 });
      await page.screenshot({ path: testInfo.outputPath('replacement-early-return.png') });
      await expect(page.getByRole('button', { name: 'Reconnect this card', exact: true })).toBeHidden();
    }
    await expect.poll(() => reported, { timeout: 90000 }).toHaveLength(1);
    expect(reported[0]).toBe(200);
    const [after] = (await client.listArtworks()).artworks;
    expect(after.id).toBe(artwork.id);
    expect(after.cardId).toBe(NEW_CARD);
    expect(after.installedRevision).not.toBeNull();
    expect(after.installedRevision).toBe(after.publishedRevision);
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
    await page.screenshot({ path: testInfo.outputPath('replacement-stored.png') });
    const states = await page.evaluate(() => (window as any).__stopRestartSample());
    expect.soft(states).toContain('verifying automatically');
    expect.soft(states).not.toContain('restart + manual reconnect');
    // Leave the colour check unanswered. The saved card and version must
    // still agree after returning to Projects and after a fresh opening.
    if (!returnEarly) await returnButton.click();
    for (const opening of ['after-save', 'reopened']) {
      if (opening === 'reopened') await page.reload({ waitUntil: 'domcontentloaded' });
      dialog = await openHome(page);
      await dialog.getByRole('button', { name: 'Artworks and places', exact: true }).click();
      await expect(dialog.getByTestId('artwork-status')).toHaveText(new RegExp('^Online version ' + after.installedRevision + ' reported installed( · Last online report |$)'), { timeout: 15_000 });
      await expect(dialog.getByTestId('attach-card')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath('replacement-' + opening + '.png') });
    }
    expect(card.requests.filter(r => r.method === 'POST' && r.path === '/api/config')).toHaveLength(1);
    expect(reported).toEqual([200]);
  } finally {
    await studio.dispose();
  }
});
