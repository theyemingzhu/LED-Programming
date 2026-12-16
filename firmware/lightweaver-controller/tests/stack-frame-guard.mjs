// Stack-frame guard for the card's large tables (firmware 1.5.0).
//
// The Arduino loop task has an 8 KB stack (platformio.ini does not set
// ARDUINO_LOOP_STACK_SIZE, and raising it is not the fix). Raising the limits to
// 64 looks / 32 zones / 12 ranges / 8 zone sets / 32 playlist entries made three
// frames on the save and boot path grow past what they can hold together, and
// they nest (save -> validateRuntimeConfigJsonStrict -> loadJsonString ->
// applyJsonToConfig -> decodePlaylistRecord): validateRuntimeConfigJsonStrict
// 2816 -> 3872 bytes, applyJsonToConfig 1056 -> 1792, decodePlaylistRecord
// 784 -> 1456. The card boot-looped with "stack overflow in task loopTask".
//
// This test pins the rule so it cannot regress silently: no function in src/
// declares a local array sized by a card limit, or a local object of a type
// that contains those arrays. Such tables go through LwScratch / LwArrayBlock /
// lwNewLarge (LightweaverTable.h): PSRAM first, internal heap as the fallback,
// and a clean refusal when neither has room.
//
// Reasoning aid, not run here (the card cannot be compiled on a host): build
// with `-fstack-usage` (build_flags in a scratch env) and read the .su files.
// Every function that touches these tables should report well under 1 KB of
// its own frame; `grep -E "validateRuntimeConfigJsonStrict|applyJsonToConfig|
// decodePlaylistRecord" .pio/build/*/src/*.su` is the quick check after a
// limit change. A line may opt out with a trailing `// stack-ok: <reason>`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const srcDir = resolve(root, 'src');
const read = (file) => readFileSync(resolve(root, file), 'utf8');

// Constants that size a table.
const LIMITS = [
  'LW_MAX_ZONES', 'LW_MAX_LOOKS', 'LW_MAX_RANGES_PER_ZONE', 'LW_MAX_ZONE_SETS',
  'LW_MAX_PLAYLIST_ENTRIES', 'LW_PLAYLIST_RECORD_MAX_ENTRIES', 'LW_LIVE_LOOK_MAX_ZONES',
  'LW_MAX_KALEIDOSCOPE_OFFSETS', 'LW_MAX_KALEIDOSCOPE_MAPPINGS', 'LW_MAX_PROJECT_RECIPES',
  'LW_MAX_FLOWS', 'LW_MAX_FLOW_POINTS', 'LW_ZONE_SET_MAX_RANGE_PAIRS',
];
// Types that hold one of those arrays (so one local of the type IS the array).
const HEAVY_TYPES = [
  'RuntimeConfig', 'LookConfig', 'ZoneSetConfig', 'ZoneSetZone', 'PlaylistConfig',
  'PlaylistRecord', 'LiveLookRecord', 'KaleidoscopeMappingConfig', 'NativeRecipe',
  'TimelineConfig', 'LwTimelinePlayer',
];
// Element types of one byte: a flag or index per zone (32 bytes at most).
const BYTE_TYPES = new Set(['uint8_t', 'int8_t', 'bool', 'char']);

const limitPattern = LIMITS.join('|');
const arrayDecl = new RegExp(
  `^\\s+(?:static\\s+)?(?:const\\s+)?([\\w:]+(?:<[^;>]*>)?)\\s+\\w+\\s*\\[\\s*(?:2\\s*\\*\\s*)?(${limitPattern})\\s*\\]`);
const heavyLocal = new RegExp(
  `^\\s+(?:const\\s+)?(?:\\w+::)*(${HEAVY_TYPES.join('|')})\\s+\\w+\\s*(?:;|=|\\{|\\()`);
const heavyTemporary = new RegExp(
  `=\\s*(?:\\w+::)*(${HEAVY_TYPES.join('|')})\\s*(?:\\{\\s*\\}|\\(\\s*\\))\\s*;`);

const offences = [];
const files = readdirSync(srcDir).filter((name) => /\.(cpp|h)$/.test(name));
for (const name of files) {
  const lines = readFileSync(resolve(srcDir, name), 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (/^\s*\/\//.test(line) || /stack-ok/.test(line)) return;
    const where = `${name}:${index + 1}: ${line.trim()}`;
    const array = arrayDecl.exec(line);
    // Indented = inside a function or a struct body. Struct members of these
    // types are the tables themselves (LightweaverTypes.h), so only flag
    // lines that sit inside a function body: those are indented by two or
    // more spaces AND are not struct members. Types headers are exempt below.
    if (array && name.endsWith('.cpp') && !BYTE_TYPES.has(array[1])) offences.push(`limit-sized local array: ${where}`);
    if (name !== 'LightweaverTypes.h' && name !== 'LightweaverZoneSymmetry.h' &&
        name !== 'LightweaverStorage.h') {
      if (heavyLocal.test(line) && !/LwScratch|unique_ptr|lwNewLarge|\*\s*\w+\s*=/.test(line)) {
        offences.push(`heavy local object: ${where}`);
      }
      if (heavyTemporary.test(line)) offences.push(`heavy temporary on the stack: ${where}`);
    }
  });
}
// LightweaverStorage.h holds the Arduino-free codecs: its structs are the
// record types themselves, so check the two functions that take them.
const storageHeader = read('src/LightweaverStorage.h');
const decodeFn = storageHeader.match(/inline bool decodePlaylistRecord\([\s\S]*?\n\}\n/)[0];
assert.equal(/PlaylistRecord\s*\(\s*\)/.test(decodeFn), false,
  'decodePlaylistRecord must reset the caller record in place (clear()), not build a temporary');
assert.match(decodeFn, /outRecord\.clear\(\)/);
const clientFn = storageHeader.match(/inline bool decodeClientPlaylist\([\s\S]*?\n\}\n/)[0];
assert.equal(/\n\s*PlaylistRecord\s+\w+\s*;/.test(clientFn), false,
  'decodeClientPlaylist must hold its candidate record off the stack');
assert.match(clientFn, /LwScratch<PlaylistRecord>/);
assert.match(clientFn, /if \(!holder\) return false;/);

assert.deepEqual(offences, [], `stack-heavy locals found (move them to LwScratch):\n${offences.join('\n')}`);

// The functions that blew the stack hold their tables through LwScratch and
// refuse with an existing sentence when the allocation fails.
const storage = read('src/LightweaverStorage.cpp');
const body = (start, end) => {
  const from = storage.indexOf(start);
  assert.ok(from >= 0, `${start} not found`);
  const to = storage.indexOf(end, from + start.length);
  assert.ok(to > from, `${end} not found after ${start}`);
  return storage.slice(from, to);
};

const strict = body('bool validateRuntimeConfigJsonStrict(', '\nbool mountRuntimeSd(');
assert.match(strict, /LwScratch<LwArrayBlock<String, LW_MAX_LOOKS>> lookIdsHolder;/);
assert.match(strict, /LwScratch<LwArrayBlock<String, LW_MAX_ZONES>> zoneIdsHolder;/);
assert.match(strict, /LwScratch<lightweaver::NativeRecipe> recipeScratch;/);
assert.match(strict, /if \(!lookIdsHolder \|\| !zoneIdsHolder \|\| !recipeScratch\) \{\s*message = LW_MESSAGE_NO_PROJECT_TABLE;\s*return false;/);

const apply = body('void applyJsonToConfig(', '\nbool loadJsonString(');
assert.match(apply, /PlaylistRecord& playlistRecord\) \{/);
assert.equal(/PlaylistRecord\s+playlistRecord\s*;/.test(apply), false);

const load = body('bool loadJsonString(', '\nbool supportedOutputPin(');
assert.match(load, /LwScratch<PlaylistRecord> playlistScratch;\s*if \(!playlistScratch\) \{\s*message = LW_MESSAGE_NO_PROJECT_TABLE;\s*return false;/);
assert.match(load, /applyJsonToConfig\(doc, config, source, \*playlistScratch\);/);

const resetFn = body('void resetConfig(', '\n}\n');
assert.equal(/config\.playlist\s*=\s*PlaylistConfig/.test(resetFn), false,
  'resetConfig must reset the playlist in place');

// The scratch type itself: PSRAM, then internal heap, then empty (never a crash).
const table = read('src/LightweaverTable.h');
assert.match(table, /class LwScratch/);
assert.match(table, /explicit operator bool\(\) const \{ return object_ != nullptr; \}/);
assert.match(table, /lwNewLarge<T>\(\)/);

// The loop task stack is the platform default. Raising it would hide the
// growth rather than stop it; if this ever changes, the frame budget above
// still has to hold.
assert.equal(/ARDUINO_LOOP_STACK_SIZE/.test(read('platformio.ini')), false,
  'ARDUINO_LOOP_STACK_SIZE is not the fix; keep the frames small instead (see this test)');

console.log(`stack-frame-guard: ${files.length} files scanned, no limit-sized stack locals`);

// The loop task also gets a 16 KB stack (proven on the bench card 2026-12-15:
// loading needed 9,352 of the default 8,192 bytes before the tables moved),
// and status reports how much of it was never used.
assert.match(read('src/main.cpp'), /SET_LOOP_TASK_STACK_SIZE\(16 \* 1024\);/,
  'the loop task keeps its 16 KB stack');
assert.match(read('src/LightweaverStorage.cpp'), /memory\["loopStackMinFree"\] = uxTaskGetStackHighWaterMark\(nullptr\);/,
  'status reports the loop stack high-water mark');
