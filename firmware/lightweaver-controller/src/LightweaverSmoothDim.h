#pragma once

// Smooth dim: the master brightness is composed as a 16-bit value, and the part
// an 8-bit FastLED brightness cannot express is applied to the pixel buffer
// with temporal dithering before FastLED sees it. Stored values keep their
// meaning (the curve stays linear); only the rounding at the bottom changes.
//
// Rules the tests pin:
//   - never above the exact requested scale: the FastLED byte is the smallest
//     byte at or above the request, and the residual only ever scales DOWN.
//   - a request that is already a whole byte (a multiple of 257) is untouched,
//     so every existing project at normal brightness outputs identical bytes.
//   - the power limiter still sees the byte FastLED is given, unchanged.

#include <cstdint>

constexpr uint8_t LW_SMOOTH_DIM_VERSION = 1;

struct SmoothDimSplit {
  uint8_t byte;        // value for FastLED.setBrightness
  uint16_t residual;   // 16-bit pixel factor, 65535 = no prescale
};

inline SmoothDimSplit smoothDimSplit(uint16_t master16) {
  if (master16 == 0) return {0, 65535};
  uint32_t b = (uint32_t(master16) + 256U) / 257U;  // ceil(master16 / 257)
  if (b > 255U) b = 255U;
  if (b * 257U == master16) return {uint8_t(b), 65535};
  // residual = master16 / (b * 257) in 16-bit fixed point, rounded down.
  uint32_t residual = (uint32_t(master16) * 65535U) / (b * 257U);
  if (residual > 65535U) residual = 65535U;
  return {uint8_t(b), uint16_t(residual)};
}

// Cheap per-pixel, per-frame noise in 0..65535 (xorshift-style hash). Frame
// varies the pattern so the rounding error averages out over time.
inline uint16_t smoothDimNoise(uint32_t index, uint32_t frame) {
  uint32_t x = index * 2654435761U + frame * 40503U + 0x9E3779B9U;
  x ^= x >> 15; x *= 2246822519U; x ^= x >> 13;
  return uint16_t(x >> 8);
}

inline uint8_t smoothDimChannel(uint8_t value, uint16_t residual, uint16_t noise) {
  // floor((value * residual + noise) / 65536): with noise uniform in
  // [0, 65535] the mean equals value * residual / 65536 exactly and a single
  // frame is never more than one step above it.
  return uint8_t((uint32_t(value) * residual + noise) >> 16);
}

// PixelT needs r, g, b members of uint8_t (CRGB has them).
template <typename PixelT>
inline void smoothDimApply(PixelT* pixels, uint16_t count, uint16_t residual,
                           bool temporalDither, uint32_t frame) {
  if (residual >= 65535U || pixels == nullptr) return;
  for (uint16_t i = 0; i < count; i++) {
    const uint16_t n = temporalDither ? smoothDimNoise(i, frame) : uint16_t(0);
    pixels[i].r = smoothDimChannel(pixels[i].r, residual, n);
    pixels[i].g = smoothDimChannel(pixels[i].g, residual, n);
    pixels[i].b = smoothDimChannel(pixels[i].b, residual, n);
  }
}
