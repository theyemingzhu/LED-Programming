import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';

const src = resolve(import.meta.dirname, '../src');
const dir = mkdtempSync(join(tmpdir(), 'lightweaver-controller-'));
try {
  const binary = join(dir, 'controller');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', src,
    join(import.meta.dirname, 'controller-lease.cpp'), '-o', binary], { stdio: 'inherit' });
  execFileSync(binary, [], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const source = file => readFileSync(join(src, file), 'utf8');
const web = source('LightweaverWeb.cpp');
assert.match(web, /admitControllerMutation/);
assert.match(web, /X-Lightweaver-Controller-Generation/);
assert.match(web, /m.type==='controller'/);
assert.match(source('LightweaverWledWebSocket.cpp'), /admitControllerFrame/);
for (const file of ['LightweaverStorage.cpp', 'main.cpp']) {
  assert.match(source(file), /writeControllerStatus/);
}

// Run the emitted bridge, including a reboot which fires after a different
// window's request. Each request must retain the credential it arrived with.
const start = web.indexOf('String studioBridgeScript()');
const sourceText = web.slice(start, web.indexOf('return script;', start));
let script = '';
for (const token of sourceText.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|script \+= bridgeVersion;/g)) {
  if (token[0][0] === '"') script += JSON.parse(token[0]);
  else if (token[0].startsWith('script')) script += '9';
}
const origin = 'https://led.mandalacodes.com';
const owner = { controllerId: 'private-first-window', generation: 1, cardId: 'lw-001122334455', bootId: 'b1' };
const next = { ...owner, controllerId: 'private-second-window', generation: 2 };
let handler;
const writes = [], replies = [], timers = [];
const opener = { postMessage: answer => replies.push(answer) };
vm.runInNewContext(script, {
  location: { hash: '#studioBridge=1&studioOrigin=' + encodeURIComponent(origin),
    host: 'lightweaver.local', hostname: 'lightweaver.local' },
  window: { opener, addEventListener: (_, callback) => { handler = callback; } },
  URLSearchParams, URL, setTimeout: (callback, ms) => { if (ms === 250) timers.push(callback); }, clearTimeout,
  post: async (url, body) => { writes.push({ url, body }); return { ok: true }; },
  request: async (url, init) => { writes.push({ url, ...init }); return { ok: true }; },
  fetch: async (url, init) => {
    writes.push({ url, ...init });
    return { ok: true, json: async () => ({ ok: true, requiresReboot: true }) };
  },
});
const send = (type, payload, controller, source = opener) => handler({ source, origin,
  data: { app: 'LightweaverStudioBridge', type, payload, controller, id: 1 } });
await send('controller', { action: 'claim', expectedGeneration: 0, ...owner });
assert.equal(writes[0].url, '/api/controller');
await send('config', { piece: { id: 'project' } }, owner);
await send('control', { patternId: 'fire' }, next);
assert.equal(timers.length, 1);
await timers[0]();
assert.deepEqual(writes.map(write => write.url), ['/api/controller', '/api/config', '/api/control', '/api/reboot']);
for (const [i, proof] of [[1, owner], [2, next], [3, owner]]) {
  assert.equal(writes[i].headers['X-Lightweaver-Controller'], proof.controllerId);
  assert.equal(writes[i].headers['X-Lightweaver-Controller-Generation'], String(proof.generation));
  assert.equal(writes[i].headers['X-Lightweaver-Card-Id'], proof.cardId);
  assert.equal(writes[i].headers['X-Lightweaver-Boot-Id'], proof.bootId);
  assert.doesNotMatch(writes[i].body, /private-/);
}
await send('control', {}, next, {});
await send('control', {}, { ...next, generation: 0 });
await send('control', {}, { ...next, generation: 0x100000000 });
await send('controller', { action: 'take', ...next }, undefined, {});
await handler({ source: opener, origin: 'https://light.mandalacodes.com',
  data: { app: 'LightweaverStudioBridge', type: 'controller', payload: { action: 'claim', ...next }, id: 2 } });
assert.equal(writes.length, 4);
assert.equal(replies.at(-1).ok, false);
assert.doesNotMatch(JSON.stringify(replies), /private-/);
console.log('card controller lease tests passed');
