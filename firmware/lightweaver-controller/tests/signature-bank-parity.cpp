// Host side of signature-bank-parity.mjs.
//   --ids      print every signature pattern id, one per line
//   --cases    stdin: "pattern clockMs spanX spanY placed count [rrggbb-...]",
//              then `count` lines "x y along index"; prints one line of hex rgb
//   --render   the card's own entry point: renderProceduralPattern by id, with
//              the position table; exits non-zero on failure
//   --bench    host timing (not ESP32), against pattern bank 2 and 3
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "LightweaverPatterns.h"
#include "LightweaverShapeMap.h"
#include "LightweaverSignatureBank.h"

KaleidoscopeSample sampleKaleidoscope(const KaleidoscopeMappingConfig*, uint16_t) {
  return KaleidoscopeSample{};
}
namespace lightweaver {
const NativeRecipe* findNativeRecipe(const char*) { return nullptr; }
}

using namespace lightweaver;

static int fail(const char* what) { std::fprintf(stderr, "FAIL: %s\n", what); return 1; }

constexpr uint16_t kPixels = 180;
constexpr uint16_t kMissing = 5;  // a light that is not in the artwork

// A wide piece: three rows of sixty, 1 across and 0.4 down.
static void loadTable() {
  ShapePixel* px = static_cast<ShapePixel*>(std::malloc(sizeof(ShapePixel) * kPixels));
  for (uint16_t i = 0; i < kPixels; i++) px[i] = shapePixelFromXY(float(i % 60) / 59.0f, float(i / 60) * 0.2f);
  px[kMissing] = ShapePixel{-1.0f, -1.0f, 0.0f, 0.0f};
  shapeMapSwap(px, kPixels, "abc", 1);
}

static bool same(const CRGB& a, const BankRgb& b) { return a.r == b.r && a.g == b.g && a.b == b.b; }

static int runRender() {
  static SignatureFrame frame;
  CRGB leds[kPixels], other[kPixels];
  loadTable();
  if (std::fabs(shapeMapState().spanX - 1.0f) > 1e-3f || std::fabs(shapeMapState().spanY - 0.4f) > 1e-3f) return fail("spans");
  for (uint8_t id = 0; id < kSignaturePatternCount; id++) {
    const String name(signaturePatternId(id));
    if (!isPatternBankPattern(name) || !isSupportedProceduralPattern(name) || !isSupportedCompiledPattern(name) ||
        !isBuiltInPatternId(name) || isSupportedPresetPattern(name)) return fail("signature id not recognised");
    if (bankPatternIndex(name.c_str()) >= 0 || signaturePatternIndex(name.c_str()) != id) return fail("duplicate id");
    uint8_t own[6][3];
    if (patternPalette(name, own, 6) != kSignaturePatterns[id].paletteCount ||
        std::memcmp(own, kSignaturePatterns[id].palette, kSignaturePatterns[id].paletteCount * 3)) return fail("palette not reported");

    PatternModifiers mods;
    mods.hasPatternClock = true;
    // The engine's own pixels, from the table; lit at some moment of a minute.
    int brightest = 0;
    for (uint32_t ms = 754321U; ms < 814321U; ms += 5000U) {
      mods.patternClockMs = ms;
      if (!renderProceduralPattern(name, leds, kPixels, 999U, mods)) return fail("render refused");
      signaturePrepare(id, ms, shapeMapState().spanX, shapeMapState().spanY, true, frame);
      for (uint16_t i = 0; i < kPixels; i++) {
        const ShapePixel& at = shapeMapState().pixels[i];
        const BankRgb want = i == kMissing ? BankRgb{0, 0, 0}
            : signaturePixel(id, frame, SignatureLight{at.x, at.y, float(i) / (kPixels - 1), i});
        if (!same(leds[i], want)) return fail("render differs from engine");
        brightest = std::max({brightest, int(leds[i].r), int(leds[i].g), int(leds[i].b)});
      }
    }
    if (brightest < 80) { std::fprintf(stderr, "%s %d\n", name.c_str(), brightest); return fail("a pattern is nearly dark"); }

    // A continuous zone drawn as two slices is the same picture as one run.
    PatternCoordinateContext context;
    context.logicalCount = kPixels;
    renderProceduralPattern(name, other, 70, 999U, mods, &context);
    context.logicalStart = 70;
    context.globalStart = 70;
    renderProceduralPattern(name, other + 70, kPixels - 70, 999U, mods, &context);
    for (uint16_t i = 0; i < kPixels; i++) if (other[i] != leds[i]) return fail("slices do not stitch");

    // Hue turns the colour and keeps the brightness; a dark light stays dark.
    mods.hueShift = 64;
    renderProceduralPattern(name, other, kPixels, 999U, mods);
    bool changed = false;
    for (uint16_t i = 0; i < kPixels; i++) {
      if (std::abs(std::max({leds[i].r, leds[i].g, leds[i].b}) - std::max({other[i].r, other[i].g, other[i].b})) > 1) return fail("hue shift changed brightness");
      changed = changed || other[i] != leds[i];
    }
    if (!changed) return fail("hue shift did nothing");
    mods.hueShift = 0;

    static const uint8_t kStops[3][3] = {{28, 7, 3}, {201, 74, 12}, {200, 216, 255}};
    mods.bankPalette = kStops;
    mods.bankPaletteCount = 3;
    renderProceduralPattern(name, other, kPixels, 999U, mods);
    if (!std::memcmp(other, leds, sizeof leds)) return fail("palette ignored");
    mods.bankPalette = nullptr;
    mods.bankPaletteCount = 0;

    // The clock wrapping (49.7 days) must still draw.
    mods.patternClockMs = 0xFFFFFFFFU;
    if (!renderProceduralPattern(name, leds, kPixels, 999U, mods)) return fail("render refused at clock wrap");

    // A table shorter than the run is no table: the run stands in, and the
    // missing light is drawn like any other.
    PatternCoordinateContext past;
    past.globalStart = 1;
    brightest = 0;
    for (uint32_t ms = 754321U; ms < 814321U; ms += 5000U) {
      mods.patternClockMs = ms;
      renderProceduralPattern(name, leds, kPixels, 999U, mods, &past);
      signaturePrepare(id, ms, 1.0f, 1.0f, false, frame);
      for (uint16_t i = 0; i < kPixels; i++) {
        if (!same(leds[i], signaturePixel(id, frame, SignatureLight{-1.0f, -1.0f, float(i) / (kPixels - 1), i}))) return fail("no-table render differs");
        brightest = std::max({brightest, int(leds[i].r), int(leds[i].g), int(leds[i].b)});
      }
    }
    if (brightest < 80) { std::fprintf(stderr, "%s %d\n", name.c_str(), brightest); return fail("a pattern without a table is nearly dark"); }
  }
  if (signaturePatternIndex(nullptr) != -1 || signaturePatternIndex("") != -1 || signaturePatternIndex("jellyfish") != -1) return fail("unknown id");
  std::printf("%u signature patterns render through the card's entry point\n", unsigned(kSignaturePatternCount));
  return 0;
}

static int runBench() {
  std::vector<SignatureLight> lights;
  for (uint32_t i = 0; i < 1500; i++) lights.push_back({float(i % 40) / 39.0f, float(i / 40) / 37.0f, i / 1499.0f, i});
  static SignatureFrame frame;
  static BankFrame bank;
  uint32_t sum = 0;
  uint32_t started = micros();
  for (uint8_t id = 0; id < bankPatternCount(); id++) for (uint32_t f = 0; f < 20; f++) {
    bankPrepare(id, f * 33U, f * 33U, bank);
    for (const auto& light : lights) sum += bankPixel(id, bank, light.along, light.index).r;
  }
  std::printf("banks 2 and 3 average  %.3f us per light (host)\n", (micros() - started) / (30000.0 * bankPatternCount()));
  for (uint8_t id = 0; id < kSignaturePatternCount; id++) {
    started = micros();
    for (uint32_t f = 0; f < 60; f++) {
      signaturePrepare(id, f * 33U, 1.0f, 1.0f, true, frame);
      for (const auto& light : lights) sum += signaturePixel(id, frame, light).r;
    }
    std::printf("%-18s %.3f us per light (host) %u\n", signaturePatternId(id), (micros() - started) / 90000.0, sum & 1U);
  }
  return 0;
}

int main(int argc, char** argv) {
  if (argc < 2) return 2;
  if (!std::strcmp(argv[1], "--ids")) {
    for (uint8_t id = 0; id < kSignaturePatternCount; id++) std::printf("%s\n", signaturePatternId(id));
    return 0;
  }
  if (!std::strcmp(argv[1], "--render")) return runRender();
  if (!std::strcmp(argv[1], "--bench")) return runBench();
  if (std::strcmp(argv[1], "--cases")) return 2;
  static SignatureFrame frame;
  char line[256];
  while (std::fgets(line, sizeof line, stdin)) {
    char name[64], colours[64] = "";
    unsigned long clockMs = 0;
    float spanX = 1, spanY = 1;
    int placed = 0, count = 0;
    if (std::sscanf(line, "%63s %lu %f %f %d %d %63s", name, &clockMs, &spanX, &spanY, &placed, &count, colours) < 6) return 4;
    uint8_t stops[6][3] = {};
    uint8_t stopCount = 0;
    for (const char* at = colours; stopCount < 6 && std::strlen(at) >= 6; at += at[6] == '-' ? 7 : 6) {
      const unsigned long rgb = std::strtoul(String(at).c_str(), nullptr, 16);
      stops[stopCount][0] = uint8_t(rgb >> 16);
      stops[stopCount][1] = uint8_t(rgb >> 8);
      stops[stopCount++][2] = uint8_t(rgb);
    }
    const int16_t id = signaturePatternIndex(name);
    if (id < 0) return 3;
    signaturePrepare(uint8_t(id), uint32_t(clockMs), spanX, spanY, placed != 0, frame);
    for (int i = 0; i < count; i++) {
      SignatureLight light{};
      unsigned long index = 0;
      if (!std::fgets(line, sizeof line, stdin) || std::sscanf(line, "%f %f %f %lu", &light.x, &light.y, &light.along, &index) != 4) return 5;
      light.index = uint32_t(index);
      const BankRgb rgb = signaturePixel(uint8_t(id), frame, light, stopCount ? stops : nullptr, stopCount);
      std::printf("%02x%02x%02x", rgb.r, rgb.g, rgb.b);
    }
    std::printf("\n");
  }
  return 0;
}
