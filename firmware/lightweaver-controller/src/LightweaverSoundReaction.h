#pragma once

// Sound reactions (capability soundReactions): a zone's finished pixels follow
// the room's sound. Sound changes HOW MUCH (brightness, colour turn, a glint
// toward white), never HOW FAST: this is a post-pass beside Breathe and Drift
// and it never reads or writes a pattern clock or speed.
//
// Arduino-free (<cmath>, <cstdint>, <cstddef>), host-tested by
// tests/sound-reaction.mjs. The arithmetic is the contract Studio's preview
// shares number for number (tolerance 1 unit of 255); see
// docs/sound-reactions-card.md.
//
// One recipe is 11 whole numbers 0..255, or 12:
//   [quiet, slow, glowB, glowM, glowH, colourB, colourM, colourH, whiteB, whiteM, whiteH, movement]
// `movement` (1..6, LightweaverSoundMotion.h) makes the sound travel across the
// piece. Such a reaction is drawn by applySoundMotion after the zone's pattern,
// so its first 11 numbers, which an older card plays, are left alone here.
//
// Shared state (one for the whole card, not per zone):
//   quick[i]  = SoundLevels::tick's output, already smoothed (60 ms up, 200 ms
//               down). It is NOT smoothed again here.
//   slow[i]   = one-pole follower of quick[i], tau 400 ms rising, 2000 ms falling.
//   presence  = moves linearly toward 1 while a sound source exists and toward
//               0 while none does, 1/1500 per ms. At 0 the pass is a no-op, so
//               a silent piece plays exactly as it would with no reaction.

#include <cmath>
#include <cstddef>
#include <cstdint>

#include "LightweaverShapePatterns.h"
#include "LightweaverSoundMotion.h"

namespace lightweaver {

constexpr uint8_t LW_SOUND_REACTIONS_VERSION = 2;
constexpr uint8_t LW_MAX_REACTIONS = 8;
constexpr uint8_t LW_REACTION_RECIPE_BYTES = 12;
constexpr uint8_t LW_REACTION_PLAIN_BYTES = 11;  // a reaction without movement

constexpr float kReactionSlowRiseMs = 400.0f;
constexpr float kReactionSlowFallMs = 2000.0f;
constexpr float kReactionPresenceMs = 1500.0f;
constexpr uint32_t kReactionMaxDtMs = 250;
constexpr float kReactionHueSteps = 42.0f;
constexpr float kReactionWhiteStrength = 0.6f;

enum ReactionByte : uint8_t {
  kReactQuiet = 0, kReactSlow = 1,
  kReactGlow = 2,    // 2..4: bass, mid, hi
  kReactColour = 5,  // 5..7
  kReactWhite = 8,   // 8..10
  kReactMotion = 11,
};

struct SoundReactionEffect {
  uint8_t brightScale = 255;  // scale8 over r, g, b, applied after Breathe
  int hueShift = 0;           // wheel steps added to the existing hue shift
  float satScale = 1.0f;      // multiplies the saturation after customSaturation
  bool isNoOp() const { return brightScale == 255 && hueShift == 0 && satScale == 1.0f; }
};

struct SoundReactionState {
  float slow[3] = {0, 0, 0};
  float quick[3] = {0, 0, 0};  // the last SoundLevels output, kept for the zones
  float presence = 0.0f;
  uint32_t lastMs = 0;
  bool ticked = false;

  // Call once per rendered frame with SoundLevels::tick's result.
  void tick(uint32_t nowMs, const ShapeBands& quickBands, bool alive) {
    uint32_t dtMs = ticked ? nowMs - lastMs : 0;  // wrap-safe
    if (dtMs > kReactionMaxDtMs) dtMs = kReactionMaxDtMs;
    lastMs = nowMs;
    ticked = true;
    const float q[3] = {quickBands.bass, quickBands.mid, quickBands.hi};
    for (int i = 0; i < 3; i++) {
      quick[i] = q[i];
      const float tau = q[i] > slow[i] ? kReactionSlowRiseMs : kReactionSlowFallMs;
      const float alpha = 1.0f - std::exp(-static_cast<float>(dtMs) / tau);
      slow[i] += (q[i] - slow[i]) * alpha;
    }
    const float step = static_cast<float>(dtMs) / kReactionPresenceMs;
    presence += alive ? step : -step;
    if (presence < 0.0f) presence = 0.0f;
    if (presence > 1.0f) presence = 1.0f;
  }
};

inline SoundReactionState& soundReaction() {
  static SoundReactionState state;
  return state;
}

// The effect of one recipe at the given levels. Presence 0 or an empty recipe
// returns "no effect" exactly (brightScale 255, hueShift 0, satScale 1).
inline SoundReactionEffect soundReactionEffect(const uint8_t recipe[LW_REACTION_RECIPE_BYTES],
                                               const float quick[3], const float slow[3],
                                               float presence) {
  SoundReactionEffect none;
  if (recipe == nullptr || recipe[kReactMotion] || !(presence > 0.0f)) return none;
  if (presence > 1.0f) presence = 1.0f;
  const float* level = recipe[kReactSlow] ? slow : quick;
  float glow = 0.0f, colour = 0.0f, white = 0.0f;
  bool hasGlow = false;
  for (int i = 0; i < 3; i++) {
    glow += (recipe[kReactGlow + i] / 255.0f) * level[i];
    colour += (recipe[kReactColour + i] / 255.0f) * level[i];
    white += (recipe[kReactWhite + i] / 255.0f) * level[i];
    if (recipe[kReactGlow + i] > 0) hasGlow = true;
  }
  if (glow > 1.0f) glow = 1.0f;
  if (colour > 1.0f) colour = 1.0f;
  if (white > 1.0f) white = 1.0f;
  SoundReactionEffect effect;
  if (hasGlow) {
    const float q = recipe[kReactQuiet] / 255.0f;
    float b = q + (1.0f - q) * glow;
    b = 1.0f + (b - 1.0f) * presence;
    long scale = std::lround(b * 255.0f);
    if (scale < 0) scale = 0;
    if (scale > 255) scale = 255;
    effect.brightScale = static_cast<uint8_t>(scale);
  }
  effect.hueShift = static_cast<int>(std::lround(kReactionHueSteps * colour * presence));
  effect.satScale = 1.0f - kReactionWhiteStrength * white * presence;
  return effect;
}

// How many numbers a recipe is written back with, so a save reads back as sent.
inline uint8_t soundReactionBytes(const uint8_t recipe[LW_REACTION_RECIPE_BYTES]) {
  return recipe[kReactMotion] ? LW_REACTION_RECIPE_BYTES : LW_REACTION_PLAIN_BYTES;
}

// A recipe is 11 or 12 whole numbers, each 0..255. `values` carries one
// double per element; a non-number element is passed as NaN. Anything else
// fills `out` with zeros (the "none" recipe) and returns false.
inline bool soundReactionRecipeFromNumbers(const double* values, size_t count,
                                           uint8_t out[LW_REACTION_RECIPE_BYTES]) {
  for (size_t i = 0; i < LW_REACTION_RECIPE_BYTES; i++) out[i] = 0;
  if (values == nullptr || (count != LW_REACTION_PLAIN_BYTES && count != LW_REACTION_RECIPE_BYTES)) return false;
  uint8_t parsed[LW_REACTION_RECIPE_BYTES] = {};
  for (size_t i = 0; i < count; i++) {
    const double v = values[i];
    if (!(v >= 0.0 && v <= 255.0) || v != std::floor(v)) return false;
    parsed[i] = static_cast<uint8_t>(v);
  }
  if (parsed[kReactSlow] > 1) return false;  // slow is 0 or 1
  if (parsed[kReactMotion] > LW_MOTION_STYLE_MAX) return false;
  for (size_t i = 0; i < LW_REACTION_RECIPE_BYTES; i++) out[i] = parsed[i];
  return true;
}

// A zone's `react`: a whole number, 1-based into reactions[]. Anything else,
// or past the count, is 0 (none). `value` is NaN for a non-number.
inline uint8_t soundReactionIndexFrom(double value, uint8_t reactionCount) {
  if (!(value >= 1.0) || value != std::floor(value)) return 0;
  if (value > static_cast<double>(reactionCount) || value > LW_MAX_REACTIONS) return 0;
  return static_cast<uint8_t>(value);
}

}  // namespace lightweaver
