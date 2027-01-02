import { type Page } from '@playwright/test';
import { test, expect } from './studioTest';
import { LibraryFixture } from './harness/libraryFixture';
import { isLoopbackHost, isPrivateHost } from './harness/networkGuard';

// The Home screen: the one place for projects, files and accounts. It lives in
// the URL as `home=<page>` on top of whatever screen is current.

async function seedBrowserProjects(page: Page, names: string[]) {
  await page.evaluate(async list => {
    const storage = await import('/src/lib/projectStorage.js');
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    list.forEach((name: string, index: number) => {
      const project: any = createDefaultProject();
      project.id = `home-${index}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      project.name = name;
      storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(project, { now: Date.now() - index * 86_400_000 }));
    });
  }, names);
}

const home = (page: Page) => page.getByRole('dialog', { name: 'Projects' });

test('Home opens from the Projects button and from the logo, and closes back to the same screen', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  await expect(home(page)).toBeVisible();
  await expect(page).toHaveURL(/#.*home=recent/);
  await expect(home(page).getByRole('button', { name: 'Close Projects' })).toContainText('Back to Layout');
  await home(page).getByRole('button', { name: 'Close Projects' }).click();
  await expect(home(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#screen=layout');

  await page.getByTestId('topbar-brand').click();
  await expect(home(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(home(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#screen=layout');
});

test('the browser Back button closes Home', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  await expect(home(page)).toBeVisible();
  await page.goBack();
  await expect(home(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#screen=layout');
});

test('a screen that assigns the hash closes Home by itself', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  await expect(home(page)).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#screen=card&section=overview'; });
  await expect(home(page)).toHaveCount(0);
});

test('the left column switches pages and each page names itself in the URL', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  const nav = home(page).getByRole('navigation', { name: 'Project libraries' });
  await expect(nav.getByRole('button', { name: 'Recent' })).toHaveAttribute('aria-pressed', 'true');
  for (const [name, param] of [
    ['Online library', 'online'], ['On this device', 'device'], ['Files on this computer', 'files'],
    ['Artworks and places', 'artworks'], ['Cards', 'cards'],
  ] as const) {
    await nav.getByRole('button', { name, exact: true }).click();
    await expect(nav.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(new RegExp(`home=${param}`));
    await expect(home(page).getByRole('heading', { level: 2, name })).toBeVisible();
  }
  // Signed out: no people page, no archive.
  await expect(nav.getByRole('button', { name: 'People and access' })).toHaveCount(0);
  await expect(nav.getByRole('button', { name: 'Archived' })).toHaveCount(0);
});

test('search, filter, sort and the grid or list view work, and the view survives a reload', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await seedBrowserProjects(page, ['Amber Canopy', 'Blue Current', 'Zebra Wall']);
  await page.getByTestId('topbar-brand').click();
  const cards = home(page).getByTestId('browser-project-row');
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText('Amber Canopy');

  await home(page).getByRole('searchbox', { name: 'Search projects' }).fill('blue');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Blue Current');
  const search = home(page).getByRole('searchbox', { name: 'Search projects' });
  await search.fill('no-such-title');
  await home(page).getByRole('button', { name: 'Clear filters' }).press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(cards).toHaveCount(3);

  await home(page).getByRole('combobox', { name: 'Filter' }).selectOption('online');
  await expect(cards).toHaveCount(0);
  await home(page).getByRole('combobox', { name: 'Filter' }).selectOption('device');
  await expect(cards).toHaveCount(3);

  await home(page).getByRole('combobox', { name: 'Sort' }).selectOption('name');
  await expect(cards.last()).toContainText('Zebra Wall');
  await expect(cards.first()).toContainText('Amber Canopy');

  await expect(home(page).getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true');
  await home(page).getByRole('button', { name: 'List view' }).click();
  await expect(home(page).getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(home(page).locator('.home-gallery')).toHaveAttribute('data-view', 'list');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  await expect(home(page).getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
  await expect(home(page).locator('.home-gallery')).toHaveAttribute('data-view', 'list');
});

test('opening a project from its card closes Home and leaves the owner on the same screen', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await seedBrowserProjects(page, ['Amber Canopy', 'Blue Current']);
  await page.getByTestId('topbar-brand').click();
  await home(page).getByRole('button', { name: 'Open Blue Current' }).click();
  await expect(home(page)).toHaveCount(0);
  await expect(page.locator('.crumb .proj')).toHaveText('Blue Current');
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#screen=layout');
});

test('the more menu renames and duplicates a browser project, and Escape closes only the menu', async ({ page }) => {
  // A slow machine draws its next frame late. The menu must already have the keyboard by then.
  await page.addInitScript(() => {
    const draw = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => window.setTimeout(() => draw(callback), 400) as unknown as number;
    window.cancelAnimationFrame = id => window.clearTimeout(id);
  });
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await seedBrowserProjects(page, ['Amber Canopy']);
  await page.getByTestId('topbar-brand').click();
  const card = home(page).getByTestId('browser-project-row');
  await card.getByRole('button', { name: 'More for Amber Canopy' }).click();
  const menu = home(page).getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Rename', 'Duplicate', 'Save a copy to computer', 'Delete']);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(home(page)).toBeVisible();
  await expect(card.getByRole('button', { name: 'More for Amber Canopy' })).toBeFocused();

  await card.getByRole('button', { name: 'More for Amber Canopy' }).click();
  await home(page).getByRole('menuitem', { name: 'Rename' }).click();
  await card.getByRole('textbox', { name: 'Rename browser project' }).fill('Amber Gate');
  await card.getByRole('button', { name: 'Save name' }).click();
  await expect(home(page).getByRole('button', { name: 'Open Amber Gate' })).toBeVisible();

  await home(page).getByRole('button', { name: 'More for Amber Gate' }).click();
  await home(page).getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(home(page).getByTestId('browser-project-row')).toHaveCount(2);
});

test('a pending browser duplicate preserves every project when another write fills the library', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const names = Array.from({ length: 23 }, (_, index) => `Project ${index + 1}`);
  await seedBrowserProjects(page, names);
  await page.getByTestId('topbar-brand').click();
  const projects = home(page);
  await projects.getByRole('button', { name: 'More for Project 1', exact: true }).click();

  await page.evaluate(async () => {
    const storage = await import('/src/lib/projectStorage.js');
    await new Promise<void>(locked => {
      const heldLock = new Promise<void>(release => {
        (window as Window & { releaseProjectLibraryTestLock?: () => void }).releaseProjectLibraryTestLock = release;
      });
      void navigator.locks.request(storage.PROJECT_LIBRARY_SAVE_LOCK, async () => {
        locked();
        await heldLock;
      });
    });
  });
  await projects.getByRole('menuitem', { name: 'Duplicate' }).click();
  const recordsBeforeRelease = await page.evaluate(async () => {
    const storage = await import('/src/lib/projectStorage.js');
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const project = { ...createDefaultProject(), name: 'Last free slot' };
    try {
      const records = storage.listProjectLibraryRecords();
      storage.saveProjectLibraryRecord(storage.createProjectLibraryRecord(project));
      return records.map(record => record.name);
    } finally {
      (window as Window & { releaseProjectLibraryTestLock?: () => void }).releaseProjectLibraryTestLock?.();
    }
  });
  expect(recordsBeforeRelease).toHaveLength(23);
  await expect(projects.getByText('This browser keeps at most 24 projects. Delete one first.')).toBeVisible();
  const saved = await page.evaluate(async () => {
    const storage = await import('/src/lib/projectStorage.js');
    return storage.listProjectLibraryRecords().map(record => record.name);
  });
  expect(saved.sort()).toEqual([...names, 'Last free slot'].sort());
});

test('a click outside closes the more menu', async ({ page }) => {
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await seedBrowserProjects(page, ['Amber Canopy']);
  await page.getByTestId('topbar-brand').click();
  await home(page).getByRole('button', { name: 'More for Amber Canopy' }).click();
  await expect(home(page).getByRole('menu')).toBeVisible();
  await home(page).getByRole('heading', { level: 2 }).click();
  await expect(home(page).getByRole('menu')).toHaveCount(0);
});

async function openSwitcherLayout(page: Page) {
  // Model only the two ordinary startup reads with no card connected.
  for (const host of ['lightweaver.local', '192.168.4.1']) {
    await page.route(`http://${host}/api/status`, route =>
      route.request().method() === 'GET' ? route.abort('connectionrefused') : route.fallback());
  }
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
}

test('the quick switcher lists recent projects, opens one, and reaches Home and Open file', async ({ page }) => {
  await openSwitcherLayout(page);
  await seedBrowserProjects(page, ['One', 'Two', 'Three', 'Four', 'Five', 'Six']);
  const switcher = page.getByTestId('topbar-project-switcher');
  await expect(switcher).toHaveAttribute('aria-haspopup', 'menu');
  await switcher.click();
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  await expect(menu.getByRole('menuitem')).toHaveCount(7);
  await expect(menu.getByRole('menuitem').first()).toContainText('One');
  await expect(menu.getByRole('menuitem', { name: 'Six' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(home(page)).toHaveCount(0);

  await switcher.click();
  await menu.getByRole('menuitem', { name: /^Two/ }).click();
  await expect(page.locator('.crumb .proj')).toHaveText('Two');

  await switcher.click();
  await page.getByRole('menuitem', { name: 'All projects…' }).click();
  await expect(home(page)).toBeVisible();
  await expect(page).toHaveURL(/home=recent/);
});

// Delay only the delivery of the remembered-file list. The projects, file
// handle and browser click are real. No second click can follow a moving row.
async function delayRecentFile(page: Page) {
  await page.evaluate(async () => {
    const { rememberProjectFile } = await import('/src/lib/projectFileHandles.js');
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const file = await (await navigator.storage.getDirectory()).getFileHandle('newer.lw.json', { create: true });
    const project = { ...createDefaultProject(), id: 'newer-file', name: 'Newer file' };
    const writer = await file.createWritable();
    await writer.write(JSON.stringify(project));
    await writer.close();
    await rememberProjectFile(file, { projectName: project.name, projectId: project.id, savedAt: Date.now() + 60_000 });
  });
  await holdRecentFileList(page);
}

async function holdRecentFileList(page: Page) {
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.getAll;
    const pending: IDBRequest[] = [];
    let delayed = true;
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = original.apply(this, args);
      if (this.transaction.db.name === 'lw-project-files' && this.name === 'files') {
        request.addEventListener('success', event => {
          if (!delayed) return;
          event.stopImmediatePropagation();
          pending.push(request);
        }, { once: true });
      }
      return request;
    };
    (window as any).finishRecentFiles = () => {
      if (!pending.length) return false;
      delayed = false;
      IDBObjectStore.prototype.getAll = original;
      for (const request of pending) request.dispatchEvent(new Event('success'));
      return true;
    };
  });
}

test('a late Recent file cannot take the project under the pointer', async ({ page }) => {
  await openSwitcherLayout(page);
  await seedBrowserProjects(page, ['One', 'Two']);
  await delayRecentFile(page);
  const trigger = page.getByTestId('topbar-project-switcher');
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  const first = menu.getByRole('menuitem', { name: /^One/ });
  await expect(first).toBeFocused();
  const box = (await first.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await expect.poll(() => page.evaluate(() => (window as any).finishRecentFiles())).toBe(true);
  await expect(menu.getByRole('menuitem', { name: /^Newer file/ })).toBeVisible();
  await page.mouse.click(x, y);
  await expect(page.locator('.crumb .proj')).toHaveText('One');
  await trigger.click();
  await expect(menu.getByRole('menuitem').first()).toContainText('Newer file');
});

test('a late Recent file preserves the arrow-key target and both menu actions', async ({ page }) => {
  // Opening across an account change retires the menu's selection. Settle
  // the guest session first so only the remembered file arrives late.
  await new LibraryFixture(null).install(page);
  await openSwitcherLayout(page);
  await page.getByTestId('topbar-brand').click();
  await expect(home(page).getByTestId('home-status')).toContainText('Not signed in');
  await home(page).getByRole('button', { name: 'Close Projects' }).click();
  await expect(home(page)).toHaveCount(0);
  await seedBrowserProjects(page, ['One', 'Two', 'Three', 'Four', 'Five']);
  await delayRecentFile(page);
  const trigger = page.getByTestId('topbar-project-switcher');
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  const rows = menu.getByRole('menuitem');
  await expect(rows.first()).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await expect(rows.nth(4)).toBeFocused();
  await expect.poll(() => page.evaluate(() => (window as any).finishRecentFiles())).toBe(true);
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(rows.nth(4)).toHaveText(/Five/);
  await expect(rows.nth(4)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'All projects…' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Open file…' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows.first()).toContainText('Newer file');
  await expect(rows).toHaveCount(7);
});

test('a session change closes a held Recent selection without opening a project', async ({ page }) => {
  await new LibraryFixture('worker').install(page);
  let release!: () => void;
  const response = new Promise<void>(done => { release = done; });
  await page.route('**/api/account/session', async route => {
    await response;
    await route.fallback();
  });
  const trigger = page.getByTestId('topbar-project-switcher');
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  try {
    await openSwitcherLayout(page);
    await seedBrowserProjects(page, ['One', 'Two']);
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('menuitem', { name: /^One/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: /^Two/ })).toBeFocused();
  } finally {
    release();
  }
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', /^Account:/);
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.locator('.crumb .proj')).toHaveText('Untitled Project');
});

test('the quick switcher checks a remembered file renamed after hover', async ({ page }) => {
  await openSwitcherLayout(page);
  await delayRecentFile(page);
  const trigger = page.getByTestId('topbar-project-switcher');
  await trigger.hover();
  await trigger.focus();
  await expect.poll(() => page.evaluate(() => (window as any).finishRecentFiles())).toBe(true);
  // A second connection writes the same record without notifying this tab.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('lw-project-files');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('files', 'readwrite');
      const store = tx.objectStore('files');
      const row = store.openCursor();
      row.onsuccess = () => row.result?.update({ ...row.result.value, projectName: 'Updated elsewhere' });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      open.result.close();
    };
  }));
  await holdRecentFileList(page);
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  // Prove the warm result survived opening before releasing its recheck.
  await expect(menu.getByRole('menuitem', { name: /^Newer file/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).finishRecentFiles())).toBe(true);
  await expect(menu.getByRole('menuitem', { name: /^Updated elsewhere/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Newer file/ })).toHaveCount(0);
});

test('on a phone the quick switcher is a chevron beside the project name, and its menu fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSwitcherLayout(page);
  await seedBrowserProjects(page, ['One', 'Two']);
  const switcher = page.getByTestId('topbar-project-switcher');
  await expect(switcher).toBeVisible();
  const box = await switcher.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(32);
  expect(box!.height).toBeGreaterThanOrEqual(32);
  await switcher.click();
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  await expect(menu).toBeVisible();
  const menuBox = await menu.boundingBox();
  expect(menuBox!.x).toBeGreaterThanOrEqual(0);
  expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(390);
  await menu.getByRole('menuitem', { name: /^Two/ }).click();
  await expect(page.locator('.crumb .proj')).toHaveText('Two');
});

test('Account shows management for an owner only', async ({ page, browser }) => {
  const owner = new LibraryFixture('owner');
  await owner.install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  const nav = home(page).getByRole('navigation', { name: 'Project libraries' });
  await nav.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(home(page).getByRole('heading', { level: 2, name: 'Account' })).toBeVisible();
  await expect(home(page).getByRole('heading', { name: 'Manage accounts' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Archived' })).toBeVisible();

  const context = await browser.newContext();
  const workerPage = await context.newPage();
  await workerPage.addInitScript(() => { (window as any).showSaveFilePicker = undefined; });
  await new LibraryFixture('worker').install(workerPage);
  await workerPage.goto('/#screen=layout&home=people', { waitUntil: 'domcontentloaded' });
  await expect(home(workerPage)).toBeVisible();
  const workerNav = home(workerPage).getByRole('navigation', { name: 'Project libraries' });
  await expect(workerNav.getByRole('button', { name: 'Recent' })).toHaveAttribute('aria-pressed', 'true');
  await expect(workerNav.getByRole('button', { name: 'People and access' })).toHaveCount(0);
  await context.close();
});

test('the status block names the account, the network and the card', async ({ page }) => {
  await new LibraryFixture('owner').install(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  const status = home(page).getByTestId('home-status');
  await expect(status).toContainText('Owner');
  await expect(status).toContainText('Online');
  await expect(status).toContainText('No card connected');
  await status.getByRole('button', { name: 'No card connected' }).click();
  await expect(home(page).getByRole('heading', { level: 2, name: 'Cards' })).toBeVisible();
});

// A file the browser remembers. The file picker is answered from the page's
// own private file system, which hands out real, storable file handles.
async function stubFilePickers(page: Page, names: string[] = []) {
  // These file journeys start in a browser with no reachable card.
  await page.context().route(url => isPrivateHost(url.hostname) && !isLoopbackHost(url.hostname),
    route => route.abort('connectionrefused'));
  await page.addInitScript(files => {
    const w = window as any;
    let last: any = null;
    w.showSaveFilePicker = async (options: any) => {
      const root = await navigator.storage.getDirectory();
      last = await root.getFileHandle(files.shift() ?? options.suggestedName, { create: true });
      return last;
    };
    w.showOpenFilePicker = async () => [last];
  }, names);
}

async function readOpfs(page: Page, name: string) {
  return page.evaluate(async fileName => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(fileName);
    return (await handle.getFile()).text();
  }, name);
}

test('the switcher names both copies of one project and opens the selected file', async ({ page }) => {
  const original = 'Tree.lw.json', copy = 'Tree (2).lw.json';
  await stubFilePickers(page, [original, copy]);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  for (const name of [original, copy]) {
    await page.getByTestId('topbar-brand').click();
    await home(page).getByRole('button', { name: 'Save a copy to computer…' }).click();
    await expect(home(page)).toHaveCount(0);
    expect(JSON.parse(await readOpfs(page, name)).name).toBe('Untitled Project');
  }
  await page.getByTestId('topbar-project-switcher').click();
  const menu = page.getByRole('menu', { name: 'Recent projects' });
  for (const name of [original, copy]) {
    const item = menu.getByRole('menuitem').filter({ hasText: name });
    await expect(item).toHaveAttribute('title', 'Untitled Project · ' + name);
  }
  await menu.getByRole('menuitem').filter({ hasText: original }).click();
  await expect(menu).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();
  await expect(home(page).getByRole('button', { name: 'Save to ' + original, exact: true })).toBeVisible();
  const open = home(page).getByTestId('projects-current');
  await expect(open.getByTestId('projects-association')).toHaveText('Opened from file');
  await expect(open).not.toContainText('New project');
  await expect(open).not.toContainText('Not saved yet');
  const rows = home(page).getByTestId('file-project-row');
  await expect(rows).toHaveCount(2);
  const marked = rows.filter({ hasText: 'Open now' });
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText(original);
  await expect(rows.filter({ hasText: copy })).not.toContainText('Open now');

  // A second session made the other copy more recent. The file open here
  // must still be the only one identified for opening and saving.
  await page.evaluate(async name => {
    const { listProjectFiles, rememberProjectFile } = await import('/src/lib/projectFileHandles.js');
    const entry = (await listProjectFiles()).find((item: any) => item.fileName === name);
    const root = await navigator.storage.getDirectory();
    await rememberProjectFile(await root.getFileHandle(name), { ...entry, openedAt: Date.now() + 1000 });
  }, copy);
  await expect(rows.first()).toContainText(copy);
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText(original);
  await expect(home(page).getByRole('button', { name: 'Save to ' + original, exact: true })).toBeVisible();
  await expect(home(page).getByRole('button', { name: 'Save to ' + copy, exact: true })).toHaveCount(0);
  const untouched = await readOpfs(page, copy);
  await page.keyboard.press('Escape');
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Practice artwork');
  await page.getByTestId('project-name-input').press('Enter');
  await page.getByTestId('topbar-brand').click();
  await home(page).getByRole('button', { name: 'Save to ' + original, exact: true }).click();
  await expect(page.getByText('Saved to ' + original, { exact: true })).toBeVisible();
  expect(JSON.parse(await readOpfs(page, original)).name).toBe('Practice artwork');
  expect(await readOpfs(page, copy)).toBe(untouched);

  // If that file is forgotten, never switch the write target to its sibling.
  await page.evaluate(async name => {
    const { listProjectFiles, forgetProjectFile } = await import('/src/lib/projectFileHandles.js');
    const entry = (await listProjectFiles()).find((item: any) => item.fileName === name);
    await forgetProjectFile(entry.key);
  }, original);
  await expect(rows).toHaveCount(1);
  await expect(marked).toHaveCount(0);
  await expect(home(page).getByRole('button', { name: /^Save to / })).toHaveCount(0);
  await expect(home(page).getByRole('button', { name: 'Save a copy to computer…' })).toBeVisible();
  // A restored draft carries no file handle. A lone sibling isn't evidence.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(rows).toHaveCount(1);
  await expect(marked).toHaveCount(0);
  await expect(home(page).getByRole('button', { name: /^Save to / })).toHaveCount(0);
});

for (const partial of [true, false]) test('reloading an opened ' + (partial ? 'partial card' : 'layout')
  + ' file names the recovery copy without claiming a file target', async ({ page }) => {
  await stubFilePickers(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  const projects = home(page);
  const current = projects.getByTestId('projects-current');
  const source = partial ? 'Card copy (partial, no artwork)' : 'Opened from file';
  await page.getByTestId('topbar-brand').click();
  await expect(current).toContainText('Unsaved');
  await expect(current).not.toContainText('New project');
  await page.evaluate(async partial => {
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const project: any = createDefaultProject();
    project.name = 'Fir tree';
    project.layout.starterPending = false;
    if (partial) project.origin = { kind: 'card-partial', cardId: 'lw-010203040506' };
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Fir.lw.json', { create: true });
    const stream = await handle.createWritable();
    await stream.write(JSON.stringify(project));
    await stream.close();
    (window as any).showOpenFilePicker = async () => [handle];
  }, partial);
  await projects.getByRole('button', { name: 'Open file…' }).click();
  await expect(projects).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();
  await expect(current.getByTestId('projects-association')).toHaveText(source);
  await expect(projects.getByRole('button', { name: 'Save to Fir.lw.json' })).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(projects.getByTestId('autosave-status')).toContainText('restored from the recovery copy');
  await expect(current).toContainText('Fir tree');
  await expect(projects.getByTestId('file-project-row')).toHaveCount(1);
  await expect(projects.getByTestId('file-project-row')).not.toContainText('Open now');
  await expect(projects.getByRole('button', { name: /^Save to / })).toHaveCount(0);
  await expect(current).toContainText('Recovered in this browser', { timeout: 2000 });
  await expect(current).not.toContainText('New project');
  await expect(current).not.toContainText('Not saved yet');
  await expect(current.getByTestId('projects-association')).toHaveText(partial ? source : 'No file selected');
  await projects.getByRole('button', { name: 'New project', exact: true }).click();
  await expect(projects).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();
  await expect(current).toContainText('Unsaved');
  await expect(current).not.toContainText('New project');
  await expect(current).not.toContainText('Recovered in this browser');
});

test('Save a copy to computer remembers the file, and Save to the file writes back to it', async ({ page }) => {
  await stubFilePickers(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  const projectFile = home(page).getByRole('region', { name: 'Project file' });
  const current = home(page).getByTestId('projects-current');
  await expect(current).toContainText('Unsaved');
  await expect(current).not.toContainText('New project');
  await expect(current.getByTestId('projects-association')).toHaveText('Unsaved');
  await expect(projectFile.getByRole('button', { name: /^Save to / })).toHaveCount(0);
  await projectFile.getByRole('button', { name: 'Save a copy to computer…' }).click();
  // Like Save project, a written copy closes Home; open it again to see the file.
  await expect(home(page)).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();

  const saveToFile = projectFile.getByRole('button', { name: /^Save to .*\.lw\.json$/ });
  await expect(current.getByTestId('projects-association')).toHaveText('Exported as a project file');
  await expect(saveToFile).toBeVisible();
  const fileName = ((await saveToFile.textContent()) || '').replace(/^Save to /, '').trim();
  const first = JSON.parse(await readOpfs(page, fileName));
  expect(first.name).toBe('Untitled Project');

  await home(page).getByRole('navigation', { name: 'Project libraries' }).getByRole('button', { name: 'Files on this computer' }).click();
  const row = home(page).getByTestId('file-project-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Untitled Project');
  await expect(row.getByRole('button', { name: 'Open Untitled Project' })).toBeVisible();

  // Rename the open project, then write it back to the same file.
  await home(page).getByRole('button', { name: 'Open file…' }).click();
  await expect(home(page)).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();
  await expect(current.getByTestId('projects-association')).toHaveText('Opened from file');
  await page.keyboard.press('Escape');
  await page.getByTestId('project-name-edit').click();
  await page.getByTestId('project-name-input').fill('Renamed Piece');
  await page.keyboard.press('Enter');
  await page.getByTestId('topbar-brand').click();
  await expect(current.getByTestId('projects-current-dirty')).toBeVisible();
  await expect(current).toContainText('Unsaved changes');
  await expect(current.getByTestId('projects-association')).toHaveText('Opened from file');
  await home(page).getByRole('region', { name: 'Project file' }).getByRole('button', { name: `Save to ${fileName}` }).click();
  // A File snapshot acquired while its writer closes may be invalidated
  // before .text() reads it. Verify the acknowledgement, then the file.
  await expect(page.getByText(`Saved to ${fileName}`, { exact: true })).toBeVisible();
  expect(JSON.parse(await readOpfs(page, fileName)).name).toBe('Renamed Piece');
});

test('a remembered file can be removed from the list and opened again', async ({ page }) => {
  await stubFilePickers(page);
  await page.goto('/#screen=layout', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('topbar-brand').click();
  await home(page).getByRole('button', { name: 'Save a copy to computer…' }).click();
  await expect(home(page)).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();
  await home(page).getByRole('navigation', { name: 'Project libraries' }).getByRole('button', { name: 'Files on this computer' }).click();
  const row = home(page).getByTestId('file-project-row');
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Open Untitled Project' }).click();
  await expect(home(page)).toHaveCount(0);
  await page.getByTestId('topbar-brand').click();
  await home(page).getByRole('navigation', { name: 'Project libraries' }).getByRole('button', { name: 'Files on this computer' }).click();
  await row.getByRole('button', { name: 'More for Untitled Project' }).click();
  await home(page).getByRole('menuitem', { name: 'Remove from this list' }).click();
  await expect(row).toHaveCount(0);
});

test('without file access the Files page says what happens instead', async ({ page }) => {
  await page.goto('/#screen=layout&home=files', { waitUntil: 'domcontentloaded' });
  await expect(home(page).getByText('This browser downloads copies. Use Chrome or the installed app to remember files.')).toBeVisible();
});
