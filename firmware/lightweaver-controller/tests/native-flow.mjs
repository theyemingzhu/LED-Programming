// Flows and project recipes on the card (docs/native-flow-and-recipes.md).
// The pure functions run as a host binary; the wiring into storage, the
// renderer and the capability payloads is pinned by reading the source, the
// same way zone-symmetry.mjs does.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-native-flow-'));
try {
  const binary = resolve(temp, 'native-flow');
  execFileSync('c++', [
    '-std=c++17', '-Wall', '-Wextra', '-Werror',
    '-I', resolve(root, 'src'),
    resolve(import.meta.dirname, 'native-flow.cpp'),
    '-o', binary,
  ], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const read = (file) => readFileSync(resolve(root, file), 'utf8');
const slice = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${start} .. ${end} must be present`);
  return source.slice(from, to);
};
const types = read('src/LightweaverTypes.h');
const storage = read('src/LightweaverStorage.cpp');
const main = read('src/main.cpp');
const flowHeader = read('src/LightweaverFlow.h');
const symmetry = read('src/LightweaverZoneSymmetry.h');

// Zone bytes: the flow byte sits in existing padding, and the size pins stay.
assert.match(slice(types, 'struct ZoneConfig {', '};'), /uint8_t symmetryFlags = 0;[\s\S]*uint8_t flow = LW_ZONE_NO_FLOW;\s*String patternId/,
  'ZoneConfig.flow must sit right after symmetryFlags, before the String that follows the padding');
assert.match(slice(types, 'struct ZoneSetZone {', '};'), /uint8_t symmetryFlags = 0;\s*uint8_t flow = LW_ZONE_NO_FLOW;/);
assert.match(main, /static_assert\(sizeof\(ZoneConfig\) == 96 \+ 6 \* sizeof\(PixelRange\)/);
assert.match(main, /static_assert\(sizeof\(ZoneSetZone\) == sizeof\(String\) \+ 52/);
assert.doesNotMatch(slice(types, 'struct LookZoneConfig {', '};'), /flow/, 'looks never carry a flow');
assert.match(types, /FlowConfig flows\[LW_MAX_FLOWS\];[\s\S]*uint8_t flowCount = 0;[\s\S]*uint8_t flowPool\[LW_MAX_FLOW_POINTS\]/);
assert.match(flowHeader, /constexpr uint8_t LW_MAX_FLOWS = 16;/);
assert.match(flowHeader, /constexpr uint16_t LW_MAX_FLOW_POINTS = 4096;/);
assert.match(flowHeader, /constexpr uint8_t LW_ZONE_NO_FLOW = 0xFF;/);
assert.match(flowHeader, /struct FlowConfig \{\s*uint16_t samples = 0;[\s\S]*uint16_t count = 0;[\s\S]*uint16_t poolStart = 0;/);

// Recipes are stored compactly: no NativeRecipe array inside RuntimeConfig.
const runtimeConfigBody = slice(types, 'struct RuntimeConfig {', '\n};');
assert.doesNotMatch(runtimeConfigBody, /NativeRecipe\s+\w+\[/, 'RuntimeConfig must not hold an array of NativeRecipe');
assert.match(runtimeConfigBody, /String projectRecipesJson;/);
assert.match(runtimeConfigBody, /String projectRecipeIds;/);
assert.match(storage, /bool lwProjectRecipeDeclared\(const RuntimeConfig& config, const String& id\)/);

// Parse: flows before zone sets and zones; zone.flow read for both.
const applyJson = slice(storage, 'void applyJsonToConfig(', '\nbool loadJsonString(');
assert.ok(applyJson.indexOf('parseFlows(doc, config, nullptr);') > 0 &&
  applyJson.indexOf('parseFlows(doc, config, nullptr);') < applyJson.indexOf('parseZoneSets(doc, config, totalPixels);'),
  'flows must be parsed before zone sets and zones name them');
assert.match(applyJson, /zone\.flow = lenientZoneFlow\(config, zoneJson\["flow"\]\);/);
assert.match(slice(storage, 'static void parseZoneSets(', '\n}\n'), /zone\.flow = lenientZoneFlow\(config, zoneValue\["flow"\]\);/);
assert.match(applyJson, /parseProjectRecipes\(doc, config\);/);

// Strict validation runs on the parsed config and names every refusal.
const strict = slice(storage, 'bool validateRuntimeConfigJsonStrict(', '\nbool mountRuntimeSd(');
assert.match(strict, /validateFlowsStrict\(doc, parsed, totalPixels, message\)/);
assert.match(strict, /validateProjectRecipesStrict\(doc, parsed, totalPixels, message\)/);
const flowStrict = slice(storage, 'static bool validateFlowsStrict(', 'static bool validateProjectRecipesStrict(');
assert.match(flowStrict, /parseFlows\(doc, parsed, &message\)/);
assert.match(flowStrict, /LwFlowError::SourceOnly/);
assert.match(flowStrict, /LwFlowError::Kaleidoscope/);
assert.match(flowStrict, /doc\["zoneSets"\]/, 'set zones are validated too');
for (const text of ['index', 'samples', 'sample past', 'map length', 'kaleidoscope', 'source-only', '4096']) {
  assert.match(flowHeader, new RegExp(text, 'i'), `error text covers ${text}`);
}
const recipeStrict = slice(storage, 'static bool validateProjectRecipesStrict(', 'static bool validateShapeMapStrict(');
assert.match(recipeStrict, /must be a layered recipe/);
assert.match(recipeStrict, /lwRecipeRegistryFits\(lookSlots, recipeCount, lightweaver::nativeRecipeCapacity\(\)\)/);
assert.match(recipeStrict, /isBuiltInPatternId\(id\)/);

// Registration: project recipes go into the same registry as look recipes.
const sync = slice(storage, 'void synchronizeNativeRecipes(', '\n}\n');
assert.match(sync, /registerNativeRecipe\(id, \*recipe\)/);
assert.match(sync, /projectRecipesJson/);
assert.match(flowHeader, /LW_FLOW_RECIPE_REGISTRY_SLOTS = 80/);
assert.match(main, /LW_RECIPE_REGISTRY_SIZE == LW_FLOW_RECIPE_REGISTRY_SLOTS/);
// A declared recipe id is renderable before the registry is synced.
assert.match(slice(main, 'bool isLoadedLookRenderable(const LookConfig& look, bool zoneTargeted) {', '\n}'),
  /lwProjectRecipeDeclared\(runtimeConfig, look\.zones\[i\]\.patternId\)/);
// Recipes are not looks: nothing in the pattern listing reads them.
assert.doesNotMatch(read('src/LightweaverWeb.cpp'), /projectRecipe/);

// Zone-set swap carries the flow byte, base restore keeps it (whole-struct copy).
assert.match(symmetry, /zone\.flow = set\[i\]\.flow;/);
assert.match(symmetry, /zone\.flow = LW_ZONE_NO_FLOW;/);
assert.match(slice(main, 'static void swapRuntimeZoneSet(const LookConfig& look) {', '\n}\n'), /savedBaseZones\[i\] = runtimeConfig\.zones\[i\];/);

// Rendering: native-arm gate first, flow before continuous/kaleidoscope paths,
// one shared dispatch, mirrors still copy afterwards.
const renderZone = slice(main, 'bool renderZone(const ZoneConfig& zone', '\nLookTuningSpeedRange lookTuningSpeedRange()');
assert.ok(renderZone.indexOf('nativeArmZoneVisible') < renderZone.indexOf('lwFlowUsable('), 'native-arm gate stays first');
assert.ok(renderZone.indexOf('lwFlowUsable(') < renderZone.indexOf('LW_ZONE_FLAG_CONTINUOUS'));
assert.match(main, /static CRGB flowScratch\[LW_FLOW_MAX_SAMPLES\];/);
const flowZone = slice(main, 'static bool renderFlowZone(', 'bool renderZone(const ZoneConfig& zone');
assert.match(flowZone, /context\.logicalStart = 0;[\s\S]*context\.logicalCount = flow\.samples;/);
assert.match(flowZone, /renderPatternInto\(zone, look, mods, flowScratch, flow\.samples, firstStart, now, &context\)/);
assert.match(flowZone, /lwFlowSample\(zone\.ranges/);
assert.match(flowZone, /zone\.blackout/);
assert.match(main, /renderPatternInto\(zone, look, mods, zoneLeds, count, start, now, context\)/,
  'renderZoneSlice shares the dispatch');
const renderCurrent = slice(main, 'bool renderCurrentLook(bool force) {', '// A mirroring zone draws no pattern');
assert.ok(renderCurrent.indexOf('renderZone(runtimeConfig.zones[i], i, now, speedScale)') <
  renderCurrent.indexOf('renderMirrorZone('), 'flow zones draw before mirrors copy');

// Readback and capabilities, on both identity payloads.
assert.match(slice(main, 'String runtimeZonesJson() {', '\n}'), /if \(z\.flow != LW_ZONE_NO_FLOW\) obj\["flow"\] = z\.flow;/);
const firmwareInfo = main.match(/String runtimeFirmwareInfo\(\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
const runtimeStatus = storage.match(/String runtimeStatusJson\([^)]*\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
for (const [source, name] of [[firmwareInfo, '/api/firmware-info'], [runtimeStatus, '/api/status']]) {
  assert.match(source, /doc\["capabilities"\]\["layerFlow"\] = LW_LAYER_FLOW_VERSION;/, `${name} reports layerFlow`);
  assert.match(source, /doc\["capabilities"\]\["layerRecipes"\] = LW_LAYER_RECIPES_VERSION;/, `${name} reports layerRecipes`);
}
console.log('native-flow source contract ok');
