// The HTTP, storage and draw boundaries around a live save, plus the native
// eligibility/commit code using the same ArduinoJson as the card.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = file => readFileSync(join(root, 'src', file), 'utf8').replaceAll('\r\n', '\n');
const web = read('LightweaverWeb.cpp');
const main = read('main.cpp');
const storage = read('LightweaverStorage.cpp');
const streams = read('LightweaverHttpFrameStream.cpp');
function body(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, signature);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, signature);
  return source.slice(start, end + 2);
}
for (const code of [storage, main]) {
  assert.ok(code.includes('doc["capabilities"]["liveLookSave"] = lightweaver::kLiveLookSaveVersion;'),
    'advertise the same explicit opt-in to both status and firmware-info readers');
}
const config = body(web, 'void handleConfigPost() {');
assert.match(config, /runtimeMutationAdmitted\(false\)[\s\S]*?const bool liveRequested = server\.hasHeader\("X-Lightweaver-Live-Look"\);\s*if \(liveRequested && handleLiveLookSave\(requestJson\)\) return;[\s\S]*?runtimeConfigJsonChangesWiring/);
assert.match(config, /if \(wiringChanged\)[\s\S]*?if \(liveRequested\) response\["liveLookSaved"\] = false;/);
assert.match(config, /runtimeArmConfigRestartFallback\(\);[\s\S]*?if \(liveRequested\) \{[\s\S]*?response\["requiresReboot"\] = true;\s*response\["liveLookSaved"\] = false;[\s\S]*?return;\s*\}/);
assert.ok(config.endsWith('  server.send(200, "application/json", String("{\\"ok\\":true,\\"message\\":\\"") + message + "\\",\\"requiresReboot\\":true}");\n}'),
  'legacy replies keep their original shape and never echo an opt-in');
assert.ok(web.includes('X-Lightweaver-Expected-Head,X-Lightweaver-Capability,X-Lightweaver-Live-Look,'));
const receipt = body(web, 'bool handleLiveLookSave(');
assert.doesNotMatch(receipt, /runtimeMarkRestartPending|runtimeArmConfigRestartFallback|runtimeCancelStream/);
assert.match(receipt, /Result::NormalInstall && liveLookAuthorized\(\)\) return false/);
assert.match(receipt, /if \(saved\) \{\s*response\["requiresReboot"\] = false;\s*response\["liveLookSaved"\] = true;/);
for (const field of ['cardId', 'bootId', 'stateRevision', 'projectId', 'projectRevision', 'projectFingerprint', 'patternId'])
  assert.ok(receipt.includes('response["' + field + '"]'), field);
const save = body(storage, 'lightweaver::LiveLookResult saveLiveLookJson(');
assert.match(save, /runtimeConfigFitsStorage[\s\S]*validateRuntimeConfigJsonStrict\(json, \*next, message, SOURCE_NVS, true\)[\s\S]*readCandidateState[\s\S]*sha256Hex\(previous\) != config.configDigest[\s\S]*sameLiveLookInstallation[\s\S]*commitLiveLook/);
assert.match(save, /writeSlotJson\(prefs, newSlot, json\)[\s\S]*readSlotJson\(prefs, newSlot\) == json[\s\S]*prefs.putUChar\(NVS_KG_SLOT_KEY, slot\)[\s\S]*readKnownGood\(prefs\) == \(forward \? json : previous\)[\s\S]*runtimeActivateLiveLook/);
assert.doesNotMatch(save, /removeCandidate|removeSlotJson|writeKnownGood|writeCandidate|prefs\.remove/);
assert.doesNotMatch(body(main, 'bool runtimeActivateLiveLook('), /fadeTo|clearPhysicalLeds|showLeds\(|ESP\.restart/);

const json = resolve(process.env.LW_ARDUINOJSON_SRC || join(root, '.pio/libdeps/esp32-s3-n16r8/ArduinoJson/src'));
assert.ok(existsSync(join(json, 'ArduinoJson.h')), 'run after the pinned firmware dependency install');
const dir = mkdtempSync(join(tmpdir(), 'lw-live-look-'));
try {
  const functions = [
    body(streams, 'bool lightweaverHttpFrameStreamMatches('),
    body(web, 'bool liveLookAuthorized() {'),
    body(read('LightweaverPatterns.cpp'), 'static bool isSupportedLegacyProceduralPattern('),
  ];
  writeFileSync(join(dir, 'live-look-authority.inc'), functions.join('\n'));
  writeFileSync(join(dir, 'live-look-activation.inc'), [
    body(main, 'uint16_t configTotalPixels(const RuntimeConfig& config) {'),
    body(main, 'uint8_t findStartupLook() {'),
    body(main, 'bool isLoadedLookRenderable(const LookConfig& look, bool zoneTargeted) {'),
    body(main, 'bool runtimeCanActivateLiveLook('),
    body(main, 'static void exchangeLiveLook('),
    body(main, 'bool runtimeActivateLiveLook('),
  ].join('\n'));
  writeFileSync(join(dir, 'Arduino.h'), `#pragma once
#include <cstdint>
#include <string>
using String = std::string;
template <typename T> constexpr T constrain(T v, T a, T b) { return v < a ? a : v > b ? b : v; }
`);
  const exe = join(dir, process.platform === 'win32' ? 'live-look-save.exe' : 'live-look-save');
  execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror',
    '-I' + json, '-I' + dir, '-I' + join(import.meta.dirname, 'host-stubs'),
    '-I' + join(root, 'src'), join(import.meta.dirname, 'live-look-save.cpp'),
    join(root, 'src/LightweaverOwnerCapability.cpp'), '-o', exe],
  { stdio: 'inherit' });
  execFileSync(exe, process.argv.slice(2), { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('live-look-save tests passed');
