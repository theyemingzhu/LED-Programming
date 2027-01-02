// The phone player may write a project to the card with POST /api/config, and
// nothing else new. This proves, for the client origin only:
//  - the HTTP policy opens POST /api/config (and its OPTIONS) and nothing beside it,
//  - the card-page bridge relays the `config` message for the client origin,
//    ignores the page's reboot request, and restarts only when the card says so,
//  - every operation that was refused before is still refused,
//  - the card reports the clientProjectLoad capability.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = new URL('.', import.meta.url);
const policyHeader = fileURLToPath(new URL('../src/LightweaverClientPolicy.h', here)).split(sep).join('/');
const read = path => readFileSync(new URL(path, here), 'utf8');

// 1. The HTTP policy, compiled and asked, not pattern-matched.
const dir = mkdtempSync(join(tmpdir(), 'client-policy-'));
writeFileSync(join(dir, 'policy.cpp'), `#include <cstdio>
#include "${policyHeader}"
int main() {
  const char* methods[] = {"GET", "POST", "OPTIONS", "PUT", "DELETE"};
  const char* uris[] = {"/api/status", "/api/patterns", "/api/zones", "/api/firmware-info", "/api/control", "/api/client-playlist", "/api/client-pattern",
    "/api/config", "/api/reboot", "/api/clear-project", "/api/owner/capability", "/api/wiring/candidate", "/api/frame", "/api/card-name", "/api/media/begin", "/api/projects/save", "/api/stream/frame", "/api/firmware/update"};
  for (const char* m : methods) for (const char* u : uris) printf("%s %s %d\\n", m, u, clientHttpRouteAllowed(m, u) ? 1 : 0);
}
`);
execFileSync('g++', ['-std=c++17', '-o', join(dir, 'policy'), join(dir, 'policy.cpp')]);
const allowed = new Set(execFileSync(join(dir, 'policy'), { encoding: 'utf8' }).trim().split(/\r?\n/).filter(line => line.endsWith(' 1')).map(line => line.slice(0, -2)));
assert.deepEqual([...allowed].sort(), [
  'GET /api/client-pattern', 'GET /api/client-playlist', 'GET /api/firmware-info', 'GET /api/patterns', 'GET /api/status', 'GET /api/zones',
  'OPTIONS /api/client-pattern', 'OPTIONS /api/client-playlist', 'OPTIONS /api/config', 'OPTIONS /api/control', 'OPTIONS /api/firmware-info', 'OPTIONS /api/patterns',
  'OPTIONS /api/status', 'OPTIONS /api/zones',
  'POST /api/client-pattern', 'POST /api/client-playlist', 'POST /api/config', 'POST /api/control',
  // Play with light (clientFrameStream), tested in client-frame-stream.mjs.
  'OPTIONS /api/owner/capability', 'OPTIONS /api/stream/frame',
  'POST /api/owner/capability', 'POST /api/stream/frame',
].sort());
assert.ok(!allowed.has('GET /api/config'), 'the page may write a project, never read the whole config');

// 2. The preflight and the response headers cover the new route.
const web = read('../src/LightweaverWeb.cpp');
assert.match(web.slice(web.indexOf('void sendCors()'), web.indexOf('void sendCors()') + 900), /server\.uri\(\) == "\/api\/config"/);

// 3. The card-page bridge, run for real.
const source = web.slice(web.indexOf('String studioBridgeScript()'), web.indexOf('return script;', web.indexOf('String studioBridgeScript()')));
let script = '';
for (const token of source.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|script \+= bridgeVersion;/g)) {
  if (token[0][0] === '"') script += JSON.parse(token[0]);
  else if (token[0].startsWith('script')) script += '9';
}
const calls = [], replies = [], fetches = [];
const opener = { postMessage: message => replies.push(message) };
let messageHandler;
let configAnswer = { ok: true, requiresReboot: true };
vm.runInNewContext(script, {
  location: { hash: '#studioBridge=1&studioOrigin=https%3A%2F%2Flight.mandalacodes.com', host: 'lightweaver.local', hostname: 'lightweaver.local' },
  window: { opener, addEventListener: (_, fn) => { messageHandler = fn; } },
  URLSearchParams, URL, console, setTimeout, clearTimeout,
  fetch: async (uri, init) => { fetches.push([uri, init?.method, init?.body]); return { ok: true, status: 200, json: async () => configAnswer }; },
  get: async uri => { calls.push(['GET', uri]); return { ok: true }; },
  post: async (uri, body) => { calls.push(['POST', uri, body]); return { ok: true }; },
});
const send = async (type, payload, extra = {}, source = opener) => messageHandler({ origin: 'https://light.mandalacodes.com', source, data: { app: 'LightweaverStudioBridge', id: 1, type, payload, ...extra } });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const config = { led: { pixels: 44 }, projectRevision: 3 };
await send('config', config);
assert.equal(replies.at(-1).ok, true, 'the client origin may relay config');
assert.deepEqual(fetches.at(-1), ['/api/config', 'POST', JSON.stringify(config)]);
await wait(400);
assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(['POST', '/api/reboot', {}]), 'a save the card says needs a restart gets it');

// The page's own reboot request means nothing for the client origin.
calls.length = 0;
configAnswer = { ok: true, requiresReboot: false };
await send('config', config, { reboot: true });
await wait(400);
assert.equal(calls.length, 0, 'the client page cannot force a restart');
await send('config', config, { reboot: 'if-needed' });
await wait(400);
assert.equal(calls.length, 0, 'if-needed is not honoured for the client origin either');

// A staged rewire is never restarted, whatever it says.
configAnswer = { ok: true, state: 'staged', requiresReboot: true };
await send('config', config);
await wait(400);
assert.equal(calls.length, 0);

// A card refusal comes back as a refusal.
configAnswer = { ok: false, error: 'rejected' };
await send('config', config);
assert.equal(replies.at(-1).ok, false);

// Everything refused before is still refused, and none of it reaches the card.
const before = { calls: calls.length, fetches: fetches.length };
for (const type of ['clear-project', 'reboot', 'owner-capability', 'frame', 'wiring-activate', 'media-begin', 'card-name', 'wifi', 'update']) {
  await send(type, {});
  assert.equal(replies.at(-1).ok, false, `${type} must stay refused`);
}
assert.deepEqual({ calls: calls.length, fetches: fetches.length }, before, 'refused operations never reach the card');

// A page that is not the opener cannot use it.
await send('config', config, {}, { postMessage() {} });
assert.equal(fetches.length, before.fetches);

// 4. The card says it takes a project, in both places it reports capabilities.
for (const file of ['../src/LightweaverStorage.cpp', '../src/main.cpp']) {
  assert.match(read(file), /doc\["capabilities"\]\["clientProjectLoad"\] = 1;/, `${file} reports clientProjectLoad`);
}
console.log('client project load contract passed');
