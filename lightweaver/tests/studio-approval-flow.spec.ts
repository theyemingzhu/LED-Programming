// Exercise the real Studio screens and Pages handlers together. The only identity
// provider here is a local test double. Both browser contexts and D1 are disposable.
import { readFile, readdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Miniflare, Response as LocalResponse } from 'miniflare';
import { handleAccountPagesRequest } from '../functions/api/account/[[path]].js';
import { handleLibraryPagesRequest } from '../functions/api/library/[[path]].js';
import { createD1AccountStore } from '../functions/api/library/_shared/accountStore.js';
import { createD1R2LibraryStore } from '../functions/api/library/_shared/store.js';
import { portable } from './harness/libraryFixture';
import { openProjectsPanel, projectAction } from './harness/projectActions';

test.use({ ignoreHTTPSErrors: true });
const owner = 'founder@example.test';
const technician = 'technician@example.test';
const buyer = 'collector@example.test';
const applicant = 'helper@example.test';

async function studioFixture(mf: Miniflare, baseURL: string) {
  const dev = new URL(baseURL);
  expect(dev.hostname).toBe('localhost');
  const db = await mf.getD1Database('PROJECTS_DB');
  const files = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(files)).filter(name => /^\d+_.*\.sql$/.test(name)).sort()) {
    const sql = await readFile(new URL(file, files), 'utf8');
    await db.batch(sql.split(';').map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  }
  const env = {
    PROJECTS_DB: db, PROJECT_BLOBS: await mf.getR2Bucket('PROJECT_BLOBS'),
    STUDIO_PASSWORDLESS_AUTH_ENABLED: 'true',
    STUDIO_GOOGLE_CLIENT_ID: 'studio-test.apps.googleusercontent.com',
    STUDIO_GOOGLE_CLIENT_SECRET: crypto.randomUUID(),
    STUDIO_AUTH_CODE_KEY: crypto.randomUUID(),
  };
  await createD1AccountStore(env).createPasswordlessAccount({ email: owner, displayName: 'Founder', role: 'owner' });
  const store = createD1R2LibraryStore(env)!;
  const actor = { email: owner, role: 'owner' };
  const mutation = () => ({ actor, idempotencyKey: crypto.randomUUID() });
  const place = await store.createPlace({ place: { name: 'Showroom' }, ...mutation() });
  for (const title of ['Garden', 'Hall']) {
    const project = await store.createProject({ title, project: portable(title), ...mutation() });
    const piece = await store.createArtwork({
      artwork: { name: title, projectId: project.id, placeId: place.id, cardId: null }, ...mutation(),
    });
    await store.publishArtwork({ id: piece.id, revision: 1, ...mutation() });
  }
  const keys = await generateKeyPair('RS256', { extractable: true });
  const googleJwks = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'fixture' }] });
  const codes = new Map<string, { email: string, nonce: string }>();
  const providerFetch = async (url: string, init: RequestInit) => {
    expect(String(url)).toBe('https://oauth2.googleapis.com/token');
    const code = new URLSearchParams(String(init.body)).get('code')!;
    const identity = codes.get(code);
    codes.delete(code);
    if (!identity) return new Response(null, { status: 400 });
    const id_token = await new SignJWT({ ...identity, email_verified: true, hd: 'example.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setSubject('test-' + identity.email.split('@')[0])
      .setIssuer('https://accounts.google.com').setAudience(env.STUDIO_GOOGLE_CLIENT_ID)
      .setIssuedAt().setExpirationTime('2m').sign(keys.privateKey);
    return Response.json({ id_token });
  };
  const assets = new Map<string, Promise<{ body: Buffer, contentType: string }>>();
  async function asset(url: URL) {
    const path = url.pathname + url.search;
    if (!assets.has(path)) assets.set(path, (async () => {
      const response = await fetch(dev.origin + path, { redirect: 'error' });
      return { body: Buffer.from(await response.arrayBuffer()), contentType: response.headers.get('content-type') || 'text/plain' };
    })());
    return assets.get(path)!;
  }
  // Use separate loopback hosts so Chromium applies real cross-site redirect and
  // cookie rules. Vite serves only the Studio UI. No requests leave this test.
  let studio: string, provider: string;
  const web = new Miniflare({
    host: '127.0.0.1', https: true, compatibilityDate: '2026-07-15', modules: true,
    script: 'export default { fetch(request, env) { return env.LOCAL.fetch(request) } }',
    serviceBindings: { LOCAL: async req => {
      const url = new URL(req.url);
      if (url.origin === provider && url.pathname === '/choose') {
        const callback = new URL(url.searchParams.get('redirect_uri')!);
        expect(callback.origin).toBe(studio);
        callback.searchParams.set('state', url.searchParams.get('state')!);
        const links = [owner, technician, buyer, applicant].map(email => {
          const code = crypto.randomUUID();
          codes.set(code, { email, nonce: url.searchParams.get('nonce')! });
          callback.searchParams.set('code', code);
          return `<p><a href="${callback.href}">${email}</a></p>`;
        });
        return new LocalResponse(links.join(''), { headers: { 'content-type': 'text/html' } });
      }
      if (url.origin !== studio) return new LocalResponse(null, { status: 403 });
      if (url.pathname === '/') {
        const html = await asset(url);
        return new LocalResponse(html.body, { headers: { 'content-type': html.contentType } });
      }
      const handler = url.pathname.startsWith('/api/library/') ? handleLibraryPagesRequest
        : url.pathname.startsWith('/api/account/') ? handleAccountPagesRequest : null;
      if (!handler) return new LocalResponse('{}', { status: 404, headers: { 'content-type': 'application/json' } });
      const headers = new Headers([...req.headers]);
      headers.set('cf-connecting-ip', '192.0.2.15');
      const request = new Request(url, { method: req.method, headers, body: req.body ? await req.arrayBuffer() : null });
      const tasks: Promise<unknown>[] = [];
      const response = await handler({ request, env, waitUntil: (task: Promise<unknown>) => tasks.push(task) },
        { googleJwks, providerFetch, staffList: async () => null });
      await Promise.all(tasks);
      const location = response.headers.get('location');
      if (location?.startsWith('https://accounts.google.com/')) {
        response.headers.set('location', provider + '/choose' + new URL(location).search);
      }
      return new LocalResponse(await response.arrayBuffer(), { status: response.status, headers: [...response.headers] });
    } },
  });
  studio = (await web.ready).origin;
  provider = studio.replace('127.0.0.1', 'localhost');
  async function serve(page: Page, route = '') {
    const events: string[] = [];
    page.setDefaultTimeout(15_000);
    page.on('response', r => {
      const url = new URL(r.url());
      if (/^\/api\/(library|account)\//.test(url.pathname)) events.push(`${r.request().method()} ${url.pathname} ${r.status()}`);
    });
    const context = page.context();
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true });
      (window as any).__lwFrontDoor = 'on';
    });
    await context.routeWebSocket('**/*', ws => ws.close());
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== studio && url.origin !== provider) return route.abort('connectionrefused');
      if (url.origin === provider || url.pathname === '/' || url.pathname.startsWith('/api/')) return route.continue();
      if (route.request().method() !== 'GET') return route.abort('blockedbyclient');
      return route.fulfill(await asset(url));
    });
    await page.goto(studio + '/' + route);
    return events;
  }
  return { serve, web };
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function google(page: Page, email: string) {
  await button(page, 'Continue with Google').click();
  await page.getByRole('link', { name: email, exact: true }).click();
}
async function account(page: Page, name: string) {
  await expect(page.getByTestId('topbar-account')).toHaveAttribute('title', 'Account: ' + name);
  // Signing in lands on Home, over the top bar, so the account page is one press away in its list.
  await page.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Account', exact: true }).click();
  const panel = page.getByTestId('home-account-page');
  await expect(panel).toBeVisible();
  return panel;
}

test('one-use Studio Admin link grants only the confirmed recipient access and the Owner can turn off an unused link', async ({ browser, page, baseURL }, info) => {
  test.setTimeout(180_000);
  const mf = new Miniflare({
    compatibilityDate: '2026-07-15', modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'], r2Buckets: ['PROJECT_BLOBS'],
  });
  const worker = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true, viewport: { width: 320, height: 640 } });
  const other = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true });
  let server: Miniflare | undefined;
  try {
    const { serve, web } = await studioFixture(mf, baseURL!);
    server = web;
    const events = await serve(page);
    await google(page, owner);
    const panel = await account(page, 'Founder');
    const give = button(page, 'Give access');
    await expect(give).toBeVisible();
    expect(events.some(e => e.includes('access-links'))).toBe(false);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { (window as any).__copied = text; } },
    }));
    await give.click();
    const create = button(page, 'Create and copy admin link');
    await expect(create).toBeEnabled();
    await expect(panel.getByText(/unused link expires in 24 hours/)).toBeVisible();
    await create.click();
    await expect(panel.getByText(/Link copied/)).toBeVisible();
    const link = new URL(await page.evaluate(() => (window as any).__copied));
    expect(link.origin + link.pathname + link.search).toBe('https://led.mandalacodes.com/?studio-access=1');
    expect(/^#key=[\w-]{43}$/.test(link.hash)).toBe(true);
    const route = link.search + link.hash;
    const exposed: string[] = [];
    for (const visitor of [worker, other]) {
      visitor.on('request', request => {
        if (request.url().split('#')[0].includes(link.hash.slice(5))) exposed.push('request');
      });
    }
    await page.screenshot({ path: info.outputPath('admin-created.png') });
    // A message preview can lose the fragment. Opening the complete link
    // in the same tab must check it and remove the key from the address.
    const workerEvents = await serve(worker, link.search);
    await expect(worker.getByRole('alert')).toContainText('whole link');
    expect(workerEvents.some(e => e.includes('/access-link/'))).toBe(false);
    await worker.goto(new URL(worker.url()).origin + '/' + route);
    await expect(button(worker, 'Continue with Google')).toBeInViewport();
    expect(new URL(worker.url()).hash === '').toBe(true);
    expect(workerEvents.filter(e => /library|\/accept /.test(e))).toEqual([]);
    await worker.screenshot({ path: info.outputPath('admin-invite.png') });
    await google(worker, applicant);
    const accept = button(worker, 'Accept Studio Admin access');
    await expect(accept).toBeInViewport();
    await expect(worker.getByText(applicant, { exact: true })).toBeVisible();
    expect(await worker.evaluate(() => !sessionStorage.getItem('lw_studio_admin_return_v1')
      && !localStorage.getItem('lw_autosave_v3'))).toBe(true);
    await worker.screenshot({ path: info.outputPath('admin-confirm.png') });
    const otherEvents = await serve(other, route);
    await google(other, buyer);
    const second = button(other, 'Accept Studio Admin access');
    await expect(second).toBeVisible();
    await expect(other.getByText(buyer, { exact: true })).toBeVisible();
    expect([...workerEvents, ...otherEvents].some(e => e.includes('/accept '))).toBe(false);
    await accept.dblclick();
    await expect(button(worker, 'Open Hall')).toBeVisible();
    await expect(button(worker, 'Open Garden')).toBeVisible();
    await second.click();
    await expect(other.getByRole('alert')).toContainText('already used');
    await expect(second).toHaveCount(0);
    await expect(button(other, 'Open Hall')).toHaveCount(0);
    expect(exposed).toEqual([]);
    expect(workerEvents.filter(e => e.includes('/accept '))).toEqual(['POST /api/account/access-link/accept 200']);
    expect(otherEvents.filter(e => e.includes('/accept '))).toEqual(['POST /api/account/access-link/accept 409']);
    await worker.getByRole('dialog', { name: 'Projects' }).getByRole('button', { name: 'Account', exact: true }).click();
    await expect(worker.getByTestId('cloud-account-session')).toContainText('Studio Admin');
    await expect(button(worker, 'Give access')).toHaveCount(0);
    await expect(worker.getByText('Manage accounts', { exact: true })).toHaveCount(0);
    await worker.goto(new URL(worker.url()).origin + '/#screen=layout&home=account&give=admin');
    await expect(worker.getByText(/Only a Studio Owner can create an admin link/)).toBeVisible();
    await expect(button(worker, 'Create and copy admin link')).toHaveCount(0);
    expect(workerEvents.some(event => event.includes('/api/library/access-links'))).toBe(false);
    await button(page, 'Refresh links').click();
    await expect(panel.getByText(/Used by/)).toContainText(applicant);
    await expect(button(page, 'Copy again')).toHaveCount(0);
    await expect(button(page, 'Turn off link')).toHaveCount(0);
    await panel.getByText('Manage accounts', { exact: true }).click();
    await expect(panel.getByTestId('account-row').filter({ hasText: applicant }).getByRole('combobox')).toHaveValue('admin');
    await expect(panel.getByTestId('account-row').filter({ hasText: buyer })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { (window as any).__copied = ''; });
    await create.click();
    await expect(panel.getByText(/Link copied/)).toBeVisible();
    const unused = new URL(await page.evaluate(() => (window as any).__copied));
    expect(unused.hash === link.hash).toBe(false);
    await page.screenshot({ path: info.outputPath('admin-manage-phone.png') });
    // The previous refusal and a cancelled invitation have the same text.
    // Prove this tab actually checked the replacement before turning it off.
    await other.goto(new URL(other.url()).origin + '/' + unused.search + unused.hash);
    await expect(button(other, 'Continue with Google')).toBeVisible();
    expect(new URL(other.url()).hash === '').toBe(true);
    await button(page, 'Turn off link').click();
    await expect(panel.getByText('Link turned off.')).toBeVisible();
    await google(other, buyer);
    await expect(other.getByRole('alert')).toContainText('turned off');
    await expect(button(other, 'Continue with Google')).toHaveCount(0);
    await expect(second).toHaveCount(0);
    expect(otherEvents.filter(e => e.includes('/accept '))).toHaveLength(1);
    expect(events.filter(e => e === 'POST /api/library/access-links 201')).toHaveLength(2);
    expect([...events, ...workerEvents, ...otherEvents].filter(e => / 5\d\d$/.test(e))).toEqual([]);
  } finally {
    await worker.close();
    await other.close();
    await server?.dispose();
    await mf.dispose();
  }
});

test('the Owner shortcut waits for a click, offers manual copy, and a later account switch cannot open the wrong library', async ({ browser, page, baseURL }, info) => {
  test.setTimeout(150_000);
  const mf = new Miniflare({
    compatibilityDate: '2026-07-15', modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'], r2Buckets: ['PROJECT_BLOBS'],
  });
  const worker = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true });
  let server: Miniflare | undefined;
  try {
    const { serve, web } = await studioFixture(mf, baseURL!);
    server = web;
    const events = await serve(page, '#screen=layout');
    await page.getByTestId('project-name-edit').click();
    await page.getByTestId('project-name-input').fill('Local drawing');
    await page.getByTestId('project-name-input').press('Enter');
    await expect(page.getByTestId('project-name-edit')).toHaveText('Local drawing');
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto(new URL(page.url()).origin + '/#screen=layout&home=account&give=admin');
    await expect(page.getByText('Sign in as the Owner to create a Studio Admin link')).toBeInViewport();
    await expect(button(page, 'Continue without signing in')).toHaveCount(0);
    await expect(button(page, 'Create and copy admin link')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('admin-owner-sign-in.png') });
    await google(page, owner);
    const create = button(page, 'Create and copy admin link');
    await expect(create).toBeEnabled();
    expect(events.filter(e => e.includes('access-links'))).toEqual(['GET /api/library/access-links 200']);
    // Let the normal first-save delay elapse. Inviting a colleague must
    // leave a previous visitor's local drawing out of the shared library.
    await page.waitForTimeout(2200);
    expect(events.filter(e => /^(POST|PUT) \/api\/library\/projects/.test(e))).toEqual([]);
    await page.screenshot({ path: info.outputPath('admin-owner-shortcut.png') });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => { throw new Error('Denied'); } },
    }));
    await create.click();
    const field = page.getByRole('textbox', { name: 'Studio Admin link' });
    await expect(field).toHaveAttribute('readonly', '');
    const url = new URL(await field.inputValue());
    await field.focus();
    expect(await field.evaluate((input: HTMLInputElement) =>
      input.selectionStart === 0 && input.selectionEnd === input.value.length)).toBe(true);
    await button(page, 'Refresh links').click();
    await expect(field).toBeHidden();
    await page.reload();
    await expect(button(page, 'Turn off link')).toBeEnabled();
    await expect(button(page, 'Copy again')).toHaveCount(0);
    expect(events.filter(e => e === 'POST /api/library/access-links 201')).toHaveLength(1);
    await expect(page.getByTestId('project-name-edit')).toHaveText('Local drawing');
    await expect(page.getByTestId('home-account-page')).toContainText('Automatic online saving is off.');
    expect(events.filter(e => /^(POST|PUT) \/api\/library\/projects/.test(e))).toEqual([]);

    // A recipient may have local work and a remembered card in this profile.
    // Even a decorated URL must not select a new address or start an editor.
    await worker.addInitScript(() => {
      if (!location.search.includes('studio-access') || localStorage.getItem('lw_card_host')) return;
      localStorage.setItem('lw_card_host', '192.168.4.1');
      localStorage.setItem('lw_autosave_v3', 'original local drawing');
    });
    const receiving = await serve(worker, url.search + '&cardHost=lightweaver.local' + url.hash);
    await google(worker, technician);
    const accept = button(worker, 'Accept Studio Admin access');
    await expect(accept).toBeVisible();
    await expect(worker.getByText(technician, { exact: true })).toBeVisible();
    // The server checks the real permissions. Only the follow-up session
    // read models a different, later selected account in another tab.
    await worker.route('**/api/account/session', route => route.fulfill({ json: { session: {
      username: 'another', displayName: 'Someone else', role: 'worker', mustChangePassword: false, studioAdmin: true,
    } } }));
    await accept.click();
    await expect(worker.getByRole('heading', { name: 'You’re a Studio Admin' })).toBeVisible();
    await expect(worker.getByRole('status')).toContainText(technician);
    await expect(accept).toHaveCount(0);
    await expect(button(worker, 'Open Hall')).toHaveCount(0);
    expect(receiving.filter(e => e.includes('/accept '))).toEqual(['POST /api/account/access-link/accept 200']);
    expect(receiving.some(e => e.includes('/api/library/'))).toBe(false);
    expect(await worker.evaluate(() => [localStorage.getItem('lw_card_host'), localStorage.getItem('lw_autosave_v3')]))
      .toEqual(['192.168.4.1', 'original local drawing']);
    await button(page, 'Refresh links').click();
    await expect(page.getByText(/Used by/)).toContainText(technician);
  } finally {
    await worker.close();
    await server?.dispose();
    await mf.dispose();
  }
});

test('a preapproved worker opens shared projects directly but forwarding the link gives no access', async ({ browser, page, baseURL }, info) => {
  test.setTimeout(150_000);
  const mf = new Miniflare({
    compatibilityDate: '2026-07-15', modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'], r2Buckets: ['PROJECT_BLOBS'],
  });
  const worker = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const other = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true });
  let server: Miniflare | undefined;
  try {
    const { serve, web } = await studioFixture(mf, baseURL!);
    server = web;
    const events = await serve(page);
    await google(page, owner);
    const panel = await account(page, 'Founder');
    await panel.getByText('Manage accounts', { exact: true }).click();
    const copy = button(page, 'Copy sign-in link');
    await expect(copy).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'Preapprove a worker' })).toBeVisible();
    await panel.getByLabel('New account email').fill(applicant);
    await expect(panel.getByLabel('New account role')).toHaveValue('worker');
    await button(page, 'Add account').click();
    const row = panel.getByTestId('account-row').filter({ hasText: applicant });
    await expect(row.getByRole('combobox')).toHaveValue('worker');
    await expect(panel.getByText(applicant + ' · Worker · active', { exact: true })).toBeVisible();
    // Capture only the value offered to the clipboard. Never change a real clipboard.
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { (window as any).__copied = text; } },
    }));
    await copy.click();
    await expect(panel.getByText(/Link copied/)).toBeVisible();
    const link = await page.evaluate(() => (window as any).__copied);
    expect(link).toBe('https://led.mandalacodes.com/#screen=layout&home=online');
    await page.screenshot({ path: info.outputPath('worker-link.png') });
    const route = new URL(link).hash;
    const workerEvents = await serve(worker, route);
    await expect(button(worker, 'Continue with Google')).toBeInViewport();
    await worker.screenshot({ path: info.outputPath('worker-sign-in.png') });
    await google(worker, applicant);
    await expect(button(worker, 'Open Hall')).toBeVisible();
    await expect(button(worker, 'Open Garden')).toBeVisible();
    await expect(button(worker, 'Request worker access')).toHaveCount(0);
    await worker.screenshot({ path: info.outputPath('worker-library.png') });
    await button(worker, 'Open Hall').click();
    await expect(worker.getByTestId('project-name-edit')).toHaveText('Hall');
    const otherEvents = await serve(other, route);
    await google(other, buyer);
    await expect(button(other, 'Request worker access')).toBeVisible();
    await expect(button(other, 'Open Hall')).toHaveCount(0);
    await expect(button(other, 'Open Garden')).toHaveCount(0);
    expect(otherEvents.filter(e => /library\/projects.* 200$/.test(e))).toEqual([]);
    expect(workerEvents.filter(e => e.includes('request-access'))).toHaveLength(0);
    expect(events.filter(e => e === 'POST /api/library/accounts 201')).toHaveLength(1);
    expect([...events, ...workerEvents, ...otherEvents].filter(e => / 5\d\d$/.test(e))).toEqual([]);
    await row.getByRole('button', { name: 'Disable' }).click();
    await expect(row.getByText('disabled', { exact: true })).toBeVisible();
    await expect(copy).toHaveCount(0);
    const revokedAt = workerEvents.length;
    await worker.reload();
    // Revocation cuts off the library. The already opened local drawing stays.
    await expect(worker.getByTestId('project-name-edit')).toHaveText('Hall');
    await openProjectsPanel(worker);
    await button(worker, 'Online library').click();
    await expect(button(worker, 'Continue with Google')).toBeVisible();
    await expect(button(worker, 'Open Garden')).toHaveCount(0);
    await expect(button(worker, 'Open Hall')).toHaveCount(0);
    expect(workerEvents.slice(revokedAt)).toContain('GET /api/account/session 401');
    expect(workerEvents.slice(revokedAt).filter(e => /library\/projects.* 200$/.test(e))).toEqual([]);
    await worker.screenshot({ path: info.outputPath('worker-disabled.png') });
  } finally {
    await worker.close();
    await other.close();
    await server?.dispose();
    await mf.dispose();
  }
});

test('a worker applies in a second browser, the Owner approves, and switching accounts respects each role', async ({ browser, page, baseURL }, info) => {
  test.setTimeout(180_000);
  const mf = new Miniflare({
    compatibilityDate: '2026-07-15', modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'], r2Buckets: ['PROJECT_BLOBS'],
  });
  const worker = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const customer = await browser.newPage({ serviceWorkers: 'block', ignoreHTTPSErrors: true });
  let server: Miniflare | undefined;
  let ownerEvents: string[] = [], workerEvents: string[] = [], buyerEvents: string[] = [];
  try {
    const { serve, web } = await studioFixture(mf, baseURL!);
    server = web;
    ownerEvents = await serve(page);
    await google(page, owner);
    const panel = await account(page, 'Founder');
    const manage = panel.getByText('Manage accounts', { exact: true });
    await manage.click();
    const rows = panel.getByTestId('account-row');
    await expect(rows.filter({ hasText: owner })).toHaveCount(1);
    workerEvents = await serve(worker);
    await google(worker, applicant);
    await expect(worker.getByText(applicant, { exact: true })).toBeVisible();
    await expect(worker.getByRole('heading', { name: 'Studio access' })).toBeInViewport();
    await worker.screenshot({ path: info.outputPath('01-request.png') });
    await expect(rows.filter({ hasText: applicant })).toHaveCount(0);
    await button(worker, 'Request worker access').click();
    await expect(worker.getByRole('status').filter({ hasText: 'Request sent' })).toBeVisible();
    await google(worker, applicant);
    await expect(worker.getByRole('status').filter({ hasText: 'Waiting for Owner approval' })).toBeInViewport();
    await worker.screenshot({ path: info.outputPath('01-pending.png') });
    await expect(button(worker, 'Request worker access')).toHaveCount(0);
    expect(workerEvents.filter(e => e === 'POST /api/account/request-access 200')).toHaveLength(1);
    expect(workerEvents.some(e => e === 'GET /api/account/session 200')).toBe(false);
    await panel.getByRole('button', { name: /Refresh accounts/ }).click();
    const entry = panel.getByRole('group', { name: applicant });
    await expect(entry).toBeVisible();
    await entry.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('02-review.png') });
    await expect(rows.filter({ hasText: applicant })).toHaveCount(0);
    await entry.getByRole('button', { name: 'Approve as Worker' }).click();
    await expect(entry).toHaveCount(0);
    await expect(rows.filter({ hasText: applicant }).getByRole('combobox')).toHaveValue('worker');
    await expect(panel.getByText(applicant + ' · Worker · active', { exact: true })).toBeVisible();
    await expect(button(page, 'Copy sign-in link')).toBeVisible();
    await page.screenshot({ path: info.outputPath('03-approved.png') });
    expect(ownerEvents.filter(e => /\/approve 200$/.test(e))).toHaveLength(1);
    await google(worker, applicant);
    const workerPanel = await account(worker, 'helper');
    await expect(workerPanel.getByTestId('cloud-account-session')).toContainText('Worker');
    await expect(workerPanel.getByText('Manage accounts', { exact: true })).toHaveCount(0);
    expect(workerEvents.some(e => /library\/(accounts|access-requests)/.test(e))).toBe(false);
    await rows.filter({ hasText: applicant }).getByRole('button', { name: 'Disable' }).click();
    await expect(rows.filter({ hasText: applicant }).getByText('disabled', { exact: true })).toBeVisible();
    await worker.reload();
    await expect(button(worker, 'Continue with Google')).toBeVisible();

    for (const [email, name, role, label] of [[technician, 'Technician', 'admin', 'Studio Admin'], [buyer, 'Collector', 'customer', 'Art Owner']]) {
      await panel.getByLabel('New account email').fill(email);
      await panel.getByLabel('New account display name').fill(name);
      await panel.getByLabel('New account role').selectOption(role);
      if (role === 'admin') page.once('dialog', async dialog => {
        expect(dialog.message()).toContain(technician);
        expect(dialog.message()).toContain('Studio Admin');
        await dialog.accept();
      });
      await button(page, 'Add account').click();
      await expect(rows.filter({ hasText: email }).getByLabel(/^Role for /)).toHaveValue(role);
      await expect(panel).toContainText(email + ' · ' + label + ' · active');
    }
    const customerRow = rows.filter({ hasText: buyer });
    await customerRow.getByLabel(/^Artwork access for /).selectOption({ label: 'Garden' });
    await customerRow.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(customerRow.getByRole('button', { name: /^Remove access to Garden/ })).toBeVisible();
    buyerEvents = await serve(customer);
    await google(customer, buyer);
    await expect(customer.getByTestId('your-pieces-row')).toHaveCount(1);
    await expect(customer.getByTestId('your-pieces-row')).toContainText('Garden');
    await expect(customer.getByTestId('your-pieces-row')).toContainText('Version 1');
    await expect(customer.getByTestId('menu-button')).toHaveCount(0);
    await customer.screenshot({ path: info.outputPath('04-buyer.png') });
    await customerRow.getByLabel(/^Project for /).selectOption({ label: 'Garden' });
    await customerRow.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(customerRow.getByRole('button', { name: /^Unassign Garden/ })).toBeVisible();
    await customer.reload();
    const projects = await openProjectsPanel(customer);
    await projects.getByRole('button', { name: 'Online library', exact: true }).click();
    await expect(projects.getByRole('button', { name: 'Open Garden', exact: true })).toBeVisible();
    await expect(projects.getByTestId('home-status')).toContainText(' · Art Owner');
    await expect(projects.getByRole('button', { name: 'Open Hall' })).toHaveCount(0);
    await projects.getByRole('button', { name: 'Open Garden', exact: true }).click();
    await expect(projects).toHaveCount(0);
    await expect(customer.getByTestId('project-name-edit')).toHaveText('Garden');
    await expect(customer).toHaveURL(/#screen=layout/);
    await customer.screenshot({ path: info.outputPath('05-draft.png') });
    await customer.getByTitle('Rename project', { exact: true }).click();
    await customer.getByLabel('Project name', { exact: true }).fill('Customer edit');
    await customer.getByLabel('Project name', { exact: true }).press('Enter');
    await projectAction(customer, 'Save project');
    await button(customer, 'Save online').click();
    await expect.poll(() => buyerEvents.some(e => /^PUT \/api\/library\/projects\/[^/]+ 200$/.test(e))).toBe(true);
    expect(buyerEvents.some(e => /library\/(accounts|access-requests)/.test(e))).toBe(false);

    const identity = page.getByTestId('cloud-account-session');
    await button(page, 'Use another account').click();
    await google(page, technician);
    await expect(identity).toContainText('Studio Admin');
    await expect(manage).toHaveCount(0);
    await button(page, 'Switch to Founder').click();
    await expect(identity).toContainText('Founder');
    await expect(manage).toBeVisible();
    await page.reload();
    await expect(button(page, 'Switch to Technician')).toBeVisible();
    await button(page, 'Switch to Technician').click();
    await expect(identity).toContainText('Studio Admin');
    await expect(manage).toHaveCount(0);
    const reviewStart = ownerEvents.length;
    await button(page, 'Online library').click();
    await button(page, 'More for Garden').click();
    await page.getByRole('menuitem', { name: 'Review drafts' }).click();
    const review = page.getByRole('region', { name: 'Draft review for Garden' });
    await expect(review).toContainText('Collector · revision 2');
    expect(ownerEvents.slice(reviewStart).some(e => /library\/(accounts|access-requests)/.test(e))).toBe(false);
    await expect(review.getByRole('button', { name: 'Apply to main as new revision' })).toBeInViewport();
    await page.screenshot({ path: info.outputPath('06-review-draft.png') });
    expect([...ownerEvents, ...workerEvents, ...buyerEvents].filter(e => / 5\d\d$/.test(e))).toEqual([]);
  } catch (error) {
    await customer.screenshot({ path: info.outputPath('buyer-state.png') }).catch(() => {});
    throw error;
  } finally {
    await info.attach('account-flow.txt', {
      body: 'Owner browser\n' + ownerEvents.join('\n') + '\nWorker browser\n' + workerEvents.join('\n')
        + '\nBuyer browser\n' + buyerEvents.join('\n'),
      contentType: 'text/plain',
    });
    await worker.close();
    await customer.close();
    await server?.dispose();
    await mf.dispose();
  }
});
