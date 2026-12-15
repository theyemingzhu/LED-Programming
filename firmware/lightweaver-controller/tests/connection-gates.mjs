// The four leftover gates from the 2026-08-11 connection-reliability audit:
// colour order needs command-ready, config/wiring/Wi-Fi mutations answer 423
// when the card is not ready (blank and recovery phases stay open), and
// /api/status publishes wifi.proven and wifi.nextAction.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'lw-connection-gates-'));
try {
  const binary = join(dir, 'connection-gates');
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++11', '-Wall', '-Wextra', '-Werror',
    'connection-gates.cpp', '-o', binary,
  ], { cwd: new URL('.', import.meta.url), stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const web = readFileSync(resolve(root, 'src/LightweaverWeb.cpp'), 'utf8');
const main = readFileSync(resolve(root, 'src/main.cpp'), 'utf8');
const storage = readFileSync(resolve(root, 'src/LightweaverStorage.cpp'), 'utf8');
const api = readFileSync(resolve(root, 'src/LightweaverRuntimeApi.h'), 'utf8');

function body(source, signature) {
  const start = source.search(signature);
  assert.notEqual(start, -1, `missing ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`unterminated ${signature}`);
}

assert.match(api, /bool\s+runtimeMutationAdmitted\(bool credentialOnly\)\s*;/);
assert.match(body(main, /bool runtimeMutationAdmitted\(/), /provisioningMutationAdmitted\([\s\S]*runtimeCommandReady\(\)/);

// The shared 423 carries the playback routes' body shape.
const notReady = body(web, /void sendRuntimeNotReady\(/);
for (const key of ['ok', 'error', 'cardId', 'bootId', 'runtimePhase', 'commandReady']) {
  assert.match(notReady, new RegExp(`rejected\\["${key}"\\]`), `423 body must carry ${key}`);
}
assert.match(notReady, /server\.send\(423,/);

for (const [name, credentialOnly] of [
  ['handleConfigPost', false], ['handleWiringCandidate', false],
  ['handleWiringActivate', false], ['handleWiringDiscover', false],
  ['handleWifiPost', true],
]) {
  const text = body(web, new RegExp(`void ${name}\\(\\)`));
  assert.match(text, new RegExp(`if \\(!runtimeMutationAdmitted\\(${credentialOnly}\\)\\)`), `${name} must be gated`);
  assert.ok(text.indexOf('runtimeMutationAdmitted') < text.indexOf('deserializeJson') ||
    !text.includes('deserializeJson'), `${name} must gate before parsing`);
  assert.match(text, /sendRuntimeNotReady\(/);
}

// Colour order: command-ready, not the widened playback gate, and refused
// before anything is applied.
const control = body(web, /void handleControlPost\(\) \{/);
const gate = control.search(/colorOrderRequested && !runtimeCommandReady\(\)/);
assert.notEqual(gate, -1, 'colorOrder must require runtimeCommandReady()');
assert.ok(gate < control.indexOf('runtimeSetLedColorOrder('), 'gate must precede the apply');

// Status publishes the proven bit and a next action.
const status = body(storage, /String runtimeStatusJson\(/);
assert.match(status, /doc\["wifi"\]\["proven"\]\s*=\s*config\.wifi\.proven/);
assert.match(status, /doc\["wifi"\]\["nextAction"\]\s*=\s*provisioningWifiNextAction\(/);

console.log('connection-gates tests passed');
