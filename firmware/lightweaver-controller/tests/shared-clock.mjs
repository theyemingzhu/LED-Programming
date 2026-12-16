// A person can put every piece of a place on one clock.
//
// shared-clock.cpp runs the shipped LightweaverSharedClock.h on a host. The
// assertions below pin the card source to it: one field on the existing
// /api/control route, validated before anything moves, no storage write, the
// capability advertised in both status documents, and the player origin's
// allowlist left alone.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(resolve(root, 'src', name), 'utf8');
const main = read('main.cpp');
const web = read('LightweaverWeb.cpp');
const storage = read('LightweaverStorage.cpp');
const api = read('LightweaverRuntimeApi.h');

const tempDir = mkdtempSync(join(os.tmpdir(), 'lightweaver-shared-clock-'));
try {
  const binary = join(tempDir, 'shared-clock');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'),
    resolve(root, 'tests/shared-clock.cpp'), '-o', binary], { stdio: 'inherit' });
  process.stdout.write(execFileSync(binary, [], { encoding: 'utf8' }));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

// The card draws through the shipped header, not a copy of it.
// The clocks read pattern time (the Timeline's speed line moves it; it is
// millis() when no speed line plays), and a shared-clock request is stamped
// in that same time, so "as of the request" holds at any rate.
assert.match(main, /return lwZoneClockAdvance\(zoneAnimationClocks\[zoneIndex\], timelinePatternClockNow\(now\), speed\);/);
assert.doesNotMatch(main, /struct ZoneAnimationClock \{/, 'the clock struct lives in the header only');
assert.match(main, /void runtimeSetSharedClock\(uint32_t clockMs\) \{\s*lwZoneClocksRequestSet\(zoneAnimationClocks, LW_MAX_ZONES, clockMs, timelinePatternClockNow\(millis\(\)\)\);\s*\}/);
assert.match(api, /void runtimeSetSharedClock\(uint32_t clockMs\);/);

// Advertised in status and in firmware-info.
for (const [name, source] of [['main.cpp', main], ['LightweaverStorage.cpp', storage]]) {
  assert.match(source, /doc\["capabilities"\]\["sharedClock"\] = LW_SHARED_CLOCK_VERSION;/,
    `${name} must report capabilities.sharedClock`);
}

// One handler, reached from the existing control route, before any other field.
const start = web.indexOf('void handleSharedClockControl(JsonDocument& doc) {');
assert.ok(start > 0, 'handleSharedClockControl exists');
const end = web.indexOf('\nvoid handleControlPost() {', start);
const handler = web.slice(start, end);
assert.match(handler, /doc\["clockMs"\]\.is<uint32_t>\(\)/, 'the value must be a whole number in range');
assert.match(handler, /server\.send\(400,/, 'a bad value is a 400');
assert.match(handler, /key != "clockMs" && key != "expectedCardId"/, 'sent on its own');
assert.doesNotMatch(handler, /runtimeAdvanceStateRevision|runtimeSave|persist|Preferences|LittleFS|nvs/i,
  'a clock set writes nothing and changes no saved state');
const control = web.slice(web.indexOf('void handleControlPost() {'));
assert.ok(control.indexOf('handleSharedClockControl(doc)') > control.indexOf('server.header("Origin") == "https://light.mandalacodes.com"'),
  'the origin allowlist runs first');
assert.ok(control.indexOf('handleSharedClockControl(doc)') < control.indexOf('hasControlField(doc, "playlist")'));
assert.equal((web.match(/"\/api\/[a-z-]*clock/g) || []).length, 0, 'no new route');

// The player origin may not send it: its field allowlist is unchanged.
const allow = web.slice(web.indexOf('if (server.header("Origin") == "https://light.mandalacodes.com") {'));
assert.doesNotMatch(allow.slice(0, allow.indexOf('client control unavailable')), /clockMs/);
console.log('shared-clock contract ok');
