import { test, expect, type Page } from '@playwright/test';
import { physicalCardAllowed } from './harness/networkGuard';

// These are layout checks. No hardware, authenticated workspace, or remote origin is needed.
test.beforeEach(async ({ page, baseURL }) => {
  if (physicalCardAllowed || !baseURL) throw new Error('Use the isolated local Studio test server.');
  const local = new URL(baseURL).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== local) return route.abort();
    if (url.pathname === '/api/library/session') return route.fulfill({ status: 204 });
    if (url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test('Card groups everyday readings separately from maintenance on a phone', async ({ page }) => {
  await page.setViewportSize({width: 360, height: 780});
  await page.goto('/#screen=card&section=overview');
  const facts = page.getByTestId('card-facts');
  await expect(facts).toBeVisible();
  for (const name of ['Wiring', 'Output', 'Maintenance']) {
    await expect(facts.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await fits(page);
});

test('Layout groups dimensions and still creates a strip', async ({ page }) => {
  await page.goto('/#screen=layout&mode=draw');
  const picker = page.getByTestId('layout-primitive-picker');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('group', { name: 'Strip dimensions' })).toBeVisible();
  await picker.getByRole('button', { name: 'Create line' }).click();
  await expect(picker).toBeHidden();
  await fits(page);
});

test('Projects keeps browser recovery with the working copy', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=card&home=recent');
  await expect(page.getByTestId('projects-current')).toBeVisible();
  await expect(page.locator('.home-open-now').getByTestId('autosave-status')).toBeVisible();
  await fits(page);
});

test('Find separates looks and tools and can be dismissed with Escape', async ({ page }) => {
  await page.goto('/#screen=card');
  await page.getByTestId('find-open').click();
  for (const name of ['Looks', 'Tools']) {
    await expect(page.getByTestId('find-panel').getByRole('group', { name })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('find-panel')).toBeHidden();
});

test('The look designer has one clear entrance to the variations', async ({ page }) => {
  await page.goto('/#screen=look-design');
  const start = page.getByTestId('look-design-start');
  await expect(start).toBeVisible();
  await expect(start.getByTestId('look-designer-on')).toBeVisible();
  await start.getByRole('button', {name:'Start designing'}).click();
  await expect(page.getByTestId('look-designer-tiles')).toBeVisible();
  await fits(page);
});

test('Patterns confines each assignment palette to a swatch at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=pattern');
  const row = page.locator('.pm-section-entry').first();
  await expect(row).toBeVisible();
  const swatch = row.locator('.pm-section-palette');
  await expect(swatch).toBeVisible();
  await expect(row).toHaveCSS('background-image', 'none');
  expect(await swatch.evaluate(node => node.clientWidth / node.closest('.pm-section-entry')!.clientWidth)).toBeLessThan(0.5);
  await fits(page);
});

test('Discovery presents connection before a pin choice when offline', async ({ page }) => {
  await page.goto('/#screen=discovery');
  await expect(page.getByRole('heading', { name: 'Connect your card to test its pins.' })).toBeVisible();
  await fits(page);
});

test('Project cards precede the local working copy in reading order', async ({ page }) => {
  await page.goto('/#screen=card&home=cards');
  const cards = page.getByTestId('home-cards-page');
  await expect(cards).toBeVisible();
  await expect(page.getByTestId('projects-current')).toBeVisible();
  expect(await cards.evaluate(el => Boolean(el.compareDocumentPosition(
    document.querySelector('[data-testid=projects-current]')!
  ) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await fits(page);
});

test('Narrow setup keeps progress readable and the dismiss action compact', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#screen=card&section=overview');
  const steps = page.locator('.sh-guide .sh-progress li');
  await expect(steps).toHaveCount(3);
  const rows = await steps.evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top)));
  expect(new Set(rows).size).toBe(1);
  const dismiss = page.getByTestId('first-run-guide-dismiss');
  await expect(dismiss).toBeVisible();
  expect((await dismiss.boundingBox())!.height).toBeLessThanOrEqual(56);
  await fits(page);
});

test('A narrow Pattern view avoids a one-letter project name', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#screen=pattern');
  const title = page.getByTestId('patterns-artwork-name');
  await expect(page.locator('.pm-section-entry').first()).toBeVisible();
  const bounds = await title.boundingBox();
  if (bounds && bounds.width > 1) expect(bounds.width).toBeGreaterThan(65);
  await expect(page.getByText('Untitled Project', {exact: true}).filter({visible:true}).first()).toBeVisible();
  await fits(page);
});

test('Card maintenance keeps the erase warning away from first-run actions', async ({ page }) => {
  await page.goto('/#screen=card&section=overview');
  const first = page.getByTestId('first-run-card');
  await expect(first.getByTestId('setup-identity-connection')).toBeVisible();
  await expect(first.locator('#card-reset-warning')).toHaveCount(0);
  await expect(page.getByLabel('Card maintenance', {exact:true}).locator('#card-reset-warning')).toHaveCount(1);
});

test('A disconnected project copy offers a destination before a primary save', async ({page}) => {
  await page.goto('/#screen=card&section=settings');
  await expect(page.getByTestId('copy-destination')).toContainText('No card selected');
  await expect(page.getByRole('button', {name:'Choose card',exact:true})).toBeVisible();
  await expect(page.locator('[data-testid="save-project-to-card"].primary')).toHaveCount(0);
});

test('Deployment shows one title and the release status without running a check', async ({page}) => {
  await page.goto('/#screen=card&section=support&tool=deployment');
  const panel = page.getByTestId('deployment-check-panel');
  await expect(panel.getByRole('heading',{name:'Release status'})).toBeVisible();
  await expect(panel).toContainText('Not checked yet');
});

test('Preferences keeps Add beside a swatch across phone widths', async ({page}) => {
  await page.goto('/#screen=card&section=preferences');
  const add = page.getByRole('button',{name:'Add palette color'});
  await expect(add).toBeVisible();
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:844});
    const swatch = page.locator('.set-palsw').last();
    await expect.poll(async () => Math.abs((await add.boundingBox())!.y - (await swatch.boundingBox())!.y)).toBeLessThan(4);
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await fits(page);
  }
});

test('Recent distinguishes the working copy from saved projects', async ({page}) => {
  await page.goto('/#screen=card&home=recent');
  await expect(page.locator('.home-open-now')).toContainText('Open in Studio');
  await expect(page.getByText('Saved projects',{exact:true})).toBeVisible();
  await expect(page.getByTestId('autosave-status')).toBeVisible();
});

test('Live keeps Studio preview and the card destination separate on narrow phones', async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto('/#screen=show');
  const preview = page.locator('.sh-preview-label');
  const destination = page.getByTestId('show-destination');
  await expect(preview).toBeVisible();
  await expect(destination).toContainText('No card connected');
  for (const width of [390, 320]) {
    await page.setViewportSize({width,height:844});
    await expect.poll(async () => {
      const p = (await preview.boundingBox())!;
      const d = (await destination.boundingBox())!;
      return p.x + p.width <= d.x || p.y + p.height <= d.y;
    }).toBe(true);
    await fits(page);
  }
});

test('Wiring distinguishes channel order from correction and the supply from the estimate', async ({ page }) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/#screen=card&section=overview');
  await expect(page.getByTestId('fact-color-order')).toContainText('Color order');
  await expect(page.getByTestId('fact-strip-colour')).toContainText('Color correction');
  const power = page.getByTestId('fact-power');
  await expect(power).toContainText('Supply rating');
  await expect(power).toContainText('Estimated draw');
  await expect(power.getByRole('spinbutton')).toBeVisible();
  await fits(page);
});

test('Live names the geometry without implying the card is connected', async ({page}) => {
  await page.goto('/#screen=show');
  await expect(page.getByTestId('show-template-connected')).toHaveText('Piece layout');
  await expect(page.getByTestId('show-destination')).toContainText('No card connected');
});

test('Cards offers local discovery separately from saved devices', async ({page}) => {
  await page.setViewportSize({width:320,height:700});
  await page.goto('/#screen=card&home=cards');
  const local = page.getByTestId('home-connected-card');
  await expect(local.getByRole('button',{name:'Sign in to find nearby cards'})).toBeVisible();
  await expect(page.getByTestId('home-known-cards')).toContainText('Saved cards');
  await fits(page);
});

test('An empty check leaves connection history and its actions available', async ({ page }) => {
  await page.goto('/#screen=card&section=support&tool=connection-log');
  await expect(page.getByRole('heading',{name:'Connection history'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Copy recent check'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Clear recent check'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Copy log'})).toBeVisible();
});

test('An untouched draft shows its name once without a duplicate lifecycle label', async ({page}) => {
  await page.goto('/#screen=card&home=recent');
  const draft = page.getByTestId('projects-current');
  await expect(draft).toContainText('Untitled Project');
  await expect(draft).not.toContainText('New project');
  await expect(draft).toContainText(/unsaved|not saved/i);
});

test('Offline live show offers a local demo and a separate connection step', async ({ page }) => {
  await page.setViewportSize({width:320,height:700});
  await page.goto('/#screen=show');
  await expect(page.getByTestId('show-try-demo')).toBeInViewport({ratio:1});
  await expect(page.getByTestId('show-output-action')).toHaveText('Connect a card');
  await expect(page.getByTestId('show-output-action')).toBeInViewport({ratio:1});
  await expect(page.getByText(/Keep this Studio tab visible/i)).toHaveCount(0);
  await page.getByTestId('show-output-action').click();
  await expect(page.locator('#card-connection-center')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#card-connection-center')).toBeHidden();
  await expect(page.getByTestId('show-output-action')).toHaveText('Connect a card');
  await page.getByTestId('show-source-demo').click();
  await expect(page.getByTestId('show-demo-ember')).toBeVisible();
  const demo = page.getByTestId('show-try-demo');
  await demo.click();
  await expect(demo).toHaveText('Stop music');
  await expect(page.getByTestId('show-output-action')).toHaveText('Connect a card');
  await demo.click();
  await expect(demo).toHaveText('Try built-in music');
  await expect(page.getByTestId('show-output-action')).toHaveText('Connect a card');
  await fits(page);
});

test('Offline discovery makes connection actionable without hiding Stop lights', async ({ page }) => {
  await page.setViewportSize({width:320,height:700});
  await page.goto('/#screen=discovery');
  const dialog = page.getByRole('dialog', {name:'Find my strips'});
  await expect(dialog.getByRole('button',{name:'Connect a card',exact:true})).toBeInViewport();
  await expect(dialog.getByRole('button',{name:'Disconnect card',exact:true})).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Stop lights'})).toBeVisible();
  await dialog.getByTestId('discovery-connect').click();
  await expect(page.locator('#card-connection-center')).toBeVisible();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#card-connection-center')).toBeHidden();
  await expect(dialog.getByTestId('discovery-connect')).toBeVisible();
  await fits(page);
});

test('Offline patterns identify the selected swatch and expose the last filter on a phone', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/#screen=pattern');
  await expect(page.locator('.pm-piece-toggle')).toHaveText('Piece layout');
  await expect(page.locator('.pm-preview-controls')).toContainText('Studio preview');
  await expect(page.locator('.pmcard-check').first()).toBeVisible();
  const filters = page.getByRole('group', {name:'Pattern categories'});
  const next = filters.getByRole('button', { name:'More pattern categories' });
  await expect(next).toBeVisible();
  const boxes = await Promise.all([filters.getByRole('button', {name:'Previous pattern categories'}),
    filters.locator('.chips'), next].map(el => el.boundingBox()));
  const [prev, list, more] = boxes;
  expect(prev!.x + prev!.width).toBeLessThanOrEqual(list!.x + 1);
  expect(list!.x + list!.width).toBeLessThanOrEqual(more!.x + 1);
  expect(Math.abs(prev!.y - more!.y)).toBeLessThan(2);
  await next.click();
  await expect(page.getByRole('group', {name:'Pattern categories'}).getByRole('button',{name:'Shape',exact:true})).toBeInViewport();
  await fits(page);
});

test('Offline cards explain disconnection just once', async ({ page }) => {
  await page.goto('/#screen=card&home=cards');
  await expect(page.getByTestId('home-connected-card')).toContainText('No card connected');
  await expect(page.locator('.home-open-now-actions .btn.primary')).toHaveText('Save project');
  await expect(page.getByText(/^No card connected\.?$/)).toHaveCount(1);
});

test('Phone category keys explore without applying a new filter', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#screen=pattern');
  const filters = page.getByRole('group', { name: 'Pattern categories' });
  const all = filters.getByRole('button', { name: 'All', exact: true });
  const last = filters.getByRole('button', { name: 'Shape', exact: true });
  await all.press('End');
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await last.press('Home');
  await expect(all).toBeFocused();
  await all.press('ArrowRight');
  await expect(filters.locator('.chip').nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(filters.locator('.chip').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('End');
  await expect(last).toBeFocused();
  await expect(all).toBeInViewport({ ratio: 0.95 });
  await all.click();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => filters.locator('.chips').evaluate(el => el.scrollLeft)).toBe(0);
  await fits(page);
});

test('Live sound help is keyboard accessible and keeps the output idle', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#screen=show');
  const help = page.getByText('How sound works', { exact: true });
  await help.press('Enter');
  await expect(page.locator('.sh-sound-help')).toContainText('Stop playing on the lights');
  await expect(page.getByTestId('show-output-action')).toHaveText('Connect a card');
  await help.press('Enter');
  await expect(page.locator('.sh-sound-help p').first()).toBeHidden();
  await fits(page);
});

test('Connection help stays beside the decision and explains local access', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#screen=card&home=cards');
  await expect(page.getByTestId('home-connected-card')).toContainText('without signing in');
  await fits(page);
  await page.goto('/#screen=card&section=settings');
  await expect(page.locator('#card-address-help')).toContainText('IP address');
  await fits(page);
  await page.goto('/#screen=discovery');
  await expect(page.getByTestId('discovery-connection-help')).toBeVisible();
  await expect(page.getByTestId('discovery-connect')).toBeInViewport();
  await fits(page);
});

test('An unavailable audio engine leaves Studio quiet and offers a keyboard retry', async ({ page }) => {
  await page.addInitScript(() => {
    class UnavailableAudio {
      constructor() { throw new Error('Simulated audio device unavailable'); }
    }
    Object.defineProperty(window, 'AudioContext', { value: UnavailableAudio });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#screen=show');
  const demo = page.getByTestId('show-try-demo');
  await demo.press('Enter');
  const recovery = page.getByTestId('show-audio-recovery');
  await expect(recovery.getByRole('alert')).toBeInViewport({ ratio: 0.95 });
  await expect(recovery.getByRole('button', { name: 'Retry track' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(demo).toHaveText('Try built-in music');
  await expect(page.getByTestId('show-output-action')).toHaveText('Connect a card');
  await recovery.getByRole('button', { name: 'Dismiss' }).press('Enter');
  await expect(recovery).toBeHidden();
  await expect(demo).toBeFocused();
  await fits(page);
});

test('A matching pair shares a row on a phone without losing either target', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=pattern');
  const pair = page.locator('[data-shared-pair] .pm-section-group');
  await expect(pair).toHaveCount(2);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const [a, b] = await pair.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(b.x).toBeGreaterThanOrEqual(a.right - 1);
    await fits(page);
  }
});

test('The local pattern preview draws colored pixels before a card is connected', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=pattern');
  const canvas = page.getByTestId('pattern-piece-preview').locator('canvas');
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate(source => {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 96;
    const context = sample.getContext('2d')!;
    context.drawImage(source as HTMLCanvasElement, 0, 0, 96, 96);
    const data = context.getImageData(0, 0, 96, 96).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const channels = [data[i], data[i + 1], data[i + 2]];
      if (Math.max(...channels) - Math.min(...channels) > 30 && data[i + 3] > 0) count++;
    }
    return count;
  })).toBeGreaterThan(10);
  await page.screenshot({ path: info.outputPath('preview-phone.jpg') });
});

test('Mobile Show keeps one connection action and its destination in view while tuning', async ({ page }) => {
  await page.goto('/#screen=show');
  const action = page.getByTestId('show-output-action');
  const target = page.getByTestId('show-destination');
  const help = page.getByText('How sound works', { exact: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(action).toHaveText('Connect a card');
    await help.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await expect.soft(target).toBeInViewport({ ratio: 0.95 });
    await expect.soft(action).toBeInViewport({ ratio: 0.95 });
    await expect.soft(page.getByText('Connect a card', { exact: true }).filter({ visible: true })).toHaveCount(1);
    await help.click();
    await expect(page.locator('.sh-sound-help p').first()).toBeVisible();
    await expect(action).toBeInViewport();
    await help.click();
    await fits(page);
  }
});

test('A failed copy keeps the project open and lets the owner retry without marking it saved', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.showSaveFilePicker = undefined;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob instanceof Blob && blob.type === 'application/json') {
        w.attempts = (w.attempts || 0) + 1;
        throw new Error('Simulated file failure');
      }
      return create(blob);
    };
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/#screen=card&home=recent');
  const projects = page.getByRole('dialog', { name: 'Projects' });
  const copy = projects.getByRole('button', { name: 'Save a copy to computer…', exact: true });
  for (const n of [1, 2]) {
    await copy.click();
    await expect.poll(() => page.evaluate(() => (window as any).attempts)).toBe(n);
    await expect(projects.getByTestId('project-copy-error')).toBeVisible();
    await expect(projects.getByTestId('projects-current')).toContainText('Unsaved');
    await expect(copy).toBeEnabled();
    await fits(page);
  }
});

test('First use retains all three setup steps and both offline choices', async ({ page }) => {
  await page.setViewportSize({width:320, height:700});
  await page.goto('/#screen=card&section=overview');
  const guide = page.getByTestId('first-run-guide');
  await expect(guide).toContainText('Setup guide');
  await expect(guide.locator('.sh-progress li')).toHaveCount(3);
  for (const name of ['Find my card', 'Start a layout', 'Open saved work']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ratio: 1});
  }
  await fits(page);
});

test('Clear search and filters restores the Pattern library and keyboard focus', async ({ page }) => {
  await page.goto('/#screen=pattern');
  const search = page.getByRole('textbox', { name: 'Search patterns' });
  await search.fill('no-such-pattern');
  const clear = page.getByRole('button', { name: 'Clear search and filters' });
  await clear.press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(clear).toHaveCount(0);
  await expect(page.getByText('Aurora', { exact: true }).first()).toBeVisible();
});

test('Phone Lab keeps save guidance and both recipe actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#screen=pattern-lab');
  const help = page.locator('.plab-footer-help');
  await expect(help.locator('summary')).toHaveText('How this look is saved');
  await help.locator('summary').click();
  await expect(help.locator('p')).toBeInViewport();
  await help.locator('summary').click();
  const files = page.locator('.plab-recipe-files');
  await files.locator('summary').click();
  for (const name of ['Export recipe', 'Import recipe']) {
    await expect(files.getByRole('button', {name})).toBeInViewport({ratio: 0.95});
  }
  await fits(page);
});

test('A lost visitor can return directly to Studio on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/404.html');
  const back = page.getByRole('link', { name: 'Open Lightweaver Studio' });
  await expect(back).toBeInViewport();
  await expect(back).toHaveAttribute('href', '/');
  await page.keyboard.press('Tab');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('front-door')).toBeVisible();
});

test('Project recovery and explicit saving stay distinct in an empty library', async ({ page }) => {
  await page.goto('/#screen=card&home=recent');
  const home = page.getByRole('dialog', {name:'Projects'});
  await expect(home.getByTestId('autosave-status')).toContainText('Automatic recovery');
  await expect(home.getByTestId('autosave-status').locator('svg')).toBeVisible();
  await expect(home.getByRole('button', {name:'Save a copy to computer…'}).locator('svg')).toBeVisible();
  await expect(home.locator('.home-empty-state svg').first()).toBeVisible();
  await expect(home).not.toContainText('Recovery can reopen');
  await expect(home).not.toContainText('Choose Save project, then');
  await expect(home.getByTestId('projects-current')).toContainText('Unsaved');
  await expect(home.getByRole('button', {name:'Save project',exact:true})).toBeVisible();
  await expect(home.getByRole('button', {name:'Save a copy to computer…'})).toBeVisible();
});

test('Cancelling a file picker leaves the working draft available with no error', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.pickerCalls = 0;
    w.showOpenFilePicker = async () => [];
    w.showSaveFilePicker = async () => {
      w.pickerCalls++;
      throw new DOMException('Cancelled by owner', 'AbortError');
    };
  });
  await page.goto('/#screen=card&home=recent');
  const home = page.getByRole('dialog', { name: 'Projects' });
  await home.getByRole('button', {name:'Save a copy to computer…'}).click();
  await expect.poll(() => page.evaluate(() => (window as any).pickerCalls)).toBe(1);
  await expect(home.getByTestId('projects-current')).toContainText('Unsaved');
  await expect(home.getByTestId('project-copy-error')).toHaveCount(0);
  await expect(home.getByRole('button', {name:'Save project',exact:true})).toBeEnabled();
});

test('Press feedback does not shift the save target and respects reduced motion', async ({ page }) => {
  await page.goto('/#screen=card&home=recent');
  const save = page.locator('.home-open-now-actions .btn.primary');
  await expect(save).toBeVisible();
  const duration = () => save.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration));
  expect(await duration()).toBeLessThan(0.001);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await save.hover();
  await expect.poll(duration).toBeGreaterThan(0);
  const before = await save.boundingBox();
  const shadow = () => save.evaluate(el => getComputedStyle(el).boxShadow);
  const resting = await shadow();
  await page.mouse.down();
  try {
    await expect.poll(shadow).not.toBe(resting);
    expect(await save.boundingBox()).toEqual(before);
  } finally {
    await page.mouse.move(1,1);
    await page.mouse.up();
  }
  await expect(save).toBeEnabled();
});

test('Timeline hints keep the star still and the same control removes the selection', async ({ page }, info) => {
  await page.goto('/#screen=pattern');
  const star = page.locator('.pmcard-wrap .pmcard-pl').first();
  const mark = star.locator('.plstar');
  const label = star.locator('.pmcard-pl-lab');
  await expect(star).toHaveAttribute('aria-pressed','false');
  await expect(label).toHaveCSS('opacity','0');
  const original = await mark.boundingBox();
  await star.hover();
  await expect(label).toHaveCSS('opacity','1');
  expect(await mark.boundingBox()).toEqual(original);
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed','true');
  await expect(label).toHaveText('In timeline');
  await expect(label).toHaveCSS('opacity','1');
  expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await mark.boundingBox()).toEqual(original);
  await page.screenshot({path: info.outputPath('timeline-feedback.jpg')});
  await page.mouse.move(1, 1);
  await star.press('Enter');
  await expect(star).toHaveAttribute('aria-pressed','false');
  await expect(label).toHaveText('Timeline');
  await expect(label).toHaveCSS('opacity','1');
});
