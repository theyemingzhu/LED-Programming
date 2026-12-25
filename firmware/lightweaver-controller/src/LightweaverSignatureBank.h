#pragma once

// Pattern bank 4: the signature collection, looks made for light behind carved
// wood (Heartwood, Slow fireworks, Honeycomb...). Each is DATA in
// LightweaverSignatureBankTable.h (generated from Studio's
// lightweaver/src/lib/signaturePatterns.js): a palette and up to four layers.
//
// What is new against LightweaverPatternBank.h: a light is found by where it
// SITS in the piece, read from the position table (LightweaverShapeMap.h), so
// rings are rings and fire rises. A card without the table passes x = -1 and
// the light's place along its run stands in.
//
// Pure and Arduino-free. Time enters once per frame in double
// (signaturePrepare); every per-light step is float. Studio runs the same maths
// (lib/signatureEngine.js, which also explains the layer kinds and the piece's
// proportions); tests/signature-bank-parity.mjs compares the two.
// Capability: patternBank = LW_SIGNATURE_BANK_VERSION.

#include <cmath>
#include <cstdint>
#include <cstring>

#include "LightweaverPatternBank.h"

namespace lightweaver {

constexpr uint8_t kSignatureMaxLayers = 4;
constexpr uint8_t kSignatureMaxPalette = 6;
constexpr uint8_t kSignatureMaxBursts = 5;
constexpr uint8_t kSignatureMaxMotes = 12;
constexpr uint8_t kSignatureTwinkleGroups = 8;
constexpr float kSignatureTurn = 6.283185307f;

enum : uint8_t { kSigCloud, kSigBand, kSigFacet, kSigHex, kSigTwinkle, kSigBurst, kSigMotes, kSigFill };
enum : uint8_t { kSigOver, kSigAdd, kSigMax, kSigMul };
enum : uint8_t { kSigLine, kSigX, kSigY, kSigRadius, kSigAngle };
enum : uint16_t {
  kSigWrap = 1, kSigOct2 = 2, kSigSquare = 4, kSigInvert = 8, kSigRidge = 16,
  kSigHold = 32, kSigMeander = 64, kSigRare = 128, kSigSwing = 256, kSigOwn = 512,
};

struct SignatureLayer {
  uint8_t kind, blend;
  uint16_t flags;
  uint8_t axis, fold, mAxis, cAxis;
  uint16_t seed;
  float cx, cy, tilt, turn, scale, stretch, dx, dy, evolve, warp, aux, vary;
  float lo, hi, gain, floor, breathDepth, breathPeriod, sway, swayPeriod;
  float mLo, mHi, c0, cSpan, cDrift, cPeriod, cAlong;
};

struct SignaturePattern {
  const char* id;
  uint8_t paletteCount, layerCount;
  uint8_t palette[kSignatureMaxPalette][3];
  SignatureLayer layers[kSignatureMaxLayers];
};

#include "LightweaverSignatureBankTable.h"

// One light. x and y share one scale (the piece's longer side is 0 to 1);
// x below 0 means its place is not known. `along` is its place along the run,
// `index` its number in it.
struct SignatureLight { float x, y, along; uint32_t index; };

// A moment of a noise field: whole cells and the fraction left over.
struct SignatureSplit { int32_t i; float f; };

struct SignatureBurstFrame {
  bool live;
  float x, y, big, left, open, spin, colour, ring, width, gain;
  // What every light would otherwise divide by: 1 / width, 1 / ring, 1 / (big * 0.3).
  float byWidth, byRing, byCore, reach2;
};
struct SignatureMoteFrame {
  bool live;
  float x, y, life, id, size;
  float bySize2;  // 1 / size squared
};

struct SignatureLayerFrame {
  float breath, push, pal;
  float byEdge, byMask, byAux, byFold, trailing;  // divisions done once a frame
  bool turned;
  float turnBy, turnCos, turnSin;
  float centreX, centreY;
  SignatureSplit X, Y, Z, X2, Y2, Z2, W, W2;
  int32_t twinkleK[kSignatureTwinkleGroups];
  float twinkleF[kSignatureTwinkleGroups];
  uint8_t count;
  union {
    SignatureBurstFrame bursts[kSignatureMaxBursts];
    SignatureMoteFrame motes[kSignatureMaxMotes];
  };
};

struct SignatureFrame {
  float spanX, spanY, offsetX, offsetY;
  float bySpanX, bySpanY;
  bool thinX, thinY;
  SignatureLayerFrame layers[kSignatureMaxLayers];
};

inline uint32_t signatureHash(int32_t a, int32_t b, int32_t c, int32_t s) {
  return bankLowbias32((static_cast<uint32_t>(a) * 0x9E3779B1U) ^ (static_cast<uint32_t>(b) * 0x85EBCA77U) ^
                       (static_cast<uint32_t>(c) * 0xC2B2AE35U) ^ (static_cast<uint32_t>(s) * 0x27D4EB2FU));
}
inline float signatureUnit(int32_t a, int32_t b, int32_t c, int32_t s) { return bankUnit(signatureHash(a, b, c, s)); }
// Multiplied by a long time, so it keeps every bit.
inline double signatureUnitD(int32_t a, int32_t b, int32_t c, int32_t s) {
  return static_cast<double>(signatureHash(a, b, c, s)) * 2.3283064365386963e-10;
}
inline float signatureTimeNoise(double v, int32_t s) {
  int32_t i; float f;
  bankSplit(v, i, f);
  const float a = signatureUnit(i, 0, 0, s);
  return a + (signatureUnit(i + 1, 0, 0, s) - a) * bankFade(f);
}
inline SignatureSplit signatureSplit(double v) {
  SignatureSplit out;
  bankSplit(v, out.i, out.f);
  return out;
}
inline int32_t signatureAdd(int32_t a, int32_t b) {
  return static_cast<int32_t>(static_cast<uint32_t>(a) + static_cast<uint32_t>(b));
}
// Noise at (ax, ay) over a field moved by X, Y and changed by Z.
inline float signatureNoise(float ax, float ay, const SignatureSplit& X, const SignatureSplit& Y,
                            const SignatureSplit& Z, int32_t s) {
  const float fx = ax + X.f, fy = ay + Y.f, fz = bankFade(Z.f);
  const float gx = bankFloor(fx), gy = bankFloor(fy);
  const float sx = bankFade(fx - gx), sy = bankFade(fy - gy);
  const uint32_t i0 = static_cast<uint32_t>(signatureAdd(static_cast<int32_t>(gx), X.i)) * 0x9E3779B1U;
  const uint32_t j0 = static_cast<uint32_t>(signatureAdd(static_cast<int32_t>(gy), Y.i)) * 0x85EBCA77U;
  const uint32_t k0 = static_cast<uint32_t>(Z.i) * 0xC2B2AE35U;
  const uint32_t salt = static_cast<uint32_t>(s) * 0x27D4EB2FU;
  const uint32_t i1 = i0 + 0x9E3779B1U, j1 = j0 + 0x85EBCA77U;
  float plane[2];
  for (uint8_t z = 0; z < 2; z++) {
    const uint32_t kz = (z ? k0 + 0xC2B2AE35U : k0) ^ salt;
    const float a = bankUnit(bankLowbias32(i0 ^ j0 ^ kz)), b = bankUnit(bankLowbias32(i1 ^ j0 ^ kz));
    const float c = bankUnit(bankLowbias32(i0 ^ j1 ^ kz)), d = bankUnit(bankLowbias32(i1 ^ j1 ^ kz));
    const float p = a + (b - a) * sx, q = c + (d - c) * sx;
    plane[z] = p + (q - p) * sy;
  }
  return plane[0] + (plane[1] - plane[0]) * fz;
}

inline const char* signaturePatternId(uint8_t pattern) {
  return pattern < kSignaturePatternCount ? kSignaturePatterns[pattern].id : "";
}
// -1 when `id` is not a signature pattern.
inline int16_t signaturePatternIndex(const char* id) {
  if (!id || !id[0]) return -1;
  for (uint8_t i = 0; i < kSignaturePatternCount; i++) {
    if (std::strcmp(kSignaturePatterns[i].id, id) == 0) return i;
  }
  return -1;
}

inline void signaturePrepareBursts(const SignatureLayer& L, double T, SignatureLayerFrame& f,
                                   float spanX, float spanY) {
  const int32_t seed = L.seed;
  const int count = static_cast<int>(L.scale);
  f.count = static_cast<uint8_t>(count > kSignatureMaxBursts ? kSignatureMaxBursts : count);
  for (uint8_t j = 0; j < f.count; j++) {
    SignatureBurstFrame& b = f.bursts[j];
    const double K = T * static_cast<double>(L.evolve) * (0.8 + 0.4 * signatureUnitD(j, 0, 0, seed + 1)) +
                     static_cast<double>(j) / f.count + signatureUnitD(j, 0, 0, seed + 2) * 0.3;
    int32_t ki; float q;
    bankSplit(K, ki, q);
    b.live = !(signatureUnit(j, ki, 0, seed + 101) < L.vary);
    if (!b.live) continue;
    b.big = L.aux * (0.7f + 0.3f * signatureUnit(j, ki, 1, seed));
    b.left = 1.0f - q;
    b.x = 0.5f + L.dx * (signatureUnit(j, ki, 2, seed) - 0.5f) * spanX;
    b.y = 0.5f + (L.cy - 0.5f + L.dy * (signatureUnit(j, ki, 3, seed) - 0.5f) + L.warp * q * q) * spanY;
    b.spin = signatureUnit(j, ki, 4, seed);
    b.colour = (L.flags & kSigOwn) ? signatureUnit(j, ki, 5, seed) : b.left;
    if (L.fold == 0) {
      b.width = b.big * (0.10f + 0.12f * q);
      b.ring = b.big * q * 1.1f;
      b.gain = b.left * bankSmooth(0.0f, 0.08f, q);
    } else {
      b.ring = b.big * (1.0f - b.left * b.left * b.left);
      b.width = b.big * (0.16f + 0.34f * q);
      b.gain = b.left * std::sqrt(b.left) * bankSmooth(0.0f, 0.07f, q);
    }
    b.byWidth = 1.0f / b.width;
    b.byRing = b.ring > 0.0f ? 1.0f / b.ring : 0.0f;
    b.byCore = 1.0f / (b.big * 0.3f);
    b.reach2 = (b.ring + b.width) * (b.ring + b.width);
  }
}

inline void signaturePrepareMotes(const SignatureLayer& L, double T, float sway, SignatureLayerFrame& f,
                                  float spanX, float spanY) {
  const int32_t seed = L.seed;
  const int count = static_cast<int>(L.scale);
  f.count = static_cast<uint8_t>(count > kSignatureMaxMotes ? kSignatureMaxMotes : count);
  for (uint8_t j = 0; j < f.count; j++) {
    SignatureMoteFrame& m = f.motes[j];
    float mx, my;
    m.live = true;
    double K = T * static_cast<double>(L.evolve) * (0.7 + 0.6 * signatureUnitD(j, 0, 0, seed + 1));
    if (L.flags & kSigMeander) {
      mx = 0.5f + L.dx * (signatureTimeNoise(K, seed + 400 + j * 7) - 0.5f) * 1.3f;
      my = 0.5f + L.dy * (signatureTimeNoise(K * 0.83 + 9.0, seed + 401 + j * 7) - 0.5f) * 1.3f;
      m.life = 1.0f - L.vary * signatureTimeNoise(K * 1.7 + 4.0, seed + 402 + j * 7);
      m.id = signatureUnit(j, 0, 5, seed);
    } else {
      K += j * 0.618034;
      int32_t ki; float q;
      bankSplit(K, ki, q);
      m.live = !(signatureUnit(j, ki, 0, seed + 101) < L.vary);
      if (!m.live) continue;
      const float side = (signatureUnit(j, ki, 1, seed) - 0.5f) * 1.05f;
      const float go = 1.5f * (q - 0.5f);
      const float across = side + sway * std::sin(kSignatureTurn * (q * 1.7f + signatureUnit(j, ki, 2, seed)));
      const bool upright = std::fabs(L.dy) >= std::fabs(L.dx);
      mx = 0.5f + L.dx * go + (upright ? across : 0.0f);
      my = 0.5f + L.dy * go + (upright ? 0.0f : across);
      m.life = bankSmooth(0.0f, 0.15f, q) * (1.0f - bankSmooth(0.8f, 1.0f, q));
      m.id = signatureUnit(j, ki, 5, seed);
    }
    m.x = 0.5f + (mx - 0.5f) * spanX;
    m.y = 0.5f + (my - 0.5f) * spanY;
    m.size = L.aux * (0.7f + 0.6f * signatureUnit(j, 1, 6, seed));
    m.bySize2 = 1.0f / (m.size * m.size);
  }
}

// Everything that depends on time only, once per frame. `spanX`, `spanY`: how
// much of the 0 to 1 box the piece fills (1, 1 without a position table).
inline void signaturePrepare(uint8_t pattern, uint32_t clockMs, float spanX, float spanY, bool placed,
                             SignatureFrame& frame) {
  if (pattern >= kSignaturePatternCount) return;
  const SignaturePattern& p = kSignaturePatterns[pattern];
  const double T = static_cast<double>(clockMs) / 1000.0;
  frame.spanX = spanX;
  frame.spanY = spanY;
  frame.offsetX = (1.0f - spanX) * 0.5f;
  frame.offsetY = (1.0f - spanY) * 0.5f;
  frame.bySpanX = spanX > 0.0f ? 1.0f / spanX : 0.0f;
  frame.bySpanY = spanY > 0.0f ? 1.0f / spanY : 0.0f;
  frame.thinX = !placed || spanX < 0.02f;
  frame.thinY = !placed || spanY < 0.02f;
  // Centres and travellers spread over the piece, and stay near a piece that
  // is one line.
  const float SX = !placed ? 1.0f : spanX > 0.3f ? spanX : 0.3f;
  const float SY = placed && spanY > 0.3f ? spanY : 0.3f;
  for (uint8_t k = 0; k < p.layerCount; k++) {
    const SignatureLayer& L = p.layers[k];
    SignatureLayerFrame& f = frame.layers[k];
    const int32_t seed = L.seed;
    const double evolve = static_cast<double>(L.evolve);
    f.breath = 1.0f;
    f.byEdge = L.hi > L.lo ? 1.0f / (L.hi - L.lo) : 0.0f;
    f.byMask = L.mLo != L.mHi ? 1.0f / (L.mHi - L.mLo) : 0.0f;
    f.byAux = L.aux != 0.0f ? 1.0f / L.aux : 0.0f;
    f.byFold = L.fold > 0 ? 1.0f / L.fold : 0.0f;
    f.trailing = L.stretch != 0.0f ? 1.0f - 1.0f / (L.stretch * L.stretch) : 0.0f;
    if (L.breathDepth > 0.0f) {
      float n = signatureTimeNoise(T / static_cast<double>(L.breathPeriod), seed + 11);
      if (L.flags & kSigRare) n = bankSmooth(0.55f, 0.85f, n);
      f.breath = 1.0f - L.breathDepth + L.breathDepth * n;
    }
    const float sway = L.sway != 0.0f
        ? L.sway * (signatureTimeNoise(T / static_cast<double>(L.swayPeriod), seed + 23) * 2.0f - 1.0f) : 0.0f;
    f.pal = L.cDrift != 0.0f
        ? L.cDrift * (signatureTimeNoise(T / static_cast<double>(L.cPeriod), seed + 37) * 2.0f - 1.0f) : 0.0f;
    const float swing = (L.flags & kSigSwing) ? sway : 0.0f;
    f.push = (L.flags & kSigSwing) ? 0.0f : sway;
    f.turned = L.tilt != 0.0f || L.turn != 0.0f || swing != 0.0f;
    if (f.turned) {
      const double w = T * static_cast<double>(L.turn);
      f.turnBy = static_cast<float>(w - std::floor(w)) + L.tilt + swing;
      f.turnCos = std::cos(kSignatureTurn * f.turnBy);
      f.turnSin = std::sin(kSignatureTurn * f.turnBy);
    }
    f.centreX = 0.5f + (L.cx - 0.5f) * SX;
    f.centreY = 0.5f + (L.cy - 0.5f) * SY;
    if (L.kind == kSigCloud) {
      const double X = -static_cast<double>(L.dx) * T, Y = -static_cast<double>(L.dy) * T, Z = T * evolve;
      f.X = signatureSplit(X); f.Y = signatureSplit(Y); f.Z = signatureSplit(Z);
      f.X2 = signatureSplit(X * 2.0); f.Y2 = signatureSplit(Y * 2.0); f.Z2 = signatureSplit(Z * 1.6 + 17.0);
      f.W = signatureSplit(T * evolve * 0.7);
      f.W2 = signatureSplit(T * evolve * 0.7 + 31.0);
    } else if (L.kind == kSigBand) {
      f.X = signatureSplit(-static_cast<double>(L.dx) * T);
      f.W = signatureSplit(T * evolve);
    } else if (L.kind == kSigFacet || L.kind == kSigHex) {
      f.Z = signatureSplit(T * evolve);
    } else if (L.kind == kSigTwinkle) {
      for (uint8_t g = 0; g < kSignatureTwinkleGroups; g++) {
        bankSplit(T * ((0.75 + 0.5 * g / 7.0) / evolve) + g * 0.37, f.twinkleK[g], f.twinkleF[g]);
      }
    } else if (L.kind == kSigBurst) {
      signaturePrepareBursts(L, T, f, SX, SY);
    } else if (L.kind == kSigMotes) {
      signaturePrepareMotes(L, T, sway, f, SX, SY);
    }
  }
}

inline float signaturePositive(float v) { return v > 0.0f ? v : 0.0f; }
inline float signatureWrap(float v) { return v - bankFloor(v); }

// A cell's glow and colour, each easing from one choice to the next.
inline float signatureCellGlow(const SignatureSplit& Z, int32_t ix, int32_t iy, int32_t seed, float& colour) {
  const float z = Z.f + signatureUnit(ix, iy, 3, seed) * 8.0f;
  const float whole = bankFloor(z);
  const int32_t zi = signatureAdd(Z.i, static_cast<int32_t>(whole));
  const float zf = bankFade(z - whole);
  const int32_t zn = signatureAdd(zi, 1);
  const float g0 = signatureUnit(ix, iy, zi, seed + 5), c0 = signatureUnit(ix, iy, zi, seed + 6);
  colour = c0 + (signatureUnit(ix, iy, zn, seed + 6) - c0) * zf;
  return g0 + (signatureUnit(ix, iy, zn, seed + 5) - g0) * zf;
}

inline float signatureFacet(const SignatureLayer& L, const SignatureLayerFrame& f, float ax, float ay, float& c) {
  const int32_t seed = L.seed;
  const int32_t gx = static_cast<int32_t>(bankFloor(ax)), gy = static_cast<int32_t>(bankFloor(ay));
  float f1 = 9.0f, f2 = 9.0f;
  int32_t ix = 0, iy = 0;
  for (int32_t j = -1; j <= 1; j++) for (int32_t i = -1; i <= 1; i++) {
    const float ex = gx + i + 0.15f + 0.7f * signatureUnit(gx + i, gy + j, 1, seed) - ax;
    const float ey = gy + j + 0.15f + 0.7f * signatureUnit(gx + i, gy + j, 2, seed) - ay;
    const float dd = ex * ex + ey * ey;
    if (dd < f1) { f2 = f1; f1 = dd; ix = gx + i; iy = gy + j; }
    else if (dd < f2) f2 = dd;
  }
  const float edge = std::sqrt(f2) - std::sqrt(f1);
  if (L.flags & kSigRidge) return 1.0f - bankSmoothBy(0.0f, f.byAux, edge);
  const float glow = signatureCellGlow(f.Z, ix, iy, seed, c);
  return bankSmoothBy(0.0f, f.byAux, edge) * (1.0f - L.vary + L.vary * glow);
}

inline float signatureHex(const SignatureLayer& L, const SignatureLayerFrame& f, float ax, float ay, float& c) {
  constexpr float H = 1.7320508f, kByH = 1.0f / H;
  float hx = signatureWrap(ax) - 0.5f, hy = (signatureWrap(ay * kByH) - 0.5f) * H;
  const float kx = signatureWrap(ax - 0.5f) - 0.5f, ky = (signatureWrap(ay * kByH - 0.5f) - 0.5f) * H;
  if (kx * kx + ky * ky < hx * hx + hy * hy) { hx = kx; hy = ky; }
  const int32_t ix = static_cast<int32_t>(bankFloor((ax - hx) * 2.0f + 0.5f));
  const int32_t iy = static_cast<int32_t>(bankFloor((ay - hy) * (2.0f * kByH) + 0.5f));
  const float ux = std::fabs(hx), slant = ux * 0.5f + std::fabs(hy) * 0.8660254f;
  const float e = signaturePositive(0.5f - (ux > slant ? ux : slant));
  const float glow = signatureCellGlow(f.Z, ix, iy, L.seed, c);
  const float inside = bankSmoothBy(0.0f, f.byAux, e);
  return ((L.flags & kSigRidge) ? 1.0f - inside : inside) * (1.0f - L.vary + L.vary * glow);
}

inline float signatureTwinkle(const SignatureLayer& L, const SignatureLayerFrame& f, int32_t pixel, float& c) {
  const int32_t seed = L.seed;
  int g = static_cast<int>(signatureUnit(pixel, 0, 0, seed + 1) * 8.0f);
  if (g > 7) g = 7;
  int32_t ki = f.twinkleK[g];
  float ph = f.twinkleF[g] + signatureUnit(pixel, 0, 0, seed + 2);
  if (ph >= 1.0f) { ph -= 1.0f; ki = signatureAdd(ki, 1); }
  c = 0.0f;
  if (!(signatureUnit(pixel, ki, 0, seed + 101) < L.aux)) return 0.0f;
  const float top = 1.0f - L.vary * signatureUnit(pixel, ki, 0, seed + 202);
  float v;
  if (L.flags & kSigHold) {
    v = bankSmoothBy(0.0f, 1.0f / 0.12f, ph) * (1.0f - bankSmoothBy(0.86f, 1.0f / 0.14f, ph)) * top;
  } else {
    const float q = (1.0f - ph) * (1.0f / 0.82f);
    v = (ph < 0.18f ? bankSmoothBy(0.0f, 1.0f / 0.18f, ph) : q * q) * top;
  }
  c = signatureUnit(pixel, ki, 0, seed + 303);
  if (!(L.flags & kSigOwn)) c = v * (0.8f + 0.2f * c);
  return v;
}

inline float signatureBursts(const SignatureLayer& L, const SignatureLayerFrame& f, float X, float Y,
                             bool placed, float along, float& c) {
  float sum = 0.0f, colours = 0.0f;
  for (uint8_t j = 0; j < f.count; j++) {
    const SignatureBurstFrame& b = f.bursts[j];
    if (!b.live) continue;
    const float ox = X - b.x, oy = Y - b.y;
    const float d2 = ox * ox + oy * oy;
    if (d2 >= b.reach2) continue;
    const float d = std::sqrt(d2);
    float w;
    if (L.fold == 0) {
      const float e1 = (d - b.ring) * b.byWidth, e2 = (d - b.ring * 0.55f) * b.byWidth;
      w = signaturePositive(1.0f - e1 * e1) + 0.45f * signaturePositive(1.0f - e2 * e2);
    } else {
      const float sa = signatureWrap((placed ? bankAngleTurn(oy, ox) : along) * L.fold);
      const float ray = 0.25f + 0.75f * bankSmoothBy(0.2f, 1.0f / 0.7f, 0.5f + 0.5f * bankCosTurn(sa + b.spin));
      const float e1 = (d - b.ring) * b.byWidth;
      const float shell = d > b.ring ? signaturePositive(1.0f - e1 * e1) : 1.0f;
      const float near = b.ring > 0.0f ? d * b.byRing : 1.0f;
      const float trail = d < b.ring ? 0.25f + 0.75f * near * near : 1.0f;
      w = shell * trail * (ray + (1.0f - ray) * signaturePositive(1.0f - d * b.byCore));
    }
    w *= b.gain;
    sum += w;
    colours += w * b.colour;
  }
  c = sum > 0.0f ? colours / sum : 0.0f;
  return sum < 1.0f ? sum : 1.0f;
}

inline float signatureMotes(const SignatureLayer& L, const SignatureLayerFrame& f, float X, float Y, float& c) {
  float sum = 0.0f, ids = 0.0f;
  for (uint8_t j = 0; j < f.count; j++) {
    const SignatureMoteFrame& m = f.motes[j];
    if (!m.live) continue;
    const float ex = X - m.x, ey = Y - m.y;
    float dd = ex * ex + ey * ey;
    if (L.stretch != 1.0f) {
      const float along = ex * L.dx + ey * L.dy;
      if (along < 0.0f) dd -= along * along * f.trailing;
    }
    const float q = 1.0f - dd * m.bySize2;
    if (q <= 0.0f) continue;
    const float w = q * q * m.life;
    sum += w;
    ids += w * m.id;
  }
  const float v = sum < 1.0f ? sum : 1.0f;
  c = (L.flags & kSigOwn) ? (sum > 0.0f ? ids / sum : 0.0f) : v;
  return v;
}

inline float signatureBand(const SignatureLayer& L, const SignatureLayerFrame& f, float s, float px, float py,
                           float r, float& c) {
  static const SignatureSplit kStill{0, 0.0f};
  const int32_t seed = L.seed;
  s = (s + f.push) * L.scale;
  if (L.axis == kSigAngle && L.aux != 0.0f) s += L.aux * r * 2.0f;
  if (L.warp != 0.0f) s += L.warp * (signatureNoise(px * 3.0f, py * 3.0f, kStill, kStill, f.W, seed + 51) * 2.0f - 1.0f);
  s += f.X.f;
  const float whole = bankFloor(s + 0.5f);
  int32_t id = signatureAdd(static_cast<int32_t>(whole), f.X.i);
  if (L.axis == kSigAngle) {
    int32_t n = static_cast<int32_t>(bankFloor(L.scale + 0.5f));
    if (n < 1) n = 1;
    id = ((id % n) + n) % n;
  }
  float v = 0.5f + 0.5f * bankCosTurn(s - whole);
  if (L.vary > 0.0f) v *= 1.0f - L.vary * signatureUnit(id, 0, 0, seed + 3);
  if (L.flags & kSigOwn) c = signatureUnit(id, 1, 0, seed + 4);
  return v;
}

inline float signatureCloud(const SignatureLayer& L, const SignatureLayerFrame& f, float qx, float qy) {
  static const SignatureSplit kStill{0, 0.0f};
  const int32_t seed = L.seed;
  float ax = (qx + f.push) * L.scale, ay = qy * L.scale * L.stretch;
  if (L.warp != 0.0f) {
    const float wx = ax * 0.6f, wy = ay * 0.6f;
    ax += L.warp * (signatureNoise(wx, wy, kStill, kStill, f.W, seed + 51) * 2.0f - 1.0f);
    ay += L.warp * (signatureNoise(wx, wy, kStill, kStill, f.W2, seed + 52) * 2.0f - 1.0f);
  }
  float v = signatureNoise(ax, ay, f.X, f.Y, f.Z, seed);
  if (L.flags & kSigOct2) v = (v * 2.0f + signatureNoise(ax * 2.0f, ay * 2.0f, f.X2, f.Y2, f.Z2, seed + 1)) * (1.0f / 3.0f);
  if (L.flags & kSigRidge) v = 1.0f - std::fabs(2.0f * v - 1.0f);
  return v;
}

// One light. `palette` (with 2 to 6 stops) replaces the pattern's own colours,
// as in bankPixel.
inline BankRgb signaturePixel(uint8_t pattern, const SignatureFrame& frame, const SignatureLight& light,
                              const uint8_t (*palette)[3] = nullptr, uint8_t paletteCount = 0) {
  if (pattern >= kSignaturePatternCount) return BankRgb{0, 0, 0};
  const SignaturePattern& p = kSignaturePatterns[pattern];
  const bool recoloured = palette != nullptr && paletteCount >= 2;
  const uint8_t (*colours)[3] = recoloured ? palette : p.palette;
  const int count = recoloured ? paletteCount : p.paletteCount;
  const bool placed = light.x >= 0.0f;
  const float u0 = bankClamp(light.along, 0.0f, 1.0f);
  const bool thinX = !placed || frame.thinX, thinY = !placed || frame.thinY;
  const float X = !placed ? u0 : thinX ? 0.5f : light.x + frame.offsetX;
  const float Y = thinY ? 0.5f : light.y + frame.offsetY;
  const float U = thinX ? u0 : light.x * frame.bySpanX;
  const float V = thinY ? 1.0f - u0 : light.y * frame.bySpanY;
  float R = 0.0f, G = 0.0f, B = 0.0f;
  for (uint8_t k = 0; k < p.layerCount; k++) {
    const SignatureLayer& L = p.layers[k];
    const SignatureLayerFrame& f = frame.layers[k];
    const float px = X - f.centreX, py = Y - f.centreY;
    float r = 0.0f, ang = 0.0f;
    const bool wantsAngle = L.axis == kSigAngle || L.fold > 0 || L.mAxis == kSigAngle || L.cAxis == kSigAngle;
    if (wantsAngle || L.axis == kSigRadius || L.mAxis == kSigRadius || L.cAxis == kSigRadius) r = std::sqrt(px * px + py * py);
    if (wantsAngle) ang = signatureWrap(placed ? bankAngleTurn(py, px) : u0);
    float qx = px, qy = py, qa = ang;
    if (f.turned) {
      if (L.fold > 0 || L.axis == kSigAngle) qa = signatureWrap(ang - f.turnBy);
      if (L.fold == 0) {
        qx = px * f.turnCos + py * f.turnSin;
        qy = py * f.turnCos - px * f.turnSin;
      }
    }
    // Bursts read `fold` as their number of rays and never use qx, qy.
    if (L.fold > 0 && L.kind != kSigBurst) {
      float w = signatureWrap(qa * L.fold);
      w = (w < 1.0f - w ? w : 1.0f - w) * f.byFold;
      qx = r * bankCosTurn(w);
      qy = r * bankSinTurn(w);
    }
    const auto axisValue = [&](uint8_t axis) {
      return axis == kSigLine ? u0 : axis == kSigX ? U : axis == kSigY ? V : axis == kSigRadius ? r * 2.0f : ang;
    };
    float v = 0.0f, c = -1.0f;
    switch (L.kind) {
      case kSigCloud: v = signatureCloud(L, f, qx, qy); break;
      case kSigBand: {
        const float s = L.axis == kSigLine ? u0 : L.axis == kSigX ? qx + 0.5f
                      : L.axis == kSigY ? (thinY ? V : qy + 0.5f) : L.axis == kSigRadius ? r * 2.0f : qa;
        v = signatureBand(L, f, s, px, py, r, c);
        break;
      }
      case kSigFacet: v = signatureFacet(L, f, (qx + f.push) * L.scale, qy * L.scale * L.stretch, c); break;
      case kSigHex: v = signatureHex(L, f, (qx + f.push) * L.scale, qy * L.scale, c); break;
      case kSigTwinkle: v = signatureTwinkle(L, f, static_cast<int32_t>(light.index), c); break;
      case kSigBurst: v = signatureBursts(L, f, X, Y, placed, u0, c); break;
      case kSigMotes: v = signatureMotes(L, f, X, Y, c); break;
      default: v = bankClamp((L.axis == kSigAngle ? qa : axisValue(L.axis)) * L.scale + f.push, 0.0f, 1.0f); break;
    }
    float s = L.hi > L.lo ? bankSmoothBy(L.lo, f.byEdge, v) : v;
    if (L.flags & kSigSquare) s *= s;
    if (L.flags & kSigInvert) s = 1.0f - s;
    float a = L.gain * f.breath * (L.floor + (1.0f - L.floor) * s);
    if (L.mLo != L.mHi) a *= bankSmoothBy(L.mLo, f.byMask, axisValue(L.mAxis));
    a = bankClamp(a, 0.0f, 1.0f);
    if (a <= 0.0f) continue;
    const float position = L.c0 + L.cSpan * (c < 0.0f ? ((L.flags & kSigInvert) ? 1.0f - v : v) : c) + f.pal +
                           (L.cAlong != 0.0f ? L.cAlong * axisValue(L.cAxis) : 0.0f);
    int lo, hi; float fr;
    if (L.flags & kSigWrap) {
      const float q = signatureWrap(position) * count;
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
    if (L.blend == kSigOver) {
      R += (cr - R) * a; G += (cg - G) * a; B += (cb - B) * a;
    } else if (L.blend == kSigAdd) {
      R += cr * a; G += cg * a; B += cb * a;
    } else if (L.blend == kSigMax) {
      if (cr * a > R) R = cr * a;
      if (cg * a > G) G = cg * a;
      if (cb * a > B) B = cb * a;
    } else {
      R *= 1.0f - a + cr * 0.003921569f * a;
      G *= 1.0f - a + cg * 0.003921569f * a;
      B *= 1.0f - a + cb * 0.003921569f * a;
    }
  }
  float top = R > G ? R : G;
  if (B > top) top = B;
  if (top > 255.0f) { const float q = 255.0f / top; R *= q; G *= q; B *= q; }
  const auto byte = [](float value) -> uint8_t {
    const float rounded = bankFloor(value + 0.5f);
    return static_cast<uint8_t>(rounded < 0.0f ? 0.0f : rounded > 255.0f ? 255.0f : rounded);
  };
  return BankRgb{byte(R), byte(G), byte(B)};
}

}  // namespace lightweaver
