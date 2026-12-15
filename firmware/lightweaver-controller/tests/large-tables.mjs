// Firmware 1.5.0 "more room on the card": the new limits, the capability and
// the sentences a card says when it cannot hold a project. The numbers are
// proven on the host (large-tables.cpp compiles the real headers); the strict
// validator and the wire payloads are pinned from source because
// LightweaverStorage.cpp cannot be built off the card.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const json = resolve(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src');
assert.ok(existsSync(join(json, 'ArduinoJson.h')), 'run pio build first to install the pinned ArduinoJson dependency');

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-large-tables-'));
try {
  const binary = resolve(temp, 'large-tables');
  execFileSync('c++', [
    '-std=c++17', '-Wall', '-Wextra', '-Werror', '-Wno-comment', '-DLW_STORAGE_NATIVE_TEST',
    '-I', resolve(import.meta.dirname, 'host-stubs'),
    '-I', resolve(root, 'src'),
    '-I', json,
    resolve(import.meta.dirname, 'large-tables.cpp'),
    '-o', binary,
  ], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const read = (file) => readFileSync(resolve(root, file), 'utf8');
const types = read('src/LightweaverTypes.h');
const table = read('src/LightweaverTable.h');
const main = read('src/main.cpp');
const storage = read('src/LightweaverStorage.cpp');
const hardware = read('src/LightweaverHardwareContract.h');
const manifest = JSON.parse(read('../../packages/lightweaver-contract/card-hardware.json'));

// One set of numbers: manifest -> generated header -> firmware constants.
assert.deepEqual(
  { z: manifest.limits.maxZones, r: manifest.limits.maxRangesPerZone, l: manifest.limits.maxLooks,
    s: manifest.limits.maxZoneSets, p: manifest.limits.maxPlaylistEntries },
  { z: 32, r: 12, l: 64, s: 8, p: 32 });
assert.deepEqual(manifest.legacyLimits,
  { maxZones: 12, maxRangesPerZone: 6, maxLooks: 32, maxZoneSets: 3, maxPlaylistEntries: 16 });
assert.match(hardware, /LW_CARD_HARDWARE_MAX_LOOKS = 64;/);
assert.match(hardware, /LW_CARD_HARDWARE_MAX_ZONE_SETS = 8;/);
assert.match(types, /LW_MAX_LOOKS == LW_CARD_HARDWARE_MAX_LOOKS/);
assert.match(types, /LW_MAX_ZONE_SETS == LW_CARD_HARDWARE_MAX_ZONE_SETS/);
assert.match(types, /LW_MAX_ZONES < 128/);
assert.match(main, /static_assert\(lightweaver::LW_RECIPE_REGISTRY_SIZE == LW_FLOW_RECIPE_REGISTRY_SLOTS/);

// Strict validation names the real limit (the table's capacity) for each table.
assert.match(storage, /zones\.size\(\) > LW_MAX_ZONES/);
assert.match(storage, /ranges\.size\(\) > LW_MAX_RANGES_PER_ZONE/);
assert.match(storage, /looks\.size\(\) > LW_MAX_LOOKS/);
assert.match(storage, /looks\.size\(\) > parsed\.looks\.capacity\(\)/);
assert.match(storage, /sets\.size\(\) > LW_MAX_ZONE_SETS/);
assert.match(storage, /sets\.size\(\) > setCapacity/);
assert.match(storage, /This card has room for "\) \+ parsed\.looks\.capacity\(\) \+\s+" looks right now and this project has/);
assert.match(storage, /Restart the card\. If it says this again, the card's extra memory is not working\./);
assert.match(table, /The card is too low on memory to take this project\. Restart the card and send it again\. "\s+"Nothing on the card was changed\./);
assert.match(table, /The card could not make room for a project\./);

// Wire: capability, limits and memory, identically in firmware-info and status.
for (const [name, text] of [['firmware-info', main], ['status', storage]]) {
  assert.match(text, /doc\["capabilities"\]\["largeTables"\] = LW_LARGE_TABLES_VERSION;/, `${name} reports capabilities.largeTables`);
}
assert.match(storage, /limits\["playlistEntries"\] = LW_MAX_PLAYLIST_ENTRIES;/);
assert.match(storage, /limits\["recipeSlots"\] = lightweaver::nativeRecipeCapacity\(\);/);
assert.match(storage, /limits\["zoneSets"\] = config\.zoneSets\.capacity\(\);/);

// The big zone-set check no longer sits on the loop task's stack.
const setCheck = storage.slice(storage.indexOf('static bool validateZoneSetsStrict('), storage.indexOf('// Strict half of the project-recipe contract'));
assert.doesNotMatch(setCheck, /\n\s+ZoneSetConfig set;/);
assert.match(setCheck, /std::unique_ptr<ZoneSetConfig> setHolder/);

// Per-look NVS records refuse, not corrupt, when a full bank is too big.
assert.match(storage, /saved pattern controls exceed storage limit/);
assert.match(storage, /saved tuning exceeds storage limit/);

// A zone in a zone set holds as many ranges as the card reports.
assert.match(types, /LW_ZONE_SET_MAX_RANGE_PAIRS == LW_MAX_RANGES_PER_ZONE/);
assert.match(storage, /int64_t values\[2 \* LW_ZONE_SET_MAX_RANGE_PAIRS\] = \{\};  \/\/ stack-ok: 192 bytes/);

// Live-look resume stays at 12 zones by decision (one NVS string), and says so.
const liveLook = read('src/LightweaverStorage.h');
assert.match(liveLook, /constexpr uint8_t LW_LIVE_LOOK_MAX_ZONES = 12;/);
assert.match(liveLook, /Decision \(2026-12\): keep it at 12\./);
assert.match(liveLook, /A\s+\/\/ live tweak on zone 13 or later is not resumed after a restart/);
assert.match(read('../../docs/card-storage.md'), /A live\s+change made on zone 13 or later plays until the card restarts/);

// A look with its own zone patterns must be marked combo, refused at save with a sentence.
assert.match(storage, /sets patterns per section but is not a combined look\./);
// Behaviour is proven in large-tables.cpp (perSectionLooksMustBeCombo). Here:
// refused on save and stage only, never at boot, so a card updated from 1.4.x
// that already stores such a look still comes up lit and on Wi-Fi.
assert.match(storage, /if \(refuseUnplayableLooks && lwLookSetsZonesWithoutCombo\(value\)\)/);
assert.match(storage, /bool refuseUnplayableLooks = false\)/);
assert.equal((storage.match(/validateRuntimeConfigJsonStrict\(json, \*parsed, message, SOURCE_NVS, true\)/g) || []).length, 2,
  'saveRuntimeConfigJson and stageRuntimeConfigJson refuse; boot and the wiring check do not');
assert.doesNotMatch(storage, /lookMode = value\["mode"\] \| nullptr/, 'ArduinoJson answers `| nullptr` with the fallback; use `| ""`');
console.log('large-tables: source pins ok');
