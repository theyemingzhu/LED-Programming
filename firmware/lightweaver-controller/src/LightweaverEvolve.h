#pragma once
// Evolve (capability `evolve`): a zone whose look asks for it slowly changes
// its own pace and leans its colours, on clocks of 97 s, 233 s and 311 s.
// Those periods share no factor, so the pattern only comes back to the same
// pace, colour and position after about 81 days: on a wall it never repeats.
//
// Pure, Arduino-free, so a host test pins it (tests/evolve.cpp) and Studio's
// preview (lightweaver/src/lib/evolve.js) can match it exactly:
//   pace(t)  = 1 + 0.30 sin(2 pi t / 97) + 0.12 sin(2 pi t / 233)   (0.58 .. 1.42)
//   hue(t)   = round(10 sin(2 pi t / 311))                         (-10 .. 10 of 256)
// t is the card's uptime in seconds. The pace multiplies the zone's speed
// before its animation clock advances, so the clock stays continuous; the
// average pace is 1, so Evolve never makes a look faster or slower overall.

#include <math.h>
#include <stdint.h>

namespace lightweaver {

constexpr uint8_t LW_EVOLVE_VERSION = 1;
constexpr float kEvolvePaceA = 0.30f;
constexpr float kEvolvePaceB = 0.12f;
constexpr float kEvolveHueUnits = 10.0f;
constexpr float kEvolveTwoPi = 6.28318530718f;

// One phase of a period, from whole milliseconds so it stays exact however
// long the card has been on (uptime wraps after 49.7 days; the pace then
// steps once, the animation clock never does).
inline float evolvePhase(uint32_t nowMs, uint32_t periodMs) {
  return kEvolveTwoPi * float(nowMs % periodMs) / float(periodMs);
}

inline float evolvePace(uint32_t nowMs) {
  return 1.0f + kEvolvePaceA * sinf(evolvePhase(nowMs, 97000u)) + kEvolvePaceB * sinf(evolvePhase(nowMs, 233000u));
}

inline int16_t evolveHue(uint32_t nowMs) {
  return int16_t(lroundf(kEvolveHueUnits * sinf(evolvePhase(nowMs, 311000u))));
}

}  // namespace lightweaver
