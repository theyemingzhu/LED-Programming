// LwTable (LightweaverTable.h): the look table, zone-set table and recipe
// registry live in PSRAM behind one small type. Host test over the real header
// and the real RuntimeConfig, plus source pins that keep the copies from
// coming back (the duplicate look table in main.cpp, the parse temporary
// deep-copied into the live config, the guard before a save writes).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-runtime-table-'));
try {
  const binary = resolve(temp, 'runtime-table');
  execFileSync('c++', [
    '-std=c++17', '-Wall', '-Wextra', '-Werror',
    '-I', resolve(import.meta.dirname, 'host-stubs'),
    '-I', resolve(root, 'src'),
    resolve(import.meta.dirname, 'runtime-table.cpp'),
    '-o', binary,
  ], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const read = (file) => readFileSync(resolve(root, file), 'utf8');
const types = read('src/LightweaverTypes.h');
const main = read('src/main.cpp');
const storage = read('src/LightweaverStorage.cpp');
const recipe = read('src/LightweaverRecipe.cpp');
const wled = read('src/LightweaverWledJsonApi.cpp');
const socket = read('src/LightweaverWledWebSocket.cpp');

// Tables are out of line.
assert.match(types, /LwTable<LookConfig, LW_MAX_LOOKS, 16> looks;/);
assert.match(types, /LwTable<ZoneSetConfig, LW_MAX_ZONE_SETS, 1> zoneSets;/);
assert.doesNotMatch(types, /LookConfig looks\[/);
assert.match(recipe, /LwTable<RegisteredRecipe, LW_RECIPE_REGISTRY_SIZE, LW_RECIPE_REGISTRY_FALLBACK_SIZE> registry;/);

// One look table, not two.
assert.doesNotMatch(main, /^LookConfig looks\[/m, 'main.cpp must not keep a second look table');
assert.match(main, /^LookConfig\* looks = nullptr;/m);
assert.match(main, /looks = const_cast<LookConfig\*>\(config\.looks\.data\(\)\)/);
assert.match(main, /float runtimeLookBrightness\[LW_MAX_LOOKS\]/);
assert.doesNotMatch(main, /(?<![.\w])looks\[[^\]]+\]\.brightness/, 'brightness reads and writes go through runtimeLookBrightness');
assert.doesNotMatch(main, /bool loadProfile\(/, 'the unused SD profile loader is gone');
assert.match(wled, /extern LookConfig\* looks;/);
assert.match(socket, /extern LookConfig\* looks;/);

// Tables are made at the top of setup(), before the config load reads them.
const setup = main.slice(main.indexOf('void setup() {'));
assert.ok(setup.indexOf('lwEnsureConfigTables(runtimeConfig)') > 0);
assert.ok(setup.indexOf('lightweaver::beginNativeRecipes()') > 0);
assert.ok(setup.indexOf('lwEnsureConfigTables(runtimeConfig)') < setup.indexOf('loadRuntimeConfig('));
assert.match(setup, /LW_MESSAGE_NO_PROJECT_TABLE/);

// Parse temporaries: one at a time, from PSRAM, handed over by move.
assert.doesNotMatch(storage, /new \(std::nothrow\) RuntimeConfig/);
assert.equal((storage.match(/lwNewLarge<RuntimeConfig>\(\)/g) || []).length, 3);
assert.match(storage, /config = std::move\(\*parsed\);/);
assert.doesNotMatch(storage, /config = \*parsed;/);
assert.doesNotMatch(storage, /\bdelete parsed;/);

// The internal-heap guard runs after the strict parse in every path that parses a whole project.
assert.equal((storage.match(/lwInternalHeapLow\(\)/g) || []).length, 3);
assert.match(storage, /message = LW_MESSAGE_LOW_MEMORY;/);

// Loops walk the real capacity, never the compile-time ceiling.
assert.doesNotMatch(storage, /i < LW_MAX_LOOKS; i\+\+\) resetLook/);
assert.match(storage, /config\.looks\.capacity\(\)/);
assert.match(storage, /config\.zoneSets\.capacity\(\)/);

// Wire: the card reports what it really holds.
assert.match(storage, /void runtimeWriteTableLimits\(/);
assert.match(storage, /limits\["looks"\] = config\.looks\.capacity\(\);/);
assert.match(storage, /memory\["internalFree"\]/);
assert.match(storage, /memory\["psramLargest"\]/);
assert.match(storage, /memory\["tables"\]/);
assert.match(main, /runtimeWriteMemory\(doc\["memory"\]\.to<JsonObject>\(\), runtimeConfig\)/);
console.log('runtime-table: source pins ok');
