// Play with light: the phone player may open the frame stream, nothing more.
// Proves, for the player origin only:
//  - the HTTP policy opens POST (and the preflight of) the owner permission and the three stream routes,
//  - the origin check is exact, so a look-alike origin gets nothing,
//  - the stream and owner handlers send CORS headers and accept that origin,
//  - the stream keeps every guard it had (lease, binding, sequence, 6 s expiry),
//  - the card reports the clientFrameStream capability from both status builders.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = new URL('.', import.meta.url);
const policyHeader = fileURLToPath(new URL('../src/LightweaverClientPolicy.h', here)).split(sep).join('/');
const read = path => readFileSync(new URL(path, here), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'client-stream-'));
try {
  writeFileSync(join(dir, 'p.cpp'), `#include <cstdio>
#include "${policyHeader}"
int main() {
  const char* origins[] = {"https://light.mandalacodes.com", "https://light.mandalacodes.com.evil.example", "http://light.mandalacodes.com",
    "https://evil.light.mandalacodes.com", "https://led.mandalacodes.com", "", "null"};
  for (const char* o : origins) printf("origin %s %d\\n", o, clientStreamOriginAllowed(o) ? 1 : 0);
  printf("origin NULL %d\\n", clientStreamOriginAllowed(nullptr) ? 1 : 0);
  const char* methods[] = {"GET", "POST", "OPTIONS", "PUT"};
  const char* uris[] = {"/api/owner/capability", "/api/stream/lease", "/api/stream/frame", "/api/stream/stop",
    "/api/stream/start", "/api/stream", "/api/stream/frame/", "/api/media/begin", "/api/projects/save", "/api/firmware/update", "/api/reboot", "/api/frame"};
  for (const char* m : methods) for (const char* u : uris) printf("%s %s %d\\n", m, u, clientHttpRouteAllowed(m, u) ? 1 : 0);
}
`);
  execFileSync('g++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-o', join(dir, 'p'), join(dir, 'p.cpp')]);
  const lines = execFileSync(join(dir, 'p'), { encoding: 'utf8' }).trim().split(/\r?\n/);
  const origin = Object.fromEntries(lines.filter(l => l.startsWith('origin ')).map(l => [l.slice(7, l.lastIndexOf(' ')), l.endsWith(' 1')]));
  assert.deepEqual(Object.entries(origin).filter(([, ok]) => ok).map(([name]) => name), ['https://light.mandalacodes.com']);
  const allowed = new Set(lines.filter(l => !l.startsWith('origin ') && l.endsWith(' 1')).map(l => l.slice(0, -2)));
  for (const uri of ['/api/owner/capability', '/api/stream/lease', '/api/stream/frame', '/api/stream/stop']) {
    assert.ok(allowed.has(`POST ${uri}`), `POST ${uri}`);
    assert.ok(allowed.has(`OPTIONS ${uri}`), `OPTIONS ${uri}`);
    assert.ok(!allowed.has(`GET ${uri}`), `GET ${uri} stays refused`);
    assert.ok(!allowed.has(`PUT ${uri}`), `PUT ${uri} stays refused`);
  }
  for (const uri of ['/api/stream/start', '/api/stream', '/api/stream/frame/', '/api/media/begin', '/api/projects/save', '/api/firmware/update', '/api/reboot', '/api/frame'])
    for (const method of ['GET', 'POST', 'OPTIONS', 'PUT']) assert.ok(!allowed.has(`${method} ${uri}`), `${method} ${uri} stays refused`);
} finally { rmSync(dir, { recursive: true, force: true }); }

// The handlers answer that origin (CORS and the owner-permission origin check) ...
const stream = read('../src/LightweaverHttpFrameStream.cpp');
const owner = read('../src/LightweaverOwnerCapability.cpp');
assert.match(stream, /corsOriginAllowed\(origin\) \|\| clientStreamOriginAllowed\(origin\.c_str\(\)\)/, 'stream CORS names the player origin');
assert.match(owner, /void sendOwnerCors\(\)[\s\S]{0,200}clientStreamOriginAllowed\(origin\.c_str\(\)\)/, 'owner CORS names the player origin');
assert.match(owner, /bool ownerOriginAllowed[\s\S]{0,200}clientStreamOriginAllowed\(origin\.c_str\(\)\)/, 'owner permission accepts the player origin');
// ... and every guard the stream had is still there, unedited.
for (const guard of [
  /lightweaverOwnerCapability\(\)\.validate\(/, /authority != LightweaverOwnerValidation::Accepted/, /requested\.cardId != runtimeCardId\(\)/,
  /requested\.bootId != runtimeBootId\(\)/, /requested\.host != g_streamServer->hostHeader\(\)/, /sequence != g_streamNextSequence/,
  /LW_HTTP_STREAM_LEASE_TTL_MS/, /constantTimeTokenEqual\(g_streamLeaseId/, /LW_HTTP_STREAM_MAX_PIXELS_PER_CHUNK/,
]) assert.match(stream, guard, String(guard));
assert.match(read('../src/LightweaverHttpFrameStream.h'), /LW_HTTP_STREAM_LEASE_TTL_MS = 6000/, 'a player that leaves lets go within 6 s');
assert.match(owner, /binding\.cardId == runtimeCardId\(\),\s*binding\.bootId == runtimeBootId\(\)/, 'the owner permission still names this card and boot');

// The card says so, from both builders of its capabilities.
for (const file of ['../src/main.cpp', '../src/LightweaverStorage.cpp'])
  assert.match(read(file), /doc\["capabilities"\]\["clientFrameStream"\] = 1;/, file);
console.log('client frame stream passed');
