import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/LightweaverWeb.cpp', import.meta.url), 'utf8');
const start = source.indexOf('"$(\'cfg-apply\').onclick=');
const end = source.indexOf('// Section-aware hydration.', start);
assert(start > 0 && end > start);
const script = [...source.slice(start, end).matchAll(/"((?:\\.|[^"\\])*)"/g)]
  .map(([, body]) => JSON.parse('"' + body.replace(/\\x([0-9a-fA-F]{2})/g, '\\u00$1') + '"')).join('');

function harness(reply, raw = '{"config":{"pieceName":"Synthetic project"}}') {
  const button = { disabled: false }, textarea = { value: raw };
  const requests = [], messages = [], timers = [];
  const context = vm.createContext({
    $: id => id === 'cfg-apply' ? button : textarea,
    setMsg: (text, kind) => messages.push({ text, kind }),
    post: async (path, body) => { requests.push({ path, body }); return await reply(path, body); },
    // Preserve the old direct-fetch implementation so this test reproduces red.
    fetch: async (path, options) => { const body = JSON.parse(options.body); requests.push({ path, body }); return { ok: true, json: () => reply(path, body) }; },
    setTimeout: callback => timers.push(callback),
    location: { reload() {} },
  });
  vm.runInContext(script, context);
  return { button, requests, messages, timers };
}

{
  const h = harness(async () => ({ ok: true, state: 'staged' }));
  await h.button.onclick();
  assert.match(h.messages.at(-1).text, /staged/i);
  assert.match(h.messages.at(-1).text, /working setup is unchanged/i);
  assert.deepEqual(h.requests.map(r => r.path), ['/api/config'], 'staging must not reboot');
  assert.equal(h.timers.length, 0, 'staging must not reload away from the safe-test instructions');
  assert.equal(h.button.disabled, false);
}
{
  const h = harness(async () => ({ ok: true }));
  await h.button.onclick();
  assert.equal(h.messages.at(-1).text, 'Saved on card.');
  assert.deepEqual(h.requests.map(r => r.path), ['/api/config']);
}
{
  const h = harness(async () => ({ ok: true, requiresReboot: true }));
  await h.button.onclick();
  assert.deepEqual(h.requests.map(r => r.path), ['/api/config', '/api/reboot']);
  assert.equal(h.requests[0].body.pieceName, 'Synthetic project', 'unwrap designer config');
}
{
  let finish;
  const h = harness(() => new Promise(resolve => { finish = resolve; }));
  const first = h.button.onclick();
  assert.equal(h.button.disabled, true, 'disable duplicate writes during a slow save');
  await h.button.onclick();
  assert.equal(h.requests.length, 1);
  finish({ ok: true, state: 'staged' });
  await first;
  assert.equal(h.button.disabled, false);
}
{
  let failed = true;
  const h = harness(async () => { if (failed) throw new Error('The card did not answer in time. Check the connection and retry.'); return { ok: true, state: 'staged' }; });
  await h.button.onclick();
  assert.match(h.messages.at(-1).text, /did not answer/);
  assert.equal(h.messages.at(-1).kind, 'err');
  assert.equal(h.button.disabled, false, 'restore retry after lost connection');
  failed = false;
  await h.button.onclick();
  assert.match(h.messages.at(-1).text, /staged/i);
}
for (const raw of ['', '{broken', 'null', '[]', 'true', '{"config":[]}']) {
  const h = harness(async () => ({ ok: true }), raw);
  await h.button.onclick();
  assert.equal(h.requests.length, 0, 'invalid JSON never reaches the card');
  assert.equal(h.messages.at(-1).kind, 'err');
}
console.log('visitor pasted config: staged/reboot distinction, duplicate guard, failure retry and validation passed');
