// Choosing a look while Studio streams selects it but draws nothing: the strip
// keeps Studio's frame. Measured on a bench card with firmware 1.5.0, 18 of 20
// look taps put one frame of the card's own look on the strip mid-stream.
// Compiles the shipped functions from main.cpp against a small model of the
// canvas and counts what is sent to the strip.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

const main = readFileSync(resolve(import.meta.dirname, '../src/main.cpp'), 'utf8');
function shipped(signature) {
  const start = main.indexOf(`${signature} {`);
  const end = main.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, signature);
  return main.slice(start, end + 2);
}
const sequenceBranch = shipped('bool renderCurrentLook(bool force)');
const branchEnd = sequenceBranch.indexOf('static uint32_t nextProceduralAt');
assert.ok(branchEnd > 0, 'the recording branch comes first in renderCurrentLook');

const source = `
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <string>
using String = std::string;
enum CRGB { Black, StudioPixel, LookPixel, RecordingPixel };
enum { LW_MAX_ZONES = 4, ERROR_SEQUENCE = 1 };
struct { template <typename T> void print(T) {} template <typename T> void println(T) {}
         explicit operator bool() const { return false; } } Serial;
namespace lightweaver { void restartNativeRecipe(const char*, uint32_t) {} }
uint32_t millis() { return 5000; }
struct ZoneConfig { String id; };
struct ZoneSetConfig { ZoneConfig zones[LW_MAX_ZONES]; uint8_t zoneCount = 1; };
struct Mapping { String zoneId; };
struct LookConfig { String id, label, mode, preset; uint8_t zoneSet = 0; };
struct PreparedSequence { bool ready = true; };
struct { uint8_t zoneCount = 1; uint8_t zoneSetCount = 1; uint8_t kaleidoscopeMappingCount = 0;
  Mapping kaleidoscopeMappings[1]; ZoneConfig zones[LW_MAX_ZONES]; ZoneSetConfig zoneSets[1]; } runtimeConfig;
LookConfig looks[3];
uint8_t lookCount = 3, currentLookIndex = 0, activeZoneSet = 0, savedBaseZoneCount = 0;
bool savedBaseZonesValid = false, blackedOut = false, sequenceFrameOwed = false, studio = false;
ZoneConfig savedBaseZones[LW_MAX_ZONES];
int8_t kaleidoscopeMappingZoneIndex[1];
float fadeScale = 1.0f;
String activePatternId;
CRGB canvas[4]; CRGB* leds = canvas; uint16_t totalPixels = 4;
CRGB sent[4]; int cardFramesSent = 0;
bool frameSourceStudioStreaming() { return studio; }
void paint(CRGB value) { for (auto& pixel : canvas) pixel = value; }
void fill_solid(CRGB* at, uint16_t count, CRGB value) { for (uint16_t i = 0; i < count; i++) at[i] = value; }
uint8_t lwApplyZoneSet(ZoneConfig*, uint8_t, const ZoneConfig*, uint8_t count) { return count; }
void resetZoneAnimationClocks() {}
void resetZonePatternElapsed() {}
void selectLookTuning(const String&) {}
void closeSequence() {}
bool openSequence(const LookConfig&, PreparedSequence*) { return true; }
bool isPreparedSequenceReady(const PreparedSequence& prepared) { return prepared.ready; }
void fail(int, const char*) {}
void applySequenceFrameBufferToLeds() { paint(RecordingPixel); }
// No later frame is ever due here: a still recording, or one that has ended.
bool renderSequenceFrame(bool force = false) { if (force) applySequenceFrameBufferToLeds(); return force; }
void showLeds() { for (int i = 0; i < 4; i++) { sent[i] = canvas[i]; if (studio && sent[i] != StudioPixel) cardFramesSent++; } }
#define CRGB_BLACK Black
${shipped('static void swapRuntimeZoneSet(const LookConfig& look)').replace('CRGB::Black', 'CRGB_BLACK')}
void applyLookToRuntimeZones(const LookConfig& look) { swapRuntimeZoneSet(look); }
${sequenceBranch.slice(0, branchEnd)}
  paint(LookPixel); return runtimeConfig.zoneCount > 0; }
${shipped('bool startLook(uint8_t index, PreparedSequence* prepared)')}
${shipped('bool applyPreparedLookInstant(uint8_t nextIndex, PreparedSequence* prepared)')}
int main() {
  looks[0].id = "fire"; looks[0].mode = "procedural";
  looks[1].id = "other-arrangement"; looks[1].mode = "procedural"; looks[1].zoneSet = 1;
  looks[2].id = "recording"; looks[2].mode = "sequence"; looks[2].zoneSet = 1;
  PreparedSequence prepared;
  // Streaming: every kind of look is selected and none of them is drawn.
  studio = true; paint(StudioPixel);
  for (uint8_t index : {0, 1, 0, 2, 1, 2}) {
    prepared.ready = true;
    assert(applyPreparedLookInstant(index, &prepared));
    assert(currentLookIndex == index && activePatternId == looks[index].id);
    for (CRGB pixel : canvas) assert(pixel == StudioPixel);
  }
  assert(cardFramesSent == 0);
  // Studio lets go: the recording chosen meanwhile shows its first frame, once.
  studio = false;
  assert(renderCurrentLook(false));
  for (CRGB pixel : canvas) assert(pixel == RecordingPixel);
  assert(!renderCurrentLook(false));
  // Without a stream a look is on the strip at once, as before.
  assert(applyPreparedLookInstant(0, &prepared) && sent[0] == LookPixel);
  assert(applyPreparedLookInstant(2, &prepared) && sent[0] == RecordingPixel);
  std::puts("look during a Studio stream passed");
}
`;
const temp = mkdtempSync(resolve(os.tmpdir(), 'lw-look-stream-'));
try {
  writeFileSync(join(temp, 'test.cpp'), source);
  execFileSync('c++', ['-std=c++17', join(temp, 'test.cpp'), '-o', join(temp, 'test')], { stdio: 'inherit' });
  execFileSync(join(temp, 'test'), { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}
