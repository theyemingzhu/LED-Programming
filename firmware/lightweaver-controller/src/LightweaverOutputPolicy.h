#pragma once

#include <cmath>
#include <cstdint>

enum OutputSourceClass : uint8_t {
  OUTPUT_LOCAL = 0,
  OUTPUT_EXTERNAL = 1,
};

struct OutputBrightnessInputs {
  float brightnessLimit = 1.0f;
  float lookBrightness = 1.0f;
  float fadeScale = 1.0f;
  float knob = 1.0f;
  float manualBrightness = 1.0f;
  bool blackedOut = false;
  // The Timeline brightness line (level / 100). Applied to the card's own
  // looks only, and only ever lowers: a value above 1 is read as 1.
  float timelineLevel = 1.0f;
  // The time of day (LightweaverDayLight.h). The card's own looks only, only lowers.
  float dayLevel = 1.0f;
};

// A Timeline brightness level (5..100) as the factor composeOutputBrightness
// multiplies in. Anything outside that range is clamped into it.
inline float timelineLevelFactor(uint8_t level) {
  if (level < 5) level = 5;
  if (level > 100) level = 100;
  return static_cast<float>(level) / 100.0f;
}

inline float clampOutputUnit(float value) {
  if (!std::isfinite(value) || value <= 0.0f) return 0.0f;
  return value >= 1.0f ? 1.0f : value;
}

inline uint16_t composeOutputBrightness16(
    const OutputBrightnessInputs& input,
    OutputSourceClass source) {
  if (input.blackedOut) return 0;

  float scale = clampOutputUnit(input.brightnessLimit) *
                clampOutputUnit(input.knob) *
                clampOutputUnit(input.manualBrightness);
  if (source == OUTPUT_LOCAL) {
    scale *= clampOutputUnit(input.lookBrightness) *
             clampOutputUnit(input.fadeScale) *
             clampOutputUnit(input.timelineLevel) *
             clampOutputUnit(input.dayLevel);
  }

  return static_cast<uint16_t>(std::lround(clampOutputUnit(scale) * 65535.0f));
}

inline uint8_t composeOutputBrightness(
    const OutputBrightnessInputs& input,
    OutputSourceClass source) {
  // The byte the owner-visible reports use; same rounding as before.
  const uint16_t master16 = composeOutputBrightness16(input, source);
  return static_cast<uint8_t>(std::lround(float(master16) / 257.0f));
}
