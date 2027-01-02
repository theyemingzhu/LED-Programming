#pragma once

// Keeps one level from making the lights flash more than three times a second
// (more can trigger seizures). A rise of more than kFlashDelta may begin only
// kFlashGapMs after the last one began; until then the level is held just above
// the low it came from. Falls are never held. Studio's twin: lib/flashGuard.js.

#include <cstdint>

namespace lightweaver {

constexpr uint32_t kFlashGapMs = 340;
constexpr float kFlashDelta = 0.08f;

struct FlashGuard {
  float value = 0.0f;
  float low = 0.0f;
  float peak = 0.0f;
  bool rising = false;
  bool rose = false;  // a rise has ever begun
  uint32_t lastRise = 0;

  float step(float goal, uint32_t nowMs) {
    if (!(goal > 0.0f)) goal = 0.0f;
    if (goal > 1.0f) goal = 1.0f;
    if (rising) {
      if (goal > peak) {
        peak = goal;
      } else if (goal < peak - kFlashDelta) {
        rising = false;
        low = goal;
      }
      value = goal;
    } else if (goal - low <= kFlashDelta) {
      value = goal;
      if (goal < low) low = goal;
    } else if (!rose || nowMs - lastRise >= kFlashGapMs) {  // wrap-safe
      rising = true;
      rose = true;
      lastRise = nowMs;
      peak = goal;
      value = goal;
    } else {
      value = low + kFlashDelta;
    }
    return value;
  }
};

}  // namespace lightweaver
