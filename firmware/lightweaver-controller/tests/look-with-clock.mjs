// Run the production HTTP transaction and activation against a simulated
// draw boundary. No card, network, firmware binary or clock timers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = file => readFileSync(join(root, 'src', file), 'utf8').replaceAll('\r\n', '\n');
const main = read('main.cpp');
const web = read('LightweaverWeb.cpp');
const storage = read('LightweaverStorage.cpp');
const extract = (source, start, end = '\n}') => {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, end === '\n}' ? last + 2 : last);
};
const control = extract(web, 'void handleControlPost() {');
const json = resolve(process.env.LW_ARDUINOJSON_SRC || join(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src'));
assert.ok(existsSync(join(json, 'ArduinoJson.h')), 'run after the pinned firmware dependency install');
const dir = mkdtempSync(join(tmpdir(), 'lw-clock-look-'));
try {
  // Exercise the optional day scheduler even on a branch without that module.
  writeFileSync(join(dir, 'LightweaverDay.h'), '#pragma once\nvoid lightweaverDayHold();\n');
  writeFileSync(join(dir, 'Arduino.h'), '#pragma once\n#include <cstdint>\n#include <string>\nusing String = std::string;\ntemplate <typename T> constexpr T constrain(T v, T a, T b) { return v < a ? a : v > b ? b : v; }\n');
  const clock = extract(web, 'void handleSharedClockControl(JsonDocument& doc) {');
  writeFileSync(join(dir, 'look-with-clock.inc'), [
    extract(main, 'uint16_t configTotalPixels(const RuntimeConfig& config) {'),
    extract(main, 'void runtimeSetSharedClock(uint32_t clockMs) {'), clock,
    extract(main, 'uint32_t runtimeAdvanceStateRevision() {'),
    extract(main, 'static void resetZonePatternElapsed() {'),
    extract(main, 'static bool clockedLookReady() {', '// This fast path can only replace built-in looks'),
    extract(web, 'void handleLookWithClockControl('),
  ].join('\n'));
  const exe = join(dir, process.platform === 'win32' ? 'look-with-clock.exe' : 'look-with-clock');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror',
    '-I' + json, '-I' + dir, '-I' + join(import.meta.dirname, 'host-stubs'),
    '-I' + join(root, 'src'), join(import.meta.dirname, 'look-with-clock.cpp'), '-o', exe],
  { stdio: 'inherit' });
  execFileSync(exe, [], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
for (const code of [main, storage])
  assert.ok(code.includes('doc["capabilities"]["lookWithClock"] = 1;'));
assert.ok(storage.includes('runtimeWriteLookWithClockIds(doc["lookWithClockIds"].to<JsonArray>())'));
assert.match(control, /client control unavailable[\s\S]*handleLookWithClockControl\(doc\);[\s\S]*handleSharedClockControl\(doc\);/);
assert.doesNotMatch(extract(web, 'void handleLookWithClockControl('), /runtimeCancelStream|runtimeSave|playlistPause|delay\(/);
console.log('installed look with shared clock tests passed');
