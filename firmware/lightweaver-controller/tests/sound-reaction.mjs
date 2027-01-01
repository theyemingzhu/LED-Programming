// Sound reactions (capability soundReactions): the shipped header runs on a
// host and is compared with an independent JS statement of the contract
// (Studio's side of it). Also pins the parse, storage and render wiring by
// source, since main.cpp and the patterns need the ESP32 toolchain.
//
// Extend by adding {bytes, levels, slowLevels?, presence} cases to CASES, or
// drop Studio's golden file at tests/fixtures/sound-reaction-golden.json with
// the same shape plus the expected {bright, hue, sat}; it is picked up if
// present.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const root = resolve(here, '..');
const read = (name) => readFileSync(resolve(root, name), 'utf8');

export const RECIPES = {
  pulse: [140, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0],
  swell: [166, 1, 84, 84, 84, 0, 0, 0, 0, 0, 0],
  bloom: [255, 1, 0, 0, 0, 0, 255, 0, 0, 0, 0],
  sparkle: [255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255],
  full: [153, 0, 255, 0, 0, 0, 171, 0, 0, 0, 171],
};

// The contract, in JS. Independent of the C++ on purpose.
export function referenceEffect(bytes, quick, slow, presence) {
  if (!(presence > 0)) return { bright: 255, hue: 0, sat: 1 };
  presence = Math.min(1, presence);
  const L = bytes[1] ? slow : quick;
  let g = 0, c = 0, w = 0;
  for (let i = 0; i < 3; i++) {
    g += (bytes[2 + i] / 255) * L[i];
    c += (bytes[5 + i] / 255) * L[i];
    w += (bytes[8 + i] / 255) * L[i];
  }
  g = Math.min(1, g); c = Math.min(1, c); w = Math.min(1, w);
  const hasGlow = bytes[2] > 0 || bytes[3] > 0 || bytes[4] > 0;
  let bright = 255;
  if (hasGlow) {
    const q = bytes[0] / 255;
    let B = q + (1 - q) * g;
    B = 1 + (B - 1) * presence;
    bright = Math.round(B * 255);
  }
  return { bright, hue: Math.round(42 * c * presence), sat: 1 - 0.6 * w * presence };
}

// The card holds twelve numbers; a reaction without movement leaves the last at 0.
const wide = bytes => (bytes.length === 11 ? [...bytes, 0] : bytes);

const LEVELS = [
  { name: 'loud bass', levels: [1, 0.2, 0.1], presence: 1 },
  { name: 'mixed', levels: [0.5, 0.6, 0.7], presence: 1 },
  { name: 'half presence', levels: [0.8, 0.8, 0.8], presence: 0.5 },
  { name: 'all full', levels: [1, 1, 1], presence: 1 },
  { name: 'presence zero', levels: [1, 1, 1], presence: 0 },
];

export const CASES = [];
for (const [recipe, bytes] of Object.entries(RECIPES)) {
  for (const l of LEVELS) {
    // slow lags: a fixed, different slow level so quick vs slow recipes differ.
    CASES.push({ name: `${recipe} ${l.name}`, bytes, levels: l.levels,
      slowLevels: l.levels.map((v) => v * 0.5), presence: l.presence });
  }
}
CASES.push({ name: 'empty recipe', bytes: new Array(11).fill(0), levels: [1, 1, 1], slowLevels: [1, 1, 1], presence: 1 });
CASES.push({ name: 'quiet only (no glow) leaves brightness alone', bytes: [10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  levels: [0, 0, 0], slowLevels: [0, 0, 0], presence: 1 });
if (existsSync(resolve(here, 'fixtures/sound-reaction-golden.json'))) {
  for (const g of JSON.parse(readFileSync(resolve(here, 'fixtures/sound-reaction-golden.json'), 'utf8')).cases ?? []) {
    CASES.push({ name: `golden ${g.name}`, bytes: g.bytes, levels: g.levels, slowLevels: g.slowLevels ?? g.levels,
      presence: g.presence, expect: g.expect });
  }
}

const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-sound-reaction-'));
let binary;
try {
  binary = resolve(temp, 'sound-reaction');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', resolve(root, 'src'),
    resolve(root, 'src/LightweaverShapePatterns.cpp'), resolve(here, 'sound-reaction.cpp'), '-o', binary],
  { stdio: 'inherit' });
  const run = (lines) => execFileSync(binary, { input: `${lines.join('\n')}\n` }).toString().trim().split('\n');
  let checked = 0;

  // --- effects at fixed levels ---------------------------------------------
  const out = run(CASES.map((c) => `E ${wide(c.bytes).join(' ')} ${c.levels.join(' ')} ${c.slowLevels.join(' ')} ${c.presence}`));
  CASES.forEach((c, i) => {
    const [bright, hue, sat] = out[i].split(' ').map(Number);
    const want = c.expect ?? referenceEffect(c.bytes, c.levels, c.slowLevels, c.presence);
    assert.ok(Math.abs(bright - want.bright) <= 1, `${c.name}: brightness ${bright} vs ${want.bright}`);
    assert.ok(Math.abs(hue - want.hue) <= 1, `${c.name}: hue ${hue} vs ${want.hue}`);
    assert.ok(Math.abs(sat - want.sat) <= 1 / 255 + 1e-6, `${c.name}: saturation ${sat} vs ${want.sat}`);
    if (c.presence === 0) assert.deepEqual([bright, hue, sat], [255, 0, 1], `${c.name}: presence 0 is an exact no-op`);
    checked++;
  });

  // Spot values worked by hand from the contract.
  const spot = (bytes, q, s, p) => run([`E ${wide(bytes).join(' ')} ${q.join(' ')} ${s.join(' ')} ${p}`])[0].split(' ').map(Number);
  // pulse at full bass: quiet 140/255, glow 1 -> B = 1 -> 255, no hue, no white.
  assert.deepEqual(spot(RECIPES.pulse, [1, 0, 0], [0, 0, 0], 1), [255, 0, 1]);
  // pulse with no bass: B = 140/255 -> 140.
  assert.deepEqual(spot(RECIPES.pulse, [0, 0, 0], [0, 0, 0], 1), [140, 0, 1]);
  // bloom at mid 1 (slow): hue 42, brightness untouched (no glow).
  assert.deepEqual(spot(RECIPES.bloom, [0, 0, 0], [0, 1, 0], 1), [255, 42, 1]);
  // sparkle at hi 1: saturation 0.4.
  assert.deepEqual(spot(RECIPES.sparkle, [0, 0, 1], [0, 0, 0], 1), [255, 0, 0.4]);
  checked += 4;

  // --- follower and presence, a fixed tick sequence ------------------------
  const ticks = [];
  ticks.push('Z');
  // 100 ms steps: loud bass for 1 s, alive; then silence, not alive, for 3 s.
  for (let step = 0; step <= 10; step++) ticks.push(`T ${step * 100} 1 0 0 1`);
  for (let step = 11; step <= 40; step++) ticks.push(`T ${step * 100} 0 0 0 0`);
  const tickOut = run(ticks).slice(1).map((l) => l.split(' ').map(Number));
  // Reference follower.
  let slow = 0, presence = 0, last = null;
  tickOut.forEach((got, i) => {
    const now = i * 100;
    const dt = last === null ? 0 : Math.min(250, now - last);
    last = now;
    const quick = i <= 10 ? 1 : 0;
    const alive = i <= 10;
    const tau = quick > slow ? 400 : 2000;
    slow += (quick - slow) * (1 - Math.exp(-dt / tau));
    presence = Math.max(0, Math.min(1, presence + (alive ? dt : -dt) / 1500));
    assert.ok(Math.abs(got[0] - slow) < 1e-4, `slow at ${now} ms: ${got[0]} vs ${slow}`);
    assert.ok(Math.abs(got[3] - presence) < 1e-4, `presence at ${now} ms: ${got[3]} vs ${presence}`);
    checked++;
  });
  assert.equal(tickOut[0][3], 0, 'first tick has dt 0: presence stays 0');
  assert.ok(tickOut[10][3] > 0.6 && tickOut[10][3] < 0.7, 'one second alive is two thirds present');
  assert.equal(tickOut[tickOut.length - 1][3], 0, 'presence returns to exactly 0 after sound stops');
  // dt is capped at 250 ms: a 10 s gap moves presence by at most 250/1500.
  const gap = run(['Z', 'T 0 0 0 0 1', 'T 10000 0 0 0 1']);
  assert.ok(Math.abs(Number(gap[2].split(' ')[3]) - 250 / 1500) < 1e-4, 'dt cap');
  checked++;

  // --- recipe parse ---------------------------------------------------------
  const parse = (...values) => run([`R ${values.join(' ')}`])[0];
  assert.equal(parse(...RECIPES.full), `ok ${wide(RECIPES.full).join(' ')}`);
  const bad = 'bad 0 0 0 0 0 0 0 0 0 0 0 0';
  assert.equal(parse(...RECIPES.full.slice(0, 10)), bad, 'ten numbers');
  assert.equal(parse(...RECIPES.full, 6), `ok ${[...RECIPES.full, 6].join(' ')}`, 'twelve: a movement');
  assert.equal(parse(...RECIPES.full, 7), bad, 'a movement this card does not have');
  assert.equal(parse(...RECIPES.full, 0, 0), bad, 'thirteen numbers');
  assert.deepEqual(spot([...RECIPES.pulse, 1], [1, 1, 1], [1, 1, 1], 1), [255, 0, 1], 'a movement leaves the whole-zone pass alone');
  assert.equal(parse(), bad, 'empty');
  assert.equal(parse(...RECIPES.full.map((v, i) => (i === 3 ? 256 : v))), bad, '256');
  assert.equal(parse(...RECIPES.full.map((v, i) => (i === 3 ? -1 : v))), bad, 'negative');
  assert.equal(parse(...RECIPES.full.map((v, i) => (i === 3 ? 1.5 : v))), bad, 'fraction');
  assert.equal(parse(...RECIPES.full.map((v, i) => (i === 3 ? 'nan' : v))), bad, 'not a number');
  assert.equal(parse(...RECIPES.full.map((v, i) => (i === 1 ? 2 : v))), bad, 'slow must be 0 or 1');
  checked += 10;

  // Every shipped recipe parses to exactly its own bytes, which is what the
  // readout (/api/zones `reactions`) writes back out: save then read round-trips.
  for (const bytes of Object.values(RECIPES)) assert.equal(parse(...bytes), `ok ${wide(bytes).join(' ')}`);
  checked += Object.keys(RECIPES).length;

  // --- zone index -----------------------------------------------------------
  const index = (v, n) => Number(run([`I ${v} ${n}`])[0]);
  assert.equal(index(1, 3), 1);
  assert.equal(index(3, 3), 3);
  assert.equal(index(4, 3), 0, 'out of range is none');
  assert.equal(index(0, 3), 0);
  assert.equal(index(-1, 3), 0);
  assert.equal(index(1.5, 3), 0);
  assert.equal(index('nan', 3), 0);
  assert.equal(index(1, 0), 0, 'no table, no reaction');
  assert.equal(index(9, 9), 0, 'never past the table cap of 8');
  checked += 9;
  console.log(`sound-reaction host cases: ${checked} passed`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

// --- wiring pinned by source (main.cpp and the patterns need the ESP32 toolchain) ---
const code = (source) => source.replace(/\/\/[^\n]*/g, '');
const main = code(read('src/main.cpp'));
const storage = code(read('src/LightweaverStorage.cpp'));
const patterns = code(read('src/LightweaverPatterns.cpp'));
const types = read('src/LightweaverTypes.h');

assert.equal((main.match(/soundLevels\(\)\.tick\(/g) ?? []).length, 1, 'SoundLevels still ticks once per frame');
assert.equal((main.match(/soundReaction\(\)\.tick\(/g) ?? []).length, 1, 'the reaction ticks once per frame');
assert.equal((main.match(/soundMotion\(\)\.tick\(/g) ?? []).length, 1, 'the movement ticks once per frame');
assert.match(main, /if \(!renderZone\(runtimeConfig\.zones\[i\], i, now, speedScale\)\) continue;\s*applyZoneSoundMotion\(runtimeConfig\.zones\[i\], i\);/,
  'movement goes over the finished zone, before mirrors copy it');
assert.match(main, /soundLevels\(\)\.tick\(now\);\s*\{[^}]*?soundReaction\(\)\.tick\(now, sound\.current\(\), sound\.studioFresh\(now\) \|\| sound\.micFresh\(now\)\)/,
  'the reaction follows the single SoundLevels tick');
assert.match(main, /mods\.reactBrightScale = reaction\.brightScale;[\s\S]*?mods\.reactHueShift[\s\S]*?mods\.reactSatScale/);
const reactAt = main.indexOf('mods.reactBrightScale');
const clockAt = main.indexOf('mods.patternClockMs = advanceZoneAnimationClock');
assert.ok(clockAt > 0 && reactAt > clockAt, 'the clock is advanced first and the reaction never feeds it');
assert.doesNotMatch(main.slice(reactAt - 120, reactAt + 160), /speed/, 'a reaction does not touch speed');
assert.match(main, /doc\["capabilities"\]\["soundReactions"\] = lightweaver::LW_SOUND_REACTIONS_VERSION;/);
assert.match(storage, /doc\["capabilities"\]\["soundReactions"\] = lightweaver::LW_SOUND_REACTIONS_VERSION;/);
assert.match(storage, /doc\["soundReactionPresence"\]/);
assert.match(storage, /doc\["reactions"\]\.as<JsonArray>\(\)/);
assert.match(storage, /zoneJson\["react"\], config\.reactionCount/g);
assert.equal((storage.match(/zoneJson\["react"\]/g) ?? []).length, 2, 'base zones and per-look zones both parse react');
assert.ok(storage.indexOf('parseSoundReactions(doc, config);') < storage.lastIndexOf('JsonArray looks = doc["looks"].as<JsonArray>();\n  if (looks.isNull()) looks = doc["patterns"]'),
  'the table is parsed before the zones that index it');
assert.match(patterns, /nscale8\(breatheScale\);\s*if \(reactScale < 255\) leds\[i\]\.nscale8\(reactScale\)/, 'brightness scale follows Breathe');
assert.doesNotMatch(patterns.slice(patterns.indexOf('void applyGlobalColorModifiers'), patterns.indexOf('static inline uint8_t hash8')),
  /mods\.react\w*\s*=[^=]/, 'the post-pass only reads the reaction fields');
// The pinned structs gained no field: reactions live in side arrays.
const lookZone = types.slice(types.indexOf('struct LookZoneConfig'), types.indexOf('struct LookConfig'));
const zone = types.slice(types.indexOf('struct ZoneConfig'), types.indexOf('struct ZoneSetZone'));
assert.doesNotMatch(lookZone, /react/i, 'LookZoneConfig is unchanged');
assert.doesNotMatch(zone, /react/i, 'ZoneConfig is unchanged');

// --- readouts: what a save wrote is what the card reports ---
// /api/zones (runtimeZonesJson) and /api/patterns write `reactions` and `react`
// only when set, so a project without reactions reads back byte-identical.
// (LightweaverStorage.cpp and main.cpp need the ESP32 toolchain, so these are
// source pins, not a host parse of the config.)
const zonesJson = main.slice(main.indexOf('String runtimeZonesJson()'));
assert.match(zonesJson, /if \(runtimeConfig\.reactionCount > 0\) \{[\s\S]*?doc\["reactions"\]\.to<JsonArray>\(\)[\s\S]*?bytes = lightweaver::soundReactionBytes\(runtimeConfig\.reactions\[r\]\);[\s\S]*?recipe\.add\(runtimeConfig\.reactions\[r\]\[b\]\)/,
  'root table only when it has entries');
assert.match(zonesJson, /if \(activeZoneSet == 0 && runtimeConfig\.zoneReact\[i\] != 0\) obj\["react"\] = runtimeConfig\.zoneReact\[i\];/,
  'zone react only when set, and only for the project zones');
assert.ok(zonesJson.indexOf('obj["react"]') > zonesJson.indexOf('obj["blackout"]') && zonesJson.indexOf('obj["react"]') < zonesJson.indexOf('obj["ranges"]'),
  'react sits after the appearance keys, before ranges');
const web = code(read('src/LightweaverWeb.cpp'));
assert.match(web, /if \(cfg\.looks\[i\]\.zoneReact\[zoneIndex\] != 0\) z\["react"\] = cfg\.looks\[i\]\.zoneReact\[zoneIndex\];/,
  'a look zone reports its own react when set');
assert.equal((zonesJson.match(/\["react"\]/g) ?? []).length, 1);

// --- look swaps never leave a stale reaction index ---
// Check each function separately so one rollback cannot satisfy both tests.
function runtimeBody(signature) {
  const start = main.indexOf(signature);
  const end = main.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, `missing runtime definition for ${signature}`);
  return main.slice(start, end);
}
const apply = runtimeBody('void applyLookToRuntimeZones(const LookConfig& look) {');
assert.match(apply, /swapRuntimeZoneSet\(look\);\s*resolveActiveZoneMirrors\(runtimeConfig, &look\);\s*resolveActiveZoneReactions\(runtimeConfig, &look\);/,
  'resolve follows the swap on every look start');
const load = runtimeBody('void applyRuntimeConfig(const RuntimeConfig& config) {');
assert.match(load, /activeZoneSet = 0;\s*savedBaseZonesValid = false;\s*resolveActiveZoneMirrors\(config, nullptr\);\s*resolveActiveZoneReactions\(config, nullptr\);/,
  'config load resolves the base zones');
const clocked = runtimeBody('bool runtimePlayLookWithClock(const String& id, uint32_t clockMs, uint32_t& appliedAt) {');
const live = runtimeBody('bool runtimeActivateLiveLook(RuntimeConfig& next) {');
assert.match(clocked, /if \(!applied\) \{[^{}]*currentLookIndex = previousIndex;/, 'failed clocked playback restores the previous look');
assert.match(live, /activePatternId != startupLookId\) \{\s*exchangeLiveLook\(next\);\s*currentLookIndex = previousIndex;/,
  'failed live activation restores the previous look table and index');
for (const [path, body] of [['clocked playback', clocked], ['live activation', live]]) {
  assert.match(body, /currentLookIndex = previousIndex;[^{}]*lookTuningSession = previousSession;\s*resolveActiveZoneMirrors\(runtimeConfig, &looks\[currentLookIndex\]\);\s*resolveActiveZoneReactions\(runtimeConfig, &looks\[currentLookIndex\]\);\s*return false;/,
    `${path} rollback resolves mirrors and reactions together for the restored look`);
}
assert.equal((main.match(/resolveActiveZoneReactions\(/g) ?? []).length, 6, 'declaration, definition, config load, look start and two rollbacks');
assert.equal((main.match(/resolveActiveZoneMirrors\(/g) ?? []).length, (main.match(/resolveActiveZoneReactions\(/g) ?? []).length,
  'every mirror resolve has a reaction resolve beside it');
const resolveFn = main.slice(main.indexOf('static void resolveActiveZoneReactions(const RuntimeConfig& config, const LookConfig* look) {'));
assert.match(resolveFn, /live = zoneIndex < config\.zoneCount && activeZoneSet == 0;[\s\S]*?live \? config\.zoneReact\[zoneIndex\] : 0/,
  'a zone set playing has no reactions of its own, base zones get theirs back on return');
// Live per-zone controls (applyToZones) change appearance only, never the
// zone order or count, so the positional index stays valid and they need no
// resolve; they must not write the reaction state either.
const applyZones = main.slice(main.indexOf('uint8_t applyToZones('), main.indexOf('bool runtimeControlTargetExists'));
assert.doesNotMatch(applyZones, /React/, 'applyToZones leaves reactions alone');
// Recovery shows a plain pattern with no reaction on it.
const recovery = main.slice(main.indexOf('selectLookTuning("");\n  \n  for (uint8_t i = 0; i < LW_MAX_ZONES; i++) activeZoneReact'));
assert.match(recovery, /activeZoneReact\[i\] = 0;/);
console.log('sound-reaction wiring pins passed');

// The reactions that move across the piece run with this test.
await import('./sound-motion.mjs');
