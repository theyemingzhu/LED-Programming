#pragma once

#include <Arduino.h>
#include <FastLED.h>
#include "LightweaverTypes.h"
#include "LightweaverWallPicture.h"

struct PatternModifiers {
  float speed = 1.0f;     // 0.25 .. 4.0
  int16_t hueShift = 0;   // -128 .. 128 (added to CHSV hues)
  uint8_t customHue = 32;
  uint8_t customSaturation = 230;
  bool customBreathe = false;
  uint8_t breatheLowerPct = 85;
  uint8_t breatheUpperPct = 100;
  uint8_t breatheCycleSeconds = 9;
  bool customDrift = false;
  uint8_t driftHueMin = 0;
  uint8_t driftHueMax = 255;
  // Animation clock in milliseconds, already advanced at `speed`. Speed is a
  // RATE, so the caller integrates `dt * speed` into a per-zone clock and hands
  // the result down. Multiplying wall-clock uptime by speed instead — what this
  // replaced — teleports the pattern by `uptime * delta` the instant the control
  // moves: one 0.01 notch jumps a card that has been on for an hour by 35
  // seconds of animation, so the Speed control read as a scrub, not a speed.
  // `hasPatternClock == false` keeps the old product for callers with no clock
  // of their own (one-shot renders, tests), where speed never changes mid-render.
  uint32_t patternClockMs = 0;
  bool hasPatternClock = false;
  // Real milliseconds since this pattern began on its zone, never scaled by
  // speed and never wrapping (it stops at the top). Only patterns that settle
  // over minutes read it (pattern bank 3: Bedtime, Fire to embers). Without
  // it they stay as they are at the start.
  uint32_t patternElapsedMs = 0;
  bool hasPatternElapsed = false;
  // Sound reaction (LightweaverSoundReaction.h), resolved by the caller for
  // this frame. Defaults are an exact no-op. Applied only in the colour
  // post-pass: never touches the pattern clock or speed.
  uint8_t reactBrightScale = 255;  // after Breathe
  int16_t reactHueShift = 0;       // wheel steps, added to the hue shift
  float reactSatScale = 1.0f;      // multiplies saturation after customSaturation
  // Other colours for a bank pattern (capability lookPalette): 2 to 6 [r,g,b]
  // stops owned by the caller. Null plays the pattern's own.
  const uint8_t (*bankPalette)[3] = nullptr;
  uint8_t bankPaletteCount = 0;
};

struct PatternCoordinateContext {
  uint16_t sourcePixelCount = 0;
  uint16_t sourceStart = 0;
  int8_t sourceStep = 1;
  const KaleidoscopeMappingConfig* kaleidoscope = nullptr;
  uint16_t globalStart = 0;
  const OutputConfig* outputs = nullptr;
  uint8_t outputCount = 0;
  // Continuous zones (symmetry sides): this slice is pixels
  // [logicalStart, logicalStart + count) of ONE pattern run logicalCount long,
  // so a side flows through its strips instead of restarting on each. Zero
  // logicalCount means the slice is its own run, exactly as before.
  uint16_t logicalStart = 0;
  uint16_t logicalCount = 0;
  // One picture over several pieces (LightweaverWallPicture.h): each light is
  // drawn from its place on the wall. `globalStart` must be the slice's own
  // first light. Null everywhere else.
  const lightweaver::WallView* wall = nullptr;
};

KaleidoscopeSample sampleKaleidoscope(
    const KaleidoscopeMappingConfig* mapping, uint16_t sourceLed);

bool isSupportedProceduralPattern(const String& patternId);
bool isSupportedPresetPattern(const String& patternId);
bool isSupportedCompiledPattern(const String& patternId);
// Built-in (compiled procedural or preset) id, ignoring the recipe registry.
bool isBuiltInPatternId(const String& patternId);
// A pattern of bank 2 (LightweaverPatternBank.h, capability patternBank).
bool isPatternBankPattern(const String& patternId);
// How a pattern is drawn when several pieces show one picture.
lightweaver::WallDrawing wallDrawingFor(const String& patternId);
// The colours a bank pattern or a stored recipe is made of. 0 when it has none of its own.
uint8_t patternPalette(const String& patternId, uint8_t (*rgb)[3], uint8_t capacity);
bool renderNativeRecipe(const lightweaver::NativeRecipe& recipe, CRGB* leds,
                        uint16_t totalPixels, uint32_t now,
                        const PatternModifiers& mods,
                        const PatternCoordinateContext* context = nullptr);
bool renderProceduralPattern(const String& preset, CRGB* leds, uint16_t totalPixels,
                             uint32_t now, const PatternModifiers& mods,
                             const PatternCoordinateContext* context = nullptr);
bool renderPresetPattern(const String& preset, CRGB* leds, uint16_t totalPixels, const PatternModifiers& mods);
bool renderPresetPattern(const String& preset, CRGB* leds, uint16_t totalPixels, uint32_t now, const PatternModifiers& mods);
