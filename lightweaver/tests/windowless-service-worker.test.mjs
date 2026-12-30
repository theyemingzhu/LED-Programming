import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { generateServiceWorker } from '../scripts/generate-service-worker.mjs';

test('generated public worker is deterministic, offline-first for shell, and never caches APIs or foreign origins', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lw-windowless-sw-'));
  try {
    await mkdir(join(directory, 'assets'));
    await writeFile(join(directory, 'mapper.html'), '<main>Mapper</main>');
    await writeFile(join(directory, 'card-wait.html'), '<p>Looking for your card</p>');
    await writeFile(join(directory, 'index.html'), '<main>Lightweaver Studio</main>');
    await writeFile(join(directory, 'assets', 'main-a1b2c3d4.js'), 'console.log("studio")');
    await writeFile(join(directory, 'manifest.webmanifest'), '{"name":"Lightweaver Studio"}');
    await mkdir(join(directory, 'app-icons'));
    await writeFile(join(directory, 'app-icons', 'icon-512.png'), 'png');
    await writeFile(join(directory, 'studio-release.json'), JSON.stringify({
      schemaVersion: 1,
      sourceRevision: 'a'.repeat(40),
      buildId: 'a'.repeat(40),
      buildNumber: 1216,
    }));

    const first = await generateServiceWorker({ distDir: directory });
    const firstBytes = await readFile(join(directory, 'sw.js'));
    const second = await generateServiceWorker({ distDir: directory });
    const secondBytes = await readFile(join(directory, 'sw.js'));

    assert.deepEqual(first, second);
    assert.deepEqual(firstBytes, secondBytes, 'same build must produce byte-identical worker');
    const worker = secondBytes.toString('utf8');
    assert.match(worker, /request\.method !== 'GET'/);
    assert.match(worker, /url\.origin !== self\.location\.origin/);
    assert.match(worker, /url\.pathname\.startsWith\('\/api\/'\)/);
    assert.match(worker, /request\.mode === 'navigate'/);
    assert.match(worker, /networkFirst\(request, '\/index\.html'\)/);
    assert.match(worker, /networkFirst\(request, '\/studio-release\.json'\)/);
    assert.match(worker, /cacheFirst\(request\)/);
    assert.match(worker, /SKIP_WAITING/);
    assert.doesNotMatch(worker, /install[\s\S]{0,300}skipWaiting\(/, 'install must leave updates waiting');
    assert.ok(first.precache.includes('/assets/main-a1b2c3d4.js'));
    assert.ok(first.precache.includes('/mapper.html'));
    assert.ok(first.precache.includes('/app-icons/icon-512.png'), 'the installed app keeps its icon offline');
    assert.match(worker, /networkFirst\(request, '\/mapper\.html'\)/);

    // During an update the active worker still owns the last complete
    // shell. The newer HTML cannot be used offline until its assets arrive.
    const origin = 'https://studio.example';
    const listeners = {};
    let online = true;
    const stored = new Map(first.precache.map(path => [path, 'original ' + path]));
    const cache = {
      match: async request => stored.get(request),
      put: async (request, response) => stored.set(request, response),
    };
    const newer = { ok: true, clone() { return this; } };
    runInNewContext(worker, {
      self: { location: { origin }, addEventListener(type, cb) { listeners[type] = cb; } },
      caches: { open: async () => cache },
      URL, Response,
      fetch: async () => {
        if (!online) throw Error('network disconnected during update');
        return newer;
      },
    });
    const load = request => new Promise(resolve => listeners.fetch({ request, respondWith: resolve }));
    const support = [];
    const checkWait = () => new Promise(resolve => listeners.message({
      data: { type: 'CHECK_CARD_WAIT_PAGE' },
      ports: [{ postMessage: path => support.push(path) }], waitUntil: resolve,
    }));
    const previousWait = stored.get('/card-wait.html');
    stored.delete('/card-wait.html');
    await checkWait();
    assert.deepEqual(support, []);
    stored.set('/card-wait.html', new Response('Waiting'));
    await checkWait();
    assert.deepEqual(support, ['/card-wait.html']);
    stored.set('/card-wait.html', previousWait);
    for (const [url, path] of [['/', '/index.html'], ['/mapper.html', '/mapper.html'], ['/studio-release.json', '/studio-release.json']]) {
      const request = { url: origin + url, method: 'GET', mode: url.endsWith('.json') ? 'cors' : 'navigate' };
      online = true;
      assert.equal(await load(request), newer);
      online = false;
      assert.equal(await load(request), 'original ' + path);
    }
    // A card's setup network can be offline. Never start another copy of
    // Studio in the small window waiting for the local card to answer.
    const wait = { url: origin + '/card-wait.html', method: 'GET', mode: 'navigate' };
    assert.equal(await load(wait), 'original /card-wait.html');
    assert.ok(first.precache.includes('/card-wait.html'));
    assert.equal(await load({ ...wait, url: origin + '/room/card-wait.html' }), 'original /index.html');
    online = true;
    assert.equal(await load(wait), 'original /card-wait.html');
    // Pages redirects the .html address to /card-wait. The cached response
    // has followed that redirect, which Chromium rejects for a navigation.
    const page = new Response('<p>Looking for your card</p>', {
      headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'none'" },
    });
    Object.defineProperty(page, 'redirected', { value: true });
    Object.defineProperty(page, 'url', { value: origin + '/card-wait' });
    stored.set('/card-wait.html', page);
    online = false;
    const direct = await load({ ...wait, url: origin + '/card-wait' });
    assert.equal(direct.redirected, false);
    assert.equal(direct.headers.get('content-type'), 'text/html');
    assert.equal(direct.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal(await direct.text(), '<p>Looking for your card</p>');
    for (const [path, clean] of [['/index.html', '/'], ['/mapper.html', '/mapper']]) {
      for (const route of [path, clean]) {
        const cached = new Response('saved ' + path, { headers: { 'content-type': 'text/html' } });
        Object.defineProperties(cached, { redirected: { value: true }, url: { value: origin + clean } });
        stored.set(path, cached);
        const offline = await load({ ...wait, url: origin + route });
        assert.equal(offline.redirected, false);
        assert.equal(await offline.text(), 'saved ' + path);
      }
    }
    for (const request of [
      { ...wait, url: 'https://other.example/card-wait.html' },
      { ...wait, url: origin + '/api/card-wait.html' },
      { ...wait, method: 'POST' },
    ]) {
      listeners.fetch({ request, respondWith: () => assert.fail('must pass through') });
    }
    assert.equal(stored.size, first.precache.length);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
