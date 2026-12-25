#pragma once

// Pattern bank 2: named patterns that are their own light (Jellyfish, Deep Sea,
// Watercolor Wash...), where the card used to play one of the first thirty
// under another name. Each pattern is DATA in LightweaverPatternBankTable.h
// (generated from Studio's lightweaver/src/lib/cardPatternBank2.js): a palette
// and up to three layers. This one engine plays them all.
//
// Nothing loops: every moving part is timed by hash noise over time, by sines
// whose phase a noise clock bends, or by choices made per pass.
//
// Pure and Arduino-free. Time enters once per frame in double (bankPrepare);
// every per-light step is float. Studio runs the same maths
// (bank2PatternCode); tests/pattern-bank-parity.mjs compares the two.
// Capability: patternBank = LW_PATTERN_BANK_VERSION.
//
// Bank 3: the flames layer (separate flames, each flickering on its own) and
// `fade` (a layer dims to nothing over that many minutes after the pattern
// began, then stays dark). The fade reads `elapsedMs`, real time since the
// pattern began, which the caller counts; the clock alone cannot say it.

#include <cmath>
#include <cstdint>
#include <cstring>

namespace lightweaver {

constexpr uint8_t kBankMaxLayers = 3;
constexpr uint8_t kBankMaxPalette = 6;
constexpr uint8_t kBankMaxComets = 6;
constexpr uint8_t kBankSparkGroups = 8;

enum : uint8_t { kBankField, kBankWaves, kBankSparks, kBankComets, kBankCells, kBankGradient, kBankFlames };
enum : uint8_t { kBankOver, kBankAdd, kBankMax, kBankMul };
enum : uint8_t {
  kBankMirror = 1, kBankWrap = 2, kBankOct2 = 4, kBankSquare = 8,
  kBankInvert = 16, kBankSym = 32, kBankBoth = 64, kBankGust = 128,
};

struct BankLayer {
  uint8_t kind, blend, flags;
  float scale, drift, evolve, aux, lo, hi, gain, floor;
  float breathDepth, breathPeriod, sway, swayPeriod;
  float c0, cSpan, cDrift, cPeriod, cSpin, cAlong;
  uint16_t seed;
  uint8_t fade;  // minutes; 0 = never
};

struct BankPattern {
  const char* id;
  uint8_t paletteCount, layerCount;
  uint8_t palette[kBankMaxPalette][3];
  BankLayer layers[kBankMaxLayers];
};

#include "LightweaverPatternBankTable.h"

struct BankRgb { uint8_t r, g, b; };

struct BankCometFrame { float pos, weight, colour; bool live, reversed; };

struct BankLayerFrame {
  float breath, sway, pal;
  int32_t xi, yi, xi2, yi2;
  float xf, yf, xf2, yf2;
  float p1, p2;
  int32_t sparkK[kBankSparkGroups];
  float sparkF[kBankSparkGroups];
  BankCometFrame comets[kBankMaxComets];
  uint8_t cometCount;
  float lead;
  float gradientOffset;
  int32_t flameK[3];
  float flameF[3];
  float gust;
  float fade;
};

constexpr double kBankFlameRate[3] = {0.21, 1.0, 3.3};
constexpr float kBankFlameWeight[3] = {0.5f, 0.32f, 0.18f};

struct BankFrame { BankLayerFrame layers[kBankMaxLayers]; };

inline uint32_t bankLowbias32(uint32_t x) {
  x ^= x >> 16; x *= 0x7feb352dU;
  x ^= x >> 15; x *= 0x846ca68bU;
  x ^= x >> 16;
  return x;
}
inline float bankUnit(uint32_t h) { return static_cast<float>(h) * 2.3283064365386963e-10f; }
inline float bankLattice(int32_t ix, int32_t iy) {
  return bankUnit(bankLowbias32((static_cast<uint32_t>(ix) * 0x9E3779B1U) ^
                                (static_cast<uint32_t>(iy) * 0x85EBCA77U)));
}
inline float bankHash3(int32_t a, int32_t b, int32_t s) {
  return bankUnit(bankLowbias32((static_cast<uint32_t>(a) * 0x9E3779B1U) ^
                                (static_cast<uint32_t>(b) * 0x85EBCA77U) ^
                                (static_cast<uint32_t>(s) * 0xC2B2AE35U)));
}
inline float bankFade(float x) { return x * x * (3.0f - 2.0f * x); }
inline float bankClamp(float v, float a, float b) { return v < a ? a : v > b ? b : v; }
// The library's floor, sine and arc tangent are the slowest steps a light can
// take on the ESP32-S3 (each is a call of many instructions, and a division is
// too). These do the same in a few, close enough that no channel moves by more
// than a step. bankFloor is for values inside the int32 range, which every
// per-light value is.
inline float bankFloor(float v) {
  const float whole = static_cast<float>(static_cast<int32_t>(v));
  return whole > v ? whole - 1.0f : whole;
}
// The sine of `turns` whole turns (error under 0.00001).
inline float bankSinTurn(float turns) {
  float x = turns - bankFloor(turns + 0.5f);
  if (x > 0.25f) x = 0.5f - x;
  else if (x < -0.25f) x = -0.5f - x;
  const float t = x * 6.2831853f, q = t * t;
  return t * (1.0f + q * (-0.16666667f + q * (0.0083333333f + q * (-0.00019841270f + q * 0.0000027557319f))));
}
inline float bankCosTurn(float turns) { return bankSinTurn(turns + 0.25f); }
// atan2(y, x) in turns, -0.5 to 0.5 (error under 0.00001 of a turn).
inline float bankAngleTurn(float y, float x) {
  const float ax = x < 0.0f ? -x : x, ay = y < 0.0f ? -y : y;
  const bool steep = ay > ax;
  const float big = steep ? ay : ax;
  if (big <= 0.0f) return 0.0f;
  const float a = (steep ? ax : ay) / big, q = a * a;
  float t = 0.15915494f * a * (0.99997726f + q * (-0.33262347f + q * (0.19354346f + q * (-0.11643287f +
            q * (0.05265332f + q * -0.01172120f)))));
  if (steep) t = 0.25f - t;
  if (x < 0.0f) t = 0.5f - t;
  return y < 0.0f ? -t : t;
}
// bankSmooth with 1 / (hi - lo) worked out beforehand.
inline float bankSmoothBy(float lo, float by, float v) {
  const float q = bankClamp((v - lo) * by, 0.0f, 1.0f);
  return q * q * (3.0f - 2.0f * q);
}
inline float bankSmooth(float lo, float hi, float v) {
  const float q = bankClamp((v - lo) / (hi - lo), 0.0f, 1.0f);
  return q * q * (3.0f - 2.0f * q);
}
// A double split into its whole part (wrapped to int32) and float fraction.
inline void bankSplit(double v, int32_t& whole, float& fraction) {
  const double f = std::floor(v);
  whole = static_cast<int32_t>(static_cast<uint32_t>(static_cast<int64_t>(f)));
  fraction = static_cast<float>(v - f);
}
// 1D hash noise over time.
inline float bankTimeNoise(double v, int32_t salt) {
  int32_t i; float f;
  bankSplit(v, i, f);
  const float a = bankLattice(i, salt);
  return a + (bankLattice(i + 1, salt) - a) * bankFade(f);
}
inline float bankNoise2(int32_t ix, float fx, int32_t iy, float fy) {
  const float sx = bankFade(fx), sy = bankFade(fy);
  const float a = bankLattice(ix, iy), b = bankLattice(ix + 1, iy);
  const float c = bankLattice(ix, iy + 1), d = bankLattice(ix + 1, iy + 1);
  const float top = a + (b - a) * sx, bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

inline uint8_t bankPatternCount() { return kBankPatternCount; }
inline const char* bankPatternId(uint8_t pattern) {
  return pattern < kBankPatternCount ? kBankPatterns[pattern].id : "";
}
// -1 when `id` is not a bank 2 pattern.
inline int16_t bankPatternIndex(const char* id) {
  if (!id || !id[0]) return -1;
  for (uint8_t i = 0; i < kBankPatternCount; i++) {
    if (std::strcmp(kBankPatterns[i].id, id) == 0) return i;
  }
  return -1;
}

// Everything that depends on time only, once per frame.
// `elapsedMs`: real time since this pattern began (for `fade`).
inline void bankPrepare(uint8_t pattern, uint32_t clockMs, uint32_t elapsedMs, BankFrame& frame) {
  if (pattern >= kBankPatternCount) return;
  const BankPattern& p = kBankPatterns[pattern];
  const double T = static_cast<double>(clockMs) / 1000.0;
  const double E = static_cast<double>(elapsedMs) / 1000.0;
  for (uint8_t k = 0; k < p.layerCount; k++) {
    const BankLayer& L = p.layers[k];
    BankLayerFrame& f = frame.layers[k];
    const int32_t seed = L.seed;
    f.breath = L.breathDepth > 0.0f
        ? 1.0f - L.breathDepth + L.breathDepth * bankTimeNoise(T / static_cast<double>(L.breathPeriod), seed + 11)
        : 1.0f;
    f.sway = L.sway != 0.0f
        ? L.sway * (bankTimeNoise(T / static_cast<double>(L.swayPeriod), seed + 23) * 2.0f - 1.0f)
        : 0.0f;
    float pal = L.cDrift != 0.0f
        ? L.cDrift * (bankTimeNoise(T / static_cast<double>(L.cPeriod), seed + 37) * 2.0f - 1.0f)
        : 0.0f;
    if (L.cSpin != 0.0f) {
      const double spin = T * static_cast<double>(L.cSpin);
      pal += static_cast<float>(spin - std::floor(spin));
    }
    f.fade = 1.0f;
    if (L.fade > 0) {
      const double part = E / (static_cast<double>(L.fade) * 60.0);
      const float q = static_cast<float>(1.0 - (part < 1.0 ? part : 1.0));
      f.fade = q * q;
      pal -= 0.3f * (1.0f - f.fade);
    }
    f.pal = pal;
    const double drift = static_cast<double>(L.drift);
    const double evolve = static_cast<double>(L.evolve);
    if (L.kind == kBankField) {
      const double X = T * drift;
      const double Y = T * evolve + seed * 0.37;
      bankSplit(X, f.xi, f.xf);
      bankSplit(Y, f.yi, f.yf);
      if (L.flags & kBankOct2) {
        bankSplit(X * 2.0, f.xi2, f.xf2);
        bankSplit(Y * 2.0 + 17.0, f.yi2, f.yf2);
      }
    } else if (L.kind == kBankWaves) {
      const double a = T * drift;
      f.p1 = static_cast<float>(a - std::floor(a));
      const double b = T * evolve + 0.35 * static_cast<double>(bankTimeNoise(T / 53.0, seed + 5));
      f.p2 = static_cast<float>(b - std::floor(b));
    } else if (L.kind == kBankSparks) {
      for (uint8_t g = 0; g < kBankSparkGroups; g++) {
        bankSplit(T * ((0.75 + 0.5 * g / 7.0) / evolve) + g * 0.37, f.sparkK[g], f.sparkF[g]);
      }
    } else if (L.kind == kBankComets) {
      const int count = static_cast<int>(std::floor(L.scale));
      f.cometCount = static_cast<uint8_t>(count < 0 ? 0 : count > kBankMaxComets ? kBankMaxComets : count);
      const float leadLimit = L.evolve * 0.35f;
      f.lead = (L.flags & kBankSym) ? L.evolve : (leadLimit < 0.1f ? leadLimit : 0.1f);
      for (uint8_t j = 0; j < f.cometCount; j++) {
        BankCometFrame& comet = f.comets[j];
        const double K = T * (std::fabs(drift) * (0.6 + 0.8 * static_cast<double>(bankHash3(j, 0, seed + 1)))) +
                         static_cast<double>(bankHash3(j, 0, seed + 2)) * 10.0;
        int32_t pass; float along;
        bankSplit(K, pass, along);
        comet.live = bankHash3(j, pass, seed + 101) < L.aux;
        if (!comet.live) continue;
        comet.pos = static_cast<float>(static_cast<double>(along) *
            (1.0 + static_cast<double>(L.evolve) + static_cast<double>(f.lead)) - static_cast<double>(f.lead));
        comet.reversed = (L.drift < 0.0f) != (((L.flags & kBankBoth) != 0) && ((j & 1) == 1));
        comet.weight = static_cast<float>(0.55 + 0.45 * static_cast<double>(bankHash3(j, pass, seed + 202)));
        comet.colour = bankHash3(j, pass, seed + 303);
      }
    } else if (L.kind == kBankCells) {
      bankSplit(T * evolve + seed * 0.37, f.yi, f.yf);
    } else if (L.kind == kBankFlames) {
      for (uint8_t o = 0; o < 3; o++) {
        bankSplit(T * (evolve * kBankFlameRate[o]) + o * 0.37 + seed * 0.11, f.flameK[o], f.flameF[o]);
      }
      f.gust = (L.flags & kBankGust) ? bankSmooth(0.75f, 0.95f, bankTimeNoise(T / 9.0, seed + 7)) : 0.0f;
    } else {
      f.gradientOffset = L.evolve > 0.0f
          ? L.aux * (bankTimeNoise(T * evolve, seed + 3) * 2.0f - 1.0f)
          : 0.0f;
    }
  }
}

// One light: `u` is its place along the run (0 to 1), `index` its number in it.
// `palette` (with 2 to 6 stops) replaces the pattern's own colours (a zone's
// `palette`, capability lookPalette). It is sampled exactly as the own one is.
inline BankRgb bankPixel(uint8_t pattern, const BankFrame& frame, float u, uint32_t index,
                         const uint8_t (*palette)[3] = nullptr, uint8_t paletteCount = 0) {
  if (pattern >= kBankPatternCount) return BankRgb{0, 0, 0};
  const BankPattern& p = kBankPatterns[pattern];
  const float u0 = bankClamp(u, 0.0f, 1.0f);
  const int32_t pixel = static_cast<int32_t>(index);
  float R = 0.0f, G = 0.0f, B = 0.0f;
  for (uint8_t k = 0; k < p.layerCount; k++) {
    const BankLayer& L = p.layers[k];
    const BankLayerFrame& f = frame.layers[k];
    const int32_t seed = L.seed;
    const float uu = ((L.flags & kBankMirror) ? std::fabs(2.0f * u0 - 1.0f) : u0) + f.sway;
    float v = 0.0f, c = -1.0f;
    if (L.kind == kBankField) {
      const float x = uu * L.scale + f.xf;
      const float cx = bankFloor(x);
      v = bankNoise2(static_cast<int32_t>(cx) + f.xi, x - cx, f.yi, f.yf);
      if (L.flags & kBankOct2) {
        const float x2 = uu * L.scale * 2.0f + f.xf2;
        const float cx2 = bankFloor(x2);
        v = (v * 2.0f + bankNoise2(static_cast<int32_t>(cx2) + f.xi2, x2 - cx2, f.yi2, f.yf2)) / 3.0f;
      }
    } else if (L.kind == kBankWaves) {
      v = 0.5f + 0.25f * bankSinTurn(uu * L.scale + f.p1) +
          0.25f * bankSinTurn(uu * L.aux + f.p2);
    } else if (L.kind == kBankSparks) {
      int g = static_cast<int>(bankHash3(pixel, 0, seed + 1) * 8.0f);
      if (g > 7) g = 7;
      int32_t ki = f.sparkK[g];
      float ph = f.sparkF[g] + bankHash3(pixel, 0, seed + 2);
      if (ph >= 1.0f) { ph -= 1.0f; ki += 1; }
      if (bankHash3(pixel, ki, seed + 101) < L.aux) {
        const float e = bankSinTurn(0.5f * ph);
        v = e * e * (0.5f + 0.5f * bankHash3(pixel, ki, seed + 202));
        c = bankHash3(pixel, ki, seed + 303);
      } else {
        v = 0.0f; c = 0.0f;
      }
    } else if (L.kind == kBankComets) {
      float sum = 0.0f, csum = 0.0f;
      for (uint8_t j = 0; j < f.cometCount; j++) {
        const BankCometFrame& comet = f.comets[j];
        if (!comet.live) continue;
        const float d = comet.pos - (comet.reversed ? 1.0f - uu : uu);
        float w;
        if (d >= 0.0f && d < L.evolve) w = 1.0f - d / L.evolve;
        else if (d < 0.0f && d > -f.lead) w = 1.0f + d / f.lead;
        else continue;
        w = w * w * comet.weight;
        sum += w; csum += w * comet.colour;
      }
      v = sum < 1.0f ? sum : 1.0f;
      c = sum > 0.0f ? csum / sum : 0.0f;
    } else if (L.kind == kBankCells) {
      const float fy = bankFade(f.yf);
      const float x = uu * L.scale + 0.0001f;
      const float cellF = bankFloor(x);
      const int32_t cell = static_cast<int32_t>(cellF);
      const float fx = x - cellF;
      const float ca = bankLattice(cell * 7 + 1, f.yi), ga = bankLattice(cell * 7 + 2, f.yi);
      c = bankClamp((ca + (bankLattice(cell * 7 + 1, f.yi + 1) - ca) * fy - 0.5f) * 1.6f + 0.5f, 0.0f, 1.0f);
      const float glow = ga + (bankLattice(cell * 7 + 2, f.yi + 1) - ga) * fy;
      const float e = (fx < 1.0f - fx ? fx : 1.0f - fx) * 2.0f;
      v = (L.aux > 0.0f ? bankSmooth(0.0f, L.aux, e) : 1.0f) * (0.35f + 0.65f * glow);
    } else if (L.kind == kBankFlames) {
      const float x = uu * L.scale + 0.0001f;
      const float cellF = bankFloor(x);
      const int32_t cell = static_cast<int32_t>(cellF);
      const float fx = x - cellF;
      float raw = 0.0f, last = 0.0f;
      for (uint8_t o = 0; o < 3; o++) {
        int32_t ki = f.flameK[o];
        float ph = f.flameF[o] + bankHash3(cell, o, seed + 2);
        if (ph >= 1.0f) { ph -= 1.0f; ki += 1; }
        const float a0 = bankHash3(cell * 4 + o, ki, seed + 3);
        last = a0 + (bankHash3(cell * 4 + o, ki + 1, seed + 3) - a0) * bankFade(ph);
        raw += kBankFlameWeight[o] * last;
      }
      raw = bankClamp(raw + f.gust * (last - 0.5f) * 0.6f, 0.0f, 1.0f) * (1.0f - 0.4f * f.gust);
      const float lev = 1.0f - L.drift * (1.0f - raw) * (1.0f - raw);
      const float w = L.aux * 0.5f * (0.8f + 0.2f * raw);
      const float centre = bankClamp(0.5f + (bankHash3(cell, 0, seed + 1) - 0.5f) * (1.0f - L.aux) + f.gust * 0.3f, w, 1.0f - w);
      const float dq = (fx - centre) / w;
      const float q = 1.0f - dq * dq;
      const float shape = q > 0.0f ? q * q : 0.0f;
      v = shape * lev;
      c = lev * (0.5f + 0.5f * shape);
    } else {
      v = bankClamp(uu * L.scale + f.gradientOffset, 0.0f, 1.0f);
    }
    float s = L.hi > L.lo ? bankSmooth(L.lo, L.hi, v) : v;
    if (L.flags & kBankSquare) s *= s;
    if (L.flags & kBankInvert) s = 1.0f - s;
    const float a = bankClamp(L.gain * f.breath * f.fade * (L.floor + (1.0f - L.floor) * s), 0.0f, 1.0f);
    const float position = L.c0 + L.cSpan * (c < 0.0f ? v : c) + f.pal + L.cAlong * u0;
    int lo, hi; float fr;
    const bool recoloured = palette != nullptr && paletteCount >= 2;
    const uint8_t (*colours)[3] = recoloured ? palette : p.palette;
    const int count = recoloured ? paletteCount : p.paletteCount;
    if (L.flags & kBankWrap) {
      const float q = (position - bankFloor(position)) * count;
      const float whole = bankFloor(q);
      fr = q - whole; lo = static_cast<int>(whole) % count; hi = (lo + 1) % count;
    } else {
      const float q = bankClamp(position, 0.0f, 1.0f) * (count - 1);
      const float whole = bankFloor(q);
      lo = static_cast<int>(whole); if (lo > count - 1) lo = count - 1;
      fr = q - whole; hi = lo + 1 > count - 1 ? count - 1 : lo + 1;
    }
    const float cr = colours[lo][0] + (colours[hi][0] - colours[lo][0]) * fr;
    const float cg = colours[lo][1] + (colours[hi][1] - colours[lo][1]) * fr;
    const float cb = colours[lo][2] + (colours[hi][2] - colours[lo][2]) * fr;
    if (L.blend == kBankOver) {
      R += (cr - R) * a; G += (cg - G) * a; B += (cb - B) * a;
    } else if (L.blend == kBankAdd) {
      R += cr * a; if (R > 255.0f) R = 255.0f;
      G += cg * a; if (G > 255.0f) G = 255.0f;
      B += cb * a; if (B > 255.0f) B = 255.0f;
    } else if (L.blend == kBankMax) {
      if (cr * a > R) R = cr * a;
      if (cg * a > G) G = cg * a;
      if (cb * a > B) B = cb * a;
    } else {
      R *= 1.0f - a + cr * 0.003921569f * a;
      G *= 1.0f - a + cg * 0.003921569f * a;
      B *= 1.0f - a + cb * 0.003921569f * a;
    }
  }
  auto byte = [](float value) -> uint8_t {
    const float rounded = bankFloor(value + 0.5f);
    return static_cast<uint8_t>(rounded < 0.0f ? 0.0f : rounded > 255.0f ? 255.0f : rounded);
  };
  return BankRgb{byte(R), byte(G), byte(B)};
}

}  // namespace lightweaver
