// Several pieces side by side show one picture (capability wallPicture).
//
// wall-picture.cpp runs the shipped pattern renderer and LightweaverWallPicture.h
// on a host: three cards, each drawing its own part, against one card holding
// every light. The assertions below pin the card source around it: the route,
// what is refused, when the flash is written, and what the player may not send.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(resolve(root, 'src', name), 'utf8');

const tempDir = mkdtempSync(join(os.tmpdir(), 'lightweaver-wall-picture-'));
try {
  const binary = join(tempDir, 'wall-picture');
  const include = ['-I', resolve(root, 'tests/host-stubs'), '-I', resolve(root, 'src')];
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', ...include,
    resolve(root, 'src/LightweaverPatterns.cpp'),
    resolve(root, 'src/LightweaverColorJourney.cpp'),
    resolve(root, 'src/LightweaverShapePatterns.cpp'),
    resolve(root, 'tests/wall-picture.cpp'), '-o', binary], { stdio: 'inherit' });
  process.stdout.write(execFileSync(binary, [], { encoding: 'utf8' }));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

const main = read('main.cpp');
const web = read('LightweaverWeb.cpp');
const storage = read('LightweaverStorage.cpp');
const keeper = read('LightweaverWallPicture.cpp');

for (const [name, source] of [['main.cpp', main], ['LightweaverStorage.cpp', storage]]) {
  assert.match(source, /doc\["capabilities"\]\["wallPicture"\] = lightweaver::LW_WALL_PICTURE_VERSION;/,
    `${name} must report capabilities.wallPicture`);
}
assert.match(storage, /runtimeWriteWallPlace\(doc\["wall"\]\.to<JsonVariant>\(\)\);/, 'status says where the piece hangs');

// The route: alone in the request, refused in the contract's order.
const start = web.indexOf('void handleWallPlaceControl(JsonDocument& doc) {');
assert.ok(start > 0, 'handleWallPlaceControl exists');
const handler = web.slice(start, web.indexOf('\n}\n', start));
assert.match(handler, /key != "wall" && key != "expectedCardId"/, 'sent on its own');
assert.match(handler, /values\.size\(\) == 5/, 'exactly x, y, s, w, h');
assert.match(handler, /if \(!table\.pixels\) \{\s*server\.send\(409,/, 'no position table is a 409');
assert.match(handler, /wallPlaceValid\(place\)/);
assert.match(handler, /wallPlaceFits\(place, table\.spanX, table\.spanY\)/);
assert.match(handler, /changed \? runtimeAdvanceStateRevision\(\) : runtimeStateRevision\(\)/);
assert.doesNotMatch(handler, /runtimeSetSharedClock|Preferences|LittleFS/, 'it changes no clock and writes through its keeper only');

const control = web.slice(web.indexOf('void handleControlPost() {'));
const routed = control.indexOf('handleWallPlaceControl(doc)');
const player = control.indexOf('server.header("Origin") == "https://light.mandalacodes.com"');
assert.ok(player > 0 && routed > player, 'the origin allowlist runs first');
assert.ok(routed < control.indexOf('hasControlField(doc, "playlist")'));
assert.doesNotMatch(control.slice(player, routed).split('handleSharedClockControl')[0], /"wall"/,
  'the player page may not move a piece on the wall');

// Flash is written only when the place changed, and a factory reset takes it.
assert.match(keeper, /if \(lightweaver::wallPlaceSame\(place, runtimeWallPlace\(\)\)\) return true;\s*Preferences prefs;/);
assert.match(keeper, /kNamespace = "lightweaver"/);

// The draw loop: worked out once a frame, before any zone; mirrors are drawn by
// their source zone; never on a bench project.
const look = main.slice(main.indexOf('bool renderCurrentLook(bool force) {'));
assert.ok(look.indexOf('prepareWallFrame();') > 0 && look.indexOf('prepareWallFrame();') < look.indexOf('renderZone('));
assert.match(look, /wallDrawing != lightweaver::WallDrawing::Own\) continue;\s*if \(renderMirrorZone\(/);
assert.match(main, /if \(!place\.set \|\| runtimeConfig\.provisionalProject\) return;/);
assert.match(main, /static_assert\(LW_FLOW_MAX_SAMPLES >= lightweaver::kWallLineSamples/, 'no second scratch line in RAM');

console.log('wall-picture tests passed');
